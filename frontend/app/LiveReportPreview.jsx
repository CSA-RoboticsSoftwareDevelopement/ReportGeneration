"use client";

/*
 * Live HTML preview of the certification report.
 * Wording, styles and tables come from the report engine (/api/preview/html), so they
 * match the PDF. The page chrome mirrors engine.NumCanvas.decor() in points.
 * Field values are patched in the DOM on every keystroke; the server story (calculated
 * values, new rows) refreshes ~200 ms after typing stops.
 */
import { createContext, Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

const ASSET = "/api/report-assets/";
const PX = 4 / 3; // CSS px per pt
const PAGE_W = 612, PAGE_H = 792, BAR = 54, FX = 90, FW = 468, FRAME_TOP = 138, FRAME_H = 584;
const TITLE_LEFT = 190, TITLE_RIGHT = 32; // space for the cover title: right of the logo, left of the page edge (same as the engine)
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const NAVY = "#00205B", BLUE = "#4F81BD", HEAD = "#95B3D7", GREY = "#9A9A9A";
// Calibri first: a computer that has it (every Windows PC with Office) shows real Calibri; others fall back to the bundled Carlito (same widths).
const FAMILY = { c: "Calibri, Carlito, sans-serif", h: "Helvetica, Arial, sans-serif", t: "'Times New Roman', Times, serif", m: "'Courier New', Courier, monospace" };
const FONT_CHOICES = [["carlito", "Calibri (Carlito)", "c"], ["helvetica", "Helvetica", "h"], ["times", "Times", "t"], ["courier", "Courier", "m"]];
const FONT_CSS =
  [["Regular", 400, "normal"], ["Bold", 700, "normal"], ["Italic", 400, "italic"], ["BoldItalic", 700, "italic"]]
    .map(([f, w, s]) => `@font-face{font-family:Carlito;src:url(${ASSET}Carlito-${f}.ttf) format("truetype");font-weight:${w};font-style:${s};font-display:block}`)
    .join("") + ".rg-live sup,.rg-live sub{font-size:70%;line-height:0}" +
    ".rg-live [data-pid]{overflow-wrap:anywhere;word-break:break-word}" +
    // Inputs always look editable; background/box-shadow/outline don't change layout, so wrapping still matches the PDF.
  ".rg-live [data-f]{font-weight:700}" +
  ".rg-live [data-f] i{font-weight:400}" +
    // Cover page: the "Name and address of Applicant:" / "Project Name:" headings stay bold; only the typed values are normal weight.
   ".rg-live [data-page=\"0\"] [data-pid]:has(:is([data-f='applicant'],[data-f='project_name'],[data-f='cert_no'])){font-weight:700 !important}" +
  ".rg-live [data-page=\"0\"] [data-pid]:has(:is([data-f='applicant'],[data-f='project_name'],[data-f='cert_no'])) :is(b,strong){font-weight:700 !important}" +
  ".rg-live [data-page=\"0\"] [data-pid]:has(:is([data-f='applicant'],[data-f='project_name'],[data-f='cert_no'])) [data-f]{font-weight:400 !important}" +
   ".rg-live [data-page=\"0\"] [data-pid]:has(:is([data-f='applicant'],[data-f='applicant_address'],[data-f='project_name'],[data-f='cert_no'])){font-weight:700 !important}" +
  ".rg-live [data-page=\"0\"] [data-pid]:has(:is([data-f='applicant'],[data-f='applicant_address'],[data-f='project_name'],[data-f='cert_no'])) :is(b,strong){font-weight:700 !important}" +
  ".rg-live [data-page=\"0\"] [data-pid]:has(:is([data-f='applicant'],[data-f='applicant_address'],[data-f='project_name'],[data-f='cert_no'])) [data-f]{font-weight:400 !important}" +
  // Cover page revision table: the typed values (R0, date, Initial Release, HK, Checked by) are normal weight; the header row stays bold.
  ".rg-live [data-page=\"0\"] td [data-f]{font-weight:400 !important}" +
  ".rg-live [data-fit]{display:inline-block;white-space:nowrap;line-height:1;text-transform:uppercase;font-family:Verdana,sans-serif;font-size:calc(22pt*var(--ct,1))}" +
  ".rg-live [data-fit]:not([data-empty='1'])::first-letter{font-size:calc(36pt*var(--ct,1))}" +
  ".rg-edit [data-f]{cursor:text;border-radius:2px;background:#e8f0fa;box-shadow:inset 0 -1.5px 0 #4F81BD;-webkit-box-decoration-break:clone;box-decoration-break:clone}" +
  ".rg-edit [data-f]:not([data-empty='1']){font-weight:700 !important}" +
  ".rg-edit [data-f]:hover{background:#d4e3f5}" +
  ".rg-edit [data-f]:focus{background:#fff8c5;box-shadow:none;outline:1.5px solid #4F81BD}" +
  // Empty hints are generated content, so focusing them never selects the pink-highlighted hint text.
  ".rg-edit [data-f][data-empty='1']:empty::before{content:'[ ' attr(data-l) ' ]';color:#9A9A9A;font-style:italic;font-weight:400}" +
  ".rg-para-move{opacity:0;transition:opacity .15s}.rg-edit .rg-parawrap:hover .rg-para-move,.rg-para-move:focus-visible{opacity:1}" +
  ".rg-edit [data-pid]:hover{outline:1px dashed #b8c4d4;outline-offset:2px}" +
  ".rg-para-del{position:absolute;right:0;top:-20pt;z-index:30;display:grid;place-items:center;width:17pt;height:17pt;border:1px solid #ff9cab;border-radius:50%;background:#fff;color:#d51e3c;box-shadow:0 1pt 4pt rgba(0,0,0,.22);cursor:pointer;opacity:0;transition:opacity .25s cubic-bezier(.32,.72,0,1),transform .3s cubic-bezier(.32,.72,0,1),background .2s cubic-bezier(.32,.72,0,1)}" +
  ".rg-text-del{top:0;height:min(17pt,100%)}.rg-text-del svg{max-width:80%;max-height:80%}" +
  ".rg-edit [data-pid]:hover .rg-para-del,.rg-edit [data-pid]:focus-within .rg-text-del,.rg-edit [data-table-overlay]:hover .rg-para-del,.rg-para-del:focus-visible{opacity:1}" +
  ".rg-para-del:hover{background:#fff0f2;transform:scale(1.08)}.rg-para-del:focus-visible{outline:2px solid #4F81BD;outline-offset:2px}" +
  ".rg-text-del:hover{transform:none}" +
  // table row remove (on hover) and add icons for the compliance / materials tables
  ".rg-row-x{position:absolute;top:2pt;right:2pt;width:13pt;height:13pt;border-radius:50%;border:0;background:#B00020;color:#fff;display:grid;place-items:center;cursor:pointer;opacity:0;transition:opacity .25s cubic-bezier(.32,.72,0,1);box-shadow:0 1pt 3pt rgba(0,0,0,.3)}" +
  ".rg-row:hover .rg-row-x,.rg-row-x:focus-visible{opacity:1}" +
  ".rg-tbl-add{position:absolute;left:-7pt;bottom:-7pt;width:15pt;height:15pt;border-radius:50%;border:0;background:#4F81BD;color:#fff;font:700 11pt/15pt Helvetica,Arial,sans-serif;cursor:pointer;opacity:.45;box-shadow:0 1pt 3pt rgba(0,0,0,.3)}" +
  ".rg-tbl:hover .rg-tbl-add,.rg-tbl-add:focus-visible{opacity:1}" +
  ".rg-ico{display:grid;place-items:center;flex:none;width:15pt;height:15pt;border-radius:50%;border:0;color:#fff;font:700 9pt/15pt Helvetica,Arial,sans-serif;cursor:pointer;box-shadow:0 1pt 3pt rgba(0,0,0,.3);padding:0;line-height:1}" +
  ".rg-ico-add{background:#4F81BD}.rg-ico-del{background:#B00020;font-size:7.5pt}" +
  ".rg-tools{position:absolute;display:flex;gap:3pt;opacity:0;transition:opacity .25s cubic-bezier(.32,.72,0,1);z-index:4}" +
  ".rg-head:hover .rg-tools,.rg-imgwrap:hover .rg-tools,.rg-tools:focus-within{opacity:1}" +
  ".rg-pgtools{position:absolute;right:24pt;top:10pt;display:flex;gap:4pt;opacity:0;transition:opacity .25s cubic-bezier(.32,.72,0,1);z-index:6}" +
  "[data-page]:hover .rg-pgtools,.rg-pgtools:focus-within{opacity:1}" +
  ".rg-page-insert{height:28pt;display:flex;align-items:center;justify-content:center;flex:none}" +
  ".rg-page-insert .rg-pgbtn{opacity:.65;transition:opacity .25s cubic-bezier(.32,.72,0,1),transform .3s cubic-bezier(.32,.72,0,1)}" +
  ".rg-page-insert:hover .rg-pgbtn,.rg-page-insert:focus-within .rg-pgbtn{opacity:1;transform:scale(1.08)}" +
  ".rg-pgbtn{display:grid;place-items:center;width:18pt;height:18pt;padding:0;border:0;border-radius:50%;background:#4F81BD;color:#fff;font:700 12pt/18pt Helvetica,Arial,sans-serif;text-align:center;cursor:pointer;box-shadow:0 1pt 3pt rgba(0,0,0,.3)}" +
  ".rg-pgbtn:hover{filter:brightness(1.15)}" +
  ".rg-pgbtn-del{background:#B00020}" +
  ".rg-edit [data-pid][contenteditable]:focus{outline:1.5px solid #4F81BD;outline-offset:2px;background:#fffbe0}" +
  ".rg-edit [data-compliance-requirement][contenteditable]{cursor:text}" +
  ".rg-edit [data-compliance-requirement][contenteditable]:focus{outline:1.5px solid #4F81BD;outline-offset:1px;background:#fffbe0}" +
  ".rg-edit [data-f]:focus:empty::before{content:'[ ' attr(data-l) ' ]';color:#9A9A9A;font-style:italic}";
const FOOTER = [["footer_rae_no", "rae_no", "RAE No."], ["footer_applicant", "applicant", "Applicant"], ["footer_project_name", "project_name", "Project name"]];
const pt = (v) => `${v}pt`;
const TABLE_ROW_PT = 16;
const samePages = (a, b) => a.length === b.length && a.every((page, i) => page.length === b[i].length && page.every((value, j) => value === b[i][j]));
const TABLE_PRESETS = {
  blue: { headerFill: "#dceaf7", bandFill: "#f1f6fb", bodyFill: "#ffffff", border: "#4f81bd", text: "#000000" },
  green: { headerFill: "#d9ead3", bandFill: "#f1f7ee", bodyFill: "#ffffff", border: "#6aa84f", text: "#142016" },
  slate: { headerFill: "#d9e1e8", bandFill: "#f1f3f5", bodyFill: "#ffffff", border: "#657786", text: "#17212b" },
  plain: { headerFill: "#ffffff", bandFill: "#ffffff", bodyFill: "#ffffff", border: "#000000", text: "#000000" },
};
const parseOps = (s) => {
  try {
    const o = JSON.parse(s || "{}");
    return { blank: Array.isArray(o.blank) ? o.blank : [], del: Array.isArray(o.del) ? o.del : [] };
  } catch { return { blank: [], del: [] }; }
};
const columnNumber = (letters) => [...String(letters).toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const numericCell = (value) => {
  const text = String(value ?? "").trim().replace(/,/g, "");
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};
const formulaValuesFor = (table) => {
  const cells = Array.isArray(table.cellText) ? table.cellText : [];
  const cache = new Map();
  const cell = (row, col, stack = new Set()) => {
    const key = `${row}:${col}`;
    if (cache.has(key)) return cache.get(key);
    const raw = String(cells[row]?.[col] ?? "");
    if (!raw.startsWith("=")) return raw;
    if (stack.has(key)) return "#CYCLE!";
    const nextStack = new Set(stack); nextStack.add(key);
    let expr = raw.slice(1).replace(/\[@([^\]]+)\]/g, (_, header) => {
      const idx = (cells[0] || []).findIndex((name) => String(name).trim().toLocaleLowerCase() === String(header).trim().toLocaleLowerCase());
      return idx < 0 ? "#REF!" : String(numericCell(cell(row, idx, nextStack)) ?? 0);
    });
    const rangeValues = (range) => {
      const m = /^([A-Z]{1,3})(\d+):([A-Z]{1,3})(\d+)$/i.exec(range.trim());
      if (!m) return null;
      const c1 = columnNumber(m[1]), c2 = columnNumber(m[3]), r1 = Number(m[2]) - 1, r2 = Number(m[4]) - 1, out = [];
      for (let rr = Math.min(r1, r2); rr <= Math.max(r1, r2); rr++) for (let cc = Math.min(c1, c2); cc <= Math.max(c1, c2); cc++) out.push(numericCell(cell(rr, cc, nextStack)));
      return out;
    };
    expr = expr.replace(/\b(SUM|AVERAGE|COUNT|MIN|MAX)\(([^()]*)\)/gi, (_, fn, arg) => {
      let values = [];
      const structured = /^([^[]+)\[([^\]]+)\]$/.exec(arg.trim());
      if (structured && String(structured[1]).trim().toLocaleLowerCase() === String(table.name || "").trim().toLocaleLowerCase()) {
        const col = (cells[0] || []).findIndex((name) => String(name).trim().toLocaleLowerCase() === String(structured[2]).trim().toLocaleLowerCase());
        if (col < 0) return "#REF!";
        values = cells.slice(table.headerRow ? 1 : 0).map((_, i) => numericCell(cell(i + (table.headerRow ? 1 : 0), col, nextStack))).filter((n) => n != null);
      } else {
        const range = rangeValues(arg);
        if (range) values = range.filter((n) => n != null);
        else values = arg.split(",").map((part) => numericCell(part.trim())).filter((n) => n != null);
      }
      if (fn.toUpperCase() === "COUNT") return String(values.length);
      if (!values.length) return "0";
      if (fn.toUpperCase() === "SUM") return String(values.reduce((a, b) => a + b, 0));
      if (fn.toUpperCase() === "AVERAGE") return String(values.reduce((a, b) => a + b, 0) / values.length);
      return String(fn.toUpperCase() === "MIN" ? Math.min(...values) : Math.max(...values));
    });
    expr = expr.replace(/\b([A-Z]{1,3})(\d+)\b/gi, (_, col, row) => {
      const value = numericCell(cell(Number(row) - 1, columnNumber(col), nextStack));
      return value == null ? "0" : String(value);
    }).replace(/\^/g, "**");
    let result;
    if (expr.includes("#REF!")) result = "#REF!";
    else if (!/^[\d\s()+\-*/.%*]+$/.test(expr)) result = "#VALUE!";
    else {
      try { const value = Function(`"use strict"; return (${expr});`)(); result = Number.isFinite(value) ? String(value) : "#VALUE!"; }
      catch { result = "#VALUE!"; }
    }
    cache.set(key, result);
    return result;
  };
  return cells.map((row, r) => row.map((_, c) => cell(r, c)));
};
const withFormulaValues = (table) => ({ ...table, formulaValues: formulaValuesFor(table) });
const translateFormula = (formula, delta) => String(formula).replace(/\b([A-Z]{1,3})(\d+)\b/gi, (_, col, row) => `${col}${Math.max(1, Number(row) + delta)}`);
// Page views: zoom from the visible area (w, h in px). "spread" lays pages out two across.
const VIEWS = {
  width: { label: "Fit width", zoom: (w) => w / (PAGE_W * PX) },
  page: { label: "Fit page", zoom: (w, h) => Math.min(w / (PAGE_W * PX), h / (PAGE_H * PX)) },
  actual: { label: "Actual size (100%)", zoom: () => 1 },
  spread: { label: "Two pages", zoom: (w) => (w - 12) / (2 * PAGE_W * PX) },
};

/* Stable identity of a top-level block, used to anchor a table (or figure) right after it. */
const blockKey = (b) => {
  if (!b) return "";
  if (b.t === "p" && b.pid) return `p:${b.pid}`;
  if (b.t === "img") return `i:${b.id}`;
  if (b.t === "keep") { const im = b.items?.find((x) => x.t === "img"); return im ? `i:${im.id}` : ""; }
  return "";
};

/* Added-table geometry: colW = column fractions (sum 1), rowH = row heights in points. */
const tblSizes = (v) => {
  const rows = Math.max(1, Number(v.rows) || 1), cols = Math.max(1, Number(v.cols) || 1);
  const w = Number(v.w) || FW, h = Number(v.h) || rows * TABLE_ROW_PT;
  const colW = Array.isArray(v.colW) && v.colW.length === cols ? v.colW.map(Number) : Array(cols).fill(1 / cols);
  const rowH = Array.isArray(v.rowH) && v.rowH.length === rows ? v.rowH.map(Number) : Array(rows).fill(h / rows);
  return { rows, cols, w, h, colW, rowH };
};

/* Highlight the colour words in the compliance legend: (Green) (Yellow) (Blue). */
const LEGEND_FILL = { Green: "#33cc33", Yellow: "#ffeb3b", Blue: "#6fa8dc" };
const highlightLegend = (html) => String(html).replace(/\((Green|Yellow|Blue)\)/g,
  (_, w) => `(<span style="background:${LEGEND_FILL[w]};color:#000;padding:0 2pt;border-radius:2pt;-webkit-box-decoration-break:clone;box-decoration-break:clone">${w}</span>)`);

function Para({ b }) {
  const ctx = useContext(ImgCtx);
  const s = b.st;
  const move = b.pid && ctx?.editable ? ctx.paraOffset?.(b.pid) : null;
  const moveStyle = move ? { transform: `translate(${pt(move.x || 0)}, ${pt(move.y || 0)})`, position: "relative", zIndex: move.active ? 8 : undefined,
    ...(move.active ? { opacity: 0.96, outline: "1px dashed #2f80ff", outlineOffset: "2pt", background: "rgba(232,240,250,.12)" } : null) } : null;
  const caption = String(b.pid || "").startsWith("cap__");
  const dragHandle = move ? <button type="button" data-tool-overlay className="rg-para-move" title="Drag to move this text or heading" aria-label="Drag to move this text or heading"
    onPointerDown={(event) => ctx.startParaMove(event, b.pid)}
    style={{ position: "absolute", left: caption ? "auto" : "-7pt", right: caption ? "-20pt" : "auto", top: 0, zIndex: 30, width: "16pt", height: "16pt", padding: 0, display: "grid", placeItems: "center", border: "1px solid #2f80ff", borderRadius: "3pt", background: "#fff", color: "#2f80ff", cursor: "move", touchAction: "none", opacity: move.active ? 1 : undefined }}>
    <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 1v14M1 8h14M5 4 8 1l3 3M5 12l3 3 3-3M4 5 1 8l3 3m8-6 3 3-3 3" /></svg>
  </button> : null;

  // React 19 diffs dangerouslySetInnerHTML by object identity: reuse one object per block so a
  // re-render doesn't rewrite every paragraph (and wipe the value being typed).
  const bulletGap = b.bullet && s ? Math.max(0, Number(s.li || 0) - Number(b.bi || 0)) : 0;
  const bulletHtml = bulletGap
    ? String(b.html).replace(/<br\s*\/?>(â€¢(?:&nbsp;|\u00a0|\s)?)/g, `<br/><span style="display:inline-block;width:${bulletGap}pt;margin-left:-${bulletGap}pt">$1</span>`)
    : b.html;
  const html = b.__h || (b.__h = { __html: highlightLegend(bulletHtml) });
  const rev = useContext(ParaRevCtx)[b.pid] || 0;
  if (!s) return <div key={rev} className="rg-parawrap" data-pid={b.pid || undefined} data-bullet={b.bullet ? "1" : undefined} style={{ position: "relative", ...(String(b.pid || "").startsWith("cap__") ? { width: "fit-content", maxWidth: "100%", marginLeft: "auto", marginRight: "auto" } : {}), ...moveStyle }}>
    {dragHandle}
    {b.pid && !/^cap__/.test(b.pid) && ctx?.editable && <button type="button" data-tool-overlay className="rg-para-del rg-text-del" title="Delete this text" aria-label="Delete this text"
      onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); if (b.pid.includes("__blank_") && ctx.deleteBlankPage) ctx.deleteBlankPage(b.pid); else ctx.commit(`${b.pid.includes("__blank_") ? "para__" : "para_hidden__"}${b.pid}`, b.pid.includes("__blank_") ? "" : "1"); }}>
      <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg>
    </button>}
    <div dangerouslySetInnerHTML={html} />
  </div>;
  const font = { fontFamily: FAMILY[s.fam], fontSize: pt(s.size), lineHeight: pt(s.lead) };
  return (
    <div key={rev} className={`rg-parawrap${b.main ? " rg-head" : ""}`} style={{ position: "relative", padding: `${pt(s.sb)} 0 ${pt(s.sa)}`, ...(caption ? { width: "fit-content", maxWidth: "100%", marginLeft: "auto", marginRight: "auto" } : {}), ...moveStyle }}>
      {dragHandle}
      {b.bullet && (
        <span style={{ ...font, position: "absolute", top: pt(s.sb), left: pt(b.bi), fontFamily: b.bmono ? "Courier, monospace" : font.fontFamily }}>{b.bullet}</span>
      )}
      <div
        data-pid={b.pid || undefined}
        data-bullet={b.bullet ? "1" : undefined}
        data-left-indent={s.li || 0}
        data-bullet-indent={b.bi || 0}
        style={{ ...font, position: "relative", color: s.color, textAlign: s.align, paddingLeft: pt(s.li), textIndent: pt(s.fi), fontWeight: s.b ? 700 : 400, fontStyle: s.i ? "italic" : "normal", background: s.bg || undefined, ...(String(b.pid || "").startsWith("cap__") ? { width: "fit-content", maxWidth: "100%", marginLeft: "auto", marginRight: "auto" } : {}) }}>
        {b.pid && !/^cap__/.test(b.pid) && ctx?.editable && <button type="button" data-tool-overlay className="rg-para-del rg-text-del" title="Delete this text" aria-label="Delete this text"
          onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); if (b.pid.includes("__blank_") && ctx.deleteBlankPage) ctx.deleteBlankPage(b.pid); else ctx.commit(`${b.pid.includes("__blank_") ? "para__" : "para_hidden__"}${b.pid}`, b.pid.includes("__blank_") ? "" : "1"); }}>
          <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg>
        </button>}
        <div dangerouslySetInnerHTML={html} />
      </div>
    </div>
  );
}

function TextOverlay({ id, value, editable, autoFocus, selected, editing, onSelect, onAutoFocus, onMoveStart, onResizeStart, onDelete, renderHtml }) {
  const ref = useRef(null);
  const empty = !String(value.text || "").trim();
  const runsKey = JSON.stringify(value.runs || []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || document.activeElement === el) return;
    el.innerHTML = renderHtml(String(value.text || ""), value.runs || []);
  }, [value.text, runsKey]);
  useEffect(() => {
    if (!autoFocus || !ref.current) return;
    onAutoFocus?.(ref.current);
  }, [autoFocus]);
  return <div data-tool-overlay="text" data-text-overlay={id} onFocus={onSelect}
    style={{ position: "absolute", left: pt(value.x ?? FX), top: pt(value.top ?? 160), width: pt(value.w ?? FW), height: value.h ? pt(value.h) : undefined, minHeight: pt(18), zIndex: selected ? 8 : 5, pointerEvents: "auto" }}>

    {editable && (selected || editing) && <button type="button" data-tool-overlay title="Drag to move text area" aria-label="Drag to move text area"
      onPointerDown={(event) => onMoveStart?.(event, value)}
      className="absolute -left-6 top-0 z-30 grid h-5 w-5 cursor-move touch-none place-items-center rounded border border-[#2f80ff] bg-white text-[#2f80ff] shadow">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 1v14M1 8h14M5 4 8 1l3 3M5 12l3 3 3-3M4 5 1 8l3 3m8-6 3 3-3 3" /></svg>
    </button>}

    {editable && (selected || editing) && <button type="button" data-tool-overlay title="Delete text area" aria-label="Delete text area"
      onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
      onClick={(event) => { event.stopPropagation(); onDelete?.(); }}
      className="absolute -right-2 -top-2 z-30 grid h-5 w-5 place-items-center rounded-full border border-[#ff9cab] bg-white text-[#d51e3c] shadow hover:bg-[#fff0f2]">
      <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg>
    </button>}

    <div ref={ref} data-added-text={id} data-pid={`added-${id}`} contentEditable={Boolean(editing)} suppressContentEditableWarning spellCheck={false}
      onFocus={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.currentTarget.innerText.trim()) { e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === "Escape" || ((e.ctrlKey || e.metaKey) && e.key === "Enter")) { e.preventDefault(); e.currentTarget.blur(); }
      }}
      className={editable ? `min-h-[18px] outline-none ${empty ? "border border-dashed border-[#4F81BD] bg-[#fff8c5]" : "focus:outline focus:outline-1 focus:outline-[#4F81BD]"}` : undefined}
      style={{ width: "100%", height: "100%", boxSizing: "border-box", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontFamily: FAMILY[{ he: "h", ti: "t", co: "m" }[value.family] || value.family] || FAMILY.c, fontSize: pt(Number(value.size) || 10), lineHeight: pt(Number(value.lead) || 13), fontWeight: value.bold ? 700 : 400, fontStyle: value.italic ? "italic" : "normal", textDecoration: value.underline ? "underline" : "none", color: value.color || "#000", background: value.bg || undefined, textAlign: value.align || "left" }}>
    
    </div>
    {editable && (selected || editing) && <button type="button" data-tool-overlay title="Resize text area" aria-label="Resize text area"
      onPointerDown={(event) => onResizeStart?.(event, value)}
      className="absolute -bottom-1 -right-1 z-30 h-3 w-3 cursor-nwse-resize touch-none border border-white bg-[#2f80ff] shadow" />}
  </div>;
}

function Tbl({ b }) {
  const ctx = useContext(ImgCtx); // present only on the visible, editable pages
  const live = Boolean(ctx?.editable && b.kind);
  const noun = b.kind === "materials" ? "material" : "standard";
  const fillAt = (c, r) => {
    let color;
    const globalRow = (b.rowOffset || 0) + r;
    for (const [sc, sr, ec, er, fill] of (b.fills || [])) if (c >= sc && c <= ec && globalRow >= sr && globalRow <= er) color = fill;
    return color;
  };
  return (
    <div className={live ? `rg-tbl${b.kind === "compliance" ? " rg-tbl-compliance" : ""}` : undefined} style={{ position: "relative" }}>
    {/* Collapsed borders paint half outside the table; inset by the border so the frame's clip doesn't cut the outer line. */}
    <table style={{ borderCollapse: "collapse", tableLayout: "fixed", width: `calc(${pt(b.widths.reduce((a, w) => a + w, 0))} - 0.6pt)`, marginLeft: "0.3pt" }}>
      <colgroup>{b.widths.map((w, i) => <col key={i} style={{ width: `${(100 * w) / b.widths.reduce((a, x) => a + x, 0)}%` }} />)}</colgroup>
      <tbody>
        {b.rows.map((row, r) => (
          <tr key={r} className={live && b.removable && (b.flowRow || r > 0) ? "rg-row" : undefined}
            style={b.rowHeights?.[r] ? { height: pt(b.rowHeights[r]) } : undefined}>
            {row.map((cell, c) => {
              const last = c === row.length - 1;
              const horizontalPadding = c === 1 && b.sectionCellPadding != null ? b.sectionCellPadding : 6;
              const requirementIndex = b.kind === "compliance" ? (b.flowRow ? b.rowOffset - 1 : r - 1) : -1;
              const editableRequirement = live && c === 2 && requirementIndex >= 0 && Boolean(ctx?.editComplianceRequirement);
              const requirementDraft = editableRequirement ? ctx.complianceRequirementDraft(requirementIndex) : undefined;
              return (
                <td key={c} data-compl-row={live && b.kind === "compliance" && last && (b.flowRow || r > 0) ? (b.rowOffset || r) - 1 : undefined}
                  data-compliance-requirement={editableRequirement ? requirementIndex : undefined}
                  contentEditable={editableRequirement} suppressContentEditableWarning={editableRequirement}
                  spellCheck={false}
                  onInput={editableRequirement ? (event) => ctx.queueComplianceRequirementMeasure(b, requirementIndex, event.currentTarget) : undefined}
                  onBlur={editableRequirement ? (event) => {
                    ctx.editComplianceRequirement(requirementIndex, event.currentTarget.innerText.replace(/\u00a0/g, " ").trim());
                    ctx.measureComplianceRow(b, event.currentTarget);
                  } : undefined}
                  title={editableRequirement ? "Click to edit this compliance requirement" : undefined}
                  style={{ border: b.grid ? `${b.kind === "compliance" ? Math.min(b.borderW ?? 0.6, 0.35) : b.borderW ?? 0.6}pt solid ${b.border || NAVY}` : "none", padding: `${pt(b.pad)} ${pt(horizontalPadding)}`, verticalAlign: "middle", background: fillAt(c, r), position: live && last ? "relative" : undefined }}>
                  {requirementDraft !== undefined
                    ? <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", ...(cell.st ? { fontFamily: FAMILY[cell.st.fam], fontSize: pt(cell.st.size), lineHeight: pt(cell.st.lead), fontWeight: cell.st.b ? 700 : 400, fontStyle: cell.st.i ? "italic" : "normal" } : {}) }}>{requirementDraft}</div>
                    : <Para b={cell} />}
                  {live && b.removable && (b.flowRow || r > 0) && last && (
                    <button type="button" className="rg-row-x" title={`Remove this ${noun}`} aria-label={`Remove ${noun} in row ${(b.rowOffset || r)}`}
                      style={b.kind === "compliance" ? { right: "auto", left: "-15pt" } : undefined}
                      onClick={() => ctx.table("remove", b.kind, (b.rowOffset || r) - 1)}><svg viewBox="0 0 24 24" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg></button>
                  )}
                  {live && b.kind === "compliance" && last && (b.flowRow || r > 0) && (
                    <button type="button" title="Change conformity" aria-label={`Change conformity in row ${(b.rowOffset || r)}`} onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => { e.stopPropagation(); ctx.changeCompliance?.((b.rowOffset || r) - 1, e.currentTarget); }}
                      style={{ position: "absolute", right: "2pt", top: "2pt", width: "12pt", height: "12pt", padding: 0, border: 0, borderRadius: "2pt", background: "rgba(255,255,255,.78)", color: "#00205B", cursor: "pointer", display: "grid", placeItems: "center" }}>
                      <svg viewBox="0 0 16 16" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m10.8 2.2 3 3L6 13l-3.5.5L3 10zM9.5 3.5l3 3" /></svg>
                    </button>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
    {live && b.showAdd !== false && (
      <button type="button" className="rg-tbl-add" title={`Add ${noun}`} aria-label={`Add ${noun}`}
        onClick={(e) => {
          const afterIndex = b.kind === "compliance" ? (b.flowRow ? b.rowOffset - 1 : -1) : -1;
          ctx.table("add", b.kind, afterIndex, e.clientX, e.clientY);
        }}>+</button>
    )}
    </div>
  );
}

const MM = 72 / 25.4; // pt per mm (engine image sizes/offsets are stored in mm)
// Interaction state for the visible pages (absent in the hidden measuring copy).
const ImgCtx = createContext(null);
const ParaRevCtx = createContext({}); // pid -> n: a paragraph whose DOM was edited by hand is re-created so later refreshes reach it

/* An image placed exactly like engine.Slot: fitted into (frame width x height), aligned, then shifted by dx. */
function ImgBlock({ b, src, onImg }) {
  const ctx = useContext(ImgCtx);
  const [nat, setNat] = useState(null);
  const live = ctx?.drag?.id === b.id ? ctx.drag : null;
  const H = live?.h ?? b.h, dx = live?.dx ?? b.dx ?? 0;
  const dy = live?.dy ?? 0;
  const factor = { left: 0, right: 1 }[b.align] ?? 0.5;
  const s = nat ? Math.min(FW / nat.w, H / nat.h) : 0;
  const dw = nat ? nat.w * s : FW, dh = nat ? nat.h * s : H;
  const room = Math.max(FW - dw, 0);
  const left = Math.min(Math.max(room * factor + dx, 0), room);
  const interactive = Boolean(ctx?.editable) && b.id !== "fatigue";
  const selected = interactive && ctx.selected === b.id;

  const startDrag = (e, mode) => {
    if (!interactive || e.button !== 0) return;
    document.activeElement?.blur?.(); // release a heading/field still being edited so held reflow is applied
    e.preventDefault(); e.stopPropagation();
    ctx.select(b.id);
    ctx.setGrid?.(true);
    const x0 = e.clientX, y0 = e.clientY, scale = ctx.zoom() * PX;
    const gap0 = ctx.gap(b.id) * MM;
    const rect0 = e.currentTarget.getBoundingClientRect(), imgEl = e.currentTarget;
    let moved = false, last = { id: b.id, dx: left - room * factor, h: H, dy: 0 };
    const move = (ev) => {
      const ddx = (ev.clientX - x0) / scale, ddy = (ev.clientY - y0) / scale;
      if (Math.abs(ddx) + Math.abs(ddy) > 1) moved = true;
      if (mode === "move") {
        const l = Math.min(Math.max(left + ddx, 0), room);
        last = { id: b.id, dx: l - room * factor, h: H, dy: Math.max(ddy, -150 * MM - gap0) };
      } else {
        last = { id: b.id, dx: left - room * factor, h: Math.min(Math.max(H + ddy, 20 * MM), 140 * MM), dy: 0 };
      }
      ctx.setDrag(last);
    };
    const up = (ev) => {
      window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up);
      ctx.setGrid?.(false);
      if (!moved) { ctx.setDrag(null); return; }
      if (mode === "move") {
        ctx.commit(`img_offset_x__${b.id}`, (last.dx / MM).toFixed(1));
        // dropped above / below the page's text: re-anchor the figure so it really sits there
        if (Math.abs(last.dy) > 0.5 && mode === "move" && ctx.reanchor?.(b.id, imgEl, rect0.top + rect0.height / 2 + (ev.clientY - y0))) ctx.commit(`img_gap__${b.id}`, "0");
        else if (Math.abs(last.dy) > 0.5) ctx.commit(`img_gap__${b.id}`, Math.min(200, Math.max(-150, (gap0 + last.dy) / MM)).toFixed(1));
      } else ctx.commit(`img_height__${b.id}`, (last.h / MM).toFixed(0));
    };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  };
  const tool = (label, title, onClick, active) => (
    <button type="button" title={title} aria-label={title} aria-pressed={active}
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      style={{ padding: "1.5pt 5pt", fontSize: "7.5pt", lineHeight: 1.2, color: active ? "#fff" : "#00205B", background: active ? "#4F81BD" : "#fff", border: "0.5pt solid #4F81BD", borderRadius: "2pt", cursor: "pointer" }}>{label}</button>
  );

  if (!src) return <div style={{ width: "100%", height: pt(b.h), border: "0.8pt dashed #9AA5B5" }} />;
  return (
    <div className={interactive ? "rg-imgwrap" : undefined} style={{ position: "relative", top: pt(dy), height: pt(dh), zIndex: selected ? 3 : undefined }}>
      {interactive && (
        <span className="rg-tools" style={{ left: pt(left + dw - 18), top: "-6pt" }} onMouseDown={(e) => e.stopPropagation()}>
          <button type="button" className="rg-ico rg-ico-del" title="Remove image" aria-label="Remove image" onClick={() => ctx.action("remove", b.id)}><svg viewBox="0 0 24 24" width="9" height="9" style={{ display: "block", flex: "none" }} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg></button>
        </span>
      )}
      {interactive && (
        <span className="rg-tools" style={{ left: pt(left - 7), top: pt(dh - 8) }} onMouseDown={(e) => e.stopPropagation()}>
          <button type="button" className="rg-ico rg-ico-add" title="Add another image to this section" aria-label="Add image"
            onClick={(e) => ctx.table("add", "images", -1, e.clientX, e.clientY, ctx.sectionOf(b.id))}>+</button>
        </span>
      )}
      <img data-img={b.id} src={src} alt="" draggable={false}
        onLoad={(e) => { setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight }); onImg(); }}
        onMouseDown={(e) => startDrag(e, "move")}
        style={{ position: "absolute", top: 0, left: pt(left), width: pt(dw), height: pt(dh), cursor: interactive ? (selected ? "move" : "pointer") : "default",
          outline: selected ? "1.5pt solid #4F81BD" : undefined, visibility: nat ? "visible" : "hidden" }} />
      {selected && (
        <>
          <div title="Drag to resize" onMouseDown={(e) => startDrag(e, "resize")}
            style={{ position: "absolute", left: pt(left + dw - 4), top: pt(dh - 4), width: "8pt", height: "8pt", background: "#4F81BD", border: "1pt solid #fff", cursor: "nwse-resize" }} />
          <div style={{ position: "absolute", left: pt(left + 3), top: "3pt", display: "flex", flexWrap: "nowrap", alignItems: "center", gap: "2pt", padding: "2pt", whiteSpace: "nowrap", background: "rgba(255,255,255,.96)", borderRadius: "3pt", boxShadow: "0 1pt 4pt rgba(0,0,0,.25)" }}>
            {tool("Edit", "Edit image (crop, rotate, annotate)", () => ctx.action("edit", b.id))}
            {tool("Left", "Align left", () => ctx.align(b.id, "left"), b.align === "left")}
            {tool("Center", "Align center", () => ctx.align(b.id, "center"), b.align !== "left" && b.align !== "right")}
            {tool("Right", "Align right", () => ctx.align(b.id, "right"), b.align === "right")}
            {tool("Replace", "Replace image", () => ctx.action("replace", b.id))}
            {tool("AI", "AI image suggestions", () => ctx.action("ai", b.id))}
            {tool("Remove", "Remove image", () => ctx.action("remove", b.id))}
          </div>
        </>
      )}
    </div>
  );
}

/* Expand the live compliance table into measured row-sized flow blocks.
 * This lets the browser paginator move individual standards to the next page
 * instead of treating the complete table as one indivisible block.
 */
function expandComplianceFlow(source) {
  if (!Array.isArray(source)) return source;
  const out = [];
  source.forEach((b) => {
    if (b?.t === "table" && b.kind === "materials" && Array.isArray(b.rows) && b.rows.length > 1) {
      const headerIndex = out.length;
      out.push({ ...b, rows: [b.rows[0]], rowHeights: b.rowHeights ? [b.rowHeights[0]] : undefined,
        fills: (b.fills || []).filter((f) => f[1] <= 0 && f[3] >= 0), kind: null, removable: false,
        showAdd: false, flowHeader: true, flowHeaderIndex: headerIndex, flowTableId: "materials" });
      for (let r = 1; r < b.rows.length; r++) {
        out.push({ ...b, rows: [b.rows[r]], rowHeights: b.rowHeights ? [b.rowHeights[r]] : undefined,
          rowOffset: r, flowRow: true, flowHeaderIndex: headerIndex, showAdd: r === b.rows.length - 1 });
      }
      return;
    }
    if (b?.t !== "table" || b.kind !== "compliance" || !Array.isArray(b.rows) || b.rows.length < 2) {
      out.push(b); return;
    }
    const headerIndex = out.length;
    // Keep a one-row header block that can be inserted again at page starts.
    // It is display-only: no add/remove controls and no compliance row mapping.
    out.push({ ...b, rows: [b.rows[0]], rowHeights: b.rowHeights ? [b.rowHeights[0]] : undefined,
      fills: (b.fills || []).filter((f) => f[1] <= 0 && f[3] >= 0), kind: null, removable: false,
      showAdd: false, flowHeader: true, flowHeaderIndex: headerIndex, flowTableId: "compliance" });
    for (let r = 1; r < b.rows.length; r++) {
      // One measured flow block per standard; the paginator can move it intact.
      out.push({ ...b, rows: [b.rows[r]], rowHeights: b.rowHeights ? [b.rowHeights[r]] : undefined,
        rowOffset: r, flowRow: true, flowHeaderIndex: headerIndex, showAdd: true });
    }
  });
  return out;
}

// memo: typing changes `data`, not blocks, so pages skip re-rendering their content.
const Block = memo(function Block({ b, urls, onImg }) {
  if (b.t === "p") return <Para b={b} />;
  if (b.t === "table") return <Tbl b={b} />;
  if (b.t === "sp") return b.h < 0 ? <div style={{ height: 0, marginBottom: pt(b.h) }} /> : <div style={{ height: pt(b.h) }} />;
  if (b.t === "keep") return <div style={{ display: "flow-root" }}>{b.items.map((x, i) => <Block key={x.t === "img" ? `img-${x.id}` : i} b={x} urls={urls} onImg={onImg} />)}</div>;
  if (b.t === "img") return <ImgBlock b={b} src={b.id === "fatigue" ? `${ASSET}fatigue.png` : urls[b.id]} onImg={onImg} />;
  return null;
});

/* Greedy block pagination into the engine's frame height; section markers stick to the content after them. */
export function paginate(blocks, heights, limit) {
  const pages = [[]];
  let used = 0;
  const isMark = (i) => blocks[i].t === "mark";
  blocks.forEach((b, i) => {
    let page = pages[pages.length - 1];
    if (b.t === "br") {
      if (page.some((j) => !isMark(j))) { pages.push([]); used = 0; }
      return;
    }
    const h = heights[i] || 0;
    if (h && used > 0 && used + h > limit + 2) { // 2pt slack: browser table borders/rounding vs ReportLab
      const carried = [];
      while (page.length && isMark(page[page.length - 1])) carried.unshift(page.pop());
      pages.push(carried); used = 0; page = pages[pages.length - 1];
      if (b.flowRow && Number.isInteger(b.flowHeaderIndex)) {
        const headerIdx = b.flowHeaderIndex, headerH = heights[headerIdx] || 0;
        page.push(headerIdx); used += headerH; // repeat the compliance header on continuation pages
      }
    }
    page.push(i);
    used += h;
  });
  return pages.filter((p, k) => k === 0 || p.length);
}

function patch(root, data, toc, editable, only = null) {
  root.querySelectorAll(only ? `[data-f="${CSS.escape(only)}"]` : "[data-f]").forEach((el) => {
    if (editable && el.contentEditable !== "plaintext-only") el.contentEditable = "plaintext-only";
    const key = el.dataset.f;
    if (el === document.activeElement) return; // don't fight the caret
    let v;
    if (!(key in data) && el.dataset.d !== undefined) v = el.dataset.d; // reports saved before the field existed show its default
    else if (!(key in data)) {
      // Blank fields are often omitted from report data. The server already
      // rendered their grey hint; mark it as empty so the first click replaces
      // the hint instead of inserting the value into it. Keep actual schema
      // defaults (which differ from the hint) intact.
      if (!editable || el.textContent.trim() !== `[ ${el.dataset.l} ]`) return;
      v = "";
    } else {
      v = String(data[key] ?? "").trim();
    }
    if (!v && el.dataset.d) v = el.dataset.d; // a cleared title goes back to its default wording
    if ((key === "date" || key === "rev_date") && /^\d{4}-\d{2}-\d{2}$/.test(v)) v = `${v.slice(8)}-${v.slice(5, 7)}-${v.slice(0, 4)}`;
    if (el.dataset.v === v) return; // unchanged: leave the DOM alone
    el.dataset.v = v;
    el.replaceChildren();
    el.dataset.empty = v ? "" : "1";
    if (!v) {
      if (editable) return; // show the hint with ::before, keeping the editable field itself empty
      const s = document.createElement("span"), i = document.createElement("i");
      s.style.color = GREY; s.style.fontWeight = 400; i.textContent = `[ ${el.dataset.l} ]`; s.append(i); el.append(s);
      return;
    }
    v.split("\n").forEach((line, n) => { if (n) el.append(document.createElement("br")); el.append(line); });
  });
  if (!only) root.querySelectorAll("[data-toc]").forEach((el) => {
    const t = String(toc[el.dataset.toc] ?? "");
    if (el.textContent !== t) el.textContent = t;
  });
}

// The cover title always stays on one line: when the text is too long for the space beside the logo,
// both letter sizes shrink together (the first letter stays bigger).
function fitCoverTitle(root) {
  root?.querySelectorAll("[data-fit]").forEach((el) => {
    const room = el.parentElement?.clientWidth || 0;
    if (!room) return;
    el.style.setProperty("--ct", "1");
    const natural = el.scrollWidth;
    el.style.setProperty("--ct", natural > room ? String((room / natural) * 0.995) : "1");
  });
}

// Named hover groups per depth, so hovering an item opens only its own submenu (not every nested one).
const MENU_GROUP = ["group/m0", "group/m1", "group/m2", "group/m3"];
const MENU_SHOW = ["group-hover/m0:block group-focus-within/m0:block", "group-hover/m1:block group-focus-within/m1:block",
  "group-hover/m2:block group-focus-within/m2:block", "group-hover/m3:block group-focus-within/m3:block"];

function MenuList({ items, close, flip, depth = 0 }) {
  const [q, setQ] = useState("");
  const [sub, setSub] = useState(null);   // { key, top, edge } for the open submenu of a long (scrolling) list
  const real = items.filter((it) => !it.divider);
  const long = real.length > 8;           // long lists (materials, standards, clauses) get a search box and scroll
  const needle = q.trim().toLowerCase();
  const shown = long && needle ? real.filter((it) => String(it.label ?? "").toLowerCase().includes(needle)) : items;
  const body = shown.map((it, i) => it.divider ? <div key={i} className="my-1 border-t border-[#2a5068]" /> : (
    <div key={it.key ?? i} className={`${MENU_GROUP[depth]} relative`}
      onMouseEnter={long && it.children ? (e) => { const r = e.currentTarget.getBoundingClientRect(); setSub({ key: it.key ?? i, top: Math.max(8, Math.min(r.top, window.innerHeight - 320)), edge: flip ? window.innerWidth - r.left : r.right }); } : undefined}
      onMouseLeave={long && it.children ? () => setSub((cur) => (cur && cur.key === (it.key ?? i) ? null : cur)) : undefined}>
      <button type="button" role="menuitem" disabled={it.disabled}
        onClick={() => { if (it.children) return; if (!it.keepOpen) close(); it.onClick?.(); }}
        className="flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left hover:bg-[#16415f] focus:bg-[#16415f] focus:outline-none disabled:opacity-40">
        <span>{it.label}</span>
        <span className="flex shrink-0 items-center gap-2" aria-hidden="true">
          {it.selected && <svg viewBox="0 0 16 16" className="h-4 w-4 text-[#8ed0c9]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m3 8 3.2 3.2L13 4.5" /></svg>}
          {it.children && <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m6 3 5 5-5 5" /></svg>}
        </span>
      </button>
      {it.children && (long ? (sub && sub.key === (it.key ?? i) ? (
        <div style={{ position: "fixed", top: sub.top, ...(flip ? { right: sub.edge } : { left: sub.edge }), zIndex: 110 }}>
          <MenuList items={it.children} close={close} flip={flip} depth={depth + 1} />
        </div>
      ) : null) : (
        <div className={`absolute top-0 hidden ${MENU_SHOW[depth]} ${flip ? "right-full" : "left-full"}`}>
          <MenuList items={it.children} close={close} flip={flip} depth={depth + 1} />
        </div>
      ))}
    </div>
  ));
  return (
    <div role="menu" className="min-w-[220px] rounded-lg border border-[#2f5b75] bg-[#0b2b47] py-1 text-sm text-[#d8e8ea] shadow-2xl">
      {long && (
        <div className="px-2 pb-1 pt-1">
          <input autoFocus={depth === 0} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search..." aria-label="Search list"
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") close(); }}
            className="h-8 w-full rounded-md border border-[#2d5871] bg-[#103a55] px-2 text-xs text-white outline-none focus:border-[#f84f63]" />
        </div>
      )}
      {long ? <div className="max-h-[min(320px,60vh)] overflow-y-auto overscroll-contain">{body}{!shown.length && <div className="px-3 py-2 text-xs text-[#8fa9b5]">No matches</div>}</div> : body}
    </div>
  );
}

function Chrome({ n, total, cover, data, qr, defaultQr }) {
  const abs = (style) => ({ position: "absolute", ...style });
  const helv = (size) => ({ fontFamily: FAMILY.h, fontSize: pt(size) });
  const carl = (size, lead) => ({ fontFamily: FAMILY.c, fontSize: pt(size), lineHeight: pt(lead), whiteSpace: "nowrap" });
  return (
    <>
      <div style={abs({ left: 0, top: 0, bottom: 0, width: pt(BAR), background: NAVY })}>
        <div style={abs({ left: pt(BAR / 2 - 4), top: "50%", transform: "translate(-50%,-50%) rotate(-90deg)", whiteSpace: "nowrap", color: "#fff", ...helv(10.4) })}>CSA Engineering</div>
        <div style={abs({ left: pt(6), bottom: pt(120), width: pt(40), height: pt(45), boxSizing: "border-box", border: "2pt solid #fff", borderTop: "none", borderBottom: "none", borderRadius: pt(10), background: "#4F81BD", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", ...helv(11) })}>{n}/{total}</div>
      </div>
      {cover ? (
        <>
          <img src={`${ASSET}watermark.png`} alt="" style={abs({ left: pt(125), top: pt(206), width: pt(414), height: pt(334), objectFit: "contain", opacity: 0.5 })} />
          <img src={`${ASSET}logo.png`} alt="CSA Engineering" style={abs({ left: pt(76), top: pt(42), width: pt(106), height: pt(58), objectFit: "contain", objectPosition: "left center" })} />
          <div style={abs({ left: pt(TITLE_LEFT), right: pt(TITLE_RIGHT), bottom: pt(PAGE_H - 82 - 7.5), textAlign: "center", fontWeight: 700, lineHeight: 1, whiteSpace: "nowrap" })}>
            <div data-f="cert_title" data-fit="1" data-l="Certificate of Conformity" data-d="Certificate of Conformity" />
          </div>
          <div style={abs({ left: pt(90), top: pt(636), ...carl(10.6, 12.75) })}>
            {["Composite Structures Australia Pty Ltd", "www.csaengineering.com.au", "info@csaengineering.com.au", "8/8 Christensen Road, Stapylton Qld 4207.", "P: +61 452 292 355"].map((t) => <div key={t}>{t}</div>)}
          </div>
          <div style={abs({ left: pt(332), top: pt(639), ...carl(11, 15) })}>
            {["Certifier -", "Noel Singh", "Fellow IEAustCPEng RPEQ 23862 NER"].map((t) => <div key={t}>{t}</div>)}
          </div>
          {qr && <img src={qr} alt="Verification QR code" style={abs({ left: pt(506), top: pt(636), width: pt(63), height: pt(63), ...(defaultQr ? { background: "#fff", padding: pt(5), boxSizing: "border-box", objectFit: "contain" } : {}) })} />}
        </>
      ) : (
        <>
          <img src={`${ASSET}logo.png`} alt="CSA Engineering" style={abs({ left: pt(90), top: pt(42), width: pt(141), height: pt(76), objectFit: "contain", objectPosition: "left top" })} />
          <div style={abs({ left: pt(359), top: pt(43), lineHeight: pt(14), ...helv(10) })}>
            {["8/8 Christensen Road, Stapylton Qld 4207.", "E: info@csaengineering.com.au", "P: +61 452 292 355", "www.csaengineering.com.au"].map((t) => <div key={t}>{t}</div>)}
          </div>
        </>
      )}
      <div data-report-footer-fields="1" style={abs({ left: pt(FX), bottom: pt(27), ...carl(10.6, 10.6) })}>
        {FOOTER.filter(([footerKey, sourceKey]) => String(data[footerKey] ?? data[sourceKey] ?? "").trim()).map(([footerKey, sourceKey, label]) => {
          const v = String(data[footerKey] ?? data[sourceKey] ?? "").trim();
          return <span key={footerKey}><span data-f={footerKey} data-l={label} style={{ color: "#000" }}>{v}</span> | </span>;
        })}
        <span data-f="footer_title" data-l="Footer title" data-d="Certification Report">{String(data.footer_title || "Certification Report")}</span>
      </div>
    </>
  );
}

export default function LiveReportPreview({ payload, files, request, actions = null, onFieldChange = null, onTextRemove = null, onOverlayTableRemove = null, focusSection = "", contextMenu = null, onImageAction = null, onTableRemove = null, onComplianceRequirementChange = null, fieldTypes = {}, embedded = false, externalZoom = null, onPageCount = null, onActivePage = null, onActiveSection = null, onRegisterApi = null, onZoomChange = null, onZoomValue = null, toolMode = null, onToolPlace = null, focusTextId = "", onAddSubsection = null }) {
  const editable = Boolean(onFieldChange);
  const dataRef = useRef({});
  const complianceDraftRef = useRef({});
  const complianceMeasureTimerRef = useRef(0);
  const pendingRef = useRef(null), scrolledRef = useRef("");
  const toolbarRef = useRef(null);
  const textSelectionRef = useRef(null);
  const toolbarInteractionRef = useRef(false);
  const [showFormatToolbar, setShowFormatToolbar] = useState(false);
  const editing = () => document.activeElement?.closest?.(".rg-live [data-f], .rg-live [data-pid][contenteditable]")
    || toolbarRef.current?.contains(document.activeElement);
  const [menu, setMenu] = useState(null);
  const [pageDelete, setPageDelete] = useState(null);
  const [paraRev, setParaRev] = useState({}), editedPids = useRef(new Set());
  const [serverBlocks, setBlocks] = useState(null); // blocks as sent by the report engine
  const [error, setError] = useState("");
  const [rawPages, setRawPages] = useState([]);
  const [fontsReady, setFontsReady] = useState(false);
  const [imgTick, setImgTick] = useState(0);
  const [box, setBox] = useState({ w: 800, h: 600 });
  const [measured, setMeasured] = useState(false);
  const [lockedFit, setLockedFit] = useState(null);
  const lastActivePageReported = useRef(null);
  const lastActiveSectionReported = useRef(null);
  const onActivePageRef = useRef(onActivePage); onActivePageRef.current = onActivePage;
  const onActiveSectionRef = useRef(onActiveSection); onActiveSectionRef.current = onActiveSection;
  const [view, setViewState] = useState("page");
  const [custom, setCustom] = useState(() => embedded ? 0.75 : null); // embedded report editor opens at a steady 75%
  useEffect(() => {
    // Start every reload with the whole page visible, independent of an old
    // saved zoom or view preference.
    localStorage.setItem("rg-view", "page");
    localStorage.removeItem("rg-zoom");
  }, []);
  const setView = (v) => { setViewState(v); setLockedFit(null); setCustom(embedded && v === "page" ? 0.75 : null); onZoomChange?.(null); localStorage.setItem("rg-view", v); localStorage.removeItem("rg-zoom"); };
  // The embedded editor can report a tall content box when its parent hasn't
  // constrained height yet. Fit page against the actual viewport as well so
  // the initial page can't accidentally grow to fit width (or beyond).
  const pageFitHeight = typeof window === "undefined"
    ? box.h - 24
    : Math.min(box.h - 24, Math.max(200, window.innerHeight - 180));
  const liveFit = Math.round(VIEWS[view].zoom(box.w - 24, view === "page" ? pageFitHeight : box.h - 24) * 100) / 100;
  useEffect(() => { if (measured && lockedFit == null) setLockedFit(liveFit); }, [measured, lockedFit, liveFit]);
  const fitZoom = lockedFit ?? liveFit;
  const [gestureZoom, setGestureZoom] = useState(null);
  const gestureRef = useRef(null), gestureTimer = useRef(0);
  const onZoomChangeRef = useRef(onZoomChange); onZoomChangeRef.current = onZoomChange;
  useEffect(() => () => clearTimeout(gestureTimer.current), []);
  const zoom = gestureZoom ?? externalZoom ?? custom ?? fitZoom;
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  const displayedZoomRef = useRef(zoom); displayedZoomRef.current = zoom;
  const onZoomValueRef = useRef(onZoomValue); onZoomValueRef.current = onZoomValue;
  const reportedZoomRef = useRef(null);
  useEffect(() => {
    if (!Number.isFinite(zoom) || gestureZoom != null) return;
    if (reportedZoomRef.current != null && Math.abs(reportedZoomRef.current - zoom) < 0.005) return;
    reportedZoomRef.current = zoom;
    const t = setTimeout(() => onZoomValueRef.current?.(zoom), 0);
    return () => clearTimeout(t);
  }, [zoom, gestureZoom]);
  const [selImg, setSelImg] = useState(null);
  const imageClipboardRef = useRef(null);
  const [gridOn, setGridOn] = useState(false); // light alignment grid, shown while an image is moved / resized
  const [drag, setDrag] = useState(null); // live move/resize until the refreshed story arrives
  useEffect(() => setDrag(null), [serverBlocks]);
  const [paraTool, setParaTool] = useState(null); // { pid, top, left, align } while a paragraph is edited
  const [placementDrag, setPlacementDrag] = useState(null);
  const [selectedTextId, setSelectedTextId] = useState("");
  const [textDrag, setTextDrag] = useState(null);
  const textDragRef = useRef(null);
  const [paraOffsets, setParaOffsets] = useState({});
  const [paraMove, setParaMove] = useState(null);
  const paraMoveRef = useRef(null);
  const paraToolRef = useRef(null); paraToolRef.current = paraTool;
  const [selectedTableId, setSelectedTableId] = useState("");
  const [selectedCell, setSelectedCell] = useState(null);
  const [tableDrag, setTableDrag] = useState(null); // { id, value } while dragging
  const [tableClipboard, setTableClipboard] = useState(null);
  const tablePastePointRef = useRef(null);

  /* move / resize table / resize one column border / resize one row border / move the heading */
  const startTableGesture = (e, id, value, mode, idx = 0) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    setSelectedTableId(id);
    const pageEl = e.currentTarget.closest("[data-page]");
    if (!pageEl) return;
    const k = pageEl.getBoundingClientRect().width / PAGE_W;
    const x0 = e.clientX, y0 = e.clientY;
    const s = tblSizes(value);
    const x = Number(value.x ?? FX), top = Number(value.top ?? 160);
    let last = value;
    const move = (ev) => {
      const dx = (ev.clientX - x0) / k, dy = (ev.clientY - y0) / k;
      const next = { ...value, colW: s.colW, rowH: s.rowH, w: s.w, h: s.h };
      if (mode === "move") {
        next.x = clamp(x + dx, 0, Math.max(0, PAGE_W - s.w));
        next.top = clamp(top + dy, 0, Math.max(0, PAGE_H - s.h));
      } else if (mode === "corner") {
        const w = clamp(s.w + dx, 40, Math.max(40, PAGE_W - x));
        const h = clamp(s.h + dy, s.rows * 8, Math.max(s.rows * 8, PAGE_H - top));
        next.w = w; next.h = h;
        next.rowH = s.rowH.map((r) => (r * h) / s.h);
      } else if (mode === "col") {
        const min = 0.04;
        const d = clamp(dx / s.w, min - s.colW[idx], s.colW[idx + 1] - min);
        next.colW = s.colW.map((c, i) => (i === idx ? c + d : i === idx + 1 ? c - d : c));
      } else if (mode === "row") {
        const r = Math.max(8, s.rowH[idx] + dy);
        next.rowH = s.rowH.map((v, i) => (i === idx ? r : v));
        next.h = Math.min(next.rowH.reduce((a, b) => a + b, 0), PAGE_H - top);
      } else if (mode === "title") {
        next.titleDx = (Number(value.titleDx) || 0) + dx;
        next.titleDy = (Number(value.titleDy) || 0) + dy;
      }
      last = next;
      setTableDrag({ id, value: next });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setTableDrag(null);
      if (mode === "move" && last !== value && value.after !== undefined) {
        // Keep dragged tables positioned overlays. Re-anchoring them to story
        // paragraphs makes layout flow pull them back toward the page top.
        const pageIdx = Number(pageEl.dataset.page);
        const firstOfSec = pageSection.indexOf(pageSection[pageIdx]);
        last = { ...last, after: null, flow: false, page: pageIdx + 1, sec: pageSection[pageIdx] || last.sec, rel: firstOfSec < 0 ? last.rel : pageIdx - firstOfSec };
      }
      if (last !== value) onFieldChange?.(`tbl__${id}`, JSON.stringify(last));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const zoomBy = (factor) => {
    const base = gestureRef.current ?? zoomRef.current;
    const z = Math.min(4, Math.max(0.25, Math.round(base * factor * 1000) / 1000));
    if (z === base) return;
    gestureRef.current = z; zoomRef.current = z;
    setGestureZoom(z);
    clearTimeout(gestureTimer.current);
    gestureTimer.current = setTimeout(() => {
      const final = Math.round(z * 100) / 100;
      if (onZoomChangeRef.current) onZoomChangeRef.current(final); else setCustom(final);
      localStorage.setItem("rg-zoom", String(final));
      gestureTimer.current = setTimeout(() => { gestureRef.current = null; setGestureZoom(null); }, 150);
    }, 120);
  };
  const zoomByRef = useRef(zoomBy); zoomByRef.current = zoomBy;
  const wheelZoomDeltaRef = useRef(0);
  const wheelZoomFrameRef = useRef(0);
  // Keep the same spot of the report in view when the zoom changes.
   // Keep the point at the centre of the viewport fixed when the zoom changes, whoever changed it
  // (toolbar buttons via externalZoom, Ctrl+wheel, view menu, fit on resize).
  // The scroll position is recorded on every scroll, so it still holds the pre-zoom values when the
  // layout effect runs (the browser may already have clamped scrollTop after zooming out).
  const viewAnchor = useRef({ top: 0, left: 0, zoom });
  const noteScroll = () => {
    const el = boxRef.current;
    if (el) viewAnchor.current = { top: el.scrollTop, left: el.scrollLeft, zoom: displayedZoomRef.current };
  };
  useLayoutEffect(() => {
    const el = boxRef.current, a = viewAnchor.current;
    if (!el || !a.zoom || Math.abs(a.zoom - zoom) < 0.0001) return;
    const PAD = 12; // the view's padding: 12 / zoom inside the zoomed element = 12 screen px
    const k = zoom / a.zoom;
    const cx = a.left + el.clientWidth / 2 - PAD, cy = a.top + el.clientHeight / 2 - PAD;
    el.scrollLeft = Math.max(0, cx * k + PAD - el.clientWidth / 2);
    el.scrollTop = Math.max(0, cy * k + PAD - el.clientHeight / 2);
    viewAnchor.current = { top: el.scrollTop, left: el.scrollLeft, zoom };
  }, [zoom]);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    // Ctrl/Cmd + wheel (and trackpad pinch) zooms the template instead of the browser.
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      noteScroll();
      wheelZoomDeltaRef.current += e.deltaY;
      if (wheelZoomFrameRef.current) return;
      wheelZoomFrameRef.current = requestAnimationFrame(() => {
        const delta = wheelZoomDeltaRef.current;
        wheelZoomDeltaRef.current = 0;
        wheelZoomFrameRef.current = 0;
        if (delta) zoomByRef.current(Math.exp(-delta / 600));
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (wheelZoomFrameRef.current) cancelAnimationFrame(wheelZoomFrameRef.current);
      wheelZoomFrameRef.current = 0;
      wheelZoomDeltaRef.current = 0;
    };
  }, []);
  const measureRef = useRef(null), viewRef = useRef(null), boxRef = useRef(null), first = useRef(true), thumbnailRenderRef = useRef(null), activePageRef = useRef(1);
  const pageSectionRef = useRef([]);
  const data = payload?.data || {};
  dataRef.current = data;

  // A table added between paragraphs flows with the text: a spacer block as tall as the table is inserted after the
  // anchor block (`after`, e.g. "p:<pid>"), so the paragraphs that follow move down. flowKey keeps the memo stable.
  const flowSpacers = Object.entries(data).flatMap(([key, raw]) => {
    if (!key.startsWith("tbl__")) return [];
    let v;
    try { v = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return []; }
    if (!v || typeof v !== "object" || !v.flow || !v.after) return [];
    return [{ id: key.slice(5), after: String(v.after), h: Math.round((tblSizes(v).h + (v.title ? 16 : 0) + 8) * 10) / 10 }];
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
  const flowKey = JSON.stringify(flowSpacers);
  const blocks = useMemo(() => {
    if (!serverBlocks || !flowSpacers.length) return serverBlocks;
    const out = serverBlocks.slice();
    flowSpacers.forEach((sp) => {
      const at = out.findIndex((b) => blockKey(b) === sp.after);
      if (at >= 0) out.splice(at + 1, 0, { t: "sp", h: sp.h, tbl: sp.id });
    });
    return out;
  }, [serverBlocks, flowKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const layoutBlocks = useMemo(() => expandComplianceFlow(blocks), [blocks]);
  // "Add image" placement: remember which page the add was started from, so the new image can be fitted onto it.
  const addTargetRef = useRef(null), newImageRef = useRef(null), prevImageIdsRef = useRef(null), heightsRef = useRef([]);
  const armAdd = (pageIdx, point = null) => { if (Number.isFinite(pageIdx) && pageIdx >= 0) addTargetRef.current = { page: pageIdx, point, at: Date.now() }; };
  const remeasureComplianceRow = (block, cell) => {
    const index = layoutBlocks.indexOf(block);
    const table = cell.closest?.(".rg-tbl");
    if (index < 0 || !table?.isConnected) return;
    const next = heightsRef.current.slice();
    next[index] = table.getBoundingClientRect().height / Math.max(zoomRef.current, 0.01) / PX;
    heightsRef.current = next;
    const nextPages = paginate(layoutBlocks, next, FRAME_H);
    setRawPages((current) => samePages(current, nextPages) ? current : nextPages);
  };

  // Final pages = raw pagination + user's blank pages âˆ’ deleted pages. The index follows these pages.
  const { pages, pageMeta } = useMemo(() => {
    let cur = "";
    const secOf = rawPages.map((p) => { p.forEach((i) => { const b = layoutBlocks?.[i]; if (b?.t === "mark" && !b.toc) cur = b.key; }); return cur; });
    const firstOf = {};
    secOf.forEach((s, k) => { if (!(s in firstOf)) firstOf[s] = k; });
    const ops = parseOps(data.pgops);
    const out = [], meta = [];
    let carry = [];
    rawPages.forEach((p, k) => {
      const sec = secOf[k], rel = k - firstOf[sec];
      if (k > 0 && ops.del.some((o) => o.sec === sec && o.rel === rel)) {
        carry.push(...p.filter((i) => layoutBlocks?.[i]?.t === "mark")); // keep section markers so the index entry survives
      } else {
        out.push([...carry, ...p]); meta.push({ sec, rel }); carry = [];
      }
      ops.blank.forEach((o, op) => { if (!o.at && o.sec === sec && o.rel === rel) { out.push([]); meta.push({ sec, rel, blank: true, op, id: o.id || `legacy-${op}`, title: o.title || "" }); } });
    });
    if (carry.length) { out.push(carry); meta.push({ sec: "", rel: 0 }); }
    return { pages: out, pageMeta: meta };
  }, [rawPages, layoutBlocks, data.pgops]);

  // A blank page is a real page of the story (report-style heading you can edit and add figures under). It is tied to the
  // content that follows it (or, failing that, the content before it) so page numbers and the index move with it.
  const anchorFor = (k) => {
    const real = (idxs) => (idxs || []).map((i) => layoutBlocks?.[i]).filter((x) => x && x.t !== "mark" && x.t !== "sp" && x.t !== "br");
    const ref = (x) => !x ? null : x.t === "p" ? (x.pid ? { t: "p", v: x.pid } : null)
      : x.t === "img" ? { t: "i", v: x.id }
      : x.t === "keep" ? (() => { const y = (x.items || []).find((z) => z.t === "img"); return y ? { t: "i", v: y.id } : null; })() : null;
    let j = k + 1; while (j < pages.length && !real(pages[j]).length) j++;
    const next = real(pages[j])[0], nref = ref(next);
    if (nref) return { k: "before", ...nref };
    const prev = real(pages[k]).slice(-1)[0], pref = ref(prev);
    return pref ? { k: "after", ...pref } : null;
  };
  const blankIdOf = (k) => { for (const i of pages[k] || []) { const m = /__blank_(.+)$/.exec(layoutBlocks?.[i]?.pid || ""); if (m) return m[1]; } return ""; };
  // Index entry the new page follows: the last index marker on or before page k.
  const tocKeyAt = (k) => { let key = ""; for (let p = 0; p <= k && p < pages.length; p++) for (const i of pages[p] || []) { const b = layoutBlocks?.[i]; if (b?.t === "mark" && b.toc) key = b.key; } return key; };
  const addBlankAfter = (m, k) => {
    const o = parseOps(data.pgops), at = Number.isFinite(k) ? anchorFor(k) : null, after = Number.isFinite(k) ? tocKeyAt(k) : "";
    o.blank.push({ sec: m.sec, rel: m.rel, id: globalThis.crypto?.randomUUID?.() || `page-${Date.now()}-${Math.random().toString(36).slice(2)}`, title: "Add a title here", ...(at ? { at } : {}), ...(after ? { after } : {}) });
    onFieldChange?.("pgops", JSON.stringify(o));
  };
  // Page insertion always creates a blank report page; subsection creation stays on its own heading control.
  const addPageAfter = (m, k) => addBlankAfter(m, k);
  const deletePage = (m, k) => {
    const bid = Number.isFinite(k) ? blankIdOf(k) : "";
    setPageDelete({ meta: m, blankId: bid || (m?.blank ? m.id : ""), pageIndex: k });
  };
  const confirmDeletePage = () => {
    if (!pageDelete) return;
    const { meta: m, blankId: bid, pageIndex } = pageDelete;
    const o = parseOps(data.pgops);
    if (bid) {
      for (const overlay of editorOverlays[pageIndex] || []) {
        if (overlay.kind === "text") onTextRemove?.(overlay.id);
        else onOverlayTableRemove?.(overlay.id);
      }
      const suffix = `__blank_${bid}`;
      for (const [key, value] of Object.entries(data)) {
        if (key.startsWith("img_after__") && String(value).endsWith(suffix)) {
          const id = key.slice("img_after__".length);
          onImageAction?.("remove", id, pageSection[pageIndex] || m.sec);
        }
        if (key.endsWith(suffix) && /^(para__|para_hidden__|para_align__|pstyle__|pinline__)/.test(key)) onFieldChange?.(key, undefined);
      }
      // pages added next to this one were anchored to its heading: hand them this page's own anchor so they don't vanish
      const gone = o.blank.find((x) => x.id === bid), headPid = `${gone?.sec ?? m?.sec}__blank_${bid}`;
      o.blank = o.blank.filter((x) => x.id !== bid).map((x) => (x.at?.t === "p" && String(x.at.v).endsWith(suffix) ? (() => { const { at: _a, ...rest } = x; return gone?.at ? { ...rest, at: gone.at } : rest; })() : x));
      void headPid;
    }
    else if (m.blank) o.blank.splice(m.op, 1);
    else {
      // a page added with "+" in an analysis is a subsection: remove it, not just hide the page
      let subIdx = -1;
      for (const i of pages[pageIndex] || []) { const b = layoutBlocks?.[i]; const mm = b?.t === "mark" && b.toc ? /^sub\d+\.(\d+)$/.exec(b.key) : null; if (mm) { subIdx = Number(mm[1]) - 1; break; } }
      const sid = pageSection[pageIndex] || m?.sec;
      let arr = null;
      try { arr = JSON.parse(data[`subsections__${sid}`] || "[]"); } catch { arr = null; }
      if (subIdx >= 0 && Array.isArray(arr) && subIdx < arr.length) onFieldChange?.(`subsections__${sid}`, JSON.stringify(arr.filter((_, q) => q !== subIdx)));
      else o.del.push({ sec: m.sec, rel: m.rel });
    }
    onFieldChange?.("pgops", JSON.stringify(o));
    setPageDelete(null);
  };

  useEffect(() => {
    if (!pageDelete) return;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setPageDelete(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pageDelete]);

  useEffect(() => {
    onPageCount?.(pages.length);
    onRegisterApi?.({
      // true while an "add image" started from a page is pending: the figure belongs on that page, not in a designed slot elsewhere
      hasAddTarget: () => Boolean(addTargetRef.current && Date.now() - addTargetRef.current.at < 300000),
      scrollToPage: (number) => {
        const root = boxRef.current;
        const page = viewRef.current?.querySelector(`[data-page="${Math.max(0, number - 1)}"]`);
        if (root && page) root.scrollTo({ top: root.scrollTop + page.getBoundingClientRect().top - root.getBoundingClientRect().top, behavior: "auto" });
      },
      renderThumbnail: (number) => thumbnailRenderRef.current?.(number),
      fitToWidth: () => setView("width"),
      fitToPage: () => setView("page"),
      deleteBlankPage: (pid) => { const k = pages.findIndex((pg) => pg.some((i) => layoutBlocks?.[i]?.pid === pid)); if (k >= 0) deletePage(pageMeta[k], k); },
      openImagePicker: (x, y, section) => { const page = activePageRef.current - 1; armAdd(page); setMenu({ x, y, ctx: { only: "images", manualPage: Boolean(blankIdOf(page) || pageMeta[page]?.blank), section: section || pageSectionRef.current[page] || "" } }); },
    });
  }, [pages.length, onPageCount, onRegisterApi]);

  // Editing writes straight into a paragraph's DOM. Once the refreshed story arrives, re-create those paragraphs so the
  // new wording / formatting shows at once instead of going to nodes React no longer owns.
  useEffect(() => {
    if (!editedPids.current.size || editing()) return;
    const pids = [...editedPids.current]; editedPids.current.clear();
    setParaRev((r) => { const n = { ...r }; pids.forEach((p) => { n[p] = (n[p] || 0) + 1; }); return n; });
  }, [serverBlocks]);

  const imageIds = useMemo(() => Object.keys(files || {}).filter((k) => files[k]).sort(), [files]);
  const urls = useMemo(() => Object.fromEntries(imageIds.map((id) => [id, URL.createObjectURL(files[id])])), [files, imageIds]);
  useEffect(() => () => Object.values(urls).forEach((u) => URL.revokeObjectURL(u)), [urls]);
  // Positioned text, table and PDF image overlays are rendered locally; they do not affect
  // the engine's HTML story. Avoid rebuilding that story for each overlay edit or drag.
  const storyData = useMemo(() => Object.fromEntries(Object.entries(data).filter(([key]) =>
    !/^(?:txt__|tbl__|img_dx__|img_dy__|img_scale__|para_offset__|footer_)/.test(key) && key !== "footer_title")), [data]);
  const body = useMemo(() => JSON.stringify({ ...payload, data: storyData, images: imageIds }), [payload, storyData, imageIds]);

  useEffect(() => {
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await request("/api/preview/html", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: ctl.signal });
        const next = (await res.json()).blocks;
        // A refresh re-renders paragraphs; hold it while a value is being typed so the caret survives.
        if (editing()) pendingRef.current = next; else setBlocks(next);
        setError("");
      } catch (e) {
        if (e.name !== "AbortError") setError(e.message || "Live preview failed.");
      }
    }, first.current ? 0 : 200);
    first.current = false;
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [body, request]);

  useEffect(() => {
    complianceDraftRef.current = {};
  }, [serverBlocks]);

  useEffect(() => {
    Promise.all(["10pt Carlito", "bold 10pt Carlito", "italic 10pt Carlito", "bold italic 10pt Carlito"].map((f) => document.fonts.load(f)))
      .catch(() => {})
      .then(() => setFontsReady(true));
  }, []);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measureEl = el.parentElement || el;
    let raf = 0;
    const ro = new ResizeObserver(([entry]) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        // Observe the fixed canvas viewport, not this scroll container. Its
        // dimensions stay fixed when zoom makes the pages need a scrollbar.
        const w = Math.round(entry.target.clientWidth / 4) * 4;
        const h = Math.round(entry.target.clientHeight / 4) * 4;
        setBox((current) => Math.abs(current.w - w) < 4 && Math.abs(current.h - h) < 4 ? current : { w, h });
        setMeasured(true);
      });
    });
    ro.observe(measureEl);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  useLayoutEffect(() => {
    if (!layoutBlocks || !fontsReady || !measureRef.current) return;
    const kids = measureRef.current.children;
    const heights = layoutBlocks.map((_, i) => (kids[i]?.getBoundingClientRect().height || 0) / PX);
    heightsRef.current = heights;
    setRawPages(paginate(layoutBlocks, heights, FRAME_H));
  }, [layoutBlocks, fontsReady, imgTick]);

  const toc = useMemo(() => {
    const out = {};
    pages.forEach((page, k) => page.forEach((i) => { const b = layoutBlocks?.[i]; if (b?.t === "mark" && b.toc && !(b.key in out)) out[b.key] = k + 1; }));
    return out;
  }, [pages, layoutBlocks]);

  const pageSection = useMemo(() => {
    let cur = "";
    return pages.map((page) => { page.forEach((i) => { const b = layoutBlocks?.[i]; if (b?.t === "mark" && !b.toc) cur = b.key; }); return cur; });
  }, [pages, layoutBlocks]);
  pageSectionRef.current = pageSection;
  useEffect(() => {
    const root = viewRef.current;
    if (!root || !pages.length) return;
    const areas = new Map();
    let reportTimer = 0;
    const report = () => {
      let best = -1, bestArea = 0;
      areas.forEach((area, el) => {
        if (el.isConnected && area > bestArea) { bestArea = area; best = Number(el.dataset.page); }
      });
      if (best < 0) return;
      const active = best + 1;
      activePageRef.current = active;
      // Report from a timer, never straight from the observer: a parent that re-renders on every report can
      // otherwise bounce between two sections on a page boundary and hit React's update-depth limit.
      window.clearTimeout(reportTimer);
      reportTimer = window.setTimeout(() => {
        if (lastActivePageReported.current !== active) {
          lastActivePageReported.current = active;
          onActivePageRef.current?.(active);
        }
        const section = pageSectionRef.current[active - 1] || "";
        if (lastActiveSectionReported.current !== section) {
          lastActiveSectionReported.current = section;
          onActiveSectionRef.current?.(section);
        }
      }, 80);
    };
    // root: null = the real screen, already clipped by every scrolling ancestor, and zoom-aware
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => areas.set(entry.target, entry.isIntersecting ? entry.intersectionRect.width * entry.intersectionRect.height : 0));
      report();
    }, { root: null, threshold: Array.from({ length: 51 }, (_, i) => i / 50) });
    root.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    return () => { io.disconnect(); window.clearTimeout(reportTimer); };
  }, [pages.length, pageSection, zoom, view]);

  const pageIndexOf = (value) => {
    let index = Math.max(0, Math.floor(Number(value.page || 1)) - 1);
    if (value.sec && value.rel != null) {
      const start = pageSection.indexOf(value.sec);
      if (start >= 0) index = start + Math.max(0, Math.floor(Number(value.rel) || 0));
    }
    return index;
  };
  // The block a table dropped at `top` (page points) sits right after: the last block whose middle is above it.
  const anchorKeyFor = (pageIdx, top, selfId) => {
    const list = pages[pageIdx];
    if (!list || !layoutBlocks || heightsRef.current.length !== layoutBlocks.length) return "";
    const rel = top - FRAME_TOP;
    let off = 0, best = "";
    for (const i of list) {
      const b = layoutBlocks[i], h = heightsRef.current[i] || 0;
      if (b && !(b.t === "sp" && b.tbl === selfId) && off + h / 2 <= rel) best = blockKey(b) || best;
      off += h;
    }
    return best;
  };
  // A table just added from the toolbar / right-click menu is anchored to the paragraph above where it was dropped.
  useEffect(() => {
    if (!onFieldChange || !layoutBlocks || !pages.length || heightsRef.current.length !== layoutBlocks.length) return;
    Object.entries(data).forEach(([key, raw]) => {
      if (!key.startsWith("tbl__")) return;
      const id = key.slice(5);
      if (!(Date.now() - parseInt(id.slice(3), 36) < 60000)) return; // ids are tbl<timestamp>: only fresh tables
      let v;
      try { v = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return; }
      if (!v || typeof v !== "object" || v.after !== undefined) return;
      const after = anchorKeyFor(pageIndexOf(v), Number(v.top), id);
      onFieldChange(key, JSON.stringify({ ...v, after, flow: Boolean(after) }));
    });
  }, [data, pages, layoutBlocks]); // eslint-disable-line react-hooks/exhaustive-deps

  // A newly added image that does not fit in the space left on the page it was added from is pushed to the next
  // page by the paginator. Detect that and shrink the image (img_height__) so it stays on the page it was added to.
  useEffect(() => {
    const prev = prevImageIdsRef.current;
    prevImageIdsRef.current = new Set(imageIds);
    if (!prev) return;
    const added = imageIds.find((id) => !prev.has(id));
    const target = addTargetRef.current;
    if (added && target && Date.now() - target.at < 300000) {
      newImageRef.current = { id: added, page: target.page, point: target.point, blank: Boolean(blankIdOf(target.page) || pageMeta[target.page]?.blank) };
      addTargetRef.current = null;
      // Anchor the image near the paragraph at the click position so it stays with
      // the part of the report where the user asked to add it.
      const onPage = pages[target.page] || [];
      const paragraphs = onPage.map((i) => layoutBlocks?.[i]).filter((b) => b?.t === "p" && b.pid);
      let anchor = paragraphs[paragraphs.length - 1];
      let mode = "before";
      if (target.point && paragraphs.length) {
        const pageEl = viewRef.current?.querySelector(`[data-page="${target.page}"]`);
        const pageRect = pageEl?.getBoundingClientRect();
        const scale = pageRect ? pageRect.width / PAGE_W : 0;
        if (scale) {
          const pEls = [...pageEl.querySelectorAll("[data-pid]")];
          const positions = paragraphs.map((b) => {
            const el = pEls.find((node) => node.dataset.pid === b.pid);
            return { b, y: el ? (el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 - pageRect.top) / scale : Infinity };
          });
          const before = positions.find((item) => item.y >= target.point.y);
          if (before) { anchor = before.b; mode = "before"; }
          else { anchor = [...positions].reverse().find((item) => Number.isFinite(item.y))?.b || anchor; mode = "after"; }
        }
      }
      if (anchor) {
        onFieldChange?.(`img_${mode}__${added}`, anchor.pid);
        const anchorIndex = onPage.find((i) => layoutBlocks?.[i] === anchor);
        if (mode === "before" && onPage.find((i) => layoutBlocks?.[i]?.t !== "mark") === anchorIndex) onFieldChange?.(`img_pagetop__${added}`, "1");
      }
    }
  }, [imageIds]);
  useEffect(() => {
    const job = newImageRef.current;
    if (!job || !layoutBlocks || !pages.length || !onFieldChange) return;
    if (job.blank) {
      if (!job.point) { newImageRef.current = null; return; }
      const pageEl = viewRef.current?.querySelector(`[data-page="${job.page}"]`);
      const img = pageEl?.querySelector(`[data-img="${CSS.escape(job.id)}"]`);
      if (!img || !img.complete || !img.naturalWidth) return;
      const rect = img.getBoundingClientRect(), pageRect = pageEl.getBoundingClientRect();
      const scale = pageRect.width / PAGE_W;
      const currentX = (rect.left - pageRect.left) / scale, currentY = (rect.top - pageRect.top) / scale;
      const width = rect.width / scale, height = rect.height / scale;
      const x = clamp(job.point.x, FX, Math.max(FX, FX + FW - width));
      const y = clamp(job.point.y, FRAME_TOP, Math.max(FRAME_TOP, FRAME_TOP + FRAME_H - height));
      newImageRef.current = null;
      onFieldChange(`img_offset_x__${job.id}`, ((x - currentX) / MM).toFixed(1));
      onFieldChange(`img_gap__${job.id}`, ((y - currentY) / MM).toFixed(1));
      return;
    }
    const { id, page: target } = job;
    const idx = layoutBlocks.findIndex((b) => (b.t === "img" && b.id === id) || (b.t === "keep" && b.items?.some((x) => x.t === "img" && x.id === id)));
    if (idx < 0) return;
    const img = measureRef.current?.querySelector(`[data-img="${CSS.escape(id)}"]`);
    if (!img || !img.complete || !img.naturalWidth) return; // wait until it is loaded and measured
    const at = pages.findIndex((p) => p.includes(idx));
    if (at < 0) return;
    newImageRef.current = null;
    if (at !== target + 1 || !pages[target]) return; // already on its page, or not simply pushed one page down
    if (pages[at].filter((i) => layoutBlocks[i]?.t !== "mark")[0] !== idx) return;
    const used = pages[target].reduce((sum, i) => sum + (heightsRef.current[i] || 0), 0);
    const overflow = (heightsRef.current[idx] || 0) - (FRAME_H - used);
    const newH = Math.floor(img.getBoundingClientRect().height / PX - overflow - 4);
    if (overflow > 0 && newH >= 28) onFieldChange(`img_height__${id}`, (newH / MM).toFixed(0));
  }, [pages, layoutBlocks, imgTick, onFieldChange]);

  const editorOverlays = useMemo(() => {
    const result = pages.map(() => []);
    Object.entries(data).forEach(([key, raw]) => {
      const kind = key.startsWith("txt__") ? "text" : key.startsWith("tbl__") ? "table" : "";
      if (!kind) return;
      let value;
      try { value = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return; }
      if (!value || typeof value !== "object") return;
      if (kind === "table" && value.flow && value.after && layoutBlocks && heightsRef.current.length === layoutBlocks.length) {
        const bi = layoutBlocks.findIndex((b) => b.t === "sp" && b.tbl === key.slice(5));
        const pi = bi >= 0 ? pages.findIndex((p) => p.includes(bi)) : -1;
        if (pi >= 0 && result[pi]) {
          let off = 0;
          for (const i of pages[pi]) { if (i === bi) break; off += heightsRef.current[i] || 0; }
          result[pi].push({ id: key.slice(5), kind, value: { ...value, top: FRAME_TOP + off } });
          return;
        }
      }
      let index = Math.max(0, Math.floor(Number(value.page || 1)) - 1);
      if (value.sec && value.rel != null) {
        const start = pageSection.indexOf(value.sec);
        if (start >= 0) index = start + Math.max(0, Math.floor(Number(value.rel) || 0));
      }
      if (result[index]) result[index].push({ id: key.slice(5), kind, value });
    });
    return result;
  }, [data, pages, layoutBlocks, pageSection]);

  const placementPoint = (event, pageEl) => {
    const r = pageEl.getBoundingClientRect();
    let x = clamp((event.clientX - r.left) / r.width, 0, 1) * PAGE_W;
    let y = clamp((event.clientY - r.top) / r.height, 0, 1) * PAGE_H;
    if (toolMode === "textbox") {
      x = clamp(x, FX, FX + FW);
      y = clamp(y, FRAME_TOP, FRAME_TOP + FRAME_H);
    }
    return { x, y };
  };
  const beginPlacement = (event) => {
    if (!toolMode || !embedded || event.button !== 0 || event.target.closest?.("[data-tool-overlay]")) return;
    const pageEl = event.target.closest?.("[data-page]");
    if (!pageEl || !viewRef.current?.contains(pageEl)) return;
    event.preventDefault(); event.stopPropagation();
    const index = Number(pageEl.dataset.page), start = placementPoint(event, pageEl), sec = pageSection[index] || "";
    const first = pageSection.indexOf(sec);
    const common = { page: index + 1, sec, rel: first < 0 ? 0 : index - first };
    setPlacementDrag({ pageEl, common, start, end: start, mode: toolMode });
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* capture is optional */ }
  };
  const movePlacement = (event) => {
    if (!placementDrag) return;
    event.preventDefault();
    setPlacementDrag((current) => current ? { ...current, end: placementPoint(event, current.pageEl) } : current);
  };
  const finishPlacement = (event) => {
    if (!placementDrag) return;
    event.preventDefault();
    const { start, common, mode } = placementDrag, end = placementPoint(event, placementDrag.pageEl);
    const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
    const w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
    setPlacementDrag(null);
    if (mode === "textbox") {
      if (w < 36 || h < 14) return;
      onToolPlace?.({ kind: "text", ...common, x, y, w, h });
      return;
    }
    if (w < 40 || h < 32) return;
    onToolPlace?.({ kind: "table", ...common, x, y, w, h });
  };
  const updateOverlayCell = (id, table, row, col, text) => {
    const cellText = (table.cellText || []).map((cells) => [...cells]);
    if (!cellText[row]) cellText[row] = [];
    cellText[row][col] = text;
    if (String(text).trim().startsWith("=")) {
      const firstDataRow = table.headerRow ? 1 : 0;
      for (let r = firstDataRow; r < cellText.length; r++) cellText[r][col] = translateFormula(text, r - row);
    }
    onFieldChange?.(`tbl__${id}`, JSON.stringify(withFormulaValues({ ...table, cellText })));
  };
  const pasteGridIntoCell = (id, table, row, col, text) => {
    const incoming = String(text).replace(/\r/g, "").split("\n");
    if (incoming.at(-1) === "") incoming.pop();
    const matrix = incoming.map((line) => line.split("\t"));
    if (!matrix.length || (matrix.length === 1 && matrix[0].length === 1)) return false;
    const rows = Math.min(50, Math.max(table.rows, row + matrix.length));
    const cols = Math.min(20, Math.max(table.cols, col + Math.max(...matrix.map((line) => line.length))));
    const cellText = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => String(table.cellText?.[r]?.[c] ?? "")));
    matrix.forEach((line, r) => line.forEach((value, c) => {
      if (row + r < rows && col + c < cols) cellText[row + r][col + c] = value;
    }));
    const totalHeight = table.totalRow ? Number(table.totalRowHeight) || 0 : 0;
    const oldRowH = Math.max(8, (Number(table.h) - totalHeight) / Math.max(1, table.rows)), oldColW = Number(table.w) / Math.max(1, table.cols);
    const rowH = Array.from({ length: rows }, (_, r) => table.rowH?.[r] || oldRowH);
    onFieldChange?.(`tbl__${id}`, JSON.stringify(withFormulaValues({
      ...table, rows, cols, cellText,
      rowH, h: Math.min(PAGE_H - Number(table.top || 0), rowH.reduce((sum, height) => sum + height, 0) + totalHeight),
      w: Math.min(PAGE_W - Number(table.x || 0), Math.max(Number(table.w) || cols * 60, cols * oldColW)),
    })));
    return true;
  };
  const copyTable = async (id, table) => {
    const root = [...document.querySelectorAll("[data-table-overlay]")].find((el) => el.dataset.tableId === id);
    const liveCells = root ? [...root.querySelectorAll("[data-table-cell]")] : [];
    const cellText = (table.cellText || []).map((row) => [...row]);
    liveCells.forEach((cell) => {
      const row = Number(cell.dataset.row), col = Number(cell.dataset.col);
      if (cellText[row] && document.activeElement === cell) cellText[row][col] = cell.textContent || "";
    });
    const copy = { ...table, cellText };
    setTableClipboard(copy);
    try { await navigator.clipboard.writeText(copy.cellText.map((row) => row.join("\t")).join("\n")); } catch { /* the in-app paste option remains available */ }
  };
  const pasteTableCopy = (anchor = tablePastePointRef.current) => {
    if (!tableClipboard) return;
    const id = globalThis.crypto?.randomUUID?.() || `table-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const x = Number(tableClipboard.x ?? FX), top = Number(tableClipboard.top ?? 160);
    const name = `${String(tableClipboard.name || "Table").replace(/[^A-Za-z0-9_]/g, "_")}_copy_${id.replace(/[^A-Za-z0-9]/g, "").slice(0, 6)}`;
    const oldName = String(tableClipboard.name || "");
    const escapedName = oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cellText = (tableClipboard.cellText || []).map((row) => row.map((value) => oldName && String(value).startsWith("=")
      ? String(value).replace(new RegExp(`\\b${escapedName}\\[`, "gi"), `${name}[`)
      : value));
    const target = anchor?.pageEl?.isConnected ? anchor : null;
    const page = target ? Number(target.pageEl.dataset.page) : null;
    const copyW = Number(tableClipboard.w || 160), copyH = Number(tableClipboard.h || 80);
    let pasteX = clamp(target ? target.x : x + 18, 0, PAGE_W - copyW);
    let pasteTop = clamp(target ? target.y : top + 18, 0, PAGE_H - copyH);
    if (target) {
      const occupied = Object.entries(data).flatMap(([key, raw]) => {
        if (!key.startsWith("tbl__")) return [];
        try {
          const existing = typeof raw === "string" ? JSON.parse(raw) : raw;
          if (key === `tbl__${selectedTableId}` || (existing.page != null && Number(existing.page) !== page + 1)) return [];
          return [{ x: Number(existing.x ?? FX), top: Number(existing.top ?? 160), w: Number(existing.w || 160), h: Number(existing.h || 80) }];
        } catch { return []; }
      });
      const overlaps = (px, py, item) => px < item.x + item.w && px + copyW > item.x && py < item.top + item.h && py + copyH > item.top;
      if (occupied.some((item) => overlaps(pasteX, pasteTop, item))) {
        pasteTop = Math.min(PAGE_H - copyH, Math.max(pasteTop, ...occupied.filter((item) => overlaps(pasteX, pasteTop, item)).map((item) => item.top + item.h + 8)));
      }
    }
    // Copies are positioned overlays. Clear the source table's flow anchor so
    // the duplicate stays on the page and at the point where it was pasted.
    const common = page == null ? {} : { page: page + 1, sec: "", rel: null };
    const copy = withFormulaValues({ ...tableClipboard, ...common,
      x: pasteX,
      top: pasteTop,
      flow: false, after: null,
      title: tableClipboard.title ? `${tableClipboard.title} copy` : "", name });
    onFieldChange?.(`tbl__${id}`, JSON.stringify(copy));
    setSelectedTableId(id);
    tablePastePointRef.current = null;
  };
  useEffect(() => {
    if (!editable) return undefined;
    const onShortcut = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      // Let native clipboard shortcuts reach table cells and other text editors.
      // The table-level shortcut is only for duplicating the selected table when
      // focus is on the canvas, not while the user is pasting cell values.
      const target = event.target;
      if (target instanceof Element && (target.closest("[contenteditable='true']:not([data-table-cell]), input, textarea, select") || (target.isContentEditable && !target.closest("[data-table-cell]")))) return;
      const key = event.key.toLowerCase();
      if (key === "c" && selImg) {
        imageClipboardRef.current = selImg;
        return;
      }
      if (key === "v" && imageClipboardRef.current) {
        event.preventDefault();
        onImageAction?.("duplicate", imageClipboardRef.current, "");
        return;
      }
      if (key === "c" && selectedTableId) {
        const raw = data[`tbl__${selectedTableId}`];
        if (!raw) return;
        let table;
        try { table = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return; }
        event.preventDefault();
        void copyTable(selectedTableId, withFormulaValues(table));
      } else if (key === "v" && tableClipboard) {
        event.preventDefault();
        pasteTableCopy();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [editable, selectedTableId, data, tableClipboard, pageSection, selImg, onImageAction]);
  const startTextMove = (event, id, value, pageElArg) => {
  if (event.button !== 0) return;
  event.preventDefault(); event.stopPropagation();
  const pageEl = pageElArg || event.currentTarget.closest?.("[data-page]");
  if (!pageEl) return;
  const t = paraToolRef.current;
  const live = t?.kind === "overlay" && t.id === id ? { ...t.value, text: t.el.innerText.replace(/\n$/, "") } : value;
  const scale = pageEl.getBoundingClientRect().width / PAGE_W || zoom * PX;
  const drag = { id, value: live, startX: event.clientX, startY: event.clientY, scale,
    x: Number(live.x ?? FX), top: Number(live.top ?? 160) };
  textDragRef.current = drag;
  setSelectedTextId(id);
  setTextDrag(drag);
};
  const startTextResize = (event, id, value) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const pageEl = event.currentTarget.closest?.("[data-page]");
    const scale = pageEl?.getBoundingClientRect().width / PAGE_W || zoomRef.current * PX;
    const drag = { id, value, mode: "resize", startX: event.clientX, startY: event.clientY, scale,
      startW: Number(value.w ?? FW), startH: Number(value.h ?? 18), w: Number(value.w ?? FW), h: Number(value.h ?? 18), x: Number(value.x ?? FX), top: Number(value.top ?? 160) };
    textDragRef.current = drag;
    setSelectedTextId(id);
    setTextDrag(drag);
  };
  const startParaMove = useCallback((event, pid) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    document.activeElement?.blur?.();
    const pageEl = event.currentTarget.closest?.("[data-page]");
    const element = pageEl?.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
    if (!element || !pageEl) return;
    let saved = paraOffsets[pid];
    if (!saved) {
      try { saved = JSON.parse(dataRef.current[`para_offset__${pid}`] || "{}"); } catch { saved = {}; }
    }
    const base = { x: Number(saved.x) || 0, y: Number(saved.y) || 0 };
    const pageRect = pageEl.getBoundingClientRect(), elRect = element.getBoundingClientRect();
    const scale = pageRect.width / PAGE_W || zoomRef.current * PX;
    const state = { pid, pageIndex: Number(pageEl.dataset.page), base, x: base.x, y: base.y, startX: event.clientX, startY: event.clientY,
      origin: { x: (elRect.left - pageRect.left) / scale, y: (elRect.top - pageRect.top) / scale,
        w: elRect.width / scale, h: elRect.height / scale },
      scale, minX: base.x + (pageRect.left - elRect.left) / scale,
      maxX: base.x + (pageRect.right - elRect.right) / scale,
      minY: base.y + (pageRect.top - elRect.top) / scale,
      maxY: base.y + (pageRect.bottom - elRect.bottom) / scale };
    paraMoveRef.current = state;
    setParaMove(state);
    setGridOn(true);
    const move = (ev) => {
      const current = paraMoveRef.current;
      if (!current || current.pid !== pid) return;
      const next = { ...current,
        x: clamp(base.x + (ev.clientX - state.startX) / scale, state.minX, state.maxX),
        y: clamp(base.y + (ev.clientY - state.startY) / scale, state.minY, state.maxY) };
      paraMoveRef.current = next;
      setParaMove(next);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      const current = paraMoveRef.current;
      if (!current || current.pid !== pid) return;
      paraMoveRef.current = null;
      setParaMove(null);
      setGridOn(false);
      if (current.x !== base.x || current.y !== base.y) {
        const next = { x: Math.round(current.x * 10) / 10, y: Math.round(current.y * 10) / 10 };
        setParaOffsets((offsets) => ({ ...offsets, [pid]: next }));
        onFieldChange?.(`para_offset__${pid}`, JSON.stringify(next));
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }, [paraOffsets, onFieldChange]);
  useEffect(() => {
    const move = (event) => {
      const drag = textDragRef.current;
      if (!drag) return;
      if (drag.mode === "resize") {
        const next = { ...drag, w: clamp(drag.startW + (event.clientX - drag.startX) / drag.scale, 40, PAGE_W - drag.x), h: clamp(drag.startH + (event.clientY - drag.startY) / drag.scale, 18, PAGE_H - drag.top) };
        textDragRef.current = next;
        setTextDrag(next);
        return;
      }
      const width = Number(drag.value.w ?? FW);
      const next = { ...drag,
        x: clamp(Number(drag.value.x ?? FX) + (event.clientX - drag.startX) / drag.scale, FX, FX + FW - width),
        top: clamp(Number(drag.value.top ?? 160) + (event.clientY - drag.startY) / drag.scale, FRAME_TOP, FRAME_TOP + FRAME_H - 18),
      };
      textDragRef.current = next;
      setTextDrag(next);
    };
    const end = () => {
  const drag = textDragRef.current;
  if (!drag) return;
  textDragRef.current = null;
  setTextDrag(null);
  if (drag.mode === "resize") {
    if (drag.w === Number(drag.value.w ?? FW) && drag.h === Number(drag.value.h ?? 18)) return;
    const next = { ...drag.value, w: Math.round(drag.w), h: Math.round(drag.h) };
    onFieldChange?.(`txt__${drag.id}`, JSON.stringify(next));
    return;
  }
  if (drag.x === Number(drag.value.x ?? FX) && drag.top === Number(drag.value.top ?? 160)) return;
  const next = { ...drag.value, x: drag.x, top: drag.top };
  const t = paraToolRef.current;
  if (t?.kind === "overlay" && t.id === drag.id) {
    t.value = next; // a later blur re-saves t.value, so it must hold the new position
    requestAnimationFrame(() => { // move the format toolbar to the new spot
      const cur = paraToolRef.current, box = boxRef.current;
      if (!cur || cur.id !== drag.id || !cur.el?.isConnected || !box) return;
      const er = cur.el.getBoundingClientRect(), br = box.getBoundingClientRect();
      setParaTool((p) => p && p.el === cur.el ? { ...p, top: er.top - br.top + box.scrollTop - 40, left: Math.max(8, Math.min(er.left - br.left, br.width - 600)) } : p);
    });
  }
  onFieldChange?.(`txt__${drag.id}`, JSON.stringify(next));
};
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [onFieldChange]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const box = boxRef.current;
    // Attach after the current event: a menu opened on mousedown would otherwise close on that same mousedown.
    const timer = setTimeout(() => {
      window.addEventListener("mousedown", close); window.addEventListener("keydown", close); window.addEventListener("resize", close);
      box?.addEventListener("scroll", close);
    }, 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("mousedown", close); window.removeEventListener("keydown", close); window.removeEventListener("resize", close);
      box?.removeEventListener("scroll", close);
    };
  }, [menu]);

 const inlineHtml = (text, runs = [], keepNewlines = false) => {
    const source = String(text ?? ""), valid = (Array.isArray(runs) ? runs : []).filter((run) => Number.isInteger(run?.start) && Number.isInteger(run?.end) && run.start >= 0 && run.end > run.start && run.start < source.length && run.style && typeof run.style === "object");
    const points = [...new Set([0, source.length, ...valid.flatMap((run) => [Math.min(source.length, run.start), Math.min(source.length, run.end)])])].sort((a, b) => a - b);
    const escapeHtml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;");
    let html = "";
    for (let i = 0; i < points.length - 1; i++) {
      const start = points[i], end = points[i + 1];
      if (end <= start) continue;
      const st = {};
      valid.forEach((run) => { if (run.start <= start && run.end >= end) Object.assign(st, run.style); });
      const css = [];
      if (st.font) { const code = FONT_CHOICES.find(([key]) => key === st.font)?.[2] || "c"; css.push(`font-family:${FAMILY[code]}`); }
      if (Number(st.size) >= 6 && Number(st.size) <= 36) css.push(`font-size:${pt(Number(st.size))}`);
      if (typeof st.bold === "boolean") css.push(`font-weight:${st.bold ? 700 : 400}`);
      if (typeof st.italic === "boolean") css.push(`font-style:${st.italic ? "italic" : "normal"}`);
      if (typeof st.underline === "boolean") css.push(`text-decoration:${st.underline ? "underline" : "none"}`);
      if (st.strike) css.push(`text-decoration-line:${st.underline ? "underline line-through" : "line-through"}`);
      if (st.script === "super" || st.script === "sub") css.push(`vertical-align:${st.script};font-size:75%`);
      if (/^#[0-9a-f]{6}$/i.test(st.color || "")) css.push(`color:${st.color}`);
      if (/^#[0-9a-f]{6}$/i.test(st.bg || "")) css.push(`background-color:${st.bg}`);
      const raw = escapeHtml(source.slice(start, end));
       const body = keepNewlines ? raw : raw.replace(/\n/g, "<br/>");
      html += css.length ? `<span data-rg-inline="1" data-rg-style="${escapeHtml(JSON.stringify(st))}" style="${css.join(";")}">${body}</span>` : body;
    }
    return html;
  };
  const textOffsets = (el, range) => {
    const prefix = document.createRange();
    prefix.selectNodeContents(el); prefix.setEnd(range.startContainer, range.startOffset);
    const selected = range.cloneRange();
    return { start: prefix.toString().length, end: prefix.toString().length + selected.toString().length };
  };
  const restoreTextSelection = (el, start, end) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node, cursor = 0, a = null, b = null, ao = 0, bo = 0;
    while ((node = walker.nextNode())) {
      const next = cursor + node.nodeValue.length;
      if (!a && start <= next) { a = node; ao = Math.max(0, start - cursor); }
      if (!b && end <= next) { b = node; bo = Math.max(0, end - cursor); break; }
      cursor = next;
    }
    if (a && b) { const range = document.createRange(); range.setStart(a, ao); range.setEnd(b, bo); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); }
  };
  const readInlineRuns = (el, trimStart = 0, textLength = Infinity) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const runs = [];
    let node, cursor = 0;
    while ((node = walker.nextNode())) {
      const next = cursor + node.nodeValue.length;
      const marker = node.parentElement?.closest?.("[data-rg-inline]");
      if (marker && next > trimStart && cursor < trimStart + textLength) {
        let style = {};
        try { style = JSON.parse(marker.dataset.rgStyle || "{}"); } catch { /* ignore invalid inline style metadata */ }
        const start = Math.max(cursor, trimStart) - trimStart, end = Math.min(next, trimStart + textLength) - trimStart;
        if (end > start && Object.keys(style).length) {
          const prev = runs[runs.length - 1];
          if (prev && prev.end === start && JSON.stringify(prev.style) === JSON.stringify(style)) prev.end = end;
          else runs.push({ start, end, style });
        }
      }
      cursor = next;
    }
    return runs;
  };
  const styleOn = (cs, key) =>
  key === "bold" ? Number(cs.fontWeight) >= 600
  : key === "italic" ? cs.fontStyle === "italic"
  : cs.textDecorationLine.includes("underline");

// true only if every selected character already has the style
const selectionHas = (range, el, key) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node, any = false;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !range.intersectsNode(node)) continue;
    const s = node === range.startContainer ? range.startOffset : 0;
    const e = node === range.endContainer ? range.endOffset : node.nodeValue.length;
    if (e <= s) continue;
    any = true;
    if (!styleOn(getComputedStyle(node.parentElement), key)) return false;
  }
  return any;
};

// keep the paragraph's default bold/italic parts when it is flattened to plain text + runs
const captureDefaultRuns = (el) => {
  const base = getComputedStyle(el);
  const baseBold = Number(base.fontWeight) >= 600, baseItalic = base.fontStyle === "italic";
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const runs = [];
  let node, cursor = 0;
  while ((node = walker.nextNode())) {
    const len = node.nodeValue.length, cs = getComputedStyle(node.parentElement), st = {};
    if ((Number(cs.fontWeight) >= 600) !== baseBold) st.bold = !baseBold;
    if ((cs.fontStyle === "italic") !== baseItalic) st.italic = !baseItalic;
    if (len && Object.keys(st).length) runs.push({ start: cursor, end: cursor + len, style: st });
    cursor += len;
  }
  return runs;
};

  // Default wording: edit as plain text; values become {field} tokens so they stay live after the edit.
  const startParaEdit = (el, x, y, offsets = null) => {
    if (!el || el.isContentEditable) return;
    setShowFormatToolbar(false);
    textSelectionRef.current = null;
    el.rgHtml = el.innerHTML; // per paragraph: clicking another one starts its edit before this one's blur ends
    el.querySelectorAll("[data-f]").forEach((f) => f.replaceWith(`{${f.dataset.f}}`));
    el.dataset.orig = el.innerText;
    let inlineRuns = [];
    try { inlineRuns = JSON.parse(data[`pinline__${el.dataset.pid}`] || "[]"); } catch { /* ignore malformed saved inline styles */ }
    if (inlineRuns.length) el.innerHTML = inlineHtml(el.innerText, inlineRuns);
    el.contentEditable = "true";
    el.spellcheck = false; // {field} tokens aren't words
    el.focus({ preventScroll: true });
    const box = boxRef.current, er = el.getBoundingClientRect(), br = box.getBoundingClientRect();
    const cs = getComputedStyle(el), saved = data[`pstyle__${el.dataset.pid}`];
    const fam = FONT_CHOICES.find(([, , code]) => FAMILY[code] === el.style.fontFamily || cs.fontFamily.startsWith(FAMILY[code].split(",")[0]))?.[0] || "carlito";
    setParaTool({
      pid: el.dataset.pid, el, align: cs.textAlign, bullet: el.dataset.bullet === "1",
      st: { font: fam, size: Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2, bold: Number(cs.fontWeight) >= 600, italic: cs.fontStyle === "italic",
        underline: false, color: "#000000", bg: "", ...(saved && typeof saved === "object" ? saved : {}) },
      inlineRuns,
      top: er.top - br.top + box.scrollTop - 40, left: Math.max(8, Math.min(er.left - br.left, br.width - 600)),
    });
    const r = x != null && document.caretRangeFromPoint?.(x, y), sel = window.getSelection();
    if (offsets) restoreTextSelection(el, offsets.start, offsets.end);
    else if (r && el.contains(r.startContainer)) { sel.removeAllRanges(); sel.addRange(r); }
    else { sel.selectAllChildren(el); sel.collapseToEnd(); }
  };
  const startAddedTextEdit = (el, x, y, offsets = null) => {
    if (!el || el.isContentEditable) return;
    setShowFormatToolbar(false);
    textSelectionRef.current = null;
    const id = el.closest("[data-added-text]")?.dataset.addedText;
    let value = {};
    try { value = JSON.parse(data[`txt__${id}`] || "{}"); } catch { /* malformed saved overlay */ }
    el.dataset.orig = el.innerText;
    el.contentEditable = "plaintext-only";
    el.spellcheck = false;
    el.focus({ preventScroll: true });
    const box = boxRef.current, er = el.getBoundingClientRect(), br = box.getBoundingClientRect(), cs = getComputedStyle(el);
    const familyCode = ({ he: "h", ti: "t", co: "m" })[value.family] || value.family || "c";
    const font = FONT_CHOICES.find(([, , code]) => code === familyCode)?.[0] || "carlito";
    setParaTool({ kind: "overlay", id, value, el, align: value.align || cs.textAlign || "left",
      st: { font, size: Number(value.size) || Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2 || 10,
        bold: Boolean(value.bold), italic: Boolean(value.italic), underline: Boolean(value.underline),
        color: value.color || "#000000", bg: value.bg || "" },
      top: er.top - br.top + box.scrollTop - 40, left: Math.max(8, Math.min(er.left - br.left, br.width - 600)) });
    const r = x != null && document.caretRangeFromPoint?.(x, y), sel = window.getSelection();
    if (offsets) restoreTextSelection(el, offsets.start, offsets.end);
    else if (r && el.contains(r.startContainer)) { sel.removeAllRanges(); sel.addRange(r); }
    else { sel.selectAllChildren(el); sel.collapseToEnd(); }
  };
  const saveAddedText = (tool, st = tool.st, align = tool.align, text = tool.el.textContent) => {
  const family = FONT_CHOICES.find(([key]) => key === st.font)?.[2] || "c";
  const runs = tool.el.querySelector("[data-rg-inline]") ? readInlineRuns(tool.el) : [];
  const next = { ...tool.value, text: String(text || "").replace(/\n$/, ""), family: ({ c: "", h: "he", t: "ti", m: "co" })[family], size: Number(st.size) || 10,
    bold: Boolean(st.bold), italic: Boolean(st.italic), underline: Boolean(st.underline),
    color: st.color || "#000000", bg: st.bg || "", align, runs };
  tool.value = next;
  onFieldChange(`txt__${tool.id}`, JSON.stringify(next));
};
  const endParaEdit = (el) => {
    if (!el?.isContentEditable) return;
    setShowFormatToolbar(false);
    textSelectionRef.current = null;
    const currentText = el.innerText;
    const trimmedText = currentText.trim();
    const trimStart = currentText.indexOf(trimmedText);
    const inlineRuns = readInlineRuns(el, Math.max(0, trimStart), trimmedText.length);
    el.removeAttribute("contenteditable");
    if (paraTool?.kind === "overlay" && paraTool.el === el) {
      saveAddedText(paraTool, paraTool.st, paraTool.align, el.innerText);
      delete el.dataset.orig;
      setParaTool(null);
      return;
    }
    const text = el.innerText.trim(); // keep non-breaking spaces: they are part of the default wording (bullets)
    // Character formats are read from the paragraph being edited itself (its own markers), whichever paragraph the
    // toolbar has moved on to by now; an unformatted paragraph keeps whatever was saved.
    const hasInlineFormatting = Boolean(el.rgFormatted || el.querySelector("[data-rg-inline]"));
    if (hasInlineFormatting) onFieldChange(`pinline__${el.dataset.pid}`, JSON.stringify(inlineRuns));
    if (text !== (el.dataset.orig || "").trim()) onFieldChange(/^cap__/.test(el.dataset.pid) ? el.dataset.pid : `para__${el.dataset.pid}`, text); // "" restores the default (a figure title is saved as cap__<id>)
    else if (!hasInlineFormatting) el.innerHTML = el.rgHtml; // unchanged and unformatted: put this paragraph's live value spans back
    delete el.dataset.orig;
    delete el.rgHtml;
    delete el.rgFormatted;
    if (el.dataset.pid) editedPids.current.add(el.dataset.pid);
    setParaTool((tool) => (tool?.el === el ? null : tool)); // keep the toolbar of a paragraph just selected
  };
  // Character formatting is saved against the selected text offsets; alignment remains paragraph-wide.
const stylePara = (patch) => {
  if (!paraTool) return;
  const el = paraTool.el, overlay = paraTool.kind === "overlay";
  const selection = window.getSelection();
  let range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  if ((!range || range.collapsed || !el.contains(range.startContainer) || !el.contains(range.endContainer)) && textSelectionRef.current?.el === el) {
    restoreTextSelection(el, textSelectionRef.current.start, textSelectionRef.current.end);
    range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  }
  const hasSel = range && !range.collapsed && el.contains(range.startContainer) && el.contains(range.endContainer);
  if (!hasSel) return;

  if (hasSel) {
    const key = Object.keys(patch)[0];
    let value = patch[key];
    if (typeof value === "boolean" && key !== "strike") value = !selectionHas(range, el, key);
    const { start, end } = textOffsets(el, range);
    textSelectionRef.current = { el, start, end };
    const text = overlay ? el.textContent : el.innerText;
    const prior = overlay ? readInlineRuns(el)
      : el.querySelector("[data-rg-inline]") ? (paraTool.inlineRuns || []) : [...(paraTool.inlineRuns || []), ...captureDefaultRuns(el)];
    const inlineRuns = [...prior, { start, end, style: { [key]: value } }].slice(-500);
    el.innerHTML = inlineHtml(text, inlineRuns, overlay);
    restoreTextSelection(el, start, end);
    // selection state is kept apart from st, so it never becomes the whole box's style
    setParaTool({ ...paraTool, inlineRuns,
      selSt: typeof value === "boolean" ? { ...(paraTool.selSt || {}), [key]: value } : paraTool.selSt });
    el.rgFormatted = true;
    if (!overlay && el.dataset.pid) {
      onFieldChange(`pinline__${el.dataset.pid}`, JSON.stringify(inlineRuns));
      // BIU on an image caption is a title-level setting, so it remains tied
      // to the image even when the preview rebuilds and character offsets shift.
      if (/^cap__/.test(el.dataset.pid) && ["bold", "italic", "underline"].includes(key)) {
        const current = data[`pstyle__${el.dataset.pid}`];
        const base = current && typeof current === "object" ? current : paraTool.st;
        onFieldChange(`pstyle__${el.dataset.pid}`, { ...base, [key]: Boolean(value) });
      }
    }
    return;
  }

};
  const resetParaStyle = () => {
  if (!paraTool) return;
  const el = paraTool.el, saved = textSelectionRef.current;
  if (!saved || saved.el !== el) return;
  const { start, end } = saved;
  const text = paraTool.kind === "overlay" ? el.textContent : el.innerText;
  const prior = el.querySelector("[data-rg-inline]") ? readInlineRuns(el) : captureDefaultRuns(el);
  const runs = prior.flatMap((run) => {
    if (run.end <= start || run.start >= end) return [run];
    return [run.start < start && { ...run, end: start }, run.end > end && { ...run, start: end }].filter(Boolean);
  });
  el.innerHTML = inlineHtml(text, runs, paraTool.kind === "overlay");
  el.rgFormatted = true;
  if (paraTool.kind !== "overlay" && el.dataset.pid) onFieldChange(`pinline__${el.dataset.pid}`, JSON.stringify(runs));
  restoreTextSelection(el, start, end);
  setParaTool({ ...paraTool, inlineRuns: runs, selSt: undefined });
};
  const leaveToolbar = (e) => {
    if (!paraTool || toolbarRef.current?.contains(e.relatedTarget) || e.relatedTarget === paraTool.el) return;
    endParaEdit(paraTool.el);
    requestAnimationFrame(() => { if (!editing() && pendingRef.current) { setBlocks(pendingRef.current); pendingRef.current = null; } });
  };
  const alignPara = (align) => {
    if (!paraTool) return;
    paraTool.el.style.textAlign = align; // instant; the refreshed story applies it for real
    setParaTool({ ...paraTool, align });
    if (paraTool.kind === "overlay") saveAddedText(paraTool, paraTool.st, align);
    else onFieldChange(`para_align__${paraTool.pid}`, align);
  };
  const toggleParaBullet = () => {
    if (!paraTool || paraTool.kind === "overlay") return;
    const bullet = !paraTool.bullet;
    paraTool.el.dataset.bullet = bullet ? "1" : "";
    setParaTool({ ...paraTool, bullet });
    onFieldChange(`para_bullet__${paraTool.pid}`, bullet ? "1" : "0");
  };
  const menuLabel = (it) => String(it.label || "").trim().toLowerCase();
  const isFigureItem = (it) => !it.divider && /^add (image:|extra figure)/.test(menuLabel(it));

  // One "Add image" entry, no Materials/Compliance, no doubled dividers.
  const tidyMenu = (list) => {
    const figures = list.filter(isFigureItem);
    const rest = list.filter((it) => !isFigureItem(it) && (it.divider || !["materials", "compliance"].includes(menuLabel(it))));
    const single = figures.find((it) => menuLabel(it).startsWith("add extra figure")) || figures[0];
    const merged = single ? [{ ...single, label: "Add image" }, ...rest] : rest;
    return merged.filter((it, i, arr) => !it.divider || (i > 0 && !arr[i - 1].divider && i < arr.length - 1));
  };
  // Items are rebuilt from the click context on every render, so toggles (e.g. materials) show current state.
  const menuItemsFor = (ctx) => {
    if (ctx.compl != null) {
      // status submenus (Full / Partial / Client Scope / Remove) are the items whose children include "Full Compliant"
      const rowsOf = (list) => (list || []).flatMap((it) =>
        it.children?.some((c) => /full compliant/i.test(String(c.label || ""))) ? [it] : (it.children ? rowsOf(it.children) : []));
      let rows = rowsOf(contextMenu?.({ only: "compliance", section: ctx.section }));
      if (!rows.length) rows = rowsOf(contextMenu?.({ section: ctx.section }));
      const opts = rows[ctx.compl]?.children;
      if (opts?.length) return opts;
    }
    if (ctx.options) return ctx.options.map((o) => ({ label: `  ${o}`, selected: String(data[ctx.key] ?? "") === o, onClick: () => onFieldChange(ctx.key, o) }));
    if (ctx.only) {
      const list = tidyMenu(contextMenu?.({ only: ctx.only, section: ctx.section, manualPage: ctx.manualPage, picker: true, insertAfter: ctx.insertAfter }) || []);
      if (!ctx.subSec || !onAddSubsection) return list; // a + icon opens just its picker
      const an = /^(?:a|analysis-)(\d+)$/i.exec(ctx.subSec)?.[1] || "";
      let count = 0;
      try { const arr = JSON.parse(data[`subsections__${ctx.subSec}`] || "[]"); count = Array.isArray(arr) ? arr.length : 0; } catch { /* none */ }
      return [{ label: `Add subsection ${an ? `5.${an}.${count + 1}` : ""} to this analysis`.replace("  ", " "), onClick: () => onAddSubsection(ctx.subSec) }, { divider: true }, ...list];
    }
    const items = [];
    if (editable && ctx.pid) {
      items.push({ label: "Edit text", onClick: () => startParaEdit(ctx.paraEl) });
      { const k = /^cap__/.test(ctx.pid) ? ctx.pid : `para__${ctx.pid}`; if (data[k]) items.push({ label: "Reset text to default", onClick: () => onFieldChange(k, "") }); }
    }
    const tidy = tidyMenu(contextMenu?.({ field: ctx.field, image: ctx.image, section: ctx.section, manualPage: ctx.manualPage }) || []);
    if (editable && ctx.place && onToolPlace) {
      const { x: px, y: py, ...where } = ctx.place;
      const x = clamp(px, FX, FX + FW - 140);
      const addTable = { label: "Add table", onClick: () => onToolPlace({ kind: "table", ...where, x, y: py, w: Math.max(140, FX + FW - x), h: 60 }) };
      const at = tidy.findIndex((it) => it.label === "Add image");
      // Headings use the report's own heading look: bold, the report blue, and the sizes of its 18 / 16 / 12 pt heading styles.
      const heading = (name, size) => ({ label: name, onClick: () => onToolPlace({ kind: "text", ...where, x, y: py, w: Math.max(140, FX + FW - x), h: Math.ceil(size * 1.4), preset: { size, bold: true, color: "#4F81BD", align: "left" } }) });
      const addHeading = { label: "Add heading", children: [heading("Heading 1", 18), heading("Heading 2", 16), heading("Heading 3", 12)] };
      tidy.splice(at + 1, 0, addTable, addHeading); // right after "Add image"
    }
    items.push(...tidy);
    if (items.length) items.push({ divider: true });
    items.push({ label: "View", children: Object.entries(VIEWS).map(([key, v]) => ({ label: v.label, selected: view === key, onClick: () => { noteScroll(); setView(key); } })) });
    return items;
  };
  const onContextMenu = (e) => {
    const paraEl = e.target.closest?.("[data-pid]");
    const pageEl = e.target.closest?.("[data-page]");
    e.preventDefault();
    const pageIdx = pageEl ? Number(pageEl.dataset.page) : -1;
    const comp = e.target.closest?.("[data-compl-row]");
    if (editable && comp) {
      setMenu({ x: e.clientX, y: e.clientY, ctx: { compl: Number(comp.dataset.complRow), section: pageEl ? pageSection[Number(pageEl.dataset.page)] || "" : "" } });
      return;
    }
    // where on the page the click landed, so "Add table" can place the table there
    const pr = pageEl?.getBoundingClientRect();
    const sec = pageIdx >= 0 ? pageSection[pageIdx] || "" : "";
    const firstOfSec = pageSection.indexOf(sec);
    const place = pr ? {
      page: pageIdx + 1, sec, rel: firstOfSec < 0 ? 0 : pageIdx - firstOfSec,
      x: clamp((e.clientX - pr.left) / pr.width, 0, 1) * PAGE_W,
      y: clamp((e.clientY - pr.top) / pr.height, 0, 1) * PAGE_H,
    } : null;
    if (place) armAdd(pageIdx, { x: place.x, y: place.y });
    setMenu({ x: e.clientX, y: e.clientY, ctx: {
      place,
      manualPage: Boolean(blankIdOf(pageIdx) || pageMeta[pageIdx]?.blank),
      paraEl, pid: paraEl?.dataset.pid || "",
      field: e.target.closest?.("[data-f]")?.dataset.f || "",
      image: e.target.closest?.("[data-img]")?.dataset.img || "",
      section: pageEl ? pageSection[Number(pageEl.dataset.page)] || "" : "",
    } });
  };

  useEffect(() => {
    if (!focusSection || scrolledRef.current === focusSection || !layoutBlocks || !pages.length) return;
    const k = pages.findIndex((page) => page.some((i) => layoutBlocks[i]?.t === "mark" && layoutBlocks[i].key === focusSection));
    if (k >= 0) { viewRef.current?.children[k]?.scrollIntoView({ block: "start" }); scrolledRef.current = focusSection; }
  }, [focusSection, pages, layoutBlocks]);
 useEffect(() => {
  if (!paraTool) return;
  const el = paraTool.el;
  const keys = ["bold", "italic", "underline"];
  const sync = () => {
    const sel = window.getSelection();
    const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
    const selected = Boolean(r && !r.collapsed && el.contains(r.startContainer) && el.contains(r.endContainer));
    if (!selected && toolbarInteractionRef.current) return;
    setShowFormatToolbar(selected);
    textSelectionRef.current = selected ? { el, ...textOffsets(el, r) } : null;
    const next = selected ? Object.fromEntries(keys.map((k) => [k, selectionHas(r, el, k)])) : undefined;
    setParaTool((t) => {
      if (!t || t.el !== el) return t;
      const a = t.selSt;
      const same = (!a && !next) || (a && next && keys.every((k) => a[k] === next[k]));
      return same ? t : { ...t, selSt: next };
    });
  };
  document.addEventListener("selectionchange", sync);
  sync();
  return () => document.removeEventListener("selectionchange", sync);
}, [paraTool?.el]);
  useEffect(() => {
    if (!paraTool) return;
    const closeOnOutside = (event) => {
      if (toolbarRef.current?.contains(event.target)) { toolbarInteractionRef.current = true; return; }
      toolbarInteractionRef.current = false;
      if (paraTool.el.contains(event.target)) return;
      textSelectionRef.current = null;
      if (document.activeElement === paraTool.el) paraTool.el.blur();
      else endParaEdit(paraTool.el);
    };
    document.addEventListener("pointerdown", closeOnOutside, true);
    return () => document.removeEventListener("pointerdown", closeOnOutside, true);
  }, [paraTool]);
  // Typing updates the other copies of the field locally and tells the (heavy) app only after a pause,
  // so each keystroke doesn't re-render the whole report app.
  const typedRef = useRef({}), flushTimer = useRef(0), caretRestoreRef = useRef(null);
  const flush = () => {
    clearTimeout(flushTimer.current);
    const typed = typedRef.current;
    typedRef.current = {};
    Object.entries(typed).forEach(([k, v]) => onFieldChange(k, v));
    return typed;
  };
  useEffect(() => () => clearTimeout(flushTimer.current), []);
  useLayoutEffect(() => {
    if (viewRef.current) { patch(viewRef.current, { ...data, ...typedRef.current }, toc, editable); fitCoverTitle(viewRef.current); }
    const pending = caretRestoreRef.current;
    if (!pending) return;
    caretRestoreRef.current = null;
    const el = pending.el;
    if (!el.isConnected || document.activeElement !== el || !el.firstChild) return;
    let remaining = pending.offset, node = null;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while ((node = walker.nextNode())) {
      if (remaining <= node.nodeValue.length) break;
      remaining -= node.nodeValue.length;
    }
    const range = document.createRange();
    if (node) range.setStart(node, Math.min(remaining, node.nodeValue.length));
    else range.setStart(el, el.childNodes.length);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
  });

  // Date fields: the browser's own calendar, anchored on the clicked value (stored as yyyy-mm-dd).
  const pickDate = (el) => {
    const r = el.getBoundingClientRect(), input = document.createElement("input");
    input.type = "date";
    input.value = /^\d{4}-\d{2}-\d{2}$/.test(String(data[el.dataset.f] ?? "")) ? data[el.dataset.f] : "";
    Object.assign(input.style, { position: "fixed", left: `${r.left}px`, top: `${r.bottom}px`, width: `${Math.max(r.width, 1)}px`, height: "1px", opacity: "0", border: "0", padding: "0" });
    let ended = false;
    const done = () => { if (ended) return; ended = true; input.remove(); }; // change and blur (fired by remove) both end it
    input.addEventListener("change", () => { if (input.value) onFieldChange(el.dataset.f, input.value); done(); });
    input.addEventListener("blur", done);
    document.body.appendChild(input);
    input.focus();
    try { input.showPicker(); } catch { /* older browsers: the focused input still accepts typing */ }
  };

  const editHandlers = editable ? {
    onPaste: (e) => {
      const el = e.target.closest?.("[data-added-text], [data-pid]");
      const pageEl = e.target.closest?.("[data-page]");
      const index = Number(pageEl?.dataset.page);
      if (!el?.isContentEditable || !pageEl || !(blankIdOf(index) || pageMeta[index]?.blank)) return;
      const text = e.clipboardData?.getData("text/plain");
      if (text == null || text === "") return;
      e.preventDefault();
      const selection = window.getSelection();
      if (!selection?.rangeCount || !el.contains(selection.anchorNode)) return;
      const range = selection.getRangeAt(0);
      range.deleteContents();
      const html = e.clipboardData?.getData("text/html");
      const fragment = document.createDocumentFragment();
      if (html) {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        const visit = (node, inherited = {}) => {
          if (node.nodeType === Node.TEXT_NODE) {
            if (!node.nodeValue) return;
            const span = document.createElement("span");
            span.dataset.rgInline = "1"; span.dataset.rgStyle = JSON.stringify(inherited);
            span.innerHTML = inlineHtml(node.nodeValue, [{ start: 0, end: node.nodeValue.length, style: inherited }], true);
            fragment.appendChild(span);
            return;
          }
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          const tag = node.tagName.toLowerCase();
          if (["script", "style", "meta", "link"].includes(tag)) return;
          if (tag === "br") { fragment.appendChild(document.createTextNode("\n")); return; }
          const style = { ...inherited }, css = node.style;
          if (tag === "b" || tag === "strong" || css.fontWeight === "bold" || Number(css.fontWeight) >= 600) style.bold = true;
          if (tag === "i" || tag === "em" || css.fontStyle === "italic") style.italic = true;
          if (tag === "u" || css.textDecoration.includes("underline")) style.underline = true;
          if (tag === "sup" || css.verticalAlign === "super") style.script = "super";
          if (tag === "sub" || css.verticalAlign === "sub") style.script = "sub";
          if (css.fontFamily || node.getAttribute("face")) {
            const family = (css.fontFamily || node.getAttribute("face")).toLowerCase();
            if (/carlito|calibri/.test(family)) style.font = "carlito";
            else if (/courier|monospace/.test(family)) style.font = "courier";
            else if (/times|serif/.test(family) && !/sans-serif/.test(family)) style.font = "times";
            else if (/arial|helvetica|sans-serif/.test(family)) style.font = "helvetica";
          }
          const size = parseFloat(css.fontSize);
          if (size && /^(pt|px)$/.test(css.fontSize.slice(String(size).length))) style.size = Math.max(6, Math.min(36, size * (css.fontSize.endsWith("px") ? 0.75 : 1)));
          const colour = (value) => {
            const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value || "");
            if (match && (match[4] === undefined || Number(match[4]) > 0)) return `#${match.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
            return /^#[0-9a-f]{6}$/i.test(value || "") ? value : "";
          };
          const foreground = colour(css.color), background = colour(css.backgroundColor);
          if (foreground) style.color = foreground;
          if (background) style.bg = background;
          const block = ["p", "div", "li", "tr"].includes(tag);
          if (block && fragment.lastChild && !fragment.lastChild.textContent.endsWith("\n")) fragment.appendChild(document.createTextNode("\n"));
          for (const child of node.childNodes) visit(child, style);
        };
        for (const child of parsed.body.childNodes) visit(child);
      }
      if (!fragment.hasChildNodes()) fragment.appendChild(document.createTextNode(text.replace(/\r\n?/g, "\n")));
      const last = fragment.lastChild;
      range.insertNode(fragment);
      range.setStartAfter(last); range.collapse(true);
      selection.removeAllRanges(); selection.addRange(range);
      if (paraTool?.kind === "overlay" && paraTool.el === el) saveAddedText(paraTool, paraTool.st, paraTool.align, el.innerText);
    },
    // A click places the caret and starts editing; selection controls toolbar visibility.
    onMouseDown: (e) => {
      if (!e.target.closest?.("[data-img]")) setSelImg(null);
      if (e.button !== 0) return;
      if (!e.target.closest?.("[data-table-overlay]")) setSelectedTableId("");
      const textOverlay = e.target.closest?.("[data-text-overlay]");
      if (textOverlay) setSelectedTextId(textOverlay.dataset.textOverlay);
      else if (!e.target.closest?.("[data-tool-overlay]")) setSelectedTextId("");
      if (toolMode && e.target.closest?.("[data-page]") && !e.target.closest?.("[data-tool-overlay]")) { e.preventDefault(); return; }
      const el = e.target.closest?.("[data-f]");
      if (!el) {
        const addedText = e.target.closest?.("[data-added-text]");
        if (addedText && !addedText.isContentEditable) { e.preventDefault(); startAddedTextEdit(addedText, e.clientX, e.clientY); return; }
        const p = e.target.closest?.("[data-pid]");
        if (p && !p.isContentEditable) { e.preventDefault(); startParaEdit(p, e.clientX, e.clientY); }
        return;
      }
      const type = fieldTypes[el.dataset.f];
      const isPlaceholder = el.dataset.empty === "1"
        || (el.dataset.l && el.textContent.trim() === `[ ${el.dataset.l} ]`);
      // Use the visible hint as a fallback too: some numeric report blocks may
      // already have received browser focus before their empty state was patched.
      if (isPlaceholder) {
        e.preventDefault();
        // The hint is generated by CSS; keep the actual field empty so typing
        // starts cleanly and an accidental Enter cannot consume the hint.
        el.focus({ preventScroll: true });
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        return;
      }
      if (el === document.activeElement) return;
      if (type?.type === "date") { e.preventDefault(); pickDate(el); return; }
      if (type?.type === "select" && type.opts?.length) { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, ctx: { key: el.dataset.f, options: type.opts } }); return; }
      e.preventDefault();
      const empty = el.dataset.empty === "1";
      el.focus({ preventScroll: true });
      if (empty) return; // onFocus selected the hint so typing replaces it
      const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      const sel = window.getSelection();
      if (range && el.contains(range.startContainer)) { sel.removeAllRanges(); sel.addRange(range); }
      else { sel.selectAllChildren(el); sel.collapseToEnd(); }
    },
    onFocus: (e) => {
      const el = e.target.closest?.("[data-f]");
      if (!el) return;
      delete el.dataset.v; // its text diverges while typing; re-sync after blur
      if (el.dataset.empty === "1") {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    },
    onInput: (e) => {
      const editedParagraph = e.target.closest?.("[data-pid][contenteditable]");
      if (editedParagraph && !editedParagraph.hasAttribute("data-added-text")) {
        toolbarInteractionRef.current = false;
        setShowFormatToolbar(false);
        textSelectionRef.current = null;
      }
      const el = e.target.closest?.("[data-f]");
      if (!el) return;
      const key = el.dataset.f, value = el.innerText.replace(/\u00a0/g, " ").replace(/\n$/, "");
      if (!value.trim()) el.replaceChildren(); // drop the stray <br> so :empty shows the hint again
      el.dataset.empty = value.trim() ? "" : "1";
      typedRef.current[key] = value;
      patch(viewRef.current, { [key]: value }, toc, editable, key);
      if (key === "cert_title") fitCoverTitle(viewRef.current); // keep it on one line while typing
      clearTimeout(flushTimer.current);
      const isFooterField = Boolean(el.closest?.("[data-report-footer-fields]"));
      if (!isFooterField) {
        flushTimer.current = setTimeout(flush, 250);
        return;
      }
      // React owns footer text nodes. Save the caret before autosaving so it can
      // be restored after React updates the contenteditable text.
      flushTimer.current = setTimeout(() => {
        const active = document.activeElement?.closest?.("[data-f]");
        if (active === el) {
          if (!value.trim()) return; // allow clearing a field; blur commits its empty value
          const selection = window.getSelection();
          if (selection?.rangeCount && el.contains(selection.anchorNode)) {
            const before = selection.getRangeAt(0).cloneRange();
            before.selectNodeContents(el); before.setEnd(selection.anchorNode, selection.anchorOffset);
            caretRestoreRef.current = { el, offset: before.toString().length };
          }
        }
        flush();
      }, 250);
    },
    onKeyDown: (e) => {
      if (e.target.closest?.("[data-pid][contenteditable]")) toolbarInteractionRef.current = false;
      if (e.key !== "Enter" || e.shiftKey) return;
      const paragraph = e.target.closest?.("[data-pid][contenteditable]");
      if (paragraph?.rgHtml) {
        const selection = window.getSelection();
        if (selection?.rangeCount && paragraph.contains(selection.anchorNode)) {
          const beforeCaret = selection.getRangeAt(0).cloneRange();
          beforeCaret.selectNodeContents(paragraph);
          beforeCaret.setEnd(selection.anchorNode, selection.anchorOffset);
          const caretOffset = beforeCaret.toString().length;
          const text = paragraph.innerText;
          const token = [...text.matchAll(/\{([A-Za-z0-9_-]+)\}/g)].find((match) => caretOffset >= match.index && caretOffset <= match.index + match[0].length);
          if (token && !String(data[token[1]] ?? "").trim()) {
            e.preventDefault();
            return;
          }
        }
      }
      const field = e.target.closest?.("[data-f]");
      if (field) {
        e.preventDefault();
        // Inline empty values (such as [Mesh nodes]) must remain available
        // after an accidental Enter; do not let Enter split their paragraph.
        if (!field.textContent.trim()) return;
        field.blur();
        return;
      }
      const editableArea = e.target.closest?.("[contenteditable='true'], [contenteditable='plaintext-only']");
      if (editableArea && !editableArea.innerText.trim()) {
        e.preventDefault();
        return;
      }
      if (paragraph) {
        // A paragraph is a bullet list when it carries a bullet flag, or when the line being edited starts with a typed "â€¢".
        const lineAtCaret = () => {
          const sel = window.getSelection();
          if (!sel || !sel.rangeCount || !paragraph.contains(sel.anchorNode)) return "";
          const r = sel.getRangeAt(0).cloneRange();
          r.selectNodeContents(paragraph); r.setEnd(sel.anchorNode, sel.anchorOffset);
          const box = document.createElement("div"); box.appendChild(r.cloneContents());
          box.querySelectorAll("br").forEach((b) => b.replaceWith("\n"));
          return box.textContent.split("\n").pop().replace(/\u00a0/g, " ");
        };
        if (paragraph.dataset.bullet === "1" || /^\s*â€¢/.test(lineAtCaret())) {
            e.preventDefault();
          // Insert the bullet as plain text, never as the fixed-width spacer span: text typed after a span can land
          // inside it and wrap one word per line. The preview adds the spacing itself when it redraws the paragraph.
          document.execCommand("insertLineBreak");
          document.execCommand("insertText", false, "\u2022\u00a0");
        }
        return;
      }
    },
    onBlur: (e) => {
      const p = e.target.closest?.("[data-pid][contenteditable]");
      if (p && toolbarRef.current?.contains(e.relatedTarget)) return; // still formatting this paragraph
      if (p && !e.target.closest("[data-f]")) endParaEdit(p);
      const justTyped = flush();
      requestAnimationFrame(() => {
        if (editing()) return;
        if (pendingRef.current) { setBlocks(pendingRef.current); pendingRef.current = null; }
        else if (viewRef.current) { patch(viewRef.current, { ...data, ...justTyped }, toc, editable); fitCoverTitle(viewRef.current); } // restore placeholder if left empty
      });
    },
  } : {};

  const layoutRef = useRef(null); layoutRef.current = { pages, blocks: layoutBlocks };
  const imgCtx = useMemo(() => editable ? {
    editable: true, selected: selImg, drag, setDrag, setGrid: setGridOn, select: setSelImg, zoom: () => zoomRef.current,
    paraOffset: (pid) => {
      let saved = paraOffsets[pid];
      if (!saved) {
        try { saved = JSON.parse(dataRef.current[`para_offset__${pid}`] || "{}"); } catch { saved = {}; }
      }
      const active = paraMove?.pid === pid ? paraMove : null;
      return { x: active?.x ?? (Number(saved.x) || 0), y: active?.y ?? (Number(saved.y) || 0), active: Boolean(active) };
    },
    startParaMove,
    commit: (k, v) => onFieldChange(k, v),
    gap: (id) => Number(dataRef.current[`img_gap__${id}`]) || 0,
    reanchor: (id, imgEl, y) => {
      const pageEl = imgEl.closest("[data-page]");
      if (!pageEl) return false;
      const paras = [...pageEl.querySelectorAll("[data-pid]")].filter((el) => el.dataset.pid && !/^cap__/.test(el.dataset.pid));
      if (!paras.length) return false;
      const above = paras.filter((el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 < y; });
      const d = dataRef.current, mode = above.length ? "after" : "before";
      const pid = (above.length ? above[above.length - 1] : paras[0]).dataset.pid;
      if (mode === "after" ? (d[`img_after__${id}`] === pid && !d[`img_before__${id}`]) : (d[`img_before__${id}`] === pid)) return false;
      const pageIdx = Number(pageEl.dataset.page), { pages: pg, blocks: bl } = layoutRef.current || {};
      let top = false;
      if (mode === "before") {
        const first = (pg?.[pageIdx] || []).map((i) => bl?.[i]).find((x) => x && x.t !== "mark" && !(x.t === "img" && x.id === id) && !(x.t === "keep" && x.items?.some((y) => y.t === "img" && y.id === id)));
        top = first?.t === "p" && first.pid === pid; // the text starts the page: the figure must start it too
      }
      onFieldChange(`img_before__${id}`, mode === "before" ? pid : "");
      onFieldChange(`img_after__${id}`, mode === "after" ? pid : "");
      onFieldChange(`img_pagetop__${id}`, top ? "1" : "");
      newImageRef.current = { id, page: pageIdx }; // keep it on this page if it would be pushed to the next one
      return true;
    },
    addSub: (sec) => onAddSubsection?.(sec),
    subMenu: (x, y, sec) => setMenu({ x, y, ctx: { only: "compliance", subSec: sec } }),
    changeCompliance: (index, button) => {
      const pageEl = button.closest("[data-page]");
      const section = pageEl ? pageSection[Number(pageEl.dataset.page)] || "" : "";
      const rect = button.getBoundingClientRect();
      setMenu({ x: rect.left, y: rect.bottom, ctx: { compl: index, section } });
    },
    table: (act, kind, index, x, y, section) => {
      if (act === "add") {
        if (kind === "images") {
          const pageEl = document.elementFromPoint(x, y)?.closest?.("[data-page]");
          const pageIdx = Number(pageEl?.dataset.page);
          const rect = pageEl?.getBoundingClientRect();
          armAdd(pageIdx, rect ? { x: ((x - rect.left) / rect.width) * PAGE_W, y: ((y - rect.top) / rect.height) * PAGE_H } : null);
        }
        setMenu({ x, y, ctx: { only: kind, section, insertAfter: kind === "compliance" ? index : null } });
      } else onTableRemove?.(kind, index);
    },
    editComplianceRequirement: (index, value) => {
      clearTimeout(complianceMeasureTimerRef.current);
      onComplianceRequirementChange?.(index, value);
    },
    complianceRequirementDraft: (index) => Object.prototype.hasOwnProperty.call(complianceDraftRef.current, index)
      ? complianceDraftRef.current[index] : undefined,
    queueComplianceRequirementMeasure: (block, index, cell) => {
      complianceDraftRef.current[index] = cell.innerText.replace(/\u00a0/g, " ");
      clearTimeout(complianceMeasureTimerRef.current);
      complianceMeasureTimerRef.current = window.setTimeout(() => remeasureComplianceRow(block, cell), 300);
    },
    measureComplianceRow: remeasureComplianceRow,
    sectionOf: (id) => {
      const el = viewRef.current?.querySelector(`[data-img="${CSS.escape(id)}"]`)?.closest("[data-page]");
      return el ? pageSection[Number(el.dataset.page)] || "" : "";
    },
    align: (id, a) => { onFieldChange(`img_align__${id}`, a); onFieldChange(`img_offset_x__${id}`, "0"); },
    action: (act, id) => {
      const el = viewRef.current?.querySelector(`[data-img="${CSS.escape(id)}"]`)?.closest("[data-page]");
      if (act !== "edit") setSelImg(null);
      onImageAction?.(act, id, el ? pageSection[Number(el.dataset.page)] || "" : "");
    },
  } : null, [editable, selImg, drag, paraOffsets, paraMove, startParaMove, onFieldChange, onImageAction, onTableRemove, onComplianceRequirementChange, onAddSubsection, pageSection, layoutBlocks]);

  const removed = payload?.removed_images || [];
  const qr = removed.includes("qr") ? null : urls.qr || `${ASSET}qr.png?v=2`;
  const onImg = useCallback(() => setImgTick((t) => t + 1), []);
  const cover = Boolean(layoutBlocks && pages[0]?.some((i) => layoutBlocks[i]?.t === "mark" && layoutBlocks[i].key === "cert"));
  thumbnailRenderRef.current = (number) => {
    const page = pages[number - 1];
    if (!layoutBlocks || !page) return null;
    return (
      <div style={{ position: "relative", width: 200, height: 259, overflow: "hidden", background: "#fff" }}>
        <div style={{ position: "absolute", left: 0, top: 0, width: pt(PAGE_W), height: pt(PAGE_H), overflow: "hidden", transform: "scale(.245)", transformOrigin: "top left", background: "#fff", color: "#000" }}>
          <Chrome n={number} total={pages.length} cover={cover && number === 1} data={data} qr={qr} defaultQr={!urls.qr} />
          <div style={{ position: "absolute", left: pt(FX), top: pt(FRAME_TOP), width: pt(FW), height: pt(FRAME_H), overflow: "hidden" }}>
            <ImgCtx.Provider value={null}>{page.map((i) => layoutBlocks[i] ? <div key={i}><Block b={layoutBlocks[i]} urls={urls} onImg={() => {}} /></div> : null)}</ImgCtx.Provider>
          </div>
          <div style={{ pointerEvents: "none" }} aria-hidden="true">
            {(editorOverlays[number - 1] || []).map(({ id, kind, value }) => kind === "text"
              ? <TextOverlay key={`txt-${id}`} id={id} value={value} editable={false} renderHtml={(t, r) => inlineHtml(t, r, true)} />
              : <Fragment key={`tbl-${id}`}>{renderAddedTable(id, value, true)}</Fragment>)}
          </div>
        </div>
      </div>
    );
  };

  /* An added table: selectable, movable, resizable, with draggable column and row borders and an editable heading below. */
  const renderAddedTable = (id, value, thumbnail = false) => {
    const v = withFormulaValues(tableDrag?.id === id ? tableDrag.value : value);
    const s = tblSizes(v);
    const selected = !thumbnail && selectedTableId === id && editable;
    const updateTable = (patch) => onFieldChange?.(`tbl__${id}`, JSON.stringify(withFormulaValues({ ...v, ...patch })));
    const addRow = () => {
      if (s.rows >= 50) return;
      const previous = (v.cellText || []).at(-1) || [];
      const newRow = Array.from({ length: s.cols }, (_, c) => String(previous[c] || "").startsWith("=") ? translateFormula(previous[c], 1) : "");
      const rowHeight = s.rowH.at(-1) || TABLE_ROW_PT, totalHeight = v.totalRow ? Number(v.totalRowHeight) || rowHeight : 0;
      const rowH = [...s.rowH, rowHeight];
      updateTable({ rows: s.rows + 1, cellText: [...(v.cellText || []), newRow], rowH, h: Math.min(PAGE_H - Number(v.top || 0), rowH.reduce((sum, height) => sum + height, 0) + totalHeight) });
    };
    const addColumn = () => {
      if (s.cols >= 20) return;
      updateTable({ cols: s.cols + 1, cellText: Array.from({ length: s.rows }, (_, r) => [...(v.cellText?.[r] || []), ""]), w: Math.min(PAGE_W - Number(v.x || 0), s.w + s.w / s.cols) });
    };
    const sortRows = (direction) => {
      const col = selectedCell?.id === id ? selectedCell.col : 0;
      const head = v.headerRow ? (v.cellText || []).slice(0, 1) : [];
      const body = (v.cellText || []).map((row, sourceRow) => ({ row, sourceRow })).filter(({ sourceRow }) => sourceRow >= (v.headerRow ? 1 : 0))
        .sort((a, b) => String(v.formulaValues?.[a.sourceRow]?.[col] ?? a.row[col] ?? "").localeCompare(String(v.formulaValues?.[b.sourceRow]?.[col] ?? b.row[col] ?? ""), undefined, { numeric: true, sensitivity: "base" }) * direction)
        .map(({ row }) => row);
      updateTable({ cellText: [...head, ...body] });
    };
    const removeDuplicates = () => {
      const header = v.headerRow ? (v.cellText || []).slice(0, 1) : [];
      const seen = new Set();
      const rows = (v.cellText || []).map((row, sourceRow) => ({ row, sourceRow })).filter(({ sourceRow }) => sourceRow >= (v.headerRow ? 1 : 0)).filter(({ row, sourceRow }) => {
        const key = JSON.stringify(v.formulaValues?.[sourceRow] || row);
        if (seen.has(key)) return false;
        seen.add(key); return true;
      }).map(({ row }) => row);
      const uniqueRows = header.length + rows.length ? [...header, ...rows] : [new Array(s.cols).fill("")];
      const totalHeight = v.totalRow ? Number(v.totalRowHeight) || 0 : 0;
      const rowHeight = Math.max(8, (s.h - totalHeight) / s.rows);
      updateTable({ rows: uniqueRows.length, cellText: uniqueRows, rowH: new Array(uniqueRows.length).fill(rowHeight), h: rowHeight * uniqueRows.length + totalHeight });
    };
    const toggleTotalRow = () => {
      const totalHeight = Number(v.totalRowHeight) || s.rowH.at(-1) || TABLE_ROW_PT;
      updateTable(v.totalRow
        ? { totalRow: false, totalRowHeight: null, h: Math.max(20, s.h - totalHeight), rowH: s.rowH }
        : { totalRow: true, totalRowHeight: totalHeight, h: Math.min(PAGE_H - Number(v.top || 0), s.h + totalHeight), rowH: s.rowH });
    };
    const header = v.headerRow ? (v.cellText || []).slice(0, 1) : [];
    const startRow = v.headerRow ? 1 : 0;
    const filterColumn = v.filterColumn == null ? -1 : Number.isInteger(Number(v.filterColumn)) ? Number(v.filterColumn) : -1;
    const filterText = String(v.filterText || "").trim().toLocaleLowerCase();
    const bodyRows = (v.cellText || []).map((row, sourceRow) => ({ row, sourceRow }))
      .filter(({ sourceRow }) => sourceRow >= startRow)
      .filter(({ row, sourceRow }) => {
        if (!filterText) return true;
        const values = v.formulaValues?.[sourceRow] || row;
        return filterColumn < 0
          ? values.some((cell) => String(cell || "").toLocaleLowerCase().includes(filterText))
          : String(values[filterColumn] || "").toLocaleLowerCase().includes(filterText);
      });
    const tableRows = [
      ...header.map((row, sourceRow) => ({ row, sourceRow, header: true })),
      ...bodyRows,
    ];
    const totals = v.totalRow ? Array.from({ length: s.cols }, (_, col) => {
      const totalFunction = String(v.totalFunction || "SUM").toUpperCase();
      if (col === 0) return totalFunction === "SUM" ? "Total" : totalFunction;
      const nums = bodyRows.map(({ row, sourceRow }) => String(v.formulaValues?.[sourceRow]?.[col] ?? row[col] ?? "").trim()).filter(Boolean).map((value) => Number(value.replace(/,/g, ""))).filter(Number.isFinite);
      if (!nums.length) return totalFunction === "COUNT" ? "0" : "";
      if (totalFunction === "COUNT") return String(nums.length);
      if (totalFunction === "AVERAGE") return String(nums.reduce((sum, n) => sum + n, 0) / nums.length);
      if (totalFunction === "MIN") return String(Math.min(...nums));
      if (totalFunction === "MAX") return String(Math.max(...nums));
      return String(nums.reduce((sum, n) => sum + n, 0));
    }) : null;
    let accX = 0, accY = 0;
    return (
      <div key={`tbl-${id}`} data-tool-overlay data-table-overlay data-table-id={id}
        onMouseDown={() => setSelectedTableId(id)}
        style={{ position: "absolute", left: pt(v.x ?? FX), top: pt(v.top ?? 160), width: pt(s.w), zIndex: selected ? 6 : 5, background: v.style?.bodyFill || "#fff", pointerEvents: "auto" }}>
        {editable && !thumbnail && <button type="button" className="rg-para-del" title="Delete this table" aria-label="Delete this table"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onOverlayTableRemove?.(id); setSelectedTableId(""); }}>
          <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg>
        </button>}

        {/* the table itself, with the blue outline and the move / resize handles */}
        <div style={{ position: "relative", outline: selected ? "1.5pt solid #2f80ff" : undefined }}>
          {selected && (
            <div data-tool-overlay className="absolute -top-16 left-0 z-20 flex w-max max-w-[min(96vw,720px)] flex-nowrap items-center gap-1 overflow-x-auto rounded-md border border-[#2f5b75] bg-[#0b2b47] p-1 text-[9px] text-[#d7e9ec] shadow-lg" onMouseDown={(e) => e.stopPropagation()}>
              <span title="Formulas supported: =A2*B2, =SUM(A2:A8), =SUM(tblName[Amount]), and =[@Qty]*[@Price]. Formulas in a column fill the calculated column." className="cursor-help rounded px-1.5 py-1 text-[#8ed0c9]">fx</span>
              <button type="button" title="Add row" disabled={s.rows >= 50} onClick={addRow} className="rounded px-1.5 py-1 hover:bg-[#16415f] disabled:opacity-40">Row +</button>
              <button type="button" title="Add column" disabled={s.cols >= 20} onClick={addColumn} className="rounded px-1.5 py-1 hover:bg-[#16415f] disabled:opacity-40">Col +</button>
              <button type="button" aria-pressed={!!v.headerRow} title="Toggle header row" onClick={() => updateTable({ headerRow: !v.headerRow })} className={`rounded px-1.5 py-1 ${v.headerRow ? "bg-[#245477]" : "hover:bg-[#16415f]"}`}>Header</button>
              <button type="button" aria-pressed={!!v.bandedRows} title="Toggle banded rows" onClick={() => updateTable({ bandedRows: !v.bandedRows })} className={`rounded px-1.5 py-1 ${v.bandedRows ? "bg-[#245477]" : "hover:bg-[#16415f]"}`}>Banded</button>
              <select aria-label="Table style" title="Table style" value={v.style?.preset || "blue"} onChange={(e) => updateTable({ style: { ...(v.style || {}), ...TABLE_PRESETS[e.target.value], preset: e.target.value } })} className="max-w-16 rounded border border-[#2f5b75] bg-[#103a55] px-1 py-1">
                <option value="blue">Blue</option><option value="green">Green</option><option value="slate">Slate</option><option value="plain">Plain</option>
              </select>
              <label className="flex items-center gap-1 rounded px-1.5 py-1" title="Filter rows by text">
                <span>Filter</span>
                <select aria-label="Filter column" value={v.filterColumn == null || Number(v.filterColumn) < 0 ? "all" : Number(v.filterColumn)} onChange={(e) => updateTable({ filterColumn: e.target.value === "all" ? -1 : Number(e.target.value) })} className="max-w-20 rounded border border-[#2f5b75] bg-[#103a55] px-1 py-0.5">
                  <option value="all">All columns</option>
                  {Array.from({ length: s.cols }, (_, c) => <option key={c} value={c}>{v.cellText?.[0]?.[c] || `Column ${c + 1}`}</option>)}
                </select>
                <input aria-label="Filter rows" value={v.filterText || ""} onChange={(e) => updateTable({ filterText: e.target.value })} placeholder="contains" className="w-16 rounded border border-[#2f5b75] bg-[#103a55] px-1 py-0.5 outline-none" />
                {filterText && <button type="button" title="Clear filter" onClick={() => updateTable({ filterText: "" })} className="rounded px-1 hover:bg-[#16415f]">x</button>}
              </label>
              <button type="button" aria-pressed={!!v.totalRow} title="Toggle a total row" onClick={toggleTotalRow} className={`rounded px-1.5 py-1 ${v.totalRow ? "bg-[#245477]" : "hover:bg-[#16415f]"}`}>Total</button>
              {v.totalRow && <select aria-label="Total calculation" title="Total row calculation" value={v.totalFunction || "SUM"} onChange={(e) => updateTable({ totalFunction: e.target.value })} className="rounded border border-[#2f5b75] bg-[#103a55] px-1 py-1"><option>SUM</option><option>AVERAGE</option><option>COUNT</option><option>MIN</option><option>MAX</option></select>}
              <button type="button" title="Sort by the selected cell's column (or first column)" onClick={() => sortRows(1)} className="rounded px-1.5 py-1 hover:bg-[#16415f]">A-Z</button>
              <button type="button" title="Sort descending by the selected cell's column" onClick={() => sortRows(-1)} className="rounded px-1.5 py-1 hover:bg-[#16415f]">Z-A</button>
              <button type="button" title="Remove duplicate rows" onClick={removeDuplicates} className="rounded px-1.5 py-1 hover:bg-[#16415f]">Unique</button>
            </div>
          )}
          <table className="border-collapse text-black" style={{ tableLayout: "fixed", width: "100%", fontSize: pt(Number(v.style?.fontSize) || 10), fontFamily: FAMILY[v.style?.fontFamily] || FAMILY.c }}>
            <colgroup>{s.colW.map((c, i) => <col key={i} style={{ width: `${c * 100}%` }} />)}</colgroup>
            <tbody>{tableRows.map(({ row, sourceRow, header: isHeader }, displayRow) => <tr key={sourceRow} style={{ height: pt(s.rowH[sourceRow] || s.rowH.at(-1) || TABLE_ROW_PT) }}>
              {Array.from({ length: s.cols }, (_, c) => <td key={c} contentEditable={editable} suppressContentEditableWarning
                data-table-cell="1" data-row={sourceRow} data-col={c}
                onClick={() => setSelectedCell({ id, row: sourceRow, col: c })}
                onKeyDown={(e) => {
                  if (e.key !== "Tab") return;
                  const root = e.currentTarget.closest("[data-table-overlay]");
                  const cells = root ? [...root.querySelectorAll("[data-table-cell]")] : [];
                  const index = cells.indexOf(e.currentTarget), next = cells[index + (e.shiftKey ? -1 : 1)];
                  e.preventDefault();
                  if (next) { next.focus(); return; }
                  if (!e.shiftKey && !filterText && s.rows < 50) {
                    const cellText = Array.from({ length: s.rows + 1 }, (_, r) => Array.from({ length: s.cols }, (_, c0) => r === sourceRow && c0 === c ? e.currentTarget.textContent || "" : String(v.cellText?.[r]?.[c0] ?? "")));
                    const previous = cellText[s.rows - 1] || [];
                    cellText[s.rows] = previous.map((value) => String(value).startsWith("=") ? translateFormula(value, 1) : "");
                    const height = s.rowH.at(-1) || TABLE_ROW_PT, totalHeight = v.totalRow ? Number(v.totalRowHeight) || height : 0;
                    const rowH = [...s.rowH, height];
                    onFieldChange?.(`tbl__${id}`, JSON.stringify(withFormulaValues({ ...v, rows: s.rows + 1, cellText, rowH, h: Math.min(PAGE_H - Number(v.top || 0), rowH.reduce((sum, value) => sum + value, 0) + totalHeight) })));
                    requestAnimationFrame(() => requestAnimationFrame(() => {
                      const updatedRoot = [...document.querySelectorAll("[data-table-overlay]")].find((el) => el.dataset.tableId === id);
                      [...(updatedRoot?.querySelectorAll("[data-table-cell]") || [])].find((el) => Number(el.dataset.row) === s.rows && Number(el.dataset.col) === 0)?.focus();
                    }));
                  }
                }}
                onPaste={(e) => {
                  const pasted = e.clipboardData?.getData("text/plain") || "";
                  if (pasted.includes("\t") || pasted.includes("\n")) {
                    e.preventDefault();
                    pasteGridIntoCell(id, v, sourceRow, c, pasted);
                  }
                }}
                onBlur={(e) => updateOverlayCell(id, v, sourceRow, c, e.currentTarget.textContent || "")}
                onFocus={(e) => {
                  const raw = v.cellText?.[sourceRow]?.[c];
                  if (typeof raw === "string" && raw.startsWith("=") && e.currentTarget.textContent !== raw) {
                    e.currentTarget.textContent = raw;
                    const range = document.createRange();
                    range.selectNodeContents(e.currentTarget); range.collapse(false);
                    const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
                  }
                }}
                style={{ border: `${Number(v.style?.borderW) || 0.5}pt solid ${v.style?.border || "#000"}`, background: isHeader ? v.style?.headerFill || "#dceaf7" : v.bandedRows && displayRow % 2 === (v.headerRow ? 0 : 1) ? v.style?.bandFill || "#f1f6fb" : v.style?.bodyFill || "#fff", fontWeight: isHeader ? 700 : 400, padding: pt(3), textAlign: "center", verticalAlign: "middle", outline: "none", overflow: "hidden" }}>{v.formulaValues?.[sourceRow]?.[c] ?? row?.[c] ?? ""}</td>)}
            </tr>)}
            {totals ? <tr key="total-row" style={{ height: pt(Number(v.totalRowHeight) || s.rowH.at(-1) || TABLE_ROW_PT), fontWeight: 700, background: v.style?.headerFill || "#dceaf7" }}>{totals.map((cell, c) => <td key={c} style={{ border: `${Number(v.style?.borderW) || 0.5}pt solid ${v.style?.border || "#000"}`, padding: pt(3), textAlign: "center" }}>{cell}</td>)}</tr> : null}
            </tbody>
          </table>

          {selected ? (
            <>
              {/* move */}
              <span title="Drag to move table" onPointerDown={(e) => startTableGesture(e, id, v, "move")}
                className="absolute grid h-5 w-5 cursor-move touch-none place-items-center rounded-[3px] border border-[#2f80ff] bg-white text-[#2f80ff] shadow"
                style={Number(v.x ?? FX) >= 30 ? { left: -26, top: 0 } : { left: 0, top: -24 }}>
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" /></svg>
              </span>
              {/* column borders */}
              {s.colW.slice(0, -1).map((c, i) => {
                accX += c;
                return <span key={`c${i}`} title="Drag to resize column" onPointerDown={(e) => startTableGesture(e, id, v, "col", i)}
                  className="absolute top-0 z-10 h-full w-2 -translate-x-1/2 cursor-col-resize touch-none hover:bg-[#2f80ff]/40"
                  style={{ left: `${accX * 100}%` }} />;
              })}
              {/* row borders */}
              {s.rowH.map((r, i) => {
                accY += r;
                return <span key={`r${i}`} title="Drag to resize row" onPointerDown={(e) => startTableGesture(e, id, v, "row", i)}
                  className="absolute left-0 z-10 h-2 w-full -translate-y-1/2 cursor-row-resize touch-none hover:bg-[#2f80ff]/40"
                  style={{ top: pt(accY) }} />;
              })}
              {/* whole-table resize */}
              <span title="Drag to resize table" onPointerDown={(e) => startTableGesture(e, id, v, "corner")}
                className="absolute z-10 h-2.5 w-2.5 cursor-nwse-resize touch-none rounded-[2px] border-2 border-[#2f80ff] bg-white" style={{ right: -5, bottom: -5 }} />
            </>
          ) : null}
        </div>

        {/* heading below the table: click to edit, drag the square to move */}
        {v.title || (editable && !thumbnail) ? (
          <div className="relative mt-1 flex items-center justify-center gap-1"
            style={{ transform: `translate(${pt(Number(v.titleDx) || 0)}, ${pt(Number(v.titleDy) || 0)})` }}>
            <div contentEditable={editable} suppressContentEditableWarning spellCheck={false} title="Click to edit the heading"
              onFocus={() => setSelectedTableId(id)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
              onBlur={(e) => {
                const t = (e.currentTarget.textContent || "").trim();
                if (t !== (v.title || "")) onFieldChange?.(`tbl__${id}`, JSON.stringify({ ...value, title: t }));
              }}
              className="min-w-[60px] px-1 py-0.5 text-center text-xs font-semibold text-black outline-none focus:bg-[#fffbe0] empty:before:text-gray-400 empty:before:content-['Add_heading']">{v.title || ""}</div>
            {selected && editable ? (
              <>
              {!!v.title && <button type="button" title="Delete table heading" aria-label="Delete table heading"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); onFieldChange?.(`tbl__${id}`, JSON.stringify({ ...value, title: "" })); }}
                className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-[#ff9cab] bg-white text-[#d51e3c] shadow hover:bg-[#fff0f2]">
                <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg>
              </button>}
              <span title="Drag to move the heading" onPointerDown={(e) => startTableGesture(e, id, v, "title")}
                className="grid h-4 w-4 shrink-0 cursor-move touch-none place-items-center rounded-[3px] border border-[#2f80ff] bg-white text-[#2f80ff]">
                <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" /></svg>
              </span>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div ref={boxRef} style={{ scrollbarGutter: "stable", overflowAnchor: "none" }} onScroll={noteScroll}
      onPointerDownCapture={(event) => {
        if (!editable || event.target.closest?.("[data-tool-overlay],.rg-pgtools,.rg-page-insert")) return;
        const pageEl = event.target.closest?.("[data-page]");
        if (!pageEl || !viewRef.current?.contains(pageEl)) return;
        const rect = pageEl.getBoundingClientRect();
        tablePastePointRef.current = {
          pageEl,
          x: clamp((event.clientX - rect.left) / rect.width, 0, 1) * PAGE_W,
          y: clamp((event.clientY - rect.top) / rect.height, 0, 1) * PAGE_H,
        };
      }}
      className={`rg-live relative h-full ${embedded ? "overflow-auto" : "overflow-y-auto overflow-x-hidden rounded-xl border border-[#2a5068]"} bg-[#061d31]`}>
      <style>{FONT_CSS}</style>
      {!embedded ? <div className="sticky top-0 z-10 flex h-0 justify-end gap-2 overflow-visible px-3">
        <div className="mt-3 flex items-center gap-2">
          {error && <span className="rounded-md bg-[#0b2b47] px-2 py-1 text-[11px] text-[#ff8e9c]" role="alert">{error}</span>}
          <div className="flex items-center overflow-hidden rounded-md border border-[#2f5b75] bg-[#0b2b47]/95 text-xs font-semibold text-[#c8dfe1] shadow-lg" role="group" aria-label="Zoom">
            <button type="button" onClick={() => { noteScroll(); zoomBy(1 / 1.1); }} className="px-2.5 py-1 hover:bg-[#16415f]" aria-label="Zoom out" title="Zoom out (Ctrl/âŒ˜ + scroll)">âˆ’</button>
            <button type="button" onClick={() => { noteScroll(); setView("width"); }} className="min-w-[52px] border-x border-[#2f5b75] px-2 py-1 tabular-nums hover:bg-[#16415f]" title="Reset to fit width" aria-label={`Zoom ${Math.round(zoom * 100)}%, reset to fit width`}>{Math.round(zoom * 100)}%</button>
            <button type="button" onClick={() => { noteScroll(); zoomBy(1.1); }} className="px-2.5 py-1 hover:bg-[#16415f]" aria-label="Zoom in" title="Zoom in (Ctrl/âŒ˜ + scroll)">+</button>
          </div>
          {actions}
        </div>
      </div> : null}
      {layoutBlocks && (
        <div ref={measureRef} aria-hidden="true" style={{ position: "absolute", left: -20000, top: 0, width: pt(FW), visibility: "hidden" }}>
          {layoutBlocks.map((b, i) => <div key={i}><Block b={b} urls={urls} onImg={onImg} /></div>)}
        </div>
      )}
      <div ref={viewRef} {...editHandlers} onPointerDown={beginPlacement} onPointerMove={movePlacement} onPointerUp={finishPlacement} onPointerCancel={() => setPlacementDrag(null)} onContextMenu={onContextMenu} className={editable ? "rg-edit" : undefined} style={{ zoom, padding: `${12 / zoom}px`, display: "flex", gap: `${12 / zoom}px`, ...(view === "spread"
          ? { flexDirection: "row", flexWrap: "wrap", justifyContent: "safe center", alignContent: "flex-start" }
          : { flexDirection: "column", alignItems: "safe center" }) }}>
        <ParaRevCtx.Provider value={paraRev}>
        <ImgCtx.Provider value={imgCtx}>
        {layoutBlocks && pages.map((page, k) => (
          <Fragment key={k}>
          <div data-page={k} style={{ position: "relative", width: pt(PAGE_W), height: pt(PAGE_H), flex: "none", background: "#fff", color: "#000", overflow: "hidden", boxShadow: "0 2px 14px rgba(0,0,0,.4)", cursor: toolMode === "textbox" ? "crosshair" : undefined }}>
            <Chrome n={k + 1} total={pages.length} cover={cover && k === 0} data={data} qr={qr} defaultQr={!urls.qr} />
            {editable && (k > 0 || pageMeta[k]?.blank || blankIdOf(k) || view === "spread") ? (
              <span className="rg-pgtools" data-tool-overlay onMouseDown={(e) => e.stopPropagation()}>
                {view === "spread" && !pageMeta[k]?.blank ? <button type="button" className="rg-pgbtn" data-tour="page-insert" title={`Add a blank page after page ${k + 1}`} aria-label={`Add blank page after page ${k + 1}`} onClick={() => addPageAfter(pageMeta[k], k)}>+</button> : null}
                {k > 0 || pageMeta[k]?.blank || blankIdOf(k) ? <button type="button" data-tour="page-delete" className="rg-pgbtn rg-pgbtn-del" title={pageMeta[k]?.blank || blankIdOf(k) ? "Delete this added page" : `Delete page ${k + 1}`} aria-label={pageMeta[k]?.blank || blankIdOf(k) ? "Delete this added page" : `Delete page ${k + 1}`} onClick={() => deletePage(pageMeta[k], k)}>{"\u2212"}</button> : null}
              </span>
            ) : null}
            {pageMeta[k]?.blank ? (() => {
              const pid = `blank__${pageMeta[k].id}`, saved = data[`pstyle__${pid}`] || {};
              const family = saved.font || "carlito", align = data[`para_align__${pid}`] || "left";
              return <div data-pid={pid} data-tool-overlay style={{ position: "absolute", left: pt(FX), top: pt(FRAME_TOP), width: pt(FW), color: saved.color || "#000000", background: saved.bg || undefined,
                fontFamily: FAMILY[{ carlito: "c", helvetica: "h", times: "t", courier: "m" }[family]] || FAMILY.c, fontSize: pt(Number(saved.size) || 10.5), lineHeight: pt(Math.round((Number(saved.size) || 10.5) * 1.24 * 100) / 100),
                fontWeight: saved.bold ? 700 : 400, fontStyle: saved.italic ? "italic" : "normal", textDecoration: saved.underline ? "underline" : "none", textAlign: align }}>
                {data[`para__${pid}`] ?? pageMeta[k].title}
              </div>;
            })() : null}
            {/* clip only vertically (content past the page bottom); let field highlights/outlines spill a little sideways */}
            <div style={{ position: "absolute", left: pt(FX), top: pt(FRAME_TOP), width: pt(FW), height: pt(FRAME_H), clipPath: "inset(0 -8pt)" }}>
              {/* pages can lag one render behind new blocks (re-paginated before paint): skip stale indices */}
              {page.map((i) => layoutBlocks[i] && <div key={i}><Block b={layoutBlocks[i]} urls={urls} onImg={onImg} /></div>)}
            </div>
            {gridOn ? <div aria-hidden="true" style={{ position: "absolute", left: pt(FX), top: pt(FRAME_TOP), width: pt(FW), height: pt(FRAME_H), zIndex: 4, pointerEvents: "none", boxSizing: "border-box",
              // one light line grid that fits the report text frame exactly (12 columns x 15 rows)
              backgroundImage: "linear-gradient(to right, rgba(47,128,255,.12) 0.45pt, transparent 0.45pt), linear-gradient(to bottom, rgba(47,128,255,.12) 0.45pt, transparent 0.45pt)",
              backgroundSize: `${FW / 12}pt ${FRAME_H / 15}pt`, borderRight: "0.45pt solid rgba(47,128,255,.12)", borderBottom: "0.45pt solid rgba(47,128,255,.12)" }} /> : null}
            {(editorOverlays[k] || []).map(({ id, kind, value }) => kind === "text" ? (
             <TextOverlay key={`txt-${id}`} id={id} renderHtml={(t, r) => inlineHtml(t, r, true)} value={textDrag?.id === id ? { ...value, x: textDrag.x, top: textDrag.top, ...(textDrag.mode === "resize" ? { w: textDrag.w, h: textDrag.h } : {}) } : value}
                editable={editable} editing={paraTool?.kind === "overlay" && paraTool.id === id} autoFocus={id === focusTextId} selected={selectedTextId === id}
                onAutoFocus={(el) => startAddedTextEdit(el)}
                onSelect={() => setSelectedTextId(id)}
                onMoveStart={(event, original) => startTextMove(event, id, original)}
                onResizeStart={(event, original) => startTextResize(event, id, original)}
                onDelete={() => { onTextRemove?.(id); setSelectedTextId(""); }} />
            ) : renderAddedTable(id, value))}
            {paraMove?.pageIndex === k && paraMove.origin ? <div aria-hidden="true" data-tool-overlay style={{ position: "absolute", left: pt(paraMove.origin.x), top: pt(paraMove.origin.y), width: pt(paraMove.origin.w), minHeight: pt(paraMove.origin.h), overflow: "hidden", border: "1px dashed rgba(47,128,255,.24)", borderRadius: "2pt", background: "rgba(232,240,250,.08)", pointerEvents: "none", zIndex: 3 }} /> : null}
            {placementDrag?.pageEl === viewRef.current?.querySelector(`[data-page="${k}"]`) ? (() => {
              const { start, end } = placementDrag;
              return <div className="pointer-events-none absolute z-10 border-2 border-dashed border-[#f84f63] bg-[#f84f63]/10" style={{ left: pt(Math.min(start.x, end.x)), top: pt(Math.min(start.y, end.y)), width: pt(Math.abs(end.x - start.x)), height: pt(Math.abs(end.y - start.y)) }} />;
            })() : null}
          </div>
          {editable && pageMeta[k] && !pageMeta[k].blank && view !== "spread" ? <div className="rg-page-insert" data-tool-overlay onMouseDown={(e) => e.stopPropagation()}>
            <button type="button" className="rg-pgbtn" data-tour="page-insert" title={`Add a blank page after page ${k + 1}`} aria-label={`Add blank page after page ${k + 1}`} onClick={() => addPageAfter(pageMeta[k], k)}>+</button>
          </div> : null}
          </Fragment>
        ))}
        </ImgCtx.Provider>
        </ParaRevCtx.Provider>
      </div>
      {paraTool && showFormatToolbar && (
        <div ref={toolbarRef} role="toolbar" aria-label="Format selected text" onBlur={leaveToolbar}
style={{ position: "absolute", top: Math.max(4, paraTool.top), left: paraTool.left, zIndex: 20, visibility: textDrag ? "hidden" : undefined }}          className="flex max-w-[calc(100vw-16px)] items-center gap-1 overflow-x-auto rounded-md border border-[#2f5b75] bg-[#0b2b47] p-1 text-xs text-[#c8dfe1] shadow-lg"
          onMouseDown={(e) => { if (e.target.closest("button")) e.preventDefault(); }}>
          {["left", "center", "right", "justify"].map((a) => {
            const title = `Align ${a}`;
            const ys = [3, 6, 9, 12];
            return <button key={a} type="button" onClick={() => alignPara(a)} aria-pressed={paraTool.align === a} title={title} aria-label={title}
              className={`grid h-7 w-8 place-items-center rounded ${paraTool.align === a ? "bg-[#4F81BD] text-white" : "hover:bg-[#16415f]"}`}>
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                {ys.map((y, i) => { const widths = [12, 9, 12, 6]; const w = a === "justify" ? 12 : widths[i]; const x = a === "right" ? 14 - w : a === "center" ? 8 - w / 2 : 2; return <path key={y} d={`M${x} ${y}h${w}`} />; })}
              </svg>
            </button>;
          })}
          <span className="mx-1 h-5 w-px bg-[#2f5b75]" aria-hidden="true" />
          <select aria-label="Font" value={paraTool.st.font} onChange={(e) => { stylePara({ font: e.target.value }); paraTool.el.focus(); }}
            className="rounded border border-[#2f5b75] bg-[#16415f] px-1 py-1 text-xs text-white">
            {FONT_CHOICES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select aria-label="Font size" value={paraTool.st.size} onChange={(e) => { stylePara({ size: Number(e.target.value) }); paraTool.el.focus(); }}
            className="w-14 rounded border border-[#2f5b75] bg-[#16415f] px-1 py-1 text-xs text-white">
            {[...new Set([8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, paraTool.st.size])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
         {[["bold", "B", "Bold", "font-bold"], ["italic", "I", "Italic", "italic"], ["underline", "U", "Underline", "underline"], ["strike", "S", "Strikethrough (select text)", "line-through"]].map(([k, label, title, cls]) => {
              const on = Boolean((paraTool.selSt || paraTool.st)[k]);
              return (
                <button key={k} type="button" onClick={() => stylePara({ [k]: !on })} aria-pressed={on} title={title} aria-label={title}
                  className={`w-7 rounded py-1 ${cls} ${on ? "bg-[#4F81BD] text-white" : "hover:bg-[#16415f]"}`}>{label}</button>
              );
            })}
          <label className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[#16415f]" title="Text colour">
            <span aria-hidden="true" className="font-bold" style={{ borderBottom: `3px solid ${paraTool.st.color}` }}>A</span>
            <input type="color" aria-label="Text colour" value={paraTool.st.color} onChange={(e) => stylePara({ color: e.target.value })} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" />
          </label>
          <label className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[#16415f]" title="Background colour">
            <span aria-hidden="true">BG</span>
            <input type="color" aria-label="Background colour" value={paraTool.st.bg || "#ffffff"} onChange={(e) => stylePara({ bg: e.target.value })} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" />
          </label>
          {paraTool.kind !== "overlay" && <button type="button" onClick={toggleParaBullet} aria-pressed={paraTool.bullet} title="Toggle bullet" aria-label="Toggle bullet"
            className={`grid h-7 w-7 shrink-0 place-items-center rounded ${paraTool.bullet ? "bg-[#4F81BD] text-white" : "hover:bg-[#16415f]"}`}>
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor" aria-hidden="true"><circle cx="3" cy="4" r="1.2"/><circle cx="3" cy="8" r="1.2"/><circle cx="3" cy="12" r="1.2"/><path d="M6 3.4h8v1.2H6zm0 4h8v1.2H6zm0 4h8v1.2H6z"/></svg>
          </button>}
          <button type="button" onClick={resetParaStyle} title="Clear formatting" aria-label="Clear formatting" className="rounded px-2 py-1 hover:bg-[#16415f]">Clear</button>
          {paraTool.kind === "overlay" && (
  <>
    <span className="mx-1 h-5 w-px bg-[#2f5b75]" aria-hidden="true" />
    <button type="button" title="Drag to move" aria-label="Drag to move"
      onPointerDown={(e) => startTextMove(e, paraTool.id, paraTool.value, paraTool.el.closest("[data-page]"))}
      className="grid h-7 w-7 cursor-move touch-none place-items-center rounded hover:bg-[#16415f]">
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v18M3 12h18M12 3l-3 3m3-3 3 3m-3 15-3-3m3 3 3-3M3 12l3-3m-3 3 3 3m15-3-3-3m3 3-3 3" /></svg>
    </button>
    <button type="button" title="Delete text area" aria-label="Delete text area"
      onClick={() => { const t = paraTool; t.el.removeAttribute("contenteditable"); setParaTool(null); onTextRemove?.(t.id); setSelectedTextId(""); }}
      className="grid h-7 w-7 place-items-center rounded text-[#ff9da9] hover:bg-[#ff4962]/20">
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg>
    </button>
  </>
)}
        </div>
      )}
      {menu && (() => {
        const items = menuItemsFor(menu.ctx);
        return (
          <div style={{ position: "fixed", left: Math.min(menu.x, window.innerWidth - 240), top: Math.max(8, Math.min(menu.y, window.innerHeight - 32 * items.length - 16)), zIndex: 100 }}
            onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
            <MenuList items={items} close={() => setMenu(null)} flip={menu.x > window.innerWidth - 480} />
          </div>
        );
      })()}
      {pageDelete && (
        <div className="fixed inset-0 z-[100] grid items-start justify-items-center bg-[#020d18]/70 p-4 pt-12 sm:pt-16" onMouseDown={(event) => { if (event.target === event.currentTarget) setPageDelete(null); }}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="delete-page-title" aria-describedby="delete-page-description" className="w-full max-w-md rounded-xl border border-[#2f5b75] bg-[#0b2b47] p-5 text-[#e8f3f4] shadow-2xl">
            <h2 id="delete-page-title" className="text-base font-semibold">Delete page?</h2>
            <p id="delete-page-description" className="mt-2 text-sm leading-5 text-[#c8dfe1]">{pageDelete.meta.blank || pageDelete.blankId ? "Remove this blank page?" : "Delete this page and its content?"}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" autoFocus onClick={() => setPageDelete(null)} className="rounded-lg border border-[#42657b] px-4 py-2 text-sm font-medium text-[#d7e7e9] hover:bg-[#16415f] focus:outline-none focus:ring-2 focus:ring-[#8ed0c9]">Cancel</button>
              <button type="button" onClick={confirmDeletePage} className="rounded-lg bg-[#c7374b] px-4 py-2 text-sm font-semibold text-white hover:bg-[#df4358] focus:outline-none focus:ring-2 focus:ring-[#ff9cab]">Delete page</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
