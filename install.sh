#!/usr/bin/env bash
# Install or update the ROMEO Models plugin in the OpenClaw of this machine.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 24.16 or later is required by OpenClaw." >&2
  exit 1
fi
if ! command -v openclaw >/dev/null 2>&1; then
  echo "The 'openclaw' command is not on your PATH. Start OpenClaw once, or add its bin directory to PATH." >&2
  exit 1
fi
if ! ssh -o BatchMode=yes -o ConnectTimeout=8 romeo1 true >/dev/null 2>&1; then
  echo "warning: 'ssh -o BatchMode=yes romeo1 true' failed; the plugin will not be able to open the tunnel." >&2
  echo "         check the sshHost in the plugin config and use a key without passphrase." >&2
fi

npm install --legacy-peer-deps --no-audit --no-fund
npm run build
openclaw plugins install . --force

echo
echo "Installed. Open the Control UI, click ROMEO, then set your Slurm project code:"
echo "  openclaw config patch --stdin <<'JSON'"
echo '  { plugins: { entries: { "romeo-models": { config: { projectCode: "<ton_code_projet>" } } } } }'
echo "  JSON"
