"use client";

import { useEffect, useRef, useState } from "react";

const LIMIT = 2 * 1024 * 1024;
const inputClass = "w-full rounded-md border border-[#2f5b75] bg-[#0a2744] px-3 py-2 text-sm text-white outline-none focus:border-[#f84f63]";

export default function FeedbackDialog({ request, onClose, context = {} }) {
  const [category, setCategory] = useState("Bug Report");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [images, setImages] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reference, setReference] = useState("");
  const keyRef = useRef(null);
  const inFlight = useRef(false);
  const urls = useRef(new Set());
  const firstInput = useRef(null);
  useEffect(() => {
    firstInput.current?.focus();
    const currentUrls = urls.current;
    return () => { currentUrls.forEach((url) => URL.revokeObjectURL(url)); currentUrls.clear(); };
  }, []);

  const changed = () => { keyRef.current = null; setError(""); };
  const addImages = (files) => {
    const incoming = Array.from(files || []);
    if (!incoming.length) return;
    if (images.length + incoming.length > 5) { setError("Attach no more than five screenshots."); return; }
    if (incoming.some((file) => !["image/png", "image/jpeg"].includes(file.type) || !file.size || file.size > LIMIT)) {
      setError("Choose PNG or JPEG screenshots up to 2 MB each."); return;
    }
    const next = incoming.map((file) => { const url = URL.createObjectURL(file); urls.current.add(url); return { file, url }; });
    setImages((current) => [...current, ...next]);
    changed();
  };
  const removeImage = (url) => {
    URL.revokeObjectURL(url); urls.current.delete(url);
    setImages((current) => current.filter((image) => image.url !== url));
    changed();
  };
  const submit = async (event) => {
    event.preventDefault();
    if (inFlight.current) return;
    if (!subject.trim() || !description.trim()) { setError("Enter a subject and description."); return; }
    inFlight.current = true; setBusy(true); setError("");
    const key = keyRef.current || crypto.randomUUID(); keyRef.current = key;
    const form = new FormData();
    form.append("category", category); form.append("subject", subject); form.append("description", description); form.append("idempotency_key", key);
    if (context.reportId) form.append("report_id", context.reportId);
    if (context.raeId) form.append("rae_id", context.raeId);
    if (context.projectName) form.append("project_name", context.projectName);
    if (context.pageNumber) form.append("page_number", String(context.pageNumber));
    images.forEach(({ file }) => form.append("screenshots", file));
    try {
      const response = await request("/api/feedback", { method: "POST", body: form });
      const result = await response.json();
      setReference(result.referenceId);
    } catch (e) { setError(e.message || "Feedback could not be submitted. Please try again."); }
    finally { inFlight.current = false; setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#03121f]/80 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="feedback-title" onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(); }}
        onPaste={(e) => { if (busy || reference) return; const files = Array.from(e.clipboardData?.items || []).filter((item) => item.kind === "file" && item.type.startsWith("image/")).map((item) => item.getAsFile()).filter(Boolean); if (files.length) { e.preventDefault(); addImages(files); } }}
        className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#2a5068] bg-[#0b2b47] p-5 text-[#c8dfe1] shadow-2xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="feedback-title" className="text-lg font-semibold text-white">Feedback</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close feedback" className="rounded px-2 py-1 text-xl hover:bg-white/10 disabled:opacity-50">&times;</button>
        </div>
        {reference ? (
          <div role="status" className="space-y-4 text-sm"><p>Your feedback has been submitted. Thank you.</p><p className="break-all">Reference ID: <strong>{reference}</strong></p><button type="button" onClick={onClose} className="rounded-md bg-[#f84f63] px-4 py-2 font-semibold text-[#0a1f36]">Close</button></div>
        ) : (
          <form onSubmit={submit} className="space-y-4" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!busy) addImages(e.dataTransfer.files); }}>
            <label className="block space-y-1 text-sm"> <span>Feedback category</span><select ref={firstInput} value={category} disabled={busy} onChange={(e) => { setCategory(e.target.value); changed(); }} className={inputClass}>{["Bug Report", "Feature Request", "Performance Issue", "General Feedback"].map((value) => <option key={value}>{value}</option>)}</select></label>
            <label className="block space-y-1 text-sm"><span>Subject</span><input required maxLength={160} value={subject} disabled={busy} onChange={(e) => { setSubject(e.target.value); changed(); }} className={inputClass} /></label>
            <label className="block space-y-1 text-sm"><span>Description</span><textarea required maxLength={10000} rows={5} value={description} disabled={busy} onChange={(e) => { setDescription(e.target.value); changed(); }} className={inputClass} /></label>
            <div className="space-y-2 text-sm"><span>Attachments</span><label className="block cursor-pointer rounded-xl border border-dashed border-[#2f5b75] p-4 text-center text-xs hover:bg-white/5"><span aria-hidden="true" className="mx-auto mb-2 flex h-8 w-8 items-center justify-center rounded-full border border-[#2f5b75] text-xl leading-none text-[#c8dfe1]">+</span>Choose screenshots, drop them here, or paste from the clipboard<input type="file" accept="image/png,image/jpeg" multiple disabled={busy} className="sr-only" onChange={(e) => { addImages(e.target.files); e.target.value = ""; }} /></label><p className="text-xs text-[#9bbcc0]">Up to 5 PNG or JPEG images, 2 MB each.</p>
              {images.length > 0 && <div className="flex flex-wrap gap-3">{images.map(({ url, file }) => <div key={url} className="w-24"><img src={url} alt={`Preview of ${file.name || "screenshot"}`} className="h-20 w-24 rounded border border-[#2f5b75] object-contain" /><button type="button" disabled={busy} onClick={() => removeImage(url)} className="mt-1 text-xs text-[#ff9da9] hover:underline" aria-label={`Remove ${file.name || "screenshot"}`}>Remove</button></div>)}</div>}
            </div>
            {error && <p role="alert" className="text-sm text-[#ff9da9]">{error}</p>}
            <button type="submit" disabled={busy} className="rounded-md bg-[#f84f63] px-5 py-2.5 text-sm font-semibold text-[#0a1f36] hover:bg-[#ff667a] disabled:opacity-50">{busy ? "Submitting…" : "Submit feedback"}</button>
          </form>
        )}
      </div>
    </div>
  );
}
