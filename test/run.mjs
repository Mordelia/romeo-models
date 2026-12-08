import assert from "node:assert/strict";
import test from "node:test";
import { modelId, parseCatalog, parseJobs, readConfig, readyFiches, shellQuote } from "../dist/romeo.js";

test("shellQuote survives single quotes", () => {
  assert.equal(shellQuote("plain"), "'plain'");
  assert.equal(shellQuote("a'b"), "'a'\\''b'");
});

test("modelId follows engines/common.py", () => {
  assert.equal(modelId({ engine: "vllm", vllm: { model: "org/Model", served_model_name: "served" } }), "served");
  assert.equal(modelId({ engine: "vllm", vllm: { model: "org/Model" } }), "org/Model");
  assert.equal(modelId({ engine: "llamaserver", llamaserver: { model: "/data/My-Model.gguf" } }), "My-Model");
  assert.equal(modelId({ engine: "vllm", vllm: { model: "/data/dir-model" } }), "dir-model");
});

test("parseCatalog keys by filename and lets a perso fiche override the catalog", () => {
  const stream = [
    "@@@ /apps/catalog/alpha.yaml",
    "display_name: Catalog alpha",
    "engine: vllm",
    "category: [general]",
    "@@@ /home/u/.romeollmtool/configs/beta.yaml",
    "display_name: Beta",
    "engine: sglang",
    "@@@ /home/u/.romeollmtool/configs/alpha.yaml",
    "display_name: Overridden alpha",
  ].join("\n");
  const fiches = parseCatalog(stream);
  assert.equal(fiches.size, 2);
  assert.equal(fiches.get("alpha").display_name, "Overridden alpha");
  assert.equal(fiches.get("beta").engine, "sglang");
});

test("parseCatalog ignores a malformed fiche without losing the others", () => {
  const stream = ["@@@ /c/broken.yaml", "key: [unclosed", "@@@ /c/good.yaml", "engine: vllm"].join("\n");
  const fiches = parseCatalog(stream);
  assert.deepEqual([...fiches.keys()], ["good"]);
});

test("parseJobs maps the comment back to the fiche", () => {
  const section = [
    "854092|romeollmtool-dsh-deepseek|RUNNING|romeo-a[052-053]|romeollmtool;id=dsh-deepseek;model=m;engine=vllm|2026-12-08T08:58:00",
    "854100|romeollmtool-other|PENDING|(Priority)|romeollmtool;id=other;model=o;engine=sglang|2026-12-08T14:00:00",
  ].join("\n");
  const jobs = parseJobs(section);
  assert.equal(jobs.get("dsh-deepseek").jobId, "854092");
  assert.equal(jobs.get("dsh-deepseek").state, "RUNNING");
  assert.equal(jobs.get("other").start, "2026-12-08T14:00:00");
});

test("readConfig applies defaults and ignores wrong types", () => {
  const cfg = readConfig({ sshHost: "romeo2", refreshSeconds: "fast", unknown: 1 });
  assert.equal(cfg.sshHost, "romeo2");
  assert.equal(cfg.refreshSeconds, 8);
  assert.equal(cfg.providerId, "vllm");
});

test("readyFiches ignores models the gateway has not loaded yet", () => {
  const payload = {
    data: [
      { id: "Qwen/Qwen3.8-27B", ready: false, fiches: ["qwen3.8-27b-vllm"] },
      { id: "dsh-deepseek-v4.1-flash-1017-1m", ready: true, fiches: ["dsh-deepseek-v4.1-flash-1017-1m"] },
    ],
  };
  assert.deepEqual(readyFiches(payload), ["dsh-deepseek-v4.1-flash-1017-1m"]);
  assert.deepEqual(readyFiches({ data: [] }), []);
  assert.deepEqual(readyFiches({}), []);
});
