"use client";

/*
 * Live HTML preview of the certification report.
 * Wording, styles and tables come from the report engine (/api/preview/html), so they
 * match the PDF. The page chrome mirrors engine.NumCanvas.decor() in points.
 * Field values are patched in the DOM on every keystroke; the server story (calculated
 * values, new rows) refreshes ~200 ms after typing stops.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

const ASSET = "/api/report-assets/";
const PX = 4 / 3; // CSS px per pt
const PAGE_W = 612, PAGE_H = 792, BAR = 54, FX = 90, FW = 468, FRAME_TOP = 138, FRAME_H = 584;
const NAVY = "#00205B", HEAD = "#95B3D7", GREY = "#9A9A9A";
const FAMILY = { c: "Carlito, Calibri, sans-serif", h: "Helvetica, Arial, sans-serif" };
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
  ".rg-edit [data-pid][contenteditable]:focus{outline:1.5px solid #4F81BD;outline-offset:2px;background:#fffbe0}" +
  ".rg-edit [data-f]:focus:empty::before{content:'[ ' attr(data-l) ' ]';color:#9A9A9A;font-style:italic}";
const FOOTER = [["rae_no", "RAE No."], ["applicant", "Applicant"], ["project_name", "Project name"]];
const pt = (v) => `${v}pt`;
// Page views: zoom from the visible area (w, h in px). "spread" lays pages out two across.
const VIEWS = {
  width: { label: "Fit width", zoom: (w) => w / (PAGE_W * PX) },
  page: { label: "Fit page", zoom: (w, h) => Math.min(w / (PAGE_W * PX), h / (PAGE_H * PX)) },
  actual: { label: "Actual size (100%)", zoom: () => 1 },
  spread: { label: "Two pages", zoom: (w) => (w - 12) / (2 * PAGE_W * PX) },
};

function Para({ b }) {
  const s = b.st;
  // React 19 diffs dangerouslySetInnerHTML by object identity: reuse one object per block so a
  // re-render doesn't rewrite every paragraph (and wipe the value being typed).
  const html = b.__h || (b.__h = { __html: b.html });
  if (!s) return <div dangerouslySetInnerHTML={html} />;
  const font = { fontFamily: FAMILY[s.fam], fontSize: pt(s.size), lineHeight: pt(s.lead) };
  return (
    <div style={{ position: "relative", padding: `${pt(s.sb)} 0 ${pt(s.sa)}` }}>
      {b.bullet && (
        <span style={{ ...font, position: "absolute", top: pt(s.sb), left: pt(b.bi), fontFamily: b.bmono ? "Courier, monospace" : font.fontFamily }}>{b.bullet}</span>
      )}
      <div
        data-pid={b.pid || undefined}
        style={{ ...font, color: s.color, textAlign: s.align, paddingLeft: pt(s.li), textIndent: pt(s.fi), fontWeight: s.b ? 700 : 400, fontStyle: s.i ? "italic" : "normal" }}
        dangerouslySetInnerHTML={html}
      />
    </div>
  );
}

function Tbl({ b }) {
  const fillAt = (c, r) => {
    let color;
    for (const [sc, sr, ec, er, fill] of b.fills) if (c >= sc && c <= ec && r >= sr && r <= er) color = fill;
    return color;
  };
  return (
    // Collapsed borders paint half outside the table; inset by the border so the frame's clip doesn't cut the outer line.
    <table style={{ borderCollapse: "collapse", tableLayout: "fixed", width: `calc(${pt(b.widths.reduce((a, w) => a + w, 0))} - 0.6pt)`, marginLeft: "0.3pt" }}>
      <colgroup>{b.widths.map((w, i) => <col key={i} style={{ width: `${(100 * w) / b.widths.reduce((a, x) => a + x, 0)}%` }} />)}</colgroup>
      <tbody>
        {b.rows.map((row, r) => (
          <tr key={r}>
            {row.map((cell, c) => (
              <td key={c} style={{ border: b.grid ? `0.6pt solid ${NAVY}` : "none", padding: `${pt(b.pad)} 6pt`, verticalAlign: "middle", background: fillAt(c, r) }}>
                <Para b={cell} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// memo: typing changes `data`, not blocks, so pages skip re-rendering their content.
const Block = memo(function Block({ b, urls, onImg }) {
  if (b.t === "p") return <Para b={b} />;
  if (b.t === "table") return <Tbl b={b} />;
  if (b.t === "sp") return <div style={{ height: pt(b.h) }} />;
  if (b.t === "keep") return <div>{b.items.map((x, i) => <Block key={i} b={x} urls={urls} onImg={onImg} />)}</div>;
  if (b.t === "img") {
    const src = b.id === "fatigue" ? `${ASSET}fatigue.png` : urls[b.id];
    const justify = { left: "flex-start", right: "flex-end" }[b.align] || "center";
    return (
      <div style={{ display: "flex", justifyContent: justify }}>
        {src
          ? <img data-img={b.id} src={src} alt="" onLoad={onImg} style={{ display: "block", maxWidth: "100%", maxHeight: pt(b.h) }} />
          : <div style={{ width: "100%", height: pt(b.h), border: "0.8pt dashed #9AA5B5" }} />}
      </div>
    );
  }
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

function MenuList({ items, close, flip }) {
  return (
    <div role="menu" className="min-w-[220px] rounded-lg border border-[#2f5b75] bg-[#0b2b47] py-1 text-sm text-[#d8e8ea] shadow-2xl">
      {items.map((it, i) => it.divider ? <div key={i} className="my-1 border-t border-[#2a5068]" /> : (
        <div key={i} className="group relative">
          <button type="button" role="menuitem" disabled={it.disabled}
            onClick={() => { if (it.children) return; close(); it.onClick?.(); }}
            className="flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left hover:bg-[#16415f] focus:bg-[#16415f] focus:outline-none disabled:opacity-40">
            <span>{it.label}</span>{it.children && <span aria-hidden="true">›</span>}
          </button>
          {it.children && (
            <div className={`absolute top-0 hidden max-h-[60vh] overflow-y-auto group-hover:block group-focus-within:block ${flip ? "right-full" : "left-full"}`}>
              <MenuList items={it.children} close={close} flip={flip} />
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
          <div style={abs({ right: pt(32), bottom: pt(PAGE_H - 82 - 7.5), fontFamily: "Verdana, sans-serif", fontWeight: 700, lineHeight: 1, whiteSpace: "nowrap" })}>
            <span style={{ fontSize: pt(36) }}>C</span><span style={{ fontSize: pt(22) }}>ERTIFICATE OF CONFORMITY</span>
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

export default function LiveReportPreview({ payload, files, request, actions = null, onFieldChange = null, focusSection = "", contextMenu = null }) {
  const editable = Boolean(onFieldChange);
  const pendingRef = useRef(null), scrolledRef = useRef("");
  const editing = () => document.activeElement?.closest?.(".rg-live [data-f], .rg-live [data-pid][contenteditable]");
  const [menu, setMenu] = useState(null);
  const paraHtml = useRef("");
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
    window.addEventListener("mousedown", close); window.addEventListener("keydown", close); window.addEventListener("resize", close);
    box?.addEventListener("scroll", close);
    return () => {
      window.removeEventListener("mousedown", close); window.removeEventListener("keydown", close); window.removeEventListener("resize", close);
      box?.removeEventListener("scroll", close);
    };
  }, [menu]);

  // Default wording: edit as plain text; values become {field} tokens so they stay live after the edit.
  const startParaEdit = (el, x, y) => {
    if (!el || el.isContentEditable) return;
    paraHtml.current = el.innerHTML;
    el.querySelectorAll("[data-f]").forEach((f) => f.replaceWith(`{${f.dataset.f}}`));
    el.dataset.orig = el.innerText;
    el.contentEditable = "plaintext-only";
    el.focus({ preventScroll: true });
    const r = x != null && document.caretRangeFromPoint?.(x, y), sel = window.getSelection();
    if (r && el.contains(r.startContainer)) { sel.removeAllRanges(); sel.addRange(r); }
    else { sel.selectAllChildren(el); sel.collapseToEnd(); }
  };
  const endParaEdit = (el) => {
    el.removeAttribute("contenteditable");
    const text = el.innerText.replace(/\u00a0/g, " ").trim();
    if (text !== (el.dataset.orig || "").trim()) onFieldChange(`para__${el.dataset.pid}`, text); // "" restores the default
    else el.innerHTML = paraHtml.current; // unchanged: put the live value spans back
    delete el.dataset.orig;
  };

  const onContextMenu = (e) => {
    const paraEl = e.target.closest?.("[data-pid]");
    const pid = paraEl?.dataset.pid;
    const pageEl = e.target.closest?.("[data-page]");
    const items = [];
    if (editable && pid) {
      items.push({ label: "Edit text", onClick: () => startParaEdit(paraEl) });
      if (data[`para__${pid}`]) items.push({ label: "Reset text to default", onClick: () => onFieldChange(`para__${pid}`, "") });
    }
    items.push(...(contextMenu?.({
      field: e.target.closest?.("[data-f]")?.dataset.f || "",
      image: e.target.closest?.("[data-img]")?.dataset.img || "",
      section: pageEl ? pageSection[Number(pageEl.dataset.page)] || "" : "",
    }) || []));
    if (items.length) items.push({ divider: true });
    items.push({ label: "View", children: Object.entries(VIEWS).map(([key, v]) => ({ label: `${view === key ? "✓ " : ""}${v.label}`, onClick: () => { noteScroll(); setView(key); } })) });
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items });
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

  const editHandlers = editable ? {
    // One click edits: focus the field ourselves and put the caret where clicked (or clear the placeholder).
    onMouseDown: (e) => {
      const el = e.target.closest?.("[data-f]");
      if (!el || el === document.activeElement || e.button !== 0) return;
      e.preventDefault();
      const empty = el.dataset.empty === "1";
      el.focus({ preventScroll: true });
      if (empty) return; // onFocus cleared it; caret sits in the empty field
      const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      const sel = window.getSelection();
      if (range && el.contains(range.startContainer)) { sel.removeAllRanges(); sel.addRange(range); }
      else { sel.selectAllChildren(el); sel.collapseToEnd(); }
    },
    onDoubleClick: (e) => {
      if (e.target.closest?.("[data-f]")) return; // values are single-click
      startParaEdit(e.target.closest?.("[data-pid]"), e.clientX, e.clientY);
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
      if (p && !e.target.closest("[data-f]")) endParaEdit(p);
      flush();
      requestAnimationFrame(() => {
        if (editing()) return;
        if (pendingRef.current) { setBlocks(pendingRef.current); pendingRef.current = null; }
        else if (viewRef.current) patch(viewRef.current, { ...data, ...typedRef.current }, toc, editable); // restore placeholder if left empty
      });
    },
  } : {};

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
        {blocks && pages.map((page, k) => (
          <div key={k} data-page={k} style={{ position: "relative", width: pt(PAGE_W), height: pt(PAGE_H), flex: "none", background: "#fff", color: "#000", overflow: "hidden", boxShadow: "0 2px 14px rgba(0,0,0,.4)" }}>
            <Chrome n={k + 1} total={pages.length} cover={cover && k === 0} data={data} qr={qr} />
            {/* clip only vertically (content past the page bottom); let field highlights/outlines spill a little sideways */}
            <div style={{ position: "absolute", left: pt(FX), top: pt(FRAME_TOP), width: pt(FW), height: pt(FRAME_H), clipPath: "inset(0 -8pt)" }}>
              {/* pages can lag one render behind new blocks (re-paginated before paint): skip stale indices */}
              {page.map((i) => blocks[i] && <div key={i}><Block b={blocks[i]} urls={urls} onImg={onImg} /></div>)}
            </div>
          </div>
        ))}
      </div>
      {menu && (
        <div style={{ position: "fixed", left: Math.min(menu.x, window.innerWidth - 240), top: Math.min(menu.y, window.innerHeight - 32 * menu.items.length - 16), zIndex: 100 }}
          onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
          <MenuList items={menu.items} close={() => setMenu(null)} flip={menu.x > window.innerWidth - 480} />
        </div>
      )}
    </div>
  );
}
