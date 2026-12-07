import test from "node:test";
import assert from "node:assert/strict";
import { mergeRestoredMedia, restoreReportMedia, retryRequest } from "./reportMediaRestore.mjs";

const silent = { info() {}, warn() {} };
const response = (value) => ({ json: async () => value, blob: async () => new Blob([value], { type: "image/png" }) });
const options = { retryOptions: { delay: 1, log: silent } };

test("retries service startup failures and restores images with bounded parallel requests", async () => {
  let metadataAttempts = 0, active = 0, peak = 0;
  const images = Array.from({ length: 18 }, (_, i) => ({ image_id: `image${i}`, kind: "current" }));
  const request = async (path) => {
    if (!path.includes("/images/")) {
      if (++metadataAttempts < 3) { const error = new Error("not ready"); error.status = 503; throw error; }
      return response({ images, editor_states: { sample: { canvas: { w: 100 } } } });
    }
    active++; peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active--; return response("image data");
  };
  const result = await restoreReportMedia(request, "report", { ...options, concurrency: 3 });
  assert.equal(metadataAttempts, 3); assert.equal(Object.keys(result.files).length, 18);
  assert.ok(peak <= 3); assert.equal(result.full.editor_states.sample.canvas.w, 100);
});

test("retains successful images for manual retry and does not accept incomplete restoration", async () => {
  let broken = true, calls = 0;
  const request = async (path) => {
    if (!path.includes("/images/")) return response({ images: [{ image_id: "one", kind: "current" }, { image_id: "two", kind: "current" }] });
    calls++;
    if (path.includes("/two?") && broken) { const error = new Error("unavailable"); error.status = 503; throw error; }
    return response("data");
  };
  let partial;
  await assert.rejects(restoreReportMedia(request, "report", options), (error) => { partial = error.partial; return error.failed.length === 1; });
  assert.ok(partial.current.one); assert.equal(partial.current.two, undefined);
  broken = false; const before = calls;
  const result = await restoreReportMedia(request, "report", { ...options, cached: partial });
  assert.equal(calls - before, 1); assert.deepEqual(Object.keys(result.files).sort(), ["one", "two"]);
});

test("aborts an outdated request during retry", async () => {
  const controller = new AbortController();
  const operation = retryRequest(async () => { throw new Error("offline"); }, "/api/test", { signal: controller.signal, delay: 100, log: silent });
  controller.abort();
  await assert.rejects(operation, { name: "AbortError" });
});

test("retries an empty image response", async () => {
  let calls = 0;
  const request = async (path) => !path.includes("/images/") ? response({ images: [{ image_id: "one", kind: "current" }] }) : response(++calls === 1 ? "" : "data");
  const result = await restoreReportMedia(request, "report", options);
  assert.equal(calls, 2); assert.equal(result.files.one.size, 4);
});

test("times out a stalled request and retries after the service becomes responsive", async () => {
  let calls = 0;
  const result = await retryRequest((_, { signal }) => {
    if (++calls > 1) return Promise.resolve("ready");
    return new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
  }, "/api/test", { timeout: 5, delay: 1, log: silent });
  assert.equal(result, "ready"); assert.equal(calls, 2);
});

test("reports missing image rows instead of treating a 404 as successful", async () => {
  const request = async (path) => {
    if (!path.includes("/images/")) return response({ images: [{ image_id: "missing", kind: "current" }] });
    const error = new Error("not found"); error.status = 404; throw error;
  };
  await assert.rejects(restoreReportMedia(request, "report", options), (error) => error.failed[0].id === "missing");
});

test("preserves additions, replacements and deletions made while images load", () => {
  const original = {}, replacement = {}, added = {}, downloaded = {};
  const baseline = { keep: original, replaced: original, removed: original };
  const current = { keep: original, replaced: replacement, added };
  const restored = { keep: downloaded, replaced: downloaded, removed: downloaded, serverOnly: downloaded };
  assert.deepEqual(mergeRestoredMedia(restored, baseline, current), { keep: downloaded, replaced: replacement, added, serverOnly: downloaded });
});

test("delivers report details before slow image downloads finish", async () => {
  let release;
  const imageReady = new Promise((resolve) => { release = resolve; });
  let metadataReceived = false, completed = false;
  const request = async (path) => {
    if (!path.includes("/images/")) return response({ images: [{ image_id: "one", kind: "current" }], snapshot: { data: { title: "Report" } } });
    await imageReady; return response("image data");
  };
  const pending = restoreReportMedia(request, "report", { ...options, onMetadata: (full) => { metadataReceived = full.snapshot.data.title === "Report"; } }).then(() => { completed = true; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(metadataReceived, true); assert.equal(completed, false);
  release(); await pending; assert.equal(completed, true);
});
