import { test } from "node:test";
import assert from "node:assert/strict";
import { localDateISO, formatReportDate, revisionKeyOf, stripStaleBodies, buildNarrativeContext } from "./reportFormatting.mjs";

test("report dates and revision fields retain their existing formats", () => {
  assert.equal(localDateISO(new Date(2024, 0, 2)), "2024-01-02");
  assert.equal(formatReportDate("2024-01-02"), "02/01/2024");
  assert.equal(formatReportDate("3/4/2024"), "03/04/2024");
  assert.equal(formatReportDate(""), "—");
  assert.equal(revisionKeyOf({ general: [{ id: "revision_date" }] }), "revision_date");
  assert.equal(revisionKeyOf(null), "rev_date");
});

test("draft cleanup removes only stale narrative bodies", () => {
  assert.deepEqual(stripStaleBodies({ body__a: "Hello [ Client ]", body__b: "Hello", project: "[ Client ]" }), { body__b: "Hello", project: "[ Client ]" });
});

test("narrative context deduplicates standards and keeps their presentation", () => {
  const result = buildNarrativeContext({ rows: [{ standardId: 1, standard: "x" }, { standardId: 1, requirement: "y" }], catalog: [{ id: 1, code: "AS4100", edition_year: "1998", title: "Steel structures" }], general: [{ id: "client_name", label: "Client" }] });
  assert.equal(result.standardsText, "AS 4100:1998");
  assert.equal(result.standardsList, "1) **AS4100 –** Steel structures – 1998.");
  assert.equal(result.clientKey, "client_name");
});
