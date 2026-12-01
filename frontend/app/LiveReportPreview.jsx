"use client";

/*
 * Live HTML preview of the certification report.
 * Wording, styles and tables come from the report engine (/api/preview/html), so they
 * match the PDF. The page chrome mirrors engine.NumCanvas.decor() in points.
 * Field values are patched in the DOM on every keystroke; the server story (calculated
 * values, new rows) refreshes ~200 ms after typing stops.
 */
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

const ASSET = "/api/report-assets/";
const PX = 4 / 3; // CSS px per pt
const PAGE_W = 612, PAGE_H = 792, BAR = 54, FX = 90, FW = 468, FRAME_TOP = 138, FRAME_H = 584;
const NAVY = "#00205B", HEAD = "#95B3D7", GREY = "#9A9A9A";
const FAMILY = { c: "Carlito, Calibri, sans-serif", h: "Helvetica, Arial, sans-serif", t: "'Times New Roman', Times, serif", m: "'Courier New', Courier, monospace" };
const FONT_CHOICES = [["carlito", "Calibri (Carlito)", "c"], ["helvetica", "Helvetica", "h"], ["times", "Times", "t"], ["courier", "Courier", "m"]];
const FONT_CSS =
  [["Regular", 400, "normal"], ["Bold", 700, "normal"], ["Italic", 400, "italic"], ["BoldItalic", 700, "italic"]]
    .map(([f, w, s]) => `@font-face{font-family:Carlito;src:url(${ASSET}Carlito-${f}.ttf) format("truetype");font-weight:${w};font-style:${s};font-display:block}`)
    .join("") + ".rg-live sup,.rg-live sub{font-size:70%;line-height:0}" +
  // Inputs always look editable; background/box-shadow/outline don't change layout, so wrapping still matches the PDF.
  ".rg-edit [data-f]{cursor:text;border-radius:2px;background:#e8f0fa;box-shadow:inset 0 -1.5px 0 #4F81BD;-webkit-box-decoration-break:clone;box-decoration-break:clone}" +
  ".rg-edit [data-f]:hover{background:#d4e3f5}" +
  ".rg-edit [data-f]:focus{background:#fff8c5;box-shadow:none;outline:1.5px solid #4F81BD}" +
  // empty while focused: show the field name as a hint so the box keeps its size
  ".rg-edit [data-pid]:hover{outline:1px dashed #b8c4d4;outline-offset:2px}" +
  // table row remove (on hover) and add icons for the compliance / materials tables
  ".rg-row-x{position:absolute;top:2pt;right:2pt;width:13pt;height:13pt;border-radius:50%;border:0;background:#B00020;color:#fff;font:700 7.5pt/13pt Helvetica,Arial,sans-serif;cursor:pointer;opacity:0;transition:opacity .15s;box-shadow:0 1pt 3pt rgba(0,0,0,.3)}" +
  ".rg-row:hover .rg-row-x,.rg-row-x:focus-visible{opacity:1}" +
  ".rg-tbl-add{position:absolute;left:-7pt;bottom:-7pt;width:15pt;height:15pt;border-radius:50%;border:0;background:#4F81BD;color:#fff;font:700 11pt/15pt Helvetica,Arial,sans-serif;cursor:pointer;opacity:.45;box-shadow:0 1pt 3pt rgba(0,0,0,.3)}" +
  ".rg-tbl:hover .rg-tbl-add,.rg-tbl-add:focus-visible{opacity:1}" +
  ".rg-ico{width:15pt;height:15pt;border-radius:50%;border:0;color:#fff;font:700 9pt/15pt Helvetica,Arial,sans-serif;cursor:pointer;box-shadow:0 1pt 3pt rgba(0,0,0,.3);padding:0}" +
  ".rg-ico-add{background:#4F81BD}.rg-ico-del{background:#B00020;font-size:7.5pt}" +
  ".rg-tools{position:absolute;display:flex;gap:3pt;opacity:0;transition:opacity .15s;z-index:4}" +
  ".rg-head:hover .rg-tools,.rg-imgwrap:hover .rg-tools,.rg-tools:focus-within{opacity:1}" +
  ".rg-edit [data-pid][contenteditable]:focus{outline:1.5px solid #4F81BD;outline-offset:2px;background:#fffbe0}" +
  ".rg-cover::first-letter{font-size:36pt}" +
  ".rg-mv{position:relative}.rg-handle{position:absolute;left:-17pt;top:0;width:12pt;height:14pt;border:0;border-radius:2pt;background:#e8f0fa;color:#4F81BD;font:9pt/14pt Helvetica,Arial,sans-serif;cursor:grab;opacity:0;padding:0;z-index:4}" +
  ".rg-mv:hover>.rg-handle,.rg-handle:focus-visible{opacity:1}" +
  ".rg-edit [data-f]:focus:empty::before{content:'[ ' attr(data-l) ' ]';color:#9A9A9A;font-style:italic}";
/* Cover title: an editable field (cover_title). Typed in any case, shown in capitals; a long title shrinks to fit
   beside the logo like engine COVER_TITLE_W. Its ⠿ handle drags it (cover_title_dx/dy in pt, same clamps as the
   engine), snapping to the page centre, the text column's edges/centre and its original height. */
const TITLE_BAND = { left: 612 - 32 - 390, width: 390 }; // pt, engine COVER_TITLE_W band
const clampTitle = (dx, dy) => [Math.min(Math.max(dx, -300), 300), Math.min(Math.max(dy, -40), 120)];
function CoverTitle({ align, dx0, dy0 }) {
  const ctx = useContext(ImgCtx);
  const ref = useRef(null), [k, setK] = useState(1), [live, setLive] = useState(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setK(Math.min(1, (390 * PX) / Math.max(el.offsetWidth, 1))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setLive(null), [dx0, dy0]); // the saved position arrived
  const [dx, dy] = clampTitle(live?.dx ?? (Number(dx0) || 0), live?.dy ?? (Number(dy0) || 0));
  const startDrag = (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const scale = ctx.zoom() * PX, x0 = e.clientX, y0 = e.clientY;
    const w = ref.current.offsetWidth / PX * k; // title width in pt
    const f = { left: 0, center: 0.5 }[align] ?? 1, left0 = TITLE_BAND.left + (TITLE_BAND.width - w) * f; // left edge at dx=0
    const targets = [[PAGE_W / 2 - w / 2, PAGE_W / 2], [FX + FW / 2 - w / 2, FX + FW / 2], [FX, FX], [FX + FW - w, FX + FW]];
    let last = null;
    const move = (ev) => {
      let [nx, ny] = clampTitle(dx + (ev.clientX - x0) / scale, dy + (ev.clientY - y0) / scale), gx = null, gy = null;
      for (const [l, g] of targets) if (Math.abs(left0 + nx - l) < SNAP) { nx = l - left0; gx = g; }
      if (Math.abs(ny) < SNAP) { ny = 0; gy = true; }
      last = { dx: nx, dy: ny, gx, gy };
      setLive(last);
    };
    const up = () => {
      window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up);
      if (!last) return;
      setLive({ ...last, gx: null, gy: null });
      ctx.commit("cover_title_dx", last.dx.toFixed(1));
      ctx.commit("cover_title_dy", last.dy.toFixed(1));
    };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  };
  return (
    <>
      {live?.gx != null && <span style={{ position: "absolute", left: pt(live.gx - TITLE_BAND.left), top: "-200pt", height: "400pt", borderLeft: "0.8pt dashed #E0007A", pointerEvents: "none", zIndex: 5 }} />}
      {live?.gy && <span style={{ position: "absolute", left: pt(-TITLE_BAND.left), width: pt(PAGE_W), bottom: 0, borderTop: "0.8pt dashed #E0007A", pointerEvents: "none", zIndex: 5 }} />}
      <span className={ctx?.editable ? "rg-mv" : undefined} style={{ display: "inline-block", transform: `translate(${pt(dx)}, ${pt(dy)})` }}>
        {ctx?.editable && <button type="button" className="rg-handle" style={{ top: "50%", marginTop: "-7pt", fontFamily: "Helvetica, Arial, sans-serif", fontWeight: 400 }}
          title="Drag to move the title (snaps to guides)" aria-label="Move cover title" onMouseDown={startDrag}>⠿</button>}
        <span style={{ display: "inline-block", transform: `scale(${k})`, transformOrigin: `${["left", "center"].includes(align) ? align : "right"} bottom` }}>
          <span ref={ref} className="rg-cover" data-f="cover_title" data-l="Cover title" data-d="CERTIFICATE OF CONFORMITY" style={{ display: "inline-block", fontSize: pt(22), textTransform: "uppercase" }}>CERTIFICATE OF CONFORMITY</span>
        </span>
      </span>
    </>
  );
}

const FOOTER = [["rae_no", "RAE No."], ["applicant", "Applicant"], ["project_name", "Project name"]];
const pt = (v) => `${v}pt`;
// Page views: zoom from the visible area (w, h in px). "spread" lays pages out two across.
const VIEWS = {
  width: { label: "Fit width", zoom: (w) => w / (PAGE_W * PX) },
  page: { label: "Fit page", zoom: (w, h) => Math.min(w / (PAGE_W * PX), h / (PAGE_H * PX)) },
  actual: { label: "Actual size (100%)", zoom: () => 1 },
  spread: { label: "Two pages", zoom: (w) => (w - 12) / (2 * PAGE_W * PX) },
};

function HeadTools({ b }) {
  const ctx = useContext(ImgCtx);
  const m = /^(?:a|analysis-)(\d+)$/i.exec(b.sec || "");
  if (!ctx?.editable || (!m && !b.imgs)) return null;
  const at = (e) => [e.clientX, e.clientY];
  return (
    <span className="rg-tools" style={{ right: 0, top: 0 }} onMouseDown={(e) => e.stopPropagation()}>
      {b.imgs && <button type="button" className="rg-ico rg-ico-add" title="Add an image to this section" aria-label="Add image to this section"
        onClick={(e) => ctx.table("add", "images", -1, ...at(e), b.sec)}>🖼</button>}
      {m && <button type="button" className="rg-ico rg-ico-add" title="Add an analysis (choose a standard)" aria-label="Add analysis"
        onClick={(e) => ctx.table("add", "compliance", -1, ...at(e))}>+</button>}
      {m && <button type="button" className="rg-ico rg-ico-del" title="Remove this analysis (and its compliance row)" aria-label={`Remove analysis ${m[1]}`}
        onClick={() => ctx.table("remove", "compliance", Number(m[1]) - 1)}>✕</button>}
    </span>
  );
}

function Para({ b }) {
  const s = b.st;
  // React 19 diffs dangerouslySetInnerHTML by object identity: reuse one object per block so a
  // re-render doesn't rewrite every paragraph (and wipe the value being typed).
  const html = b.__h || (b.__h = { __html: b.html });
  if (!s) return <div dangerouslySetInnerHTML={html} />;
  const font = { fontFamily: FAMILY[s.fam], fontSize: pt(s.size), lineHeight: pt(s.lead) };
  return (
    <div className={b.main ? "rg-head" : undefined} style={{ position: "relative", padding: `${pt(s.sb)} 0 ${pt(s.sa)}` }}>
      {b.main && <HeadTools b={b} />}
      {b.bullet && (
        <span style={{ ...font, position: "absolute", top: pt(s.sb), left: pt(b.bi), fontFamily: b.bmono ? "Courier, monospace" : font.fontFamily }}>{b.bullet}</span>
      )}
      <div
        data-pid={b.pid || undefined}
        style={{ ...font, color: s.color, textAlign: s.align, paddingLeft: pt(s.li), textIndent: pt(s.fi), fontWeight: s.b ? 700 : 400, fontStyle: s.i ? "italic" : "normal", background: s.bg || undefined }}
        dangerouslySetInnerHTML={html}
      />
    </div>
  );
}

const CHAPTER_KEYS = ["bg", "summary", "req", "pre", "ana", "concl", "ref"]; // engine.CHAPTERS

function Tbl({ b }) {
  const ctx = useContext(ImgCtx); // present only on the visible, editable pages
  const live = Boolean(ctx?.editable && b.kind);
  const noun = b.kind === "materials" ? "material" : "standard";
  const isIns = (r) => String(b.rowkeys?.[r] || "").startsWith("ins_"); // row added from the menu
  const dataIndex = (r) => (b.rowkeys ? b.rowkeys.slice(1, r).filter((k) => !k.startsWith("ins_")).length : r - 1); // nth report row
  const fillAt = (c, r) => {
    let color;
    for (const [sc, sr, ec, er, fill] of b.fills) if (c >= sc && c <= ec && r >= sr && r <= er) color = fill;
    return color;
  };
  return (
    <div className={live ? "rg-tbl" : undefined} data-bid={b.bid || undefined} data-kind={b.kind || undefined} style={{ position: "relative" }}>
    {/* Collapsed borders paint half outside the table; inset by the border so the frame's clip doesn't cut the outer line. */}
    <table style={{ borderCollapse: "collapse", tableLayout: "fixed", width: `calc(${pt(b.widths.reduce((a, w) => a + w, 0))} - 0.6pt)`, marginLeft: "0.3pt" }}>
      <colgroup>{b.widths.map((w, i) => <col key={i} style={{ width: `${(100 * w) / b.widths.reduce((a, x) => a + x, 0)}%` }} />)}</colgroup>
      <tbody>
        {b.rows.map((row, r) => (
          <tr key={r} data-rk={b.rowkeys?.[r]} className={ctx?.editable && r > 0 && ((live && (b.removable || b.kind === "index")) || isIns(r)) ? "rg-row" : undefined}>
            {row.map((cell, c) => {
              const last = c === row.length - 1;
              return (
                <td key={c} style={{ border: b.grid ? `0.6pt solid ${NAVY}` : "none", padding: `${pt(b.pad)} 6pt`, verticalAlign: "middle", background: fillAt(c, r), position: live && last ? "relative" : undefined }}>
                  <Para b={cell} />
                  {live && b.kind === "index" && last && CHAPTER_KEYS.includes(b.keys?.[r]) && (() => {
                    const order = b.keys.filter((k) => CHAPTER_KEYS.includes(k)), i = order.indexOf(b.keys[r]);
                    const swap = (j) => { const o = [...order]; [o[i], o[j]] = [o[j], o[i]]; ctx.commit("chapter_order", o.join(",")); };
                    return (
                      <span className="rg-row-x" style={{ display: "flex", gap: "2pt", width: "auto", background: "transparent", boxShadow: "none" }}>
                        {i > 0 && <button type="button" className="rg-ico rg-ico-add" title="Move this chapter up (pages and numbers follow)" aria-label={`Move chapter ${i + 1} up`} onClick={() => swap(i - 1)}>▲</button>}
                        {i < order.length - 1 && <button type="button" className="rg-ico rg-ico-add" title="Move this chapter down (pages and numbers follow)" aria-label={`Move chapter ${i + 1} down`} onClick={() => swap(i + 1)}>▼</button>}
                      </span>
                    );
                  })()}
                  {live && b.kind === "index" && last && /^ana\d+$/.test(b.keys?.[r] || "") && (() => {
                    const n = Number(b.keys[r].slice(3)), count = b.keys.filter((k) => /^ana\d+$/.test(k || "")).length;
                    const pos = b.anapos?.[b.keys[r]] ?? n - 1; // compliance row (differs from n after deleted pages)
                    return (
                      <span className="rg-row-x" style={{ display: "flex", gap: "2pt", width: "auto", background: "transparent", boxShadow: "none" }}>
                        {n > 1 && <button type="button" className="rg-ico rg-ico-add" title="Move this analysis up (its pages move too)" aria-label={`Move analysis ${n} up`} onClick={() => ctx.table("move", "compliance", pos, -1)}>▲</button>}
                        {n < count && <button type="button" className="rg-ico rg-ico-add" title="Move this analysis down (its pages move too)" aria-label={`Move analysis ${n} down`} onClick={() => ctx.table("move", "compliance", pos, 1)}>▼</button>}
                      </span>
                    );
                  })()}
                  {live && b.removable && r > 0 && last && !isIns(r) && (
                    <button type="button" className="rg-row-x" title={`Remove this ${noun}`} aria-label={`Remove ${noun} in row ${r}`}
                      onClick={() => ctx.table("remove", b.kind, dataIndex(r))}>✕</button>
                  )}
                  {ctx?.editable && last && isIns(r) && (
                    <button type="button" className="rg-row-x" title="Remove this added row" aria-label={`Remove added row ${r}`}
                      onClick={() => ctx.removeRow(b.bid, b.rowkeys[r])}>✕</button>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
    {live && b.kind !== "index" && (
      <button type="button" className="rg-tbl-add" title={`Add ${noun}`} aria-label={`Add ${noun}`}
        onClick={(e) => ctx.table("add", b.kind, -1, e.clientX, e.clientY)}>+</button>
    )}
    </div>
  );
}

const MM = 72 / 25.4; // pt per mm (engine image sizes/offsets are stored in mm)
// Interaction state for the visible pages (absent in the hidden measuring copy).
const ImgCtx = createContext(null);

/* An image placed exactly like engine.Slot: fitted into (frame width x height), aligned, shifted by dx,
   with dy of free space above it (vertical position). */
const SNAP = 5; // pt: how close a drag must come to a guide before it snaps
function ImgBlock({ b, src, onImg }) {
  const ctx = useContext(ImgCtx);
  const [nat, setNat] = useState(null);
  const live = ctx?.drag?.id === b.id ? ctx.drag : null;
  const H = live?.h ?? b.h, dx = live?.dx ?? b.dx ?? 0, dy = live?.dy ?? b.dy ?? 0;
  const factor = { left: 0, right: 1 }[b.align] ?? 0.5;
  const s = nat ? Math.min(FW / nat.w, H / nat.h) : 0;
  const dw = nat ? nat.w * s : FW, dh = nat ? nat.h * s : H;
  const room = Math.max(FW - dw, 0);
  const left = Math.min(Math.max(room * factor + dx, 0), room);
  const interactive = Boolean(ctx?.editable);
  const fixed = b.id === "fatigue"; // built-in chart: move/resize/align only
  const selected = interactive && ctx.selected === b.id;

  const startDrag = (e, mode) => {
    if (!interactive || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    ctx.select(b.id);
    const x0 = e.clientX, y0 = e.clientY, scale = ctx.zoom() * PX;
    const free = mode === "move" ? ctx.free(b.id, dy) : 0; // most space the image can move down on this page
    let moved = false, last = { id: b.id, dx: left - room * factor, dy, h: H };
    const move = (ev) => {
      const ddx = (ev.clientX - x0) / scale, ddy = (ev.clientY - y0) / scale;
      if (Math.abs(ddx) + Math.abs(ddy) > 1) moved = true;
      if (mode === "move") {
        let l = Math.min(Math.max(left + ddx, 0), room), t = Math.min(Math.max(dy + ddy, 0), free), gx = null, gy = null;
        // guides: left / centre / right of the column, and top / middle / bottom of the page's free space
        for (const [c, g] of [[0, 0], [room / 2, FW / 2], [room, FW]]) if (Math.abs(l - c) < SNAP) { l = c; gx = g; }
        for (const [c, g] of [[0, 0], [free / 2, free / 2 + dh / 2], [free, free + dh]]) if (Math.abs(t - c) < SNAP) { t = c; gy = g; }
        last = { id: b.id, dx: l - room * factor, dy: t, h: H, gx, gy };
      } else {
        last = { id: b.id, dx: left - room * factor, dy, h: Math.min(Math.max(H + ddy, 20 * MM), 140 * MM) };
      }
      ctx.setDrag(last);
    };
    const up = () => {
      window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up);
      if (!moved) { ctx.setDrag(null); return; }
      ctx.setDrag({ ...last, gx: null, gy: null });
      if (mode === "move") {
        ctx.commit(`img_offset_x__${b.id}`, (last.dx / MM).toFixed(1));
        ctx.commit(`img_offset_y__${b.id}`, (last.dy / MM).toFixed(1));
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
    <div className={interactive ? "rg-imgwrap" : undefined} style={{ position: "relative", height: pt(dy + dh), zIndex: selected ? 3 : undefined }}>
      {live && <Guides gx={live.gx} gy={live.gy} />}
      {interactive && !fixed && (
        <span className="rg-tools" style={{ left: pt(left + dw - 18), top: pt(dy - 6) }} onMouseDown={(e) => e.stopPropagation()}>
          <button type="button" className="rg-ico rg-ico-del" title="Remove image" aria-label="Remove image" onClick={() => ctx.action("remove", b.id)}>✕</button>
        </span>
      )}
      {interactive && !fixed && (
        <span className="rg-tools" style={{ left: pt(left - 7), top: pt(dy + dh - 8) }} onMouseDown={(e) => e.stopPropagation()}>
          <button type="button" className="rg-ico rg-ico-add" title="Add another image to this section" aria-label="Add image"
            onClick={(e) => ctx.table("add", "images", -1, e.clientX, e.clientY, ctx.sectionOf(b.id))}>+</button>
        </span>
      )}
      <img data-img={b.id} src={src} alt="" draggable={false}
        onLoad={(e) => { setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight }); onImg(); }}
        onMouseDown={(e) => startDrag(e, "move")}
        style={{ position: "absolute", top: pt(dy), left: pt(left), width: pt(dw), height: pt(dh), cursor: interactive ? (selected ? "move" : "pointer") : "default",
          outline: selected ? "1.5pt solid #4F81BD" : undefined, visibility: nat ? "visible" : "hidden" }} />
      {selected && (
        <>
          <div title="Drag to resize" onMouseDown={(e) => startDrag(e, "resize")}
            style={{ position: "absolute", left: pt(left + dw - 4), top: pt(dy + dh - 4), width: "8pt", height: "8pt", background: "#4F81BD", border: "1pt solid #fff", cursor: "nwse-resize" }} />
          <div style={{ position: "absolute", left: pt(left + 3), top: pt(dy + 3), display: "flex", gap: "2pt", padding: "2pt", background: "rgba(255,255,255,.92)", borderRadius: "3pt", boxShadow: "0 1pt 4pt rgba(0,0,0,.25)" }}>
            {!fixed && tool("Edit", "Edit image (crop, rotate, annotate)", () => ctx.action("edit", b.id))}
            {tool("⇤", "Align left", () => ctx.align(b.id, "left"), b.align === "left")}
            {tool("↔", "Align center", () => ctx.align(b.id, "center"), b.align !== "left" && b.align !== "right")}
            {tool("⇥", "Align right", () => ctx.align(b.id, "right"), b.align === "right")}
            {tool("⤒", "Align top of the free space on this page", () => ctx.valign(b.id, 0, dy), dy === 0)}
            {tool("⇕", "Align middle of the free space on this page", () => ctx.valign(b.id, 0.5, dy))}
            {tool("⤓", "Align bottom of the free space on this page", () => ctx.valign(b.id, 1, dy))}
            {!fixed && tool("Replace", "Replace image", () => ctx.action("replace", b.id))}
            {!fixed && tool("Remove", "Remove image", () => ctx.action("remove", b.id))}
          </div>
        </>
      )}
    </div>
  );
}

const PARA_SNAPS = [0, 18, 36, 72, FW / 4, FW / 2]; // indent guides for dragged paragraphs (pt)
const Guides = ({ gx, gy }) => (<>
  {gx != null && <div style={{ position: "absolute", left: pt(gx - 0.4), top: pt(-FRAME_H), height: pt(3 * FRAME_H), borderLeft: "0.8pt dashed #E0007A", pointerEvents: "none", zIndex: 5 }} />}
  {gy != null && <div style={{ position: "absolute", top: pt(gy - 0.4), left: pt(-FX), width: pt(PAGE_W), borderTop: "0.8pt dashed #E0007A", pointerEvents: "none", zIndex: 5 }} />}
</>);

/* A paragraph or table moved with its drag handle: mx shifts it right (a paragraph narrows, as in the PDF),
   my is free space above it. Stored as move_x__/move_y__<id> in mm; engine.Moved draws the same. */
function Moveable({ id, b, children }) {
  const ctx = useContext(ImgCtx);
  const ref = useRef(null);
  const live = ctx?.drag?.id === id ? ctx.drag : null;
  const mx = live?.mx ?? b.mx ?? 0, my = live?.my ?? b.my ?? 0;
  if (!ctx?.editable && !mx && !my) return children;
  const startDrag = (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY, scale = ctx.zoom() * PX;
    const free = freeBelow(ref.current, my);
    const tw = b.t === "table" ? b.widths.reduce((a, w) => a + w, 0) : 0;
    const room = b.t === "table" ? Math.max(FW - tw, 0) : FW / 2;
    const snapsX = b.t === "table" ? [[0, 0], [room / 2, FW / 2], [room, FW]] : PARA_SNAPS.map((v) => [v, v]);
    let last = null;
    const move = (ev) => {
      let x = Math.min(Math.max(mx + (ev.clientX - x0) / scale, 0), room), y = Math.min(Math.max(my + (ev.clientY - y0) / scale, 0), free), gx = null, gy = null;
      for (const [c, g] of snapsX) if (Math.abs(x - c) < SNAP) { x = c; gx = g; }
      for (const c of [0, free / 2, free]) if (Math.abs(y - c) < SNAP) { y = c; gy = c; }
      last = { id, mx: x, my: y, gx, gy };
      ctx.setDrag(last);
    };
    const up = () => {
      window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up);
      if (!last) return;
      ctx.setDrag({ ...last, gx: null, gy: null });
      ctx.commit(`move_x__${id}`, (last.mx / MM).toFixed(1));
      ctx.commit(`move_y__${id}`, (last.my / MM).toFixed(1));
    };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  };
  return (
    <div ref={ref} className={ctx?.editable ? "rg-mv" : undefined} style={{ paddingTop: pt(my), paddingLeft: pt(mx) }}>
      {ctx?.editable && <button type="button" className="rg-handle" style={{ left: pt(mx - 17), top: pt(my) }} title="Drag to move (snaps to guides)" aria-label="Move block" onMouseDown={startDrag}>⠿</button>}
      {live && <Guides gx={live.gx} gy={live.gy} />}
      {children}
    </div>
  );
}

const rgbHex = (c) => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(c || "");
  if (!m || m[4] === "0") return /^#[0-9a-f]{6}$/i.test(c || "") ? c : "";
  return "#" + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("");
};
/* Paragraph DOM -> the text saved as para__<id>: plain text plus <b>/<i>/<u>/<font …> for formatted parts
   (engine._inline_markup validates it). The paragraph's own style is pstyle__, so only its children count. */
function toMarkup(node) {
  let out = "";
  node.childNodes.forEach((n) => {
    if (n.nodeType === 3) { out += n.data; return; }
    if (n.nodeName === "BR") { out += "\n"; return; }
    if (n.nodeType !== 1) return;
    let inner = toMarkup(n);
    const st = n.style, tag = n.nodeName, attrs = [];
    const color = rgbHex(st.color), bg = rgbHex(st.backgroundColor);
    if (color) attrs.push(`color="${color}"`);
    if (bg) attrs.push(`backColor="${bg}"`);
    const face = st.fontFamily && FONT_CHOICES.find(([, , code]) => st.fontFamily.startsWith(FAMILY[code].split(",")[0]))?.[0];
    if (face) attrs.push(`face="${face}"`);
    if (st.fontSize.endsWith("pt")) attrs.push(`size="${parseFloat(st.fontSize)}"`);
    if (attrs.length) inner = `<font ${attrs.join(" ")}>${inner}</font>`;
    if (tag === "U" || st.textDecoration.includes("underline")) inner = `<u>${inner}</u>`;
    if (tag === "I" || tag === "EM" || st.fontStyle === "italic") inner = `<i>${inner}</i>`;
    if (tag === "B" || tag === "STRONG" || Number(st.fontWeight) >= 600) inner = `<b>${inner}</b>`;
    out += inner;
  });
  return out;
}

/* Room (pt) the image could move down on its page: frame height minus content height, plus its current dy.
   shortcut: a static offset, so it goes stale if text above the image grows; re-align to refresh. */
function freeBelow(img, dy) {
  let frame = img;
  while (frame?.parentElement && !frame.parentElement.hasAttribute("data-page")) frame = frame.parentElement;
  const last = frame?.lastElementChild;
  if (!last) return 0;
  return Math.max(FRAME_H - (last.offsetTop + last.offsetHeight) / PX + dy - 4, 0); // 4pt slack vs ReportLab rounding
}

// memo: typing changes `data`, not blocks, so pages skip re-rendering their content.
const Block = memo(function Block({ b, urls, onImg }) {
  if (b.t === "p") return b.pid ? <Moveable id={b.pid} b={b}><Para b={b} /></Moveable> : <Para b={b} />;
  if (b.t === "table") return b.bid ? <Moveable id={b.bid} b={b}><Tbl b={b} /></Moveable> : <Tbl b={b} />;
  if (b.t === "sp") return <div style={{ height: pt(b.h) }} />;
  if (b.t === "keep") return <div>{b.items.map((x, i) => <Block key={i} b={x} urls={urls} onImg={onImg} />)}</div>;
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
    if (el === document.activeElement || !(key in data)) return; // don't fight the caret; else engine used the default
    let v = String(data[key] ?? "").trim();
    if (!v && el.dataset.d) v = el.dataset.d; // field with a built-in default (cover title): the engine prints it too
    if ((key === "date" || key === "rev_date") && /^\d{4}-\d{2}-\d{2}$/.test(v)) v = `${v.slice(8)}-${v.slice(5, 7)}-${v.slice(0, 4)}`;
    if (el.dataset.v === v) return; // unchanged: leave the DOM alone
    el.dataset.v = v;
    el.replaceChildren();
    el.dataset.empty = v ? "" : "1";
    if (!v) {
      const s = document.createElement("span"), i = document.createElement("i");
      s.style.color = GREY; i.textContent = `[ ${el.dataset.l} ]`; s.append(i); el.append(s);
      return;
    }
    v.split("\n").forEach((line, n) => { if (n) el.append(document.createElement("br")); el.append(line); });
  });
  if (!only) root.querySelectorAll("[data-toc]").forEach((el) => {
    const t = String(toc[el.dataset.toc] ?? "");
    if (el.textContent !== t) el.textContent = t;
  });
}

// Named hover groups per depth, so hovering an item opens only its own submenu (not every nested one).
const MENU_GROUP = ["group/m0", "group/m1", "group/m2", "group/m3"];
const MENU_SHOW = ["group-hover/m0:block group-focus-within/m0:block", "group-hover/m1:block group-focus-within/m1:block",
  "group-hover/m2:block group-focus-within/m2:block", "group-hover/m3:block group-focus-within/m3:block"];

function MenuList({ items, close, flip, depth = 0 }) {
  return (
    <div role="menu" className="min-w-[220px] rounded-lg border border-[#2f5b75] bg-[#0b2b47] py-1 text-sm text-[#d8e8ea] shadow-2xl">
      {items.map((it, i) => it.divider ? <div key={i} className="my-1 border-t border-[#2a5068]" /> : (
        <div key={it.key ?? i} className={`${MENU_GROUP[depth]} relative`}>
          <button type="button" role="menuitem" disabled={it.disabled}
            onClick={() => { if (it.children) return; if (!it.keepOpen) close(); it.onClick?.(); }}
            className="flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left hover:bg-[#16415f] focus:bg-[#16415f] focus:outline-none disabled:opacity-40">
            <span>{it.label}</span>{it.children && <span aria-hidden="true">›</span>}
          </button>
          {it.children && (
            <div className={`absolute top-0 hidden ${MENU_SHOW[depth]} ${flip ? "right-full" : "left-full"}`}>
              <MenuList items={it.children} close={close} flip={flip} depth={depth + 1} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Chrome({ n, total, cover, data, qr }) {
  const abs = (style) => ({ position: "absolute", ...style });
  const helv = (size) => ({ fontFamily: FAMILY.h, fontSize: pt(size) });
  const carl = (size, lead) => ({ fontFamily: FAMILY.c, fontSize: pt(size), lineHeight: pt(lead), whiteSpace: "nowrap" });
  return (
    <>
      <div style={abs({ left: 0, top: 0, bottom: 0, width: pt(BAR), background: NAVY })}>
        <div style={abs({ left: pt(BAR / 2 - 4), top: "50%", transform: "translate(-50%,-50%) rotate(-90deg)", whiteSpace: "nowrap", color: "#fff", ...helv(10.4) })}>CSA Engineering</div>
        <div style={abs({ left: 0, bottom: pt(120), width: pt(BAR), height: pt(34), background: HEAD, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", ...helv(11.5) })}>{n}/{total}</div>
      </div>
      {cover ? (
        <>
          <img src={`${ASSET}watermark.png`} alt="" style={abs({ left: pt(125), top: pt(206), width: pt(414), height: pt(334), objectFit: "contain", opacity: 0.26 })} />
          <img src={`${ASSET}logo.png`} alt="CSA Engineering" style={abs({ left: pt(76), top: pt(42), width: pt(106), height: pt(58), objectFit: "contain", objectPosition: "left center" })} />
          <div style={abs({ left: pt(PAGE_W - 32 - 390), width: pt(390), bottom: pt(PAGE_H - 82 - 7.5), textAlign: ["left", "center"].includes(data.cover_title_align) ? data.cover_title_align : "right", fontFamily: "Verdana, sans-serif", fontWeight: 700, lineHeight: 1, whiteSpace: "nowrap" })}>
            <CoverTitle align={data.cover_title_align} dx0={data.cover_title_dx} dy0={data.cover_title_dy} />
          </div>
          <div style={abs({ left: pt(90), top: pt(636), ...carl(10.6, 12.75) })}>
            {["Composite Structures Australia Pty Ltd", "www.csaengineering.com.au", "info@csaengineering.com.au", "8/8 Christensen Road, Stapylton Qld 4207.", "P: +61 452 292 355"].map((t) => <div key={t}>{t}</div>)}
          </div>
          <div style={abs({ left: pt(332), top: pt(639), ...carl(11, 15) })}>
            {["Certifier -", "Noel Singh", "Fellow IEAustCPEng RPEQ 23862 NER"].map((t) => <div key={t}>{t}</div>)}
          </div>
          {qr && <img src={qr} alt="Verification QR code" style={abs({ left: pt(506), top: pt(636), width: pt(63), height: pt(63) })} />}
        </>
      ) : (
        <>
          <img src={`${ASSET}logo.png`} alt="CSA Engineering" style={abs({ left: pt(90), top: pt(42), width: pt(141), height: pt(76), objectFit: "contain", objectPosition: "left top" })} />
          <div style={abs({ left: pt(359), top: pt(43), lineHeight: pt(14), ...helv(10) })}>
            {["8/8 Christensen Road, Stapylton Qld 4207.", "E: info@csaengineering.com.au", "P: +61 452 292 355", "www.csaengineering.com.au"].map((t) => <div key={t}>{t}</div>)}
          </div>
        </>
      )}
      <div style={abs({ left: pt(FX), bottom: pt(27), ...carl(10.6, 10.6) })}>
        {FOOTER.map(([k, label]) => {
          const v = String(data[k] ?? "").trim();
          return <span key={k}><span style={{ color: v ? "#000" : GREY }}>{v || `[ ${label} ]`}</span> | </span>;
        })}
        Certification Report
      </div>
    </>
  );
}

export default function LiveReportPreview({ payload, files, request, actions = null, onFieldChange = null, focusSection = "", contextMenu = null, onImageAction = null, onTableRemove = null, onTableMove = null, fieldTypes = {} }) {
  const editable = Boolean(onFieldChange);
  const pendingRef = useRef(null), scrolledRef = useRef("");
  const toolbarRef = useRef(null);
  const editing = () => document.activeElement?.closest?.(".rg-live [data-f], .rg-live [data-pid][contenteditable]")
    || toolbarRef.current?.contains(document.activeElement);
  const [menu, setMenu] = useState(null);
  const [blocks, setBlocks] = useState(null);
  const [error, setError] = useState("");
  const [pages, setPages] = useState([]);
  const [fontsReady, setFontsReady] = useState(false);
  const [imgTick, setImgTick] = useState(0);
  const [box, setBox] = useState({ w: 800, h: 600 });
  const [view, setViewState] = useState("width");
  const [custom, setCustom] = useState(null); // manual zoom (1 = actual size); null = follow the view
  useEffect(() => {
    const v = localStorage.getItem("rg-view"), z = Number(localStorage.getItem("rg-zoom"));
    if (VIEWS[v]) setViewState(v);
    if (z) setCustom(z);
  }, []);
  const setView = (v) => { setViewState(v); setCustom(null); localStorage.setItem("rg-view", v); localStorage.removeItem("rg-zoom"); };
  const zoom = custom ?? VIEWS[view].zoom(box.w - 24, box.h - 24);
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  const [selImg, setSelImg] = useState(null);
  const [drag, setDrag] = useState(null); // live move/resize until the refreshed story arrives
  useEffect(() => setDrag(null), [blocks]);
  const selRef = useRef(null); // last text selection inside the edited paragraph (selects/colour pickers steal focus)
  const [paraTool, setParaTool] = useState(null); // { pid, top, left, align } while a paragraph is edited
  const zoomBy = (factor) => {
    const z = Math.min(4, Math.max(0.25, Math.round(zoomRef.current * factor * 20) / 20));
    setCustom(z); localStorage.setItem("rg-zoom", String(z));
  };
  const zoomByRef = useRef(zoomBy); zoomByRef.current = zoomBy;
  // Keep the same spot of the report in view when the zoom changes.
  const scrollRatio = useRef(0);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (el && scrollRatio.current) el.scrollTop = scrollRatio.current * el.scrollHeight;
    scrollRatio.current = 0;
  }, [zoom]);
  const noteScroll = () => { const el = boxRef.current; if (el) scrollRatio.current = el.scrollTop / el.scrollHeight; };
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    // Ctrl/Cmd + wheel (and trackpad pinch) zooms the template instead of the browser.
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      noteScroll();
      zoomByRef.current(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const measureRef = useRef(null), viewRef = useRef(null), boxRef = useRef(null), first = useRef(true);
  const data = payload?.data || {};
  const dataRef = useRef(data); dataRef.current = data; // latest values for handlers kept in memoised context

  const imageIds = useMemo(() => Object.keys(files || {}).filter((k) => files[k]).sort(), [files]);
  const urls = useMemo(() => Object.fromEntries(imageIds.map((id) => [id, URL.createObjectURL(files[id])])), [files, imageIds]);
  useEffect(() => () => Object.values(urls).forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const body = JSON.stringify({ ...payload, images: imageIds });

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
    Promise.all(["10pt Carlito", "bold 10pt Carlito", "italic 10pt Carlito", "bold italic 10pt Carlito"].map((f) => document.fonts.load(f)))
      .catch(() => {})
      .then(() => setFontsReady(true));
  }, []);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setBox({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!blocks || !fontsReady || !measureRef.current) return;
    const kids = measureRef.current.children;
    setPages(paginate(blocks, blocks.map((_, i) => (kids[i]?.getBoundingClientRect().height || 0) / PX), FRAME_H));
  }, [blocks, fontsReady, imgTick]);

  const toc = useMemo(() => {
    const out = {};
    pages.forEach((page, k) => page.forEach((i) => { const b = blocks?.[i]; if (b?.t === "mark" && b.toc && !(b.key in out)) out[b.key] = k + 1; }));
    return out;
  }, [pages, blocks]);


  const pageSection = useMemo(() => {
    let cur = "";
    return pages.map((page) => { page.forEach((i) => { const b = blocks?.[i]; if (b?.t === "mark" && !b.toc) cur = b.key; }); return cur; });
  }, [pages, blocks]);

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

  // Default wording: edit as plain text; values become {field} tokens so they stay live after the edit.
  const startParaEdit = (el, x, y) => {
    if (!el || el.isContentEditable) return;
    el.rgHtml = el.innerHTML; // per paragraph: clicking another one starts its edit before this one's blur ends
    el.querySelectorAll("[data-f]").forEach((f) => f.replaceWith(`{${f.dataset.f}}`));
    el.dataset.orig = toMarkup(el);
    el.contentEditable = "plaintext-only";
    el.spellcheck = false; // {field} tokens aren't words
    el.focus({ preventScroll: true });
    const box = boxRef.current, er = el.getBoundingClientRect(), br = box.getBoundingClientRect();
    const cs = getComputedStyle(el), saved = data[`pstyle__${el.dataset.pid}`];
    const fam = FONT_CHOICES.find(([, , code]) => FAMILY[code] === el.style.fontFamily || cs.fontFamily.startsWith(FAMILY[code].split(",")[0]))?.[0] || "carlito";
    setParaTool({
      pid: el.dataset.pid, el, align: cs.textAlign,
      st: { font: fam, size: Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2, bold: Number(cs.fontWeight) >= 600, italic: cs.fontStyle === "italic",
        underline: false, color: "#000000", bg: "", ...(saved && typeof saved === "object" ? saved : {}) },
      top: er.top - br.top + box.scrollTop - 40, left: Math.max(8, Math.min(er.left - br.left, br.width - 600)),
    });
    const r = x != null && document.caretRangeFromPoint?.(x, y), sel = window.getSelection();
    if (r && el.contains(r.startContainer)) { sel.removeAllRanges(); sel.addRange(r); }
    else { sel.selectAllChildren(el); sel.collapseToEnd(); }
  };
  const endParaEdit = (el) => {
    el.removeAttribute("contenteditable");
    const text = toMarkup(el).trim(); // keeps non-breaking spaces (bullets) and formatting of selected words
    if (text !== (el.dataset.orig || "").trim()) onFieldChange(`para__${el.dataset.pid}`, text); // "" restores the default
    else el.innerHTML = el.rgHtml; // unchanged: put this paragraph's own live value spans back
    delete el.dataset.orig;
    delete el.rgHtml;
    setParaTool((tool) => (tool?.el === el ? null : tool)); // keep the toolbar of a paragraph just selected
  };
  // Formatting applies to the selected paragraph only (stored as pstyle__<pid>, applied by the engine too).
  const stylePara = (patch) => {
    if (!paraTool) return;
    const r = selRef.current;
    if (r && paraTool.el.contains(r.commonAncestorContainer) && !r.collapsed) { styleSelection(r, patch); return; }
    const st = { ...paraTool.st, ...patch }, el = paraTool.el;
    Object.assign(el.style, {  // instant; the refreshed story applies it for real
      fontFamily: FAMILY[FONT_CHOICES.find(([k]) => k === st.font)?.[2] || "c"], fontSize: pt(st.size), lineHeight: pt(Math.round(st.size * 1.24 * 100) / 100),
      fontWeight: st.bold ? "700" : "400", fontStyle: st.italic ? "italic" : "normal", textDecoration: st.underline ? "underline" : "none",
      color: st.color, background: st.bg || "",
    });
    setParaTool({ ...paraTool, st });
    onFieldChange(`pstyle__${paraTool.pid}`, st);
  };
  // Words selected inside the edited paragraph: wrap them in a styled span (saved as <b>/<font …> markup on blur).
  const styleSelection = (r, patch) => {
    const anc = r.commonAncestorContainer, hostEl = anc.nodeType === 1 ? anc : anc.parentElement;
    let span = hostEl.dataset?.rgSpan && hostEl.textContent === r.toString() ? hostEl : null; // restyle the same words again
    const cur = getComputedStyle(span || hostEl);
    if (!span) {
      span = document.createElement("span"); span.dataset.rgSpan = "1";
      span.append(r.extractContents()); r.insertNode(span);
    }
    // toggles follow the selected words, not the paragraph
    if ("bold" in patch) span.style.fontWeight = Number(cur.fontWeight) >= 600 ? "400" : "700";
    if ("italic" in patch) span.style.fontStyle = cur.fontStyle === "italic" ? "normal" : "italic";
    if ("underline" in patch) span.style.textDecoration = cur.textDecorationLine.includes("underline") ? "none" : "underline";
    if ("color" in patch) span.style.color = patch.color;
    if ("bg" in patch) span.style.backgroundColor = patch.bg;
    if ("font" in patch) span.style.fontFamily = FAMILY[FONT_CHOICES.find(([k]) => k === patch.font)?.[2] || "c"];
    if ("size" in patch) span.style.fontSize = pt(patch.size);
    const nr = document.createRange(); nr.selectNodeContents(span);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(nr);
    selRef.current = nr;
  };
  const resetParaStyle = () => {
    if (!paraTool) return;
    const r = selRef.current;
    if (r && paraTool.el.contains(r.commonAncestorContainer) && !r.collapsed) { // clear just the selected words
      const t = document.createTextNode(r.toString()); r.deleteContents(); r.insertNode(t); return;
    }
    ["fontFamily", "fontSize", "lineHeight", "fontWeight", "fontStyle", "textDecoration", "color", "background", "textAlign"].forEach((k) => { paraTool.el.style[k] = ""; });
    onFieldChange(`pstyle__${paraTool.pid}`, "");
    onFieldChange(`para_align__${paraTool.pid}`, "");
    paraTool.el.blur();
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
    onFieldChange(`para_align__${paraTool.pid}`, align);
  };

  useEffect(() => {
    if (!paraTool) { selRef.current = null; return; }
    const track = () => {
      const sel = window.getSelection();
      if (sel.rangeCount && paraTool.el.contains(sel.anchorNode)) selRef.current = sel.isCollapsed ? null : sel.getRangeAt(0).cloneRange();
    };
    document.addEventListener("selectionchange", track);
    return () => document.removeEventListener("selectionchange", track);
  }, [paraTool]);

  // New blocks from the menu: ins__<id> lists "kind:newId" entries placed right after paragraph <id>.
  const insertAfter = (pid, kind) => {
    const id = `ins_${Math.random().toString(36).slice(2, 10)}`;
    onFieldChange(`ins__${pid}`, [`${kind}:${id}`, ...String(data[`ins__${pid}`] || "").split(",").filter(Boolean)].join(","));
  };
  // Rows added to a table: tblins__<table> lists "rowKey:newId" (newId sits right below rowKey).
  const insertTableRow = (bid, after) => {
    const id = `ins_${Math.random().toString(36).slice(2, 10)}`;
    onFieldChange(`tblins__${bid}`, [`${after}:${id}`, ...String(dataRef.current[`tblins__${bid}`] || "").split(",").filter(Boolean)].join(","));
  };
  const removeTableRowIns = (bid, rk) => {
    const entries = String(dataRef.current[`tblins__${bid}`] || "").split(",").filter(Boolean);
    const gone = entries.find((e) => e.endsWith(`:${rk}`));
    if (!gone) return;
    const after = gone.split(":")[0]; // rows added below it move up into its place
    onFieldChange(`tblins__${bid}`, entries.filter((e) => e !== gone).map((e) => (e.startsWith(`${rk}:`) ? `${after}:${e.split(":")[1]}` : e)).join(","));
  };
  // Last block on page k that blocks can be added after (paragraph, table, or an image group's caption).
  const pageAnchor = (k) => {
    for (const i of [...(pages[k] || [])].reverse()) {
      const b = blocks?.[i];
      if (b?.t === "p" && b.pid) return b.pid;
      if (b?.t === "table" && b.bid) return b.bid;
      if (b?.t === "keep") { const p = [...b.items].reverse().find((x) => x.pid); if (p) return p.pid; }
    }
    return "";
  };
  // Deleting a page hides the blocks that start on it (engine drops hidden_blocks ids); later content moves up.
  const deletableIds = (k) => (pages[k] || []).flatMap((i) => {
    const b = blocks?.[i];
    if (b?.t === "p" && b.pid) return [b.pid];
    if (b?.t === "table" && b.bid) return [b.bid];
    if (b?.t === "keep") { const p = b.items.find((x) => x.pid); return p ? [p.pid] : []; }
    if (b?.t === "mark" && b.toc) return [b.hk || `toc:${b.key}`]; // analyses: by id, so the rest can renumber // its Index entry goes too; chapters renumber
    return [];
  });
  const removeInserted = (pid) => {
    const key = Object.keys(data).find((k) => k.startsWith("ins__") && String(data[k]).split(",").some((e) => e.endsWith(`:${pid}`)));
    if (!key) return;
    const after = String(data[`ins__${pid}`] || "").split(",").filter(Boolean); // blocks added below it move up into its place
    onFieldChange(key, String(data[key]).split(",").flatMap((e) => (e.endsWith(`:${pid}`) ? after : [e])).join(","));
  };

  // Items are rebuilt from the click context on every render, so toggles (e.g. materials) show current state.
  const menuItemsFor = (ctx) => {
    if (ctx.options) return ctx.options.map((o) => ({ label: `${String(data[ctx.key] ?? "") === o ? "✓" : "  "}  ${o}`, onClick: () => onFieldChange(ctx.key, o) }));
    if (ctx.only) return contextMenu?.({ only: ctx.only, section: ctx.section }) || []; // a + icon opens just its picker
    const items = [];
    if (editable && ctx.pid) {
      items.push({ label: "Edit text", onClick: () => startParaEdit(ctx.paraEl) });
      if (data[`para__${ctx.pid}`] && !ctx.pid.startsWith("ins_")) items.push({ label: "Reset text to default", onClick: () => onFieldChange(`para__${ctx.pid}`, "") });
      if (!ctx.inCell) items.push({ label: "Insert below", children: [["h1", "Heading 1"], ["h2", "Heading 2"], ["h3", "Heading 3 (subheading)"], ["p", "Paragraph"], ["pg", "Blank page"]]
        .map(([k, label]) => ({ key: k, label, onClick: () => insertAfter(ctx.pid, k) })) });
      if (ctx.pid.startsWith("ins_") && !ctx.inCell) items.push({ label: "Remove this block", onClick: () => removeInserted(ctx.pid) });
      if (data[`move_x__${ctx.pid}`] || data[`move_y__${ctx.pid}`]) items.push({ label: "Reset position", onClick: () => { onFieldChange(`move_x__${ctx.pid}`, ""); onFieldChange(`move_y__${ctx.pid}`, ""); } });
    }
    if (editable && ctx.bid && ctx.rowKey && ctx.tableKind !== "index") {
      items.push({ label: "Insert row below", onClick: () => insertTableRow(ctx.bid, ctx.rowKey) });
      if (ctx.rowKey !== "h" && ctx.prevRowKey) items.push({ label: "Insert row above", onClick: () => insertTableRow(ctx.bid, ctx.prevRowKey) });
      if (ctx.rowKey.startsWith("ins_")) items.push({ label: "Remove this row", onClick: () => removeTableRowIns(ctx.bid, ctx.rowKey) });
    }
    if (editable && ctx.pageK != null) {
      const after = pageAnchor(ctx.pageK), before = ctx.pageK > 0 ? pageAnchor(ctx.pageK - 1) : "";
      const pageItems = [];
      if (before) pageItems.push({ key: "before", label: "Before this page", onClick: () => insertAfter(before, "pg") });
      if (after) pageItems.push({ key: "after", label: "After this page", onClick: () => insertAfter(after, "pg") });
      if (pageItems.length) items.push({ label: "Add blank page", children: pageItems });
      const ids = deletableIds(ctx.pageK);
      if (ctx.pageK === 0 && cover) items.push({ label: "Delete this page (cover)", onClick: () => onFieldChange("cover_hidden", "1") });
      else if (ids.length) items.push({ label: "Delete this page", onClick: () => onFieldChange("hidden_blocks", [...String(data.hidden_blocks || "").split(",").filter(Boolean), ...ids].join(",")) });
      if (data.hidden_blocks || data.cover_hidden) items.push({ label: "Restore deleted pages", onClick: () => { onFieldChange("hidden_blocks", ""); onFieldChange("cover_hidden", ""); } });
    }
    if (editable && ctx.field === "cover_title") {
      const cur = ["left", "center"].includes(data.cover_title_align) ? data.cover_title_align : "right";
      if (Number(data.cover_title_dx) || Number(data.cover_title_dy)) items.push({ label: "Reset title position", onClick: () => { onFieldChange("cover_title_dx", ""); onFieldChange("cover_title_dy", ""); } });
      items.push({ label: "Align title", children: [["left", "Left"], ["center", "Centre"], ["right", "Right"]]
        .map(([k, label]) => ({ key: k, label: `${cur === k ? "✓ " : ""}${label}`, onClick: () => onFieldChange("cover_title_align", k) })) });
    }
    items.push(...(contextMenu?.({ field: ctx.field, image: ctx.image, section: ctx.section }) || []));
    if (items.length) items.push({ divider: true });
    items.push({ label: "View", children: Object.entries(VIEWS).map(([key, v]) => ({ label: `${view === key ? "✓ " : ""}${v.label}`, onClick: () => { noteScroll(); setView(key); } })) });
    return items;
  };
  const onContextMenu = (e) => {
    const paraEl = e.target.closest?.("[data-pid]");
    const pageEl = e.target.closest?.("[data-page]");
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, ctx: {
      paraEl, pid: paraEl?.dataset.pid || "", inCell: Boolean(paraEl?.closest("td")),
      rowKey: e.target.closest?.("tr")?.dataset.rk || "", prevRowKey: e.target.closest?.("tr")?.previousElementSibling?.dataset.rk || "",
      bid: e.target.closest?.("[data-bid]")?.dataset.bid || "", tableKind: e.target.closest?.("[data-bid]")?.dataset.kind || "",
      pageK: pageEl ? Number(pageEl.dataset.page) : null,
      field: e.target.closest?.("[data-f]")?.dataset.f || "",
      image: e.target.closest?.("[data-img]")?.dataset.img || "",
      section: pageEl ? pageSection[Number(pageEl.dataset.page)] || "" : "",
    } });
  };

  useEffect(() => {
    if (!focusSection || scrolledRef.current === focusSection || !blocks || !pages.length) return;
    const k = pages.findIndex((page) => page.some((i) => blocks[i]?.t === "mark" && blocks[i].key === focusSection));
    if (k >= 0) { viewRef.current?.children[k]?.scrollIntoView({ block: "start" }); scrolledRef.current = focusSection; }
  }, [focusSection, pages, blocks]);

  // Typing updates the other copies of the field locally and tells the (heavy) app only after a pause,
  // so each keystroke doesn't re-render the whole report app.
  const typedRef = useRef({}), flushTimer = useRef(0);
  const flush = () => {
    clearTimeout(flushTimer.current);
    const typed = typedRef.current;
    typedRef.current = {};
    Object.entries(typed).forEach(([k, v]) => onFieldChange(k, v));
  };
  useEffect(() => () => clearTimeout(flushTimer.current), []);
  useLayoutEffect(() => { if (viewRef.current) patch(viewRef.current, { ...data, ...typedRef.current }, toc, editable); });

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
    // One click edits: focus the field ourselves and put the caret where clicked (or clear the placeholder).
    onMouseDown: (e) => {
      if (!e.target.closest?.("[data-img]")) setSelImg(null);
      if (e.button !== 0) return;
      const el = e.target.closest?.("[data-f]");
      if (!el) {
        // Click on default wording edits it (values inside become {field} tokens).
        const p = e.target.closest?.("[data-pid]");
        if (p && !p.isContentEditable) { e.preventDefault(); startParaEdit(p, e.clientX, e.clientY); }
        return;
      }
      if (el === document.activeElement) return;
      const type = fieldTypes[el.dataset.f];
      if (type?.type === "date") { e.preventDefault(); pickDate(el); return; }
      if (type?.type === "select" && type.opts?.length) { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, ctx: { key: el.dataset.f, options: type.opts } }); return; }
      e.preventDefault();
      const empty = el.dataset.empty === "1";
      el.focus({ preventScroll: true });
      if (empty) return; // onFocus cleared it; caret sits in the empty field
      const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      const sel = window.getSelection();
      if (range && el.contains(range.startContainer)) { sel.removeAllRanges(); sel.addRange(range); }
      else { sel.selectAllChildren(el); sel.collapseToEnd(); }
    },
    onFocus: (e) => {
      const el = e.target.closest?.("[data-f]");
      if (!el) return;
      delete el.dataset.v; // its text diverges while typing; re-sync after blur
      if (el.dataset.empty === "1") el.textContent = "";
    },
    onInput: (e) => {
      const el = e.target.closest?.("[data-f]");
      if (!el) return;
      const key = el.dataset.f, value = el.innerText.replace(/ /g, " ").replace(/\n$/, "");
      if (!value.trim()) el.replaceChildren(); // drop the stray <br> so :empty shows the hint again
      typedRef.current[key] = value;
      patch(viewRef.current, { [key]: value }, toc, editable, key);
      clearTimeout(flushTimer.current);
      flushTimer.current = setTimeout(flush, 250);
    },
    onKeyDown: (e) => { if (e.key === "Enter" && !e.shiftKey && e.target.closest?.("[data-f], [data-pid][contenteditable]")) { e.preventDefault(); e.target.blur(); } },
    onBlur: (e) => {
      const p = e.target.closest?.("[data-pid][contenteditable]");
      if (p && toolbarRef.current?.contains(e.relatedTarget)) return; // still formatting this paragraph
      if (p && !e.target.closest("[data-f]")) endParaEdit(p);
      flush();
      requestAnimationFrame(() => {
        if (editing()) return;
        if (pendingRef.current) { setBlocks(pendingRef.current); pendingRef.current = null; }
        else if (viewRef.current) patch(viewRef.current, { ...data, ...typedRef.current }, toc, editable); // restore placeholder if left empty
      });
    },
  } : {};

  const imgCtx = useMemo(() => editable ? {
    editable: true, selected: selImg, drag, setDrag, select: setSelImg, zoom: () => zoomRef.current,
    commit: (k, v) => onFieldChange(k, v),
    table: (act, kind, index, x, y, section) => (act === "add" ? setMenu({ x, y, ctx: { only: kind, section } })
      : act === "move" ? onTableMove?.(kind, index, x) : onTableRemove?.(kind, index)),
    sectionOf: (id) => {
      const el = viewRef.current?.querySelector(`[data-img="${CSS.escape(id)}"]`)?.closest("[data-page]");
      return el ? pageSection[Number(el.dataset.page)] || "" : "";
    },
    align: (id, a) => { onFieldChange(`img_align__${id}`, a); onFieldChange(`img_offset_x__${id}`, "0"); },
    removeRow: (bid, rk) => removeTableRowIns(bid, rk),
    free: (id, dy) => freeBelow(viewRef.current?.querySelector(`[data-img="${CSS.escape(id)}"]`), dy),
    valign: (id, f, dy) => {
      const free = freeBelow(viewRef.current?.querySelector(`[data-img="${CSS.escape(id)}"]`), dy);
      setDrag(null);
      onFieldChange(`img_offset_y__${id}`, ((free * f) / MM).toFixed(1));
    },
    action: (act, id) => {
      const el = viewRef.current?.querySelector(`[data-img="${CSS.escape(id)}"]`)?.closest("[data-page]");
      if (act !== "edit") setSelImg(null);
      onImageAction?.(act, id, el ? pageSection[Number(el.dataset.page)] || "" : "");
    },
  } : null, [editable, selImg, drag, onFieldChange, onImageAction, onTableRemove, onTableMove, pageSection]);

  const removed = payload?.removed_images || [];
  const qr = removed.includes("qr") ? null : urls.qr || `${ASSET}qr.png`;
  const onImg = useCallback(() => setImgTick((t) => t + 1), []);
  const cover = Boolean(blocks && pages[0]?.some((i) => blocks[i]?.t === "mark" && blocks[i].key === "cert"));

  return (
    <div ref={boxRef} className="rg-live relative h-full overflow-y-auto overflow-x-hidden rounded-xl border border-[#2a5068] bg-[#061d31]">
      <style>{FONT_CSS}</style>
      <div className="sticky top-0 z-10 flex h-0 justify-end gap-2 overflow-visible px-3">
        <div className="mt-3 flex items-center gap-2">
          {error && <span className="rounded-md bg-[#0b2b47] px-2 py-1 text-[11px] text-[#ff8e9c]" role="alert">{error}</span>}
          <div className="flex items-center overflow-hidden rounded-md border border-[#2f5b75] bg-[#0b2b47]/95 text-xs font-semibold text-[#c8dfe1] shadow-lg" role="group" aria-label="Zoom">
            <button type="button" onClick={() => { noteScroll(); zoomBy(1 / 1.1); }} className="px-2.5 py-1 hover:bg-[#16415f]" aria-label="Zoom out" title="Zoom out (Ctrl/⌘ + scroll)">−</button>
            <button type="button" onClick={() => { noteScroll(); setView("width"); }} className="min-w-[52px] border-x border-[#2f5b75] px-2 py-1 tabular-nums hover:bg-[#16415f]" title="Reset to fit width" aria-label={`Zoom ${Math.round(zoom * 100)}%, reset to fit width`}>{Math.round(zoom * 100)}%</button>
            <button type="button" onClick={() => { noteScroll(); zoomBy(1.1); }} className="px-2.5 py-1 hover:bg-[#16415f]" aria-label="Zoom in" title="Zoom in (Ctrl/⌘ + scroll)">+</button>
          </div>
          {actions}
        </div>
      </div>
      {blocks && (
        <div ref={measureRef} aria-hidden="true" style={{ position: "absolute", left: -20000, top: 0, width: pt(FW), visibility: "hidden" }}>
          {blocks.map((b, i) => <div key={i}><Block b={b} urls={urls} onImg={onImg} /></div>)}
        </div>
      )}
      <div ref={viewRef} {...editHandlers} onContextMenu={onContextMenu} className={editable ? "rg-edit" : undefined} style={{ zoom, padding: `${12 / zoom}px`, display: "flex", gap: `${12 / zoom}px`, ...(view === "spread"
          ? { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignContent: "flex-start" }
          : { flexDirection: "column", alignItems: "center" }) }}>
        <ImgCtx.Provider value={imgCtx}>
        {blocks && pages.map((page, k) => (
          <div key={k} data-page={k} style={{ position: "relative", width: pt(PAGE_W), height: pt(PAGE_H), flex: "none", background: "#fff", color: "#000", overflow: "hidden", boxShadow: "0 2px 14px rgba(0,0,0,.4)" }}>
            <Chrome n={k + 1} total={pages.length} cover={cover && k === 0} data={data} qr={qr} />
            {/* clip only vertically (content past the page bottom); let field highlights/outlines spill a little sideways */}
            <div style={{ position: "absolute", left: pt(FX), top: pt(FRAME_TOP), width: pt(FW), height: pt(FRAME_H), clipPath: "inset(0 -24pt)" }}>
              {/* pages can lag one render behind new blocks (re-paginated before paint): skip stale indices */}
              {page.map((i) => blocks[i] && <div key={i}><Block b={blocks[i]} urls={urls} onImg={onImg} /></div>)}
            </div>
          </div>
        ))}
        </ImgCtx.Provider>
      </div>
      {paraTool && (
        <div ref={toolbarRef} role="toolbar" aria-label="Format selected text" onBlur={leaveToolbar}
          style={{ position: "absolute", top: Math.max(4, paraTool.top), left: paraTool.left, zIndex: 20 }}
          className="flex items-center gap-1 rounded-md border border-[#2f5b75] bg-[#0b2b47] p-1 text-xs text-[#c8dfe1] shadow-lg"
          onMouseDown={(e) => { if (e.target.closest("button")) e.preventDefault(); }}>
          {[["left", "⯇≡", "Align left"], ["center", "≡", "Align center"], ["right", "≡⯈", "Align right"], ["justify", "☰", "Justify"]].map(([a, label, title]) => (
            <button key={a} type="button" onClick={() => alignPara(a)} aria-pressed={paraTool.align === a} title={title} aria-label={title}
              className={`rounded px-2 py-1 ${paraTool.align === a ? "bg-[#4F81BD] text-white" : "hover:bg-[#16415f]"}`}>{label}</button>
          ))}
          <span className="mx-1 h-5 w-px bg-[#2f5b75]" aria-hidden="true" />
          <select aria-label="Font" value={paraTool.st.font} onChange={(e) => { stylePara({ font: e.target.value }); paraTool.el.focus(); }}
            className="rounded border border-[#2f5b75] bg-[#16415f] px-1 py-1 text-xs text-white">
            {FONT_CHOICES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select aria-label="Font size" value={paraTool.st.size} onChange={(e) => { stylePara({ size: Number(e.target.value) }); paraTool.el.focus(); }}
            className="w-14 rounded border border-[#2f5b75] bg-[#16415f] px-1 py-1 text-xs text-white">
            {[...new Set([8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, paraTool.st.size])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          {[["bold", "B", "Bold", "font-bold"], ["italic", "I", "Italic", "italic"], ["underline", "U", "Underline", "underline"]].map(([k, label, title, cls]) => (
            <button key={k} type="button" onClick={() => stylePara({ [k]: !paraTool.st[k] })} aria-pressed={Boolean(paraTool.st[k])} title={title} aria-label={title}
              className={`w-7 rounded py-1 ${cls} ${paraTool.st[k] ? "bg-[#4F81BD] text-white" : "hover:bg-[#16415f]"}`}>{label}</button>
          ))}
          <label className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[#16415f]" title="Text colour">
            <span aria-hidden="true" className="font-bold" style={{ borderBottom: `3px solid ${paraTool.st.color}` }}>A</span>
            <input type="color" aria-label="Text colour" value={paraTool.st.color} onChange={(e) => stylePara({ color: e.target.value })} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" />
          </label>
          <label className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[#16415f]" title="Background colour">
            <span aria-hidden="true">BG</span>
            <input type="color" aria-label="Background colour" value={paraTool.st.bg || "#ffffff"} onChange={(e) => stylePara({ bg: e.target.value })} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" />
          </label>
          <button type="button" onClick={resetParaStyle} title="Clear formatting" aria-label="Clear formatting" className="rounded px-2 py-1 hover:bg-[#16415f]">Clear</button>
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
    </div>
  );
}
