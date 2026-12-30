#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install the LTS version from https://nodejs.org and run this file again."
  read -r -p "Press Enter to close"
  exit 1
fi
node scripts/deploy.mjs
echo
read -r -p "Press Enter to close"
