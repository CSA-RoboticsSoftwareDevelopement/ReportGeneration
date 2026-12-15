# ReportGenix operations security and technical assessment

## Run and deployment configuration

The actual application entry points are `uvicorn main:app` in proj and Next's scripts in frontend. The root npm manifest has no application start scripts. Existing [proj/README.md](../proj/README.md) gives the two-terminal development workflow:

```powershell
# Backend terminal, from ReportGeneration/proj
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8031 --reload
```

```powershell
# Frontend terminal, from ReportGeneration/frontend
npm install
npm run dev
```

These are documented commands, not commands executed for this review. Next production scripts are `npm run build` and `npm run start`. There is no inspected production process supervisor, Docker/Compose, reverse-proxy configuration, CI workflow, infrastructure code or full database bootstrap. A runnable rebuild requires supplying those operational pieces and the existing database contracts.

| Configuration | Current implementation |
| --- | --- |
| `BACKEND_ORIGIN` | Next rewrite target; default http://127.0.0.1:8031 |
| `FRONTEND_ORIGIN` | Backend root redirect; default http://127.0.0.1:3031; set the public HTTPS origin in production |
| `APP_ENV` | production/prod enforces secure session configuration; default development |
| `AUTH_SESSION_SECRET` | Stable secret, at least 32 chars; required in production |
| `AUTH_COOKIE_SECURE` | Defaults enabled in production; production refuses disabled |
| `AUTH_DB_*`, `DB_*`, `RAE_DB_*`, `STANDARDS_DB_*`, `MATERIALS_DB_*` | Database connections and fallback rules detailed in database document |
| `REPORT_HTML_TEMPLATE`, `REPORT_HTML_CHROME` | Optional HTML master and browser executable |
| Text-recognition executable/data settings | Optional Studio dependency, separate from report generation |

At import, config loads local .env values before database modules. Main prepares the avatar directory and session configuration. In development, absent/default secret is generated once in `uploads/.auth_session_secret` and reused after restart. Invalid/too-short secrets fail startup. PDF Studio prepares its root directory. Engine discovers fonts from assets or OS locations. No startup readiness check verifies every database, library table, template or optional converter.

The current assets include template PDFs, a DOCX, logo, watermark and default QR. The inspected tree has no `proj/assets/fonts` or `fatigue.png`; engine font fallback to Helvetica remains available, but live font asset requests can fail and printed pagination/Unicode behavior can vary by machine. PDF.js worker, CMaps and standard font resources are vendored in frontend/public; their versions must stay compatible with pdfjs-dist.

Persistent storage comprises MySQL plus uploads. New report images are BLOBs; old images, avatars, Studio documents, extracted fonts and local development secret use disk. Multiple web instances need compatible database configuration, stable cookie secret and shared/appropriately routed filesystem state. The process-local build cache/schema locks/Studio lock do not coordinate multiple workers.

## Security architecture

Sources: [main.py](../proj/main.py), [auth.py](../proj/auth.py), [reports_store.py](../proj/reports_store.py), [pdf_studio.py](../proj/pdf_studio.py), [engine.py](../proj/engine.py), [Next config](../frontend/next.config.mjs).

| Concern | Implemented mechanism | Missing protection or concrete limitation |
| --- | --- | --- |
| Password storage | bcrypt hash/check; 8-character minimum and 72-byte maximum; active-account check | No login/signup rate limiting, verification email, MFA, password history or compromised-password check in source |
| Session | Signed HttpOnly cookie `trailer_report_session`, SameSite Strict, 12-hour max age | Cookie payload is signed, not encrypted; no server session registry/revocation. Logging out/password change does not invalidate another valid copied cookie |
| Secret handling | Production startup refuses missing/short secret or insecure cookie mode; local stable file | Development secret and real .env must remain private and outside public backups/source publishing; no managed secret store integration |
| CSRF | Session token and constant-time header comparison, including auth writes | Custom clients must obtain/refresh token; browser CORS behavior is not an auth substitute |
| Authorization | Active user lookup per protected API; report owner filter; Studio owner metadata check | No RBAC/admin/reviewer roles; any owner may change dashboard approved status; shared libraries can be changed by any authenticated user |
| SQL injection | Parameter placeholders for values; dynamic update names from allowlists | No ORM validation/pool; deployment grants/TLS are not explicitly configured; multi-step owner check/mutation not atomic |
| Input validation | Account/library length/range checks; report/image ID regex; body/size caps in selected routes | Report snapshot JSON largely untyped; generation multipart images read without report-store's 25 MiB cap; numeric values not universally finite/positive. Image DELETE does not validate kind even though it incorporates kind into a legacy filesystem path; apply the PUT allowlist before any path construction |
| Uploads | Avatar MIME/extension/2 MiB checks; report MIME prefix/25 MiB; Studio reads up to 120 MiB and parses PDFs/images where used | Client MIME can be spoofed; report storage does not decode images; no malware scan, image pixel/decompression cap or aggregate request limit |
| XSS | React escapes normal UI; engine XML/HTML escaping; live field patch uses text nodes; paragraph style allowlists | Live preview uses dangerouslySetInnerHTML for server-built markup. This is not a general HTML sanitizer; audit all future markup sources. Table formulas use Function after arithmetic-character filtering, which also matters when introducing a frontend CSP. Security headers are applied by FastAPI, not a demonstrated frontend CSP policy |
| Browser headers | nosniff, DENY framing, no-referrer, restrictive permissions and backend CSP; HSTS when secure cookies enabled | CSP permits unsafe-inline scripts/styles; Next frontend responses are a different server and lack matching explicit headers config |
| CORS | Same-origin Next rewrites; no permissive CORSMiddleware | Direct cross-origin API clients not supported by configured CORS. Expose-Headers on generate is not Access-Control-Allow-Origin |
| API privacy/cache | Backend API defaults Cache-Control no-store; image/artwork handlers have explicit private/public caching | Static avatars public; OpenAPI/docs public. Image response cache can retain a same-URL old version; primary fetch wrapper requests no-store |
| PDF protection | AES-256 protected download copy and permissions | Plaintext working PDF, undo files and non-PDF export remain accessible to owner; output password protection is not encrypted workspace storage |
| Sharing | High-entropy token, constant-time compare, expiry and owner-gated token creation | Public bearer access, mutable current output, no revocation endpoint, metadata scan lookup; session TTL can undercut share expiry |
| Error handling | Safe RAE lookup error, auth/library exceptions, Studio operation messages | Some handlers include exception text; HTML status exposes local source path; report-store raw SQL/JSON failures can 500; detailed server logs need access controls |
| Audit/issuance | User/report metadata and timestamps | No immutable issuance, approval signature, revision audit or protected signing step; fixed certifier text is not cryptographic signing |

### Security data flow

```mermaid
sequenceDiagram
    participant B as Browser same origin
    participant N as Next rewrite
    participant F as FastAPI
    participant A as users database
    participant R as Report or PDF storage
    B->>N: Cookie and CSRF header for write
    N->>F: Proxy request
    F->>F: Verify signed cookie and CSRF
    F->>A: Fetch active user
    A-->>F: User identity
    F->>R: Verify report/session owner
    alt Authorized
        F->>R: Perform operation
        F-->>B: Data with security headers
    else Missing session, token or ownership
        F-->>B: 401, 403 or 404
    end
```

Signed cookie integrity and per-request active user lookup are implemented. There is no per-report sharing of structured report state; public PDF token sharing is a separate mechanism. Current project/customer details and images are sensitive engineering information even though there is no special classification system in code.

## Performance and reliability

### Existing optimizations

| Mechanism | Evidence and practical effect | Limit |
| --- | --- | --- |
| Live HTML instead of PDF every keystroke | `LiveReportPreview` uses engine blocks and patches linked values locally | Still server round-trip for recalculated narrative, plus DOM measurement |
| 200 ms preview debounce/abort | Replaces outdated fetches; holds refresh while editing | Cannot guarantee abort of synchronous Python work |
| Exclude local overlays from HTML rebuilds | txt/tbl/PDF image transform keys removed from story request data | Browser/final overlay layout can differ |
| Base PDF cache | main `_build_pdf_cached`: six entries, 300-second TTL, SHA-1 of core data/layout/selection/extras/removals and all image bytes | Per-process and unpartitioned by user; hash calculation/full image upload still required; not a measured latency guarantee |
| Overlay-only cache reuse | img_dx/img_dy/img_scale/txt keys removed from base-PDF cache key | tbl keys are not removed by this backend cache filter even though HTML filter excludes them |
| Memoization and DOM stability | memo blocks, useMemo/useCallback, preserved HTML object identity and field-focused patching | Large central report component still coordinates extensive state; object recreation/signatures trigger work |
| Image drag throttling | ImageEditor requestAnimationFrame and refs | Whole canvas redraw and large flattened PNG/data URL memory cost remain |
| Lazy PDF pages/thumbnails | Section LazyThumb/LazyPage IntersectionObservers; PDF.js dynamic import | Not full live HTML report virtualization |
| Cancel PDF render tasks | PageSurface cancels canvas/text-layer work and bounds device pixel ratio | Studio generally reloads full PDF after mutations |
| Restore concurrency and dedup | Four image workers, shared pending promise, successful partial cache | Each image also incurs authenticated user and report owner SQL queries |
| Restore retry | Four attempts, exponential backoff, timeout, progress | Applies to read restoration/list requests, not general write autosave |
| Save debounce/dedup | 1200 ms report and 600 ms media timers; File identity comparison | Weak equal-length editor-state detector; no outbox/conflict ordering |
| Database indexes in source | rg_reports(owner,updated), rg_images(report_id), primary keys | Existing external/library indexes unknown; no query timings measured |
| Atomic PDF file replacement | Temporary save then os.replace; revision guard for transient previews | Metadata write is separate/non-atomic; locks process-local; failed mutation can still affect in-memory/history bookkeeping |

### Bottlenecks and failure modes

Report exports can build the story twice to resolve index pages. `NumCanvas` retains page state for numbering. Word rasterizes every page at 200 DPI and embeds PNGs. `/preview/pages` rasterizes all pages to base64 PNG by default at 1.6 scale, amplifying memory and response size. PDF preview `png=0` avoids that particular work but not the underlying build.

Main async generation handlers call synchronous ReportLab/PyMuPDF functions directly. Rendering and some synchronous database calls can block the event loop under load. There is no worker pool/job queue for generation, no progress job protocol, and no rendering timeout/page-count limit in the normal report route. Moving this work to controlled workers is a proposed improvement, not current behavior.

Report list SELECT includes every owner's report snapshot to extract dates. Full `sig` duplicates much of snapshot JSON; large lists are not paginated. Multiple `_run` calls reopen database connections and perform owner checks. RAE prefix search casts ID columns to CHAR and uses OR across joins, potentially preventing efficient indexed lookup. There are no measured database execution plans or benchmarks supporting a numeric performance claim.

Studio serializes many document mutations with a global RLock, so unrelated documents can contend. Every mutation can snapshot the entire PDF and reload it in the browser. Shares scan session metadata files linearly. Cleanup runs on session creation and scans/deletes old directories; it is not an external scheduled retention task. The backend supports reusable revisioned preview sessions, but the current SectionPdfEditor creates a fresh preview on rebuild and deletes the prior one rather than passing its ID for replacement.

Recoverability is strongest during report media restoration: errors gate saving and successful downloads are retained for retry. Write recovery is weaker: autosave/media failures mainly log, navigation/unload can lose pending changes, and separate snapshot/image commits permit partial persistence. A successful base PDF can also conceal failed overlay rendering because overlay exceptions fall back to the original report.

## Technical challenges and implemented solutions

These problems and solutions are inferred from current implementation and explanatory code comments, not a reconstruction of unavailable development history.

| Problem and root cause | Implemented solution and affected code | Trade-off and remaining limitation |
| --- | --- | --- |
| Inline value editing loses caret when server blocks replace DOM | LiveReportPreview.patch skips active element; pending blocks held while editing; stable block markup objects | Custom DOM ownership complicates React updates; pending refresh can delay computed wording |
| Narrative edits become disconnected from shared inputs | Engine value tags and `{field}` token roundtrip; stable paragraph IDs; `_para_overrides` | Default wording/verdict changes can detach old edits; row position still affects analysis identity |
| Browser/print pagination drift | Shared engine story/styles, font loading/measurement, 2 pt slack; ReportLab second pass and markers | Two independent layout engines; large blocks and missing fonts can disagree |
| Manually added pages lose figures or shrink them | Anchored blank-page flowables, `_anchored_blanks`, `_blank_page`, figure anchors and end fallback | Paragraph/image anchors can disappear; legacy page operations coexist |
| Images disappear after restart or reopening | rg_images BLOB column, legacy file fallback; manifest restoration with retries and completeness gate | Existing missing metadata cannot be recovered by fetching disk automatically; snapshot/media are separate commits |
| Slow restore overwrites user changes or deletes failed images | Abort/sequence guard, shared pending promise, baseline media merge, save gating in page.jsx | No equivalent general text conflict merge or cross-tab consistency |
| Development restart invalidates auth during background saves | Persisted local session-secret file in main.py | Requires secure local file preservation and stable production secret |
| Frequent PDF preview creates transient workspace directories/history | `/api/pdf/preview` supports reuse and monotonic revisions; current SectionPdfEditor deletes prior sessions, plus cleanup DELETE and TTL | Frontend rebuild does not supply the old doc_id, so reuse is not active there; disk churn persists and process locks do not protect multiple workers |
| Image drag geometry differs between canvas, CSS and PDF | Logical canvas coordinates, pt/mm conversions, normalized Studio geometry and rotation transforms | A4 fallback constants coexist with Letter; tool-specific regression coverage incomplete |
| Word layout drifts from controlled PDF | build_word embeds rasterized final PDF pages | Appearance preserved at cost of editable/searchable/accessibility semantics and file size |
| Imported PDF replacement text erases content before fit or loses fonts | `_insert_editable_text` validates fit first, font discovery/Unicode fallback, regression tests | PDF text is not a flowing semantic document; font availability remains machine-dependent |
| Material-list migration leaves old calculation fields blank | Ctx.raw first-row fallback and legacy normalization; coupling diameter parsed from M-size | No per-component material assignment; multiple sources of root/row truth remain |
| Responsive editor panels constrain working area | ResizeObserver fit, panel toggles, scrollable thumbnail/page regions, preview modal fitting | Desktop-oriented complex layout; no measured device/browser compatibility matrix |

## Verification performed

Only isolated existing tests were run. No live backend was started and no database/API mutations were performed. The source tree and existing user uploads were left unchanged; documentation is the only intended addition. Existing untracked avatar/Studio artifacts predated this review.

From proj:

```text
python -B -m unittest tests.test_engine_calculations tests.test_manual_page_flow tests.test_default_qr tests.test_pdf_text_edit
Ran 11 tests
10 passed, 1 failed
```

The failure is `AnalysisCalculationTests.test_analysis_six_weld_check_placeholder_and_calculation`. Its first assertion expects `Include weld check? [ Include weld check? ]`, absent from the current always-appended weld worksheet. The test also contains later old wording expectations that were not reached. This establishes a test/implementation mismatch, not validation of the current weld equations.

Passing backend cases exercise coupling metric bolt/material fallback, missing-edge-distance placeholder behavior, applicant/address formatting, manual-page figure flow, QR aspect/custom/removal behavior and four PDF text edit cases (size, bullet rendering, Unicode font, overflow protection). These do not cover authentication, database persistence, all formulas, browser layout or complete exports through HTTP.

From frontend:

```text
node --test app/reportMediaRestore.test.mjs
8 tests passed, 0 failed
```

These cover startup retries/bounded concurrency, partial-cache retry, abort during retry, empty image retry, timeout recovery, missing image errors, preserving concurrent local media changes and delivering metadata before slow images. No tests were added, application fixes made or dependencies installed. No production throughput/latency measurements, live schema inspection or deployment smoke test was performed.

## Existing limitations and proposed improvements

| Priority | Existing limitation and evidence | Proposed change and useful acceptance evidence |
| --- | --- | --- |
| Highest | `strength_block` can pass missing inputs; conclusion/fatigue wording unconditional; warnings do not gate export and main download handler does not display X-Warnings | Explicit complete/pass/fail/not-assessed calculation results; visible warning handling; no passing text for incomplete checks; engineering-approved boundary fixtures |
| Highest | Analysis heading uses row position while template matching uses clause text | Stable row ID to calculation identity mapping; reorder clauses without changing data meaning or producing wrong titles |
| Highest | rg_reports DDL declares unsupported very large VARCHAR and other base schemas are absent | Inspect actual definitions, add versioned migrations/provisioning; prove clean supported MySQL setup without ad hoc edits |
| High | Snapshot and image writes separate; no server version or unload flush | Atomic report revision/asset manifest protocol, ordered writes and conflict response; simulate failed uploads and concurrent tabs |
| High | Overlay failures return base PDF without warning | Return explicit failure or surfaced structured warning; tests verify final output contains all intended edits |
| High | Upload/type/size enforcement differs between store and generation | Shared validated input models and upload budgets, actual image decoding and finite-positive engineering validation |
| High | No role-based approval, revocation or immutable issuance | Explicit authorization model and versioned issued artifacts where required; audit actor/date/hash and prevent silent post-approval changes |
| Medium | Equal-length editor state/thumbnail save detector can miss changes | Content hashes or explicit dirty revision counters; regression for equal-length state edits |
| Medium | Missing bundled fonts/assets and mixed page constants | Package deterministic fonts/artwork, unify geometry; browser/PDF reference-image/page mapping checks |
| Medium | Synchronous render/DB work in async routes and global Studio lock | Controlled render jobs/thread/process boundary, per-document locking and cross-worker strategy; realistic load testing |
| Medium | Report list full snapshots/no pagination; repeated DB connects; RAE cast search | Paginated metadata queries, dedicated date fields, connection strategy and verified query plans |
| Medium | Report DOCX images versus Studio DOCX text creates different expectations | Explicitly label export semantics; add native semantic DOCX only if required and accept layout differences |
| Medium | Shared libraries writable by all authenticated accounts | Curated library roles, optimistic update control and change history |
| Medium | No packaged deployment/backup/retention/health checks | Reproducible environment, persistent storage backup/restore exercise, health/readiness endpoints and aligned share/session retention |

These changes are recommendations derived from existing code. None have been applied as part of this documentation task.
