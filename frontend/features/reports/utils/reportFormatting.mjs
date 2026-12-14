const localDateISO = (date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};
const formatReportDate = (value, fallback = "—") => {
  if (!value) return fallback;
  const match = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const dmy = String(value).trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); // typed day-month-year
  if (dmy) return `${dmy[1].padStart(2, "0")}/${dmy[2].padStart(2, "0")}/${dmy[3]}`;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed.toLocaleDateString("en-GB");
};

// The id of the "Revision date" field in the schema (falls back to rev_date).
const revisionKeyOf = (schema) =>
  schema?.general?.find((f) => /rev(ision)?[\s_-]*date/i.test(`${f.id} ${f.label || ""}`))?.id || "rev_date";
const stripStaleBodies = (data) =>
  Object.fromEntries(
    Object.entries(data || {}).filter(([key, value]) => !(key.startsWith("body__") && /\[\s[^\]]+\s\]/.test(String(value))))
  );

const joinList = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

// "AS4100-1998" / "AS 4100" + edition 1998  ->  "AS 4100:1998"; other codes (e.g. "ADR 62/02") are kept as they are.
const shortStandardName = ({ code, year }) => {
  const m = code.match(/^AS\s*(\d{3,4})(?:\s*[-:.]\s*(\d{4}))?$/i);
  if (!m) return code;
  const yr = m[2] || year;
  return `AS ${m[1]}${yr ? `:${yr}` : ""}`;
};

// "1) **ADR 62/02 –** Australian Design Rules 62/02 – Mechanical Connections Between Vehicles – 2007."
const standardListLine = (item, index) => {
  const title = item.title.replace(/[.\s]+$/, "");
  if (!title) return `${index + 1}) **${item.code}**`;
  const showYear = item.year && !item.code.includes(item.year) && !title.includes(item.year);
  return `${index + 1}) **${item.code} –** ${title}${showYear ? ` – ${item.year}` : ""}.`;
};

// Everything the Background / Conclusion wording needs from the Summary of Compliance and the project fields.
function buildNarrativeContext({ rows = [], catalog = [], reportRows = [], general = [] }) {
  const list = [];
  const seen = new Set();
  const add = (item) => {
    const code = String(item?.code || "").trim();
    if (!code || seen.has(code.toLowerCase())) return;
    seen.add(code.toLowerCase());
    list.push({ code, year: String(item.edition_year || "").trim(), title: String(item.title || "").trim() });
  };
  rows.forEach((row) => {
    if (!(row.picked?.length || row.standard || row.requirement)) return;
    const entry = catalog.find((item) => String(item.id) === String(row.standardId));
    if (entry) add(entry);
    else if (row.manual?.code) add({ code: row.manual.code, edition_year: row.manual.edition_year, title: row.manual.standard_title });
  });
  if (!list.length) {
    // Catalog not loaded yet: fall back to the label shown in the Summary of Compliance.
    reportRows.forEach((row) => add({ code: String(row?.standard || "").replace(/^standard\s*:\s*/i, "").replace(/\s*[-–—]\s*\d+(?:\.\d+)+.*$/, "") }));
  }
  const adr = list.filter((item) => /^ADR/i.test(item.code));
  const clientField = general.find((field) => /client|customer|company/i.test(`${field.id} ${field.label || ""}`));
  return {
    standardsText: joinList(list.map(shortStandardName)),
    adrText: joinList((adr.length ? adr : list).map(shortStandardName)),
    standardsList: list.map(standardListLine).join("\n"),
    clientKey: clientField?.id || "",
  };
}


export { localDateISO, formatReportDate, revisionKeyOf, stripStaleBodies, buildNarrativeContext };
