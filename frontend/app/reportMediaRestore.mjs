// Report metadata and media are restored as one transaction: a missing image is
// never treated as an intentional deletion. Reuse successful files on retry.
const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
  const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, ms);
  const abort = () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); };
  signal?.addEventListener("abort", abort, { once: true });
});

export async function retryRequest(request, path, { signal, attempts = 4, delay = 400, timeout = 15000, log = console } = {}) {
  for (let attempt = 1; ; attempt++) {
    const start = Date.now();
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const result = await request(path, { signal: controller.signal });
      log.info?.("[report restore] request succeeded", { path, attempt, durationMs: Date.now() - start });
      return result;
    } catch (error) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (error.name === "AbortError" && !controller.signal.aborted) throw error;
      if (controller.signal.aborted) error = new Error("Request timed out");
      log.warn?.("[report restore] request failed", { path, attempt, status: error.status, durationMs: Date.now() - start });
      if (attempt >= attempts || [400, 401, 403].includes(error.status)) throw error;
      await wait(delay * 2 ** (attempt - 1), signal);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }
}

export function mergeRestoredMedia(restored, baseline, current) {
  const merged = { ...restored };
  for (const key of new Set([...Object.keys(baseline || {}), ...Object.keys(current || {})])) {
    if (current?.[key] !== baseline?.[key] || (key in (current || {})) !== (key in (baseline || {}))) {
      if (key in (current || {})) merged[key] = current[key];
      else delete merged[key];
    }
  }
  return merged;
}

export async function restoreReportMedia(request, id, { signal, cached, onProgress, onMetadata, concurrency = 4, retryOptions = {} } = {}) {
  const started = Date.now(), log = retryOptions.log || console;
  const full = await retryRequest(async (path, options) => {
    const value = await (await request(path, options)).json();
    if (!Array.isArray(value.images)) throw new Error("The server returned an invalid image list.");
    return value;
  }, `/api/report-store/reports/${encodeURIComponent(id)}`, { ...retryOptions, signal });
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  onMetadata?.(full);
  const files = { current: {}, original: {} }, failed = [], entries = full.images;
  let next = 0, done = 0;
  onProgress?.({ total: entries.length, loaded: 0 });
  async function worker() {
    while (next < entries.length) {
      const im = entries[next++];
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        if (!im || !["current", "original"].includes(im.kind) || !im.image_id) throw new Error("Invalid image record");
        let file = cached?.[im.kind]?.[im.image_id];
        if (!file) {
          const path = `/api/report-store/reports/${encodeURIComponent(id)}/images/${encodeURIComponent(im.image_id)}?kind=${im.kind}`;
          const blob = await retryRequest(async (url, options) => {
            const response = await request(url, options), result = await response.blob();
            if (!result.size) throw new Error("Image response was empty");
            return result;
          }, path, { ...retryOptions, signal });
          file = new File([blob], im.filename || `${im.image_id}.png`, { type: im.mime || blob.type });
        }
        files[im.kind][im.image_id] = file;
      } catch (error) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        if (error.name === "AbortError") throw error;
        failed.push({ id: im?.image_id, kind: im?.kind, error });
        log.warn?.("[report restore] missing image", { id: im?.image_id, kind: im?.kind, status: error.status });
      }
      onProgress?.({ total: entries.length, loaded: ++done, failed: failed.length });
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), entries.length) }, worker));
  if (failed.length) {
    const error = new Error(`Could not restore ${failed.length} image(s).`);
    error.partial = files; error.failed = failed; throw error;
  }
  log.info?.("[report restore] completed", { reportId: id, images: entries.length, durationMs: Date.now() - started });
  return { full, files: files.current, originals: files.original };
}
