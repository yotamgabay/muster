#!/bin/sh
# Starts Muster from this folder. Then open http://localhost:4747
cd "$(dirname "$0")" || exit 1
first=$(ls versions | sort | head -n 1)
if [ -z "$first" ]; then
  echo "No Muster version found in the versions folder. Install Muster again." >&2
  exit 1
fi
exec "versions/$first/node" launcher.mjs
