import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { contract } from "./contract.js";
import * as romeo from "./romeo.js";
export default defineFeaturePlugin({
    contract,
    name: "ROMEO Models",
    description: "Launch, stop and chat with romeollmtool models on the ROMEO supercomputer.",
    setup(api) {
        const config = () => romeo.readConfig(api.pluginConfig);
        // The live config is the only safe source inside the Gateway: shelling out to the
        // CLI would ask the Gateway that is currently awaiting this very operation.
        const provider = () => api.config?.models?.providers?.[config().providerId];
        const providerModels = () => {
            const models = provider()?.models;
            return Array.isArray(models) ? models.map((model) => String(model?.id ?? "")).filter(Boolean) : [];
        };
        return {
            catalog: () => romeo.snapshot(config(), providerModels()),
            projects: () => romeo.projects(config()),
            stats: ({ days }) => romeo.stats(config(), days),
            launch: ({ fiche, projectCode, timeLimit, reservation }) => romeo.launch(config(), fiche, projectCode, timeLimit, reservation),
            stop: ({ jobId }) => romeo.stop(config(), jobId),
            gateway_start: ({ hours }) => romeo.gateway_start(config(), hours),
            gateway_stop: ({ keepJobs }) => romeo.gateway_stop(config(), keepJobs),
            logs: ({ jobId, lines }) => romeo.logs(config(), jobId, lines),
            verify_start: ({ fiche, projectCode, timeLimit }) => romeo.verify_start(config(), fiche, projectCode, timeLimit),
            verify_status: ({ fiche }) => romeo.verify_status(config(), fiche),
            sync_models: () => romeo.sync_models(config(), provider()),
        };
    },
});
