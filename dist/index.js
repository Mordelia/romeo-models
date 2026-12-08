import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { contract } from "./contract.js";
import * as romeo from "./romeo.js";
export default defineFeaturePlugin({
    contract,
    name: "ROMEO Models",
    description: "Launch, stop and chat with romeollmtool models on the ROMEO supercomputer.",
    setup(api) {
        const config = () => romeo.readConfig(api.pluginConfig);
        return {
            catalog: () => romeo.snapshot(config()),
            launch: ({ fiche, projectCode, timeLimit }) => romeo.launch(config(), fiche, projectCode, timeLimit),
            stop: ({ jobId }) => romeo.stop(config(), jobId),
            gateway_start: ({ hours }) => romeo.gateway_start(config(), hours),
            logs: ({ jobId, lines }) => romeo.logs(config(), jobId, lines),
            sync_models: () => romeo.sync_models(config()),
        };
    },
});
