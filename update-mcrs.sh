#!/bin/sh
# Updates MCRS to the newest release (docs/deployment.md, "Updates"). Stop MCRS first
# (sudo systemctl stop mcrs), start it afterwards (sudo systemctl start mcrs).
cd "$(dirname "$0")" && exec node tools/update.mjs "$@"
