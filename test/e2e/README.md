# Headless end-to-end test

Drives the ROMEO page inside a running OpenClaw Control UI with Chromium.

```bash
npm install
npm run build && openclaw plugins install . --force
npm run e2e            # read-only: page, logs, verify dialog, chat dock
E2E_FULL=1 npm run e2e # also launches and cancels a fiche, restarts the gateway
```

Environment:

| Variable | Default | Purpose |
|---|---|---|
| `OPENCLAW_URL` | `http://127.0.0.1:18789` | Gateway to drive |
| `OPENCLAW_CONFIG` | `~/.openclaw/openclaw.json` | Where the gateway token is read |
| `CHROME` | first `chromium-*` in `~/.cache/ms-playwright` | Browser binary |
| `E2E_FICHE` | `whisper-tiny-vllm` | Fiche launched in full mode |

Full mode consumes real GPU time for a few minutes and stops the gateway (the
running jobs are kept). Read-only mode is safe on a working setup.
