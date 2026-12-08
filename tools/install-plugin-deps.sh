#!/bin/sh
# Instaluje zależności wtyczek i motywów, które mają własny package.json
# (rdzeń nie ma zależności): rdzeń, contrib/ i local/. Używane przez
# `make deps`, CI i Dockerfile.
set -eu
cd "$(dirname "$0")/.."
for dir in plugins/*/ themes/*/ contrib/*/*/ local/*/*/; do
  [ -f "$dir/package.json" ] || continue
  if [ -f "$dir/package-lock.json" ]; then
    npm ci --prefix "$dir" --omit=dev --no-audit --no-fund
  else
    npm install --prefix "$dir" --omit=dev --no-audit --no-fund
  fi
done
