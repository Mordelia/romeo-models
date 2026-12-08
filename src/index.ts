import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { contract } from "./contract.js";
import { registerCli } from "./cli.js";
import * as romeo from "./romeo.js";

const feature = defineFeaturePlugin({
  contract,
  name: "ROMEO Models",
  description: "Launch, stop and chat with romeollmtool models on the ROMEO supercomputer.",
  setup(api) {
    const config = () => romeo.readConfig(api.pluginConfig);
    // The live config is the only safe source inside the Gateway: shelling out to the
    // CLI would ask the Gateway that is currently awaiting this very operation.
    const provider = () => (api.config as any)?.models?.providers?.[config().providerId];
    const providerModels = async () => {
      const models = (await romeo.liveProvider(config()))?.models;
      return Array.isArray(models) ? models.map((model: any) => String(model?.id ?? "")).filter(Boolean) : [];
    };
    startBackground(api);
    return {
      catalog: async () => romeo.snapshot(config(), await providerModels()),
      projects: () => romeo.projects(config()),
      stats: ({ days }) => romeo.stats(config(), days),
      launch: ({ fiche, projectCode, timeLimit, reservation }) =>
        romeo.launch(config(), fiche, projectCode, timeLimit, reservation),
      stop: ({ jobId }) => romeo.stop(config(), jobId),
      gateway_start: ({ hours }) => romeo.gateway_start(config(), hours),
      gateway_stop: ({ keepJobs }) => romeo.gateway_stop(config(), keepJobs),
      tunnel_restart: () => romeo.tunnelRestart(config()),
      logs: ({ jobId, lines }) => romeo.logs(config(), jobId, lines),
      verify_start: ({ fiche, projectCode, timeLimit }) =>
        romeo.verify_start(config(), fiche, projectCode, timeLimit),
      verify_status: ({ fiche }) => romeo.verify_status(config(), fiche),
      sync_models: async () => romeo.sync_models(config(), await romeo.liveProvider(config())),
      fiche_get: ({ id }) => romeo.ficheGet(config(), id),
      fiche_options: () => romeo.ficheOptions(config()),
      fiche_save: ({ id, yaml }) => romeo.ficheSave(config(), id, yaml),
      fiche_delete: ({ id }) => romeo.ficheDelete(config(), id),
    };
  },
});

let backgroundTimer: ReturnType<typeof setInterval> | null = null;
let lastWrite = { signature: "", at: 0 };

/**
 * Keep the tunnel alive and the model picker honest even when the page is closed.
 * Runs on a timer owned by the Gateway process; a plugin reload restarts it.
 */
function startBackground(api: any) {
  if (backgroundTimer) clearInterval(backgroundTimer);
  const tick = async () => {
    const cfg = romeo.readConfig(api.pluginConfig);
    const live = await romeo.liveProvider(cfg);
    const declared = (live?.models ?? []) as Array<{ id?: string }>;
    const current = declared.map((model) => String(model?.id ?? "")).filter(Boolean).sort();
    try {
      const snapshot = await romeo.snapshot(cfg, current);
      if (!snapshot.reachable || !snapshot.gateway.running) return;
      const desired = snapshot.fiches
        .filter((fiche) => fiche.chat && fiche.state === "ready")
        .map((fiche) => fiche.servedName)
        .sort();
      const signature = desired.join(",");
      if (signature === current.join(",")) return;
      if (lastWrite.signature === signature && Date.now() - lastWrite.at < 60000) return;
      lastWrite = { signature, at: Date.now() };
      await romeo.sync_models(cfg, live);
    } catch {
      // A background refresh must never crash the Gateway; the next tick retries.
    }
  };
  backgroundTimer = setInterval(() => void tick(), 30000);
  backgroundTimer.unref?.();
}

// CLI commands must be registered from `register`, not `setup`; mutate the
// definition in place so its feature-authoring metadata stays intact.
const featureRegister = feature.register;
feature.register = (api: any) => {
  featureRegister(api);
  api.registerCli((ctx: any) => registerCli(ctx, () => romeo.readConfig(api.pluginConfig)), {
    commands: ["romeo"],
    descriptors: [
      { name: "romeo", description: "ROMEO romeollmtool models: tunnel, gateway, launch", hasSubcommands: true },
    ],
  });
};

export default feature;
