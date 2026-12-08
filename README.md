# ROMEO Models — OpenClaw plugin

Launch, stop and chat with [romeollmtool](https://romeo.univ-reims.fr/documentation/services/RomeoLLMtool)
models on the ROMEO supercomputer, without leaving the OpenClaw Control UI.

The page lists every launchable fiche with its **live** state
(`arrêté / en file / démarrage / prêt / échec`), starts and cancels Slurm jobs,
starts the OpenAI-compatible gateway, and opens a chat docked beside the page on
the model you just launched. No agent is involved: every action is a plain
deterministic call to `romeollmtool`.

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
npm install --legacy-peer-deps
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

## First run

1. Open the Control UI, click **ROMEO** in the sidebar.
2. **Synchroniser les modèles** declares every fiche in
   `models.providers.<providerId>.models` (it reads the fiches, keeps your
   `baseUrl`/`apiKey`, and replaces the model list).
3. **Démarrer la gateway** if the header says it is stopped.
4. **Lancer** a fiche, watch it move to `prêt`, then **Ouvrir le chat**.

`Annuler` cancels the job, `Logs` tails it.

## How it works

Three read-only sources, no reimplementation of Slurm logic:

| Data | Source |
|---|---|
| Fiches | `catalog/*.yaml` + `~/.romeollmtool/configs/*.yaml`, read over SSH |
| Job state | `squeue -o "%i\|%j\|%T\|%N\|%k\|%S"` (the job comment carries the fiche id) |
| Ready models | `GET /v1/models` on the gateway, with the key from `~/.romeollmtool` |

Actions shell out to the romeollmtool CLI (`launch --no-wait`, `stop`,
`gateway start`, `logs`). `sync_models` writes the provider block with
`openclaw config patch`.

## Known limits

- Jobs and the gateway expire after **24 h**; the header shows the remaining time.
- `sync_models` **replaces** `models.providers.<providerId>.models`. If you had
  hand-tuned entries there, they are regenerated from the fiches.
- Vision follows the fiche's `category`: a fiche without `vision` is declared
  `input: ["text"]`. Fix the fiche, then sync again.
- `contextWindow` is capped at 131 072 tokens on purpose; a 1M-token budget
  floods the vLLM KV cache.
- Only the gateway *start* is exposed. Stopping it cancels every romeollmtool
  job, so it stays out of the UI for now.
- Plugin APIs are experimental. `compat.pluginApi` pins the tested host version.

## Tests

```bash
npm test          # parsing, quoting, model id, config defaults
openclaw plugins validate
```

The tests cover the pure functions. Slurm and SSH are only exercised for real by
launching a small fiche (`gemma4-e4b-sglang`, one GPU) and cancelling it.

## Roadmap

**v1.1 — comfort**
- Notify (and refresh the page) when a job becomes `prêt`, using the gateway's
  `onEvent` instead of polling.
- Per-fiche launch options (time, reservation) behind an advanced toggle.
- Real failure details from `sacct` (`FAILED`, `OUT_OF_MEMORY`, `TIMEOUT`) and a
  one-click retry.
- Guard against accidental double launches: warn when a fiche already has a job.

**v1.2 — operations**
- Project-code picker (`sshare`) instead of a free-text field.
- Streaming logs and a `verify` button.
- `stats` (GPU-hours per fiche) in the header.
- Stop the gateway behind an explicit confirmation.

**v2 — integration**
- `openclaw romeo` CLI (`sync`, `status`) for scripted setups and CI.
- Auto-sync when the catalog changes, and a provider entry per fiche without
  touching the user's other models.
- Fiche editor (the YAML schema is documented) and catalogue contribution.
- Multi-user: per-request SSH identity instead of the gateway owner's key.

**Technical debt to pay early**
- Replace the `openclaw config patch` subprocess with the gateway config RPC.
- Bundle `yaml` into `dist/index.js` so a git install needs no `node_modules`.
- Add a screenshot test for the page against a fake backend.

## License

MIT.
