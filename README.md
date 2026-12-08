# ROMEO Models — OpenClaw plugin

Launch, stop and chat with [romeollmtool](https://romeo.univ-reims.fr/documentation/services/RomeoLLMtool)
models on the ROMEO supercomputer, without leaving the OpenClaw Control UI.

The page lists every launchable fiche with its **live** state
(`arrêté / en file / démarrage / prêt / échec`), starts and cancels Slurm jobs,
starts the OpenAI-compatible gateway, verifies a fiche, shows GPU-hours, and
opens a chat docked beside the page on the model you just launched. No agent is
involved: every action is a plain deterministic call to `romeollmtool`.

## Requirements

- OpenClaw **2026.12.4** or newer (the plugin API is experimental: pin the version).
- A ROMEO account whose SSH key opens a login node **without a passphrase prompt**
  (`ssh -o BatchMode=yes romeo1 true` must succeed), because the plugin runs
  inside the OpenClaw gateway process.
- The romeollmtool gateway reachable from OpenClaw. Outside the URCA network,
  keep an SSH tunnel open and point `baseUrl` at it:

  ```bash
  ssh -N -L 11361:romeo1.univ-reims.fr:11327 romeo1
  ```

## Install

From a local checkout:

```bash
npm install --legacy-peer-deps   # links the host's openclaw SDK (postinstall)
npm run build
openclaw plugins install . --force
```

The plugin is copied to `~/.openclaw/extensions/romeo-models` and hot-applied;
no gateway restart is needed. After changing the source, rebuild and reinstall.

## Configure

Settings → Advanced → Raw, or `openclaw config patch`:

```json5
{
  plugins: {
    entries: {
      "romeo-models": {
        enabled: true,
        config: {
          sshHost: "romeo1",
          projectCode: "<ton_code_projet>",     // your Slurm account, required to launch
          timeLimit: "24:00:00",
          tool: "/apps/romeotools/romeollmtool/romeollmtool",
          providerId: "vllm",
          baseUrl: "http://127.0.0.1:11361/v1",
          refreshSeconds: 8,
          showBlocked: false
        }
      }
    }
  }
}
```

`providerId: "vllm"` is intentional: it keeps OpenClaw's DeepSeek V4 thinking
support (the effort level is forwarded through `chat_template_kwargs`).

## Using the page

1. Open the Control UI, click **ROMEO** in the sidebar.
2. Pick your **Slurm account** in the header (the list comes from `sshare`).
3. **Synchroniser les modèles** declares the fiches that are **serving right now**
   in `models.providers.<providerId>.models` (chat-capable and `ready: true`), so
   the OpenClaw model picker stays short. The page keeps it in sync on its own
   while it is open; it never writes when the gateway is unreachable.
4. **Démarrer la gateway** if the header says it is stopped.
5. **Lancer** a fiche, watch it move to `prêt`, then **Ouvrir le chat**.

Per row: `Lancer` / `Relancer`, `2ᵉ instance` (load balancing on a model that is
already served), `Annuler`, `Logs` (auto-refreshing every 2 s), `Vérifier`.
`Ouvrir le chat` only appears for chat-capable fiches: an embedding, rerank, STT,
TTS or image fiche shows the API it serves instead (`API embeddings`, …), because
the gateway refuses `/v1/chat/completions` on those.

**Options avancées** sets the wall time and an optional Slurm reservation for
the next launches. **Arrêter la gateway** asks for confirmation and keeps the
running jobs (`--keep-jobs`).

The header shows the gateway port, its remaining lifetime, and the GPU-hours of
the last 7 days (`sacct`). A toast appears when a job becomes `prêt`; if the
browser already granted notification permission, a system notification follows.

## How it works

Read-only sources, no reimplementation of Slurm logic:

| Data | Source |
|---|---|
| Fiches | `catalog/*.yaml` + `~/.romeollmtool/configs/*.yaml`, read over SSH |
| Job state | `squeue -o "%i\|%j\|%T\|%N\|%k\|%S"` (the job comment carries the fiche id) |
| Failures | `sacct` over 24 h, with exit code |
| Ready models | `GET /v1/models` on the gateway, counting only `ready: true` (it lists loading models too) |
| GPU-hours | `sacct -o JobName,ElapsedRaw,AllocTRES` (`gres/gpu=N` × elapsed) |
| Projects | `sshare -U -o Account` |

Actions shell out to the romeollmtool CLI (`launch --no-wait`, `stop`,
`gateway start|stop`, `logs`, `verify`). `verify` runs detached on the login
node (`nohup`) and the page polls `~/.romeollmtool/verify/<fiche>.json`, so a
multi-minute check never blocks the UI.

`sync_models` writes the provider block with `openclaw config patch
--replace-path`.

## Known limits

- Jobs and the gateway expire after **24 h**; the header shows the remaining time.
- The first start of a large fiche compiles the engine: 5 to 10 minutes during
  which the row says `démarrage` (with the elapsed time) and the gateway answers
  `503 en cours de chargement`. `Ouvrir le chat` only appears once it is `prêt`.
- `sync_models` **replaces** `models.providers.<providerId>.models` and only
  declares chat-capable fiches that are ready. Hand-tuned entries there are
  regenerated, and a model that stops disappears from the picker.
- Vision follows the fiche's `category`: a fiche without `vision` is declared
  `input: ["text"]`. Fix the fiche, then sync again.
- `contextWindow` is capped at 131 072 tokens on purpose; a 1M-token budget
  floods the vLLM KV cache.
- `Vérifier` runs a **real** job (up to one hour, stopped at the end). It is
  confirmed first, and the report lands in `~/.romeollmtool/verify/`.
- Plugin APIs are experimental. `compat.pluginApi` pins the tested host version.

## Tests

```bash
npm test          # parsing, quoting, model id, config defaults
openclaw plugins validate
```

The unit tests cover the pure functions. Slurm and SSH are exercised for real by
launching a small fiche, cancelling it, and running `verify` on it. The page
itself is driven end to end with headless Chromium (login, sync, launch, cancel,
logs, verify confirmation, chat dock, gateway stop/start, ready notification).

## Roadmap

**v1.1 — done**
- Adaptive refresh (5 s while a job is pending/starting, 15 s otherwise) plus a
  toast and an optional browser notification when a fiche becomes `prêt`.
- Per-launch wall time and reservation behind **Options avancées**.
- Failure details from `sacct` (state, job id, exit code) and one-click **Relancer**.
- Explicit `2ᵉ instance` for a model that is already served.

**v1.2 — done**
- Slurm account picker from `sshare`.
- Auto-refreshing logs and a detached `verify` with a live report.
- GPU-hours of the last 7 days in the header.
- Gateway stop behind a confirmation, with `--keep-jobs`.

**v2 — next**
- `openclaw romeo` CLI (`sync`, `status`) for scripted setups and CI.
- Auto-sync when the catalog changes.
- Fiche editor (the YAML schema is documented) and catalogue contribution.
- Multi-user: per-request SSH identity instead of the gateway owner's key.
- Event-driven readiness through a plugin service instead of polling.

**Technical debt to pay early**
- Replace the `openclaw config patch` subprocess with the gateway config RPC.
- Bundle `yaml` into `dist/index.js` so a git install needs no `node_modules`.
- Add a screenshot test for the page against a fake backend.

## License

MIT.
