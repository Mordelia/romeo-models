# Usage

## Requirements

- OpenClaw **2026.12.4** or newer. The plugin API is experimental; `compat.pluginApi` pins the tested host version.
- A ROMEO account whose SSH key opens a login node **without a passphrase prompt**:

  ```bash
  ssh -o BatchMode=yes romeo1 true
  ```

  The plugin runs inside the OpenClaw gateway process and opens the tunnel itself, so it cannot answer a prompt.

The `sshHost` in the config must be an alias from `~/.ssh/config` (or a hostname) that resolves to a ROMEO login node.

## Configuration

Settings → Advanced → Raw, or `openclaw config patch`:

```json5
{
  plugins: {
    entries: {
      "romeo-models": {
        enabled: true,
        config: {
          sshHost: "romeo1",
          projectCode: "<ton_code_projet>",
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

| Key | Meaning |
|---|---|
| `sshHost` | SSH alias of a ROMEO login node |
| `projectCode` | default Slurm account for launches (the page also offers a picker from `sshare`) |
| `timeLimit` | default wall time, 24:00:00 maximum |
| `tool` | absolute path of the `romeollmtool` launcher on the login node |
| `providerId` | OpenClaw provider id used for every fiche; keep `vllm` for DeepSeek V4 thinking support |
| `baseUrl` | local end of the tunnel; its port is the one the plugin binds |
| `refreshSeconds` | page refresh when nothing is starting |
| `showBlocked` | also list fiches marked `verified: blocked` |

## The page

Open the Control UI and click **ROMEO** in the sidebar.

- **Header** — gateway port, remaining lifetime, ready models, tunnel state and the GPU-hours of the last seven days (expandable per fiche).
- **Slurm account** — the list comes from `sshare`; the choice is remembered.
- **Filters** — free text and categories.
- **Rows** — fiche, engine, model, resources, live state, actions.

A fiche becomes `prêt` only when the gateway reports it ready. Until then the row says `démarrage` with the elapsed time, and `Ouvrir le chat` is not offered. The first start of a large model compiles the engine: 5 to 10 minutes is normal.

`2ᵉ instance` launches a second job for a model that is already served; the gateway then spreads requests over both.

Errors stay on screen until you dismiss them or a later action succeeds.

## Fiche editor

**Nouvelle fiche** writes `~/.romeollmtool/configs/<id>.yaml`.

- **Identité** — id (the file name), display name, categories.
- **Modèle** — engine, version picked from the ones actually installed on ROMEO, model id or absolute path, served name, service type (chat, embeddings, rerank, transcription, images), `vllm-omni`.
- **Ressources** — nodes, GPUs, CPUs, memory, wall time.
- **Avancé** — engine arguments (one per line), environment variables, download folder, license.

The YAML is previewed live. The checkbox in the YAML block switches to expert mode: the form is disabled and the YAML becomes the source; unchecking parses it back into the form.

Validation runs before writing and again on the server: id slug, model, engine version, wall time ≤ 24 h, memory format, forbidden `--api-key`/`--port`/`--host` arguments, no secrets in the fiche. The file is written atomically with mode 600.

`Dupliquer` on a catalog fiche opens it as a personal override: saving creates `~/.romeollmtool/configs/<id>.yaml`, the shared catalog is never modified, and verification fields from the catalog are dropped (they only apply to the shared catalog).

`Supprimer` moves the file to `<id>.yaml.deleted-<timestamp>`; nothing is destroyed.

## Model picker

`models.providers.<providerId>.models` only contains the chat-capable fiches that are **ready right now**, and a background task refreshes it every 30 seconds. The chat picker therefore stays short and never offers a model that would answer `503`.

A fiche appears once it is `prêt` and disappears when it stops. If you want a model that is not running, launch it from the ROMEO page first.

## Command line

```bash
openclaw romeo status
openclaw romeo up
openclaw romeo up --fiche qwen3.8-27b-vllm --project <code> --time 24:00:00
openclaw romeo sync
openclaw romeo down
```

`status` reads only; `up` starts the gateway if needed, then the tunnel, then optionally the fiche; `down` stops the gateway with `--keep-jobs`, so the models keep running and the tunnel stays.

## Logs and verification

`Logs` tails the Slurm log of the job, refreshing every 2 seconds and keeping your scroll position if you scrolled up.

`Vérifier` launches a real job, tests the fiche (refusal without key, model exposed, answer, streaming, image or the fiche's own endpoint), stops it and writes a report. It runs detached on the login node and the page polls the report, so a multi-minute check never blocks the UI. The button shows the date of the last report.
