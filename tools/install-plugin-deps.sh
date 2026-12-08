#!/bin/sh
# Instaluje zależności wtyczek i motywów, które mają własny package.json
# (rdzeń nie ma zależności). Używane przez CI; Dockerfile robi to samo.
set -eu
for dir in plugins/*/ themes/*/; do
  [ -f "$dir/package.json" ] || continue
  if [ -f "$dir/package-lock.json" ]; then
    npm ci --prefix "$dir" --omit=dev --no-audit --no-fund
  else
    npm install --prefix "$dir" --omit=dev --no-audit --no-fund
  fi
done
