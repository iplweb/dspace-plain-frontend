# Runs in the guest, in the desktop session of the "nvda" account (started by
# a scheduled task from tools/a11y/nvda/run.sh): the scenarios, with their
# output in C:\nvda\runner\out and the console in out\playwright.log.
$ErrorActionPreference = 'Continue' # npx writes to stderr; that is not a failure
$runner = 'C:\nvda\runner'
$env:Path = "C:\nvda\node;$env:Path"
$env:PLAYWRIGHT_BROWSERS_PATH = 'C:\nvda\browsers'
$env:GUIDEPUP_SCREEN_READERS_PATH = 'C:\nvda\screen-readers'
$env:NVDA_OUT = Join-Path $runner 'out'
Set-Location $runner
& npx.cmd playwright test --config playwright.config.mjs 2>&1 |
    ForEach-Object { "$_" } | Out-File -Encoding utf8 (Join-Path $env:NVDA_OUT 'playwright.log')
"$LASTEXITCODE" | Set-Content (Join-Path $env:NVDA_OUT 'exit-code.txt')
