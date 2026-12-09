# romeo-models

[OpenClaw](https://openclaw.ai) plugin that puts the models of the [ROMEO](https://romeo.univ-reims.fr/) supercomputer in the Control UI. The catalog of [romeollmtool](https://romeo.univ-reims.fr/documentation/services/RomeoLLMtool) fiches is listed with its live Slurm state; one click starts a model, one click cancels it, and a chat opens on the model you just launched. The plugin also owns the SSH tunnel towards the OpenAI-compatible gateway and keeps the chat model picker limited to what is actually serving.

![The ROMEO page: each fiche with its live state, its GPU resources and the week's GPU-hours](img/romeo-page.png)

Every action is a deterministic call to `romeollmtool`: no model decides anything, no agent is in the loop. The page shows the real state (`arrêté`, `en file`, `démarrage`, `prêt`, `échec`, `annulé`), the actual GPU reservation, the tunnel, the gateway lifetime and the GPU-hours of the last seven days. A large fiche compiles its engine on first start (5 to 10 minutes); the row says so instead of pretending.

Fiches can be created, duplicated and edited from a form with a live YAML preview, and the tunnel repairs itself if it drops.

## Install

On the computer that runs OpenClaw, with Node.js 24.16 or later (OpenClaw's requirement) and once `ssh -o BatchMode=yes romeo1 true` works (key without passphrase, because the plugin opens the tunnel from the Gateway process):

```bash
git clone https://github.com/Mordelia/romeo-models.git ~/romeo-models && ~/romeo-models/install.sh
```

Then open the Control UI, click **ROMEO**, pick your Slurm account and launch a fiche. To update: `cd ~/romeo-models && git pull && ./install.sh`.

## Use

| On the ROMEO page | |
|---|---|
| **Lancer** / **Relancer** | submits the job (with a confirmation showing GPUs and wall time) |
| **Ouvrir le chat** | opens a conversation docked beside the page, on that model |
| **Vérifier** | runs the fiche's real verification job and shows the report |
| **Logs** | follows the job logs, keeps your scroll position |
| **Nouvelle fiche** | form + live YAML, saved in `~/.romeollmtool/configs/` |
| **Éditer** / **Dupliquer** | personal fiche, or a personal override of a catalog fiche |
| **Options avancées** | wall time and Slurm reservation for the next launches |
| **Reconnecter le tunnel** | appears only when the tunnel is down |

| On the command line | |
|---|---|
| `openclaw romeo status` | tunnel, gateway, models that are ready |
| `openclaw romeo up [--fiche X]` | ensures the gateway and the tunnel, optionally launches |
| `openclaw romeo sync` | declares the ready models in OpenClaw |
| `openclaw romeo down` | stops the gateway, keeps the running jobs |

`openclaw romeo up --fiche …` is what a morning cron should call.

## Docs

[Usage](docs/usage.md) · [How it works](docs/how-it-works.md) · [Troubleshooting](docs/troubleshooting.md) · [Changes](docs/changes.md) · [Development](docs/development.md) · [Web search](docs/web-search.md)
