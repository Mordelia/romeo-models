import { defineControlUiPlugin } from "openclaw/plugin-sdk/control-ui";
import { createFeatureClient } from "openclaw/plugin-sdk/feature-contract";
import { contract } from "./contract.js";
import "./control-ui.css";
const STATE_LABEL = {
    stopped: "arrêté",
    pending: "en file",
    starting: "démarrage",
    ready: "prêt",
    failed: "échec",
};
const STATE_ORDER = { ready: 0, starting: 1, pending: 2, failed: 3, stopped: 4 };
const CODE_KEY = "romeo-models.projectCode";
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    if (text !== undefined)
        node.textContent = text;
    return node;
}
function hoursLeft(expiresAt) {
    if (!expiresAt)
        return "";
    const hours = Math.max(0, Math.round((expiresAt - Date.now() / 1000) / 360) / 10);
    return `${hours} h restantes`;
}
function mount(container, context) {
    const feature = createFeatureClient(contract, context.host);
    let presented = context.presented;
    let timer = null;
    let snapshot = null;
    let search = "";
    let category = "";
    let busy = false;
    const root = el("section", "romeo-page");
    const head = el("header", "romeo-head");
    const title = el("h1", undefined, "ROMEO");
    const status = el("p", "romeo-status", "connexion…");
    const controls = el("div", "romeo-controls");
    const codeInput = el("input", "romeo-code");
    codeInput.placeholder = "code projet";
    codeInput.setAttribute("aria-label", "Code projet Slurm");
    codeInput.value = localStorage.getItem(CODE_KEY) ?? "";
    codeInput.oninput = () => localStorage.setItem(CODE_KEY, codeInput.value.trim());
    const gatewayButton = el("button", "romeo-btn", "Démarrer la gateway");
    const syncButton = el("button", "romeo-btn", "Synchroniser les modèles");
    controls.append(codeInput, gatewayButton, syncButton);
    const banner = el("p", "romeo-banner");
    banner.hidden = true;
    const filters = el("div", "romeo-filters");
    const searchInput = el("input", "romeo-search");
    searchInput.placeholder = "filtrer…";
    searchInput.setAttribute("aria-label", "Filtrer les fiches");
    searchInput.oninput = () => {
        search = searchInput.value.trim().toLowerCase();
        render();
    };
    const categorySelect = el("select", "romeo-category");
    categorySelect.setAttribute("aria-label", "Catégorie");
    categorySelect.onchange = () => {
        category = categorySelect.value;
        render();
    };
    filters.append(searchInput, categorySelect);
    const table = el("table", "romeo-table");
    const tbody = el("tbody");
    table.append(el("thead"), tbody);
    const headerRow = el("tr");
    for (const label of ["Fiche", "Moteur", "Ressources", "État", "Actions"]) {
        headerRow.append(el("th", undefined, label));
    }
    table.querySelector("thead").append(headerRow);
    const dialog = el("dialog", "romeo-dialog");
    const dialogTitle = el("h2");
    const dialogBody = el("pre", "romeo-logs");
    const dialogClose = el("button", "romeo-btn", "Fermer");
    dialogClose.onclick = () => dialog.close();
    dialog.append(dialogTitle, dialogBody, dialogClose);
    head.append(title, status, controls, banner);
    root.append(head, filters, table, dialog);
    container.append(root);
    function fail(message) {
        banner.textContent = message;
        banner.hidden = false;
    }
    function clearError() {
        banner.hidden = true;
    }
    function projectCode() {
        const code = codeInput.value.trim();
        if (!code)
            throw new Error("renseigne le code projet Slurm");
        return code;
    }
    async function call(operation, input) {
        if (busy)
            return null;
        busy = true;
        clearError();
        try {
            return (await feature.invoke(operation, input));
        }
        catch (error) {
            fail(error instanceof Error ? error.message : String(error));
            return null;
        }
        finally {
            busy = false;
        }
    }
    async function refresh() {
        const next = await call("catalog", {});
        if (!next || context.signal.aborted)
            return;
        snapshot = next;
        if (!codeInput.value && next.projectCode)
            codeInput.value = next.projectCode;
        render();
    }
    function render() {
        if (!snapshot)
            return;
        const gateway = snapshot.gateway;
        status.textContent = snapshot.reachable
            ? gateway.running
                ? `gateway ${gateway.port ?? ""} · ${hoursLeft(gateway.expiresAt)} · ${gateway.ready.length} modèle(s) prêt(s)`
                : "gateway arrêtée — lance-la pour rendre les modèles accessibles"
            : "ROMEO injoignable";
        gatewayButton.hidden = gateway.running;
        const categories = [...new Set(snapshot.fiches.flatMap((f) => f.categories))].sort();
        if (categorySelect.options.length !== categories.length + 1) {
            categorySelect.replaceChildren(el("option", undefined, "toutes catégories"));
            categorySelect.options[0].value = "";
            for (const value of categories) {
                const option = el("option", undefined, value);
                option.value = value;
                categorySelect.append(option);
            }
            categorySelect.value = category;
        }
        const declared = new Set(snapshot.providerModels);
        const rows = snapshot.fiches
            .filter((f) => !search || `${f.name} ${f.id} ${f.model}`.toLowerCase().includes(search))
            .filter((f) => !category || f.categories.includes(category))
            .sort((a, b) => (STATE_ORDER[a.state] ?? 9) - (STATE_ORDER[b.state] ?? 9) || a.name.localeCompare(b.name));
        tbody.replaceChildren();
        for (const fiche of rows) {
            const row = el("tr", `romeo-row romeo-${fiche.state}`);
            const nameCell = el("td");
            nameCell.append(el("strong", undefined, fiche.name));
            if (fiche.verified !== "true")
                nameCell.append(el("span", "romeo-badge", fiche.verified));
            if (!declared.has(fiche.servedName))
                nameCell.append(el("span", "romeo-badge romeo-warn", "non déclaré"));
            nameCell.append(el("div", "romeo-sub", fiche.id));
            const engineCell = el("td");
            engineCell.append(el("div", undefined, fiche.engine));
            engineCell.append(el("div", "romeo-sub", fiche.model.split("/").pop() ?? fiche.model));
            const resources = el("td", undefined, `${fiche.nodes}×${fiche.gpus} GPU · ${fiche.memory}`);
            const stateCell = el("td");
            const badge = el("span", `romeo-state romeo-${fiche.state}`, STATE_LABEL[fiche.state] ?? fiche.state);
            stateCell.append(badge);
            if (fiche.jobId)
                stateCell.append(el("div", "romeo-sub", `job ${fiche.jobId}`));
            if (fiche.startEstimate)
                stateCell.append(el("div", "romeo-sub", `début ${fiche.startEstimate}`));
            if (fiche.reason)
                stateCell.append(el("div", "romeo-sub", fiche.reason));
            const actions = el("td", "romeo-actions");
            if (fiche.state === "stopped" || fiche.state === "failed") {
                const launchButton = el("button", "romeo-btn romeo-primary", "Lancer");
                launchButton.onclick = async () => {
                    launchButton.disabled = true;
                    try {
                        const code = projectCode();
                        const result = await call("launch", { fiche: fiche.id, projectCode: code, timeLimit: snapshot.timeLimit });
                        if (result)
                            await refresh();
                    }
                    catch (error) {
                        fail(error instanceof Error ? error.message : String(error));
                    }
                    finally {
                        launchButton.disabled = false;
                    }
                };
                actions.append(launchButton);
            }
            if (fiche.jobId && (fiche.state === "pending" || fiche.state === "starting" || fiche.state === "ready")) {
                const stopButton = el("button", "romeo-btn", "Annuler");
                stopButton.onclick = async () => {
                    if (!confirm(`Annuler le job ${fiche.jobId} ?`))
                        return;
                    stopButton.disabled = true;
                    if (await call("stop", { jobId: fiche.jobId }))
                        await refresh();
                    stopButton.disabled = false;
                };
                actions.append(stopButton);
            }
            if (fiche.state === "ready") {
                const chatButton = el("button", "romeo-btn romeo-primary", "Ouvrir le chat");
                chatButton.onclick = async () => {
                    chatButton.disabled = true;
                    try {
                        await openChat(fiche);
                    }
                    catch (error) {
                        fail(error instanceof Error ? error.message : String(error));
                    }
                    finally {
                        chatButton.disabled = false;
                    }
                };
                actions.append(chatButton);
            }
            if (fiche.jobId) {
                const logsButton = el("button", "romeo-btn", "Logs");
                logsButton.onclick = async () => {
                    const result = await call("logs", { jobId: fiche.jobId, lines: 120 });
                    if (!result)
                        return;
                    dialogTitle.textContent = `Logs · ${fiche.name}`;
                    dialogBody.textContent = result.text;
                    dialog.showModal();
                };
                actions.append(logsButton);
            }
            row.append(nameCell, engineCell, resources, stateCell, actions);
            tbody.append(row);
        }
        if (!rows.length) {
            const row = el("tr");
            const cell = el("td", "romeo-empty", "aucune fiche");
            cell.colSpan = 5;
            row.append(cell);
            tbody.append(row);
        }
    }
    async function openChat(fiche) {
        const agentId = context.host.agents.defaultId ?? context.host.agents.selectedId;
        if (!agentId)
            throw new Error("aucun agent sélectionné");
        const model = `${snapshot.provider}/${fiche.servedName}`;
        const sessionKey = await context.host.sessions.create({ agentId, displayName: `ROMEO · ${fiche.name}` });
        if (!sessionKey)
            throw new Error("création de session refusée");
        await context.host.sessions.patch({ sessionKey, agentId }, { model });
        if (context.host.dock) {
            context.host.dock.openSession({ sessionKey, agentId, label: fiche.name, context: { page: "romeo" } });
        }
        else {
            context.host.sessions.open({ sessionKey, agentId });
        }
    }
    gatewayButton.onclick = async () => {
        gatewayButton.disabled = true;
        if (await call("gateway_start", { hours: 24 }))
            await refresh();
        gatewayButton.disabled = false;
    };
    syncButton.onclick = async () => {
        syncButton.disabled = true;
        const result = await call("sync_models", {});
        syncButton.disabled = false;
        if (result) {
            fail(`${result.count} modèles déclarés dans OpenClaw. Redémarre le Gateway si le sélecteur ne les voit pas encore.`);
            await refresh();
        }
    };
    void refresh();
    timer = setInterval(() => {
        if (presented && !busy)
            void refresh();
    }, 8000);
    return {
        update(next) {
            presented = next.presented;
            if (presented)
                void refresh();
        },
        dispose() {
            if (timer)
                clearInterval(timer);
            root.remove();
        },
    };
}
export default defineControlUiPlugin({
    id: contract.pluginId,
    activate(host) {
        host.ui.registerNavigation({ id: "romeo", label: "ROMEO", page: { id: "romeo" }, icon: "terminal" });
        host.ui.registerPage({ id: "romeo", label: "ROMEO", mount });
    },
});
