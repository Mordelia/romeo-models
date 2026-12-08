# ROMEO Models — OpenClaw plugin

Launch, stop and chat with [romeollmtool](https://romeo.univ-reims.fr/documentation/services/RomeoLLMtool)
models on the ROMEO supercomputer, without leaving the OpenClaw Control UI.

The page lists every launchable fiche with its **live** state
(`arrêté / en file / démarrage / prêt / échec / annulé`), starts and cancels
Slurm jobs, starts the OpenAI-compatible gateway, verifies a fiche, shows
GPU-hours, and opens a chat docked beside the page on the model you just
launched. No agent is involved: every action is a plain deterministic call to
`romeollmtool`.

The plugin also **owns the SSH tunnel** towards the gateway and keeps the
OpenClaw model picker limited to the models that are actually serving.

## Requirements

- OpenClaw **2026.12.4** or newer (the plugin API is experimental: pin the version).
- A ROMEO account whose SSH key opens a login node **without a passphrase prompt**
  (`ssh -o BatchMode=yes romeo1 true` must succeed), because the plugin runs
  inside the OpenClaw gateway process and opens the tunnel itself.

## Install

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
          baseUrl: "http://127.0.0.1:11361/v1",  // local end of the tunnel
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

## The tunnel

The plugin keeps an SSH tunnel alive from `127.0.0.1:<local>` to the gateway on
the login node. The local port is read from `baseUrl`, the remote port from
`~/.romeollmtool/gateway.json`, so a gateway that moves is picked up on the next
restart. The header shows `tunnel 11361`, `tunnel en cours…` or
`tunnel en échec (…)` with a **Reconnecter le tunnel** button.

If you already run your own tunnel on that port, it is detected and left alone.

## Using the page

1. Open the Control UI, click **ROMEO** in the sidebar.
2. Pick your **Slurm account** (the list comes from `sshare`).
3. **Lancer** a fiche, watch it move to `prêt`, then **Ouvrir le chat**.

Per row: `Lancer` / `Relancer` (with a confirmation showing GPUs and wall time),
`2ᵉ instance`, `Annuler`, `Logs` (auto-refreshing, keeps your scroll position),
`Vérifier` (last report date shown). `Ouvrir le chat` only appears for
chat-capable fiches; an embedding, rerank, STT, TTS or image fiche shows the API
it serves instead (`API embeddings`, …).

**Options avancées** sets the wall time and an optional Slurm reservation for
the next launches. **Arrêter la gateway** asks for confirmation and keeps the
running jobs (`--keep-jobs`). The header shows the gateway port, its remaining
lifetime, the tunnel, and the GPU-hours of the last 7 days (expandable per fiche).

Errors stay on screen until you dismiss them (×) or a later action succeeds.

## Fiche editor

**Nouvelle fiche** opens a form that writes `~/.romeollmtool/configs/<id>.yaml`:
identity (id, name, categories), model (engine, installed version, model id,
served name, service type), resources (nodes, GPUs, CPUs, memory, wall time),
and an advanced block (engine arguments, environment, download folder, license).
The YAML is previewed live and can be edited by hand (checkbox in the YAML
block); switching back parses it into the form.

`Éditer` opens a personal fiche, `Dupliquer` opens a catalog fiche as a personal
override (the shared catalog is never modified, and the dialog says so).
`Supprimer` moves the file to `<id>.yaml.deleted-<timestamp>` — nothing is
destroyed.

Validation runs before writing: id slug, model, engine version, wall time ≤ 24 h,
memory format, forbidden `--api-key`/`--port`/`--host` arguments, no secrets in
the fiche. The server re-validates and writes atomically with mode 600.

## Model picker

`models.providers.<providerId>.models` only contains the chat-capable fiches
that are **ready right now**. A background task refreshes that list every 30 s
while the Gateway runs, so the chat picker never grows into the whole catalog.
It writes nothing when the gateway is unreachable, and allows the intentional
size drop that the config guard otherwise rejects.

A model appears once it is `prêt`, and disappears when it stops.

## CLI

```bash
openclaw romeo status                  # tunnel, gateway, ready models
openclaw romeo up                      # ensure the gateway and the tunnel
openclaw romeo up --fiche qwen3.8-27b-vllm --project <ton_code_projet> --time 24:00:00
openclaw romeo sync                    # declare the ready models
openclaw romeo down                    # stop the gateway, keep the jobs
```

`romeo up --fiche …` is what a morning cron should call.

## How it works

| Data | Source |
|---|---|
| Fiches | `catalog/*.yaml` + `~/.romeollmtool/configs/*.yaml`, read over SSH |
| Job state | `squeue -o "%i\|%j\|%T\|%N\|%k\|%S"` (the job comment carries the fiche id) |
| Failures | `sacct` over 24 h, with exit code |
| Ready models | `GET /v1/models`, counting only `ready: true` |
| GPU-hours | `sacct -o JobName,ElapsedRaw,AllocTRES` (`gres/gpu=N` × elapsed) |
| Projects | `sshare -U -o Account` |
| Verify reports | `~/.romeollmtool/verify/*.json` (mtime) |

Actions shell out to the romeollmtool CLI (`launch --no-wait`, `stop`,
`gateway start|stop`, `logs`, `verify`). `verify` runs detached on the login node
(`nohup`) and the page polls its report. `sync_models` writes the provider block
in-process through the plugin SDK.

## Known limits

- Jobs and the gateway expire after **24 h**; the header shows the remaining time.
- The first start of a large fiche compiles the engine: 5 to 10 minutes during
  which the row says `démarrage` (with the elapsed time) and the gateway answers
  `503 en cours de chargement`.
- `sync_models` replaces the model list; hand-tuned entries are regenerated.
- Vision follows the fiche's `category`: a fiche without `vision` is declared
  `input: ["text"]`.
- `contextWindow` is capped at 131 072 tokens on purpose.
- `Vérifier` runs a real job (up to one hour, stopped at the end).
- Fiches marked `verified: blocked` are hidden unless `showBlocked` is set.
- Plugin APIs are experimental. `compat.pluginApi` pins the tested host version.

## Tests

```bash
npm test          # parsing, quoting, model id, readiness payload, config defaults
npm run e2e       # headless Control UI checks (read-only)
E2E_FULL=1 npm run e2e   # also launches/cancels a fiche and restarts the gateway
openclaw plugins validate
```

## Roadmap

**Done** — tunnel supervision, background model sync, CLI, persistent errors,
launch confirmation, per-fiche GPU-hours, verify dates, responsive layout,
bundled dependencies, headless E2E in the repo, fiche editor.

**Next**
- Notification on a channel (Telegram/Discord) when a fiche becomes ready.
- Multi-user: per-request SSH identity instead of the gateway owner's key.
- "Launch and chat" in one click (queue the intent, open the dock when ready).

## License

MIT.
