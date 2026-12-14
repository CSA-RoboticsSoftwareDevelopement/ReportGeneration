"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import TourGuide from "./TourGuide";
import { localDateISO, formatReportDate, revisionKeyOf, stripStaleBodies, buildNarrativeContext } from "../features/reports/utils/reportFormatting.mjs";
const ImageEditor = dynamic(() => import("./ImageEditor"), { ssr: false });
const SectionPdfEditor = dynamic(() => import("./SectionPdfEditor"), { ssr: false, loading: () => <div>Loading editor…</div> });
const LiveReportPreview = dynamic(() => import("./LiveReportPreview"), { ssr: false, loading: () => <div>Loading preview…</div> });
import { mergeRestoredMedia, restoreReportMedia, retryRequest } from "./reportMediaRestore.mjs";
import {   useLayoutEffect } from "react";
import { createPortal } from "react-dom";

/* ------------------------------------------------------------------ */
/*  Design tokens (from the dark-technical login design)               */
/*  page #0a2744 · panel #16415f · card #0e3250 · field #16415f        */
/*  border #2f5b75 Â· coral #f84f63 Â· text #f3f8f7 Â· muted #9fb9c4      */
/* ------------------------------------------------------------------ */

const MATERIAL_IDS = new Set(["material", "fu", "fy", "young", "nu", "rho"]);
const DRAFT_KEY = "reportgenix-draft-v2";
const MEDIA = { files: {}, originals: {}, editorStates: {} };
const WORK = { data: null };
const LEGACY_MEDIA_DB_NAME = "reportgenix-media-v1";
const LEGACY_MEDIA_CLEANED_KEY = "reportgenix-media-v1-removed";
let navigationMedia = { files: {}, originals: {}, editorStates: {}, extraImages: {}, removedSchemaImages: {} };

const removeLegacyMediaDatabase = () => {
  try {
    if (!window.indexedDB || window.localStorage.getItem(LEGACY_MEDIA_CLEANED_KEY)) return;
    const request = window.indexedDB.deleteDatabase(LEGACY_MEDIA_DB_NAME);
    request.onsuccess = () => window.localStorage.setItem(LEGACY_MEDIA_CLEANED_KEY, "1");
    request.onerror = () => { /* retry on the next application load */ };
    request.onblocked = () => { /* another old tab still has the database open */ };
  } catch {
    // Browser storage can be unavailable in private or restricted contexts.
  }
};

const STANDARD_SECTION_NARRATIVES = [
  {
    match: (title) => /background|scope/i.test(title),
    text: `This report has been prepared for **[ Client name ]** to evaluate the structural integrity of the **[ Project name ]**. Structural analysis has been carried out for the newly developed trailer chassis and its internal load-carrying members. The trailer has been certified as a Dual Axle Trailer rated for [ ATM ] kg ATM.

The scope of work undertaken by CSA Engineering includes:

- Performing **Finite Element Analysis (FEA)** on Dual Axle Trailer stress distribution, structural strength.
- Verifying compliance with safety and performance criteria, ensuring durability and operational efficiency.
- Standards referred: The scope of this assessment is limited to the following standards:
[ Standards list ]`,
  },
  {
    match: (title) => /conclusion/i.test(title),
    text: `The structural assessment of the **[ ATM ] kg ATM** trailer was carried out in accordance with the requirements of **[ Standards ]**.

**This assessment assumes that the trailer is in a new condition with no material degradation, manufacturing defects, or damage.** Exposure to environmental and service-related effects, such as corrosion, wear, or mechanical damage, may significantly reduce the structural capacity of the trailer and its ability to safely support the rated ATM.

The assessment included static and dynamic load cases in accordance with [ ADR standards ] to evaluate the structural response of the trailer, including stress distribution, fatigue performance, and the effects of braking. The applied loading and boundary conditions were selected to represent the actual loading conditions of the trailer, including load transfer through the coupling connection and suspension mounting locations

The results demonstrate that the assessed components satisfy the applicable strength and fatigue requirements of [ Standards ] for a [ ATM ] kg ATM trailer.

This assessment is limited to the standards and requirements specified in Chapter 2 – Summary of Compliance.

The periodic inspection and maintenance should be undertaken, and a structural safety reassessment should be conducted if material degradation or damage is identified to ensure continued compliance with the applicable design requirements.`,
  },
  {
    match: (title) => /geometry/i.test(title),
    text: `ATT has provided the required 3D geometric data that was required for the structural analysis of the trailer. Shown following are the dimensions of the major structural members of the trailer which was used for the analysis.

Overall length: [ Overall length ] mm
Overall width: [ Overall width ] mm
Coupling to suspension: [ Distance coupling to suspension ] mm`,
  },
  {
    match: (title) => /requirements/i.test(title),
    text: `The following requirements apply for the trailer structural compliance as selected in the Summary of Compliance.

1.
2.
3.
4.
5.
6.
7.
8.`,
  },
  {
    match: (title) => /pre.?processing|analysis.*data|material.*meshing/i.test(title),
    text: `The trailer is analyzed using the finite element analysis technique. The software used for analysis is ANSYS Workbench which is used in the automotive industry for over a decade. 3D elements have been used in modelling as these are the most appropriate for static structural analysis.

Material
The material used for the analysis with the following mechanical properties is given in the below table.

Meshing
The fine mesh was created with the number of nodes as [ Mesh nodes ] and the number of elements as [ Mesh elements ]. Shown below are some images of the finite element model that was used for the analysis.`,
  },
  {
    match: (title) => /analysis\s*1|longitudinal tension/i.test(title),
    text: `ANALYSIS 1 - Longitudinal Tension and Compression

Trailer restraint and the force applied as shown in the below image. The applied force is [ 1.5 x 9.81 x ATM ] N as per clause 14.2.1.1.1 of ADR 62/02 i.e., 1.5 x 9.81 x [ ATM ] kg, applied on the coupling holes in the longitudinal direction. All hanger holes faces are fixed in all DOF.

As per the result shown in the stress distribution plot, neglecting local stresses, the max stress of [ stress ] MPa was found on the Drawbar, which is compared with the yield strength of material [ Material ] which is [ Yield strength ] MPa.

As shown above, the following is the deformation of the structure under the Analysis 1 loading condition. The maximum deformation is [ deformation ] mm.`,
  },
  {
    match: (title) => /analysis\s*2|transverse thrust/i.test(title),
    text: `ANALYSIS 2 - Transverse Thrust

Trailer restraint and the force applied as shown in the below image. The applied force is [ 0.5 x 9.81 x ATM ] N as per clause 14.2.1.2.1 of ADR 62/02 i.e., 0.5 x 9.81 x [ ATM ] kg, applied on the coupling holes in the transverse direction. All hanger holes faces are fixed in all DOF.

As per the result shown in the stress distribution plot, neglecting local stresses, the max stress of [ stress ] MPa was found on the Hanger, which is compared with the yield strength of material [ Material ] which is [ Yield strength ] MPa.

As shown above, the following is the deformation of the structure under the Analysis 2 loading condition. The maximum deformation is [ deformation ] mm.`,
  },
  {
    match: (title) => /analysis\s*3|vertical tension/i.test(title),
    text: `ANALYSIS 3 - Vertical Tension and Compression

Trailer restraint and the force applied as shown in the below image. The applied force is [ 0.5 x 9.81 x ATM ] N as per clause 14.2.1.3.1 of ADR 62/02 i.e., 0.5 x 9.81 x [ ATM ] kg, applied on the coupling holes in the vertical direction (with an equal downward force on the chassis). All hanger holes faces are fixed in all DOF.

As per the result shown in the stress distribution plot, neglecting local stresses, the max stress of [ stress ] MPa was found on the Chassis, which is compared with the yield strength of material [ Material ] which is [ Yield strength ] MPa.

As shown above, the following is the deformation of the structure under the Analysis 3 loading condition. The maximum deformation is [ deformation ] mm.`,
  },
  {
    match: (title) => /analysis\s*4|drawbar dynamic/i.test(title),
    text: `ANALYSIS 4 - Drawbar Dynamic Test

The D-value for the trailer is [ D-value ] kN. The force applied is 0.6 x Coupling D-value = 0.6 x [ D-value ] x 103 = [ force ] N.

D-value for this trailer is calculated as shown:
DC = g . (T x C)/(T + C) (from AS2213.4:2008- 5.1)
Here, T = maximum design total mass in tonnes of the towing vehicle = 2 t
C = mass in tonnes transmitted to the ground by the axle of the centre-axle trailer loaded to its maximum design total mass = [ ATM/1000 ] t
Therefore, DC = 9.81 x (2 x [ C ])/(2 + [ C ]) = [ D-value ] kN

As per result, neglecting local stress the max stress induced in the drawbar of the trailer is [ stress ] MPa, which is lower than the allowable yield limit of [ Yield strength ] MPa. The fatigue limit of 2 million cycles for [ Material ] material as per AS4100-1998, clause 11.6, is 82 MPa. [ verdict ]

As shown above, the following is the deformation of the structure under the Analysis 4 loading condition. The maximum deformation is [ deformation ] mm.`,
  },
  {
    match: (title) => /analysis\s*5|structural strength/i.test(title),
    text: `ANALYSIS 5 - Structural strength of the trailer

For [ ATM ]kg ATM was used for this load case in the chassis. The structural members of the trailer are analyzed with 1G vertical load & 1G Horizontal load applied simultaneously to check the structural integrity of the trailer as per AS 4100-1998.

As per the result shown in the stress distribution plot, neglecting local stresses, the max stress of [ stress ] MPa was found on the Chassis, which is compared with the yield strength of material [ Material ] which is [ Yield strength ] MPa.

As shown above, the following is the deformation of the structure under the Analysis 5 loading condition. The maximum deformation is [ deformation ] mm.`,
  },
  {
    match: (title) => /analysis\s*6|safety chain/i.test(title),
    text: `ANALYSIS 6 - 'Drawbar' Safety Chain Attachment Points

The chain will be fitted on either side of the center line of the drawbar, which satisfies ADR62/02 - 14.4.1. The longitudinal tension of 9.81 x 'ATM' kg is [ force ] N (vertical tension 0.5 x 9.81 x 'ATM' = [ force ] N). As 2 bolt(s) will be supporting the safety chain, the force per bolt is [ force ] N. The plate thickness is 10mm.

The compressive (bearing) stress induced per bolt = longitudinal force per bolt / (thickness x hole clearance) = [ force ] / (10 x 15) = [ stress ] MPa
[ verdict ]`,
  },
  {
    match: (title) => /analysis\s*7|coupling/i.test(title),
    text: `ANALYSIS 7 - Coupling

The pulling force at 1.5G (1.5 x 9.81 x 'ATM' kg) is [ force ] N. As there are 4 bolts, this force per bolt is [ force ] N. The thickness of the coupling plate is 6 mm and the bolt size is M14.

The compressive stress induced per bolt = [ force ] / (Plate thickness x Hole clearance) = [ force ] / (6 x 15) = [ stress ] MPa
[ verdict ]`,
  },
];


function buildDynamicAnalysisHeading(row, number) {
  const suppliedTitles = {
    1: "5.1 ANALYSIS 1 - Longitudinal Tension and Compression",
    2: "5.2 ANALYSIS 2 - Transverse thrust",
    3: "5.3 ANALYSIS 3 - Vertical Tension and Compression",
    4: "5.4 ANALYSIS 4 - Drawbar Dynamic Test",
    5: "5.5 ANALYSIS 5 - Structural strength of the trailer",
    6: "5.6 ANALYSIS 6 - Drawbar Safety Chain Attachment Points ",
    7: "5.7 ANALYSIS 7 - Coupling",
  };
  if (suppliedTitles[number]) return suppliedTitles[number];
  const standard = String(row?.standard || "").trim().replace(/^standard\s*:\s*/i, "");
  const requirement = String(row?.requirement || "").trim().replace(/\r\n/g, "\n");
  const lines = requirement.split("\n").map((line) => line.trim()).filter(Boolean);

  let description = "";
  for (const line of lines) {
    let candidate = line
      .replace(/^\s*(?:clause\s*)?\d+(?:\.\d+)+\s*[:\-–—.)]?\s*/i, "")
      .replace(/^\s*(?:ADR\s*62\/02|AS\s*4100(?:-\d{4})?)\s*[-:–—]?\s*/i, "")
      .replace(/^\s*[-:–—]\s*/, "")
      .trim();
    // keep only the clause title: drop the formula text ("Longitudinal tension (N) = 9.81 x 'ATM' (kg)...")
    candidate = candidate.split(/\s+(?:Longitudinal|Transverse|Vertical)\s+(?:tension|thrust)\b|\s*\(N\)\s*=|\s=\s/i)[0].replace(/^[\s\-–—;,]+|[\s\-–—;,]+$/g, "");
    candidate = candidate.replace(/^\s*[^A-Za-z0-9]*\d+(?:\.\d+)+[^A-Za-z0-9]*/, "");
    if (candidate && !/^(?:standard|selected standard|selected clause requirement)\s*:/i.test(candidate)) {
      description = candidate;
      break;
    }
  }

  if (description) return `5.${number} ANALYSIS ${number} - ${description}`;
  return `5.${number} ANALYSIS ${number}`;
}

function resolveCalculationTemplate(row) {
  const source = `${row?.standard || ""} ${row?.requirement || ""}`.toLowerCase();
  // Keep in step with engine._resolve_calculation_template: clause numbers first, wording as a fallback,
  // and the generic "longitudinal tension" wording last (the safety-chain clause text contains it too).
  const rules = [
    ["a1", /(?<![\d.])14\.2\.1\.1\.1/], ["a2", /(?<![\d.])14\.2\.1\.2\.1/], ["a3", /(?<![\d.])14\.2\.1\.3\.1/],
    ["a4", /(?<![\d.])14\.2\.2\.1/], ["a6", /(?<![\d.])14\.4(?!\d)/],
    ["a4", /drawbar dynamic|d-value/], ["a6", /safety chain/],
    ["a7", /analysis\s*7|coupling attachment|coupling plate|coupling bolts/], ["a5", /as\s*4100|structural strength/],
    ["a1", /longitudinal tension/], ["a2", /transverse thrust/], ["a3", /vertical tension/],
  ];
  return rules.find(([, re]) => re.test(source))?.[0] || "";
}

function getStandardSectionNarrative(section, data = {}, ctx = {}) {
  const title = String(section?.title || "");
  if (section?.dynamicAnalysis) {
    const standard = section.complianceStandard ? `Standard: ${section.complianceStandard}\n\n` : "";
    return `${standard}${section.complianceRequirement || "Add analysis details for this selected compliance clause."}`;
  }
  const text = STANDARD_SECTION_NARRATIVES.find((entry) => entry.match(title))?.text || "";
  if (!text || /^requirements$/i.test(title)) return "";
  const id = section?.id || "";
  const n = /^a(\d)$/.test(id) ? id.slice(1) : "";
  const atm = parseFloat(data.atm);
  const hasAtm = Number.isFinite(atm);
  const fmt = (v, d = 0) => v.toLocaleString("en-US", { maximumFractionDigits: d });
  const T = parseFloat(data.tow_mass || 2);
  const C = hasAtm ? atm / 1000 : null;
  const dc = hasAtm && T ? (9.81 * T * C) / (T + C) : null;
  const map = {
    "ATM": data.atm,
    "Material": Array.isArray(data.materials) && data.materials.length
      ? data.materials.map((item) => item.material).filter(Boolean).join(", ")
      : data.material,
    "Yield strength": data.fy,
    "stress": n && data[`a${n}_stress`],
    "deformation": n && data[`a${n}_def`],
    "Overall length": data.length_mm,
    "Overall width": data.width_mm,
    "Distance coupling to suspension": data.susp_mm,
    "Mesh nodes": data.nodes,
    "Mesh elements": data.elements,
    "1.5 x 9.81 x ATM": hasAtm ? fmt(1.5 * 9.81 * atm) : "",
    "0.5 x 9.81 x ATM": hasAtm ? fmt(0.5 * 9.81 * atm) : "",
    "ATM/1000": hasAtm ? String(C) : "",
    "C": hasAtm ? String(C) : "",
    "D-value": dc ? dc.toFixed(3) : "",
    "Project name": String(data.project_name || "").trim(),
    "Client name": String((ctx.clientKey && data[ctx.clientKey]) || data.client_name || data.client || data.customer || "").trim(),
    "Standards": ctx.standardsText,
    "ADR standards": ctx.adrText,
    "Standards list": ctx.standardsList,
  };
  return text.replace(/\[ ([^\]]+) \]/g, (whole, key) => {
    const v = map[key];
    return v !== undefined && v !== null && String(v).trim() !== "" ? String(v) : whole;
  });
}

// Sections whose wording is sent to the PDF from this template (the backend default has no client / project / standards).
const NARRATIVES_SENT_TO_REPORT = /^$/;

function applyStandardNarratives(data, sections, ctx) {
  const next = { ...data };
  sections.forEach((section) => {
    if (section.dynamicAnalysis || !NARRATIVES_SENT_TO_REPORT.test(String(section.title || ""))) return;
    const key = `body__${section.id}`;
    if (typeof next[key] === "string" && next[key] !== "") return; // the user's own wording always wins
    const text = getStandardSectionNarrative(section, data, ctx);
    if (text) next[key] = text;
  });
  return next;
}


const GLOBAL_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600;700&display=swap');

@keyframes rg-gradient-drift {
  0%, 100% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
}
@keyframes rg-soft-glow {
  0%, 100% { box-shadow: 0 0 0 rgba(248,79,99,0); }
  50% { box-shadow: 0 10px 34px rgba(248,79,99,.08); }
}
@keyframes rg-fade-up {
  from { opacity: 0; transform: translateY(9px); }
  to { opacity: 1; transform: translateY(0); }
}
.rg {
  /* Motion tokens: one family of curves so everything moves the same way (fast start, long soft landing, like iOS). */
  --rg-ease: cubic-bezier(.32,.72,0,1);
  --rg-ease-out: cubic-bezier(.22,1,.36,1);
  --rg-press: cubic-bezier(.3,0,.2,1);
  font-family: 'Poppins', ui-sans-serif, system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  /* Static backdrop. The old 22s background-position loop repainted the whole screen every frame. */
  background-image:
    radial-gradient(ellipse at 12% 0%, rgba(41,111,145,.20), transparent 42%),
    radial-gradient(ellipse at 92% 18%, rgba(248,79,99,.075), transparent 34%),
    linear-gradient(135deg, #0a2744, #0b2d4b 48%, #0a2744);
}
.rg *:focus-visible { outline: 2px solid #f84f63; outline-offset: 2px; }
.rg select { color-scheme: dark; }
/* Only compositor-friendly properties animate; no transition: all. */
.rg button, .rg a, .rg input, .rg textarea, .rg select, .rg summary, .rg [role="button"] {
  transition-property: color, background-color, border-color, box-shadow, opacity, filter, scale;
  transition-duration: .28s;
  transition-timing-function: var(--rg-ease);
}
.rg button:not(:disabled):hover { filter: brightness(1.07); }
/* Press: instant squeeze, slow springy release. Uses the standalone "scale" property so it never fights a transform. */
.rg button:not(:disabled):active { scale: .97; transition-duration: .09s; transition-timing-function: var(--rg-press); }
.rg a:hover { text-decoration-color: rgba(248,79,99,.65); }
/* Tailwind transition utilities share the same curve and a calmer duration (explicit duration-* utilities keep theirs). */
.rg .transition, .rg .transition-all, .rg .transition-colors, .rg .transition-opacity, .rg .transition-transform, .rg .transition-shadow {
  transition-timing-function: var(--rg-ease);
}
.rg .transition:not([class*="duration-"]), .rg .transition-all:not([class*="duration-"]), .rg .transition-colors:not([class*="duration-"]),
.rg .transition-opacity:not([class*="duration-"]), .rg .transition-transform:not([class*="duration-"]), .rg .transition-shadow:not([class*="duration-"]) {
  transition-duration: .28s;
}
.rg .duration-500 { transition-timing-function: var(--rg-ease-out); }
.rg section.rounded-2xl, .rg aside.rounded-2xl {
  background-image: linear-gradient(145deg, rgba(255,255,255,.035), transparent 48%);
  box-shadow: 0 12px 34px rgba(0,0,0,.10);
}
/* Dashboard cards: staggered rise-in ("backwards" fill so the hover lift still works afterwards) and a soft lift on hover. */
@keyframes rg-fade-up {
  from { opacity: 0; transform: translate3d(0, 14px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
.rg .rg-card {
  animation: rg-fade-up .6s var(--rg-ease-out) backwards;
  transition: transform .5s var(--rg-ease), box-shadow .5s var(--rg-ease), border-color .3s var(--rg-ease);
}
.rg .rg-card:nth-child(2) { animation-delay: .04s; } .rg .rg-card:nth-child(3) { animation-delay: .08s; }
.rg .rg-card:nth-child(4) { animation-delay: .12s; } .rg .rg-card:nth-child(5) { animation-delay: .16s; }
.rg .rg-card:nth-child(6) { animation-delay: .2s; } .rg .rg-card:nth-child(n+7) { animation-delay: .24s; }
.rg .rg-card:hover {
  transform: translate3d(0, -4px, 0);
  border-color: rgba(248,79,99,.65);
  box-shadow: 0 16px 36px rgba(0,0,0,.22), 0 0 24px rgba(248,79,99,.08);
}
.rg input:focus, .rg textarea:focus, .rg select:focus {
  box-shadow: 0 0 0 3px rgba(248,79,99,.12);
}
/* Scrolling areas feel native: momentum, no rubber-banding into the page behind. */
.rg { -webkit-overflow-scrolling: touch; }
.rg [class*="overflow-y-auto"], .rg [class*="overflow-auto"] { overscroll-behavior: contain; }
@media (prefers-reduced-motion: reduce) {
  .rg, .rg *, .rg *::before, .rg *::after {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}
`;

const LABEL = "mb-1.5 block text-xs font-medium text-[#b9d0d8]";
const INPUT =
  "w-full min-w-0 rounded-md border border-[#2f5b75] bg-[#16415f] px-3.5 py-3 text-sm text-white placeholder:text-[#8fa9b5] outline-none transition focus:border-[#f84f63] focus:ring-2 focus:ring-[#f84f63]/25 disabled:opacity-60 read-only:opacity-75";
const CARD = "rounded-2xl border border-[#2a5068] bg-[#0e3250] p-5 sm:p-7";
const INSET = "rounded-xl border border-[#2f5b75]/50 bg-[#0a2744]/70 p-4";
const EYEBROW = "text-sm font-medium text-[#f84f63]";

function messageFor(response) {
  return response
    .json()
    .then((body) => body.detail || body.message || "Request failed.")
    .catch(() => "Request failed.");
}

function Shell({ children }) {
  return (
    <div className="rg min-h-screen bg-[#0a2744] text-[#f3f8f7]">
      <style>{GLOBAL_CSS}</style>
      {children}
    </div>
  );
}

function ActionButton({ children, variant = "primary", className = "", ...props }) {
  const styles = {
    primary: "bg-[#f84f63] text-[#0a1f36] hover:bg-[#ff667a]",
    secondary: "border border-[#2f5b75] bg-[#16415f] text-[#f3f8f7] hover:bg-[#1c4d6f]",
    ghost: "border border-[#2f5b75] bg-transparent text-[#c6dce2] hover:bg-white/5",
  };
  return (
    <button
      className={`inline-flex items-center justify-center rounded-md px-5 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

function Labeled({ label, className = "", children }) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className={LABEL}>{label}</span>
      {children}
    </label>
  );
}

function Field({ field, value, onChange, readOnly = false }) {
  const label = `${field.label}${field.unit ? ` (${field.unit})` : ""}`;
  if (field.type === "textarea") {
    return (
      <Labeled label={label} className={field.id === "applicant_address" ? "col-span-full" : ""}>
        <textarea
          className={`${INPUT} min-h-28 resize-y`}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.id === "applicant_address" ? "Enter the applicant's address" : undefined}
          readOnly={readOnly}
        />
      </Labeled>
    );
  }
  if (field.type === "select") {
    return (
      <Labeled label={label}>
        <select className={INPUT} value={value ?? ""} onChange={(e) => onChange(e.target.value)} disabled={readOnly}>
          {field.opts.map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
      </Labeled>
    );
  }
  return (
    <Labeled label={label}>
      <input
        className={INPUT}
        type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
        step={field.type === "number" ? "any" : undefined}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        readOnly={readOnly || field.id === "date"}
      />
    </Labeled>
  );
}

/* ------------------------------------------------------------------ */
/*  Login / sign up                                                    */
/* ------------------------------------------------------------------ */

const AUTH_INPUT =
  "w-full rounded-md border border-[#2f5b75] bg-[#16415f] px-5 py-4 text-base text-white placeholder:text-[#c8dfe1] outline-none transition focus:border-[#f84f63] focus:ring-2 focus:ring-[#f84f63]/25";
const AUTH_LABEL = "mb-2 block text-sm font-medium text-[#f84f63]";

function LoginScreen({ authMode, setAuthMode, authForm, setAuthForm, submit, status, busy, onForgot }) {
  const signup = authMode === "signup";
  const [show, setShow] = useState(false);
  const set = (key) => (event) => setAuthForm((form) => ({ ...form, [key]: event.target.value }));

  return (
    <Shell>
      <main className="grid min-h-screen lg:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)] lg:gap-6 lg:p-6 xl:p-9">
        {/* Left: form */}
        <section className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-[7%] lg:py-8">
          <div className="mx-auto w-full max-w-[480px] lg:mx-0 lg:max-w-[520px]">
            {/* compact brand shown only when the right panel is hidden */}
            <div className="mb-10 flex items-center gap-3 lg:hidden">
              <img src="/csa_logo.webp" alt="CSA Engineering" className="h-12 w-auto object-contain" />
              <span className="border-l border-[#2f5b75] pl-3 text-lg font-semibold">ReportGenix</span>
            </div>

            <h1 className="text-3xl font-normal tracking-tight sm:text-4xl xl:text-[2.6rem] xl:leading-tight">
              {signup ? "Create your account" : "Login to your account"}
            </h1>

            <div className="mt-8 grid grid-cols-2 rounded-md bg-[#16405c] p-1.5 text-center text-base font-medium sm:mt-10" role="tablist">
              {[["login", "Login"], ["signup", "Sign up"]].map(([mode, text]) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={authMode === mode}
                  onClick={() => setAuthMode(mode)}
                  className={`rounded px-3 py-3 transition ${authMode === mode ? "bg-[#f84f63] font-semibold text-[#0a1f36]" : "text-[#e6f1f0] hover:bg-white/5"}`}
                >
                  {text}
                </button>
              ))}
            </div>

            <h2 className="mt-12 text-3xl font-normal sm:text-4xl">{signup ? "Get started" : "Welcome back"}</h2>
            <p className="mt-2 text-sm text-[#a9c1ca]">{signup ? "Enter your details to create an account." : "Enter your details to log in."}</p>

            <form className="mt-9 space-y-6" onSubmit={submit} autoComplete="off">
              {signup && (
                <label className="block">
                  <span className={AUTH_LABEL}>Full name *</span>
                  <input required value={authForm.full_name} onChange={set("full_name")} className={AUTH_INPUT} placeholder="Your full name" autoComplete="name" />
                </label>
              )}
              <label className="block">
                <span className={AUTH_LABEL}>Email address *</span>
                <input required type="email" autoComplete="off" value={authForm.email} onChange={set("email")} className={AUTH_INPUT} placeholder="you@example.com" />
              </label>
              <label className="block">
                <span className={AUTH_LABEL}>Password *</span>
                <div className="relative">
                  <input
                    required
                    minLength={8}
                    type={show ? "text" : "password"}
                    autoComplete="new-password"
                    value={authForm.password}
                    onChange={set("password")}
                    className={`${AUTH_INPUT} pr-20`}
                    placeholder="Enter your password"
                  />
                  <button
                    type="button"
                    onClick={() => setShow((value) => !value)}
                    className="absolute inset-y-0 right-4 text-sm font-medium text-[#f84f63] hover:text-[#ff8393]"
                    aria-label={show ? "Hide password" : "Show password"}
                  >
                    {show ? "Hide" : "Show"}
                  </button>
                </div>
              </label>

              {!signup && (
                <div className="-mt-2 text-right">
                  <button type="button" onClick={onForgot} className="text-sm text-[#c9dede] hover:text-white">
                    Forgot password?
                  </button>
                </div>
              )}

              {status && <p role="alert" className="text-sm text-[#ff8e9c]">{status}</p>}

              <ActionButton type="submit" disabled={busy === "auth"} className="w-full py-4 text-lg">
                {busy === "auth" ? "Please wait…" : signup ? "Create account" : "Log in"}
              </ActionButton>
            </form>
          </div>
        </section>

        {/* Right: brand panel */}
        <aside className="relative hidden min-h-[640px] overflow-hidden rounded-[28px] bg-[#16405c] lg:block">
          <div className="relative z-10 px-10 pt-9 xl:px-14 xl:pt-11">
            <img src="/csa_logo.webp" alt="CSA Engineering" className="h-16 w-auto object-contain xl:h-20" />
            <h2 className="mt-14 text-[clamp(3.2rem,6.2vw,7rem)] font-semibold leading-none tracking-tight text-[#f3f8f7]">ReportGenix</h2>
            <div className="mt-5 flex items-center gap-2 xl:text-xl"><p className="text-lg font-light text-[#a9ccc9] flex items-center gap-2">Reimagining technical reporting with generative AI</p><img src="/ai (3).png" alt="AI" className="h-9 w-auto opacity-80" /></div>
          </div>
          <img
            src="/fea-trailer.webp"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-0 h-[62%] w-full select-none object-cover object-left-top"
          />
        </aside>
      </main>
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/*  Material library                                                   */
/* ------------------------------------------------------------------ */


// Report materials (data.materials rows, mirrored into the legacy root fields) shared by the
// material editor and the template's right-click Materials menu.
const newMaterialId = () => (typeof crypto !== "undefined" && crypto.randomUUID
  ? crypto.randomUUID()
  : `material-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
const materialRows = (data) => (Array.isArray(data.materials)
  ? data.materials
  : data.material
    ? [{ id: "legacy-material", mode: "library", selectedId: "", material: data.material, fu: data.fu ?? "", fy: data.fy ?? "",
        young: data.young ?? "", nu: data.nu ?? "", rho: data.rho ?? "", meta: { material_type: "", category: "steel", source_standard_id: "", notes: "" } }]
    : []);
const withMaterialRows = (current, next) => {
  const first = next[0] || {};
  // Keep legacy root fields populated so existing templates, placeholders and older backend code still work.
  return { ...current, materials: next, material: first.material || "", fu: first.fu ?? "", fy: first.fy ?? "",
    young: first.young ?? "", nu: first.nu ?? "", rho: first.rho ?? "" };
};
const libraryMaterialFields = (entry) => ({
  mode: "library", selectedId: entry.id, material: entry.grade || "", fu: entry.tensile_mpa ?? "", fy: entry.yield_mpa ?? "",
  young: entry.youngs_modulus_gpa ?? "", nu: entry.poisson_ratio ?? "", rho: entry.density_kg_m3 ?? "",
  meta: { material_type: entry.material_type || "", category: entry.category || "steel", source_standard_id: entry.source_standard_id || "", notes: entry.notes || "" },
});

/* Searchable dropdown with a scrollable list (used for the material and standard libraries). */
function SearchSelect({ value, options, placeholder = "Select", onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const boxRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const current = options.find((o) => String(o.value) === String(value ?? ""));
  const needle = q.trim().toLowerCase();
  const shown = needle ? options.filter((o) => o.label.toLowerCase().includes(needle)) : options;
  const pick = (v) => { onChange(v); setOpen(false); setQ(""); };
  return (
    <div ref={boxRef} className="relative">
      <button type="button" className={`${INPUT} flex w-full items-center justify-between gap-2 text-left`} onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open}>
        <span className={`truncate ${current ? "" : "text-[#8fa9b5]"}`}>{current ? current.label : placeholder}</span>
        <span aria-hidden="true" className="text-xs">▾</span>
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full min-w-[220px] rounded-lg border border-[#2f5b75] bg-[#0e3250] shadow-xl">
          <div className="p-2">
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className={`${INPUT} w-full`}
              onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); if (e.key === "Enter") { e.preventDefault(); if (shown[0]) pick(String(shown[0].value)); } }} />
          </div>
          <ul role="listbox" className="max-h-64 overflow-y-auto overscroll-contain pb-1">
            <li><button type="button" className="w-full px-3 py-1.5 text-left text-sm text-[#8fa9b5] hover:bg-[#16415f]" onClick={() => pick("")}>{placeholder}</button></li>
            {shown.map((o) => (
              <li key={o.value}>
                <button type="button" role="option" aria-selected={String(o.value) === String(value ?? "")}
                  className={`w-full px-3 py-1.5 text-left text-sm text-[#e8f2f2] hover:bg-[#16415f] ${String(o.value) === String(value ?? "") ? "bg-[#16415f]" : ""}`} onClick={() => pick(String(o.value))}>{o.label}</button>
              </li>
            ))}
            {!shown.length && <li className="px-3 py-2 text-sm text-[#8fa9b5]">No matches</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function MaterialEditor({ catalog = [], data, setData, status }) {
  const fields = [
    { id: "material", label: "Material", type: "text" },
    { id: "fu", label: "Tensile strength", unit: "MPa", type: "number" },
    { id: "fy", label: "Yield strength", unit: "MPa", type: "number" },
    { id: "young", label: "Young's modulus", unit: "GPa", type: "number" },
    { id: "nu", label: "Poisson's ratio", type: "number" },
    { id: "rho", label: "Density", unit: "kg/m3", type: "number" },
  ];

  // Read the new multi-material structure, while migrating older reports
  // that only stored material/fu/fy/young/nu/rho at the root of data.
  const materials = Array.isArray(data.materials)
    ? data.materials
    : data.material
      ? [{
          id: "legacy-material",
          mode: "library",
          selectedId: "",
          material: data.material,
          fu: data.fu ?? "",
          fy: data.fy ?? "",
          young: data.young ?? "",
          nu: data.nu ?? "",
          rho: data.rho ?? "",
          meta: {
            material_type: "",
            category: "steel",
            source_standard_id: "",
            notes: "",
          },
        }]
      : [];

  const syncMaterials = (next) => {
    const first = next[0] || {};
    setData((current) => ({
      ...current,
      materials: next,
      // Keep legacy root fields populated so existing report templates,
      // narrative placeholders and older backend code continue to work.
      material: first.material || "",
      fu: first.fu ?? "",
      fy: first.fy ?? "",
      young: first.young ?? "",
      nu: first.nu ?? "",
      rho: first.rho ?? "",
    }));
  };

  const updateMaterial = (id, patch) => {
    syncMaterials(materials.map((item) =>
      String(item.id) === String(id) ? { ...item, ...patch } : item
    ));
  };

  const addMaterial = () => {
    const id = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `material-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    syncMaterials([
      ...materials,
      {
        id,
        mode: "library",
        selectedId: "",
        material: "",
        fu: "",
        fy: "",
        young: "",
        nu: "",
        rho: "",
        meta: {
          material_type: "",
          category: "steel",
          source_standard_id: "",
          notes: "",
        },
      },
    ]);
  };

  const removeMaterial = (id) => {
    syncMaterials(materials.filter((item) => String(item.id) !== String(id)));
  };

  const applyLibraryMaterial = (id, materialId) => {
    const material = catalog.find(
      (entry) => String(entry.id) === String(materialId)
    );
    if (!material) {
      updateMaterial(id, { selectedId: "" });
      return;
    }

    updateMaterial(id, {
      mode: "library",
      selectedId: material.id,
      material: material.grade || "",
      fu: material.tensile_mpa ?? "",
      fy: material.yield_mpa ?? "",
      young: material.youngs_modulus_gpa ?? "",
      nu: material.poisson_ratio ?? "",
      rho: material.density_kg_m3 ?? "",
      meta: {
        material_type: material.material_type || "",
        category: material.category || "steel",
        source_standard_id: material.source_standard_id || "",
        notes: material.notes || "",
      },
    });
  };

  return (
    <section className={CARD}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className={EYEBROW}>Material library</p>
          <h2 className="mt-1 text-xl font-semibold text-white">
            Mechanical properties
          </h2>
          <p className="mt-1 text-xs text-[#9fb9c4]">
            Add multiple material grades and maintain their properties separately.
          </p>
        </div>
        <span className="rounded-full border border-[#77c2bd]/30 bg-[#77c2bd]/10 px-3 py-1 text-xs text-[#bde1dc]">
          Database linked
        </span>
      </div>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-[#c9dfe3]">
          Materials ({materials.length})
        </p>
        <button
          type="button"
          onClick={addMaterial}
          className="rounded-lg bg-[#f84f63] px-4 py-2.5 text-sm font-semibold text-[#0a1f36] hover:bg-[#ff667a]"
        >
          + Add Material
        </button>
      </div>

      {materials.length === 0 ? (
        <div className={`${INSET} py-10 text-center`}>
          <p className="text-sm text-[#b9d0d8]">No materials added yet.</p>
          <p className="mt-1 text-xs text-[#8fa9b5]">
            Add your first material to get started.
          </p>
          <button
            type="button"
            onClick={addMaterial}
            className="mt-4 rounded-lg bg-[#f84f63] px-5 py-2.5 text-sm font-semibold text-[#0a1f36]"
          >
            Add First Material
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {materials.map((item, index) => {
            const isManual = item.mode === "manual";
            const selectedCatalogItem = catalog.find(
              (entry) => String(entry.id) === String(item.selectedId)
            );

            return (
              <div key={item.id} className={`${INSET} relative`}>
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#f84f63]">
                      MATERIAL {index + 1}
                    </p>
                    <h3 className="mt-1 truncate text-base font-semibold text-white">
                      {item.material || `Material ${index + 1}`}
                    </h3>
                    {item.meta?.material_type && (
                      <p className="mt-1 text-xs text-[#9fb9c4]">
                        {item.meta.material_type}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeMaterial(item.id)}
                    className="rounded-md border border-red-400/30 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-400/10"
                    aria-label={`Remove material ${index + 1}`}
                  >
                    Remove
                  </button>
                </div>

                <div className="mb-5 grid gap-4 sm:grid-cols-2">
                  <Labeled label="Material source">
                    <select
                      className={INPUT}
                      value={isManual ? "manual" : "library"}
                      onChange={(event) => updateMaterial(item.id, {
                        mode: event.target.value,
                        ...(event.target.value === "library"
                          ? { selectedId: "" }
                          : {}),
                      })}
                    >
                      <option value="library">Material Library</option>
                      <option value="manual">Manual / Edit</option>
                    </select>
                  </Labeled>

                  {!isManual && (
                    <Labeled label="Select material grade">
                      <SearchSelect
                        value={item.selectedId ?? ""}
                        placeholder="Select a material"
                        options={catalog.map((entry) => ({ value: String(entry.id), label: `${entry.grade} — ${entry.material_type}` }))}
                        onChange={(v) => applyLibraryMaterial(item.id, v)}
                      />
                    </Labeled>
                  )}
                </div>

                {isManual && (
                  <div className={`${CARD} mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3`}>
                    <Labeled label="Material type *">
                      <input
                        className={INPUT}
                        value={item.meta?.material_type || ""}
                        onChange={(event) => updateMaterial(item.id, {
                          meta: {
                            ...item.meta,
                            material_type: event.target.value,
                          },
                        })}
                        placeholder="e.g. Structural steel"
                      />
                    </Labeled>

                    <Labeled label="Category">
                      <select
                        className={INPUT}
                        value={item.meta?.category || "steel"}
                        onChange={(event) => updateMaterial(item.id, {
                          meta: {
                            ...item.meta,
                            category: event.target.value,
                          },
                        })}
                      >
                        <option value="steel">Steel</option>
                        <option value="weld_metal">Weld metal</option>
                        <option value="bolt">Bolt</option>
                      </select>
                    </Labeled>

                    <Labeled label="Source standard ID">
                      <input
                        type="number"
                        className={INPUT}
                        value={item.meta?.source_standard_id ?? ""}
                        onChange={(event) => updateMaterial(item.id, {
                          meta: {
                            ...item.meta,
                            source_standard_id: event.target.value,
                          },
                        })}
                        placeholder="Optional"
                      />
                    </Labeled>

                    <Labeled label="Notes" className="sm:col-span-2 lg:col-span-3">
                      <input
                        className={INPUT}
                        value={item.meta?.notes || ""}
                        onChange={(event) => updateMaterial(item.id, {
                          meta: {
                            ...item.meta,
                            notes: event.target.value,
                          },
                        })}
                        placeholder="Optional material notes"
                      />
                    </Labeled>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {fields.map((field) => (
                    <Field
                      key={field.id}
                      field={field}
                      value={item[field.id] ?? ""}
                      readOnly={!isManual && field.id !== "material"}
                      onChange={(value) => updateMaterial(item.id, {
                        [field.id]: value,
                      })}
                    />
                  ))}
                </div>

                <p className="mt-4 text-xs text-[#9bc8c6]">
                  {isManual
                    ? "Manual material properties are saved to the material library when the required fields are complete."
                    : selectedCatalogItem
                      ? `${selectedCatalogItem.notes || selectedCatalogItem.material_type || "Material"} loaded from the library.`
                      : item.material
                        ? "This material is retained from a saved report."
                        : "Select a grade to populate its mechanical properties."}
                </p>
              </div>
            );
          })}
        </div>
      )}

      {status?.text && (
        <p className={`mt-4 text-xs ${status.error ? "text-[#ff8e9c]" : "text-[#9bc8c6]"}`}>
          {status.text}
        </p>
      )}
    </section>
  );
}

function ClausePicker({ clauses, selectedIds, disabled, onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const searchRef = useRef(null);

  const ids = new Set(selectedIds.map(String));
  const term = q.trim().toLowerCase();
  const shown = term
    ? clauses.filter((c) => `${c.clause_no || ""} ${c.title || ""}`.toLowerCase().includes(term))
    : clauses;
  const shownOn = shown.filter((c) => ids.has(String(c.id))).length;
  const allState = shownOn === 0 ? false : shownOn === shown.length ? "all" : "some";

  /* position the panel against the trigger; wider than the trigger, never off-screen, flips up if needed */
  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const width = Math.min(Math.max(r.width, 380), vw - 24);
    const left = Math.max(12, Math.min(r.left, vw - width - 12));
    const below = vh - r.bottom - 12, above = r.top - 12;
    const up = below < 360 && above > below;
    const maxH = Math.max(240, Math.min(up ? above : below, 460));
    setPos({ left, width, maxH, ...(up ? { bottom: vh - r.top + 6 } : { top: r.bottom + 6 }) });
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, place]);

  useEffect(() => {
    if (!open) { setQ(""); return undefined; }
    const t = setTimeout(() => searchRef.current?.focus(), 0);
    const onDown = (e) => {
      if (triggerRef.current?.contains(e.target) || panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { clearTimeout(t); document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const emit = (set) => onChange(clauses.filter((c) => set.has(String(c.id))).map((c) => c.id));
  const toggle = (id) => {
    const next = new Set(ids);
    next.has(String(id)) ? next.delete(String(id)) : next.add(String(id));
    emit(next);
  };
  /* works on the filtered list, so "Select all" while searching only selects the matches */
  const toggleShown = () => {
    const next = new Set(ids);
    if (allState === "all") shown.forEach((c) => next.delete(String(c.id)));
    else shown.forEach((c) => next.add(String(c.id)));
    emit(next);
  };

  const allOn = clauses.length > 0 && clauses.every((c) => ids.has(String(c.id)));
  const summary = ids.size === 0
    ? "Select clauses"
    : allOn ? `All ${clauses.length} clauses selected`
    : `${ids.size} of ${clauses.length} clauses selected`;

  const Box = ({ state }) => (
    <span
      aria-hidden="true"
      className={`grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] border transition ${
        state ? "border-[#f84f63] bg-[#f84f63] text-[#0a1f36]" : "border-[#4d7690] bg-[#16415f] text-transparent"
      }`}
    >
      <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
        {state === "some" ? <path d="M6 12h12" /> : <path d="M5 12.5l4.5 4.5L19 7.5" />}
      </svg>
    </span>
  );

  const panel = open && pos && typeof document !== "undefined" ? createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Select clauses"
      className="fixed z-[130] flex flex-col overflow-hidden rounded-2xl border border-[#2f5b75] bg-[#0e3250] text-white shadow-[0_18px_50px_rgba(0,0,0,.5)]"
      style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH, fontFamily: "'Poppins', ui-sans-serif, system-ui, sans-serif" }}
    >
      {/* search */}
      <div className="shrink-0 border-b border-[#2a5068]/60 p-2.5">
        <div className="flex h-10 items-center gap-2 rounded-lg border border-[#2f5b75] bg-[#0a2744] px-3 text-[#8fa9b5] focus-within:border-[#f84f63]">
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="6" /><path d="M20 20l-4-4" />
          </svg>
          <input
            ref={searchRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search clauses"
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-[#8fa9b5]"
          />
          {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="text-lg leading-none hover:text-white">×</button> : null}
        </div>
      </div>

      {/* select all + counter */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#2a5068]/60 px-3.5 py-2.5">
        <button type="button" onClick={toggleShown} disabled={!shown.length} className="flex items-center gap-2.5 text-sm font-semibold text-white disabled:opacity-40">
          <Box state={allState} />
          {term ? `Select ${shown.length} match${shown.length === 1 ? "" : "es"}` : "Select all clauses"}
        </button>
        <div className="flex items-center gap-2.5 text-xs text-[#9bbcc0]">
          <span>{ids.size} / {clauses.length}</span>
          {ids.size > 0 ? (
            <button type="button" onClick={() => onChange([])} className="font-bold uppercase text-[#f84f63] hover:underline">Clear</button>
          ) : null}
        </div>
      </div>

      {/* list */}
      <ul
        role="listbox"
        aria-multiselectable="true"
        className="min-h-0 flex-1 overflow-y-auto p-1.5 [scrollbar-color:#3a6a86_transparent] [scrollbar-gutter:stable] [scrollbar-width:thin]"
      >
        {shown.length === 0 && <li className="px-3 py-8 text-center text-xs text-[#9bbcc0]">No clauses match â€œ{q}â€�.</li>}
        {shown.map((c) => {
          const on = ids.has(String(c.id));
          return (
            <li key={c.id} role="option" aria-selected={on}>
              <button
                type="button"
                onClick={() => toggle(c.id)}
                title={`${c.clause_no ? `${c.clause_no} — ` : ""}${c.title || ""}`}
                className={`flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left transition ${on ? "bg-[#f84f63]/10" : "hover:bg-white/5"}`}
              >
                <span className="mt-0.5"><Box state={on ? "all" : false} /></span>
                {c.clause_no ? (
                  <span className="mt-0.5 shrink-0 rounded-md bg-[#16415f] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#8ed0c9]">{c.clause_no}</span>
                ) : null}
                <span
                  className="min-w-0 flex-1 text-[13px] leading-5 text-[#d7e9ec]"
                  style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" }}
                >
                  {c.title}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {/* footer */}
      <div className="flex shrink-0 items-center justify-between border-t border-[#2a5068]/60 p-2.5">
        <span className="pl-1 text-[11px] text-[#9bbcc0]">{ids.size === 0 ? "Nothing selected" : `${ids.size} selected`}</span>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md bg-[#f84f63] px-4 py-1.5 text-xs font-bold text-[#0a1f36] hover:bg-[#ff667a]">Done</button>
      </div>
    </div>,
    document.body
  ) : null;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${INPUT} flex items-center justify-between gap-2 text-left ${open ? "!border-[#f84f63] ring-2 ring-[#f84f63]/25" : ""} ${ids.size ? "" : "!text-[#8fa9b5]"}`}
      >
        <span className="truncate">{summary}</span>
        <svg viewBox="0 0 24 24" className={`h-4 w-4 shrink-0 text-[#9bbcc0] transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {panel}
    </div>
  );
}
/* ------------------------------------------------------------------ */
/*  Summary of compliance                                              */
/* ------------------------------------------------------------------ */

const DEFAULT_COMPLIANCE_ROWS = [
  {
    standard: "ADR 62/02 –14.2.1.1.1\nStatic Design Load",
    requirement: "Longitudinal Tension and Compression For trailers up to 23.5 tons ‘ATM’, (N) 1.5 x 9.81 x ‘ATM’ (kg)",
    manual: { code: "ADR 62/02", edition_year: "2007", standard_title: "Static Design Load", clause_no: "14.2.1.1.1", clause_title: "Longitudinal Tension and Compression", requirement_text: "For trailers up to 23.5 tons ‘ATM’, (N) 1.5 x 9.81 x ‘ATM’ (kg)" },
  },
  {
    standard: "ADR 62/02 –14.2.1.2.1\nStatic Design Load",
    requirement: "Transverse Thrust For trailers up to 4.5 tons ‘ATM’, (N) 0.5 x 9.81 x ‘ATM’ (kg).",
    manual: { code: "ADR 62/02", edition_year: "2007", standard_title: "Static Design Load", clause_no: "14.2.1.2.1", clause_title: "Transverse Thrust", requirement_text: "For trailers up to 4.5 tons ‘ATM’, (N) 0.5 x 9.81 x ‘ATM’ (kg)." },
  },
  {
    standard: "ADR 62/02 –14.2.1.3.1\nStatic Design Load",
    requirement: "Vertical Tension and Compression For trailers up to 4.5 tons ‘ATM’, (N) 0.5 x 9.81 x ‘ATM’ (kg).",
    manual: { code: "ADR 62/02", edition_year: "2007", standard_title: "Static Design Load", clause_no: "14.2.1.3.1", clause_title: "Vertical Tension and Compression", requirement_text: "For trailers up to 4.5 tons ‘ATM’, (N) 0.5 x 9.81 x ‘ATM’ (kg)." },
  },
  {
    standard: "ADR 62/02 –14.2.2.2\nStatic Design Load",
    requirement: "‘Drawbars’– Dynamic Testing ‘Drawbars’ for trailers over 3.5 ATM,\nHorizontal oscillating force - 0.6 x ‘Coupling’ ‘D-value’ (kN)\nVertical Alternating force - 0.6 x ‘Coupling’ ‘V-value’ (kN) asynchronously for at least 2 million cycles.",
    manual: { code: "ADR 62/02", edition_year: "2007", standard_title: "Static Design Load", clause_no: "14.2.2.2", clause_title: "‘Drawbars’– Dynamic Testing ‘Drawbars’ for trailers over 3.5 ATM", requirement_text: "Horizontal oscillating force - 0.6 x ‘Coupling’ ‘D-value’ (kN)\nVertical Alternating force - 0.6 x ‘Coupling’ ‘V-value’ (kN) asynchronously for at least 2 million cycles." },
  },
  {
    standard: "AS 4100-2020",
    requirement: "The structural strength of the trailer apart from ADR62/02",
    manual: { code: "AS 4100-2020", edition_year: "2020", standard_title: "", clause_no: "", clause_title: "The structural strength of the trailer apart from ADR62/02", requirement_text: "" },
  },
  {
    standard: "ADR 62/02 – 14.4",
    requirement: "‘Drawbar’ Safety Chain Attachment Points Longitudinal tension (N) = 9.81 x ‘ATM’ (kg); and vertical tension (N) = 0.5 x 9.81 x ‘ATM’ (kg).",
    manual: { code: "ADR 62/02", edition_year: "2007", standard_title: "", clause_no: "14.4", clause_title: "‘Drawbar’ Safety Chain Attachment Points", requirement_text: "Longitudinal tension (N) = 9.81 x ‘ATM’ (kg); and vertical tension (N) = 0.5 x 9.81 x ‘ATM’ (kg)." },
  },
  {
    standard: "AS 4100-2020",
    requirement: "Coupling attachment points– Coupling plate bolt holes strength",
    manual: { code: "AS 4100-2020", edition_year: "2020", standard_title: "", clause_no: "", clause_title: "Coupling attachment points– Coupling plate bolt holes strength", requirement_text: "" },
  },
];

const createDefaultComplianceRows = () => DEFAULT_COMPLIANCE_ROWS.map((row) => ({
  id: newId(), source: "manual", conformity: "Full Compliant",
  standard: row.standard, requirement: row.requirement, manual: { ...row.manual },
}));

const COMPLIANCE_COLORS = {
  "full compliant": "#32CD32",
  "partial compliant": "#FFD700",
  "client scope": "#4A90E2",
  "full compliance": "#32CD32",
  "partial compliance": "#FFD700",
};

const normalizeComplianceRows = (rows) => {
  if (!Array.isArray(rows) || !rows.some((row) => String(row.standard || row.requirement || "").trim() || row.picked?.length)) {
    return createDefaultComplianceRows();
  }
  return rows.map((row) => ({
    ...row,
    conformity: row.conformity === "Full Compliance" ? "Full Compliant"
      : row.conformity === "Partial Compliance" ? "Partial Compliant" : row.conformity || "Full Compliant",
  }));
};

const hasCustomComplianceRows = (rows) => rows.length > 0 && (
  rows.length !== DEFAULT_COMPLIANCE_ROWS.length || rows.some((row, index) => {
    const base = DEFAULT_COMPLIANCE_ROWS[index];
    return !base || row.standard !== base.standard || row.requirement !== base.requirement || row.conformity !== "Full Compliant";
  })
);

const newComplianceRow = () => ({
  id: newId(), source: "library", conformity: "Full Compliant",
  standardId: "", clauseId: "", clauses: [], standard: "", requirement: "",
  manual: { code: "", edition_year: "", standard_title: "", clause_no: "", clause_title: "", requirement_text: "" },
});

const insertComplianceRowAfter = (rows, insertedRow, afterIndex) => {
  if (!Number.isInteger(afterIndex) || afterIndex < 0) return [...rows, insertedRow];
  const target = afterIndex + 1;
  const next = [];
  let offset = 0;
  let inserted = false;
  for (const row of rows) {
    const picked = row.picked || [];
    const count = picked.length || (row.standard || row.requirement ? 1 : 0);
    if (!count) { next.push(row); continue; }
    if (!inserted && target === offset) {
      next.push(insertedRow);
      inserted = true;
    }
    if (picked.length && target > offset && target < offset + count) {
      const splitAt = target - offset;
      const left = picked.slice(0, splitAt), right = picked.slice(splitAt);
      next.push({ ...row, picked: left, clauseIds: left.map((item) => item.id) }, insertedRow,
        { ...row, id: newId(), picked: right, clauseIds: right.map((item) => item.id) });
      inserted = true;
      offset += count;
      continue;
    }
    next.push(row);
    offset += count;
    if (!inserted && target === offset) {
      next.push(insertedRow);
      inserted = true;
    }
  }
  if (!inserted) next.push(insertedRow);
  return next;
};

function ComplianceEditor({ rows, setRows, catalog, request }) {
  const manualTimers = useRef({});
  const [editingRows, setEditingRows] = useState(() => new Set());
  const [newRowIds, setNewRowIds] = useState(() => new Set());

  const addRow = () => {
    const row = newComplianceRow();
    setNewRowIds((current) => new Set([...current, row.id]));
    setEditingRows((current) => new Set([...current, row.id]));
    setRows((current) => [...current, row]);
  };

  const update = (id, patch) => setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  const selectStandard = async (row, standardId) => {
    update(row.id, { standardId, clauseId: "", clauseIds: [], picked: [], clauses: [], standard: "", requirement: "", error: "" });
    if (!standardId) return;
    try {
      const response = await request(`/api/standards/${standardId}/clauses`);
      const result = await response.json();
      update(row.id, { clauses: result.clauses || [] });
    } catch (error) {
      update(row.id, { error: error.message });
    }
  }

  const pickClauses = (row, clauseIds) => {
    const code = catalog.find((item) => String(item.id) === String(row.standardId))?.code || "";
    const set = new Set(clauseIds.map(String));
    const picked = row.clauses
      .filter((c) => set.has(String(c.id)))
      .map((c) => ({
        id: c.id,
        standard: c.summary_standard || `${code} - ${c.clause_no}`,
        requirement: c.summary_requirement || [c.title, c.requirement_text].filter(Boolean).join("\n"),
      }));
    update(row.id, { clauseIds, clauseId: "", picked, standard: "", requirement: "" });
  };

  const saveManual = async (rowId, manual) => {
    try {
      update(rowId, { saveStatus: "Saving to standards library…", saveError: false });
      const response = await request("/api/standards/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(manual),
      });
      const payload = await response.json();
      const standardRef = payload.clause.summary_standard || [manual.code, manual.clause_no].filter(Boolean).join(" - ");
      update(rowId, {
        standardId: payload.standard.id,
        clauseId: payload.clause.id,
        standard: [standardRef, manual.standard_title].filter(Boolean).join("\n"),
        requirement: payload.clause.summary_requirement || [manual.clause_title, manual.requirement_text].filter(Boolean).join("\n"),
        saveStatus: "Saved to the standards library.",
      });
    } catch (error) {
      update(rowId, { saveStatus: error.message, saveError: true });
    }
  };

  const manualUpdate = (row, key, value) => {
    const manual = { ...row.manual, [key]: value };
    const standardRef = [manual.code && manual.clause_no ? `${manual.code} - ${manual.clause_no}` : manual.code || manual.clause_no, manual.standard_title]
      .filter(Boolean).join("\n");
    update(row.id, {
      manual,
      standard: standardRef,
      requirement: [manual.clause_title, manual.requirement_text].filter(Boolean).join("\n"),
      saveStatus: "Complete code, edition, standard title, clause number and clause title to save.",
      saveError: false,
    });
    window.clearTimeout(manualTimers.current[row.id]);
    if (manual.code && manual.edition_year && manual.standard_title && manual.clause_no && manual.clause_title) {
      manualTimers.current[row.id] = window.setTimeout(() => saveManual(row.id, manual), 850);
    }
  };

  const removeRow = (id) => {
    window.clearTimeout(manualTimers.current[id]);
    setEditingRows((current) => { const next = new Set(current); next.delete(id); return next; });
    setNewRowIds((current) => { const next = new Set(current); next.delete(id); return next; });
    setRows((current) => current.filter((item) => item.id !== id));
  };

  return (
    <section className={CARD}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className={EYEBROW}>Compliance library</p>
          <h2 className="mt-1 text-xl font-semibold text-white">Summary of compliance</h2>
        </div>
        <ActionButton onClick={addRow} className="w-full sm:w-auto">+ Add standard</ActionButton>
      </div>
      <p className="mb-5 text-sm text-[#b3ced0]">Standards are shown as compact descriptions. Select Edit to change an entry.</p>

      <div className="space-y-4">
        {rows.map((row, index) => {
          const rowEditing = editingRows.has(row.id) || (!row.standard && !row.picked?.length);
          const isNewStandardRow = newRowIds.has(row.id) || (!row.standard && !row.picked?.length);
          return (
          <div key={row.id} className={INSET}>
            <div className="mb-3 flex items-center gap-2">
              <button type="button" onClick={() => removeRow(row.id)} title="Remove standard" aria-label={`Remove standard row ${index + 1}`}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-[#e5334b] text-white transition hover:bg-[#ff4d63]">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M5 7l1 13h12l1-13M9 7V4h6v3" /></svg>
              </button>
              <span className="text-sm font-medium text-[#80bfbe]">{row.source === "manual" ? "Manual standard" : "Standard"}</span>
              <button type="button" onClick={() => setEditingRows((current) => { const next = new Set(current); next.has(row.id) ? next.delete(row.id) : next.add(row.id); return next; })}
                className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-[#b3ced0] hover:bg-white/10 hover:text-white" aria-label={`${rowEditing ? "Done editing" : "Edit standard"}`}>
                {rowEditing ? "Done" : <><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m4 16.5-.8 4.3 4.3-.8L20 7.5 16.5 4 4 16.5Z" /><path d="m14.5 6 3.5 3.5" /></svg> Edit</>}
              </button>
            </div>

            {!rowEditing ? (
              <div className="rounded-lg border border-[#77c2bd]/20 bg-[#77c2bd]/5 p-3 text-sm">
                {row.picked?.length ? row.picked.map((picked) => (
                  <div key={picked.id} className="whitespace-pre-line text-[#d4e7e7]">{picked.requirement || picked.standard}</div>
                )) : <p className="whitespace-pre-line text-[#d4e7e7]">{row.requirement || row.standard || "Choose a standard and clause."}</p>}
              </div>
            ) : (
            <>
            <div className={isNewStandardRow
              ? "grid items-end gap-4 sm:grid-cols-3"
              : "grid gap-4 sm:grid-cols-2 xl:grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)_190px]"}>
              {!isNewStandardRow ? <Labeled label="Select from Standard">
                <select className={INPUT} value={row.source} onChange={(e) => update(row.id, { source: e.target.value })}>
                  <option value="library">Library</option><option value="manual">Manual</option>
                </select>
              </Labeled> : null}

              {row.source === "library" ? (
                <>
                  <Labeled label="Standard">
                    <SearchSelect
                      value={row.standardId}
                      placeholder="Select a standard"
                      options={catalog.map((item) => ({ value: String(item.id), label: `${item.code}${item.edition_year ? ` (${item.edition_year})` : ""} — ${item.title}` }))}
                      onChange={(v) => selectStandard(row, v)}
                    />
                  </Labeled>
                  <div className="block">
                    <span className={LABEL}>Clauses</span>
                    <ClausePicker
                      clauses={row.clauses}
                      disabled={!row.standardId}
                      selectedIds={row.clauseIds || (row.clauseId ? [row.clauseId] : [])}
                      onChange={(ids) => pickClauses(row, ids)}
                    />
                  </div>
                </>
              ) : (
                <>
                  <Labeled label="Standard code *">
                    <input value={row.manual.code} onChange={(e) => manualUpdate(row, "code", e.target.value)} className={INPUT} />
                  </Labeled>
                  <Labeled label="Clause number *">
                    <input value={row.manual.clause_no} onChange={(e) => manualUpdate(row, "clause_no", e.target.value)} className={INPUT} />
                  </Labeled>
                </>
              )}

              <Labeled label="Conformity" className={isNewStandardRow ? "" : "sm:col-span-2 xl:col-span-1"}>
                <select className={INPUT} style={COMPLIANCE_COLORS[String(row.conformity || "").toLowerCase()] ? { backgroundColor: COMPLIANCE_COLORS[String(row.conformity).toLowerCase()], color: "#081f35" } : undefined} value={row.conformity} onChange={(e) => update(row.id, { conformity: e.target.value })}>
                  {!['Full Compliant', 'Partial Compliant', 'Client Scope'].includes(row.conformity) ? <option disabled>{row.conformity}</option> : null}
                  <option>Full Compliant</option>
                  <option>Partial Compliant</option>
                  <option>Client Scope</option>
                </select>
              </Labeled>
            </div>

            {row.error && <p className="mt-3 text-xs text-[#ff8e9c]">{row.error}</p>}

            {row.source === "manual" && (
              <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <Labeled label="Edition *">
                  <input value={row.manual.edition_year} onChange={(e) => manualUpdate(row, "edition_year", e.target.value)} className={INPUT} placeholder="e.g. 2002" />
                </Labeled>
                <Labeled label="Standard title *" className="xl:col-span-2">
                  <input value={row.manual.standard_title} onChange={(e) => manualUpdate(row, "standard_title", e.target.value)} className={INPUT} />
                </Labeled>
                <Labeled label="Clause title *">
                  <input value={row.manual.clause_title} onChange={(e) => manualUpdate(row, "clause_title", e.target.value)} className={INPUT} />
                </Labeled>
                <Labeled label="Compliance requirement" className="xl:col-span-2">
                  <input value={row.manual.requirement_text} onChange={(e) => manualUpdate(row, "requirement_text", e.target.value)} className={INPUT} />
                </Labeled>
                <p className={`text-xs sm:col-span-2 xl:col-span-3 ${row.saveError ? "text-[#ff8e9c]" : "text-[#9bc8c6]"}`}>
                  {row.saveStatus || "Manual entries are saved automatically."}
                </p>
              </div>
            )}

            {row.picked?.length > 0 ? (
              <div className="mt-4 space-y-2 rounded-lg border border-[#77c2bd]/20 bg-[#77c2bd]/5 p-3 text-sm">
                <p className="text-xs font-semibold text-[#99cfca]">{row.picked.length} clause{row.picked.length > 1 ? "s" : ""} will be added to the report</p>
                {row.picked.map((p) => (
                  <div key={p.id} className="flex items-start gap-3 border-t border-[#2a5068]/40 pt-2">
                    <div className="grid min-w-0 flex-1 gap-2 md:grid-cols-2">
                      <p><b className="font-semibold text-[#99cfca]">Standard:</b> {p.standard}</p>
                      <p className="whitespace-pre-line"><b className="font-semibold text-[#99cfca]">Requirement:</b> {p.requirement}</p>
                    </div>
                    <button
                      type="button"
                      title="Remove this clause"
                      aria-label={`Remove clause ${p.standard}`}
                      onClick={() => pickClauses(row, (row.clauseIds || []).filter((id) => String(id) !== String(p.id)))}
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[#e5334b] text-white transition hover:bg-[#ff4d63] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/70"
                    >
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="M6 12h12" /></svg>
                    </button>
                  </div>
                ))}
              </div>
            ) : row.standard ? (
              <div className="mt-4 grid gap-3 rounded-lg border border-[#77c2bd]/20 bg-[#77c2bd]/5 p-3 text-sm md:grid-cols-2">
                <p><b className="font-semibold text-[#99cfca]">Standard:</b> {row.standard}</p>
                <p className="whitespace-pre-line"><b className="font-semibold text-[#99cfca]">Requirement:</b> {row.requirement}</p>
              </div>
            ) : null}
            </>
            )}
          </div>
          );
        })}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Report sections                                                    */
/* ------------------------------------------------------------------ */

function EvidenceThumb({ file, onEdit, onSelectFile, label = "Evidence image" }) {
  const [url, setUrl] = useState("");
  const inputRef = useRef(null);
  useEffect(() => {
    if (!file) { setUrl(""); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);

  return (
    <div className="mt-3">
      <p className="mb-1 text-xs font-medium text-[#8fa9b5]">Evidence image</p>
      <div className="relative">
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const nextFile = event.target.files?.[0];
            if (nextFile) onSelectFile(nextFile);
            // Selecting the same file again should still trigger an upload.
            event.target.value = "";
          }}
        />
        {url ? (
          <>
            <img src={url} alt={`${label} preview`} className="h-32 w-full rounded-md border border-[#2f5b75] bg-[#061d31] object-cover" />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md border border-[#2f5b75] bg-[#0a2744]/90 px-2 py-1 text-[10px] font-medium text-[#d4e8e8] hover:border-[#f84f63]"
              aria-label={`Replace ${label}`}
            >
              <Icon name="image" className="h-3.5 w-3.5" />
              Replace
            </button>
            <button
              type="button"
              onClick={onEdit}
              className="absolute bottom-2 right-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#f84f63] text-[#0a1f36] shadow hover:bg-[#ff667a]"
              aria-label={`Edit ${label}`}
              title="Edit image"
            >
              <Icon name="edit" className="h-4 w-4" />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex h-32 w-full flex-col items-center justify-center rounded-md border border-dashed border-[#2f5b75]/50 bg-[#061d31]/50 text-xs text-[#8fa9b5] hover:border-[#f84f63] hover:bg-[#f84f63]/5"
          >
            <Icon name="image" className="mb-2 h-5 w-5" />
            No image attached
            <span className="mt-1 rounded border border-[#2f5b75] bg-red-600 px-2 py-0.5 text-[10px] text-white">Upload image</span>
          </button>
        )}
      </div>
    </div>
  );
}

function SectionTitle({ value, fallback, onChange }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <input
        autoFocus
        aria-label="Section heading"
        value={value ?? fallback}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
        className="w-full max-w-2xl rounded-md border border-[#f84f63] bg-[#16415f] px-3 py-1 text-2xl font-semibold text-white outline-none"
      />
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      {value || fallback}
      <button
        type="button"
        title="Edit section name"
        aria-label="Edit section name"
        onClick={() => setEditing(true)}
        className="rounded-md p-1.5 text-[#9bbcc0] hover:bg-white/10 hover:text-white"
      >
        <Icon name="edit" className="h-4 w-4" />
      </button>
    </span>
  );
}

function SectionEditor({ section, sections, narrativeCtx, data, setData, files, setFiles, extraImages, setExtraImages, removedSchemaImages, setRemovedSchemaImages, selected, setSelected, children, onOpenImageEditor, editingImage, onFileChange, originals }) {
  const enabled = section.dynamicAnalysis || selected.includes(section.id);
  const headingId = `heading__${section.id}`;
  const bodyKey = `body__${section.id}`;
  const standardText = getStandardSectionNarrative(section, data, narrativeCtx || {});
  const hasOverride = typeof data[bodyKey] === "string" && data[bodyKey] !== "";
  const narrativeRef = useRef(null);
  const router = useRouter();

  const insertNarrative = (before, after = "") => {
    const field = narrativeRef.current;
    const current = hasOverride ? String(data[bodyKey] || "") : standardText;
    const start = field?.selectionStart ?? current.length;
    const end = field?.selectionEnd ?? current.length;
    const selectedText = current.slice(start, end);
    const replacement = `${before}${selectedText || "text"}${after}`;
    const next = `${current.slice(0, start)}${replacement}${current.slice(end)}`;
    setData((currentData) => ({ ...currentData, [bodyKey]: next }));
    requestAnimationFrame(() => {
      if (!field) return;
      field.focus();
      const cursor = start + replacement.length;
      field.setSelectionRange(cursor, cursor);
    });
  };

  const insertNarrativeTable = () => {
    const table = "\n| Item | Description | Value |\n| --- | --- | --- |\n| 1 | Enter description | Enter value |\n| 2 | Enter description | Enter value |\n";
    const field = narrativeRef.current;
    const current = hasOverride ? String(data[bodyKey] || "") : standardText;
    const start = field?.selectionStart ?? current.length;
    const end = field?.selectionEnd ?? current.length;
    const next = `${current.slice(0, start)}${table}${current.slice(end)}`;
    setData((currentData) => ({ ...currentData, [bodyKey]: next }));
  };
  const sectionIds = sections.map((s) => s.id);
  const currentIndex = sectionIds.indexOf(section.id);
  const prevSection = currentIndex > 0 ? sections[currentIndex - 1] : null;
  const nextSection = currentIndex < sectionIds.length - 1 ? sections[currentIndex + 1] : null;
  const goTo = (id) => router.push(`/${id}`);
  // Certificate/title/summary-style sections have no designed figure slots
  // and therefore intentionally have no Evidence Images UI.
  const sectionImages = Array.isArray(section.images) ? section.images : [];
  const sectionExtra = extraImages[section.id] || [];
  const visibleSlotsKey = `visible_image_slots__${section.id}`;
  const highestUploadedSchemaSlot = sectionImages.reduce(
    (highest, image, index) => (files[image.id] ? index + 1 : highest),
    0
  );
  // A section begins with one field. "Add Image" reveals the next designed
  // report slot before creating an appended, additional figure.
  const visibleSchemaSlots = sectionImages.length
    ? Math.min(
        sectionImages.length,
        Math.max(1, Number(data[visibleSlotsKey]) || 1, highestUploadedSchemaSlot)
      )
    : 0;
  const allImages = [
    ...sectionImages
      .slice(0, visibleSchemaSlots)
      .filter((img) => !removedSchemaImages[`${section.id}:${img.id}`])
      .map((img) => ({ ...img, source: "schema" })),
    ...sectionExtra.map((img) => ({ ...img, source: "extra" })),
  ];



  return (
    <section className={`overflow-hidden rounded-2xl border ${enabled ? "border-[#2a5068] bg-[#0e3250]" : "border-[#2a5068]/50 bg-[#0b2b47]/60 opacity-70"}`}>

      {enabled && (
        <div className="space-y-5 p-5 sm:p-6">
          {children}

          <div className={INSET}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-[.14em] text-[#83c6c0]">Section narrative &amp; description</p>
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => insertNarrative("**", "**")} className="rounded-md border border-[#2f5b75] bg-[#16415f] px-2.5 py-1.5 text-xs font-semibold text-[#d8e9ed] hover:border-[#f84f63]" title="Bold selected text">B</button>
              <button type="button" onClick={() => insertNarrative("*", "*")} className="rounded-md border border-[#2f5b75] bg-[#16415f] px-2.5 py-1.5 text-xs italic text-[#d8e9ed] hover:border-[#f84f63]" title="Italic selected text">I</button>
              <button type="button" onClick={() => insertNarrative("\n- ", "")} className="rounded-md border border-[#2f5b75] bg-[#16415f] px-2.5 py-1.5 text-xs text-[#d8e9ed] hover:border-[#f84f63]">Bullet list</button>
              <button type="button" onClick={insertNarrativeTable} className="rounded-md border border-[#2f5b75] bg-[#16415f] px-2.5 py-1.5 text-xs text-[#d8e9ed] hover:border-[#f84f63]">+ Insert table</button>
              <span className="ml-auto text-[10px] text-[#8fa9b5]">Tables use editable rows and columns in the report</span>
            </div>
            <textarea
              ref={narrativeRef}
              aria-label="Editable report content"
              className={`${INPUT} min-h-[220px] resize-y !text-sm leading-7`}
              value={hasOverride ? data[bodyKey] : standardText}
              onChange={(event) => setData((current) => ({ ...current, [bodyKey]: event.target.value }))}
              placeholder={`Add or replace the standard narrative for ${section.title}…`}
            />
            {hasOverride && (
              <button
                type="button"
                onClick={() => setData((current) => { const next = { ...current }; delete next[bodyKey]; return next; })}
                className="mt-2 rounded-md border border-[#2f5b75] px-3 py-1.5 text-xs font-semibold text-[#c8dfe1] hover:bg-white/5"
              >
                Reset to standard wording
              </button>
            )}
          </div>

          {section.dynamicAnalysis && section.calculationTemplate && (
            <div className="rounded-lg border border-[#77c2bd]/25 bg-[#77c2bd]/5 px-3.5 py-3 text-xs leading-6 text-[#c4e1df]">
              <p className="font-semibold text-[#8fd0c8]">Calculation inputs for this selected clause</p>
              <p>
                {({
                  a1: "Enter the maximum stress, stress location and deformation below. The applied longitudinal force is calculated from the ATM value in Project details.",
                  a2: "Enter the maximum stress, stress location and deformation below. The transverse thrust is calculated from the ATM value in Project details.",
                  a3: "Enter the maximum stress, stress location and deformation below. The vertical force is calculated from the ATM value in Project details.",
                  a4: "Confirm the towing vehicle mass and enter the stress and deformation results. The D-value and applied dynamic force are calculated from ATM and towing vehicle mass.",
                  a5: "Enter the stress and deformation results. The vertical, resultant and braking loads are calculated from ATM in Project details.",
                  a6: "Enter plate thickness, hole clearance, bolt count and (if selected) weld details. The chain load, per-bolt force, bearing stress and optional weld capacity are calculated from ATM.",
                  a7: "Enter bolt count, bolt size, plate thickness and hole clearance. The 1.5G pulling force, per-bolt force and bearing stress are calculated from ATM.",
                })[section.calculationTemplate]}
              </p>
              <p className="mt-1 text-[#9fb9c4]">Material and yield strength are taken from the Material library / Project details.</p>
            </div>
          )}

          {allImages.length > 0 && (
            <div className="grid grid-cols-1 gap-4">
              {allImages.map((image) => {
                const isSchema = image.source === "schema";
                const cardKey = isSchema ? `schema_${image.id}` : `extra_${image.id}`;
                const isActive = editingImage?.id === image.id;
                return (
                  <div
                    key={cardKey}
                    className={`relative rounded-xl border border-dashed p-4 ${isActive ? "border-[#f84f63] bg-[#f84f63]/5" : "border-[#2f5b75] bg-[#0a2744]/60"}`}
                  >
                    <EvidenceThumb
                      file={files[image.id]}
                      label={data[`cap__${image.id}`] || image.label || "Image"}
                      onSelectFile={(file) => {
                        // A slot that was hidden by an older saved draft is
                        // restored as soon as a replacement is attached.
                        if (isSchema) {
                          setRemovedSchemaImages((current) => ({ ...current, [`${section.id}:${image.id}`]: false }));
                        }
                        onFileChange(image.id, file);
                      }}
                      onEdit={() =>
                        onOpenImageEditor({ id: image.id, label: data[`cap__${image.id}`] || image.label || "Image" })
                      }
                    />

                    <button
                      type="button"
                      onClick={() => {
                        onFileChange(image.id, null);
                        if (isSchema) {
                          setRemovedSchemaImages((current) => ({
                            ...current,
                            [`${section.id}:${image.id}`]: true,
                          }));
                        } else {
                          setExtraImages((current) => ({
                            ...current,
                            [section.id]: (current[section.id] || []).filter((item) => item.id !== image.id),
                          }));
                        }
                      }}
                      className="absolute right-2 top-2 z-10 inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#2f5b75] bg-[#0a2744] text-lg leading-none text-[#ff9da9] hover:border-[#ff8e9c] hover:bg-[#ff8e9c]/20 hover:text-white"
                      aria-label={`Remove ${data[`cap__${image.id}`] || image.label || "evidence image"}`}
                      title="Remove evidence image"
                    >
                      &#215;
                    </button>

                    <Labeled label="Image heading / caption">
                      <input
                        className={INPUT}
                        value={data[`cap__${image.id}`] ?? (isSchema ? image.label : image.label || "")}
                        onChange={(event) => setData((current) => ({ ...current, [`cap__${image.id}`]: event.target.value }))}
                        placeholder="Enter image heading"
                      />
                    </Labeled>
                    <div className="mt-3 grid grid-cols-2 gap-3">
                      <Labeled label="Image position">
                        <select className={INPUT} value={data[`img_align__${image.id}`] ?? "inherit"} onChange={(event) => setData((current) => ({ ...current, [`img_align__${image.id}`]: event.target.value }))}>
                          <option value="inherit">Inherit layout</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                        </select>
                      </Labeled>
                      <Labeled label="Caption placement">
                        <select className={INPUT} value={data[`cap_pos__${image.id}`] ?? "inherit"} onChange={(event) => setData((current) => ({ ...current, [`cap_pos__${image.id}`]: event.target.value }))}>
                          <option value="inherit">Inherit layout</option><option value="above">Above</option><option value="below">Below</option>
                        </select>
                      </Labeled>
                    </div>
                    <Labeled label="Image height (mm)" className="mt-3">
                      <input className={INPUT} type="number" min="20" max="140" value={data[`img_height__${image.id}`] ?? (isSchema ? image.h : 60)} onChange={(event) => setData((current) => ({ ...current, [`img_height__${image.id}`]: event.target.value }))} />
                    </Labeled>
                    {files[image.id] && (
                      <p className="mt-2 break-all text-xs text-[#8fd0c8]">
                        {originals[image.id] ? "Edited in image editor" : `Attached: ${files[image.id].name}`}
                      </p>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={addImage}
                className="flex-1 sm:flex-none rounded-md border border-[#2f5b75] bg-transparent text-[#b9d2d3] px-4 py-2 text-sm font-semibold hover:bg-white/5"
              >
                + Add image
              </button>
            </div>
          )}
        </div>
      )}
      <div className="border-t border-[#2a5068]/40 px-5 py-4 mt-6 flex flex-wrap justify-between gap-3 items-center">
        <button
          onClick={() => prevSection && goTo(prevSection.id)}
          disabled={!prevSection}
          className={`flex-1 sm:flex-none rounded-md px-4 py-2 text-sm font-semibold transition ${!prevSection ? "opacity-30 cursor-not-allowed border border-[#2f5b75] bg-transparent text-[#6b7c86]" : "border border-[#f84f63] bg-[#f84f63] text-[#0a1f36] hover:bg-[#ff667a]"}`}
        >
          &#8592; Back
        </button>
        <button
          onClick={() => nextSection && goTo(nextSection.id)}
          disabled={!nextSection}
          className={`flex-1 sm:flex-none rounded-md px-4 py-2 text-sm font-semibold transition ${!nextSection ? "opacity-30 cursor-not-allowed border border-[#2f5b75] bg-transparent text-[#6b7c86]" : "border border-[#f84f63] bg-[#f84f63] text-[#0a1f36] hover:bg-[#ff667a]"}`}
        >
          Next &#8594;
        </button>
      </div>
    </section>
  );
}

const initials = (name) => {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

/* ------------------------------------------------------------------ */
/*  Dashboard                                                          */
/* ------------------------------------------------------------------ */

const ICONS = {
  search: "M21 21l-4.3-4.3M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0z",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  doc: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6",
  file: "M7 3h7l5 5v13H7zM14 3v5h5",
  image: "M4 5h16v14H4zM4 16l4.5-4.5 3.5 3.5 3-3 5 5M9 9.5h.01",
  folder: "M3 6h6l2 2h10v11H3z",
  folderPlus: "M3 6h6l2 2h10v11H3zM12 11v6M9 14h6",
  plus: "M12 5v14M5 12h14",
  dots: "M12 5h.01M12 12h.01M12 19h.01",
  copy: "M9 9h11v11H9zM5 15V4h11",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  list: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  pin: "M9 3h6l-1 6 3 3H7l3-3zM12 12v9",
  users: "M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM21 20v-1.5a4 4 0 0 0-3-3.9M15.5 4.2a3.5 3.5 0 0 1 0 6.6",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  building: "M4 21V4h10v17M14 9h6v12M8 8h2M8 12h2M8 16h2M17 13h.01M17 17h.01",
  chevronLeft: "M15 6l-6 6 6 6",
};

function Icon({ name, className = "h-4 w-4", fill = "none", sw = 1.8 }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill={fill} stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

const STATUS = {
  draft: { label: "Draft", dot: "#8fa9b5" },
  in_review: { label: "In review", dot: "#77c2bd" },
  approved: { label: "Approved & certified", dot: "#6fd08a" },
  archived: { label: "Archived", dot: "#5c7a86" },
};

const newId = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `r_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

function makeThumb(file, max = 360) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * s));
      c.height = Math.max(1, Math.round(img.height * s));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.7));
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(""); };
    img.src = url;
  });
}

function timeAgo(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) { const h = Math.floor(s / 3600); return `${h} hour${h > 1 ? "s" : ""} ago`; }
  if (s < 172800) return "yesterday";
  if (s < 604800) return `${Math.floor(s / 86400)} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function BlueprintArt() {
  return (
    <svg viewBox="0 0 240 120" className="h-full w-full" fill="none" stroke="#4f81bd" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M30 70 L120 40 L205 58 L112 92 Z" />
      <path d="M30 70 V82 L112 106 V92 M205 58 V70 L112 106" />
      <path d="M120 40 L170 28 L225 44 L205 58" strokeDasharray="4 3" />
      <circle cx="170" cy="62" r="5" />
      <circle cx="188" cy="66" r="5" />
      <path d="M62 60 V80 M96 52 V72" />
    </svg>
  );
}

const Chip = ({ children }) => (
  <span className="rounded bg-[#16415f] px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-[#8ed0c9]">{children}</span>
);

function StarButton({ r, onUpdate, className = "" }) {
  return (
    <button
      type="button"
      title={r.starred ? "Remove star" : "Star"}
      onClick={(e) => { e.stopPropagation(); onUpdate(r.id, { starred: !r.starred }); }}
      className={`rounded-md bg-[#0a2744]/80 p-2 text-[#f84f63] transition hover:bg-[#16415f] ${className}`}
    >
      <Icon name="star" fill={r.starred ? "currentColor" : "none"} className="h-5 w-5" />
    </button>
  );
}

function CardMenu({ r, folders, open, setMenuId, actions }) {
  const item = "flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs text-[#c8dfe1] hover:bg-white/5";
  const head = "px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[.14em] text-[#83c6c0]";
  const done = (on) => (on ? <span className="text-[#6fd08a]">✓</span> : null);
  const run = (fn) => (e) => { e.stopPropagation(); setMenuId(null); fn(); };
  return (
    <div className="relative" data-menu>
      <button
        type="button"
        aria-label="More actions"
        onClick={(e) => { e.stopPropagation(); setMenuId(open ? null : r.id); }}
        className="rounded-md p-1.5 text-[#9bbcc0] hover:bg-white/10 hover:text-white"
      >
        <Icon name="dots" sw={3} />
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-30 max-h-80 w-56 overflow-y-auto rounded-xl border border-[#2f5b75] bg-[#0e3250] p-1.5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <button className={item} onClick={run(() => actions.open(r.id))}>Open report</button>
          <button className={item} onClick={run(() => actions.duplicate(r.id))}>Duplicate</button>
          <button className={item} onClick={run(() => actions.update(r.id, { pinned: !r.pinned }))}>{r.pinned ? "Unpin" : "Pin"}</button>
          <p className={head}>Status</p>
          {Object.entries(STATUS).filter(([key]) => key === "draft" || key === "archived").map(([key, s]) => (
            <button key={key} className={item} onClick={run(() => actions.update(r.id, { status: key }))}>
              <span className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: s.dot }} />{s.label}</span>
              {done(r.status === key)}
            </button>
          ))}
          <p className={head}>Folder</p>
          <button className={item} onClick={run(() => actions.update(r.id, { folder: "" }))}>No folder {done(!r.folder)}</button>
          {folders.map((f) => (
            <button key={f} className={item} onClick={run(() => actions.update(r.id, { folder: f }))}>{f} {done(r.folder === f)}</button>
          ))}
          <div className="my-1 border-t border-[#2a5068]/60" />
          <button className={`${item} text-[#ff8e9c]`} onClick={run(() => actions.remove(r.id))}>Delete</button>
        </div>
      )}
    </div>
  );
}

// Dates shown on a report card. The report being edited reads its dates straight from the live form data, so a changed
// revision date shows at once (the saved snapshot can lag behind while the autosave is waiting).
const cardDates = (r, isActive, actions) => {
  const d = (isActive && actions.liveData) || r.snapshot?.data || {};
  const fallback = formatReportDate(r.createdAt);
  return { created: formatReportDate(d.date, fallback), revision: formatReportDate(d[actions.revKey], fallback) };
};

function DashboardReportTitle({ report, liveData }) {
  const rae = String(liveData ? liveData.rae_no ?? "" : report.rae ?? "").trim();
  const title = liveData
    ? String(liveData.report_title || "").trim() || String(liveData.project_name || "").trim() || "Untitled report"
    : report.title || "";
  return (
    <span className="flex min-w-0 flex-1 items-baseline" title={rae ? `${rae} | ${title}` : title}>
      {rae && <span className="shrink-0 whitespace-pre">{rae}{" | "}</span>}
      <span className="min-w-0 truncate">{title}</span>
    </span>
  );
}

function ReportCard({ r, isActive, menuOpen, setMenuId, folders, actions }) {
  const st = STATUS[r.status] || STATUS.draft;
  const dates = cardDates(r, isActive, actions);
  return (
    <article className={`rg-card group relative flex flex-col rounded-2xl border border-[#2a5068] bg-[#0e3250] ${menuOpen ? "z-50" : ""}`}>
      <div className="relative h-44 cursor-pointer overflow-hidden rounded-t-2xl bg-[#0a2744]" onClick={() => actions.open(r.id)}>
        {r.thumb ? (
          <img src={r.thumb} alt="" className="h-full w-full object-contain p-4" />
        ) : (
          <div className="flex h-full items-center justify-center p-6"><BlueprintArt /></div>
        )}
        <div className="absolute left-4 top-4 flex flex-wrap gap-2">
          {r.status === "archived" ? <Chip>Archived</Chip> : (<>{r.axle && <Chip>{r.axle}</Chip>}{r.rev && <Chip>Rev {r.rev}</Chip>}</>)}
        </div>
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-[#0a2744]/70 opacity-0 backdrop-blur-sm transition group-hover:pointer-events-auto group-hover:opacity-100">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); actions.open(r.id); }}
            className="inline-flex items-center gap-2 rounded-md bg-[#f84f63] px-4 py-2.5 text-sm font-semibold text-[#0a1f36] hover:bg-[#ff667a]"
          >
            <Icon name="edit" /> Open Report
          </button>
          <button
            type="button"
            title="Duplicate"
            onClick={(e) => { e.stopPropagation(); actions.duplicate(r.id); }}
            className="rounded-md border border-[#2f5b75] bg-[#16415f] p-2.5 text-[#c8dfe1] hover:bg-[#1c4d6f]"
          >
            <Icon name="copy" />
          </button>
        </div>
        <StarButton r={r} onUpdate={actions.update} className="absolute right-4 top-4 z-10" />
      </div>

      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 text-[11px] font-semibold uppercase tracking-[.12em]" style={{ color: st.dot }}>
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: st.dot }} />
            <span className="truncate">{st.label}</span>
            {isActive && <span className="rounded-full border border-[#f84f63]/50 px-2 py-0.5 text-[10px] font-medium normal-case tracking-normal text-[#f84f63]">Current</span>}
          </span>
          <CardMenu r={r} folders={folders} open={menuOpen} setMenuId={setMenuId} actions={actions} />
        </div>
        <h3 className="mt-3 flex min-w-0 text-base font-semibold text-white"><DashboardReportTitle report={r} liveData={isActive ? actions.liveData : null} /></h3>
        <p className="mt-1 text-xs text-[#c8dfe1]">Edited {timeAgo(r.updatedAt)} by <span className="text-[#c8dfe1]">{r.editor || "—"}</span></p>
        <div className="mt-auto pt-5 flex flex-wrap items-end justify-between gap-3 text-xs text-[#9bbcc0]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="flex items-center gap-1.5"><Icon name="doc" /> {r.sections} sections</span>
            <span className="flex items-center gap-1.5"><Icon name="image" /> {r.figures} figures</span>
            {r.pinned && <span className="flex items-center gap-1.5 text-[#77c2bd]"><Icon name="pin" /> Pinned</span>}
            {r.folder && <span className="flex items-center gap-1.5"><Icon name="folder" /> {r.folder}</span>}
          </div>
          <div className="ml-auto text-right leading-5 text-[10px] text-[#9bbcc0]">
            <div><span className="text-[#c8dfe1]">Created:</span> {dates.created}</div>
<div><span className="text-[#c8dfe1]">Revision:</span> {dates.revision}</div>          </div>
        </div>
      </div>
    </article>
  );
}

function ReportRow({ r, isActive, menuOpen, setMenuId, folders, actions }) {
  const dates = cardDates(r, isActive, actions);
  const st = STATUS[r.status] || STATUS.draft;
  return (
    <div
      onClick={() => actions.open(r.id)}
      className="flex cursor-pointer items-center gap-4 rounded-xl border border-[#2a5068] bg-[#0e3250] px-4 py-3 transition hover:border-[#2f5b75]"
    >
      <div className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#0a2744]">
        {r.thumb ? <img src={r.thumb} alt="" className="h-full w-full object-contain" /> : <div className="h-full w-full p-1"><BlueprintArt /></div>}
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-baseline text-sm font-semibold text-white"><DashboardReportTitle report={r} liveData={isActive ? actions.liveData : null} />{isActive && <span className="ml-2 shrink-0 text-[10px] font-medium text-[#f84f63]">Current</span>}</p>
        <p className="mt-0.5 text-xs text-[#9bbcc0]">Edited {timeAgo(r.updatedAt)} by {r.editor || "â€”"}</p>
      </div>
      <span className="hidden items-center gap-2 text-[11px] font-semibold uppercase tracking-[.12em] sm:flex" style={{ color: st.dot }}>
        <span className="h-2 w-2 rounded-full" style={{ background: st.dot }} />{st.label}
      </span>
      <span className="hidden w-24 text-xs text-[#9bbcc0] md:block">{r.sections} sections</span>
      <span className="hidden w-24 text-xs text-[#9bbcc0] md:block">{r.figures} figures</span>
      <div className="ml-auto shrink-0 text-right text-[10px] leading-4 text-[#9bbcc0]">
        <div><span className="text-[#c8dfe1]">Created:</span> {dates.created}</div>
<div><span className="text-[#c8dfe1]">Revision:</span> {dates.revision}</div>      </div>
      <StarButton r={r} onUpdate={actions.update} />
      <CardMenu r={r} folders={folders} open={menuOpen} setMenuId={setMenuId} actions={actions} />
    </div>
  );
}

const DASH_SELECT = "rounded-md border border-[#2f5b75] bg-[#16415f] px-3 py-2 text-sm text-white outline-none focus:border-[#f84f63]";

function Dashboard({ reports, folders, activeId, revKey, liveData, onOpen, onCreate, onDuplicate, onDelete, onUpdate, onAddFolder, onRenameFolder, onDeleteFolder }) {  // Revision date is a live calendar date, not a saved/frozen snapshot value.
  const [todayRevisionDate, setTodayRevisionDate] = useState(() => localDateISO());
  useEffect(() => {
    const refreshToday = () => setTodayRevisionDate(localDateISO());
    refreshToday();
    const timer = window.setInterval(refreshToday, 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [scope, setScope] = useState("recents");
  const [tab, setTab] = useState("viewed");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("modified");
  const [view, setView] = useState("grid");
  const [query, setQuery] = useState("");
  const [menuId, setMenuId] = useState(null);
  const searchRef = useRef(null);
  const [folderModal, setFolderModal] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderError, setFolderError] = useState("");
  const [editingFolder, setEditingFolder] = useState(null);
  const [deletingFolder, setDeletingFolder] = useState(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderMenu, setFolderMenu] = useState(null);


  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || "");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === "/" && !typing) { e.preventDefault(); searchRef.current?.focus(); }
    };
    const onDown = (e) => { if (!e.target.closest?.("[data-menu]")) { setMenuId(null); setFolderMenu(null); } };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mousedown", onDown); };
  }, []);

  const visible = useMemo(() => {
    if (tab === "shared") return [];
    const q = query.trim().toLowerCase();
    let list = reports.filter((r) => {
      if (scope === "drafts" && r.status !== "draft") return false;
      if (scope === "starred" && !r.starred) return false;
      if (scope.startsWith("folder:") && r.folder !== scope.slice(7)) return false;
      if (tab === "pinned" && !r.pinned) return false;
      if (status !== "all" && r.status !== status) return false;
      if (q && !`${r.title} ${r.rae} ${r.project}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const order = Object.keys(STATUS);
    list = [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sort === "name") return a.title.localeCompare(b.title);
      if (sort === "status") return order.indexOf(a.status) - order.indexOf(b.status);
      return b.updatedAt - a.updatedAt;
    });
    return scope === "recents" ? list.slice(0, 12) : list;
  }, [reports, scope, tab, status, sort, query]);

  const openFolderModal = () => { setEditingFolder(null); setFolderName(""); setFolderError(""); setFolderModal(true); };
  const submitFolder = async (e) => {
    e.preventDefault();
    if (folderBusy) return;
    setFolderBusy(true);
    const err = editingFolder === null ? await onAddFolder(folderName) : await onRenameFolder(editingFolder, folderName);
    setFolderBusy(false);
    if (err) setFolderError(err);
    else {
      if (editingFolder !== null && scope === `folder:${editingFolder}`) setScope(`folder:${folderName.trim()}`);
      setFolderModal(false);
    }
  };

const actions = { open: onOpen, duplicate: onDuplicate, remove: onDelete, update: onUpdate, revKey, liveData };
  const NAV = [
    ["recents", "Recents", "clock", reports.length],
    ["drafts", "Drafts", "file", reports.filter((r) => r.status === "draft").length],
    ["all", "All reports", "folder", null],
    ["starred", "Starred", "star", null],
  ];
  const TABS = [["viewed", "Recently viewed", "clock"], ["shared", "Shared with me", "users"], ["pinned", "Pinned", "pin"]];
  const navBtn = (on) => `flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${on ? "bg-[#16415f] font-semibold text-white ring-1 ring-[#f84f63]/60" : "text-[#c8dfe1] hover:bg-white/5 hover:text-white"}`;
  const label = "px-3 pb-2 text-[11px] font-semibold uppercase tracking-[.14em] text-[#7f9fae]";

  return (
    <div className="flex h-[calc(100vh-90px)] overflow-hidden rounded-2xl border border-[#2a5068] bg-[#0b2b47]">
      {/* Left panel */}
      <aside data-tour="sidebar-steps" className="hidden w-60 shrink-0 flex-col border-r border-[#2a5068]/60 bg-[#0a2744] md:flex">
        <div className="flex-1 overflow-y-auto px-3 py-5">
          <p className={label}>Navigation</p>
          <div className="space-y-1">
            {NAV.map(([key, text, icon, count]) => (
              <button key={key} onClick={() => setScope(key)} className={navBtn(scope === key)}>
                <Icon name={icon} className="h-[18px] w-[18px]" />
                <span className="flex-1 text-left">{text}</span>
                {count !== null && <span className="text-xs text-[#7f9fae]">{count}</span>}
              </button>
            ))}
          </div>

          <div className="mb-2 mt-8 flex items-center justify-between pr-2">
            <p className={label}>Project folders</p>
            <button onClick={openFolderModal} title="New folder" className="rounded p-1 text-[#9bbcc0] hover:bg-white/10 hover:text-white">
              <Icon name="folderPlus" className="h-[18px] w-[18px]" />
            </button>
          </div>
          <div className="space-y-1">
            {folders.length === 0 && <p className="px-3 text-xs text-[#7f9fae]">No folders yet.</p>}
            {folders.map((f) => (
              <div key={f} className="relative" data-menu>
                <div className={navBtn(scope === `folder:${f}`)}>
                  <button onClick={() => setScope(`folder:${f}`)} className="flex min-w-0 flex-1 items-center gap-3">
                    <Icon name="folder" className="h-[18px] w-[18px] shrink-0" />
                    <span className="flex-1 truncate text-left">{f}</span>
                    <span className="text-xs text-[#7f9fae]">{reports.filter((r) => r.folder === f).length}</span>
                  </button>
                  <button aria-label={`Options for ${f}`} aria-haspopup="menu" aria-expanded={folderMenu === f} onClick={() => setFolderMenu(folderMenu === f ? null : f)} className="rounded p-1 hover:bg-white/10">
                    <Icon name="dots" sw={3} />
                  </button>
                </div>
                {folderMenu === f && <div role="menu" onKeyDown={(e) => e.key === "Escape" && setFolderMenu(null)} className="absolute right-0 top-full z-30 w-36 rounded-lg border border-[#2f5b75] bg-[#0b2b47] p-1 shadow-xl">
                  <button role="menuitem" className="w-full rounded px-3 py-2 text-left text-sm text-[#c8dfe1] hover:bg-white/10" onClick={() => { setFolderMenu(null); setEditingFolder(f); setFolderName(f); setFolderError(""); setFolderModal(true); }}>Edit</button>
                  <button role="menuitem" className="w-full rounded px-3 py-2 text-left text-sm text-[#ff8e9c] hover:bg-white/10" onClick={() => { setFolderMenu(null); setFolderError(""); setDeletingFolder(f); }}>Delete</button>
                </div>}
              </div>
            ))}
          </div>
        </div>
        <div className="border-t border-[#2a5068]/60 px-5 py-4">
          <p className={`${label} px-0`}>Workspaces</p>
          <div className="flex items-center gap-3 text-[#c8dfe1]">
            <Icon name="building" className="h-6 w-6" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-white">CSA Engineering</p>
              <p className="text-xs text-[#7f9fae]">{reports.length} reports</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div data-tour="dashboard-actions" className="flex items-center gap-3 border-b border-[#2a5068]/60 px-5 py-4">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8fa9b5]"><Icon name="search" className="h-5 w-5" /></span>
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search reports by title, RAE No. or project… (press / to focus)"
              className="w-full rounded-md border border-[#2f5b75] bg-[#0a2744] py-3 pl-11 pr-16 text-sm text-white placeholder:text-[#8fa9b5] outline-none transition focus:border-[#f84f63] focus:ring-2 focus:ring-[#f84f63]/25"
            />
            <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded bg-[#16415f] px-2 py-0.5 text-[10px] text-[#9bbcc0] sm:block">Ctrl K</kbd>
          </div>
          <button type="button" onClick={onCreate} className="inline-flex items-center gap-2 rounded-md bg-[#f84f63] px-5 py-3 text-sm font-semibold text-[#0a1f36] transition hover:bg-[#ff667a]">
            <Icon name="plus" sw={2.4} /> New Report
          </button>
        </div>

        <div data-tour="dashboard-filters" className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex flex-wrap items-center gap-1">
            <select value={scope} onChange={(e) => setScope(e.target.value)} className={`${DASH_SELECT} md:hidden`} aria-label="Section">
              {NAV.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
              {folders.map((f) => <option key={f} value={`folder:${f}`}>{f}</option>)}
            </select>
            {TABS.map(([key, text, icon]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex items-center gap-2 rounded-md px-4 py-2 text-sm transition ${tab === key ? "bg-[#16415f] font-semibold text-white ring-1 ring-[#f84f63]/60" : "text-[#c8dfe1] hover:bg-white/5 hover:text-white"}`}
              >
                <Icon name={icon} /> {text}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={DASH_SELECT} aria-label="Status filter">
              <option value="all">All statuses ({Object.keys(STATUS).length})</option>
              {Object.entries(STATUS).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value)} className={DASH_SELECT} aria-label="Sort">
              <option value="modified">Last modified</option>
              <option value="name">Name</option>
              <option value="status">Status</option>
            </select>
            <div className="flex overflow-hidden rounded-md border border-[#2f5b75]">
              {[["grid", "grid"], ["list", "list"]].map(([key, icon]) => (
                <button key={key} onClick={() => setView(key)} aria-label={`${key} view`} className={`p-2.5 ${view === key ? "bg-[#16415f] text-[#f84f63]" : "text-[#9bbcc0] hover:bg-white/5"}`}>
                  <Icon name={icon} className="h-[18px] w-[18px]" />
                </button>
              ))}
            </div>
          </div>
        </div>

        <div data-tour="saved-reports" className="flex-1 overflow-y-auto px-5 pb-8 pt-3">
          {visible.length === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-[#2f5b75] p-10 text-center text-sm text-[#a9c1ca]">
              {tab === "shared"
                ? "Report sharing isn't available yet."
                : reports.length === 0
                  ? "No reports yet. Click New Report, fill in the project details and it will appear here."
                  : "No reports match these filters."}
            </div>
          ) : view === "grid" ? (
            <div className="grid gap-5 lg:grid-cols-2 2xl:grid-cols-3">
              {visible.map((r) => (
                <ReportCard key={r.id} r={r} isActive={r.id === activeId} menuOpen={menuId === r.id} setMenuId={setMenuId} folders={folders} actions={actions} />
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {visible.map((r) => (
                <ReportRow key={r.id} r={r} isActive={r.id === activeId} menuOpen={menuId === r.id} setMenuId={setMenuId} folders={folders} actions={actions} />
              ))}
            </div>
          )}
        </div>
      </div>
      {deletingFolder !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onKeyDown={(e) => e.key === "Escape" && !folderBusy && setDeletingFolder(null)}>
          <div className="absolute inset-0 bg-[#0a1f36]/60 backdrop-blur-sm" onClick={() => !folderBusy && setDeletingFolder(null)} />
          <div role="alertdialog" aria-modal="true" aria-labelledby="delete-folder-title" aria-describedby="delete-folder-description" className="relative mx-4 w-full max-w-sm rounded-2xl border border-[#2a5068] bg-[#0b2b47] p-6 shadow-2xl">
            <h3 id="delete-folder-title" className="font-semibold text-white">Delete folder?</h3>
            <p id="delete-folder-description" className="mt-3 text-sm text-[#c8dfe1]">Delete ?{deletingFolder}?? All reports in this folder will be kept and remain available in All reports. Only the folder will be removed.</p>
            {folderError && <p role="alert" className="mt-2 text-xs text-[#ff8e9c]">{folderError}</p>}
            <div className="mt-6 flex gap-3">
              <button autoFocus disabled={folderBusy} onClick={() => setDeletingFolder(null)} className="flex-1 rounded-md border border-[#2f5b75] px-4 py-2 text-sm font-semibold text-[#c8dfe1] hover:bg-white/5">Cancel</button>
              <button disabled={folderBusy} onClick={async () => {
                if (folderBusy) return;
                setFolderBusy(true);
                const err = await onDeleteFolder(deletingFolder);
                setFolderBusy(false);
                if (err) setFolderError(err);
                else { if (scope === `folder:${deletingFolder}`) setScope("all"); setDeletingFolder(null); }
              }} className="flex-1 rounded-md border border-[#f84f63] bg-[#f84f63] px-4 py-2 text-sm font-semibold text-[#0a1f36] hover:bg-[#ff667a]">{folderBusy ? "Deleting?" : "Delete folder"}</button>
            </div>
          </div>
        </div>
      )}
      {folderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onKeyDown={(e) => e.key === "Escape" && !folderBusy && setFolderModal(false)}>
          <div className="absolute inset-0 bg-[#0a1f36]/60 backdrop-blur-sm" onClick={() => !folderBusy && setFolderModal(false)} />
          <form role="dialog" aria-modal="true" aria-labelledby="folder-dialog-title" onSubmit={submitFolder} className="relative mx-4 w-full max-w-sm rounded-2xl border border-[#2a5068] bg-[#0b2b47] p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 id="folder-dialog-title" className="font-semibold text-white">{editingFolder === null ? "New folder" : "Edit folder"}</h3>
              <button type="button" onClick={() => !folderBusy && setFolderModal(false)} aria-label="Close" className="rounded-full border border-[#2f5b75] px-2 py-1 text-xs text-[#c8dfe1] hover:bg-white/5">&times;</button>
            </div>
            <label className="block text-xs font-medium text-[#b9d0d8]">Folder name</label>
            <input
              autoFocus
              value={folderName}
              onChange={(e) => { setFolderName(e.target.value); setFolderError(""); }}
              maxLength={60}
              placeholder="e.g. Trailer Chassis ADR 62"
              className="mt-1.5 w-full rounded-md border border-[#2f5b75] bg-[#16415f] px-3.5 py-3 text-sm text-white placeholder:text-[#8fa9b5] outline-none focus:border-[#f84f63] focus:ring-2 focus:ring-[#f84f63]/25"
            />
            {folderError && <p className="mt-2 text-xs text-[#ff8e9c]">{folderError}</p>}
            <div className="mt-6 flex gap-3">
              <button type="button" onClick={() => !folderBusy && setFolderModal(false)} className="flex-1 rounded-md border border-[#2f5b75] bg-transparent px-4 py-2 text-sm font-semibold text-[#c8dfe1] hover:bg-white/5">Cancel</button>
              <button type="submit" disabled={folderBusy} className="flex-1 rounded-md border border-[#f84f63] bg-[#f84f63] px-4 py-2 text-sm font-semibold text-[#0a1f36] hover:bg-[#ff667a]">{folderBusy ? "Saving?" : editingFolder === null ? "Create folder" : "Save changes"}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  App                                                                */
/* ------------------------------------------------------------------ */

export default function ReportGenix() {
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState(null);
  const [csrf, setCsrf] = useState("");
  const router = useRouter();
  const [authMode, setAuthMode] = useState("login");
  const [authForm, setAuthForm] = useState({ full_name: "", email: "", password: "" });
  const [authStatus, setAuthStatus] = useState("");
  const [schema, setSchema] = useState(null);
  const [data, setData] = useState(() => stripStaleBodies(WORK.data));
  const [standardsCatalog, setStandardsCatalog] = useState([]);
  const [materialsCatalog, setMaterialsCatalog] = useState([]);
  const [standards, setStandards] = useState([]);
  const [selected, setSelected] = useState([]);
  const [files, setFiles] = useState(() => navigationMedia.files);
  const [layout, setLayout] = useState({ heading_align: "left", text_align: "justify", image_align: "center", caption_position: "below", caption_align: "center" });
  const [materialMode, setMaterialMode] = useState("library");
  const [selectedMaterialId, setSelectedMaterialId] = useState("");
  const [materialMeta, setMaterialMeta] = useState({ material_type: "", category: "steel", source_standard_id: "", notes: "" });
  const [materialStatus, setMaterialStatus] = useState(null);
  const [extraImages, setExtraImages] = useState(() => navigationMedia.extraImages || {});
  const [removedSchemaImages, setRemovedSchemaImages] = useState(() => navigationMedia.removedSchemaImages || {});
  const [changeHistory, setChangeHistory] = useState([]);
  const [changeRedo, setChangeRedo] = useState([]);
  const changeHistoryRef = useRef([]);
  const changeRedoRef = useRef([]);
  changeHistoryRef.current = changeHistory;
  changeRedoRef.current = changeRedo;
  const [step, setStep] = useState(1);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [busy, setBusy] = useState("");
  const [raeLookup, setRaeLookup] = useState({ status: "idle", message: "", matchType: null });
  const raeLookupSequence = useRef(0);
  const [profileModal, setProfileModal] = useState(false);
  const [profileForm, setProfileForm] = useState({ full_name: "", email: "", current_password: "", initials: "" });
  const [resetForm, setResetForm] = useState({ current_password: "", new_password: "" });
  const [profileStatus, setProfileStatus] = useState("");
  const [profileBusy, setProfileBusy] = useState("");
  const [resetMode, setResetMode] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [avatarPreview, setAvatarPreview] = useState(null);
  /* Dashboard */
  const [reports, setReports] = useState([]);
  const [folders, setFolders] = useState([]);
  const [reportsLoaded, setReportsLoaded] = useState(false);
  const [activeReportId, setActiveReportId] = useState("");
  const pendingId = useRef("");
  const saveAlertRef = useRef("");
  const raeTimer = useRef(null);
  const [syncTick, setSyncTick] = useState(0);
  const syncedReports = useRef(new Set());   // report ids that exist on the server
  const invalidReportIds = useRef(new Set()); // deleted or stale session ids must never be autosaved back
  const syncedImages = useRef({});           // { [reportId]: { current: {imageId: File}, original: {...} } }
  const lastSaved = useRef({});              // { [reportId]: change key }
  const hydratedRef = useRef("");
  const restoreRef = useRef({ sequence: 0, controller: null, pending: null, cache: {} });
  const [restoreState, setRestoreState] = useState({ status: "idle", id: "" });
  const mediaSnapshotRef = useRef(null);
  const [reportListAttempt, setReportListAttempt] = useState(0);
  const historyCurrent = useRef(null);
  const skipHistory = useRef(false);

  const restoreChangeSnapshot = useCallback((snapshot) => {
    if (!snapshot) return;
    const restored = {
      data: snapshot.data || {}, standards: snapshot.standards || [], selected: snapshot.selected || [],
      layout: snapshot.layout || {}, extraImages: snapshot.extraImages || {}, removedSchemaImages: snapshot.removedSchemaImages || {},
      materialMode: snapshot.materialMode || "library", selectedMaterialId: snapshot.selectedMaterialId || "",
      materialMeta: snapshot.materialMeta || { material_type: "", category: "steel", source_standard_id: "", notes: "" },
    };
    skipHistory.current = true;
    historyCurrent.current = { ...restored, _signature: JSON.stringify(restored) };
    setData(restored.data);
    setStandards(restored.standards);
    setSelected(restored.selected);
    setLayout(restored.layout);
    setExtraImages(restored.extraImages);
    setRemovedSchemaImages(restored.removedSchemaImages);
    setMaterialMode(restored.materialMode);
    setSelectedMaterialId(restored.selectedMaterialId);
    setMaterialMeta(restored.materialMeta);
  }, []);

  useEffect(() => {
    if (!schema) return;
    changeHistoryRef.current = [];
    changeRedoRef.current = [];
    setChangeHistory([]);
    setChangeRedo([]);
    const snapshot = { data, standards, selected, layout, extraImages, removedSchemaImages, materialMode, selectedMaterialId, materialMeta };
    historyCurrent.current = { ...snapshot, _signature: JSON.stringify(snapshot) };
    skipHistory.current = false;
  }, [activeReportId, schema]); // eslint-disable-line react-hooks/exhaustive-deps -- reset only when a report is loaded or switched.

  const undoChange = useCallback(() => {
    const history = changeHistoryRef.current;
    const previous = history[history.length - 1];
    if (!previous) return;
    changeHistoryRef.current = history.slice(0, -1);
    setChangeHistory(changeHistoryRef.current);
    const current = historyCurrent.current;
    if (current) {
      changeRedoRef.current = [current, ...changeRedoRef.current].slice(0, 50);
      setChangeRedo(changeRedoRef.current);
    }
    restoreChangeSnapshot(previous);
  }, [restoreChangeSnapshot]);

  const redoChange = useCallback(() => {
    const redo = changeRedoRef.current;
    const next = redo[0];
    if (!next) return;
    changeRedoRef.current = redo.slice(1);
    setChangeRedo(changeRedoRef.current);
    const current = historyCurrent.current;
    if (current) {
      changeHistoryRef.current = [...changeHistoryRef.current, current].slice(-50);
      setChangeHistory(changeHistoryRef.current);
    }
    restoreChangeSnapshot(next);
  }, [restoreChangeSnapshot]);

  useEffect(() => {
    if (!previewExpanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setPreviewExpanded(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [previewExpanded]);

  useEffect(() => {
    if (!profileModal) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !profileBusy) closeProfile();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [profileModal, profileBusy]);

  /* Routes the user has opened (used for text-only section completion) */
  const [visited, setVisited] = useState([]);
  useEffect(() => {
    setVisited((v) => (v.includes(pathname) ? v : [...v, pathname]));
  }, [pathname]);
  const [tourOpen, setTourOpen] = useState(false);
  /* Image editor + section preview state */
  const [editingImage, setEditingImage] = useState(null); /* { id, label, url, originalFile } */
  const [originals, setOriginals] = useState(() => navigationMedia.originals); /* { [imageId]: untouched original File } */
  const [editorStates, setEditorStates] = useState(() => navigationMedia.editorStates); /* { [imageId]: saved layers } */
  mediaSnapshotRef.current = { files, originals, editorStates };
  const [preview, setPreview] = useState(null); /* { pages: [{page,dataUrl}], section_pages: {...} } */
  const [previewSectionId, setPreviewSectionId] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewRequestRef = useRef(0);
  const [pdfEdits, setPdfEdits] = useState({ items: {}, pages: {} }); /* PdfEditor overlay edits, kept across sections */
  const [livePageCount, setLivePageCount] = useState(0);
  const [livePage, setLivePage] = useState(1);
  const livePreviewApi = useRef(null);
  const registerLivePreviewApi = useCallback((api) => { livePreviewApi.current = api; }, []);
  const [newMaterial, setNewMaterial] = useState(null); /* "New material" form opened from the right-click menu */
    const [newStandard, setNewStandard] = useState(null); /* "New standard" form opened from the right-click menu */
  const [imgTitle, setImgTitle] = useState(null); /* { id, title } - heading prompt right after an image is added */
  const [clauseCache, setClauseCache] = useState({}); /* library standard id -> clauses, for the right-click Compliance menu */

  useEffect(() => {
    navigationMedia = { files, originals, editorStates, extraImages, removedSchemaImages };
  }, [files, originals, editorStates, extraImages, removedSchemaImages]);

  useEffect(() => { removeLegacyMediaDatabase(); }, []);


  const request = useCallback(
    async (path, options = {}) => {
      const method = (options.method || "GET").toUpperCase();
      const headers = new Headers(options.headers || {});
      if (method !== "GET" && method !== "HEAD" && csrf) headers.set("X-CSRF-Token", csrf);
      const response = await fetch(path, { ...options, headers, cache: options.cache || "no-store", credentials: "include" });
      if (!response.ok) {
        if (response.status === 401) {
          setUser(null);
          setCsrf("");
        }
        const error = new Error(await messageFor(response));
        error.status = response.status;
        throw error;
      }
      return response;
    },
    [csrf]
  );

  const loadStudio = useCallback(async () => {
    // Catalogs can arrive independently; neither should block the report form.
    request("/api/standards").then((response) => response.json()).then((catalog) => setStandardsCatalog(catalog.standards || [])).catch((error) => setAuthStatus(error.message));
    request("/api/materials").then((response) => response.json()).then((catalog) => setMaterialsCatalog(catalog.materials || [])).catch((error) => setAuthStatus(error.message));
    const schemaResponse = await request("/api/schema");
    const nextSchema = await schemaResponse.json();
    setSchema(nextSchema);
    let saved = {};
    try {
      saved = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) || "{}") || {};
    } catch {
      window.sessionStorage.removeItem(DRAFT_KEY);
    }

    setData((current) =>
      stripStaleBodies({
        ...Object.fromEntries(
          nextSchema.general.map((field) => [field.id, field.default ?? (field.type === "date" ? new Date().toISOString().slice(0, 10) : "")])
        ),
        ...(saved.data || {}),
        ...current,
      })
    );
    try { window.localStorage.setItem("rg-bodies-clean-v2", "1"); } catch { /* ignore */ }

    setStandards(normalizeComplianceRows(saved.standards));
    // A saved draft may pre-date a new standard section (for example the
    // Report Index).  Common sections are part of every report, so merge them
    // into an old selection rather than silently building the old template.
    const savedSelection = Array.isArray(saved.selected) ? saved.selected : [];
    const commonSectionIds = nextSchema.sections
      .filter((section) => !/^a\d+$/i.test(String(section.id || "")))
      .map((section) => section.id);
    setSelected([...new Set([...savedSelection, ...commonSectionIds])]);
    setLayout((current) => ({ ...current, ...(saved.layout || {}) }));
    setMaterialMode(saved.materialMode === "manual" ? "manual" : "library");
    setSelectedMaterialId(saved.selectedMaterialId || "");
    setMaterialMeta((current) => ({ ...current, ...(saved.materialMeta || {}) }));
    setActiveReportId(saved.activeReportId || "");
    setExtraImages(saved.extraImages || {});
    setRemovedSchemaImages(saved.removedSchemaImages || {});
  }, [request]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const meResponse = await fetch("/api/auth/me", { cache: "no-store", credentials: "include" });
        if (meResponse.ok) {
          const mePayload = await meResponse.json();
          if (!active) return;
          setUser(mePayload.user);
          if (mePayload.user.initials) {
            setData((current) => ({ ...current, prepared_by: mePayload.user.initials }));
          }
          setCsrf(mePayload.csrf_token || "");
        } else if (meResponse.status === 401) {
          const csrfResponse = await fetch("/api/auth/csrf", { cache: "no-store", credentials: "include" });
          if (!csrfResponse.ok) throw new Error("Could not initialize sign in.");
          const csrfPayload = await csrfResponse.json();
          if (active) setCsrf(csrfPayload.csrf_token || "");
        } else {
          throw new Error("Could not check the session.");
        }
      } catch (error) {
        if (active) setAuthStatus("Could not connect to the report service.");
      } finally {
        if (active) setReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const updateRaeNo = useCallback((value) => {
    const next = String(value ?? "");
    raeLookupSequence.current += 1;
    if (!next.trim()) {
      if (raeTimer.current) window.clearTimeout(raeTimer.current);
      setRaeLookup({ status: "idle", message: "", matchType: null });
      setData((current) => ({
        ...current,
        rae_no: next,
        project_name: "",
        applicant: "",
        applicant_address: "",
      }));
      return;
    }
    setData((current) => ({ ...current, rae_no: next }));
  }, []);

  const lookupRae = useCallback(async (raeId) => {
    const sequence = ++raeLookupSequence.current;
    if (!raeId || !/^\d+$/.test(raeId.trim())) {
      setRaeLookup({ status: "idle", message: "", matchType: null });
      return;
    }
    const id = raeId.trim();
    setRaeLookup({ status: "loading", message: "Looking up project…", matchType: null });
    try {
      const response = await request(`/api/project-by-rae/${encodeURIComponent(id)}`);
      const result = await response.json();
      if (sequence !== raeLookupSequence.current) return;
      if (!response.ok) throw new Error(result.detail || "Project lookup failed.");
      if (result.project_name) {
        setData((current) => ({
          ...current,
          project_name: result.project_name,
          ...(result.applicant != null ? { applicant: result.applicant } : {}),
          ...(result.applicant_address != null ? { applicant_address: result.applicant_address } : {}),
        }));
        const label = result.subproject_name ? `${result.project_name} — ${result.subproject_name}` : result.project_name;
        setRaeLookup({ status: "ok", message: `Found: ${label} (${result.match_type || "exact"} match)`, matchType: result.match_type || "exact", raeId: id });
      } else {
        setRaeLookup({ status: "error", message: "No project found for this RAE ID.", matchType: null });
      }
    } catch (error) {
      if (sequence !== raeLookupSequence.current) return;
      setRaeLookup({ status: "error", message: error.message || "Lookup failed.", matchType: null });
    }
  }, [request]);

  useEffect(() => {
    if (user && csrf) {
      loadStudio().then(() => {
        if (user.initials) {
          setData((current) => ({ ...current, prepared_by: user.initials }));
        }
      }).catch((error) => setAuthStatus(error.message));
    }
  }, [user, csrf, loadStudio]);

  // Progressive fields panel: the rest of the form opens once the RAE lookup has answered (or the id isn't numeric).
  const [fieldsGate, setFieldsGate] = useState(false);
  // Step-by-step fields: only for a report being created. Kept in sessionStorage so it survives page navigation (not in the report data).
  const [flow, setFlowState] = useState(() => {
    try { const o = JSON.parse(window.sessionStorage.getItem("rg-fields-flow") || "null"); return o && Array.isArray(o.done) ? o : null; } catch { return null; }
  });
  const flowRef = useRef(flow);
  const setFlow = useCallback((next) => {
    const v = typeof next === "function" ? next(flowRef.current) : next;
    flowRef.current = v;
    try { if (v) window.sessionStorage.setItem("rg-fields-flow", JSON.stringify(v)); else window.sessionStorage.removeItem("rg-fields-flow"); } catch { /* ignore */ }
    setFlowState(v);
  }, []);
  useEffect(() => {
    const rae = String(data.rae_no ?? "").trim();
    if (!rae) { setFieldsGate(false); return; }
    if (raeLookup.status === "ok" || raeLookup.status === "error" || !/^\d+$/.test(rae)) setFieldsGate(true);
  }, [data.rae_no, raeLookup.status]);

  useEffect(() => {
    if (raeTimer.current) window.clearTimeout(raeTimer.current);
    raeTimer.current = window.setTimeout(() => {
      lookupRae(data.rae_no);
    }, 500);
    return () => {
      if (raeTimer.current) window.clearTimeout(raeTimer.current);
    };
  }, [data.rae_no, lookupRae]);


  useEffect(() => {
    if (!ready || !user) return;
    const key = `reportgenix-landed:${user.id ?? user.email}`;
    const firstRun = !window.sessionStorage.getItem(key);
    window.sessionStorage.setItem(key, "1");
    /* retired pages: always go to the dashboard */
    if (pathname === "/" || pathname === "/projects") { router.replace("/dashboard"); return; }
    /* a report URL opened straight after signing in starts at the dashboard */
    if (firstRun && pathname === "/cert") router.replace("/dashboard");
  }, [ready, user, router, pathname]);

  useEffect(() => { window.scrollTo({ top: 0 }); }, [pathname]);

  useEffect(() => {
    if (!schema) return;
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ data, standards, selected, layout, materialMode, selectedMaterialId, materialMeta, activeReportId, extraImages, removedSchemaImages }));
  }, [schema, data, standards, selected, layout, materialMode, selectedMaterialId, materialMeta, activeReportId, extraImages, removedSchemaImages]);

  // Keep a compact report-level history. Files themselves stay in IndexedDB;
  // their captions, placement, section data and visibility are all restored.
  useEffect(() => {
    if (!schema) return;
    const snapshot = { data, standards, selected, layout, extraImages, removedSchemaImages, materialMode, selectedMaterialId, materialMeta };
    const signature = JSON.stringify(snapshot);
    const current = { ...snapshot, _signature: signature };
    const previous = historyCurrent.current;
    if (!previous) {
      historyCurrent.current = current;
      return;
    }
    if (previous._signature === signature) {
      if (skipHistory.current) skipHistory.current = false;
      return;
    }
    historyCurrent.current = current;
    if (skipHistory.current) {
      skipHistory.current = false;
      return;
    }
    changeHistoryRef.current = [...changeHistoryRef.current, previous].slice(-50);
    setChangeHistory(changeHistoryRef.current);
    changeRedoRef.current = [];
    setChangeRedo([]);
  }, [schema, data, standards, selected, layout, extraImages, removedSchemaImages, materialMode, selectedMaterialId, materialMeta]);

  useEffect(() => { MEDIA.files = files; }, [files]);
  useEffect(() => { MEDIA.originals = originals; }, [originals]);
  useEffect(() => { MEDIA.editorStates = editorStates; }, [editorStates]);
  useEffect(() => { WORK.data = data; }, [data]);

  useEffect(() => {
    const manualMaterials = (Array.isArray(data.materials) ? data.materials : [])
      .filter((item) =>
        item?.mode === "manual" &&
        String(item.material || "").trim() &&
        String(item.meta?.material_type || "").trim() &&
        String(item.fu ?? "").trim()
      );

    if (!manualMaterials.length || !csrf) return undefined;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setMaterialStatus({ text: `Saving ${manualMaterials.length} manual material${manualMaterials.length === 1 ? "" : "s"}…` });

      try {
        const savedMaterials = await Promise.all(
          manualMaterials.map(async (item) => {
            const response = await request("/api/materials/manual", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                grade: item.material,
                material_type: item.meta.material_type,
                tensile_mpa: item.fu,
                yield_mpa: item.fy,
                youngs_modulus_gpa: item.young,
                poisson_ratio: item.nu,
                density_kg_m3: item.rho,
                ...item.meta,
              }),
            });
            return response.json();
          })
        );

        if (cancelled) return;

        const savedRows = savedMaterials
          .map((payload) => payload?.material)
          .filter(Boolean);

        if (savedRows.length) {
          setMaterialsCatalog((current) => {
            const byId = new Map(current.map((entry) => [String(entry.id), entry]));
            savedRows.forEach((entry) => byId.set(String(entry.id), entry));
            return [...byId.values()].sort((a, b) =>
              String(a.grade || "").localeCompare(String(b.grade || ""))
            );
          });
          setMaterialStatus({
            text: `${savedRows.length} manual material${savedRows.length === 1 ? "" : "s"} saved to the library.`,
          });
        }
      } catch (error) {
        if (!cancelled) {
          setMaterialStatus({ text: error.message, error: true });
        }
      }
    }, 850);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [data.materials, csrf, request]);

  const submitAuth = async (event) => {
    event.preventDefault();
    setAuthStatus("");
    setBusy("auth");
    try {
      // fresh token tied to the current session cookie
      const tokenResponse = await fetch("/api/auth/csrf", { cache: "no-store", credentials: "same-origin" });
      const { csrf_token: fresh } = await tokenResponse.json();
      setCsrf(fresh);

      const response = await fetch(authMode === "signup" ? "/api/auth/signup" : "/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": fresh },
        body: JSON.stringify(authForm),
      });
      if (!response.ok) throw new Error(await messageFor(response));
      const payload = await response.json();
      setUser(payload.user);
      setCsrf(payload.csrf_token || fresh);
      setAuthForm((form) => ({ ...form, password: "" }));
      router.replace("/dashboard");
    } catch (error) {
      setAuthStatus(error.message);
    } finally {
      setBusy("");
    }
  };

  const openProfile = () => {
    setProfileForm({ full_name: user.full_name || "", email: user.email || "", current_password: "", initials: user.initials || "" });
    setResetForm({ current_password: "", new_password: "" });
    setAvatarPreview(user.avatar_url || null);
    setProfileStatus("");
    setResetMode(false);
    setPasswordVisible(false);
    setProfileModal(true);
  };

  const closeProfile = () => {
    setProfileModal(false);
    setProfileStatus("");
    setProfileForm({ full_name: "", email: "", current_password: "", initials: "" });
    setResetForm({ current_password: "", new_password: "" });
    setAvatarPreview(null);
    setResetMode(false);
    setPasswordVisible(false);
  };

  const updateProfile = async () => {
    setProfileBusy("save");
    setProfileStatus("");
    try {
      const payload = {};

      if (profileForm.full_name.trim()) {
        payload.full_name = profileForm.full_name.trim();
      }
      if (profileForm.email.trim()) {
        payload.email = profileForm.email.trim();
      }
      if (profileForm.initials.trim()) {
        payload.initials = profileForm.initials.trim().toUpperCase();
      }

      if (Object.keys(payload).length === 0) {
        setProfileStatus("Nothing to change.");
        return;
      }

      const response = await request("/api/auth/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const result = await response.json();

      if (!result.user) {
        throw new Error("The server did not return the updated user profile.");
      }

      setUser(result.user);

      if (result.user.initials) {
        setData((current) => ({
          ...current,
          prepared_by: result.user.initials,
        }));
      }

      if (result.csrf_token) {
        setCsrf(result.csrf_token);
      }

      setProfileModal(false);
      setProfileStatus("Profile saved.");
    } catch (error) {
      setProfileStatus(error.message || "Profile update failed.");
    } finally {
      setProfileBusy("");
    }
  };

  const uploadAvatar = async (file) => {
    setProfileBusy("save");
    setProfileStatus("");
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/auth/avatar", {
        method: "POST",
        headers: { "X-CSRF-Token": csrf },
        body: form,
        credentials: "include",
      });
      if (!response.ok) throw new Error(await response.text());
      const result = await response.json();
      setUser(result.user);
      if (result.user.initials) {
        setData((current) => ({ ...current, prepared_by: result.user.initials }));
      }
      setCsrf(result.csrf_token || csrf);
      setAvatarPreview(result.user.avatar_url || null);
      setProfileStatus("Avatar uploaded.");
    } catch (error) {
      setProfileStatus(error.message || "Avatar upload failed.");
    } finally {
      setProfileBusy("");
    }
  };

  const doResetPassword = async () => {
    setProfileBusy("save");
    setProfileStatus("");
    try {
      const response = await request("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ current_password: resetForm.current_password, new_password: resetForm.new_password }),
      });
      const result = await response.json();
      setUser(result.user);
      if (result.user.initials) {
        setData((current) => ({ ...current, prepared_by: result.user.initials }));
      }
      setCsrf(result.csrf_token || csrf);
      setResetMode(false);
      setResetForm({ current_password: "", new_password: "" });
      setProfileStatus("Password changed.");
    } catch (error) {
      setProfileStatus(error.message || "Password reset failed.");
    } finally {
      setProfileBusy("");
    }
  };

  const logout = async () => {
    try {
      await request("/api/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
      setSchema(null);
      setStandards([]);
      setFiles({});
      setOriginals({});
      setEditorStates({});
      setEditingImage(null);
      setPreviewUrl("");
      setVisited([]);
      setStep(1);
      setReports([]);
      setFolders([]);
      setReportsLoaded(false);
      setActiveReportId("");
      syncedReports.current = new Set();
      syncedImages.current = {};
      lastSaved.current = {};
      hydratedRef.current = ""; 
      restoreRef.current.controller?.abort();
      restoreRef.current = { sequence: restoreRef.current.sequence + 1, controller: null, pending: null, cache: {} };
      setRestoreState({ status: "idle", id: "" });
      MEDIA.files = {}; MEDIA.originals = {}; MEDIA.editorStates = {};
      navigationMedia = { files: {}, originals: {}, editorStates: {}, extraImages: {}, removedSchemaImages: {} };
      WORK.data = null;
      Object.keys(window.sessionStorage).filter((k) => k.startsWith("reportgenix-landed:")).forEach((k) => window.sessionStorage.removeItem(k));
      window.sessionStorage.removeItem(DRAFT_KEY);
    }
  };

  /* ---------------- Image editor handlers ---------------- */

  const stopEditing = useCallback(() => {
    if (editingImage?.url) URL.revokeObjectURL(editingImage.url);
    setEditingImage(null);
  }, [editingImage]);

  const openImageEditor = useCallback(
    (image) => {
      // always edit from the untouched original so layers stay editable
      const base = originals[image.id] || files[image.id];
      if (!base) {
        window.alert("Attach an image first, then open it in the editor.");
        return;
      }
      if (editingImage?.url) URL.revokeObjectURL(editingImage.url);
      setEditingImage({ id: image.id, label: image.label, url: URL.createObjectURL(base), originalFile: base });
    },
    [files, originals, editingImage]
  );

  const closeImageEditor = stopEditing;

  const handleEditorSave = useCallback(
    async (file, state) => {
      if (!editingImage) return;
      const { id, originalFile } = editingImage;
      setOriginals((current) => ({ ...current, [id]: current[id] || originalFile }));
      setEditorStates((current) => ({ ...current, [id]: state }));

      if (editingImage.target === "pdf") {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        setPdfEdits((current) => ({
          ...current,
          items: {
            ...current.items,
            [editingImage.pdfKey]: (current.items?.[editingImage.pdfKey] || []).map((item) =>
              item.id === editingImage.pdfItemId ? { ...item, src: dataUrl } : item
            ),
          },
        }));
      } else {
        setFiles((current) => ({ ...current, [id]: file }));
      }
      stopEditing();
    },
    [editingImage, stopEditing]
  );

  const openPdfImageEditor = useCallback(async ({ key, item }) => {
    if (!item?.src) return;
    const id = `pdf-image:${key}:${item.id}`;
    let base = originals[id];
    if (!base) {
      const blob = await fetch(item.src).then((response) => response.blob());
      base = new File([blob], `pdf-image-${item.id}.png`, { type: blob.type || "image/png" });
      setOriginals((current) => ({ ...current, [id]: base }));
    }
    if (editingImage?.url) URL.revokeObjectURL(editingImage.url);
    setEditingImage({
      id,
      label: "PDF image",
      url: URL.createObjectURL(base),
      originalFile: base,
      target: "pdf",
      pdfKey: key,
      pdfItemId: item.id,
    });
  }, [originals, editingImage]);

  // Uploading a new file through the card's file input starts that slot fresh.
  const handleFileChange = useCallback(
    (id, file) => {
      setFiles((current) => ({ ...current, [id]: file }));
      setOriginals((current) => { const n = { ...current }; delete n[id]; return n; });
      setEditorStates((current) => { const n = { ...current }; delete n[id]; return n; });
      if (editingImage?.id === id) stopEditing();
    },
    [editingImage, stopEditing]
  );

  const reportRows = useMemo(
    () =>
      standards.flatMap((row) => {
        if (row.picked?.length) {
          return row.picked.map((picked) => ({
            id: `${row.id}-${picked.id}`,
            standard: picked.standard,
            requirement: picked.requirement,
            conformity: row.conformity,
          }));
        }
        return row.standard || row.requirement
          ? [{
              id: row.clauseId || row.id,
              standard: row.standard,
              requirement: row.requirement,
              conformity: row.conformity,
            }]
          : [];
      }),
    [standards]
  );

  // The Summary of Compliance is the source of truth for analysis pages.
  // Every selected library clause (or completed manual compliance row) gets
  // one Analysis page. The first seven retain their schema IDs so existing
  // preview page anchors and evidence slots continue to work; later pages
  // receive unique IDs and are still available in the editor/sidebar.
  const reportSections = useMemo(() => {
    const allSections = schema?.sections || [];
    const analysisTemplates = allSections.filter((section) =>
      /^a\d+$/i.test(String(section.id || "")) ||
      /^analysis\s*\d+/i.test(String(section.title || ""))
    );
    const nonAnalysisSections = allSections.filter((section) => !analysisTemplates.includes(section));
    const analysisPages = reportRows.map((row, index) => {
      const number = index + 1;
      const template = analysisTemplates[index] || {};
      const rawRequirement = String(row.requirement || "").trim();
      const rawStandard = String(row.standard || "").trim();
      const heading = buildDynamicAnalysisHeading(row, number);
      const id = template.id || `analysis-${number}`;
      const calculationTemplate = resolveCalculationTemplate(row);
      const fieldTemplate = calculationTemplate
        ? analysisTemplates.find((item) => item.id === calculationTemplate) || template
        : template;
      return {
        ...template,
        id,
        title: heading,
        dynamicAnalysis: true,
        calculationTemplate,
        complianceStandard: String(row.standard || ""),
        complianceRequirement: rawRequirement || heading,
        // Each sidebar analysis section must own its own fields and image slots.
        // Reusing the source template IDs (for example a1_stress / a1_load)
        // made later dynamic sections display or edit the first analysis data.
        fields: (Array.isArray(fieldTemplate.fields) ? fieldTemplate.fields : []).map((field) => ({
          ...field,
          id: String(field.id || "").replace(/^a\d+_/, `${id}_`),
        })),
        images: (Array.isArray(fieldTemplate.images) ? fieldTemplate.images : []).map((image) => ({
          ...image,
          id: String(image.id || "").replace(/^a\d+_/, `${id}_`),
        })),
      };
    });


    const firstAnalysisPosition = allSections.findIndex((section) => analysisTemplates.includes(section));
    if (firstAnalysisPosition < 0) return [...nonAnalysisSections, ...analysisPages];
    const before = allSections.slice(0, firstAnalysisPosition).filter((section) => !analysisTemplates.includes(section));
    const after = allSections.slice(firstAnalysisPosition).filter((section) => !analysisTemplates.includes(section));
    return [...before, ...analysisPages, ...after];
  }, [schema, reportRows]);

  // Standards / client wording values, and the report data with the standard Background and Conclusion text filled in.
  const narrativeCtx = useMemo(
    () => buildNarrativeContext({ rows: standards, catalog: standardsCatalog, reportRows, general: schema?.general || [] }),
    [standards, standardsCatalog, reportRows, schema]
  );
  const reportData = useMemo(() => applyStandardNarratives(data, reportSections, narrativeCtx), [data, reportSections, narrativeCtx]);

  const reportSig = useMemo(
      () => JSON.stringify({ data, reportRows, selected, layout, extraImages, removedSchemaImages, files: Object.entries(files).map(([k, f]) => [k, f?.name, f?.size, f?.lastModified]) }),
      [data, reportRows, selected, layout, extraImages, removedSchemaImages, files]
  );

  const currentSectionId = pathname.split("/").length === 2 ? decodeURIComponent(pathname.slice(1)) : "";
  const currentActiveSection = reportSections.find((section) => section.id === currentSectionId);

  /*
   * The API records where each section starts.  Its next section start is the
   * end of this section's range, so retain every rendered page in between.
   * This intentionally leaves the PDF/preview API and report engine untouched.
   */
  const previewTotalPages = preview?.page_count || preview?.pages?.length || 0;
  const sectionPageNumbers = useMemo(() => {
    if (!preview || !previewTotalPages || !currentActiveSection) return [];
    const pageMap = preview.section_pages || {};
    const startPage = pageMap[currentActiveSection.id];
    if (!Number.isInteger(startPage) || startPage < 1 || startPage > previewTotalPages) return [];

    // Follow the sidebar's actual order rather than guessing from arbitrary
    // object values. This keeps dynamic Analysis 1..N ranges aligned with it.
    const activeIndex = reportSections.findIndex((section) => section.id === currentActiveSection.id);
    const nextStart = reportSections
      .slice(activeIndex + 1)
      .map((section) => pageMap[section.id])
      .find((page) => Number.isInteger(page) && page > startPage);
    const endPage = nextStart ? nextStart - 1 : previewTotalPages;

    return Array.from(
      { length: Math.max(0, endPage - startPage + 1) },
      (_, index) => startPage + index
    );
  }, [preview, previewTotalPages, currentActiveSection?.id, reportSections]);

  /* Stable per-page keys (sectionId:localIndex) so edits survive preview regeneration. */
  const allPageKeys = useMemo(() => {
    if (!preview || !previewTotalPages) return [];
    const keys = Array.from({ length: previewTotalPages }, (_, i) => `p${i + 1}`);
    const starts = Object.entries(preview.section_pages || {})
      .filter(([, page]) => typeof page === "number")
      .sort((a, b) => a[1] - b[1]);
    starts.forEach(([id, startPage], idx) => {
      const endPage = idx + 1 < starts.length ? starts[idx + 1][1] - 1 : previewTotalPages;
      for (let n = startPage; n <= endPage && n <= previewTotalPages; n++) keys[n - 1] = `${id}:${n - startPage}`;
    });
    return keys;
  }, [preview, previewTotalPages]);

  const buildGenerationPayload = (output) => {
    const extraImagesPayload = {};
    Object.entries(extraImages).forEach(([sid, images]) => {
      extraImagesPayload[sid] = images.filter((img) => files[img.id]).map((img) => ({
        id: img.id,
        label: data[`cap__${img.id}`] || img.label || "",
        h: Number(data[`img_height__${img.id}`] || img.h || 60),
      }));
    });
    const removedImagesPayload = Object.keys(removedSchemaImages)
      .filter((key) => removedSchemaImages[key])
      .map((key) => key.slice(key.indexOf(":") + 1));
    const commonSectionIds = (schema?.sections || [])
      .filter((section) => !/^a\d+$/i.test(String(section.id || "")))
      .map((section) => section.id);
    const selectedForReport = [...new Set([...selected, ...commonSectionIds])];
    return {
        data: {
          ...reportData,
          materials: Array.isArray(reportData.materials)
            ? reportData.materials
            : (reportData.material ? [{
                id: "legacy-material",
                material: reportData.material,
                fu: reportData.fu ?? "",
                fy: reportData.fy ?? "",
                young: reportData.young ?? "",
                nu: reportData.nu ?? "",
                rho: reportData.rho ?? "",
              }] : []),
          standards: reportRows,
        },
        standards: reportRows,
        selected: selectedForReport,
        layout,
        extra_images: extraImagesPayload,
        removed_images: removedImagesPayload,
        output: output === "preview" ? "pdf" : output,
    };
  };

  const buildGenerationForm = (output) => {
    const form = new FormData();
    form.append("payload", JSON.stringify(buildGenerationPayload(output)));
    Object.entries(files).forEach(([key, file]) => {
      if (file) form.append(`img__${key}`, file);
    });
    return form;
  };

  const buildReportForm = (output = "pdf") => {
    const form = new FormData();
    const extraImagesPayload = {};
    Object.entries(extraImages).forEach(([sid, images]) => {
      extraImagesPayload[sid] = images.map((img) => ({
        id: img.id,
        label: data[`cap__${img.id}`] || img.label || "",
        h: Number(data[`img_height__${img.id}`] || img.h || 60),
      }));
    });
    const removedImagesPayload = Object.keys(removedSchemaImages)
      .filter((key) => removedSchemaImages[key])
      .map((key) => key.slice(key.indexOf(":") + 1));
    // Keep common sections present even if the browser has not yet written the
    // saved-draft migration above (for example, on the first rebuild).
    const commonSectionIds = (schema?.sections || [])
      .filter((section) => !/^a\d+$/i.test(String(section.id || "")))
      .map((section) => section.id);
    const selectedForReport = [...new Set([...selected, ...commonSectionIds])];
    form.append("payload", JSON.stringify({
      data: {
          ...reportData,
          materials: Array.isArray(reportData.materials)
            ? reportData.materials
            : (reportData.material ? [{
                id: "legacy-material",
                material: reportData.material,
                fu: reportData.fu ?? "",
                fy: reportData.fy ?? "",
                young: reportData.young ?? "",
                nu: reportData.nu ?? "",
                rho: reportData.rho ?? "",
              }] : []),
          standards: reportRows,
        }, standards: reportRows, selected: selectedForReport, layout,
      extra_images: extraImagesPayload, removed_images: removedImagesPayload, output,
    }));
    Object.entries(files).forEach(([key, file]) => { if (file) form.append(`img__${key}`, file); });
    return form;
  };

  const generate = async (output) => {
    setBusy(output);
    try {
      const response = await request("/api/generate", { method: "POST", body: buildGenerationForm(output) });
      const blob = await response.blob();
      if (output === "preview") {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(URL.createObjectURL(blob));
      } else {
        const extension = output === "word" ? "docx" : "pdf";
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `${data.rae_no || "Trailer"}_Certification_Report.${extension}`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
    } catch (error) {
      window.alert(error.message);
    } finally {
      setBusy("");
    }
  };

  const generateHtmlMaster = async () => {
    setBusy("html-master");
    try {
      // The HTML master receives the identical payload as the normal report:
      // entered grey-field values and calculated variables are never copied
      // into a second client-side form.
      const response = await request("/api/template/html/pdf", { method: "POST", body: buildGenerationForm("pdf") });
      const blob = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `${data.rae_no || "Trailer"}_HTML_Master_Report.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) {
      window.alert(error.message);
    } finally {
      setBusy("");
    }
  };

  const openInStudio = async () => {
    setBusy("studio");
    try {
      const response = await request("/api/generate", { method: "POST", body: buildGenerationForm("pdf") });
      const blob = await response.blob();
      const name = `${data.rae_no || "Trailer"}_Certification_Report.pdf`;
      const form = new FormData();
      form.append("file", blob, name);
      form.append("name", name);
      const opened = await request("/api/pdf/open", { method: "POST", body: form });
      const payload = await opened.json();
      if (!payload?.info?.doc_id) throw new Error("PDF Studio could not open the generated report.");
      router.push(`/studio?doc=${payload.info.doc_id}`);
    } catch (error) {
      window.alert(error.message);
    } finally {
      setBusy("");
    }
  };


  const downloadTemplate = async (format) => {
    try {
      const response = await request(format === "word" ? "/api/template/word" : "/api/template");
      const blob = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = format === "word" ? "Trailer_Report_TEMPLATE.docx" : "Trailer_Report_TEMPLATE_v2.pdf";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) {
      window.alert(error.message);
    }
  };

    /* ---------------- Dashboard: report records ---------------- */

  const userKey = user ? String(user.id ?? user.email) : "";

  useEffect(() => {
    if (!userKey || !csrf) return;
    let dead = false;
    const controller = new AbortController();
    (async () => {
      try {
        const [r, f] = await Promise.all([retryRequest(request, "/api/report-store/reports", { signal: controller.signal }), retryRequest(request, "/api/report-store/folders", { signal: controller.signal })]);
        const rj = await r.json();
        const fj = await f.json();
        if (dead) return;
        rj.reports.forEach((x) => syncedReports.current.add(x.id));
        setReports(rj.reports);
        setFolders(fj.folders);
        setReportsLoaded(true);
        setRestoreState((state) => state.status === "list-error" ? { status: "idle", id: "" } : state);
      } catch (e) {
        if (!dead && e.name !== "AbortError") { console.error("Could not load reports", e); setRestoreState({ status: "list-error", id: "" }); }
      }
    })();
    return () => { dead = true; controller.abort(); };
  }, [userKey, csrf, request, reportListAttempt]);

  // The session draft can outlive its report. Clear that stale selection before
  // the autosave effects below get a chance to recreate the deleted server row.
  useEffect(() => {
    if (!reportsLoaded || !activeReportId || reports.some((report) => report.id === activeReportId)) return;
    invalidReportIds.current.add(activeReportId);
    resetWorkspace();
  }, [reportsLoaded, reports, activeReportId]);

  /* A report for this RAE ID already exists: never create or overwrite, offer to continue it instead. */
  const [dupDismissed, setDupDismissed] = useState("");
  const dupRaeId = !activeReportId && raeLookup.status === "ok" && /^\d+$/.test(String(data.rae_no ?? "").trim()) && raeLookup.raeId === String(data.rae_no).trim() && reports.some((r) => r.id === raeLookup.raeId) ? raeLookup.raeId : "";

  /* Keep the current report's card up to date (only when something really changed). */
  useEffect(() => {
    if (!schema || !reportsLoaded || !user) return;
    if (restoreState.status === "loading" || restoreState.status === "error" || (activeReportId && syncedReports.current.has(activeReportId) && hydratedRef.current !== activeReportId)) return;
    if (activeReportId && invalidReportIds.current.has(activeReportId)) return;
    const hasComplianceContent = hasCustomComplianceRows(standards);
    const hasContent = [data.rae_no, data.project_name, data.report_title].some((v) => String(v ?? "").trim()) || hasComplianceContent;
    if (!hasContent) return;
    const snapshot = { data, standards, selected, layout, materialMode, selectedMaterialId, materialMeta, extraImages, removedSchemaImages };
    const sig = JSON.stringify(snapshot);
    const figures = Object.values(files).filter(Boolean).length;
    // The RAE ID is the report ID: no report exists until it has an RAE ID, and a new one waits for the company database to confirm it.
    const raeId = String(data.rae_no ?? "").trim();
    if (!/^\d+$/.test(raeId)) return;
    if (activeReportId && raeId !== activeReportId) return;
    if (!activeReportId && !(raeLookup.status === "ok" && raeLookup.raeId === raeId)) return;
    if (!activeReportId && dupRaeId) return;
    const id = activeReportId || raeId;
    if (!activeReportId) setActiveReportId(id);
    setReports((cur) => {
      const prev = cur.find((r) => r.id === id);
      const nextFigures = figures || prev?.figures || 0;
      if (prev && prev.sig === sig && prev.figures === nextFigures) return cur;
      const now = Date.now();
      const meta = {
        title: String(data.report_title || "").trim() || String(data.project_name || "").trim() || "Untitled report",
        rae: data.rae_no || "",
        project: data.project_name || "",
        rev: data.rev || "",
        axle: data.axle_type || "",
        sections: selected.length,
        figures: nextFigures,
        editor: user.full_name || user.email || "",
        snapshot,
        sig,
        updatedAt: now,
      };
      if (prev) return cur.map((r) => (r.id === id ? { ...r, ...meta } : r));
      return [{ id, status: "draft", starred: false, pinned: false, folder: "", thumb: "", createdAt: now, lastViewedAt: now, ...meta }, ...cur];
    });
  }, [schema, reportsLoaded, user, data, standards, selected, layout, materialMode, selectedMaterialId, materialMeta, extraImages, removedSchemaImages, files, activeReportId, restoreState, raeLookup.status, raeLookup.raeId, dupRaeId]);

  /* Card thumbnail = first attached figure */
  useEffect(() => {
    if (!activeReportId) return;
    const first = Object.values(files).find(Boolean);
    if (!first) return;
    let dead = false;
    makeThumb(first).then((thumb) => {
      if (dead || !thumb) return;
      setReports((cur) => cur.map((r) => (r.id === activeReportId && r.thumb !== thumb ? { ...r, thumb } : r)));
    });
    return () => { dead = true; };
  }, [files, activeReportId]);

  useEffect(() => {
    if (!reportsLoaded || !activeReportId || !userKey || !csrf) return;
    if (restoreState.status === "loading" || restoreState.status === "error" || (syncedReports.current.has(activeReportId) && hydratedRef.current !== activeReportId)) return;
    const r = reports.find((x) => x.id === activeReportId);
    if (!r || !r.snapshot) return;
    const key = `${r.sig}|${r.figures}|${r.thumb?.length || 0}|${JSON.stringify(editorStates).length}`;
    if (lastSaved.current[r.id] === key) return;
    const timer = window.setTimeout(async () => {
      try {
        await request(`/api/report-store/reports/${r.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: r.title, rae: r.rae, project: r.project, rev: r.rev, axle: r.axle, editor: r.editor,
            sections: r.sections, figures: r.figures, thumb: r.thumb || "", sig: r.sig,
            snapshot: r.snapshot, editor_states: editorStates,
            create: !syncedReports.current.has(r.id),
          }),
        });
        if (!syncedReports.current.has(r.id)) hydratedRef.current = r.id;
        syncedReports.current.add(r.id);
        lastSaved.current[r.id] = key;
        setSyncTick((n) => n + 1);
      } catch (e) {
        if (e.status !== 401) console.error("Report save failed", e);
        if ([404, 409, 423, 503].includes(e.status) && saveAlertRef.current !== e.message) { saveAlertRef.current = e.message; window.alert(e.message); }
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [reports, activeReportId, editorStates, reportsLoaded, userKey, csrf, request, restoreState]);

  useEffect(() => {
    const id = activeReportId;
    if (!id || !userKey || !csrf || !syncedReports.current.has(id)) return;
    if (restoreState.status === "loading" || restoreState.status === "error" || hydratedRef.current !== id) return;
    const timer = window.setTimeout(async () => {
      const rec = (syncedImages.current[id] ||= { current: {}, original: {} });
      try {
        for (const [kind, map] of [["current", files], ["original", originals]]) {
          for (const [iid, file] of Object.entries(map)) {
            if (!file || rec[kind][iid] === file) continue;
            const form = new FormData();
            form.append("file", file);
            await request(`/api/report-store/reports/${id}/images/${iid}?kind=${kind}`, { method: "PUT", body: form });
            rec[kind][iid] = file;
          }
          for (const iid of Object.keys(rec[kind])) {
            if (map[iid]) continue;
            await request(`/api/report-store/reports/${id}/images/${iid}?kind=${kind}`, { method: "DELETE" });
            delete rec[kind][iid];
          }
        }
      } catch (e) {
        if (e.status !== 401) console.error("Photo sync failed", e);
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [files, originals, activeReportId, syncTick, userKey, csrf, request, restoreState]);

  const loadServerMedia = (id, onMetadata) => {
    const state = restoreRef.current;
    if (state.pending?.id === id) return state.pending.promise;
    state.controller?.abort();
    const controller = new AbortController(), sequence = ++state.sequence;
    state.controller = controller;
    state.baseline = id === activeReportId ? mediaSnapshotRef.current : { files: {}, originals: {}, editorStates: {} };
    setRestoreState({ status: "loading", id, loaded: 0, total: 0 });
    const promise = restoreReportMedia(request, id, {
      signal: controller.signal, cached: state.cache[id],
      onMetadata: (full) => { if (state.sequence === sequence) onMetadata?.(full); },
      onProgress: (progress) => { if (state.sequence === sequence) setRestoreState({ status: "loading", id, ...progress }); },
    }).then((result) => {
      if (controller.signal.aborted || state.sequence !== sequence) throw new DOMException("Aborted", "AbortError");
      delete state.cache[id];
      return result;
    }).catch((error) => {
      if (state.sequence === sequence && error.name !== "AbortError") {
        if (error.partial) state.cache[id] = error.partial;
        setRestoreState({ status: "error", id, message: error.message });
        console.error("[report restore] failed", { reportId: id, message: error.message });
      }
      throw error;
    }).finally(() => { if (state.pending?.promise === promise) state.pending = null; });
    state.pending = { id, promise };
    return promise;
  };

  const applyRestoredMedia = (id, media) => {
    if (restoreRef.current.appliedSequence === restoreRef.current.sequence) return;
    restoreRef.current.appliedSequence = restoreRef.current.sequence;
    const baseline = restoreRef.current.baseline || { files: {}, originals: {}, editorStates: {} };
    syncedImages.current[id] = { current: { ...media.files }, original: { ...media.originals } };
    setFiles((current) => mergeRestoredMedia(media.files, baseline.files, current));
    setOriginals((current) => mergeRestoredMedia(media.originals, baseline.originals, current));
    setEditorStates((current) => mergeRestoredMedia(media.full.editor_states || {}, baseline.editorStates, current));
    hydratedRef.current = id;
    setRestoreState({ status: "ready", id });
  };

  useEffect(() => {
    if (!reportsLoaded || !activeReportId || hydratedRef.current === activeReportId) return;
    if (!syncedReports.current.has(activeReportId)) return;
    let active = true;
    const pending = loadServerMedia(activeReportId), sequence = restoreRef.current.sequence;
    pending
      .then((m) => {
        if (active && restoreRef.current.sequence === sequence) applyRestoredMedia(activeReportId, m);
      })
      .catch((e) => { if (e.name !== "AbortError") console.error("[report restore] hydration failed", e); });
    return () => { active = false; };
  }, [reportsLoaded, activeReportId]); // eslint-disable-line react-hooks/exhaustive-deps


  const resetWorkspace = () => {
    if (!schema) return;
    restoreRef.current.controller?.abort();
    restoreRef.current.sequence += 1;
    restoreRef.current.pending = null;
    hydratedRef.current = "";
    setRestoreState({ status: "idle", id: "" });
    const blank = Object.fromEntries(
      schema.general.map((f) => [f.id, f.default || (f.type === "date" ? localDateISO() : "")])
    );
    if (user?.initials) blank.prepared_by = user.initials;
    pendingId.current = "";
    setActiveReportId("");
    setData(blank);
    setStandards([]);
    setSelected(schema.sections.map((s) => s.id));
    setExtraImages({});
    setRemovedSchemaImages({});
    setFiles({});
    setOriginals({});
    setEditorStates({});
    setEditingImage(null);
    setPreview(null);
    setSelectedMaterialId("");
    setMaterialMode("library");
    setMaterialMeta({ material_type: "", category: "steel", source_standard_id: "", notes: "" });
    setMaterialStatus(null);
  };

  const writeDraft = (d) => {
    try { window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* ignore */ }
  };

  // Revision date is initialized to today's date on creation/open, but remains user-editable.
  // Do not run a periodic updater here: it would overwrite dates entered by the user.

  const createReport = () => {
    resetWorkspace();
    const initialStandards = createDefaultComplianceRows();
    setStandards(initialStandards);
    const blank = Object.fromEntries(
      schema.general.map((f) => [f.id, f.default || (f.type === "date" ? new Date().toISOString().slice(0, 10) : "")])
    );
    // Report date is the immutable creation date; revision date tracks today's date.
    blank.date = localDateISO();
    blank[revisionKeyOf(schema)] = localDateISO();
    if (user?.initials) blank.prepared_by = user.initials;
    // Step-by-step fields apply only while this report is being created. Fields that already hold a default are shown straight away.
    setFlow({ done: [], fixed: schema.general.filter((f) => !["rae_no", "prepared_by", "project_name", "applicant", "applicant_address"].includes(f.id) && String(blank[f.id] ?? "").trim()).map((f) => f.id) });
    setData(blank);   // applied now (not only via the saved draft) so the step-by-step flag is live immediately
    writeDraft({
      data: blank, standards: initialStandards, selected: schema.sections.map((s) => s.id), layout,
      materialMode: "library", selectedMaterialId: "", materialMeta: { material_type: "", category: "steel", source_standard_id: "", notes: "" },
      activeReportId: "", extraImages: {}, removedSchemaImages: {},
    });
    router.push(`/${encodeURIComponent(reportSections[0]?.id || "cert")}`);
  };

  const openReport = async (id) => {
    if (!reports.find((r) => r.id === id)) return;
    setFlow(null);
    try {
      if (id === activeReportId && hydratedRef.current === id && restoreState.id !== id && ["loading", "error"].includes(restoreState.status)) {
        restoreRef.current.controller?.abort(); restoreRef.current.sequence += 1; restoreRef.current.pending = null;
        setRestoreState({ status: "ready", id });
      }
      if (id !== activeReportId || hydratedRef.current !== id) {
        invalidReportIds.current.delete(id);
        const pending = loadServerMedia(id, (full) => {
          if (id === activeReportId) return;
          const s = full.snapshot || {};
          const mat = { material_type: "", category: "steel", source_standard_id: "", notes: "" };
          pendingId.current = "";
          const restoredData = { ...(s.data || {}) };
          setFlow(null);   // an existing report never uses the step-by-step fields
            const revKey = revisionKeyOf(schema);
            if (!restoredData[revKey]) restoredData[revKey] = localDateISO();
            setData(restoredData);
          setStandards(normalizeComplianceRows(s.standards));
          setSelected(s.selected || schema.sections.map((x) => x.id));
          setLayout(s.layout || layout);
          setMaterialMode(s.materialMode === "manual" ? "manual" : "library");
          setSelectedMaterialId(s.selectedMaterialId || "");
          setMaterialMeta(s.materialMeta || mat);
          setExtraImages(s.extraImages || {});
          setRemovedSchemaImages(s.removedSchemaImages || {});
          setFiles({}); setOriginals({}); setEditorStates({});
          setEditingImage(null); setPreview(null);
          setReports((cur) => cur.map((r) => (r.id === id ? { ...r, snapshot: s } : r)));
          setActiveReportId(id);
          writeDraft({
            data: restoredData, standards: s.standards || [], selected: s.selected || schema.sections.map((x) => x.id),
            layout: s.layout || layout, materialMode: s.materialMode === "manual" ? "manual" : "library",
            selectedMaterialId: s.selectedMaterialId || "", materialMeta: s.materialMeta || mat,
            activeReportId: id, extraImages: s.extraImages || {}, removedSchemaImages: s.removedSchemaImages || {},
          });
          router.push(`/${encodeURIComponent(reportSections[0]?.id || "cert")}`);
        }), sequence = restoreRef.current.sequence;
        if (id === activeReportId && route === "dashboard") router.push(`/${encodeURIComponent(reportSections[0]?.id || "cert")}`);
        const media = await pending;
        if (restoreRef.current.sequence === sequence) applyRestoredMedia(id, media);
        return;
      }
      router.push(`/${encodeURIComponent(reportSections[0]?.id || "cert")}`);
    } catch (e) {
      if (e.name !== "AbortError") console.error("[report restore] could not open report", e);
    }
  };

  const updateReport = (id, patch) => {
    setReports((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    const allowed = Object.fromEntries(Object.entries(patch).filter(([k]) => ["status", "starred", "pinned", "folder"].includes(k)));
    if (Object.keys(allowed).length && syncedReports.current.has(id)) {
      request(`/api/report-store/reports/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(allowed),
      }).catch((e) => console.error(e));
    }
  };

  const duplicateReport = async (id) => {
    try {
      const raeId = (window.prompt("RAE ID for the copy (each RAE ID has one report):") || "").trim();
      if (!raeId) return;
      const res = await request(`/api/report-store/reports/${id}/duplicate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rae_id: raeId }) });
      const copy = await res.json();
      syncedReports.current.add(copy.id);
      setReports((cur) => [copy, ...cur]);
    } catch (e) {
      window.alert(e.message || "Could not duplicate the report.");
    }
  };

  const deleteReport = async (id) => {
    if (!window.confirm("Delete this report and its photos? This can't be undone.")) return;
    try {
      if (syncedReports.current.has(id)) await request(`/api/report-store/reports/${id}`, { method: "DELETE" });
      syncedReports.current.delete(id);
      invalidReportIds.current.add(id);
      delete syncedImages.current[id];
      setReports((cur) => cur.filter((r) => r.id !== id));
      if (id === activeReportId) resetWorkspace();
    } catch (e) {
      window.alert(e.message || "Could not delete the report.");
    }
  };

  const addFolder = async (rawName) => {
    const name = String(rawName || "").trim();
    if (!name) return "Enter a folder name.";
    if (folders.some((f) => f.toLowerCase() === name.toLowerCase())) return "A folder with this name already exists.";
    try {
      await request("/api/report-store/folders", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
      });
      setFolders((cur) => [...cur, name]);
      return "";
    } catch (e) {
      return e.message || "Could not create the folder.";
    }
  };

  const renameFolder = async (oldName, rawName) => {
    const name = String(rawName || "").trim();
    if (!name || name.length > 60) return "Enter a folder name of 1 to 60 characters.";
    if (folders.some((f) => f !== oldName && f.toLowerCase() === name.toLowerCase())) return "A folder with this name already exists.";
    try {
      await request("/api/report-store/folders", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ oldName, name }),
      });
      setFolders((cur) => cur.map((f) => f === oldName ? name : f));
      setReports((cur) => cur.map((r) => r.folder === oldName ? { ...r, folder: name } : r));
      return "";
    } catch (e) { return e.message || "Could not rename the folder."; }
  };

  const deleteFolder = async (name) => {
    try {
      await request(`/api/report-store/folders?name=${encodeURIComponent(name)}`, { method: "DELETE" });
      setFolders((cur) => cur.filter((f) => f !== name));
      setReports((cur) => cur.map((r) => r.folder === name ? { ...r, folder: "" } : r));
      return "";
    } catch (e) { return e.message || "Could not delete the folder."; }
  };

  // Clause lists for the library standards, loaded once so the Compliance menu can show them.
  useEffect(() => {
    if (!user || !standardsCatalog.length) return undefined;
    let live = true;
    standardsCatalog.filter((std) => !(std.id in clauseCache)).forEach(async (std) => {
      try {
        const result = await (await request(`/api/standards/${std.id}/clauses`)).json();
        if (live) setClauseCache((cache) => ({ ...cache, [std.id]: result.clauses || [] }));
      } catch {
        if (live) setClauseCache((cache) => ({ ...cache, [std.id]: [] }));
      }
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- clauseCache is the output, not a trigger
  }, [standardsCatalog, user, request]);

  if (!ready) {
    return (
      <Shell>
        <main className="grid min-h-screen place-items-center">
          <p className="animate-pulse text-sm font-medium text-[#b9dcda]">Loading ReportGenix…</p>
        </main>
      </Shell>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        authMode={authMode}
        setAuthMode={(mode) => { setAuthMode(mode); setAuthStatus(""); }}
        authForm={authForm}
        setAuthForm={setAuthForm}
        submit={submitAuth}
        status={authStatus}
        busy={busy}
        onForgot={() => setAuthStatus("Password reset isn't available yet. Contact your administrator.")}
      />
    );
  }

  if (!schema) {
    return (
      <Shell>
        <main className="grid min-h-screen place-items-center px-6 text-center">
          <p className="animate-pulse text-sm font-medium text-[#b9dcda]">{authStatus || "Loading report workspace…"}</p>
        </main>
      </Shell>
    );
  }

  // Keep the dashboard card snapshot in sync immediately when the editable revision date changes.
  // The regular report autosave effect then persists this updated snapshot to the server.
 const updateGeneralField = (fieldId, value) =>
  setData((current) => ({ ...current, [fieldId]: value }));

   
  const generalFields = schema.general.filter((field) => !MATERIAL_IDS.has(field.id) && field.id !== "rae_no" && field.id !== "prepared_by");
  const raeField = schema.general.find((field) => field.id === "rae_no");
  const preparedByField = schema.general.find((field) => field.id === "prepared_by");
    const sectionId = pathname.split("/").length === 2 ? decodeURIComponent(pathname.slice(1)) : "";
  const activeSection = reportSections.find((section) => section.id === sectionId);
  const activeSectionIndex = reportSections.findIndex((section) => section.id === sectionId);
  const previousSection = activeSectionIndex > 0 ? reportSections[activeSectionIndex - 1] : null;
  const nextSection = activeSectionIndex >= 0 && activeSectionIndex < reportSections.length - 1
    ? reportSections[activeSectionIndex + 1]
    : null;
  const navigateToSection = (section) => {
    if (section) router.push(`/${encodeURIComponent(section.id)}`);
  };

  const goToDashboard = (event) => {
    event?.preventDefault?.();
    if (schema && user) {
      const hasComplianceContent = hasCustomComplianceRows(standards);
      const hasContent = [data.rae_no, data.project_name, data.report_title]
        .some((value) => String(value ?? "").trim()) || hasComplianceContent;
      const raeId = String(data.rae_no ?? "").trim();
      const canSave = /^\d+$/.test(raeId) && (activeReportId ? raeId === activeReportId : (raeLookup.status === "ok" && raeLookup.raeId === raeId && !dupRaeId));
      if (hasContent && canSave) {
        const id = activeReportId || raeId;
        const snapshot = { data, standards, selected, layout, materialMode, selectedMaterialId, materialMeta, extraImages, removedSchemaImages };
        const now = Date.now();
        const figures = Object.values(files).filter(Boolean).length;
        const meta = {
          title: String(data.report_title || "").trim() || String(data.project_name || "").trim() || "Untitled report",
          rae: data.rae_no || "", project: data.project_name || "", rev: data.rev || "",
          axle: data.axle_type || "", sections: selected.length,
          editor: user.full_name || user.email || "", snapshot,
          sig: JSON.stringify(snapshot), updatedAt: now,
        };
        setReports((current) => {
          const existing = current.find((report) => report.id === id);
          return existing
            ? current.map((report) => report.id === id ? { ...report, ...meta, figures: figures || report.figures || 0 } : report)
            : [{ id, status: "draft", starred: false, pinned: false, folder: "", thumb: "", createdAt: now, lastViewedAt: now, ...meta, figures }, ...current];
        });
        if (!activeReportId) setActiveReportId(id);
      }
    }
    router.push("/dashboard");
  };



  const route =
    pathname === "/dashboard"
      ? "dashboard"
      : pathname === "/"
        ? "home"
          : pathname === "/layout"
            ? "layout"
            : pathname === "/issue"
              ? "issue"
              : pathname === "/help"
                ? "help"
                : activeSection
                  ? "section"
                  : "not-found";

  // Build breadcrumb items from the resolved route. Always return an array so
  // the breadcrumb renderer can safely call crumbs.map(...).
  const routeCrumb = {
    home: { label: "Project", href: null },
    projects: { label: "Libraries", href: null },
    issue: { label: "Preview and Download", href: null },
    help: { label: "Help", href: null },
    dashboard: { label: "Dashboard", href: null },
    "not-found": { label: "Page not found", href: null },
  };
  const crumbs = route === "section"
    ? [{ label: "Sections", href: "/dashboard" }, { label: data[`heading__${activeSection.id}`] || activeSection.title, href: null }]
    : [routeCrumb[route] || routeCrumb["not-found"]];

  const navClass = (active) => `rounded-md px-3 py-2 text-sm font-medium transition ${active ? "bg-[#f84f63] text-[#0a1f36]" : "text-[#c6dce2] hover:bg-white/5 hover:text-white"}`;
  const workspaceClass = route === "dashboard"
    ? "px-4 py-4 sm:px-6"
    : route === "section"
      ? "w-full px-0 py-0 sm:px-1 sm:py-1 lg:px-1"
      : "w-full px-4 py-6 sm:px-6 sm:py-8 lg:px-6";
  const pageHeaderClass = route === "section"
    ? "mb-0.5 w-full max-w-[420px] rounded-lg border border-[#2a5068] bg-[#0e3250] px-3 py-1.5"
    : "mb-6 flex flex-col justify-between gap-4 rounded-2xl border border-[#2a5068] bg-[#0e3250] px-5 py-5 sm:flex-row sm:items-center sm:px-7";

  const PANEL_COMPACT =
  "[&_input]:!py-1.5 [&_input]:!text-xs [&_select]:!py-1.5 [&_select]:!text-xs [&_textarea]:!text-xs " +
  "[&_label]:!text-[10px] [&_span]:!text-[10px] [&_h2]:!text-base [&_h3]:!text-sm [&_section]:!p-3 [&_section]:!rounded-xl";

  // Image actions shared by the image toolbar and the right-click menu on the template.
  const pickImageFile = (onFile) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = () => input.files?.[0] && onFile(input.files[0]);
    input.click();
  };
  const templateImageAction = (action, image, section) => {
    if (action === "edit") return openImageEditor({ id: image, label: data[`cap__${image}`] || "Image" });
    if (action === "replace") return pickImageFile((file) => handleFileChange(image, file));
    if (action === "remove") {
      handleFileChange(image, null);
      const isSchemaImage = (reportSections.find((item) => item.id === section)?.images || []).some((img) => img.id === image);
      if (isSchemaImage) setRemovedSchemaImages((current) => ({ ...current, [`${section}:${image}`]: true }));
      else setExtraImages((current) => ({ ...current, [section]: (current[section] || []).filter((item) => item.id !== image) }));
    }
  };

  // Right-click > Materials: select a library grade, add a new one, or remove one.
  const materialsMenu = () => {
    const rows = materialRows(data);
    const setRows = (next) => setData((current) => withMaterialRows(current, next));
    const items = materialsCatalog.length
      ? materialsCatalog.map((entry) => {
        const on = rows.some((row) => String(row.selectedId) === String(entry.id));
        return {
          key: `mat-${entry.id}`,
          label: `${on ? "✓" : "  "}  ${entry.grade}${entry.material_type ? ` — ${entry.material_type}` : ""}`,
          onClick: () => setRows(on
            ? rows.filter((row) => String(row.selectedId) !== String(entry.id))
            : [...rows.filter((row) => row.material || row.selectedId), { id: newMaterialId(), ...libraryMaterialFields(entry) }]),
        };
      })
      : [{ label: "Material library is empty", disabled: true }];
    items.push({ divider: true }, { label: "New material…", onClick: () => setNewMaterial({ material: "", material_type: "", fu: "", fy: "", young: "", nu: "", rho: "" }) });
    const own = rows.filter((row) => !materialsCatalog.some((entry) => String(entry.id) === String(row.selectedId)) && (row.material || row.fu));
    if (own.length) {
      items.push({ divider: true }, ...own.map((row) => ({ label: `Remove ${row.material || "unnamed material"}`, onClick: () => setRows(rows.filter((r) => r.id !== row.id)) })));
    }
    return items;
  };
  const addNewMaterial = (form) => {
    const { material_type, ...values } = form;
    setData((current) => withMaterialRows(current, [
      ...materialRows(current).filter((row) => row.material || row.selectedId),
      { id: newMaterialId(), mode: "manual", selectedId: "", ...values, meta: { material_type, category: "steel", source_standard_id: "", notes: "" } },
    ]));
    setNewMaterial(null);
  };

  const toggleClause = (std, clauses, clause, on) => setStandards((current) => {
    const matchingRows = current.filter((item) => item.source === "library" && String(item.standardId) === String(std.id));
    const row = matchingRows[0];
    const ids = new Set(matchingRows.flatMap((item) => item.clauseIds || []).map(String));
    if (on) ids.delete(String(clause.id)); else ids.add(String(clause.id));
    const picked = clauses.filter((c) => ids.has(String(c.id))).map((c) => ({
      id: c.id,
      standard: c.summary_standard || `${std.code} - ${c.clause_no}`,
      requirement: c.summary_requirement || [c.title, c.requirement_text].filter(Boolean).join("\n"),
    }));
    if (!row) return [...current, { ...newComplianceRow(), standardId: std.id, clauses, clauseIds: [...ids], picked }];
    if (!ids.size) return current.filter((item) => !matchingRows.includes(item));
    let used = false;
    return current.flatMap((item) => {
      if (!matchingRows.includes(item)) return [item];
      if (used) return [];
      used = true;
      return [{ ...row, clauses, clauseIds: [...ids], picked, standard: "", requirement: "" }];
    });
  });

  // Right-click > Compliance: set conformity / remove report rows, tick library clauses, or add a new standard.
  const complianceMenu = (picker = false) => {   // picker: the + list shows only the library; the per-row status menu still reads "In this report"
    const conformities = ["Full Compliant", "Partial Compliant", "Client Scope"];
    const short = (text) => String(text || "").split("\n")[0].slice(0, 52) || "Untitled standard";
    const items = [];
    if (standardsCatalog.length) {
      items.push({ label: "Standards library", disabled: true });
      standardsCatalog.forEach((std) => {
        const clauses = clauseCache[std.id];
        const matchingRows = standards.filter((item) => item.source === "library" && String(item.standardId) === String(std.id));
        const row = matchingRows[0];
        const ids = new Set(matchingRows.flatMap((item) => item.clauseIds || []).map(String));
        items.push({
          key: `std-${std.id}`,
          label: `${row ? "✓ " : ""}${std.code}${std.edition_year ? ` (${std.edition_year})` : ""} — ${std.title}`,
          children: !clauses ? [{ label: "Loading clauses…", disabled: true }]
            : clauses.length ? clauses.map((clause) => {
              const on = ids.has(String(clause.id));
              return { key: `cl-${clause.id}`, label: `${on ? "✓" : "  "}  ${clause.clause_no}${clause.title ? ` ${clause.title}` : ""}`, keepOpen: true, onClick: () => {
                if (Number.isInteger(insertAfter) && insertAfter >= 0 && !on) {
                  const picked = { id: clause.id, standard: clause.summary_standard || `${std.code} - ${clause.clause_no}`,
                    requirement: clause.summary_requirement || [clause.title, clause.requirement_text].filter(Boolean).join("\n") };
                  const entry = { ...newComplianceRow(), standardId: std.id, clauseId: clause.id, clauses, clauseIds: [clause.id], picked: [picked] };
                  setStandards((current) => insertComplianceRowAfter(current, entry, insertAfter));
                } else toggleClause(std, clauses, clause, on);
              } };
            }) : [{ label: "No clauses", disabled: true }],
        });
      });
    } else {
      items.push({ label: "Standards library is empty", disabled: true });
    }
    items.push({ divider: true });
    const inReport = standards.filter((row) => row.standard || row.requirement || row.picked?.length);
    if (inReport.length && !picker) {
      items.push({ label: "In this report", disabled: true });
      inReport.forEach((row) => items.push({
        key: `row-${row.id}`,
        label: row.picked?.length ? `${short(row.picked[0].standard)}${row.picked.length > 1 ? ` (+${row.picked.length - 1})` : ""}` : short(row.standard || row.requirement),
        children: [
          ...conformities.map((c) => ({ label: `${row.conformity === c ? "✓" : "  "}  ${c}`, keepOpen: true,
            onClick: () => setStandards((current) => current.map((item) => (item.id === row.id ? { ...item, conformity: c } : item))) })),
          { divider: true },
          { label: "Remove from report", onClick: () => setStandards((current) => current.filter((item) => item.id !== row.id)) },
        ],
      }));
    }
    items.push({ divider: true }, { label: "New standard…", onClick: () => setNewStandard({ code: "", edition_year: "", standard_title: "", clause_no: "", clause_title: "", requirement_text: "", conformity: "Full Compliant", _insertAfter: insertAfter }) });
    return items;
  };

  // Adds the new standard to the report and saves it to the standards library (as the compliance editor did).
  const addNewStandard = async ({ conformity, _insertAfter, ...manual }) => {
    const id = newId();
    const ref = [manual.code && manual.clause_no ? `${manual.code} - ${manual.clause_no}` : manual.code || manual.clause_no, manual.standard_title].filter(Boolean).join("\n");
    const entry = { ...newComplianceRow(), id, source: "manual", conformity, manual, standard: ref,
      requirement: [manual.clause_title, manual.requirement_text].filter(Boolean).join("\n") };
    setStandards((current) => insertComplianceRowAfter(current, entry, _insertAfter));
    setNewStandard(null);
    try {
      const payload = await (await request("/api/standards/manual", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(manual) })).json();
      const standardRef = payload.clause.summary_standard || [manual.code, manual.clause_no].filter(Boolean).join(" - ");
      setStandards((current) => current.map((item) => (item.id === id ? { ...item, standardId: payload.standard.id, clauseId: payload.clause.id,
        standard: [standardRef, manual.standard_title].filter(Boolean).join("\n"),
        requirement: payload.clause.summary_requirement || item.requirement } : item)));
    } catch (error) {
      console.error("Saving the standard to the library failed", error); // the row stays in this report
    }
  };

  // Field types for the template's click behaviour (calendar for dates, option list for selects).
  const fieldTypes = Object.fromEntries([...(schema?.general || []), ...(schema?.sections || []).flatMap((section) => section.fields || [])]
    .map((field) => [field.id, { type: field.type, opts: field.opts }]));

  // Row ✕ in the template's compliance / materials tables: index is the table's body row (same order the engine uses).
  const removeTableRow = (kind, index) => {
    if (kind === "materials") {
      const MATERIAL_KEYS = ["material", "fu", "fy", "young", "nu", "rho"];
      const target = materialRows(data).filter((row) => MATERIAL_KEYS.some((key) => String(row[key] ?? "").trim()))[index];
      if (target) setData((current) => withMaterialRows(current, materialRows(current).filter((row) => row.id !== target.id)));
      return;
    }
    const refs = standards.flatMap((row) => (row.picked?.length
      ? row.picked.map((picked) => ({ rowId: row.id, pickedId: picked.id }))
      : row.standard || row.requirement ? [{ rowId: row.id }] : []));
    const ref = refs[index];
    if (!ref) return;
    setStandards((current) => current.flatMap((row) => {
      if (row.id !== ref.rowId) return [row];
      if (ref.pickedId === undefined) return [];
      const picked = row.picked.filter((item) => item.id !== ref.pickedId);
      return picked.length ? [{ ...row, picked, clauseIds: (row.clauseIds || []).filter((id) => String(id) !== String(ref.pickedId)) }] : [];
    }));
  };

  // Right-click menu on the template: everything that isn't typing a value.
    // One "Add image" action: fills the next free designed slot, otherwise adds an extra figure,
  // then asks for the heading straight away.
  const addImageToSection = (sectionId) => pickImageFile((file) => {
    const sec = reportSections.find((item) => item.id === sectionId);
    if (!sec) return;
    // Added from a page of the live preview: the figure belongs on that page, so it becomes an extra figure anchored
    // there. A designed slot is filled only when the add didn't start from a page (its position may be on another page).
    const fromPage = Boolean(livePreviewApi.current?.hasAddTarget?.());
    const free = fromPage ? undefined : (sec.images || []).find((img) => !files[img.id]);
    let id, title = "";
    if (free) {
      id = free.id;
      title = data[`cap__${id}`] ?? free.label ?? "";
      setRemovedSchemaImages((current) => ({ ...current, [`${sec.id}:${id}`]: false }));
      setData((current) => ({ ...current, [`img_height__${id}`]: 50 }));
      handleFileChange(id, file);
    } else {
      id = `extra_${sec.id}_${Date.now()}`;
      setExtraImages((current) => ({ ...current, [sec.id]: [...(current[sec.id] || []), { id, label: "", h: 50 }] }));
      setData((current) => ({ ...current, [`cap__${id}`]: "" }));
      setFiles((current) => ({ ...current, [id]: file }));
    }
    setImgTitle({ id, title });
  });

  const imageAddItems = (sectionId, manualPage = false) => {
    const sec = reportSections.find((item) => item.id === sectionId);
    return sec && (manualPage || sec.images?.length)
      ? [{ label: "Add image", onClick: () => addImageToSection(sec.id) }]
      : [{ label: "This section has no image slots", disabled: true }];
  };

  const templateMenu = ({ field, image, section, only, manualPage, picker }) => {
    if (only === "compliance") return complianceMenu(picker);
    if (only === "materials") return materialsMenu();
    if (only === "images") return imageAddItems(section, manualPage);
    const sec = reportSections.find((item) => item.id === section);
    const items = [];
    if (field) items.push({ label: "Clear field", onClick: () => setData((current) => ({ ...current, [field]: "" })) });
    if (image && image !== "fatigue") {
      items.push(
        { label: "Edit image…", onClick: () => templateImageAction("edit", image, section) },
        { label: "Replace image…", onClick: () => templateImageAction("replace", image, section) },
        { label: "Remove image", onClick: () => templateImageAction("remove", image, section) },
      );
    }
     if (sec && (manualPage || sec.images?.length)) items.push(...imageAddItems(sec.id, manualPage));
    if (items.length) items.push({ divider: true });
    items.push(
      { label: "Undo", disabled: !changeHistory.length, onClick: undoChange },
      { label: "Redo", disabled: !changeRedo.length, onClick: redoChange },
      { divider: true },
      { label: "Go to section", children: reportSections.map((item) => ({ label: item.title, onClick: () => router.push(`/${encodeURIComponent(item.id)}`) })) },
      { label: "Download PDF", onClick: () => generate("pdf") },
      { label: "Download Word", onClick: () => generate("word") },
    );
    return items;
  };

   const activeTitle = String(activeSection?.title || "");
  const activeId = String(activeSection?.id || "");
  const isFrontPage = !activeSection?.dynamicAnalysis && (activeId === "cert" || /certificate/i.test(activeTitle));
  const isCompliancePage = !activeSection?.dynamicAnalysis && !isFrontPage && (/compliance/i.test(activeTitle) || /compliance|summary/i.test(activeId));

  const FETCHED_IDS = ["project_name", "applicant", "applicant_address"];
  const hasOwnTrailer = !schema.general.some((f) => f?.id === "trailer_name") && !schema.sections?.some((s) => (s?.fields || []).some((f) => f?.id === "trailer_name"));
  const flowOn = Boolean(flow);
  const flowDoneIds = flow?.done || [];
  // RAE-driven fields first, then the ones the engineer fills in, one after another.
  // The looked-up project details and the Report date appear as soon as the RAE lookup answers; the rest is asked one by one.
  const flowFixed = generalFields.filter((f) => FETCHED_IDS.includes(f.id) || f.id === "date");
  const flowSteps = [
    ...flowFixed.map((field) => ({ id: field.id, field, fixed: true })),
    ...generalFields.filter((f) => !flowFixed.includes(f)).map((field) => ({ id: field.id, field })),
    ...(hasOwnTrailer ? [{ id: "trailer_name", kind: "trailer" }] : []),
  ];
  const fetchedCount = flowFixed.length;
  let flowVisible = fetchedCount - 1;
  for (let n = fetchedCount; n < flowSteps.length; n++) { flowVisible = n; if (!flowDoneIds.includes(flowSteps[n].id)) break; }
  const confirmFlowStep = (id) => setFlow((cur) => (cur && !cur.done.includes(id) ? { ...cur, done: [...cur.done, id] } : cur));

  const projectFieldsBlock = (
    <details open data-tour="project-details" className="rounded-xl border border-[#2a5068] bg-[#0a2744]/60">
      <summary className="cursor-pointer select-none px-3 py-2.5 text-[11px] font-bold uppercase tracking-wide text-[#c8dfe1]">Project</summary>
      <div className={`grid gap-3 border-t border-[#2a5068] p-2 ${PANEL_COMPACT}`} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 170px), 1fr))" }}>
        {raeField && (
          <Labeled label={raeField.label + (raeField.unit ? " (" + raeField.unit + ")" : "") + " Lookup"}>
            <div className="min-w-0 space-y-1">
              <input className={`${INPUT} block w-full min-w-0`} type="text" value={data.rae_no ?? ""} onChange={(e) => updateRaeNo(e.target.value)} />
              {raeLookup.status === "loading" && <span className="block text-xs text-[#c8dfe1]">searching…</span>}
              {raeLookup.status === "ok" && <span className="block break-words text-xs leading-4 text-[#6fd08a]">{raeLookup.message}</span>}
              {raeLookup.status === "error" && <span className="block break-words text-xs leading-4 text-[#ff8e9c]">{raeLookup.message}</span>}
            </div>
          </Labeled>
        )}
        {flowOn ? (fieldsGate ? flowSteps.map((step, n) => {
          const manual = !step.fetched && !step.fixed, mi = manual ? flowSteps.indexOf(step) : -1;
          if (manual && mi > flowVisible) return null;
          const wide = step.kind === "trailer" || step.field?.type === "textarea";
          const value = step.kind === "trailer" ? data.trailer_name : data[step.field.id];
          const isLast = manual && mi === flowVisible && !flowDoneIds.includes(step.id);
          return (
            <div key={step.id} className={`rg-step-in min-w-0 space-y-2 ${wide ? "col-span-full" : ""}`}
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && String(value ?? "").trim()) confirmFlowStep(step.id); }}
              onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && String(value ?? "").trim()) { e.preventDefault(); confirmFlowStep(step.id); } }}>
              {step.kind === "trailer" ? (
                <Labeled label="Trailer name">
                  <textarea className={`${INPUT} min-h-[88px] resize-y`} rows={3} value={data.trailer_name ?? ""} placeholder="Enter the trailer name"
                    onChange={(e) => updateGeneralField("trailer_name", e.target.value)} />
                </Labeled>
              ) : (
                <Field field={step.field} value={data[step.field.id]} onChange={(v) => updateGeneralField(step.field.id, v)} />
              )}
              {isLast && String(value ?? "").trim() ? (
                <button type="button" onClick={() => confirmFlowStep(step.id)} className="rounded-lg border border-[#2d5871] bg-[#103a55] px-3 py-1 text-xs font-semibold text-[#c8dfe1] hover:border-[#f84f63]">Next ›</button>
              ) : null}
            </div>
          );
        }) : <p className="col-span-full text-xs text-[#8faebb]">Enter the RAE No. to load the project details.</p>)
        : generalFields.map((field) => (
          <Field key={field.id} field={field} value={data[field.id]} onChange={(value) => updateGeneralField(field.id, value)} />
        ))}
        <style>{".rg-step-in{animation:rgStepIn .25s ease-out}@keyframes rgStepIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}"}</style>
      </div>
    </details>
  );

  const librariesBlock = (
    <details data-tour="project-libraries" className="rounded-xl border border-[#2a5068] bg-[#0a2744]/60">
      <summary className="cursor-pointer select-none px-3 py-2.5 text-[11px] font-bold uppercase tracking-wide text-[#c8dfe1]">Libraries</summary>
      <div className={`space-y-4 border-t border-[#2a5068] p-2 ${PANEL_COMPACT}`}>
        <MaterialEditor catalog={materialsCatalog} data={data} setData={setData} status={materialStatus} />
        <ComplianceEditor rows={standards} setRows={setStandards} catalog={standardsCatalog} request={request} />
      </div>
    </details>
  );

  // Front page -> Project fields. Summary of Compliance -> Libraries. Every other page -> no fields panel.
  const sectionFieldsPanel = isFrontPage
    ? <div className="space-y-3">{projectFieldsBlock}</div>
    : isCompliancePage
      ? <div className="space-y-3">{librariesBlock}</div>
      : null;
  return (
    <Shell>
        <div>
       {(restoreState.status === "error" || restoreState.status === "list-error") && (
         <div role="status" className="fixed left-1/2 top-3 z-[100] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-[#2f5b75] bg-[#081c33] px-4 py-3 text-sm text-white shadow-xl">
           {restoreState.status === "list-error" ? "Unable to connect to the report service." : "Some images could not be loaded. Retry to resume saving."}
           <button type="button" className="rounded bg-[#f84f63] px-3 py-1 font-semibold text-[#081c33]" onClick={() => {
             if (restoreState.status === "list-error") { setRestoreState({ status: "idle", id: "" }); setReportListAttempt((n) => n + 1); }
             else openReport(restoreState.id);
           }}>Retry</button>
         </div>
       )}
       {dupRaeId && dupDismissed !== dupRaeId && (
         <div role="alertdialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 px-4">
           <div className="w-full max-w-md rounded-xl border border-[#2f5b75] bg-[#0e3250] p-6 text-[#f3f8f7] shadow-2xl">
             <h2 className="text-lg font-semibold">Report already exists</h2>
             <p className="mt-2 text-sm text-[#c8dfe1]">Report with RAE ID <b>{dupRaeId}</b> already exists. Click here to continue from where you left off.</p>
             <div className="mt-5 flex justify-end gap-3">
               <button type="button" className="rounded border border-[#2f5b75] px-4 py-2 text-sm" onClick={() => setDupDismissed(dupRaeId)}>Close</button>
               <button type="button" className="rounded bg-[#f84f63] px-4 py-2 text-sm font-semibold text-[#081c33]" onClick={() => openReport(dupRaeId)}>Continue report</button>
             </div>
           </div>
         </div>
       )}
       <header className={`sticky top-0 z-30 w-full min-w-0 border-b border-white/5 bg-[#030b14]/95 backdrop-blur ${route === "section" ? "px-2 py-1 sm:px-4 lg:px-6" : "px-2 py-2.5 sm:px-4 lg:px-6"}`}>
  <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 sm:gap-3">
    <Link href="/dashboard" onClick={goToDashboard} className="flex shrink-0 items-center gap-4">
      <img src="/csa_logo.webp" alt="CSA Engineering" className="h-10 w-auto object-contain" />
      <span className="h-10 w-px bg-[#3a4a58]" aria-hidden="true" />
      <span className="text-lg font-semibold tracking-tight text-white">ReportGenix</span>
    </Link>

    <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1 sm:gap-2">
      <div data-tour="help-tabs" className="hidden shrink-0 items-center gap-1 md:flex">
        <Link
          href="/dashboard"
          onClick={goToDashboard}
          className={`rounded-md px-3.5 py-2 text-sm font-medium transition ${route === "dashboard" ? "text-white underline decoration-[#f84f63] decoration-2 underline-offset-8" : "text-[#c8dfe1] hover:text-white"}`}
        >
          Dashboard
        </Link>
        <button
          type="button"
          onClick={() => setTourOpen(true)}
          className="rounded-md px-3.5 py-2 text-sm font-medium text-[#c8dfe1] transition hover:text-white"
        >
          Tour
        </button>
      </div>

      <button
        type="button"
        onClick={() => downloadTemplate("pdf")}
        className="hidden rounded-md px-3.5 py-2 text-sm font-medium text-[#c8dfe1] transition hover:text-white sm:inline-flex"
      >
        Blank PDF
      </button>

      <button
        data-tour="profile"
        onClick={openProfile}
        className="flex min-w-0 items-center gap-2.5 rounded-md px-3 py-1.5 text-sm font-medium text-[#c8dfe1] transition hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f84f63]"
        aria-label="Profile"
      >
        <span className="hidden max-w-[160px] truncate sm:inline">{user.full_name || user.email}</span>
        {user.avatar_url ? (
          <img src={user.avatar_url} alt="" className="h-7 w-7 rounded-full object-cover" />
        ) : (
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f84f63] text-[11px] font-bold text-white">
            {user.initials || initials(user.full_name || user.email)}
          </span>
        )}
      </button>
    </div>
  </div>
</header>
        <div className={workspaceClass}>
          <div data-tour="page-header" className={`${route === "dashboard" || route === "section" ? "hidden " : ""}${pageHeaderClass}`}><div>{route !== "section" && <p className={EYEBROW}>{route === "home" ? "Project information" : route === "projects" ? "Project" : route === "help" ? "Help & documentation" : "Report issue"}</p>}<h1 className="mt-1 text-2xl font-semibold text-white">{route === "home" ? "Report details" : route === "projects" ? "Materials & compliance" : route === "help" ? "Help & documentation" : "Review and export"}</h1></div><div className="flex flex-wrap gap-2 lg:hidden"><Link href="/" className={navClass(route === "home")}>Project</Link><Link href="/studio" className={navClass(false)}>Studio</Link><Link href="/help" className={navClass(route === "help")}>Help</Link><Link href="/issue" className={navClass(route === "issue")}>Preview and Download</Link></div></div>

          <nav className={`${route === "dashboard" || route === "section" ? "hidden " : ""}flex items-center gap-1 text-xs text-[#8fbcc0] mt-4 ml-2`} aria-label="Breadcrumb">
            <Link href="/" className="hover:text-[#c8dfe1]">Home</Link>
            {crumbs.map((crumb, i) => (
              <span key={`${crumb.label}-${i}`} className="flex items-center gap-1">
                <span>/</span>
                {crumb.href ? (
                  <Link href={crumb.href} className="hover:text-[#c8dfe1]">{crumb.label}</Link>
                ) : (
                  <span className="text-[#c8dfe1]">{crumb.label}</span>
                )}
              </span>
            ))}
          </nav>
          {route === "dashboard" && (
            <div>
              <Dashboard
                reports={reports}
                folders={folders}
                activeId={activeReportId}
                onOpen={openReport}
                onCreate={createReport}
                onDuplicate={duplicateReport}
                onDelete={deleteReport}
                onUpdate={updateReport}
                onAddFolder={addFolder}
                onRenameFolder={renameFolder}
                onDeleteFolder={deleteFolder}
                revKey={revisionKeyOf(schema)}
                liveData={data}
              />
            </div>
          )}
          {route === "home" && (
            <section data-tour="project-details" className={CARD}>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {raeField && (
                  <div className="xl:col-span-3">
                    <Labeled label={raeField.label + (raeField.unit ? " (" + raeField.unit + ")" : "") + " Lookup"}>
                      <div className="flex gap-2">
                        <input
                          className={INPUT}
                          type="text"
                          value={data.rae_no ?? ""}
                          onChange={(e) => updateRaeNo(e.target.value)}
                        />
                        {raeLookup.status === "loading" && (
                          <span className="text-xs text-[#b9d2d3]">searchingâ€¦</span>
                        )}
                        {raeLookup.status === "ok" && (
                          <span className="text-xs text-[#6fd08a]">{raeLookup.message}</span>
                        )}
                        {raeLookup.status === "error" && (
                          <span className="text-xs text-[#ff8e9c]">{raeLookup.message}</span>
                        )}
                      </div>
                    </Labeled>
                  </div>
                )}
                {preparedByField && (
                  <div className="xl:col-span-3">
                    <Labeled label={preparedByField.label + (preparedByField.unit ? " (" + preparedByField.unit + ")" : "")}>
                      <input
                        className="w-full rounded border border-[#2f5b75] bg-[#0a2744]/50 px-3 py-2 text-sm text-[#8fbcc0] focus:outline-none cursor-not-allowed"
                        type="text"
                        value={data.prepared_by ?? user.initials ?? ""}
                        readOnly
                      />
                      <span className="text-xs text-[#6b7c86]">Auto-filled from your profile initials</span>
                    </Labeled>
                  </div>
                )}
                {generalFields.map((field) => (
                  <Field key={field.id} field={field} value={data[field.id]} onChange={(value) => updateGeneralField(field.id, value)} />
                ))}
              </div>
            </section>
          )}

          {route === "projects" && <div data-tour="project-libraries" className="space-y-6"><MaterialEditor catalog={materialsCatalog} data={data} setData={setData} status={materialStatus} /><ComplianceEditor rows={standards} setRows={setStandards} catalog={standardsCatalog} request={request} /></div>}

          {route === "section" && (
            <div className="h-[calc(100dvh-52px)] min-h-[420px]">
              {schema && activeSection && (
                <SectionPdfEditor
                  section={activeSection}
                  sections={reportSections}
                  schema={schema}
                  data={data}
                  setData={setData}
                  csrf={csrf}
                  buildForm={() => buildGenerationForm("pdf")}
                  reportSig={reportSig}
                  reportId={activeReportId}
                  onUndoChange={undoChange}
                  onRedoChange={redoChange}
                  canUndoChange={changeHistory.length > 0}
                  canRedoChange={changeRedo.length > 0}
                  onPreview={() => router.push("/issue")}
                  onDownload={() => generate("pdf")}
                  onBack={() => {
                    const i = reportSections.findIndex((item) => item.id === activeSection.id);
                    router.push(i > 0 ? `/${encodeURIComponent(reportSections[i - 1].id)}` : "/dashboard");
                  }}
                  onNext={() => {
                    const i = reportSections.findIndex((item) => item.id === activeSection.id);
                    router.push(i >= 0 && i < reportSections.length - 1 ? `/${encodeURIComponent(reportSections[i + 1].id)}` : "/issue");
                  }}
                  onOpenSection={(id) => router.push(`/${encodeURIComponent(id)}`)}
                  fieldsPanel={sectionFieldsPanel}
                  fieldsOwnTrailerName={isFrontPage && flowOn}
                  imageApi={{
                    add: (file) => {
                      const id = `extra_${activeSection.id}_${Date.now()}`;
                      setExtraImages((current) => ({ ...current, [activeSection.id]: [...(current[activeSection.id] || []), { id, label: "", h: 50 }] }));
                      setData((current) => ({ ...current, [`cap__${id}`]: "" }));
                      setFiles((current) => ({ ...current, [id]: file }));
                      return id;
                    },
                    replace: (id, file) => {
                      if ((activeSection.images || []).some((image) => image.id === id)) setRemovedSchemaImages((current) => ({ ...current, [`${activeSection.id}:${id}`]: false }));
                      handleFileChange(id, file);
                    },
                    remove: (id) => templateImageAction("remove", id, activeSection.id),
                    edit: (id) => openImageEditor({ id, label: data[`cap__${id}`] || "Image" }),
                    getFile: (id) => files[id] || null,
                  }}
                  livePageCount={livePageCount}
                  livePage={livePage}
                  onLivePageSelect={(number) => { setLivePage(number); livePreviewApi.current?.scrollToPage(number); }}
                  onLivePageCount={setLivePageCount}
                  onLiveActivePage={setLivePage}
                  onLiveRegisterApi={registerLivePreviewApi}
                  onLiveFit={() => livePreviewApi.current?.fitToPage()}
                  renderLiveThumbnail={(number) => livePreviewApi.current?.renderThumbnail(number)}
                  livePreview={(
                    <LiveReportPreview
                      payload={buildGenerationPayload("pdf")}
                      files={files}
                      request={request}
                      focusSection={activeSection.id}
                      contextMenu={templateMenu}
                      onImageAction={templateImageAction}
                      onTableRemove={removeTableRow}
                      onComplianceRequirementChange={(rowIndex, requirement) => setStandards((current) => {
                        let offset = 0;
                        return current.map((row) => {
                          const picked = row.picked || [];
                          const count = picked.length || (row.standard || row.requirement ? 1 : 0);
                          const localIndex = rowIndex - offset;
                          offset += count;
                          if (localIndex < 0 || localIndex >= count) return row;
                          if (picked.length) {
                            const nextPicked = picked.map((item, index) => index === localIndex ? { ...item, requirement } : item);
                            return { ...row, picked: nextPicked };
                          }
                          return {
                            ...row,
                            requirement,
                            ...(row.source === "manual" ? { manual: { ...row.manual, requirement_text: requirement } } : {}),
                          };
                        });
                      })}
                      fieldTypes={fieldTypes}
                      onFieldChange={(key, value) => setData((current) => ({ ...current, [key]: value }))}
                    />
                  )}
                />
              )}
              {newMaterial && (
                <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[#03121f]/70 p-4" onMouseDown={(e) => e.target === e.currentTarget && setNewMaterial(null)}>
                  <form role="dialog" aria-label="New material" onKeyDown={(e) => e.key === "Escape" && setNewMaterial(null)}
                    onSubmit={(e) => { e.preventDefault(); if (newMaterial.material.trim()) addNewMaterial(newMaterial); }}
                    className="w-full max-w-md rounded-xl border border-[#2f5b75] bg-[#0b2b47] p-5 shadow-2xl">
                    <h2 className="text-sm font-semibold text-white">New material</h2>
                    <p className="mt-1 text-[11px] text-[#9bbcc0]">Added to this report. With a type and tensile strength it is also saved to the material library.</p>
                    <div className="mt-4 grid grid-cols-2 gap-3">
                      {[["material", "Material / grade", "text", true], ["material_type", "Type (e.g. Structural steel)", "text"], ["fu", "Tensile strength (MPa)", "number"], ["fy", "Yield strength (MPa)", "number"],
                        ["young", "Young's modulus (GPa)", "number"], ["nu", "Poisson's ratio", "number"], ["rho", "Density (kg/m3)", "number"]].map(([key, label, type, required], i) => (
                        <label key={key} className={`block text-xs text-[#b9d0d8] ${i === 0 ? "col-span-2" : ""}`}>
                          {label}{required && <span className="text-[#f84f63]"> *</span>}
                          <input type={type} step="any" required={required} autoFocus={i === 0} value={newMaterial[key]}
                            onChange={(e) => setNewMaterial((current) => ({ ...current, [key]: e.target.value }))}
                            className="mt-1 w-full rounded-md border border-[#2f5b75] bg-[#16415f] px-3 py-2 text-sm text-white outline-none focus:border-[#f84f63]" />
                        </label>
                      ))}
                    </div>
                    <div className="mt-5 flex justify-end gap-2">
                      <button type="button" onClick={() => setNewMaterial(null)} className="rounded-md border border-[#2f5b75] px-3 py-1.5 text-xs text-[#c8dfe1] hover:border-[#f84f63]">Cancel</button>
                      <button type="submit" className="rounded-md bg-[#f84f63] px-3 py-1.5 text-xs font-semibold text-white">Add material</button>
                    </div>
                  </form>
                </div>
              )}
              {newStandard && (
                <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[#03121f]/70 p-4" onMouseDown={(e) => e.target === e.currentTarget && setNewStandard(null)}>
                  <form role="dialog" aria-label="New standard" onKeyDown={(e) => e.key === "Escape" && setNewStandard(null)}
                    onSubmit={(e) => { e.preventDefault(); addNewStandard(newStandard); }}
                    className="w-full max-w-lg rounded-xl border border-[#2f5b75] bg-[#0b2b47] p-5 shadow-2xl">
                    <h2 className="text-sm font-semibold text-white">New standard</h2>
                    <p className="mt-1 text-[11px] text-[#9bbcc0]">Added to this report's Summary of Compliance and saved to the standards library.</p>
                    <div className="mt-4 grid grid-cols-2 gap-3">
                      {[["code", "Standard code (e.g. ADR 62/02)", true], ["edition_year", "Edition / year", true], ["standard_title", "Standard title", true, 2],
                        ["clause_no", "Clause number", true], ["clause_title", "Clause title", true]].map(([key, label, required, span], i) => (
                        <label key={key} className={`block text-xs text-[#b9d0d8] ${span ? "col-span-2" : ""}`}>
                          {label}{required && <span className="text-[#f84f63]"> *</span>}
                          <input required={required} autoFocus={i === 0} value={newStandard[key]} onChange={(e) => setNewStandard((current) => ({ ...current, [key]: e.target.value }))}
                            className="mt-1 w-full rounded-md border border-[#2f5b75] bg-[#16415f] px-3 py-2 text-sm text-white outline-none focus:border-[#f84f63]" />
                        </label>
                      ))}
                      <label className="col-span-2 block text-xs text-[#b9d0d8]">Requirement
                        <textarea rows={3} value={newStandard.requirement_text} onChange={(e) => setNewStandard((current) => ({ ...current, requirement_text: e.target.value }))}
                          className="mt-1 w-full resize-y rounded-md border border-[#2f5b75] bg-[#16415f] px-3 py-2 text-sm text-white outline-none focus:border-[#f84f63]" />
                      </label>
                      <label className="col-span-2 block text-xs text-[#b9d0d8]">Conformity
                        <select value={newStandard.conformity} onChange={(e) => setNewStandard((current) => ({ ...current, conformity: e.target.value }))}
                          className="mt-1 w-full rounded-md border border-[#2f5b75] bg-[#16415f] px-3 py-2 text-sm text-white">
                          {["Full Compliant", "Partial Compliant", "Client Scope"].map((c) => <option key={c}>{c}</option>)}
                        </select>
                      </label>
                    </div>
                    <div className="mt-5 flex justify-end gap-2">
                      <button type="button" onClick={() => setNewStandard(null)} className="rounded-md border border-[#2f5b75] px-3 py-1.5 text-xs text-[#c8dfe1] hover:border-[#f84f63]">Cancel</button>
                      <button type="submit" className="rounded-md bg-[#f84f63] px-3 py-1.5 text-xs font-semibold text-white">Add standard</button>
                    </div>
                  </form>
                </div>
              )}
                            {imgTitle && (
                <div className="fixed inset-0 z-[96] flex items-center justify-center bg-[#03121f]/80 p-4">
                  <form
                    role="dialog" aria-label="Image heading"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const title = imgTitle.title.trim();
                      if (title) setData((current) => ({ ...current, [`cap__${imgTitle.id}`]: title }));
                      setImgTitle(null);
                    }}
                    onKeyDown={(e) => e.key === "Escape" && setImgTitle(null)}
                    className="w-full max-w-md rounded-2xl border border-[#2d5871] bg-[#0c2b44] p-5 shadow-2xl">
                    <h3 className="text-base font-semibold text-white">Image heading</h3>
                    <p className="mt-1 text-[11px] text-[#8faebb]">This is the caption shown with the image. You can change it later by clicking it in the report.</p>
                    <input autoFocus value={imgTitle.title} onChange={(e) => setImgTitle({ ...imgTitle, title: e.target.value })}
                      placeholder="e.g. Figure 3 - Von Mises stress plot"
                      className="mt-3 w-full rounded-md border border-[#2f5b75] bg-[#16415f] px-3 py-2 text-sm text-white outline-none focus:border-[#f84f63]" />
                    <div className="mt-4 flex justify-end gap-2">
                      <button type="button" onClick={() => setImgTitle(null)} className="rounded-md border border-[#2f5b75] px-3 py-1.5 text-xs text-[#c8dfe1] hover:border-[#f84f63]">Skip</button>
                      <button type="submit" className="rounded-md bg-[#f84f63] px-3 py-1.5 text-xs font-semibold text-[#0a1f36]">Save heading</button>
                    </div>
                  </form>
                </div>
              )}
              {editingImage && (
                <div className="fixed inset-0 z-[95] bg-[#03121f]/85 p-4">
                  <ImageEditor key={editingImage.id} imageUrl={editingImage.url} initialState={editorStates[editingImage.id]} title={editingImage.label} onSave={handleEditorSave} onClose={closeImageEditor} />
                </div>
              )}
            </div>
          )}

          {route === "issue" && (
            <section data-tour="preview-export" className="grid min-w-0 gap-4 sm:gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
              <div className={CARD}>
                <p className={EYEBROW}>Preview &amp; download</p>
                <h2 className="mt-1 text-2xl font-semibold text-white">Review and export</h2>
                <p className="mt-3 max-w-2xl text-sm leading-6 text-[#b6d3d4]">
                  Preview uses the same report engine as the final download. Check warnings and attached evidence before issuing the certification.
                </p>
                <div className="mt-7 grid grid-cols-1 gap-3 sm:flex sm:flex-wrap">
                  <ActionButton
                    onClick={() => {
                      setPreviewExpanded(true);
                      generate("preview");
                    }}
                    disabled={Boolean(busy)}
                    className="flex-1 sm:flex-none"
                  >
                    {busy === "preview" ? "Creating preview…" : "Preview PDF"}
                  </ActionButton>
                  <ActionButton variant="secondary" onClick={() => generate("pdf")} disabled={Boolean(busy)} className="flex-1 sm:flex-none">
                    {busy === "pdf" ? "Creating PDF…" : "Download PDF"}
                  </ActionButton>
                  <ActionButton variant="ghost" onClick={generateHtmlMaster} disabled={Boolean(busy)} className="flex-1 sm:flex-none">
                    {busy === "html-master" ? "Creating master PDF..." : "Download HTML master PDF"}
                  </ActionButton>
                  <ActionButton variant="secondary" onClick={() => generate("word")} disabled={Boolean(busy)} className="flex-1 sm:flex-none">
                    {busy === "word" ? "Creating Word…" : "Download Word"}
                  </ActionButton>
                  <ActionButton variant="ghost" onClick={openInStudio} disabled={Boolean(busy)} className="flex-1 sm:flex-none">
                    {busy === "studio" ? "Opening Studio…" : "Open in PDF Studio"}
                  </ActionButton>
                  <ActionButton variant="ghost" onClick={() => downloadTemplate("word")} className="flex-1 sm:flex-none">Blank Word</ActionButton>
                </div>
                {previewUrl && !previewExpanded && (
                  <div className="mt-7 overflow-hidden rounded-xl border border-[#2a5068] bg-[#061d31]">
                    <div className="flex items-center justify-between gap-3 border-b border-[#2a5068] bg-[#0b2b47] px-4 py-2">
                      <span className="text-xs font-medium text-[#c8dfe1]">PDF preview</span>
                      <button
                        type="button"
                        onClick={() => setPreviewExpanded(true)}
                        className="rounded-md border border-[#2f5b75] px-3 py-1.5 text-xs font-semibold text-[#c8dfe1] transition hover:border-[#f84f63] hover:text-white"
                      >
                        Expand preview
                      </button>
                    </div>
                    <iframe title="Generated report preview" src={previewUrl} className="h-[55dvh] min-h-[320px] w-full sm:h-[70vh] sm:min-h-[420px] lg:h-[720px]" />
                  </div>
                )}
                <AnimatePresence>
                  {previewUrl && previewExpanded && (
                    <motion.div
                      className="fixed inset-0 z-[100] flex flex-col bg-[#061523]/95 p-2 backdrop-blur-sm sm:p-4"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
                      role="dialog"
                      aria-modal="true"
                      aria-label="Expanded PDF preview"
                    >
                      <motion.div
                        className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#2f5b75] bg-[#0b2b47] shadow-2xl"
                        initial={{ opacity: 0, y: 16, scale: 0.985 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 8, scale: 0.99, transition: { duration: 0.18, ease: [0.32, 0.72, 0, 1] } }}
                        transition={{ type: "spring", stiffness: 420, damping: 38, mass: 0.9 }}
                      >
                        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#2f5b75] px-3 py-2.5 sm:px-5">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-white">PDF Preview</p>
                            <p className="text-[11px] text-[#9bbcc0]">Expanded view</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPreviewExpanded(false)}
                            className="shrink-0 rounded-md border border-[#2f5b75] px-3 py-2 text-xs font-semibold text-[#c8dfe1] transition hover:border-[#f84f63] hover:bg-[#f84f63]/10 hover:text-white"
                            aria-label="Minimize PDF preview"
                          >
                            Minimize ✕
                          </button>
                        </div>
                        <iframe
                          title="Expanded generated report PDF preview"
                          src={previewUrl}
                          className="min-h-0 w-full flex-1 bg-[#202124]"
                        />
                      </motion.div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <aside className="h-fit rounded-2xl border border-[#2a5068] bg-[#0b2b47] p-6">
                <h3 className="font-semibold text-white">Preview checklist</h3>
                <div className="mt-5 space-y-4 text-sm text-[#bdd6d6]">
                  <p><b className="text-[#f84f63]">{selected.length}</b> sections included</p>
                  <p><b className="text-[#f84f63]">{reportRows.length}</b> compliance rows</p>
                  <p><b className="text-[#f84f63]">{Object.values(files).filter(Boolean).length}</b> evidence files attached</p>
                </div>
                <div className="mt-8 rounded-xl bg-[#77c2bd]/10 p-4 text-xs leading-5 text-[#cbe3df]">
                  The certificate includes the standard verification QR and Australia watermark automatically.
                </div>
              </aside>
            </section>
          )}

          {route === "help" && (
            <section className={CARD}>
              <p className={EYEBROW}>Help & documentation</p>
              <h2 className="mt-1 text-2xl font-semibold text-white">Help & documentation</h2>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-[#b6d3d4]">
                Learn how to create trailer certification reports, manage project libraries, and issue final documents.
                Preview uses the same report engine as the final download. The Word file is a page-faithful visual
                companion of the controlled PDF; its pages are not independently editable. Check warnings and attached
                evidence before issuing the certification.
              </p>
              <div className="mt-7 space-y-4">
                <div className="rounded-xl border border-[#2f5b75] bg-[#0a2744] p-4">
                  <h4 className="font-semibold text-white mb-2">Getting started</h4>
                  <ul className="text-sm text-[#c8dfe1] space-y-2 list-disc pl-5">
                    <li>Enter RAE ID to look up project details automatically</li>
                    <li>Add materials from the project library</li>
                    <li>Complete compliance entries for each standard</li>
                    <li>Attach evidence images to report sections</li>
                    <li>Preview and export PDF or Word reports</li>
                  </ul>
                </div>
                <div className="rounded-xl border border-[#2f5b75] bg-[#0a2744] p-4">
                  <h4 className="font-semibold text-white mb-2">Project libraries</h4>
                  <ul className="text-sm text-[#c8dfe1] space-y-2 list-disc pl-5">
                    <li>Standards library — browse applicable standards and clauses</li>
                    <li>Materials library — manage steel, bolt, and welding material data</li>
                    <li>Source standards — link compliance entries to source documents</li>
                  </ul>
                </div>
              </div>
            </section>
          )}

          {route === "not-found" && <section className={CARD}><p className="text-[#ff8e9c]">This report page does not exist.</p><Link href="/" className="mt-4 inline-block text-sm font-semibold text-[#8ed0c9] underline">Return to project details</Link></section>}
<div data-tour="stage-nav" className={`${route === "dashboard" || route === "section" ? "hidden " : ""}mt-12 border-t border-[#2a5068]/40 pt-8 px-6`}>
            <div className="flex flex-wrap justify-between items-center gap-4">
              <div className="text-xs text-[#6b7c86] uppercase tracking-wider font-medium">Stage navigation</div>
              <div className="flex items-center gap-3 text-sm text-[#b9d2d3]">
                <span className="text-[#6b7c86]">{route === "home" ? "1" : route === "projects" ? "2" : route === "section" ? "3" : "4"} / 4</span>
              </div>
              <div className="flex w-full gap-3 sm:w-auto">
                <button
                  onClick={() => {
                    if (route === "home") router.push("/");
                    else if (route === "projects") router.push("/");
                    else if (route === "section") {
                      const idx = reportSections.findIndex((s) => s.id === activeSection.id);
                      router.push(idx > 0 ? `/${reportSections[idx - 1].id}` : "/dashboard");
                    } else if (route === "issue") router.push("/" + (reportSections[reportSections.length - 1]?.id || ""));
                  }}
                  className="min-h-10 flex-1 rounded-md px-4 py-2 text-sm font-semibold border border-[#2f5b75] bg-transparent text-[#b9d2d3] hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed sm:flex-none"
                >
                  Back
                </button>
                <button
                  onClick={() => {
                    if (route === "home") router.push(`/${encodeURIComponent(reportSections[0]?.id || "cert")}`);
                    else if (route === "projects") {
                      const firstSection = reportSections[0];
                      router.push(firstSection ? `/${firstSection.id}` : "/issue");
                    }
                    else if (route === "section") {
                      const idx = reportSections.findIndex((s) => s.id === activeSection.id);
                      router.push(idx < reportSections.length - 1 ? `/${reportSections[idx + 1].id}` : "/issue");
                    } else if (route === "issue") router.push("/issue");
                  }}
                  className="min-h-10 flex-1 rounded-md px-4 py-2 text-sm font-semibold border border-[#f84f63] bg-[#f84f63] text-[#0a1f36] hover:bg-[#ff667a] disabled:opacity-30 disabled:cursor-not-allowed sm:flex-none"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <TourGuide open={tourOpen} onClose={() => setTourOpen(false)} />

      <AnimatePresence>
      {profileModal && (
        <motion.div
          className="fixed inset-x-0 bottom-0 top-[64px] z-[70] flex items-start justify-end overflow-y-auto px-3 pb-4 pt-2 sm:px-6 lg:px-10"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24, ease: [0.32, 0.72, 0, 1] }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeProfile();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="manage-profile-title"
            className="relative mt-0 max-h-[calc(100dvh-82px)] w-full max-w-[390px] overflow-y-auto rounded-xl border border-[#47718a] bg-gradient-to-br from-[#123b59] via-[#0b2b47] to-[#09243d] p-4 shadow-[0_22px_70px_rgba(0,0,0,.48)] ring-1 ring-white/5 sm:rounded-2xl sm:p-5"
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.985, transition: { duration: 0.16, ease: [0.32, 0.72, 0, 1] } }}
            transition={{ type: "spring", stiffness: 420, damping: 38, mass: 0.85 }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 id="manage-profile-title" className="text-sm font-semibold text-white">Manage Profile</h3>
              <button onClick={closeProfile} className="rounded-full border border-[#2f5b75] bg-transparent px-2 py-1 text-xs text-[#c8dfe1] hover:bg-white/5">&times;</button>
            </div>
            {profileStatus && (
              <p className={`mb-3 text-sm ${profileStatus === "Profile saved." || profileStatus === "Password changed." ? "text-[#6fd08a]" : "text-[#ff8e9c]"}`}>{profileStatus}</p>
            )}
            {resetMode ? (
              <form onChange={() => setProfileStatus("")} onSubmit={(e) => { e.preventDefault(); doResetPassword(); }}>
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs text-[#8fbcc0] mb-1">Forgot password â€” authenticate</label>
                    <p className="mb-2 text-xs text-[#8fbcc0]">Enter your current password to verify, then set a new password.</p>
                  </div>
                  <div>
                    <label className="block text-xs text-[#8fbcc0] mb-1">Current password</label>
                    <div className="relative">
                      <input
                        className="w-full rounded border border-[#2f5b75] bg-[#0a2744] px-3 py-2 text-[13px] text-white pr-10 focus:outline-none focus:border-[#f84f63]"
                        type={passwordVisible ? "text" : "password"}
                        value={resetForm.current_password}
                        onChange={(e) => setResetForm((current) => ({ ...current, current_password: e.target.value }))}
                        placeholder="Current password"
                      />
                      <button
                        type="button"
                        onClick={() => setPasswordVisible((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[#2f5b75] bg-transparent px-1 py-0 text-[10px] text-[#c8dfe1] hover:text-[#c8dfe1]"
                        aria-label="Toggle password visibility"
                      >
                        {passwordVisible ? "🙈" : "👁"}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs text-[#8fbcc0] mb-1">New password</label>
                    <div className="relative">
                      <input
                        className="w-full rounded border border-[#2f5b75] bg-[#0a2744] px-3 py-2 text-[13px] text-white pr-10 focus:outline-none focus:border-[#f84f63]"
                        type={passwordVisible ? "text" : "password"}
                        value={resetForm.new_password}
                        onChange={(e) => setResetForm((current) => ({ ...current, new_password: e.target.value }))}
                        placeholder="New password (min 8 chars)"
                      />
                      <button
                        type="button"
                        onClick={() => setPasswordVisible((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[#2f5b75] bg-transparent px-1 py-0 text-[10px] text-[#c8dfe1] hover:text-[#c8dfe1]"
                        aria-label="Toggle password visibility"
                      >
                        {passwordVisible ? "🙈" : "👁"}
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-[#8fbcc0]">Authentication required: your current password must be correct before the new password is saved.</p>
                </div>
                <div className="mt-4 flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => { setResetMode(false); setProfileStatus(""); }}
                    className="flex-1 rounded-md border border-[#2f5b75] bg-transparent px-4 py-2 text-sm font-semibold text-[#c8dfe1] hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed"
                    disabled={Boolean(profileBusy)}
                  >
                    Back to profile
                  </button>
                  <button
                    type="submit"
                    className="flex-1 rounded-md border border-[#f84f63] bg-[#f84f63] px-4 py-2 text-sm font-semibold text-[#0a1f36] hover:bg-[#ff667a] disabled:opacity-30 disabled:cursor-not-allowed"
                    disabled={Boolean(profileBusy)}
                  >
                    {profileBusy === "save" ? "Resetting…" : "Reset password"}
                  </button>
                </div>
              </form>
            ) : (
              <form onChange={() => setProfileStatus("")} onSubmit={(e) => { e.preventDefault(); updateProfile(); }}>
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs text-[#8fbcc0] mb-1">Full name</label>
                    <input
                      className="w-full rounded border border-[#2f5b75] bg-[#0a2744] px-3 py-2 text-[13px] text-white focus:outline-none focus:border-[#f84f63]"
                      value={profileForm.full_name}
                      onChange={(e) => setProfileForm((current) => ({ ...current, full_name: e.target.value }))}
                      placeholder="Full name"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#8fbcc0] mb-1">Email</label>
                    <input
                      className="w-full rounded border border-[#2f5b75] bg-[#0a2744] px-3 py-2 text-[13px] text-white focus:outline-none focus:border-[#f84f63]"
                      type="email"
                      value={profileForm.email}
                      onChange={(e) => setProfileForm((current) => ({ ...current, email: e.target.value }))}
                      placeholder="email@example.com"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#8fbcc0] mb-1">Initials</label>
                    <input
                      className="w-full rounded border border-[#2f5b75] bg-[#0a2744] px-3 py-2 text-[13px] text-white focus:outline-none focus:border-[#f84f63] uppercase"
                      maxLength={5}
                      value={profileForm.initials}
                      onChange={(e) => setProfileForm((current) => ({ ...current, initials: e.target.value.toUpperCase() }))}
                      placeholder="JD"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#8fbcc0] mb-1">Profile picture (upload)</label>
                    <div className="relative group">
                      <input
                       type="file"
                        accept="image/png,image/jpeg,image/jpg,image/gif,image/webp"
                        className="w-full rounded border border-[#2f5b75] bg-[#0a2744] px-3 py-2 text-[13px] text-white focus:outline-none focus:border-[#f84f63]"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          setProfileForm((current) => ({ ...current, avatar_file: file }));
                          const url = URL.createObjectURL(file);
                          setAvatarPreview(url);
                          uploadAvatar(file);
                        }}
                      />
                      {avatarPreview && (
                        <div className="absolute right-2 top-2 flex items-center gap-2">
                          <img src={avatarPreview} alt="Preview" className="w-8 h-8 rounded-full border border-[#2f5b75] object-cover" />
                          <span className="text-[10px] text-[#6fd08a] font-medium">Preview</span>
                        </div>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#6b7c86]">Upload a PNG, JPG, GIF, or WEBP image (max 2 MB). Saved to your profile.</p>
                  </div>
                  <div className="grid gap-3">
                    <div>
                      <label className="block text-xs text-[#8fbcc0] mb-1">Current password</label>
                      <div className="relative">
                        <input
                          className="w-full rounded border border-[#2f5b75] bg-[#0a2744] px-3 py-2 text-[13px] text-white pr-10 focus:outline-none focus:border-[#f84f63]"
                          type={passwordVisible ? "text" : "password"}
                          value={profileForm.current_password}
                          onChange={(e) => setProfileForm((current) => ({ ...current, current_password: e.target.value }))}
                          placeholder="••••••••"
                        />
                        <button
                          type="button"
                          onClick={() => setPasswordVisible((v) => !v)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[#2f5b75] bg-transparent px-1 py-0 text-[10px] text-[#c8dfe1] hover:text-[#c8dfe1]"
                          aria-label="Toggle password visibility"
                        >
                          {passwordVisible ? "🙈" : "👁"}
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-[#8fbcc0]">Initials are derived from your full name and shown on your profile avatar.</p>
                  <button
                    type="button"
                    onClick={() => { setResetMode(true); setProfileStatus(""); }}
                    className="w-full rounded-md border border-[#2f5b75] bg-transparent px-3 py-2 text-sm font-semibold text-[#8ed0c9] hover:bg-white/5"
                  >
                    Forgot password?
                  </button>

                  <button
                    type="button"
                    onClick={() => { closeProfile(); logout(); }}
                    className="w-full rounded-md border border-[#f84f63]/50 bg-transparent px-3 py-2 text-sm font-semibold text-[#ff8e9c] hover:bg-[#f84f63]/10"
                  >
                    Sign out
                  </button>
                </div>
                <div className="mt-4 flex gap-2.5">
                  <button
                    type="button"
                    onClick={closeProfile}
                    className="flex-1 rounded-md border border-[#2f5b75] bg-transparent px-4 py-2 text-sm font-semibold text-[#c8dfe1] hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed"
                    disabled={Boolean(profileBusy)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 rounded-md border border-[#f84f63] bg-[#f84f63] px-4 py-2 text-sm font-semibold text-[#0a1f36] hover:bg-[#ff667a] disabled:opacity-30 disabled:cursor-not-allowed"
                    disabled={Boolean(profileBusy)}
                  >
                    {profileBusy === "save" ? "Saving…" : "Save changes"}
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>
    </Shell>
  );
}
