# One-time preparation of the Windows guest for tools/a11y/nvda/run.sh.
# Runs over SSH as an administrator; safe to run again.
#
# - a local account "nvda" that logs on by itself, so there is a desktop
#   session for NVDA and the browser (an SSH session has none). Its password
#   is random and lives only in this guest's autologon setting;
# - Node.js, Playwright with Chromium and Guidepup's portable NVDA in C:\nvda.
param([string]$Root = 'C:\nvda')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# --- The account and its automatic logon ---------------------------------
$user = 'nvda'
if (-not (Get-LocalUser -Name $user -ErrorAction SilentlyContinue)) {
    $chars = [char[]]'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    $plain = -join (1..24 | ForEach-Object { $chars | Get-Random })
    $secure = ConvertTo-SecureString $plain -AsPlainText -Force
    New-LocalUser -Name $user -Password $secure -FullName 'NVDA test' -PasswordNeverExpires `
        -Description 'NVDA tests, dspace-plain-frontend' | Out-Null
    Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $user   # Users, by SID: language independent
    $winlogon = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
    Set-ItemProperty $winlogon -Name AutoAdminLogon -Value '1'
    Set-ItemProperty $winlogon -Name DefaultUserName -Value $user
    Set-ItemProperty $winlogon -Name DefaultDomainName -Value $env:COMPUTERNAME
    Set-ItemProperty $winlogon -Name DefaultPassword -Value $plain
    Remove-ItemProperty $winlogon -Name AutoLogonCount -ErrorAction SilentlyContinue
}
# No first-logon privacy questions, no lock screen, no screen saver.
$oobe = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE'
New-Item $oobe -Force | Out-Null
Set-ItemProperty $oobe -Name DisablePrivacyExperience -Value 1 -Type DWord
$personal = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Personalization'
New-Item $personal -Force | Out-Null
Set-ItemProperty $personal -Name NoLockScreen -Value 1 -Type DWord
$system = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
Set-ItemProperty $system -Name EnableFirstLogonAnimation -Value 0 -Type DWord
$desktop = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Control Panel\Desktop'
New-Item $desktop -Force | Out-Null
Set-ItemProperty $desktop -Name ScreenSaveActive -Value '0'
powercfg /change monitor-timeout-ac 0
powercfg /change standby-timeout-ac 0


# --- Node.js (latest LTS, zip: no installer, no PATH changes) ------------
New-Item -ItemType Directory -Force $Root | Out-Null
$node = Join-Path $Root 'node'
if (-not (Test-Path (Join-Path $node 'node.exe'))) {
    $lts = (Invoke-RestMethod https://nodejs.org/dist/index.json) | Where-Object { $_.lts } | Select-Object -First 1
    $name = "node-$($lts.version)-win-x64"
    $zip = Join-Path $env:TEMP "$name.zip"
    Invoke-WebRequest "https://nodejs.org/dist/$($lts.version)/$name.zip" -OutFile $zip
    Expand-Archive $zip -DestinationPath $Root -Force
    Move-Item (Join-Path $Root $name) $node
    Remove-Item $zip
}
$env:Path = "$node;$env:Path"

# --- Playwright, Guidepup, Chromium, NVDA ---------------------------------
# Fixed places shared by the administrator (who installs) and nvda (who runs).
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $Root 'browsers'
$env:GUIDEPUP_SCREEN_READERS_PATH = Join-Path $Root 'screen-readers'
[Environment]::SetEnvironmentVariable('PLAYWRIGHT_BROWSERS_PATH', $env:PLAYWRIGHT_BROWSERS_PATH, 'Machine')
[Environment]::SetEnvironmentVariable('GUIDEPUP_SCREEN_READERS_PATH', $env:GUIDEPUP_SCREEN_READERS_PATH, 'Machine')
$runner = Join-Path $Root 'runner'
New-Item -ItemType Directory -Force $runner | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'package.json') $runner -Force
Push-Location $runner
& npm.cmd install --no-audit --no-fund
if ($LASTEXITCODE) { throw "npm install: $LASTEXITCODE" }
& npx.cmd playwright install chromium
if ($LASTEXITCODE) { throw "playwright install: $LASTEXITCODE" }
& npx.cmd guidepup install
if ($LASTEXITCODE) { throw "guidepup install: $LASTEXITCODE" }
Pop-Location

# nvda writes NVDA's settings, Playwright's output and the transcripts here.
icacls $Root /grant "${user}:(OI)(CI)M" /T /Q | Out-Null
'ready' | Set-Content (Join-Path $Root 'provisioned.txt')
