#!/usr/bin/env bash
# What NVDA says on the home page, search, an item page and the login page,
# with a real NVDA in a Windows virtual machine (libvirt). The transcripts go
# to local/a11y/<date-time>/nvda/<profile>-<path>.txt. docs/accessibility-audit.md
#
#   tools/a11y/nvda/run.sh setup   once: prepare the guest (provision.ps1),
#                                  then save it as the snapshot $NVDA_SNAPSHOT
#   tools/a11y/nvda/run.sh         every run: the guest from that snapshot, the
#                                  frontend on this machine, the scenarios
#
# The guest: a Windows 11 VM with OpenSSH for an administrator who logs in by
# key (the ssh agent) and PowerShell as the SSH shell. It reaches the
# frontend through `ssh -R`, so the host needs no firewall rule. Settings:
#   NVDA_VM          libvirt domain (default win11-nvda; qemu:///system)
#   NVDA_GUEST       its address (default 192.168.122.70)
#   NVDA_GUEST_USER  the administrator (default $USER)
#   NVDA_SNAPSHOT    snapshot after setup (default nvda-ready)
#   NVDA_PROFILES    frontend profiles (default dspace,plain,iplweb), NVDA_PORT (default 4481)
#   NVDA_GREP        only the paths whose name matches (a regular expression,
#                    e.g. "iplweb: home"); NVDA_KEEP=1 leaves the guest running
#                    afterwards (to look at it over VNC)
#   REST, A11Y_USER/A11Y_PASSWORD or local/a11y/demo.env as for make a11y
set -euo pipefail

cd "$(dirname "$0")/../../.."
ROOT=$PWD
HERE=tools/a11y/nvda
VM="${NVDA_VM:-win11-nvda}"
GUEST="${NVDA_GUEST:-192.168.122.70}"
GUEST_USER="${NVDA_GUEST_USER:-$USER}"
SNAPSHOT="${NVDA_SNAPSHOT:-nvda-ready}"
PROFILES="${NVDA_PROFILES:-dspace,plain,iplweb}"
PORT="${NVDA_PORT:-4481}"
REST="${REST:-http://localhost:18080/server}"
NODE="${NODE:-node}"
TIMEOUT_MIN="${NVDA_TIMEOUT_MIN:-60}"
VIRSH=(virsh -c qemu:///system)
mkdir -p local/a11y
# No shared connection (ControlMaster in ~/.ssh/config): a forward asked for
# through one ends with the client, and a reverted guest is a new host anyway.
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new
  -o UserKnownHostsFile="$ROOT/local/a11y/nvda-known_hosts" -o ControlMaster=no -o ControlPath=none)

guest() { ssh "${SSH_OPTS[@]}" "$GUEST_USER@$GUEST" "$@" | tr -d '\r'; }
to_guest() { scp -q "${SSH_OPTS[@]}" "$@"; }
log() { printf '%s %s\n' "$(date +%T)" "$*" >&2; }

wait_ssh() {
  log "waiting for SSH on $GUEST..."
  for _ in $(seq 1 90); do
    if guest 'exit 0' 2>/dev/null; then
      return 0
    fi
    sleep 5
  done
  log "no SSH on $GUEST after 7.5 minutes"
  exit 1
}

# The desktop session of the nvda account (autologon, provision.ps1).
wait_desktop() {
  log "waiting for the desktop of the nvda account..."
  for _ in $(seq 1 60); do
    if [[ $(guest '@(Get-Process explorer -IncludeUserName -ErrorAction SilentlyContinue | Where-Object UserName -like "*\nvda").Count') -gt 0 ]]; then
      sleep 20 # the first start of a session: let the shell settle
      return 0
    fi
    sleep 5
  done
  log "the nvda account did not log on in 5 minutes (autologon; see the guest over VNC)"
  exit 1
}

running() { "${VIRSH[@]}" list --name --state-running | grep -qx "$VM"; }

shutdown_vm() {
  running || return 0
  log "shutting the guest down..."
  "${VIRSH[@]}" shutdown "$VM" >/dev/null
  for _ in $(seq 1 60); do
    if ! "${VIRSH[@]}" list --name --state-running | grep -qx "$VM"; then
      return 0
    fi
    sleep 3
  done
  log "the guest did not shut down in 3 minutes: power off"
  "${VIRSH[@]}" destroy "$VM" >/dev/null
}

setup() {
  if ! running; then
    "${VIRSH[@]}" start "$VM" >/dev/null
  fi
  wait_ssh
  guest 'New-Item -ItemType Directory -Force C:\nvda\setup | Out-Null'
  to_guest "$HERE/provision.ps1" "$HERE/package.json" "$GUEST_USER@$GUEST:C:/nvda/setup/"
  log "preparing the guest (Node.js, Playwright, Chromium, NVDA; several minutes)..."
  guest 'powershell -NoProfile -ExecutionPolicy Bypass -File C:\nvda\setup\provision.ps1'
  log "restarting to check the automatic logon..."
  guest 'Restart-Computer -Force'
  for _ in $(seq 1 60); do # until it is really down
    guest 'exit 0' 2>/dev/null || break
    sleep 2
  done
  wait_ssh
  wait_desktop
  shutdown_vm
  if "${VIRSH[@]}" snapshot-info "$VM" "$SNAPSHOT" >/dev/null 2>&1; then
    "${VIRSH[@]}" snapshot-delete "$VM" "$SNAPSHOT" >/dev/null # setup again: replace it
  fi
  "${VIRSH[@]}" snapshot-create-as "$VM" "$SNAPSHOT" \
    --description "dspace-plain-frontend $HERE/provision.ps1 done: account nvda, Node.js, Playwright, NVDA" >/dev/null
  log "done: snapshot $SNAPSHOT of $VM"
}

account_json() {
  local user="${A11Y_USER:-}" password="${A11Y_PASSWORD:-}" file="${A11Y_DEMO_ENV:-local/a11y/demo.env}"
  if [[ -z $user && -f $file ]]; then
    user=$(sed -n 's/^A11Y_USER=//p' "$file")
    password=$(sed -n 's/^A11Y_PASSWORD=//p' "$file")
  fi
  if [[ -z $user || -z $password || $user == - ]]; then
    echo null
  else
    U="$user" P="$password" "$NODE" -e 'console.log(JSON.stringify({ user: process.env.U, password: process.env.P }))'
  fi
}

run() {
  if ! curl -fsS -o /dev/null --max-time 5 "$REST/api"; then
    log "the backend $REST does not answer. The demo backend: make a11y-demo"
    exit 2
  fi
  if running; then
    log "$VM is already running; shut it down first (virsh -c qemu:///system shutdown $VM)"
    exit 2
  fi
  "${VIRSH[@]}" snapshot-info "$VM" "$SNAPSHOT" >/dev/null 2>&1 || {
    log "no snapshot $SNAPSHOT of $VM: run make a11y-nvda-setup first"
    exit 2
  }
  local out="${NVDA_OUT:-local/a11y/$(date +%Y-%m-%d-%H%M)/nvda}"
  mkdir -p "$out"
  # Globals, not locals: the EXIT trap runs after run() has returned.
  work=$(mktemp -d)
  serve_pid='' tunnel_pid=''
  cleanup() {
    local pid
    for pid in $tunnel_pid $serve_pid; do
      if kill -0 "$pid" 2>/dev/null; then
        kill "$pid"
      fi
    done
    if [[ ${NVDA_KEEP:-} == 1 ]]; then
      log "the guest stays on (NVDA_KEEP=1): virsh -c qemu:///system shutdown $VM"
    else
      shutdown_vm
    fi
    rm -rf "$work"
  }
  trap cleanup EXIT

  REST="$REST" NVDA_PROFILES="$PROFILES" NVDA_PORT="$PORT" "$NODE" "$HERE/serve.mjs" > "$work/serve.log" 2>&1 &
  serve_pid=$!
  for _ in $(seq 1 60); do
    grep -qx ready "$work/serve.log" && break
    kill -0 "$serve_pid" 2>/dev/null || { cat "$work/serve.log" >&2; exit 1; }
    sleep 1
  done
  local forwards=() profiles=()
  local sites
  sites=$(grep -E '^[a-z]+ [0-9]+$' "$work/serve.log") # the plugins also print here
  while read -r name port; do
    forwards+=(-R "$port:127.0.0.1:$port")
    profiles+=("{\"name\":\"$name\",\"base\":\"http://localhost:$port\"}")
  done <<< "$sites"
  log "frontend: $(tr '\n' ' ' <<< "$sites")"

  log "starting $VM from the snapshot $SNAPSHOT..."
  "${VIRSH[@]}" snapshot-revert "$VM" "$SNAPSHOT" >/dev/null
  "${VIRSH[@]}" start "$VM" >/dev/null

  wait_ssh
  wait_desktop
  ssh "${SSH_OPTS[@]}" -N -o ExitOnForwardFailure=yes "${forwards[@]}" "$GUEST_USER@$GUEST" &
  tunnel_pid=$!

  local grep_json=null
  if [[ -n ${NVDA_GREP:-} ]]; then
    grep_json=$(G="$NVDA_GREP" "$NODE" -e 'console.log(JSON.stringify(process.env.G))')
  fi
  (IFS=,; printf '{"profiles":[%s],"account":%s,"grep":%s}\n' "${profiles[*]}" "$(account_json)" "$grep_json") > "$work/job.json"
  to_guest "$HERE/scenarios.spec.mjs" "$HERE/playwright.config.mjs" "$HERE/run-task.ps1" "$work/job.json" \
    "$GUEST_USER@$GUEST:C:/nvda/runner/"
  guest '
    $out = "C:\nvda\runner\out"
    Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory $out | Out-Null
    $action = New-ScheduledTaskAction -Execute powershell.exe `
      -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\nvda\runner\run-task.ps1"
    $principal = New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\nvda" -LogonType Interactive
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    Register-ScheduledTask -TaskName plain-nvda -Action $action -Principal $principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName plain-nvda'
  log "the scenarios run in the guest (NVDA, Chromium)..."
  local done='' tunnel_lost=''
  for _ in $(seq 1 $((TIMEOUT_MIN * 6))); do
    if guest 'Test-Path C:\nvda\runner\out\exit-code.txt' | grep -q True; then
      done=1
      break
    fi
    kill -0 "$tunnel_pid" 2>/dev/null || { tunnel_lost=1; break; }
    sleep 10
  done
  guest 'Remove-Item C:\nvda\runner\job.json -ErrorAction SilentlyContinue' # the demo password
  scp -q -r "${SSH_OPTS[@]}" "$GUEST_USER@$GUEST:C:/nvda/runner/out" "$work/"
  cp -r "$work/out/." "$out/"
  find "$out" -type f -exec chmod 644 {} + # scp from Windows brings odd modes
  # summary.md: headings, landmarks, phrases worth a look; changes since the last run
  local earlier
  earlier=$(find local/a11y -mindepth 2 -maxdepth 2 -type d -name nvda ! -path "$out" -exec test -e {}/exit-code.txt \; -print | sort | tail -1)
  "$NODE" "$HERE/summary.mjs" "$out" ${earlier:+"$earlier"} >/dev/null
  if [[ -n $tunnel_lost ]]; then
    log "the SSH tunnel to the guest closed before the scenarios finished; what there is: $out"
    exit 1
  fi
  if [[ -z $done ]]; then
    log "the scenarios did not finish in $TIMEOUT_MIN minutes; what there is: $out"
    exit 1
  fi
  local code
  code=$(tr -dc '0-9' < "$out/exit-code.txt")
  log "transcripts: $out ($(find "$out" -name '*.txt' ! -name exit-code.txt | wc -l) files; Playwright exit code $code); read $out/summary.md first"
  [[ $code == 0 ]] || { tail -40 "$out/playwright.log" >&2; exit 1; }
}

case "${1:-run}" in
  setup) setup ;;
  run) run ;;
  *) echo "usage: $0 [setup|run]" >&2; exit 2 ;;
esac
