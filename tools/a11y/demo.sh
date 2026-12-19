#!/usr/bin/env bash
# The DSpace demo backend of the accessibility audit (tools/a11y/demo-dspace.yml):
#
#   tools/a11y/demo.sh up     start it; the first time also load the demo files,
#                             build the search index and create the audit's
#                             account, not an administrator (local/a11y/demo.env)
#   tools/a11y/demo.sh down   stop it and delete its data (volumes)
#   tools/a11y/demo.sh logs   the backend's log
#
# A11Y_DSPACE_PORT (default 18080) and DSPACE_VER (default dspace-10_x) as in
# the compose file. The first start downloads the images (~2 GB) and the demo
# data and takes several minutes; later starts take about a minute.
set -euo pipefail

cd "$(dirname "$0")/../.."
COMPOSE=(docker compose -f tools/a11y/demo-dspace.yml)
PORT="${A11Y_DSPACE_PORT:-18080}"
REST="http://localhost:${PORT}/server"
ENV_FILE=local/a11y/demo.env

wait_for_rest() {
  echo "Waiting for ${REST}/api (DSpace starts in 1-3 minutes)..."
  for _ in $(seq 1 120); do
    if curl -fsS -o /dev/null "${REST}/api"; then
      return 0
    fi
    sleep 5
  done
  echo "DSpace did not answer in 10 minutes; see: tools/a11y/demo.sh logs" >&2
  exit 1
}

case "${1:-}" in
  up)
    mkdir -p local/a11y
    if [ ! -f "$ENV_FILE" ]; then
      # a password made here, not in the repository; only this machine knows it
      password="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"
      printf 'A11Y_USER=a11y-user@example.org\nA11Y_PASSWORD=%s\n' "$password" > "$ENV_FILE"
      chmod 600 "$ENV_FILE"
    fi
    # shellcheck source=/dev/null
    . "$ENV_FILE"
    "${COMPOSE[@]}" up -d
    wait_for_rest
    # the files, the search index and the account, once per data volume
    "${COMPOSE[@]}" run --rm -T --entrypoint /bin/bash -e A11Y_USER="$A11Y_USER" -e A11Y_PASSWORD="$A11Y_PASSWORD" dspace-cli -c '
      set -e
      if [ -f /dspace/assetstore/.a11y-ready ]; then
        echo "Demo data already loaded."
        exit 0
      fi
      echo "Loading the demo files..."
      curl -fsSL https://github.com/DSpace-Labs/AIP-Files/releases/download/demo-entities-data/assetstore.tar.gz -o /tmp/assetstore.tar.gz
      cd /dspace && tar xfz /tmp/assetstore.tar.gz && rm /tmp/assetstore.tar.gz
      echo "Building the search index..."
      /dspace/bin/dspace index-discovery -b
      touch /dspace/assetstore/.a11y-ready
    '
    # an ordinary account (not an administrator): the audit sees what a
    # logged-in reader or author sees
    "${COMPOSE[@]}" run --rm -T --entrypoint /bin/bash -e A11Y_USER="$A11Y_USER" -e A11Y_PASSWORD="$A11Y_PASSWORD" dspace-cli -c '
      set -e
      if [ -f /dspace/assetstore/.a11y-user ]; then
        exit 0
      fi
      /dspace/bin/dspace user --add -m "$A11Y_USER" -g Audit -s Accessibility -l pl -p "$A11Y_PASSWORD"
      touch /dspace/assetstore/.a11y-user
    '
    echo
    echo "Demo DSpace ready: REST=${REST}"
    echo "Account: ${A11Y_USER} (password in ${ENV_FILE})"
    echo "Audit: make a11y"
    ;;
  down)
    "${COMPOSE[@]}" --profile cli down -v
    rm -f "$ENV_FILE"
    ;;
  logs)
    "${COMPOSE[@]}" logs -f dspace
    ;;
  *)
    sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
