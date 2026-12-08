# Troubleshooting

## `ROMEO injoignable`

The plugin cannot open an SSH session from the Gateway process.

```bash
ssh -o BatchMode=yes romeo1 true
```

- If it asks for a passphrase, the key cannot be used non-interactively. Use a dedicated key without passphrase, or load it in an agent that the Gateway inherits.
- If OpenClaw runs as a systemd service, `SSH_AUTH_SOCK` is probably missing from its environment.
- Check the `sshHost` in the plugin config: it must be an alias or hostname that resolves to a login node.

## `tunnel en échec`

The header shows the ssh error. Usual causes:

| Message | Cause |
|---|---|
| `Address already in use` | something else listens on the local port; the plugin adopts it, but if it is a stale process, kill it or change `baseUrl` |
| `Permission denied (publickey)` | the key is not accepted non-interactively (see above) |
| `Connection timed out` | you are outside the URCA network and the SSH port is filtered, or the login node changed |

**Reconnecter le tunnel** retries immediately.

## A fiche stays in `démarrage` for minutes

Normal for a large model: vLLM loads the weights, allocates the KV cache and compiles the engine. `Logs` shows the progress (`Loading safetensors`, `torch.compile`, `capture`). A 27B model with 262k context takes about 8 minutes the first time on a node; the compile cache lives in the node's `/tmp`, so a later start on the same node is faster.

## `503 — … est en cours de chargement`

The model is routed but not ready yet. The page hides `Ouvrir le chat` until it is `prêt`; if you selected the model in the chat picker before it was ready, wait and retry.

## `404 — … ne sert pas /v1/chat/completions`

You are chatting with a fiche that serves something else: embeddings, rerank, transcription, TTS or image generation. The page shows `API embeddings` (etc.) instead of `Ouvrir le chat` for those. Launch a chat fiche (for example `qwen3.8-27b-vllm`) if you want a conversation.

## A model is missing from the chat picker

The picker only lists models that are `prêt` right now. Launch the fiche from the ROMEO page; it appears once the gateway reports it ready. If the page is closed, the background task still refreshes the list every 30 s.

## `non déclaré` badge on a ready fiche

The model is serving but not in `models.providers.<id>.models`. It should be repaired by the next background sync; if it persists, run `openclaw romeo sync`.

## `config reload superseded by a newer runtime config source`

Observed when a plugin install races with the background sync. The installation is saved; run:

```bash
openclaw plugins reload romeo-models
```

## `Gateway owning … could not complete config.patch`

The plugin never calls the CLI for config writes (that deadlocks inside the Gateway), but an old version did. Update the plugin: `cd ~/romeo-models && git pull && ./install.sh`.

## The page shows a fiche I cannot launch

Fiches marked `verified: blocked` are hidden unless `showBlocked` is set. A fiche whose engine version is not installed will fail at launch with the missing engine named in the error.

## Verify failed

The report is written even on failure; the dialog shows the checks or the error (`Job … terminé avant que le serveur soit prêt`, missing dependency, OOM). For a catalog fiche, the report is also what an administrator needs to promote it.
