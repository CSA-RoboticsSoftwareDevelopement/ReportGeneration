"use client";

import { cloneElement, useCallback, useEffect, useRef, useState,useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import PageSurface from "./studio/PageSurface";
import { api, downloadUrl } from "./studio/api";
import { Btn, Icon, INPUT, LABEL } from "./studio/ui";

/* A4 in PDF points: the report engine always builds A4 pages, and it reports image positions in points. */
const PAGE_W = 595.2756;
const PAGE_H = 841.8898;

const Glyph = ({ children, className = "h-[18px] w-[18px]" }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">{children}</svg>
);
const ImagePlusIcon = (p) => <Glyph {...p}><path d="M14 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7" /><path d="M4 16l4.5-4.5 3.5 3.5 2-2" /><path d="M18 3v6M15 6h6" /></Glyph>;
const PencilIcon = (p) => <Glyph {...p}><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></Glyph>;
const SwapIcon = (p) => <Glyph {...p}><path d="M4 8h13l-3-3M20 16H7l3 3" /></Glyph>;
const TrashIcon = (p) => <Glyph {...p}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></Glyph>;
const MoveIcon = (p) => <Glyph {...p}><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" /></Glyph>;
const SparkleIcon = (p) => <Glyph {...p}><path d="M10 4l1.8 4.9L16.7 10.7l-4.9 1.8L10 17.4l-1.8-4.9L3.3 10.7l4.9-1.8zM18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z" /></Glyph>;
const FocusEnterIcon = (p) => <Glyph {...p}><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" /></Glyph>;
const FocusExitIcon = (p) => <Glyph {...p}><path d="M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7" /></Glyph>;
const FocusNextIcon = (p) => <Glyph {...p}><path d="M5 12h14" /><path d="M12 5l7 7-7 7" /></Glyph>;
const SearchIcon = (p) => <Glyph {...p}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></Glyph>;
const EyeIcon = (p) => <Glyph {...p}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></Glyph>;
const DownloadIcon = (p) => <Glyph {...p}><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></Glyph>;
const ArrowLeftIcon = (p) => <Glyph {...p}><path d="M19 12H5" /><path d="M12 19l-7-7 7-7" /></Glyph>;
const ArrowRightIcon = (p) => <Glyph {...p}><path d="M5 12h14" /><path d="M12 5l7 7-7 7" /></Glyph>;
const ArrowUpIcon = (p) => <Glyph {...p}><path d="M12 19V5" /><path d="m5 12 7-7 7 7" /></Glyph>;
const ArrowDownIcon = (p) => <Glyph {...p}><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></Glyph>;
const CloseIcon = (p) => <Glyph {...p}><path d="M6 6l12 12M18 6L6 18" /></Glyph>;
const FieldsIcon = (p) => <Glyph {...p}><path d="M4 5h16M4 12h16M4 19h10" /></Glyph>;
const OcrIcon = (p) => <Glyph {...p}><path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3" /><path d="M8 15l2.5-6 2.5 6M9 13h3" /></Glyph>;

/* Toolbar glyphs recreated to match the supplied reference screenshot. */
const ToolbarSelectIcon = (p) => <Glyph {...p}>
  <path d="M5 3.5 18.8 14l-6.2 1.1-2.2 5.3L5 3.5Z" />
  <path d="m14.4 4.1 1.2-2M19.1 7.2l2.2-.3M18.7 10.2l1.8 1.1" />
</Glyph>;
const ToolbarPencilIcon = (p) => <Glyph {...p}>
  <path d="m4 16.8 11.9-11.9a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L8 20.8 3 22l1-5.2Z" />
  <path d="m14.5 6.3 3.2 3.2M4 17l3 3" />
</Glyph>;
const ToolbarImagePlusIcon = (p) => <Glyph {...p}>
  <rect x="3" y="4" width="16" height="16" rx="2.2" />
  <path d="m4.5 16 4.2-4.2 3.1 3.1 2.1-2.1 3.1 3.1M17.5 3v6M14.5 6h6" />
</Glyph>;
const ToolbarTableIcon = (p) => <Glyph {...p}>
  <rect x="3" y="4" width="18" height="16" rx="1.8" />
  <path d="M3 9.5h18M9 4v16M15 4v16" />
</Glyph>;
const ToolbarTextPlusIcon = (p) => <Glyph {...p}>
  <path d="M3.5 6h13M10 6v13M6.5 19h7" />
  <path d="M18 14v7M14.5 17.5h7" />
</Glyph>;

/* AI suggestions shown inside the right-hand bar, next to the image they describe */
function AiSidePanel({ file, result, status, error, onRegenerate, onDiscard, onApprove, onClose }) {
  const [url, setUrl] = useState("");
  const [caption, setCaption] = useState("");
  const [description, setDescription] = useState("");
  const [observations, setObservations] = useState("");

  useEffect(() => {
    if (!file) { setUrl(""); return undefined; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);

  useEffect(() => {
    setCaption(result?.suggestions?.caption || "");
    setDescription(result?.suggestions?.description || "");
    setObservations((result?.suggestions?.observations || []).join("\n"));
  }, [result]);

  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === "Escape" && !/INPUT|TEXTAREA/.test(event.target?.tagName || "")) onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const extracted = Object.entries(result?.extracted_values || {});
  const field = "w-full rounded-lg border border-[#2d5871] bg-[#061d31]/70 px-3 py-2 text-xs text-white outline-none focus:border-[#8ec5ff]";
  const lbl = "mb-1 block text-[11px] font-semibold text-[#c8dfe1]";

  return (
    <>
      <div className="flex shrink-0 items-center justify-between px-5 py-3">
        <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-white">
          AI Suggestions <SparkleIcon className="h-4 w-4" />
        </span>
        <button type="button" onClick={onClose} aria-label="Close AI suggestions" title="Close AI suggestions"
          className="grid h-7 w-7 place-items-center rounded-full bg-[#f84f63] text-[#081f35] transition hover:bg-[#ff6377]"><CloseIcon className="h-4 w-4" /></button>
      </div>

      <div className="studio-scroll min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden px-4 pb-3">
        {url ? <img src={url} alt="Selected figure" className="max-h-56 w-full rounded-lg border border-[#2d5871] bg-[#061d31] object-contain" /> : null}

        {result ? (
          <>
            {result.analysis_type ? <p className="rounded-lg border border-cyan-200/15 bg-cyan-200/10 px-3 py-2 text-xs text-[#c8dfe1]"><b>Detected:</b> {result.analysis_type}</p> : null}
            <label className="block"><span className={lbl}>Suggested caption</span>
              <input value={caption} onChange={(e) => setCaption(e.target.value)} className={field} /></label>
            <label className="block"><span className={lbl}>Engineering description</span>
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={5} className={`${field} resize-y`} /></label>
            <label className="block"><span className={lbl}>Observations (one per line)</span>
              <textarea value={observations} onChange={(e) => setObservations(e.target.value)} rows={4} className={`${field} resize-y`} /></label>
            {extracted.length ? (
              <div className="rounded-lg border border-[#2d5871] bg-[#103a55] p-3 text-xs text-[#e5f2f3]">
                <p className="mb-2 font-semibold text-white">Extracted values <span className="font-normal text-amber-200">(unverified)</span></p>
                {extracted.map(([name, value]) => <p key={name} className="mb-1"><b>{name}:</b> {value?.value ?? "Unreadable"}{value?.unit ? ` ${value.unit}` : ""}</p>)}
              </div>
            ) : null}
            {(result.warnings || []).map((warning, i) => <p key={i} className="rounded-lg border border-amber-200/20 bg-amber-200/10 px-3 py-2 text-xs text-amber-100">{warning}</p>)}
          </>
        ) : (
          <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-[#2d5871] px-4 py-8 text-center text-xs text-[#c8dfe1]">
            {status === "loading" ? <><span className="h-2 w-2 animate-pulse rounded-full bg-[#8ec5ff]" />Analysing the image locally…</> : error || "No suggestions are available yet."}
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-[#16324c] px-4 py-3">
        <button type="button" onClick={onDiscard} className="rounded-lg border border-[#2d5871] px-3 py-2 text-xs font-semibold text-[#c8dfe1] hover:bg-white/10">Discard</button>
        <button type="button" onClick={onRegenerate} disabled={status === "loading"} className="rounded-lg border border-[#8ec5ff]/60 px-3 py-2 text-xs font-semibold text-[#c8dfe1] disabled:opacity-50">{status === "loading" ? "Analysing…" : "Regenerate"}</button>
        {result ? <button type="button" onClick={() => onApprove({ caption, description, observations: observations.split("\n").map((item) => item.trim()).filter(Boolean) })} className="rounded-lg bg-[#f84f63] px-3 py-2 text-xs font-bold text-[#081f35] hover:bg-[#ff6377]">Approve and insert</button> : null}
      </div>
    </>
  );
}

/* A thumbnail that only renders once it scrolls near the viewport, so long reports stay fast. */
function LazyThumb({ pdf, number, scale, height, version, active, onClick }) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return undefined;
    const io = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return (
    <button ref={ref} type="button" data-thumb={number} onClick={onClick} aria-label={`Go to page ${number}`} aria-current={active ? "page" : undefined}
      className={`relative block w-full overflow-hidden rounded-md border-2 bg-white transition ${active ? "border-[#f84f63] shadow-[0_0_0_3px_rgba(248,79,99,.25)]" : "border-transparent hover:border-[#7fd3c9]/70"}`}
      style={{ minHeight: seen ? undefined : height }}>
      {seen ? <PageSurface pdf={pdf} pageNumber={number} scale={scale} tool="thumb" version={version} maxDpr={1} /> : null}
      <span className={`absolute bottom-1 left-1 rounded px-1.5 text-[10px] font-bold ${active ? "bg-[#f84f63] text-[#081f35]" : "bg-[#081f35]/85 text-[#c8dfe1]"}`}>{number}</span>
    </button>
  );
}

function LiveThumb({ number, active, onClick, renderThumbnail }) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return undefined;
    const io = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return (
    <button ref={ref} type="button" data-thumb={number} onClick={onClick} aria-label={`Go to page ${number}`} aria-current={active ? "page" : undefined}
      className={`relative block w-full overflow-hidden rounded-md border-2 bg-white transition ${active ? "border-[#f84f63] shadow-[0_0_0_3px_rgba(248,79,99,.25)]" : "border-transparent hover:border-[#7fd3c9]/70"}`}>
      {seen ? renderThumbnail?.(number) : <span className="block aspect-[.773] w-full bg-white" />}
      <span className={`absolute bottom-1 left-1 rounded px-1.5 text-[10px] font-bold ${active ? "bg-[#f84f63] text-[#081f35]" : "bg-[#081f35]/85 text-[#c8dfe1]"}`}>{number}</span>
    </button>
  );
}

/* A full-size page for the Preview & Download popup; renders only when it scrolls near the viewport. */
function LazyPage({ pdf, number, scale, width, height, version }) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return undefined;
    const io = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return (
    <div ref={ref} data-preview-page={number} className="mx-auto bg-white shadow-[0_2px_14px_rgba(0,0,0,.4)]" style={{ width, minHeight: height }}>
      {seen ? <PageSurface pdf={pdf} pageNumber={number} scale={scale} tool="thumb" version={version} maxDpr={1.5} /> : null}
    </div>
  );
}

const AlignIcon = ({ kind, ...p }) => {
  const d = { left: "M4 6h16M4 10h10M4 14h16M4 18h10", center: "M4 6h16M7 10h10M4 14h16M7 18h10", right: "M4 6h16M10 10h10M4 14h16M10 18h10", justify: "M4 6h16M4 10h16M4 14h16M4 18h16" }[kind];
  return <Glyph {...p}><path d={d} /></Glyph>;
};
const ALIGNS = [["left", "Align left"], ["center", "Align centre"], ["right", "Align right"], ["justify", "Justify"]];
const readTb = (v) => { try { const o = typeof v === "string" ? JSON.parse(v) : v; return o && typeof o === "object" ? o : null; } catch { return null; } };
const readSubsections = (v) => { try { const o = JSON.parse(String(v || "[]")); return Array.isArray(o) ? o : []; } catch { return []; } };
const r1 = (v) => Math.round(v * 10) / 10;

const TOOLS = [
  { id: "select", label: "Select (V)", icon: "cursor", hint: "Select, move or resize an added image, text box or table." },
  { id: "textbox", label: "Add text (A)", icon: "text", hint: "Click where the text should go, then type. It uses the report's own font, size and margins." },
  { id: "table", label: "Add table (G)", icon: "table", hint: "Drag on the page to size a table. Click any cell to type; Tab moves to the next cell and adds a row at the end." },
];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PH = /\[ ([^\]]+?) \]/g;

/* ---- tables ----
   Stored in the report data as JSON under `tbl__<id>`:
   { sec, rel, page, top, x, w, h, rows, cols, headerRow, cellText[][], title, style } */

const TABLE_STYLE = {
  preset: "blue",
  headerFill: "#dceaf7",
  bodyFill: "#ffffff",
  bandFill: "#f1f6fb",
  border: "#4f81bd",
  borderW: 0.5, /* points */
  text: "#000000",
  fontSize: 10, /* points */
  fontFamily: "Calibri, Carlito, Arial, sans-serif",
  align: "center",
  headerBold: true,
};
const TABLE_ROW_PT = 16; /* height of one row (points): a single line of text plus a little padding */
const normTbl = (t) => {
  const rows = Math.max(1, Math.round(Number(t?.rows)) || 1);
  const cols = Math.max(1, Math.round(Number(t?.cols)) || 1);
  const cellText = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => String(t?.cellText?.[r]?.[c] ?? "")));
  return { ...t, rows, cols, cellText, style: { ...TABLE_STYLE, ...(t?.style || {}) } };
};

/* The table as it appears in the PDF, drawn live on top of the page so it can be edited like a Word table. */
function TableOverlay({ t, pxPerPt, rowPx, active, onDraft, onBlurCell, onKeyCell }) {
  const st = { ...TABLE_STYLE, ...(t.style || {}) };
  const fs = Math.max(6, st.fontSize * pxPerPt);
  const lh = fs * 1.25;
  const bw = Math.max(1, st.borderW * pxPerPt);
  const padTop = Math.max(1, (rowPx - lh) / 2);
  const line = `${bw}px solid ${st.border}`;
  const cells = [];
  for (let r = 0; r < t.rows; r++) {
    for (let c = 0; c < t.cols; c++) {
      const head = !!t.headerRow && r === 0;
      const band = !head && !!t.bandedRows && (r - (t.headerRow ? 1 : 0)) % 2 === 1;
      const isActive = !!active && active.r === r && active.c === c;
      const val = t.cellText[r][c];
      cells.push(
        <div key={`${r}-${c}`} className="relative min-h-0 min-w-0 overflow-hidden"
          style={{
            background: head ? st.headerFill : band ? st.bandFill : st.bodyFill,
            borderRight: c < t.cols - 1 ? line : "none",
            borderBottom: r < t.rows - 1 ? line : "none",
            fontWeight: head && st.headerBold ? 700 : 400,
          }}>
          {isActive ? (
            <textarea autoFocus defaultValue={val}
              className={`pointer-events-auto absolute inset-0 h-full w-full resize-none overflow-hidden bg-transparent px-1 outline-none ${st.align === "left" ? "text-left" : st.align === "right" ? "text-right" : "text-center"}`}
              style={{ paddingTop: padTop, lineHeight: `${lh}px`, fontFamily: "inherit", fontSize: "inherit", fontWeight: "inherit", color: "inherit", boxShadow: "inset 0 0 0 2px #2f80ff" }}
              onPointerDown={(e) => e.stopPropagation()}
              onFocus={(e) => { const n = e.target.value.length; e.target.setSelectionRange(n, n); }}
              onChange={(e) => onDraft(r, c, e.target.value)}
              onBlur={() => onBlurCell()}
              onKeyDown={(e) => onKeyCell(e, r, c)} />
          ) : (
            <div className="flex h-full items-center justify-center overflow-hidden whitespace-pre-wrap break-words px-1 text-center" style={{ lineHeight: `${lh}px` }}>{val}</div>
          )}
        </div>
      );
    }
  }
  return (
    <div className="pointer-events-none absolute inset-0 grid bg-white"
      style={{
        gridTemplateColumns: `repeat(${t.cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${t.rows}, minmax(0, 1fr))`,
        border: line, color: st.text, fontFamily: st.fontFamily, fontSize: fs,
      }}>
      {cells}
    </div>
  );
}

const normaliseFieldName = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function fieldForPlaceholder(text, section) {
  const fields = Array.isArray(section?.fields) ? section.fields : [];
  const raw = String(text || "");
  const labels = [...raw.matchAll(PH)].map((match) => normaliseFieldName(match[1]));
  if (!labels.length && raw.trim()) labels.push(normaliseFieldName(raw));
  for (const label of labels) {
    const exact = fields.find((field) => normaliseFieldName(field.label) === label);
    if (exact) return exact;
    const contained = fields.filter((field) => {
      const name = normaliseFieldName(field.label);
      return name && (label.includes(name) || name.includes(label));
    });
    if (contained.length === 1) return contained[0];
    if (label.includes("stress")) return fields.find((field) => /_stress$/i.test(field.id));
    if (label.includes("deformation")) return fields.find((field) => /_def$/i.test(field.id));
    if (label.includes("location")) return fields.find((field) => /_loc$/i.test(field.id));
  }
  return null;
}

/* ---- map an edited line back to report fields ---- */
function mapEdit(oldT, newT, secId, schema, data) {
  const secs = schema.sections;
  const own = secs.find((s) => s.id === secId)?.fields || [];
  const fields = [...own, ...schema.general, ...secs.flatMap((s) => s.fields)];
  const byLabel = new Map();
  fields.forEach((f) => { if (!byLabel.has(f.label)) byLabel.set(f.label, f); });
  const byId = new Map(fields.map((f) => [f.id, f]));
  const m = /^a(\d)$/.exec(secId || "");
  if (m) {
    byLabel.set("stress", byId.get(`a${m[1]}_stress`));
    byLabel.set("deformation", byId.get(`a${m[1]}_def`));
  }
  const out = [];
  const push = (f, raw) => {
    if (!f) return;
    let v = String(raw || "").trim();
    if (!v || /^\[ .* \]$/.test(v)) return;
    if (f.type === "date") {
      const d = /^(\d{2})-(\d{2})-(\d{4})$/.exec(v);
      if (d) v = `${d[3]}-${d[2]}-${d[1]}`;
    }
    if (f.type === "number") {
      v = v.replace(/[,\s]/g, "");
      if (v === "" || Number.isNaN(Number(v))) return;
    }
    if (!out.some((o) => o.id === f.id)) out.push({ id: f.id, label: f.label, from: data[f.id] ?? "", to: v });
  };

  const labels = [], lit = [];
  let last = 0, mm;
  PH.lastIndex = 0;
  while ((mm = PH.exec(oldT))) { lit.push(oldT.slice(last, mm.index)); labels.push(mm[1]); last = mm.index + mm[0].length; }
  lit.push(oldT.slice(last));
  if (labels.length) {
    const r = new RegExp("^" + lit.map(esc).join("(.*?)") + "$", "s").exec(newT);
    if (r) labels.forEach((l, i) => push(byLabel.get(l), r[i + 1] || ""));
    return out;
  }

  // filled value: find the changed token and match it to a stored value
  const a = oldT, b = newT;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  let os = i, oe = a.length - j, ns = i, ne = b.length - j;
  while (os > 0 && !/\s/.test(a[os - 1])) { os--; ns--; }
  while (oe < a.length && !/\s/.test(a[oe])) { oe++; ne++; }
  const strip = (t) => t.replace(/^[(\[]+|[.,;:)\]]+$/g, "");
  const oldTok = strip(a.slice(os, oe));
  const newTok = strip(b.slice(ns, ne));
  if (!oldTok || !newTok) return out;
  for (const f of fields) {
    let v = String(data[f.id] ?? "").trim();
    if (!v || v.length > 40) continue;
    if (f.type === "date") {
      const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
      if (d) v = `${d[3]}-${d[2]}-${d[1]}`;
    }
    if (v === oldTok) { push(f, newTok); break; }
  }
  return out;
}

export default function SectionPdfEditor({
  section, sections, schema, data, setData, csrf, buildForm, reportSig,
  onBack, onNext, onOpenSection, onPreview, imagesPanel, imageApi, onUndoChange, onRedoChange, canUndoChange, canRedoChange,
  fieldsPanel, fieldsOwnTrailerName = false, reportId, livePreview = null, livePageCount = 0, livePage = 1, onLivePageSelect = null, onLivePageCount = null, onLiveActivePage = null, onLiveRegisterApi = null, onLiveFit = null, renderLiveThumbnail = null, onDownload = null,
}) {
  const isLivePreview = Boolean(livePreview);
  const [liveSectionId, setLiveSectionId] = useState(section?.id || "");
  useEffect(() => { setLiveSectionId(section?.id || ""); }, [section?.id]);
  const [docId, setDocId] = useState("");
  const [info, setInfo] = useState(null);
  const [pdf, setPdf] = useState(null);
  const [version, setVersion] = useState(0);
  const [sectionPages, setSectionPages] = useState({});
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(isLivePreview ? 0.75 : 0.95);
  const [liveZoomControlled, setLiveZoomControlled] = useState(false);
  const [autoFit, setAutoFit] = useState(true);
  const [tool, setTool] = useState("select");
  const [focusTextId, setFocusTextId] = useState("");
  const [ocr, setOcr] = useState(null); /* null = closed, else { languages, available, lang, force, text, loading } */
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState(null);
  const [dlg, setDlg] = useState(null);
  const [contextMenu, setContextMenu] = useState(null); /* { x, y, p, page } - right-click tools menu */
  const [subDlg, setSubDlg] = useState(null);
  const [log, setLog] = useState([]);
  const [drag, setDrag] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchActiveIndex, setSearchActiveIndex] = useState(-1);
  const [searchMatchCount, setSearchMatchCount] = useState(0);
  const liveSearchMatches = useRef([]);
  const searchRequestSequence = useRef(0);
  const searchRunRef = useRef(null);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef(null);
  useEffect(() => { if (!searchOpen || !searchQuery.trim()) { try { CSS.highlights?.delete("rg-find"); } catch { /* unsupported */ } } }, [searchOpen, searchQuery]);
  useEffect(() => () => { try { CSS.highlights?.delete("rg-find"); } catch { /* unsupported */ } }, []);
  const [previewOpen, setPreviewOpen] = useState(false); /* Preview & Download popup */
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewPage, setPreviewPage] = useState(1);
  const [previewView, setPreviewView] = useState({ mode: "width", z: 1 }); /* "width" | "page" | "custom" (z = multiple of fit-width) */
  const [previewBox, setPreviewBox] = useState({ w: 0, h: 0 });
  const previewRatio = useRef(0);
  const previewScrollRef = useRef(null);
  const previewThumbsRef = useRef(null);
  // A report variable being typed directly over its grey PDF placeholder.
  const [inlineField, setInlineField] = useState(null);
  const inlineFieldRef = useRef(null);
  const inlineSaveLock = useRef(false);
  // Start the report with the project fields visible only on PDF page 1
  // (Certificate of Conformity). They close as soon as the reader moves to
  // page 2, even when page 2 still belongs to the certificate section.
  const certificateSection = !section?.dynamicAnalysis && (
    section?.id === "cert" || /certificate/i.test(String(section?.title || ""))
  );
  const activePdfPage = isLivePreview ? livePage : page;
  const showInitialFields = certificateSection && activePdfPage === 1;
  const [fieldsOpen, setFieldsOpen] = useState(showInitialFields);
  const rootRef = useRef(null);
  const [focusMode, setFocusMode] = useState(false); /* focus mode: only the page, the tool rail and the quick-access bar */
  const focusFirstRun = useRef(true);
  const resizingRef = useRef(false);
  useEffect(() => { setFieldsOpen(showInitialFields); }, [section?.id, activePdfPage, showInitialFields]);
  const [renaming, setRenaming] = useState(false);
  const [dockW, setDockW] = useState(() => typeof window === "undefined" ? 420 : clamp(window.innerWidth * 0.3, 360, 700));

  // Keep each report section in its normal selection mode when it opens.
  useEffect(() => { setTool("select"); }, [section?.id]);

  useEffect(() => {
    const fitDockToViewport = () => {
      const maxW = Math.max(360, Math.min(1000, window.innerWidth * 0.42));
      setDockW((width) => Math.min(width, maxW));
    };
    window.addEventListener("resize", fitDockToViewport);
    return () => window.removeEventListener("resize", fitDockToViewport);
  }, []);

  const docRef = useRef("");
  const taskRef = useRef(null);
  const seqRef = useRef(0);
  const buildAbortRef = useRef(null);
  const disposedRef = useRef(false);
  const overlayRef = useRef(null);
  const scrollRef = useRef(null);
  const thumbsRef = useRef(null);
  const [thumbsOpen, setThumbsOpen] = useState(() => { try { return window.localStorage.getItem("rg-thumbs-open") !== "0"; } catch { return true; } });
  const toggleThumbs = () => setThumbsOpen((o) => { const n = !o; try { window.localStorage.setItem("rg-thumbs-open", n ? "1" : "0"); } catch { /* ignore */ } return n; });
  const thumbToggle = (
    <button type="button" onClick={toggleThumbs} title={thumbsOpen ? "Collapse page thumbnails" : "Show page thumbnails"} aria-label={thumbsOpen ? "Collapse page thumbnails" : "Show page thumbnails"} aria-expanded={thumbsOpen}
      className="mb-2 grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[#2d5871] bg-[#103a55] text-[#c8dfe1] transition hover:border-[#f84f63] hover:text-white">
      <svg viewBox="0 0 24 24" className={`h-4 w-4 transition-transform ${thumbsOpen ? "" : "rotate-180"}`} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
    </button>
  );
  const blobRef = useRef(null); /* the latest built report PDF, kept so click-to-edit can open it as an editable document */
  const fitAuto = useRef(false);
  const fitRef = useRef(null);
  const csrfRef = useRef(csrf);
  csrfRef.current = csrf;
  const [imgDlg, setImgDlg] = useState(null); /* { id, title } - "add a title" prompt after an image is added */
  const addRef = useRef(null);
  const liveEditorApi = useRef(null);
  const replaceRef = useRef(null);
  const pickTarget = useRef(null);
  const focusImage = useRef(null);
  const [sel, setSel] = useState(null); /* { kind: "img" | "txt" | "tbl", id } */
  const [live, setLive] = useState(null); /* { key, x, top, w, h } while dragging / resizing (PDF points, top-left origin) */
  const [pending, setPending] = useState({}); /* key -> rect already saved but not yet in the rebuilt PDF */
  const layerRef = useRef(null);
  const [aiFor, setAiFor] = useState(null); /* image id whose AI suggestion panel is open */
  const [aiSuggestions, setAiSuggestions] = useState({}); /* image id -> local, unapproved AI review */
  const gesture = useRef(null);
  const commitSeq = useRef(0);
  const [ghosts, setGhosts] = useState({});
  const [cell, setCell] = useState(null); /* { id, r, c } - the table cell being typed in */
  const cellDraft = useRef(null);
  const [removed, setRemoved] = useState({});
  const [rebuildTick, setRebuildTick] = useState(0);

  const notify = useCallback((text, kind = "info") => setToast({ text, kind }), []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (!inlineField) return undefined;
    const timer = window.setTimeout(() => inlineFieldRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [inlineField]);

  const resolve = (p) => (p.startsWith("/api/") ? p : `/api/pdf/${docRef.current}${p}`);
  const get = (p) => api(resolve(p), { csrf: csrfRef.current });
  const post = (p, body) => {
    const form = body instanceof FormData;
    return api(resolve(p), { csrf: csrfRef.current, method: "POST", body: form ? undefined : body, form: form ? body : undefined });
  };
  const textHit = async (payload) => {
    try {
      return await post("/text/hit", payload);
    } catch (e) {
      if (![404, 405, 410].includes(e?.status) || !blobRef.current) throw e;
      const f = new FormData();
      f.append("file", new File([blobRef.current], "Report.pdf", { type: "application/pdf" }));
      const d = await api("/api/pdf/open", { csrf: csrfRef.current, method: "POST", form: f });
      docRef.current = d.info.doc_id;
      return post("/text/hit", payload);
    }
  };

  const openPdf = useCallback(async (id) => {
    const r = await fetch(`/api/pdf/${id}/file?t=${Date.now()}`, { credentials: "include", cache: "no-store" });
    if (!r.ok) throw new Error("The PDF could not be loaded.");
    const buf = await r.arrayBuffer();
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const task = pdfjs.getDocument({ data: new Uint8Array(buf), cMapUrl: "/cmaps/", cMapPacked: true, standardFontDataUrl: "/standard_fonts/" });
    const proxy = await task.promise;
    return { task, proxy };
  }, []);
  const showPdf = useCallback(({ task, proxy }) => {
    const prev = taskRef.current;
    taskRef.current = task;
    setPdf(proxy);
    Promise.resolve(prev?.destroy?.()).catch(() => { /* already gone */ });
  }, []);
  const loadPdf = useCallback(async (id) => { showPdf(await openPdf(id)); }, [openPdf, showPdf]);

  /* build the working PDF from the report data */
  const rebuild = useCallback(async () => {
    const seq = ++seqRef.current;
    const upto = commitSeq.current;
    buildAbortRef.current?.abort();
    const controller = new AbortController();
    buildAbortRef.current = controller;
    setBusy("Applying changes…");
    try {
      const res = await fetch("/api/generate", { method: "POST", headers: { "X-CSRF-Token": csrfRef.current }, body: buildForm(), credentials: "include", cache: "no-store", signal: controller.signal });
      if (!res.ok) throw new Error("The report could not be built.");
      let sp = {};
      try { sp = JSON.parse(decodeURIComponent(res.headers.get("X-Section-Pages") || "{}")); } catch { /* none */ }
      const blob = await res.blob();
      if (seq !== seqRef.current) return;
      const previewForm = (id = "") => {
        const form = new FormData();
        form.append("file", new File([blob], "Report.pdf", { type: "application/pdf" }));
        form.append("revision", String(seq));
        if (id) form.append("doc_id", id);
        return form;
      };
      const oldDocId = docRef.current;
      const d = await api("/api/pdf/preview", { csrf: csrfRef.current, method: "POST", form: previewForm() });
      docRef.current = d.info.doc_id;
      if (oldDocId && oldDocId !== d.info.doc_id) {
        fetch(`/api/pdf/preview/${oldDocId}`, {
          method: "DELETE",
          headers: { "X-CSRF-Token": csrfRef.current },
          credentials: "include",
          keepalive: true,
        }).catch(() => { /* expires on the server anyway */ });
      }
      if (disposedRef.current) {
        fetch(`/api/pdf/preview/${d.info.doc_id}`, {
          method: "DELETE",
          headers: { "X-CSRF-Token": csrfRef.current },
          credentials: "include",
          keepalive: true,
        }).catch(() => { /* server expiry is the fallback */ });
        return;
      }
      setDocId(d.info.doc_id);
      setInfo(d.info);
      if (seq !== seqRef.current) return;
      const loaded = await openPdf(d.info.doc_id);
      if (seq !== seqRef.current) {
        Promise.resolve(loaded.task.destroy?.()).catch(() => { /* ignore */ });
        return;
      }
      showPdf(loaded);
      blobRef.current = blob;
      setSectionPages(sp);
      setVersion((v) => v + 1);
      setTimeout(() => setPending((p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v.n > upto))), 350);
    } catch (e) {
      if (e?.name === "AbortError") return;
      setPending({});
      notify(e.message || "Something went wrong.", "error");
    } finally {
      if (buildAbortRef.current === controller) buildAbortRef.current = null;
      if (seq === seqRef.current) setBusy("");
    }
  }, [buildForm, openPdf, showPdf, notify]);

  const rebuildRef = useRef(rebuild);
  rebuildRef.current = rebuild;

  const first = useRef(true);
  useEffect(() => {
    if (isLivePreview) return undefined;
    const t = setTimeout(() => rebuildRef.current(), first.current ? 0 : 500);
    first.current = false;
    return () => clearTimeout(t);
  }, [reportSig, isLivePreview]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Table edits ask for a rebuild directly, so the PDF is refreshed even when `reportSig` does not track `tbl__` keys. */
  const requestRebuild = () => setRebuildTick((n) => n + 1);
  useEffect(() => {
    if (isLivePreview) return undefined;
    if (!rebuildTick) return undefined;
    const t = setTimeout(() => rebuildRef.current(), 400);
    return () => clearTimeout(t);
  }, [rebuildTick, isLivePreview]);
  useEffect(() => { setRemoved({}); }, [version]);

  useEffect(() => {
    disposedRef.current = false;
    const removePreview = () => {
      const id = docRef.current;
      if (!id) return;
      fetch(`/api/pdf/preview/${id}`, {
        method: "DELETE",
        headers: { "X-CSRF-Token": csrfRef.current },
        credentials: "include",
        keepalive: true,
      }).catch(() => { /* the one-hour server expiry is the fallback */ });
    };
    window.addEventListener("beforeunload", removePreview);
    return () => {
      disposedRef.current = true;
      buildAbortRef.current?.abort();
      Promise.resolve(taskRef.current?.destroy?.()).catch(() => { /* already gone */ });
      window.removeEventListener("beforeunload", removePreview);
      removePreview();
    };
  }, []);

  /* section page range */
  const startOf = sectionPages[section?.id];
  const pageCount = isLivePreview ? livePageCount : info?.page_count || 0;
  const endOf = (() => {
    if (!startOf) return pageCount;
    const nx = Object.values(sectionPages).filter((p) => typeof p === "number" && p > startOf).sort((a, b) => a - b)[0];
    return nx ? nx - 1 : pageCount;
  })();
  const sectionStartPage = startOf || 1;
  const sectionEndPage = endOf || Math.max(1, pageCount);
  const hasPreviousPage = page > sectionStartPage;
  const hasNextPage = page < sectionEndPage;
  const pendingPage = useRef(null); /* page to open once the section switched by a thumbnail click has loaded */
  useEffect(() => {
    if (pendingPage.current) { setPage(pendingPage.current); pendingPage.current = null; }
    else if (startOf) setPage(startOf);
  }, [section?.id, startOf]);

  const imageBoxes = sectionPages.__images || {};
  useEffect(() => {
    const id = focusImage.current;
    const box = id ? sectionPages.__images?.[id] : null;
    if (box) { setPage(box.page); focusImage.current = null; }
  }, [sectionPages]);

  /* snapshot the selected image from the rendered page so moving / resizing can show it instantly */
  useEffect(() => {
    if (!pdf || !sel || sel.kind !== "img") return undefined;
    const box = imageBoxes[sel.id];
    if (!box || !box.filled) return undefined;
    const key = `${version}:${sel.id}`;
    if (ghosts[key]) return undefined;
    let dead = false;
    (async () => {
      try {
        const pg = await pdf.getPage(box.page);
        const base = pg.getViewport({ scale: 1 });
        const sc = Math.min(3, Math.sqrt(6e6 / (base.width * base.height)));
        const vp = pg.getViewport({ scale: sc });
        const full = document.createElement("canvas");
        full.width = Math.ceil(vp.width); full.height = Math.ceil(vp.height);
        await pg.render({ canvasContext: full.getContext("2d"), viewport: vp }).promise;
        const k = vp.width / base.width;
        const top = base.height - (box.y + box.h);
        const out = document.createElement("canvas");
        out.width = Math.max(1, Math.round(box.w * k)); out.height = Math.max(1, Math.round(box.h * k));
        out.getContext("2d").drawImage(full, box.x * k, top * k, box.w * k, box.h * k, 0, 0, out.width, out.height);
        const url = out.toDataURL("image/png");
        if (!dead) setGhosts((g) => ({ ...Object.fromEntries(Object.entries(g).filter(([kk]) => kk.startsWith(`${version}:`))), [key]: url }));
      } catch { /* the outline alone still works */ }
    })();
    return () => { dead = true; };
  }, [pdf, sel, version, sectionPages]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tool !== "select") setSel(null); }, [tool]);

  /* leaving a table (clicking elsewhere) saves the cell being typed in and closes the editor */
  useEffect(() => {
    if (cell && !(sel?.kind === "tbl" && sel.id === cell.id)) { flushCell(); setCell(null); }
  }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps

  const sectionOfPage = (p) => {
    const entries = Object.entries(sectionPages).filter(([, v]) => typeof v === "number" && v <= p).sort((a, b) => b[1] - a[1]);
    return entries[0]?.[0] || section?.id;
  };

  /* Clicking a thumbnail opens that page AND the section it belongs to. */
  const goToPage = (n) => {
    const sid = sectionOfPage(n);
    if (sid && sid !== section?.id && onOpenSection && sections.some((x) => x.id === sid)) {
      pendingPage.current = n;
      onOpenSection(sid);
    } else setPage(n);
  };

  /* ---- focus mode: browser full screen, with thumbnails, side panels and the Preview & Download button hidden ---- */
  const toggleFocus = async () => {
    if (!focusMode) {
      setFocusMode(true);
      try { await rootRef.current?.requestFullscreen?.(); } catch { /* the fixed layout still gives a focus view */ }
    } else {
      setFocusMode(false);
      try { if (document.fullscreenElement) await document.exitFullscreen(); } catch { /* ignore */ }
    }
  };
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFocusMode(false); }; /* Esc leaves full screen too */
    const onKey = (e) => { if (e.key === "Escape" && !document.fullscreenElement) setFocusMode(false); };
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKey);
      if (document.fullscreenElement) document.exitFullscreen?.();
    };
  }, []);
  useEffect(() => { /* the page area changes size, so fit the page again */
    if (focusFirstRun.current) { focusFirstRun.current = false; return undefined; }
    const t = setTimeout(() => {
      if (isLivePreview) { fitAuto.current = false; setLiveZoomControlled(false); onLiveFit?.(); }
      else { fitAuto.current = true; fitRef.current?.(); }
    }, 220);
    return () => clearTimeout(t);
  }, [focusMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const focusPage = Math.min(isLivePreview ? livePage : page, Math.max(pageCount, 1));
  const nextFocusPage = () => {
    if (focusPage >= pageCount) return;
    if (isLivePreview) onLivePageSelect?.(focusPage + 1); else goToPage(focusPage + 1);
  };

  /* session mutate (tools / unlinked edits) */
  const mutate = useCallback(async (path, body, method = "POST") => {
    const form = body instanceof FormData;
    const d = await api(resolve(path), { csrf: csrfRef.current, method, body: form ? undefined : body, form: form ? body : undefined });
    if (d?.info) {
      setInfo(d.info);
      await loadPdf(docRef.current);
      setVersion((v) => v + 1);
    }
    return d;
  }, [loadPdf]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = useCallback(async (label, fn) => {
    setBusy(label);
    try { return await fn(); } catch (e) { notify(e?.message || "Something went wrong.", "error"); return null; } finally { setBusy(""); }
  }, [notify]);

  const undo = () => {
    if (canUndoChange) { onUndoChange?.(); notify("Reverted the last report change.", "info"); return; }
    return run("Undoing…", () => mutate("/undo", {}));
  };
  const redo = () => {
    if (canRedoChange) { onRedoChange?.(); notify("Restored the report change.", "info"); return; }
    return run("Redoing…", () => mutate("/redo", {}));
  };

  useEffect(() => {
    const h = (e) => {
      if (/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target?.tagName || "") || e.target?.isContentEditable || dlg || contextMenu) return;
      const k = e.key.toLowerCase();
      if (k === "escape") { setSel(null); return; }
      if (sel && tool === "select" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (k.startsWith("arrow")) {
          const r = rectOf(sel.kind, sel.id);
          if (r && r.filled) {
            e.preventDefault();
            const st = e.shiftKey ? 10 : 1;
            commitRect(sel.kind, sel.id, r, clampRect({ ...r, x: r.x + (k === "arrowleft" ? -st : k === "arrowright" ? st : 0), top: r.top + (k === "arrowup" ? -st : k === "arrowdown" ? st : 0) }));
          }
          return;
        }
        if (sel.kind === "txt" && (k === "delete" || k === "backspace")) { e.preventDefault(); removeText(sel.id); return; }
        if (sel.kind === "tbl" && (k === "delete" || k === "backspace")) { e.preventDefault(); removeTable(sel.id); return; }
      }
      if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === "v") setTool("select");
      else if (k === "t") setTool("edit-text");
      else if (k === "a") setTool("textbox");
      else if (k === "g") setTool("table");
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- canvas interaction ---- */
  const point = (e) => {
    const r = overlayRef.current.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) };
  };

  const openContextMenu = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!overlayRef.current) return;
    setContextMenu({
      x: clamp(event.clientX, 8, window.innerWidth - 232),
      y: clamp(event.clientY, 8, window.innerHeight - 230),
      p: point(event),
      page,
    });
  };
  useEffect(() => {
    if (!contextMenu) return undefined;
    const closeOutside = (event) => { if (!event.target?.closest?.("[data-pdf-context-menu]")) setContextMenu(null); };
    const closeOnEscape = (event) => { if (event.key === "Escape") setContextMenu(null); };
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("scroll", closeOutside, true);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("scroll", closeOutside, true);
    };
  }, [contextMenu]);
  const menuEditText = async ({ p, page: targetPage }) => {
    setTool("select");
    const d = await run("Reading text…", () => textHit({ page: targetPage, x: p.x, y: p.y }));
    if (!d) return;
    if (!d.hit) { notify("No editable text there. Use Add text for a new box.", "error"); return; }
    setTool("select");
    setDlg({ mode: "edit", ...d.hit, original: d.hit.text });
  };
  const menuAddText = ({ p, page: targetPage }) => {
    const height = info?.pages?.[targetPage - 1]?.height || PAGE_H;
    setTool("select");
    setDlg({ mode: "tb", id: null, page: targetPage, top: p.y * height, text: "", size: "", bold: false, italic: false });
  };
  const menuAddTable = ({ p, page: targetPage }) => {
    const width = info?.pages?.[targetPage - 1]?.width || PAGE_W;
    const height = info?.pages?.[targetPage - 1]?.height || PAGE_H;
    const x = clamp(p.x * width, 0, Math.max(0, width - 140));
    setTool("table");
    setDlg({ mode: "tbl", id: null, page: targetPage, top: p.y * height, x, w: Math.min(width - x - 20, Math.max(140, width * 0.6)), h: 60, rows: 3, cols: 4, headerRow: true, title: "" });
  };

  const saveInlineField = () => {
    if (!inlineField) return;
    if (inlineSaveLock.current) return;
    const { field } = inlineField;
    const value = String(inlineField.value ?? "").trim();
    if (!value) { notify(`Enter a value for ${field.label}.`, "error"); return; }
    if (field.type === "number" && Number.isNaN(Number(value))) {
      notify(`${field.label} must be a number.`, "error");
      return;
    }
    const from = data[field.id] ?? field.default ?? "";
    inlineSaveLock.current = true;
    setData((current) => ({ ...current, [field.id]: value }));
    setLog((entries) => [{ id: field.id, label: field.label, from, to: value, at: Date.now() }, ...entries]);
    setInlineField(null);
    window.setTimeout(() => { inlineSaveLock.current = false; }, 0);
    notify(`Saved ${field.label}. The preview and dependent calculations are updating.`, "success");
  };

  const openPlaceholderValue = async (p) => {
    const d = await run("Reading value…", () => textHit({ page, x: p.x, y: p.y }));
    if (!d?.hit) {
      notify("Click directly on the grey [ value ] text to enter it.", "error");
      return false;
    }
    const hitText = d?.hit?.placeholder_text || d?.hit?.text;
    const owner = sections.find((x) => x.id === sectionOfPage(d.hit.page));
    const field =
      (owner && fieldForPlaceholder(hitText, owner)) ||
      fieldForPlaceholder(hitText, section) ||
      sections.map((x) => fieldForPlaceholder(hitText, x)).find(Boolean) ||
      fieldForPlaceholder(hitText, { fields: schema.general });
    if (!field) {
      notify("That text is not a section input. Click a grey value in this section.", "error");
      return false;
    }
    inlineSaveLock.current = false;
    setInlineField({
      field,
      page: d.hit.page,
      rect: d.hit.placeholder_rect || d.hit.rect,
      value: data[field.id] ?? field.default ?? "",
    });
    return true;
  };
  const down = async (e) => {
    if (e.button !== 0) return;
    if (busy) { notify("Still applying your last change. Try again in a moment.", "info"); return; }
    const p = point(e);
    if (tool === "select") {
      await openPlaceholderValue(p);
      return;
    }
    if (tool === "edit-text") {
      setTool("select");
      const d = await run("Reading text…", () => textHit({ page, x: p.x, y: p.y }));
      if (!d) return;
      if (!d.hit) { notify("No editable text there. Use Add text for a new box.", "error"); return; }
      setDlg({ mode: "edit", ...d.hit, original: d.hit.text });
      return;
    }
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setDrag({ start: p, end: p });
  };
  const move = (e) => { if (drag) setDrag({ ...drag, end: point(e) }); };
  const up = (e) => {
    if (!drag) return;
    const end = point(e), s = drag.start;
    setDrag(null);
    const rect = { x: Math.min(s.x, end.x), y: Math.min(s.y, end.y), w: Math.abs(s.x - end.x), h: Math.abs(s.y - end.y) };
    const hh = info?.pages?.[page - 1]?.height || PAGE_H;
    if (tool === "table") {
      if (rect.w * pw < 40 || rect.h * ph < 40) { setDrag(null); notify("Draw a larger rectangle for the table.", "error"); return; }
      setDlg({ mode: "tbl", id: null, page, top: rect.y * hh, x: rect.x * pw, w: rect.w * pw, h: rect.h * ph, rows: 3, cols: 4, headerRow: true, title: "" });
      setDrag(null);
      return;
    }
    setTool("select");
    setDlg({ mode: "tb", id: null, page, top: rect.y * hh, text: "", size: "", bold: false, italic: false });
  };

  /* ---- save the text dialog ---- */
  const applyDialog = async () => {
    if (!dlg) return;
    if (dlg.mode === "field") {
      const field = dlg.field;
      const value = String(dlg.value ?? "").trim();
      if (!value) { notify(`Enter a value for ${field.label}.`, "error"); return; }
      if (field.type === "number" && Number.isNaN(Number(value))) {
        notify(`${field.label} must be a number.`, "error");
        return;
      }
      const from = data[field.id] ?? field.default ?? "";
      setData((current) => ({ ...current, [field.id]: value }));
      setLog((entries) => [{ id: field.id, label: field.label, from, to: value, at: Date.now() }, ...entries]);
      setDlg(null);
      notify(`Saved ${field.label}. The preview and dependent calculations are updating.`, "success");
      return;
    }
    if (dlg.mode === "tb") {
      if (!dlg.text.trim()) { notify("Type the text first.", "error"); return; }
      const id = dlg.id || `tb${Date.now().toString(36)}`;
      const prev = dlg.id ? readTb(data[`txt__${dlg.id}`]) : null;
      const startPage = sectionPages[sectionOfPage(dlg.page)];
      const box = {
        ...(prev || {}), sec: dlg.sec || sectionOfPage(dlg.page), rel: dlg.rel ?? (typeof startPage === "number" ? dlg.page - startPage : null), page: dlg.page,
        top: prev ? prev.top : r1(dlg.top), x: prev ? prev.x : (dlg.x ?? null), w: prev ? prev.w : (dlg.w ?? null),
        text: dlg.text, size: dlg.size ? Number(dlg.size) : null, bold: !!dlg.bold, italic: !!dlg.italic,
      };
      setData((c) => ({ ...c, [`txt__${id}`]: JSON.stringify(box) }));
      setSel({ kind: "txt", id });
      setTool("select");
      setDlg(null);
      if (!dlg.id) notify("Text added with the report's body font and margins. Drag it to move; use the toolbar beside it to align.", "info");
      return;
    }
    if (dlg.mode === "tbl") {
      const rows = clamp(Math.round(Number(dlg.rows)) || 3, 1, 50);
      const cols = clamp(Math.round(Number(dlg.cols)) || 4, 1, 20);
      const id = `tbl${Date.now().toString(36)}`;
      const startPage = sectionPages[sectionOfPage(dlg.page)];
      const box = {
        sec: dlg.sec || sectionOfPage(dlg.page), rel: dlg.rel ?? (typeof startPage === "number" ? dlg.page - startPage : null), page: dlg.page,
        top: r1(dlg.top), x: r1(dlg.x), w: r1(dlg.w), h: r1(dlg.h ?? rows * TABLE_ROW_PT),
        rows, cols, headerRow: !!dlg.headerRow,
        cellText: Array.from({ length: rows }, () => new Array(cols).fill("")),
        title: String(dlg.title || "").trim(),
        name: `tbl_${id.replace(/[^a-z0-9_]/gi, "_")}`,
        style: { ...TABLE_STYLE },
      };
      setData((c) => ({ ...c, [`tbl__${id}`]: JSON.stringify(box) }));
      setSel({ kind: "tbl", id });
      setCell({ id, r: 0, c: 0 });
      setTool("select");
      setDlg(null);
      if (!isLivePreview) requestRebuild();
      notify("Table added. Type in any cell; Tab moves to the next cell and adds a row after the last one.", "info");
      return;
    }
    if (dlg.mode === "tbset") {
      const cur = readTb(data[`tbl__${dlg.id}`]);
      if (!cur) { setDlg(null); notify("Table not found.", "error"); return; }
      const rows = clamp(Math.round(Number(dlg.rows)) || 1, 1, 50);
      const cols = clamp(Math.round(Number(dlg.cols)) || 1, 1, 20);
      updateTable(dlg.id, (t) => ({
        ...t, rows, cols, headerRow: !!dlg.headerRow, title: String(dlg.title || "").trim(),
        cellText: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => t.cellText[r]?.[c] ?? "")),
        h: clamp((t.h * rows) / t.rows, 20, Math.max(20, ph - t.top)),
      }));
      touchTable(dlg.id);
      setDlg(null);
      notify("Table updated.", "success");
      return;
    }
    const changes = mapEdit(dlg.original, dlg.text, sectionOfPage(dlg.page), schema, data);
    if (changes.length) {
      setData((cur) => {
        const next = { ...cur };
        changes.forEach((c) => { next[c.id] = c.to; });
        return next;
      });
      setLog((l) => [...changes.map((c) => ({ ...c, at: Date.now() })), ...l]);
      setTool("select");
      notify(`Saved to ${changes.map((c) => c.label).join(", ")} and applied everywhere it is used.`, "success");
      setDlg(null);
      return;
    }
    const ok = await run("Updating text…", () => mutate("/text/edit", {
      page: dlg.page, rect: dlg.rect, text: dlg.text, font_size: Number(dlg.size) || 11,
      color: dlg.color || "#111111", font: dlg.font || "Helvetica", bold: !!dlg.bold, italic: !!dlg.italic,
    }));
    if (ok) {
      setTool("select");
      setDlg(null);
      notify("Edited in the working PDF only. This text isn't linked to a field, so a rebuild will restore it.", "info");
    }
  };

  const revert = (entry) => {
    setData((cur) => ({ ...cur, [entry.id]: entry.from }));
    setLog((l) => l.filter((x) => x !== entry));
  };

  const collectLiveSearchMatches = (query) => {
    const root = scrollRef.current?.querySelector(".rg-live");
    if (!root || !query) return [];
    const matches = [];
    const normalizedQuery = query.toLocaleLowerCase();
    root.querySelectorAll("[data-page]").forEach((page) => {
      if (matches.length >= 500) return;
      const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (node.parentElement?.closest("[data-tool-overlay], .rg-pgtools")) continue;
        const text = node.textContent || "";
        const normalizedText = text.toLocaleLowerCase();
        let from = 0, at;
        while ((at = normalizedText.indexOf(normalizedQuery, from)) >= 0) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + query.length);
          matches.push({ page: page.dataset.page, range });
          if (matches.length >= 500) break;
          from = at + Math.max(1, query.length);
        }
      }
    });
    return matches;
  };

  const selectLiveSearchMatch = (index) => {
    const match = liveSearchMatches.current[index];
    if (!match || !match.range.startContainer.isConnected || !match.range.endContainer.isConnected) return;
    // Highlight without moving the text selection/focus, so the search box keeps the keyboard.
    if (typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined") {
      CSS.highlights.set("rg-find", new Highlight(match.range));
    } else {
      const input = searchInputRef.current;
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(match.range);
      input?.focus({ preventScroll: true });
    }
    const host = scrollRef.current?.querySelector(".rg-live");
    const rect = match.range.getBoundingClientRect();
    if (host && rect.height) {
      const hostRect = host.getBoundingClientRect();
      host.scrollTo({ top: host.scrollTop + rect.top - hostRect.top - 36, behavior: "smooth" });
    }
  };

  const search = async () => {
    const sequence = ++searchRequestSequence.current;
    if (isLivePreview) {
      const query = searchQuery.trim();
      const matches = collectLiveSearchMatches(query);
      liveSearchMatches.current = matches;
      setSearchResults([]);
      setSearchMatchCount(matches.length);
      setSearchActiveIndex(matches.length ? 0 : -1);
      if (matches.length) selectLiveSearchMatch(0);
      return;
    }
    if (!searchQuery.trim() || !docRef.current) return;
    setSearchBusy(true);
    try {
      const d = await get(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
      if (sequence !== searchRequestSequence.current) return;
      setSearchResults(d?.results || []);
      setSearchMatchCount(d?.results?.length || 0);
      setSearchActiveIndex(d?.results?.length ? 0 : -1);
      if (d?.results?.length) setPage(d.results[0].page);
    } catch (e) { if (sequence === searchRequestSequence.current) notify(e.message, "error"); }
    finally { if (sequence === searchRequestSequence.current) setSearchBusy(false); }
  };

  searchRunRef.current = search;
  useEffect(() => {
    if (!searchOpen) return undefined;
    if (!searchQuery.trim()) {
      searchRequestSequence.current += 1;
      liveSearchMatches.current = [];
      setSearchResults([]);
      setSearchMatchCount(0);
      setSearchActiveIndex(-1);
      setSearchBusy(false);
      return undefined;
    }
    const timer = window.setTimeout(() => searchRunRef.current?.(), 350);
    return () => window.clearTimeout(timer);
  }, [searchOpen, searchQuery, isLivePreview]);

  const moveSearchMatch = (direction) => {
    if (!searchQuery.trim() || searchMatchCount < 1) return;
    const next = (searchActiveIndex + direction + searchMatchCount) % searchMatchCount;
    setSearchActiveIndex(next);
    if (isLivePreview) {
      selectLiveSearchMatch(next);
      return;
    }
    const match = searchResults[next];
    if (match) setPage(match.page);
  };

  /* ---- images: add from the toolbar, replace / edit / remove from the floating controls ---- */
  const onAddFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !imageApi) return;
    const id = imageApi.add(file);
    focusImage.current = id;
    setImgDlg({ id, title: "" });
  };
  const onReplaceFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file && pickTarget.current && imageApi) {
      clearAiSuggestion(pickTarget.current);
      imageApi.replace(pickTarget.current, file);
    }
  };
  const saveImageTitle = () => {
    const title = imgDlg?.title.trim();
    if (title) setData((cur) => ({ ...cur, [`cap__${imgDlg.id}`]: title }));
    setImgDlg(null);
  };
  const pageImages = Object.entries(imageBoxes).filter(([, b]) => b && b.page === page);
  const textRects = sectionPages.__texts || {};
  const pageTexts = Object.entries(textRects).filter(([, t]) => t && t.page === page);
  const tableRects = sectionPages.__tables || {};
  const storedTables = Object.keys(data || {})
    .filter((k) => k.startsWith("tbl__"))
    .map((k) => [k.slice(5), readTb(data[k])])
    .filter(([, t]) => t);
  const pageTables = storedTables.filter(([id, t]) => (tableRects[id]?.page ?? t.page) === page);
  const pw = info?.pages?.[page - 1]?.width || PAGE_W;
  const ph = info?.pages?.[page - 1]?.height || PAGE_H;

  /* one rect shape for all kinds: { page, x, top, w, h, filled } */
  const baseRect = (kind, id) => {
    if (kind === "img") {
      const b = imageBoxes[id];
      return b ? { page: b.page, x: b.x, top: ph - (b.y + b.h), w: b.w, h: b.h, filled: !!b.filled } : null;
    }
    if (kind === "tbl") {
      const stored = readTb(data[`tbl__${id}`]);
      const drawn = tableRects[id];
      const g = stored && Number.isFinite(Number(stored.x)) && Number.isFinite(Number(stored.top)) ? stored : drawn;
      return g ? { page: drawn?.page ?? stored?.page, x: Number(g.x), top: Number(g.top), w: Number(g.w), h: Number(g.h), filled: true } : null;
    }
    const t = textRects[id];
    return t ? { page: t.page, x: t.x, top: t.top, w: t.w, h: t.h, filled: true } : null;
  };
  const drawnRect = (kind, id) => {
    if (kind === "tbl") {
      const t = tableRects[id];
      return t ? { x: t.x, top: t.top, w: t.w, h: t.h } : null;
    }
    return baseRect(kind, id);
  };
  const rectOf = (kind, id) => {
    const key = `${kind}:${id}`;
    const b = baseRect(kind, id);
    if (!b) return null;
    if (live?.key === key) return { ...b, x: live.x, top: live.top, w: live.w, h: live.h };
    if (pending[key]) return { ...b, ...pending[key] };
    return b;
  };
  const clampRect = (r) => ({ ...r, x: clamp(r.x, 0, Math.max(0, pw - r.w)), top: clamp(r.top, 0, Math.max(0, ph - r.h)) });

  function commitRect(kind, id, from, to) {
    const dx = to.x - from.x, dy = to.top - from.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(to.w - from.w) < 0.5 && Math.abs(to.h - from.h) < 0.5) return;
    if (kind === "img") {
      const f = from.w > 0 ? to.w / from.w : 1;
      setData((c) => ({
        ...c,
        [`img_dx__${id}`]: r1((Number(c[`img_dx__${id}`]) || 0) + dx),
        [`img_dy__${id}`]: r1((Number(c[`img_dy__${id}`]) || 0) + dy),
        [`img_scale__${id}`]: Math.round((Number(c[`img_scale__${id}`]) || 1) * f * 10000) / 10000,
      }));
    } else if (kind === "tbl") {
      setData((c) => {
        const t = readTb(c[`tbl__${id}`]);
        if (!t) return c;
        return { ...c, [`tbl__${id}`]: JSON.stringify({ ...t, x: r1(to.x), top: r1(to.top), w: r1(to.w), h: r1(to.h) }) };
      });
      requestRebuild();
    } else {
      setData((c) => {
        const t = readTb(c[`txt__${id}`]);
        return t ? { ...c, [`txt__${id}`]: JSON.stringify({ ...t, x: r1(to.x), top: r1(to.top), w: r1(to.w) }) } : c;
      });
    }
    setPending((p) => ({ ...p, [`${kind}:${id}`]: { ...(p[`${kind}:${id}`] || {}), x: to.x, top: to.top, w: to.w, h: to.h, n: ++commitSeq.current } }));
  }
  function removeText(id) {
    setData((c) => { const n = { ...c }; delete n[`txt__${id}`]; return n; });
    setSel(null);
  }

  /* ---- tables: Word-style editing ---- */
  function removeTable(id) {
    const t = tableRects[id];
    if (t) setRemoved((m) => ({ ...m, [id]: { page: t.page, x: t.x, top: t.top, w: t.w, h: t.h } }));
    cellDraft.current = null;
    setData((c) => { const n = { ...c }; delete n[`tbl__${id}`]; return n; });
    setPending((p) => { const n = { ...p }; delete n[`tbl:${id}`]; return n; });
    setCell(null);
    setSel(null);
    requestRebuild();
  }
  const updateTable = (id, fn) => {
    setData((c) => {
      const raw = readTb(c[`tbl__${id}`]);
      if (!raw) return c;
      const next = fn(normTbl(raw));
      if (!next) return c;
      return { ...c, [`tbl__${id}`]: JSON.stringify(next) };
    });
    requestRebuild();
  };
  const touchTable = (id) => {
    const n = ++commitSeq.current;
    setPending((p) => ({ ...p, [`tbl:${id}`]: { ...(p[`tbl:${id}`] || {}), n } }));
  };
  const flushCell = () => {
    const d = cellDraft.current;
    cellDraft.current = null;
    if (!d) return;
    const cur = readTb(data[`tbl__${d.id}`]);
    if (!cur) return;
    if (String(normTbl(cur).cellText[d.r]?.[d.c] ?? "") === d.value) return;
    updateTable(d.id, (t) => {
      const ct = t.cellText.map((row) => [...row]);
      if (ct[d.r] && d.c < t.cols) ct[d.r][d.c] = d.value;
      return { ...t, cellText: ct };
    });
    touchTable(d.id);
  };
  const activateCell = (id, r, c) => {
    if (cell && cell.id === id && cell.r === r && cell.c === c) return;
    flushCell();
    setCell({ id, r, c });
  };
  const navCell = (id, r, c, dir) => {
    flushCell();
    const cur = readTb(data[`tbl__${id}`]);
    if (!cur) return;
    const t = normTbl(cur);
    let i = r * t.cols + c + dir;
    if (i < 0) i = 0;
    if (i >= t.rows * t.cols) {
      updateTable(id, (tt) => {
        const ct = tt.cellText.map((row) => [...row]);
        ct.push(new Array(tt.cols).fill(""));
        return { ...tt, rows: tt.rows + 1, cellText: ct, h: Math.min(tt.h + tt.h / tt.rows, Math.max(20, ph - tt.top)) };
      });
      touchTable(id);
    }
    setCell({ id, r: Math.floor(i / t.cols), c: i % t.cols });
  };
  const onTblKey = (e, id, r, c) => {
    if (e.key === "Tab") { e.preventDefault(); navCell(id, r, c, e.shiftKey ? -1 : 1); }
    else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); flushCell(); setCell(null); }
    else if (e.key === "Escape") { e.preventDefault(); cellDraft.current = null; setCell(null); }
  };
  const tblPointerDown = (e, id) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setSel({ kind: "tbl", id });
    const t = normTbl(readTb(data[`tbl__${id}`]) || {});
    const bb = e.currentTarget.getBoundingClientRect();
    const c = clamp(Math.floor(((e.clientX - bb.left) / bb.width) * t.cols), 0, t.cols - 1);
    const r = clamp(Math.floor(((e.clientY - bb.top) / bb.height) * t.rows), 0, t.rows - 1);
    activateCell(id, r, c);
  };
  const tblOp = (id, op) => {
    const cur = readTb(data[`tbl__${id}`]);
    if (!cur) return;
    const n = normTbl(cur);
    const a = cell && cell.id === id ? cell : null;
    const r = a ? a.r : n.rows - 1, c = a ? a.c : n.cols - 1;
    if (op === "delRow" && n.rows <= 1) { notify("A table needs at least one row. Use the bin to delete the whole table.", "error"); return; }
    if (op === "delCol" && n.cols <= 1) { notify("A table needs at least one column. Use the bin to delete the whole table.", "error"); return; }
    updateTable(id, (t) => {
      const rowH = t.h / t.rows, colW = t.w / t.cols;
      const ct = t.cellText.map((row) => [...row]);
      if (op === "addRow") { ct.splice(r + 1, 0, new Array(t.cols).fill("")); return { ...t, rows: t.rows + 1, cellText: ct, h: Math.min(t.h + rowH, Math.max(20, ph - t.top)) }; }
      if (op === "addCol") { ct.forEach((row) => row.splice(c + 1, 0, "")); return { ...t, cols: t.cols + 1, cellText: ct, w: Math.min(t.w + colW, Math.max(40, pw - t.x)) }; }
      if (op === "delRow") { ct.splice(r, 1); return { ...t, rows: t.rows - 1, cellText: ct, h: Math.max(20, t.h - rowH) }; }
      if (op === "delCol") { ct.forEach((row) => row.splice(c, 1)); return { ...t, cols: t.cols - 1, cellText: ct, w: Math.max(40, t.w - colW) }; }
      return null;
    });
    touchTable(id);
    if (a) {
      if (op === "addRow") setCell({ id, r: r + 1, c });
      else if (op === "addCol") setCell({ id, r, c: c + 1 });
      else if (op === "delRow") setCell({ id, r: Math.min(r, n.rows - 2), c });
      else setCell({ id, r, c: Math.min(c, n.cols - 2) });
    }
  };
  const setTextAlign = (id, align) => {
    setData((c) => {
      const t = readTb(c[`txt__${id}`]);
      return t ? { ...c, [`txt__${id}`]: JSON.stringify({ ...t, align }) } : c;
    });
    const r = rectOf("txt", id);
    if (r) setPending((p) => ({ ...p, [`txt:${id}`]: { x: r.x, top: r.top, w: r.w, h: r.h, align, n: ++commitSeq.current } }));
  };
  const editText = (id) => {
    const t = readTb(data[`txt__${id}`]);
    if (t) setDlg({ mode: "tb", id, page: textRects[id]?.page || t.page, text: t.text || "", size: t.size || "", bold: !!t.bold, italic: !!t.italic });
  };
  const editTable = (id) => {
    const stored = readTb(data[`tbl__${id}`]);
    if (!stored) { notify("Could not find this table's data.", "error"); return; }
    const t = normTbl(stored);
    setDlg({ mode: "tbset", id, page: t.page, title: t.title || "", rows: t.rows, cols: t.cols, headerRow: !!t.headerRow });
  };
  const clearAiSuggestion = (id) => setAiSuggestions((current) => {
    const next = { ...current };
    delete next[id];
    return next;
  });
  const requestAiSuggestion = async (id) => {
    const image = imageApi.getFile?.(id);
    if (!image) {
      setAiSuggestions((current) => ({ ...current, [id]: { status: "error", error: "The original image is unavailable. Replace or upload it before requesting suggestions." } }));
      return;
    }
    setAiSuggestions((current) => ({ ...current, [id]: { status: "loading", result: current[id]?.result || null, error: "" } }));
    try {
      const form = new FormData();
      form.append("image", image, image.name || `${id}.png`);
      form.append("report_id", reportId || "");
      form.append("section_id", section?.id || "");
      form.append("image_id", id);
      form.append("section_context", JSON.stringify({ section_title: section?.title || "", caption: data[`cap__${id}`] || "", fields: (section?.fields || []).map((field) => field.label) }));
      const result = await api("/api/ai/suggestions", { csrf: csrfRef.current, method: "POST", form });
      setAiSuggestions((current) => ({ ...current, [id]: { status: "ready", result, error: "" } }));
    } catch (error) {
      setAiSuggestions((current) => ({ ...current, [id]: { status: "error", result: current[id]?.result || null, error: error?.message || "AI suggestions could not be generated." } }));
    }
  };
  const approveAiSuggestion = (id, approved) => {
    const caption = String(approved.caption || "").trim();
    const narrative = [String(approved.description || "").trim(), ...(approved.observations || [])].filter(Boolean).join("\n");
    const currentCaption = String(data[`cap__${id}`] || "").trim();
    const bodyKey = `body__${section?.id || ""}`;
    const currentBody = String(data[bodyKey] || "").trim();
    if (caption && currentCaption && currentCaption !== caption && !window.confirm("Replace the current image caption with the approved AI caption?")) return;
    if (narrative && currentBody && !currentBody.includes(narrative) && !window.confirm("Append the approved AI description to this section's existing narrative?")) return;
    setData((current) => ({
      ...current,
      ...(caption ? { [`cap__${id}`]: caption, [`cap_style__${id}`]: "inherit" } : {}),
      ...(narrative && !String(current[bodyKey] || "").includes(narrative) ? { [bodyKey]: [String(current[bodyKey] || "").trim(), narrative].filter(Boolean).join("\n\n") } : {}),
    }));
    setAiFor(null);
    notify("Approved AI text was inserted. Review all extracted values before issuing the report.", "success");
  };
  const removeImage = (id) => {
    setSel(null);
    clearAiSuggestion(id);
    if (aiFor === id) setAiFor(null);
    setData((c) => { const n = { ...c }; delete n[`img_dx__${id}`]; delete n[`img_dy__${id}`]; delete n[`img_scale__${id}`]; return n; });
    imageApi.remove(id);
  };

  /* aspect-locked corner resize; the opposite corner stays fixed */
  const resizeRect = (f, corner, rx, ry) => {
    const sx = corner.includes("e") ? 1 : -1, sy = corner.includes("s") ? 1 : -1;
    const ratio = f.h / f.w;
    const availW = sx > 0 ? pw - f.x : f.x + f.w;
    const availH = sy > 0 ? ph - f.top : f.top + f.h;
    const w = clamp(((f.w + sx * rx) + (f.h + sy * ry) / ratio) / 2, 20, Math.max(20, Math.min(availW, availH / ratio)));
    const h = w * ratio;
    return { ...f, w, h, x: sx > 0 ? f.x : f.x + f.w - w, top: sy > 0 ? f.top : f.top + f.h - h };
  };
  const resizeFree = (f, corner, rx, ry) => {
    const sx = corner.includes("e") ? 1 : -1, sy = corner.includes("s") ? 1 : -1;
    const availW = sx > 0 ? pw - f.x : f.x + f.w;
    const availH = sy > 0 ? ph - f.top : f.top + f.h;
    const w = clamp(f.w + sx * rx, 40, Math.max(40, availW));
    const h = clamp(f.h + sy * ry, 20, Math.max(20, availH));
    return { ...f, w, h, x: sx > 0 ? f.x : f.x + f.w - w, top: sy > 0 ? f.top : f.top + f.h - h };
  };

  const startGesture = (e, mode, kind, id, corner) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setSel({ kind, id });
    const from = rectOf(kind, id);
    if (busy || !from || !from.filled || !layerRef.current) return;
    const lr = layerRef.current.getBoundingClientRect();
    gesture.current = { mode, kind, id, corner, x0: e.clientX, y0: e.clientY, k: pw / lr.width, from, last: from, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  const moveGesture = (e) => {
    const g = gesture.current;
    if (!g) return;
    const rx = (e.clientX - g.x0) * g.k, ry = (e.clientY - g.y0) * g.k;
    if (!g.moved && Math.hypot(rx, ry) / g.k < 4) return;
    g.moved = true;
    g.last = g.mode === "move"
      ? clampRect({ ...g.from, x: g.from.x + rx, top: g.from.top + ry })
      : (g.kind === "tbl" ? resizeFree : resizeRect)(g.from, g.corner, rx, ry);
    setLive({ key: `${g.kind}:${g.id}`, x: g.last.x, top: g.last.top, w: g.last.w, h: g.last.h });
  };
  const endGesture = () => {
    const g = gesture.current;
    gesture.current = null;
    setLive(null);
    if (g?.moved) commitRect(g.kind, g.id, g.from, g.last);
  };
  const layerItems = [...pageImages.map(([id]) => ["img", id]), ...pageTexts.map(([id]) => ["txt", id]), ...pageTables.map(([id]) => ["tbl", id])];
  const pxPerPt = (layerRef.current?.clientWidth || pw * zoom) / pw;
  const FONT_CSS = { he: "Helvetica, Arial, sans-serif", ti: "'Times New Roman', Times, serif", co: "'Courier New', monospace" };
  const fb = "grid h-8 w-8 place-items-center rounded-full border shadow-lg transition";
  const tbBtn = "h-7 whitespace-nowrap rounded-full px-2 text-[11px] font-semibold text-[#d7e9ec] hover:bg-white/10";

  const langCode = (l) => (typeof l === "string" ? l : l?.code ?? l?.id ?? "");
  const langName = (l) => (typeof l === "string" ? l : l?.name ?? l?.label ?? langCode(l));
  const openOcr = async () => {
    if (ocr) { setOcr(null); return; }
    if (!docRef.current && isLivePreview) await rebuildRef.current?.();
    if (!docRef.current) { notify("The report preview is still being prepared. Try OCR again in a moment.", "info"); return; }
    setOcr({ languages: [], available: true, lang: "eng", force: false, text: null, loading: false });
    try {
      const d = await get("/ocr/languages");
      const languages = d?.languages || [];
      const codes = languages.map(langCode);
      setOcr((o) => o && ({ ...o, languages, available: d?.available !== false, lang: codes.includes("eng") ? "eng" : codes[0] || "eng" }));
    } catch (e) { notify(e.message || "Could not load OCR languages.", "error"); }
  };
  const runOcr = async () => {
    if (!ocr) return;
    setOcr((o) => ({ ...o, loading: true }));
    const d = await run("Running OCR…", () => mutate("/ocr", { language: ocr.lang, force: ocr.force, pages: "all" }));
    const text = (d?.result?.text || []).map((t) => `--- Page ${t.page} ---\n${t.text}`).join("\n\n");
    setOcr((o) => o && ({ ...o, loading: false, text: d ? (text || "No text was recognised.") : o.text }));
    if (d) notify("OCR finished.", "success");
  };

  const idx = sections.findIndex((x) => x.id === section?.id);
  // In the live report, scrolling updates livePage; the PDF editor's local
  // `page` state is only used by the non-live section editor.
  const pageSection = isLivePreview
    ? (sections.find((x) => x.id === liveSectionId) || section)
    : (sections.find((x) => x.id === sectionOfPage(page)) || section);

  const analysisNumber = sections.filter((item) => item.dynamicAnalysis).findIndex((item) => item.id === pageSection?.id) + 1;
  const subsectionKey = `subsections__${pageSection?.id || ""}`;
  // the dialog may target the analysis whose heading button was clicked, not the section being edited
  const subSec = subDlg?.sec || pageSection?.id;
  const subNumber = sections.filter((item) => item.dynamicAnalysis).findIndex((item) => item.id === subSec) + 1;
  const subKey = `subsections__${subSec || ""}`;
  const saveSubsection = () => {
    const title = String(subDlg?.title || "").trim();
    if (!title) { notify("Enter a subsection title.", "error"); return; }
    const count = readSubsections(data[subKey]).length;
    setData((current) => ({
      ...current,
      [subKey]: JSON.stringify([...readSubsections(current[subKey]), { title, body: String(subDlg?.body || "").trim() }]),
    }));
    setSubDlg(null);
    if (!isLivePreview) requestRebuild();
    notify(`Added subsection 5.${subNumber}.${count + 1}.`, "success");
  };
  const removeSubsection = (i) => {
    setData((c) => ({ ...c, [subsectionKey]: JSON.stringify(readSubsections(c[subsectionKey]).filter((_, k) => k !== i)) }));
    if (!isLivePreview) requestRebuild();
  };

  /* Scrolling past the top / bottom edge of a page moves to the previous / next page of this section. */
  const wheelAcc = useRef(0);
  const wheelLock = useRef(0);
  const scrollAfterNav = useRef(null);
  useEffect(() => {
    const where = scrollAfterNav.current;
    if (!where) return undefined;
    scrollAfterNav.current = null;
    const t = setTimeout(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop = where === "bottom" ? el.scrollHeight : 0;
    }, 60);
    return () => clearTimeout(t);
  }, [page]);

  const hits = searchResults.map((result, index) => ({ ...result, resultIndex: index })).filter((result) => result.page === page);
  const dragRect = drag && {
    left: `${Math.min(drag.start.x, drag.end.x) * 100}%`, top: `${Math.min(drag.start.y, drag.end.y) * 100}%`,
    width: `${Math.abs(drag.start.x - drag.end.x) * 100}%`, height: `${Math.abs(drag.start.y - drag.end.y) * 100}%`,
  };
  const inlineRect = inlineField?.page === page ? inlineField.rect : null;

  const fit = () => {
    const el = scrollRef.current;
    const pg = info?.pages?.[page - 1];
    if (!el || !pg) return;
    const cs = getComputedStyle(el);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const zw = (el.clientWidth - padX) / pg.width;
    const zh = (el.clientHeight - padY) / pg.height;
    const next = clamp(Math.min(zw, zh, 0.95), 0.3, 3.5);
    setZoom((z) => (Math.abs(z - next) < 0.005 ? z : next));
  };
  fitRef.current = fit;
    /* keep the centre of the view fixed when zooming the PDF canvas */
  const canvasAnchor = useRef({ top: 0, left: 0, zoom });
  useLayoutEffect(() => {
    if (isLivePreview) return;
    const el = scrollRef.current, a = canvasAnchor.current;
    if (!el || !a.zoom || Math.abs(a.zoom - zoom) < 0.0001) return;
    const PAD = 24; // p-6
    const k = zoom / a.zoom;
    el.scrollLeft = Math.max(0, (a.left + el.clientWidth / 2 - PAD) * k + PAD - el.clientWidth / 2);
    el.scrollTop = Math.max(0, (a.top + el.clientHeight / 2 - PAD) * k + PAD - el.clientHeight / 2);
    canvasAnchor.current = { top: el.scrollTop, left: el.scrollLeft, zoom };
  }, [zoom, isLivePreview]);

  useEffect(() => { if (fitAuto.current) fitRef.current?.(); }, [info, page, pdf]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { if (fitAuto.current) fitRef.current?.(); });
    });
    ro.observe(el);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [pdf]);
  useEffect(() => {
    const container = thumbsRef.current;
    const thumb = container?.querySelector(`[data-thumb="${isLivePreview ? livePage : page}"]`);
    if (!container || !thumb) return;
    const viewport = container.getBoundingClientRect();
    const item = thumb.getBoundingClientRect();
    if (item.top < viewport.top) container.scrollTop -= viewport.top - item.top;
    else if (item.bottom > viewport.bottom) container.scrollTop += item.bottom - viewport.bottom;
  }, [page, info, livePage, isLivePreview]);

  /* ---- layout helpers ---- */
  const dockOpen = !focusMode && (!!aiFor || fieldsOpen);
  const isTableDlg = !!dlg && (dlg.mode === "tbl" || dlg.mode === "tbset");
  const card = "rounded-2xl border border-[#16324c] bg-[#0b2038]";
  const cb = "grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[#c8dfe1] transition hover:bg-white/10 disabled:opacity-30";
  const arrowBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#0f2a47] text-[#c8dfe1] transition hover:bg-[#16395e] hover:text-white disabled:opacity-30";
  const bar = `${card} flex h-14 shrink-0 items-center`;
  const barBtn = `${card} flex h-14 shrink-0 items-center gap-2 px-6 text-sm font-semibold text-[#c8dfe1] transition hover:bg-[#10294a]`;
  const toolBtn = (on) => `grid h-[50px] w-[50px] shrink-0 place-items-center rounded-full transition-all duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8ec5ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b1d33] disabled:cursor-not-allowed disabled:opacity-40 ${on ? "bg-[#f84f63] text-[#061b2c] shadow-[0_4px_14px_rgba(248,79,99,0.24)]" : "bg-[#001629] text-[#b9d5e4] hover:bg-[#09243a] hover:text-white active:scale-95"}`;

  // follows the page being viewed (scrolling), not only the section chosen with the next/back buttons
  const headingKey = `heading__${pageSection?.id || section?.id || ""}`;
  const sectionHeading = data[headingKey] || pageSection?.title || section?.title || "";
  const displayedSectionHeading = pageSection?.dynamicAnalysis
    ? sectionHeading.replace(/\s+For (?:the )?trailers?\b[\s\S]*$/i, "").trim()
    : sectionHeading;
  const liveContent = isLivePreview ? cloneElement(livePreview, {
    embedded: true,
    onActiveSection: (sectionId) => {
      if (sectionId) setLiveSectionId(sectionId);
      livePreview.props.onActiveSection?.(sectionId);
    },
    onImageAction: (action, id, sectionId) => {
      if (action === "ai") {
        if (aiFor === id) { setAiFor(null); return; }
        setAiFor(id);
        if (!aiSuggestions[id]?.result && aiSuggestions[id]?.status !== "loading") requestAiSuggestion(id);
        return;
      }
      livePreview.props.onImageAction?.(action, id, sectionId);
    },
    onTextRemove: (id) => setData((current) => {
      const next = { ...current };
      delete next[`txt__${id}`];
      return next;
    }),
    onOverlayTableRemove: (id) => setData((current) => {
      const next = { ...current };
      delete next[`tbl__${id}`];
      return next;
    }),
    toolMode: tool === "textbox" || tool === "table" ? tool : null,
    onToolPlace: ({ kind, page: targetPage, sec, rel, x, y, w, h, preset }) => {
      if (kind === "table") {
        setDlg({ mode: "tbl", id: null, page: targetPage, sec, rel, top: y, x, w, h, rows: 3, cols: 4, headerRow: true, title: "" });
        return;
      }
      const id = `txt${Date.now().toString(36)}`;
      setData((current) => ({ ...current, [`txt__${id}`]: JSON.stringify({ sec, rel, page: targetPage, top: y, x, w, text: "", size: null, bold: false, italic: false, ...(preset || {}) }) }));
      setFocusTextId(id);
      setTool("select");
    },
    focusTextId,
    onAddSubsection: (sec) => {
      if (!sections.find((x) => x.id === sec)?.dynamicAnalysis) return false;
      setSubDlg({ title: "", body: "", sec }); return true;
    },
    externalZoom: liveZoomControlled ? zoom : null,
    onZoomChange: (next) => {
      if (next == null) { setLiveZoomControlled(false); setZoom(0.75); return; }
      setLiveZoomControlled(true);
      setZoom(next);
    },
    onZoomValue: (next) => setZoom((current) => Math.abs(current - next) < 0.005 ? current : next),
    onPageCount: onLivePageCount,
    onActivePage: onLiveActivePage,
    onRegisterApi: (api) => { liveEditorApi.current = api; onLiveRegisterApi?.(api); },
  }) : null;

  /* ---- Preview & Download popup ---- */
  const downloadPreview = () => {
    if (!blobRef.current) return;
    const url = URL.createObjectURL(blobRef.current);
    const link = document.createElement("a");
    link.href = url;
    link.download = "Report.pdf";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const openReportPreview = async () => {
    setPreviewOpen(true);
    if (isLivePreview) {
      // In live mode the PDF is only built on demand, so build the latest version when the popup opens.
      setPreviewBusy(true);
      try { await rebuildRef.current?.(); } finally { setPreviewBusy(false); }
    }
  };

  useEffect(() => {
    if (!previewOpen) return undefined;
    const onEsc = (e) => { if (e.key === "Escape") setPreviewOpen(false); };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [previewOpen]);

  /* Preview popup: clicking a thumbnail scrolls to that page; scrolling the pages updates the active thumbnail. */
  const goPreviewPage = (n) => {
    setPreviewPage(n);
    previewScrollRef.current
      ?.querySelector(`[data-preview-page="${n}"]`)
      ?.scrollIntoView({ block: "start" });
  };
  const onPreviewScroll = () => {
    const root = previewScrollRef.current;
    if (!root) return;
    const top = root.getBoundingClientRect().top;
    let active = 1, closest = Infinity;
    root.querySelectorAll("[data-preview-page]").forEach((el) => {
      const d = Math.abs(el.getBoundingClientRect().top - top);
      if (d < closest) { closest = d; active = Number(el.dataset.previewPage); }
    });
    setPreviewPage((current) => (current === active ? current : active));
  };
  useEffect(() => {
    if (!previewOpen) return;
    previewThumbsRef.current?.querySelector(`[data-thumb="${previewPage}"]`)?.scrollIntoView({ block: "nearest" });
  }, [previewOpen, previewPage]);

  /* Preview popup sizing: pages are sized from the real width of the pages area, so nothing is cut off. */
  useEffect(() => {
    if (!previewOpen || previewBusy || !pdf || !info) return undefined;
    const el = previewScrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(([entry]) => setPreviewBox({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [previewOpen, previewBusy, pdf, info]);

  const previewScaleFor = (p) => {
    const aw = Math.max(200, previewBox.w - 32), ah = Math.max(200, previewBox.h - 32); /* minus the p-4 padding */
    const fitW = aw / Math.max(1, p.width);
    if (previewView.mode === "page") return Math.min(fitW, ah / Math.max(1, p.height));
    if (previewView.mode === "custom") return fitW * previewView.z;
    return fitW;
  };
  const notePreviewScroll = () => {
    const el = previewScrollRef.current;
    if (el) previewRatio.current = el.scrollTop / Math.max(1, el.scrollHeight);
  };
  const setPreviewMode = (mode) => { notePreviewScroll(); setPreviewView({ mode, z: 1 }); };
  const zoomPreview = (factor) => {
    const p0 = info?.pages?.[0];
    if (!p0) return;
    notePreviewScroll();
    const fitW = Math.max(200, previewBox.w - 32) / p0.width;
    const current = previewScaleFor(p0) / fitW;
    setPreviewView({ mode: "custom", z: clamp(Math.round(current * factor * 20) / 20, 0.25, 4) });
  };
  useEffect(() => {
    const el = previewScrollRef.current;
    if (el && previewRatio.current) el.scrollTop = previewRatio.current * el.scrollHeight;
    previewRatio.current = 0;
  }, [previewView, previewBox.w]);

  const downloadBtn = "flex h-11 items-center gap-2 rounded-xl bg-[#f84f63] px-5 text-sm font-bold text-[#081f35] transition hover:bg-[#ff6377]";
  const downloadControl = onDownload ? (
    <button type="button" onClick={isLivePreview && previewOpen ? downloadPreview : onDownload} disabled={previewBusy || !!busy} className={`${downloadBtn} disabled:opacity-50`}>
      Download <DownloadIcon className="h-5 w-5" />
    </button>
  ) : docId && !previewBusy ? (
    <a href={downloadUrl(docId)} download className={downloadBtn}>Download <DownloadIcon className="h-5 w-5" /></a>
  ) : (
    <span className={`${downloadBtn} opacity-40`}>Download <DownloadIcon className="h-5 w-5" /></span>
  );

  return (
    <div ref={rootRef} className={`studio-root relative flex h-full min-h-0 flex-col overflow-hidden bg-[#071526] ${focusMode ? "fixed inset-0 z-[300] rounded-none border-0" : "rounded-2xl border border-[#12304a]"}`}>
      {/* focus mode: next page, bottom right */}
      {focusMode ? (
        <div className="pointer-events-none absolute bottom-6 right-6 z-[90] flex items-center gap-3">
          <span className="rounded-full border border-[#16324c] bg-[#0b2038]/90 px-3 py-1.5 text-xs font-semibold tabular-nums text-[#c8dfe1]">{focusPage} / {Math.max(pageCount, 1)}</span>
          <button type="button" onClick={nextFocusPage} disabled={focusPage >= pageCount} aria-label="Next page" title="Next page"
            className="pointer-events-auto grid h-14 w-14 place-items-center rounded-full border border-[#0b2a41] bg-[#16415f] text-[#bccbd9] shadow-lg shadow-black/40 transition hover:bg-[#1c4f72] hover:text-white disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f84f63]">
            <FocusNextIcon className="h-8 w-8" />
          </button>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1 gap-4 p-4">
        {/* ---------- left: page thumbnails ---------- */}
        {focusMode ? null : !isLivePreview && pdf && info ? (
          <aside data-tour="page-thumbnails" style={thumbsOpen ? { flex: "0 0 230px", width: 230 } : { flex: "0 0 28px", width: 28 }} className="hidden min-h-0 flex-col lg:flex">
            {thumbToggle}
            <div ref={thumbsRef} className={`studio-scroll thumbnail-scrollbar-hidden min-h-0 flex-1 space-y-4 overflow-y-auto pr-2 ${thumbsOpen ? "" : "hidden"}`}>
              {info.pages.map((p) => {
                const sc = 200 / Math.max(1, p.width);
                return (
                  <LazyThumb key={p.number} pdf={pdf} number={p.number} scale={sc} height={p.height * sc} version={version}
                    active={p.number === page} onClick={() => goToPage(p.number)} />
                );
              })}
            </div>
          </aside>
        ) : isLivePreview && livePageCount ? (
          <aside data-tour="page-thumbnails" style={thumbsOpen ? { flex: "0 0 230px", width: 230 } : { flex: "0 0 28px", width: 28 }} className="hidden min-h-0 flex-col lg:flex">
            {thumbToggle}
            <div ref={thumbsRef} className={`thumbnail-scrollbar-hidden min-h-0 flex-1 space-y-4 overflow-y-auto pr-2 ${thumbsOpen ? "" : "hidden"}`}>
              {Array.from({ length: livePageCount }, (_, i) => i + 1).map((number) => (
                <LiveThumb key={number} number={number} active={number === livePage} onClick={() => onLivePageSelect?.(number)} renderThumbnail={renderLiveThumbnail} />
              ))}
            </div>
          </aside>
        ) : null}

        {/* ---------- centre ---------- */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {/* top row: left-aligned while the right panel is open, centred when it is closed */}
          <div className={dockOpen
            ? "flex flex-wrap items-center gap-3 pl-[78px] xl:flex-nowrap"
            : "grid grid-cols-[1fr_auto_1fr] items-center gap-3 pl-[78px]"}>
            {!dockOpen ? <div /> : null}

            {/* middle group: zoom/history/search/fit · section arrows */}
            <div className="flex flex-wrap items-center gap-3 xl:flex-nowrap">
              {/* zoom · history · search · fit */}
              <div className={`${card} flex min-h-14 max-w-full flex-wrap items-center gap-1 px-2 py-1`}>
                <button type="button" className={cb} onClick={() => { fitAuto.current = false; if (isLivePreview) setLiveZoomControlled(true); setZoom((z) => clamp(z - 0.15, 0.3, 3.5)); }} aria-label="Zoom out" title="Zoom out"><Icon name="zoomOut" className="h-5 w-5" /></button>
                <button type="button" className={cb} onClick={() => { fitAuto.current = false; if (isLivePreview) setLiveZoomControlled(true); setZoom((z) => clamp(z + 0.15, 0.3, 3.5)); }} aria-label="Zoom in" title="Zoom in"><Icon name="zoomIn" className="h-5 w-5" /></button>
                <button type="button" className="h-10 w-14 shrink-0 rounded-xl text-center text-sm font-semibold tabular-nums text-[#c8dfe1] hover:bg-white/10" onClick={() => { fitAuto.current = false; if (isLivePreview) setLiveZoomControlled(true); setZoom(1); }} title="Reset to 100%">{Math.round(zoom * 100)}%</button>

                <span className="mx-1.5 h-6 w-px shrink-0 bg-[#16324c]" />

                <button type="button" className={cb} onClick={undo} disabled={(!canUndoChange && !info?.can_undo) || !!busy} aria-label="Undo last change" title="Undo last change"><Icon name="undo" className="h-5 w-5" /></button>
                <button type="button" className={cb} onClick={redo} disabled={(!canRedoChange && !info?.can_redo) || !!busy} aria-label="Redo last change" title="Redo last change"><Icon name="redo" className="h-5 w-5" /></button>

                <span className="mx-1.5 h-6 w-px shrink-0 bg-[#16324c]" />

                {searchOpen ? (
                  <><style>{"::highlight(rg-find){background:#f84f63;color:#fff}"}</style><input ref={searchInputRef} autoFocus value={searchQuery}
                    onChange={(e) => { searchRequestSequence.current += 1; liveSearchMatches.current = []; setSearchQuery(e.target.value); setSearchResults([]); setSearchMatchCount(0); setSearchActiveIndex(-1); setSearchBusy(false); }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); searchMatchCount ? moveSearchMatch(e.shiftKey ? -1 : 1) : search(); } if (e.key === "Escape") setSearchOpen(false); }}
                    placeholder={searchBusy ? "Searching…" : "Find in PDF"}
                    className="h-9 w-36 shrink-0 rounded-lg border border-[#2d5871] bg-[#103a55] px-2.5 text-xs text-white outline-none focus:border-[#f84f63]" /></>
                ) : null}
                {searchOpen ? <>
                  <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#c8dfe1] hover:bg-white/10 disabled:opacity-30" onClick={() => moveSearchMatch(-1)} disabled={!searchMatchCount} aria-label="Previous search match" title="Previous match (Shift+Enter)"><ArrowUpIcon className="h-4 w-4" /></button>
                  <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#c8dfe1] hover:bg-white/10 disabled:opacity-30" onClick={() => moveSearchMatch(1)} disabled={!searchMatchCount} aria-label="Next search match" title="Next match (Enter)"><ArrowDownIcon className="h-4 w-4" /></button>
                  <span className="min-w-9 px-1 text-center text-[10px] tabular-nums text-[#9ab7c2]" aria-live="polite">{searchMatchCount ? `${searchActiveIndex + 1}/${searchMatchCount}` : searchQuery.trim() && !searchBusy ? "0/0" : ""}</span>
                </> : null}
                <button type="button" className={`${cb} ${searchOpen ? "bg-white/10" : ""}`} onClick={() => {
                  if (!searchOpen) setSearchOpen(true);
                  else if (searchQuery.trim()) searchMatchCount ? moveSearchMatch(1) : search();
                  else setSearchOpen(false);
                }} aria-label={searchOpen ? "Search PDF" : "Find in PDF"} aria-pressed={searchOpen} title={searchOpen ? "Search PDF" : "Find in PDF"}><SearchIcon className="h-5 w-5" /></button>
                <button type="button" className={cb} onClick={() => { if (isLivePreview) { fitAuto.current = false; setLiveZoomControlled(false); onLiveFit?.(); } else { fitAuto.current = true; fit(); } }} aria-label="Fit page to screen" title="Fit page to screen"><Icon name="fit" className="h-5 w-5" /></button>
                <button type="button" className={`${cb} ${focusMode ? "bg-white/10" : ""}`} onClick={toggleFocus} aria-pressed={focusMode}
                  aria-label={focusMode ? "Exit focus mode" : "Focus mode (full screen)"} title={focusMode ? "Exit focus mode (Esc)" : "Focus mode (full screen)"}>
                  {focusMode ? <FocusExitIcon className="h-5 w-5" /> : <FocusEnterIcon className="h-5 w-5" />}
                </button>
              </div>

              {/* section navigation */}
             
            </div>

            {/* actions, pushed to the right */}
            <div className={`${focusMode ? "hidden " : ""}flex shrink-0 items-center gap-3 ${dockOpen ? "ml-auto" : "justify-self-end"}`}>
              <button type="button" onClick={openReportPreview}
                className="flex h-14 items-center gap-2 rounded-2xl bg-[#f84f63] px-6 text-sm font-bold text-[#081f35] transition hover:bg-[#ff6377]">
                Preview &amp; Download <EyeIcon className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* title line */}
          <div className={`${focusMode ? "hidden " : ""}flex flex-wrap items-center gap-3 pl-[78px]`}>
            <div className="flex min-w-0 items-center gap-2 text-base font-semibold text-[#c8dfe1]">
              <span className="whitespace-nowrap tabular-nums">Page {Math.min(isLivePreview ? livePage : page, Math.max(pageCount, 1))} of {Math.max(pageCount, 1)}</span>
              <span className="text-[#f84f63]">•</span>
              {renaming ? (
                <input autoFocus aria-label="Section heading" value={sectionHeading}
                  onChange={(e) => setData((c) => ({ ...c, [headingKey]: e.target.value }))}
                  onBlur={() => { setRenaming(false); if (!isLivePreview) requestRebuild(); }}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
                  className="w-full max-w-md rounded-md border border-[#f84f63] bg-[#16415f] px-2 py-0.5 text-base font-semibold text-white outline-none" />
              ) : (
                <span className="truncate">{displayedSectionHeading}</span>
              )}
            </div>
            {pageSection?.dynamicAnalysis ? <button type="button" onClick={() => setSubDlg({ title: "", body: "", sec: pageSection?.id })} className="rounded-lg border border-[#2f5b75] px-2.5 py-1.5 text-[11px] font-semibold text-[#c8dfe1] hover:border-[#f84f63] hover:bg-white/5">+ Add subsection {`5.${analysisNumber}.${readSubsections(data[subsectionKey]).length + 1}`}</button> : null}
          </div>

          {/* body: tools + canvas on the left, Fields / AI panel on the right */}
          <div className="flex min-h-0 flex-1 gap-4">
            <div className="flex min-h-0 min-w-0 flex-1 gap-3">
              <div data-tour="editor-tools" className="relative z-30 flex w-[68px] shrink-0 flex-col items-center gap-1.5 self-start rounded-[30px] border border-[#16324c] bg-[#0b1d33] px-2 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.16)]">
                <button type="button" title="Select (V)" aria-label="Select (V)" aria-pressed={tool === "select"} onClick={() => setTool("select")} className={toolBtn(tool === "select")}><ToolbarSelectIcon className="h-6 w-6" /></button>
                {imageApi ? (
                  <>
                    <button type="button" title="Add image" aria-label="Add image" onClick={(e) => {
                      if (!isLivePreview) { addRef.current?.click(); return; }
                      const r = e.currentTarget.getBoundingClientRect();
                      liveEditorApi.current?.openImagePicker(r.right + 10, r.top);
                    }} className={toolBtn(false)}><ToolbarImagePlusIcon className="h-6 w-6" /></button>
                    <input ref={addRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} onChange={onAddFile} />
                    <input ref={replaceRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} onChange={onReplaceFile} />
                  </>
                ) : null}
                <button type="button" title="Add table (G)" aria-label="Add table (G)" aria-pressed={tool === "table"} onClick={() => setTool("table")} className={toolBtn(tool === "table")}><ToolbarTableIcon className="h-6 w-6" /></button>
                <button type="button" title="Add text (A)" aria-label="Add text (A)" aria-pressed={tool === "textbox"} onClick={() => setTool("textbox")} className={toolBtn(tool === "textbox")}><ToolbarTextPlusIcon className="h-6 w-6" /></button>
                <span className="my-1 h-px w-7 shrink-0 rounded-full bg-[#21445f]" />
                <button type="button" onClick={openOcr} disabled={(!info && !isLivePreview) || !!busy} aria-expanded={!!ocr} title="Recognise text in scanned pages (OCR)" aria-label="OCR" className={toolBtn(!!ocr)}><OcrIcon className="h-6 w-6" /></button>
                {ocr ? (
                  <div className="absolute left-full top-0 z-[80] ml-3 w-[340px] rounded-xl border border-[#2f5b75] bg-[#0e3250] p-3 text-white shadow-2xl">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-[#8faebb]">OCR</p>
                      <button type="button" onClick={() => setOcr(null)} aria-label="Close OCR" className="grid h-6 w-6 place-items-center rounded-full text-base text-[#c8dfe1] hover:bg-white/10">×</button>
                    </div>
                    {!ocr.available ? <p className="mb-2 rounded-lg border border-[#f84f63]/50 bg-[#3a1620] p-2 text-[11px] text-[#ffd5da]">OCR is not installed on the server.</p> : null}
                    <label className="block"><span className={LABEL}>Language</span>
                      <select className={INPUT} value={ocr.lang} onChange={(e) => setOcr({ ...ocr, lang: e.target.value })}>
                        {ocr.languages.length ? ocr.languages.map((l) => <option key={langCode(l)} value={langCode(l)}>{langName(l)}</option>) : <option value="eng">English</option>}
                      </select>
                    </label>
                    <label className="mt-2 flex items-center gap-2 text-[11px] text-[#c8dfe1]">
                      <input type="checkbox" className="accent-[#f84f63]" checked={ocr.force} onChange={(e) => setOcr({ ...ocr, force: e.target.checked })} />
                      Re-run on pages that already have text
                    </label>
                    <Btn size="sm" variant="primary" className="mt-3 w-full" onClick={runOcr} disabled={!ocr.available || ocr.loading || !!busy}>{ocr.loading ? "Recognising…" : "Run OCR on all pages"}</Btn>
                    {ocr.text ? (
                      <>
                        <textarea readOnly className={`${INPUT} mt-3 h-40 resize-y text-[11px]`} value={ocr.text} />
                        <button type="button" onClick={() => navigator.clipboard?.writeText(ocr.text)} className="mt-1.5 text-[10px] font-bold uppercase text-[#f84f63] hover:underline">Copy text</button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* canvas */}
              <div data-tour="report-canvas" ref={scrollRef} onPointerDown={(e) => { if (!e.target.closest?.("[data-img-ui]")) setSel(null); }} onScroll={(e) => { canvasAnchor.current = { top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft, zoom }; }}
                className={`studio-scroll thumbnail-scrollbar-hidden relative min-h-0 min-w-0 flex-1 rounded-2xl border border-[#16324c] bg-[#050f1c] ${isLivePreview ? "overflow-hidden p-0" : "overflow-auto p-6"}`}>
                <AnimatePresence initial={false}>
                  {!dockOpen && !focusMode ? (
                    <motion.button
                      key="open-fields"
                      type="button"
                      onClick={() => setFieldsOpen(true)}
                      initial={{ opacity: 0, scale: 0.6 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.6 }}
                      transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
                      className={`${card} absolute right-3 top-3 z-20 hidden h-14 w-14 place-items-center text-[#c8dfe1] shadow-lg hover:bg-[#10294a] lg:grid`}
                      aria-label="Open side panel"
                      title="Open side panel"
                    >
                      <FieldsIcon className="h-5 w-5" />
                    </motion.button>
                  ) : null}
                </AnimatePresence>
                {isLivePreview ? liveContent : !pdf ? (
                  <p className="mt-24 text-center text-sm text-[#7f9dab]">{busy || "Preparing the editor…"}</p>
                ) : (
                  <div className="mx-auto w-fit" onContextMenu={openContextMenu}>
                    <PageSurface pdf={pdf} pageNumber={clamp(page, 1, pageCount || 1)} scale={zoom} tool={tool} version={version} renderTextLayer={false} maxDpr={1.5}>
                      <div ref={overlayRef} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}
                        className={`absolute inset-0 z-20 touch-none ${tool === "select" ? "cursor-pointer" : tool === "edit-text" ? "cursor-text" : "cursor-crosshair"}`}>
                        {hits.map((h, i) => (
                          <div key={i} className={`pointer-events-none absolute ${h.resultIndex === searchActiveIndex ? "border-2 border-[#f84f63] bg-[#f84f63]/35" : "border border-[#ffd54a] bg-[#ffd54a]/30"}`}
                            style={{ left: `${h.rect.x * 100}%`, top: `${h.rect.y * 100}%`, width: `${h.rect.w * 100}%`, height: `${h.rect.h * 100}%` }} />
                        ))}
                        {dragRect ? <div className="pointer-events-none absolute border-2 border-dashed border-[#f84f63] bg-[#f84f63]/15" style={dragRect} /> : null}
                      </div>
                      {inlineRect ? (
                        <div
                          className="absolute z-[75]"
                          style={{
                            left: `${inlineRect.x * 100}%`, top: `${inlineRect.y * 100}%`,
                            width: `${Math.max(inlineRect.w * 100, 7)}%`, minWidth: 84,
                          }}
                          onPointerDown={(event) => event.stopPropagation()}
                        >
                          {inlineField.field.type === "select" ? (
                            <select ref={inlineFieldRef} autoFocus value={inlineField.value}
                              className="h-7 w-full rounded border-2 border-[#2f80ff] bg-white px-1 text-xs font-semibold text-[#10263c] shadow-lg outline-none"
                              onChange={(event) => setInlineField((current) => ({ ...current, value: event.target.value }))}
                              onBlur={saveInlineField}
                              onKeyDown={(event) => { if (event.key === "Escape") setInlineField(null); }}>
                              {!inlineField.value ? <option value="" disabled>Select…</option> : null}
                              {(inlineField.field.opts || []).map((option) => <option key={option} value={option}>{option}</option>)}
                            </select>
                          ) : inlineField.field.type === "textarea" ? (
                            <textarea ref={inlineFieldRef} autoFocus value={inlineField.value}
                              className="min-h-[76px] w-[min(360px,48vw)] resize-y rounded border-2 border-[#2f80ff] bg-white p-1.5 text-xs text-[#10263c] shadow-lg outline-none"
                              onChange={(event) => setInlineField((current) => ({ ...current, value: event.target.value }))}
                              onBlur={saveInlineField}
                              onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setInlineField(null); } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); saveInlineField(); } }} />
                          ) : (
                            <input ref={inlineFieldRef} autoFocus type={inlineField.field.type === "number" ? "number" : inlineField.field.type === "date" ? "date" : "text"}
                              step={inlineField.field.type === "number" ? "any" : undefined} value={inlineField.value}
                              className="h-7 w-full rounded border-2 border-[#2f80ff] bg-white px-1 text-xs font-semibold text-[#10263c] shadow-lg outline-none"
                              onChange={(event) => setInlineField((current) => ({ ...current, value: event.target.value }))}
                              onBlur={saveInlineField}
                              onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setInlineField(null); } else if (event.key === "Enter") { event.preventDefault(); saveInlineField(); } }} />
                          )}
                        </div>
                      ) : null}

                      {/* selection, move / resize handles and the controls that float next to the selected item */}
                      {imageApi ? (
                        <div ref={layerRef} className="pointer-events-none absolute inset-0 z-[50]">
                          {Object.entries(removed).filter(([, b]) => b.page === page).map(([id, b]) => (
                            <div key={`removed-${id}`} className="absolute bg-white"
                              style={{ left: `${((b.x - 1) / pw) * 100}%`, top: `${((b.top - 1) / ph) * 100}%`, width: `${((b.w + 2) / pw) * 100}%`, height: `${((b.h + 2) / ph) * 100}%` }} />
                          ))}
                          {layerItems.map(([kind, id]) => {
                            const key = `${kind}:${id}`;
                            const b = live?.key === key || pending[key] ? drawnRect(kind, id) : null;
                            return b ? (
                              <div key={`cover-${key}`} className="absolute bg-white"
                                style={{ left: `${((b.x - 1) / pw) * 100}%`, top: `${((b.top - 1) / ph) * 100}%`, width: `${((b.w + 2) / pw) * 100}%`, height: `${((b.h + 2) / ph) * 100}%` }} />
                            ) : null;
                          })}
                          {layerItems.map(([kind, id]) => {
                            const r = rectOf(kind, id);
                            if (!r) return null;
                            const key = `${kind}:${id}`;
                            const selected = sel?.kind === kind && sel.id === id && tool === "select";
                            const isLive = live?.key === key;
                            const left = (r.x / pw) * 100, top = (r.top / ph) * 100, wPct = (r.w / pw) * 100, hPct = (r.h / ph) * 100;
                            const isImg = kind === "img";
                            const isTbl = kind === "tbl";
                            const td = isTbl ? normTbl(readTb(data[`tbl__${id}`]) || {}) : null;
                            let tbPos;
                            if (isImg) {
                              const roomRight = r.x + r.w <= pw - 44, roomLeft = r.x >= 44;
                              tbPos = roomRight ? { left: `calc(${left + wPct}% + 8px)`, top: `${top}%` }
                                : roomLeft ? { right: `calc(${100 - left}% + 8px)`, top: `${top}%` }
                                : { left: `calc(${left + wPct}% - 40px)`, top: `calc(${top}% + 8px)` };
                            } else {
                              tbPos = r.top >= 76 ? { left: `${left}%`, top: `calc(${top}% - 68px)` } : { left: `${left}%`, top: `calc(${top + hPct}% + 8px)` };
                            }
                            const tx = !isImg && !isTbl ? textRects[id] : null;
                            const cursor = isTbl ? "cursor-text" : r.filled ? (isLive ? "cursor-grabbing" : "cursor-move") : "cursor-pointer";
                            return (
                              <div key={key}>
                                <div data-img-ui
                                  onPointerDown={(e) => (isTbl ? tblPointerDown(e, id) : startGesture(e, "move", kind, id))} onPointerMove={moveGesture} onPointerUp={endGesture} onPointerCancel={endGesture}
                                  title={isTbl ? "Click a cell to type. Drag the square at the top-left to move the table." : r.filled ? "Click to select, drag to move" : "Click to select"}
                                  className={`absolute ${isTbl ? "" : "touch-none"} ${tool === "select" ? "pointer-events-auto" : "pointer-events-none"} ${cursor} ${selected ? "" : "hover:outline hover:outline-1 hover:outline-[#2f80ff]/70"}`}
                                  style={{
                                    left: `${left}%`, top: `${top}%`, width: `${wPct}%`, height: `${hPct}%`,
                                    ...(selected ? { outline: "2px solid #2f80ff", outlineOffset: 0, background: isTbl ? undefined : "rgba(47,128,255,0.08)" } : null),
                                  }}>
                                  {isImg && (isLive || pending[key]) && ghosts[`${version}:${id}`] ? (
                                    <img src={ghosts[`${version}:${id}`]} alt="" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full select-none" />
                                  ) : null}
                                  {tx && (isLive || pending[key]) ? (
                                    <div className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap bg-white"
                                      style={{
                                        fontFamily: FONT_CSS[tx.family] || FONT_CSS.he, fontSize: `${tx.size * pxPerPt}px`, lineHeight: `${tx.lead * pxPerPt}px`,
                                        fontWeight: tx.bold ? 700 : 400, fontStyle: tx.italic ? "italic" : "normal", color: tx.color,
                                        textAlign: pending[key]?.align || tx.align,
                                      }}>
                                      {readTb(data[`txt__${id}`])?.text}
                                    </div>
                                  ) : null}
                                  {isTbl && td && (selected || isLive || pending[key]) ? (
                                    <TableOverlay t={td} pxPerPt={pxPerPt} rowPx={(r.h / td.rows) * pxPerPt}
                                      active={cell && cell.id === id ? cell : null}
                                      onDraft={(rr, cc, v) => { cellDraft.current = { id, r: rr, c: cc, value: v }; }}
                                      onBlurCell={flushCell}
                                      onKeyCell={(e, rr, cc) => onTblKey(e, id, rr, cc)} />
                                  ) : null}
                                  {selected && isTbl && r.filled ? (
                                    <span data-img-ui title="Drag to move the table" aria-label="Move table"
                                      onPointerDown={(e) => startGesture(e, "move", kind, id)} onPointerMove={moveGesture} onPointerUp={endGesture} onPointerCancel={endGesture}
                                      className="absolute grid h-5 w-5 cursor-move touch-none place-items-center rounded-[3px] border border-[#2f80ff] bg-white text-[#2f80ff] shadow"
                                      style={r.x >= 30 ? { left: -26, top: 0 } : { left: 0, top: -24 }}>
                                      <MoveIcon className="h-3.5 w-3.5" />
                                    </span>
                                  ) : null}
                                  {selected && (isImg || isTbl) && r.filled ? ["nw", "ne", "sw", "se"].map((c) => (
                                    <span key={c} data-img-ui
                                      onPointerDown={(e) => startGesture(e, "resize", kind, id, c)} onPointerMove={moveGesture} onPointerUp={endGesture} onPointerCancel={endGesture}
                                      className={`absolute h-2.5 w-2.5 touch-none rounded-[2px] border-2 border-[#2f80ff] bg-white ${c === "nw" || c === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"}`}
                                      style={{ left: c.includes("w") ? 0 : "100%", top: c.includes("n") ? 0 : "100%", transform: "translate(-50%, -50%)" }} />
                                  )) : null}
                                </div>
                                {selected && !isLive ? (
                                  <div data-img-ui className={`pointer-events-auto absolute flex gap-1.5 ${isImg ? "flex-col" : "flex-row items-center rounded-full border border-[#2d5871] bg-[#0c2b44]/95 p-1 shadow-lg"}`} style={tbPos}>
                                    {isImg ? (
                                      <>
                                        {r.filled ? (
                                          <button type="button" title="Edit image" aria-label="Edit image" onClick={() => imageApi.edit(id)}
                                            className={`${fb} border-[#f84f63] bg-[#f84f63] text-[#081f35] hover:bg-[#ff6377]`}><PencilIcon className="h-4 w-4" /></button>
                                        ) : null}
                                        <button type="button" title={r.filled ? "Replace image" : "Upload image"} aria-label={r.filled ? "Replace image" : "Upload image"}
                                          onClick={() => { pickTarget.current = id; replaceRef.current?.click(); }}
                                          className={`${fb} border-[#2d5871] bg-[#0c2b44]/95 text-[#c8dfe1] hover:border-[#f84f63]`}>
                                          {r.filled ? <SwapIcon className="h-4 w-4" /> : <ImagePlusIcon className="h-4 w-4" />}
                                        </button>
                                        {r.filled ? (
                                          <button type="button" title="Remove image" aria-label="Remove image" onClick={() => removeImage(id)}
                                            className={`${fb} border-[#2d5871] bg-[#0c2b44]/95 text-[#ff9da9] hover:border-[#ff8e9c] hover:bg-[#ff8e9c]/20`}><TrashIcon className="h-4 w-4" /></button>
                                        ) : null}
                                        {r.filled ? (
                                          <button type="button" title="AI suggestions" aria-label="AI suggestions" aria-expanded={aiFor === id}
                                            onClick={() => {
                                              if (aiFor === id) { setAiFor(null); return; }
                                              setAiFor(id);
                                              if (!aiSuggestions[id]?.result && aiSuggestions[id]?.status !== "loading") requestAiSuggestion(id);
                                            }}
                                            className={`${fb} ${aiFor === id ? "border-[#8ec5ff] bg-[#1d4a78] text-white" : "border-[#2d5871] bg-[#0c2b44]/95 text-[#c8dfe1] hover:border-[#8ec5ff]"}`}><SparkleIcon className="h-4 w-4" /></button>
                                        ) : null}
                                      </>
                                    ) : isTbl ? (
                                      <>
                                        {[["addRow", "+ Row", "Insert a row below the current cell"], ["addCol", "+ Col", "Insert a column to the right of the current cell"],
                                          ["delRow", "− Row", "Delete the current row"], ["delCol", "− Col", "Delete the current column"]].map(([op, label, tip]) => (
                                          <button key={op} type="button" title={tip} aria-label={tip}
                                            onPointerDown={(e) => e.stopPropagation()}
                                            onClick={(e) => { e.stopPropagation(); tblOp(id, op); }}
                                            className={tbBtn}>{label}</button>
                                        ))}
                                        <span className="mx-0.5 h-4 w-px bg-[#2d5871]" />
                                        <button type="button" title="Table settings (heading, rows, columns)" aria-label="Table settings"
                                          onPointerDown={(e) => e.stopPropagation()}
                                          onClick={(e) => { e.stopPropagation(); editTable(id); }}
                                          className="grid h-7 w-7 place-items-center rounded-full text-[#c8dfe1] hover:bg-white/10"><PencilIcon className="h-4 w-4" /></button>
                                        <button type="button" title="Delete table" aria-label="Delete table"
                                          onPointerDown={(e) => e.stopPropagation()}
                                          onClick={(e) => { e.stopPropagation(); removeTable(id); }}
                                          className="grid h-7 w-7 place-items-center rounded-full text-[#ff9da9] hover:bg-[#ff8e9c]/20"><TrashIcon className="h-4 w-4" /></button>
                                      </>
                                    ) : (
                                      <>
                                        {ALIGNS.map(([a, label]) => (
                                          <button key={a} type="button" title={label} aria-label={label} aria-pressed={(pending[key]?.align || tx?.align) === a} onClick={() => setTextAlign(id, a)}
                                            className={`grid h-7 w-7 place-items-center rounded-full transition ${(pending[key]?.align || tx?.align) === a ? "bg-[#2f80ff] text-white" : "text-[#c8dfe1] hover:bg-white/10"}`}><AlignIcon kind={a} className="h-4 w-4" /></button>
                                        ))}
                                        <span className="mx-0.5 h-4 w-px bg-[#2d5871]" />
                                        <button type="button" title="Edit text" aria-label="Edit text" onClick={() => editText(id)}
                                          className="grid h-7 w-7 place-items-center rounded-full text-[#c8dfe1] hover:bg-white/10"><PencilIcon className="h-4 w-4" /></button>
                                        <button type="button" title="Delete text" aria-label="Delete text" onClick={() => removeText(id)}
                                          className="grid h-7 w-7 place-items-center rounded-full text-[#ff9da9] hover:bg-[#ff8e9c]/20"><TrashIcon className="h-4 w-4" /></button>
                                      </>
                                    )}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </PageSurface>
                  </div>
                )}
                {busy && pdf ? (
                  <div className="pointer-events-none sticky bottom-2 left-full ml-auto flex w-fit items-center gap-2 rounded-full border border-[#2d5871] bg-[#081f35]/95 px-3 py-1.5 text-[11px] font-semibold text-[#c8dfe1]">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-[#f84f63]" />{busy}
                  </div>
                ) : null}
              </div>
              {/* end canvas */}
            </div>
            {/* end rail + canvas */}

            {/* ---------- right: fields (hidden while the AI panel is open) ---------- */}
            <AnimatePresence initial={false}>
            {fieldsOpen && !aiFor && !focusMode ? (
              <motion.div key="fields-dock" className="relative hidden min-h-0 lg:block"
                style={{ flexShrink: 0 }}
                initial={{ width: 0 }}
                animate={{ width: Math.max(dockW, 340) }}
                exit={{ width: 0 }}
                transition={resizingRef.current ? { duration: 0 } : { duration: 0.5, ease: [0.32, 0.72, 0, 1] }}>
              <motion.aside style={{ width: Math.max(dockW, 340), transformOrigin: "100% 0%" }}
                initial={{ opacity: 0, scale: 0.5, x: 24, y: -8 }}
                animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
                exit={{ opacity: 0, scale: 0.5, x: 24, y: -8, transition: { duration: 0.34, ease: [0.32, 0.72, 0, 1] } }}
                transition={{ type: "spring", stiffness: 260, damping: 30, mass: 0.9, opacity: { duration: 0.22 } }}
                className="absolute inset-y-0 right-0 flex min-h-0 flex-col rounded-2xl border border-[#16324c] bg-[#0a1f36]">
                <div
                  title="Drag to resize"
                  className="absolute inset-y-0 -left-2 z-20 w-2 cursor-col-resize touch-none rounded hover:bg-[#f84f63]/40"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    resizingRef.current = true;
                    const startX = e.clientX, startW = dockW;
                    const mv = (ev) => {
                      const maxW = Math.max(360, Math.min(1000, window.innerWidth * 0.42));
                      setDockW(clamp(startW + (startX - ev.clientX), 340, maxW));
                    };
                    const upH = () => { resizingRef.current = false; window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", upH); };
                    window.addEventListener("pointermove", mv);
                    window.addEventListener("pointerup", upH);
                  }} />
                <div className="flex shrink-0 items-center justify-between px-5 py-3">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-white">Fields</span>
                  <div className="flex items-center gap-2">
                    {log.length ? <span className="rounded-full bg-[#f84f63]/15 px-2 py-0.5 text-[10px] font-bold text-[#ff9da9]">{log.length} linked edit{log.length > 1 ? "s" : ""}</span> : null}
                    <button type="button" onClick={() => setFieldsOpen(false)} aria-label="Close fields panel" title="Close fields panel"
                      className="grid h-7 w-7 place-items-center rounded-full bg-[#f84f63] text-[#081f35] transition hover:bg-[#ff6377]"><CloseIcon className="h-4 w-4" /></button>
                  </div>
                </div>
                <div className="studio-scroll min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-4 pb-4">
                  {!fieldsOwnTrailerName && ![
                    ...(Array.isArray(schema?.general) ? schema.general : []),
                    ...(Array.isArray(schema?.sections) ? schema.sections.flatMap((item) => item?.fields || []) : []),
                  ].some((field) => field?.id === "trailer_name") ? (
                    <label className="block">
                      <span className={LABEL}>Trailer name</span>
                      <textarea
                        className={`${INPUT} mt-1 min-h-[88px] resize-y`}
                        rows={3}
                        value={data?.trailer_name ?? ""}
                        placeholder="Enter the trailer name"
                        aria-label="Trailer name"
                        onChange={(event) => setData((current) => ({ ...current, trailer_name: event.target.value }))}
                      />
                    </label>
                  ) : null}
                  {fieldsPanel}
                  <div>
                    {pageSection?.dynamicAnalysis && readSubsections(data[subsectionKey]).length ? (
                      <div>
                        <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[#8faebb]">Subsections</p>
                        <ul className="space-y-1.5">
                          {readSubsections(data[subsectionKey]).map((s, i) => (
                            <li key={i} className="flex items-center justify-between gap-2 rounded-lg border border-[#2d5871] bg-[#103a55] px-2.5 py-1.5 text-[11px] text-[#c8dfe1]">
                              <span className="truncate">5.{analysisNumber}.{i + 1} {s.title}</span>
                              <button type="button" onClick={() => removeSubsection(i)} aria-label="Delete subsection" className="text-[#ff9da9] hover:text-white">×</button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    <p data-tour="linked-edits" className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[#8faebb]">Linked edits from the PDF</p>
                    {log.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-[#2d5871] p-3 text-center text-xs leading-5 text-[#8faebb]">
                        Click a grey [ placeholder ] directly in the PDF to add or edit a value. It is saved to the linked variable, and calculations and the preview update automatically.
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {log.map((c, i) => (
                          <li key={i} className="rounded-lg border border-[#2d5871] bg-[#103a55] p-2.5 text-[11px] text-[#c8dfe1]">
                            <p className="font-semibold text-white">{c.label}</p>
                            <p className="mt-0.5 text-[#8faebb]">{String(c.from) || "(empty)"} → <b className="text-[#8ed0c9]">{c.to}</b></p>
                            <button type="button" onClick={() => revert(c)} className="mt-1.5 text-[10px] font-bold uppercase text-[#f84f63] hover:underline">Revert</button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </motion.aside>
              </motion.div>
            ) : null}
            </AnimatePresence>

            {/* ---------- right: AI suggestions (takes the same slot as Fields) ---------- */}
            {aiFor && !focusMode ? (
              <aside
                style={{ flex: `0 0 ${dockW}px`, width: dockW, minWidth: 340 }}
                className="relative hidden min-h-0 flex-col rounded-2xl border border-[#16324c] bg-[#0a1f36] lg:flex"
              >
                <AiSidePanel
                  file={imageApi?.getFile?.(aiFor) || null}
                  result={aiSuggestions[aiFor]?.result || null}
                  status={aiSuggestions[aiFor]?.status || "idle"}
                  error={aiSuggestions[aiFor]?.error || ""}
                  onRegenerate={() => requestAiSuggestion(aiFor)}
                  onDiscard={() => { clearAiSuggestion(aiFor); setAiFor(null); }}
                  onApprove={(approved) => approveAiSuggestion(aiFor, approved)}
                  onClose={() => setAiFor(null)}
                />
              </aside>
            ) : null}
          </div>
          {/* end body */}
        </section>
      </div>

      {/* image title prompt */}
      {imgDlg ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-[#03121f]/80 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#2d5871] bg-[#0c2b44] p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-white">Add a title for this image</h3>
            <p className="mt-1 text-[11px] leading-4 text-[#8faebb]">The title is placed directly below the image with a 20px margin.</p>
            <input autoFocus className={`${INPUT} mt-3`} placeholder="e.g. Figure 3 - Von Mises stress plot" value={imgDlg.title}
              onChange={(e) => setImgDlg({ ...imgDlg, title: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter") saveImageTitle(); }} />
            <div className="mt-4 flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setImgDlg(null)}>Skip</Btn>
              <Btn variant="primary" icon="check" onClick={saveImageTitle}>Add title</Btn>
            </div>
          </div>
        </div>
      ) : null}

      {subDlg ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-[#03121f]/80 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#2d5871] bg-[#0c2b44] p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-white">{`+ Add subsection 5.${subNumber}.${readSubsections(data[subKey]).length + 1}`}</h3>
            <p className="mt-1 text-[11px] leading-4 text-[#8faebb]">This subsection is added under the current Analysis and appears automatically in the Report Index.</p>
            <label className="mt-4 block"><span className={LABEL}>Subsection title</span>
              <input autoFocus className={`${INPUT} mt-1`} value={subDlg.title} onChange={(e) => setSubDlg({ ...subDlg, title: e.target.value })} placeholder="e.g. Load case assumptions" />
            </label>
            <label className="mt-3 block"><span className={LABEL}>Content</span>
              <textarea className={`${INPUT} mt-1 h-32 resize-y`} value={subDlg.body} onChange={(e) => setSubDlg({ ...subDlg, body: e.target.value })} placeholder="Add the subsection text…" />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setSubDlg(null)}>Cancel</Btn>
              <Btn variant="primary" icon="check" onClick={saveSubsection}>Add subsection</Btn>
            </div>
          </div>
        </div>
      ) : null}

      {/* text / field / table dialog */}
      {dlg ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-[#03121f]/80 p-4"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && (dlg.mode === "edit" || dlg.mode === "field")) applyDialog();
          }}>
          <div className="w-full max-w-lg rounded-2xl border border-[#2d5871] bg-[#0c2b44] p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-white">
              {dlg.mode === "field" ? `Enter ${dlg.field.label}` : dlg.mode === "tb" ? (dlg.id ? "Edit text" : "Add text") : dlg.mode === "tbl" ? "Add table" : dlg.mode === "tbset" ? "Table settings" : `Edit line on page ${dlg.page}`}
            </h3>
            <p className="mt-1 text-[11px] leading-4 text-[#8faebb]">
              {dlg.mode === "field" ? (dlg.field.type === "textarea" ? `Variable: ${dlg.field.id}. Enter project-specific text, then press Ctrl+Enter or Save to update the preview.` : `Variable: ${dlg.field.id}. Press Enter to save and update the preview.`)
                : dlg.mode === "tb" ? "Uses the same font, size, colour and margins as the report text. Leave size empty to match."
                : isTableDlg ? "Give the table a heading and choose its size. Afterwards click any cell to type in it; Tab moves to the next cell and adds a row after the last one."
                : "Type a value in place of a [ placeholder ] or change a value. It is saved to its field."}
            </p>
            {isTableDlg ? (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <label className="col-span-2 block"><span className={LABEL}>Table heading</span>
                  <input autoFocus className={`${INPUT} mt-1`} value={dlg.title || ""} placeholder="e.g. Table 1 - Revision history"
                    onChange={(e) => setDlg({ ...dlg, title: e.target.value })}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyDialog(); } }} /></label>
                <label className="block"><span className={LABEL}>Rows</span>
                  <input type="number" min={1} max={50} className={INPUT} value={dlg.rows} onChange={(e) => setDlg({ ...dlg, rows: e.target.value })} /></label>
                <label className="block"><span className={LABEL}>Columns</span>
                  <input type="number" min={1} max={20} className={INPUT} value={dlg.cols} onChange={(e) => setDlg({ ...dlg, cols: e.target.value })} /></label>
                <label className="col-span-2 flex items-center gap-2 text-[11px] text-[#c9dfe3]">
                  <input type="checkbox" className="accent-[#f84f63]" checked={!!dlg.headerRow} onChange={(e) => setDlg({ ...dlg, headerRow: e.target.checked })} />Header row (bold, shaded)
                </label>
              </div>
            ) : dlg.mode === "field" ? (
              dlg.field.type === "select" ? (
                <select autoFocus className={`${INPUT} mt-3`} value={dlg.value} onChange={(e) => setDlg({ ...dlg, value: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyDialog(); } }}>
                  {!dlg.value ? <option value="" disabled>Select a value…</option> : null}
                  {dlg.field.opts.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              ) : dlg.field.type === "textarea" ? (
                <textarea autoFocus className={`${INPUT} mt-3 h-36 resize-y`} value={dlg.value} onChange={(e) => setDlg({ ...dlg, value: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); applyDialog(); } }} />
              ) : (
                <input autoFocus className={`${INPUT} mt-3`} type={dlg.field.type === "number" ? "number" : dlg.field.type === "date" ? "date" : "text"} step={dlg.field.type === "number" ? "any" : undefined}
                  value={dlg.value} onChange={(e) => setDlg({ ...dlg, value: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyDialog(); } }} />
              )
            ) : <textarea autoFocus className={`${INPUT} mt-3 h-28 resize-none`} value={dlg.text} onChange={(e) => setDlg({ ...dlg, text: e.target.value })} />}
            {dlg.mode !== "field" && !isTableDlg ? <div className="mt-2 grid grid-cols-3 gap-2">
              <label className="block"><span className={LABEL}>Size</span>
                <input type="number" className={INPUT} placeholder={dlg.mode === "tb" ? "Auto" : undefined} value={dlg.size} onChange={(e) => setDlg({ ...dlg, size: e.target.value })} /></label>
              {dlg.mode === "tb" ? <span /> : (
                <label className="block"><span className={LABEL}>Colour</span>
                  <input type="color" className="h-9 w-full cursor-pointer rounded-lg border border-[#2d5871] bg-[#103a55] p-1" value={dlg.color || "#111111"} onChange={(e) => setDlg({ ...dlg, color: e.target.value })} /></label>
              )}
              <div className="flex items-end gap-3 pb-2 text-[11px] text-[#c9dfe3]">
                <label className="flex items-center gap-1"><input type="checkbox" className="accent-[#f84f63]" checked={!!dlg.bold} onChange={(e) => setDlg({ ...dlg, bold: e.target.checked })} />Bold</label>
                <label className="flex items-center gap-1"><input type="checkbox" className="accent-[#f84f63]" checked={!!dlg.italic} onChange={(e) => setDlg({ ...dlg, italic: e.target.checked })} />Italic</label>
              </div>
            </div> : null}
            <div className="mt-4 flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setDlg(null)}>Cancel</Btn>
              <Btn variant="primary" icon="check" onClick={applyDialog}>{dlg.mode === "field" ? "Save value" : dlg.mode === "tbl" ? "Create table" : "Apply"}</Btn>
            </div>
          </div>
        </div>
      ) : null}

      {contextMenu ? (
        <div data-pdf-context-menu role="menu" aria-label="PDF tools"
          className="fixed z-[150] w-56 overflow-hidden rounded-xl border border-[#2f5b75] bg-[#0e3250] p-1.5 text-white shadow-2xl"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onContextMenu={(event) => event.preventDefault()}>
          <p className="px-2.5 pb-1 pt-1 text-[9px] font-bold uppercase tracking-wider text-[#8faebb]">PDF tools</p>
          <button type="button" role="menuitem" onClick={() => { setTool("select"); setContextMenu(null); }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#d7e9ec] hover:bg-[#16415f]">
            <Icon name="cursor" className="h-4 w-4 text-[#8ed0c9]" /><span className="flex-1">Select</span><kbd className="text-[10px] text-[#8faebb]">V</kbd>
          </button>
          <button type="button" role="menuitem" onClick={() => { const m = contextMenu; setContextMenu(null); menuEditText(m); }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#d7e9ec] hover:bg-[#16415f]">
            <Icon name="textCursor" className="h-4 w-4 text-[#8ed0c9]" /><span className="flex-1">Edit text here</span><kbd className="text-[10px] text-[#8faebb]">T</kbd>
          </button>
          <button type="button" role="menuitem" onClick={() => { const m = contextMenu; setContextMenu(null); menuAddText(m); }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#d7e9ec] hover:bg-[#16415f]">
            <Icon name="text" className="h-4 w-4 text-[#8ed0c9]" /><span className="flex-1">Add text here</span><kbd className="text-[10px] text-[#8faebb]">A</kbd>
          </button>
          <button type="button" role="menuitem" onClick={() => { const m = contextMenu; setContextMenu(null); menuAddTable(m); }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#d7e9ec] hover:bg-[#16415f]">
            <Icon name="table" className="h-4 w-4 text-[#8ed0c9]" /><span className="flex-1">Add table here</span><kbd className="text-[10px] text-[#8faebb]">G</kbd>
          </button>
          {imageApi ? (
            <button type="button" role="menuitem" onClick={() => { setContextMenu(null); addRef.current?.click(); }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#d7e9ec] hover:bg-[#16415f]">
              <ImagePlusIcon className="h-4 w-4 text-[#8ed0c9]" /><span className="flex-1">Add image to section</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Preview & Download popup */}
      {previewOpen ? (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-[#03121f]/90 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Report preview"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setPreviewOpen(false); }}>
          <div className="flex h-[90vh] max-h-[960px] w-full max-w-[1100px] flex-col overflow-hidden rounded-2xl border border-[#2f5b75] bg-[#0b2038] shadow-2xl">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#16324c] px-4 py-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-white">Report preview</h3>
                <p className="text-[11px] text-[#8faebb]">
                  {previewBusy ? "Building the latest version…" : `Page ${Math.min(previewPage, info?.page_count || 1)} of ${info?.page_count || 0}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!previewBusy && pdf && info ? (
                  <div className="flex items-center overflow-hidden rounded-xl border border-[#2f5b75] bg-[#0f2a47] text-xs font-semibold text-[#c8dfe1]" role="group" aria-label="Zoom">
                    <button type="button" onClick={() => zoomPreview(1 / 1.15)} aria-label="Zoom out" title="Zoom out" className="h-9 w-9 text-base hover:bg-[#16395e]">−</button>
                    <button type="button" onClick={() => setPreviewMode("width")} title="Fit width"
                      className="h-9 min-w-[54px] border-x border-[#2f5b75] px-2 tabular-nums hover:bg-[#16395e]">
                      {Math.round(previewScaleFor(info.pages[0]) * 100)}%
                    </button>
                    <button type="button" onClick={() => zoomPreview(1.15)} aria-label="Zoom in" title="Zoom in" className="h-9 w-9 text-base hover:bg-[#16395e]">+</button>
                    <button type="button" onClick={() => setPreviewMode("width")} aria-pressed={previewView.mode === "width"} title="Fit width"
                      className={`h-9 border-l border-[#2f5b75] px-2.5 ${previewView.mode === "width" ? "bg-[#4F81BD] text-white" : "hover:bg-[#16395e]"}`}>Fit width</button>
                    <button type="button" onClick={() => setPreviewMode("page")} aria-pressed={previewView.mode === "page"} title="Fit whole page"
                      className={`h-9 border-l border-[#2f5b75] px-2.5 ${previewView.mode === "page" ? "bg-[#4F81BD] text-white" : "hover:bg-[#16395e]"}`}>Fit page</button>
                  </div>
                ) : null}
                {downloadControl}
                <button type="button" onClick={() => setPreviewOpen(false)} aria-label="Close preview" title="Close"
                  className="grid h-9 w-9 place-items-center rounded-full bg-[#16324c] text-[#c8dfe1] hover:bg-[#f84f63] hover:text-[#081f35]"><CloseIcon className="h-4 w-4" /></button>
              </div>
            </div>

            {previewBusy || !pdf || !info ? (
              <div className="flex min-h-0 flex-1 items-center justify-center bg-[#050f1c] text-sm text-[#7f9dab]">
                {previewBusy || busy
                  ? <span className="inline-flex items-center gap-2"><span className="h-2 w-2 animate-pulse rounded-full bg-[#f84f63]" />Preparing the preview…</span>
                  : "The preview could not be built."}
              </div>
            ) : (
              <div className="flex min-h-0 flex-1">
                {/* thumbnails */}
                <div ref={previewThumbsRef} className="studio-scroll thumbnail-scrollbar-hidden hidden w-[132px] shrink-0 space-y-3 overflow-y-auto border-r border-[#16324c] bg-[#071526] p-3 sm:block">
                  {info.pages.map((p) => {
                    const sc = 104 / Math.max(1, p.width);
                    return (
                      <LazyThumb key={p.number} pdf={pdf} number={p.number} scale={sc} height={p.height * sc} version={version}
                        active={p.number === previewPage} onClick={() => goPreviewPage(p.number)} />
                    );
                  })}
                </div>
                {/* pages */}
                <div ref={previewScrollRef} onScroll={onPreviewScroll} className="studio-scroll min-h-0 min-w-0 flex-1 space-y-4 overflow-auto bg-[#050f1c] p-4">
                  {info.pages.map((p) => {
                    const scale = previewScaleFor(p);
                    return <LazyPage key={p.number} pdf={pdf} number={p.number} scale={scale} width={p.width * scale} height={p.height * scale} version={version} />;
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className={`fixed bottom-4 left-4 z-[140] max-w-[min(92vw,440px)] rounded-xl border px-4 py-3 text-xs shadow-2xl ${toast.kind === "error" ? "border-[#f84f63]/60 bg-[#3a1620] text-[#ffd5da]" : "border-[#3a8f8a]/60 bg-[#0d3739] text-[#d4f5ef]"}`} role="status">
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}