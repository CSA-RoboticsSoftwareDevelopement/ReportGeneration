# ReportGenix architecture and application workflows

## Technical overview

The application turns a report data dictionary into an engineering certification document. The dictionary holds identity fields, material rows, compliance rows, engineer-entered results and editing instructions. Uploaded images supply the visual evidence. The system performs a limited set of algebraic calculations during document construction; it does not run a finite element solver or integrate programmatically with ANSYS or Inventor. References to those tools in report narratives describe external engineering work.

The deployed application consists of two web processes and MySQL. The Python service is a modular monolith: route handlers invoke plain Python database modules, rendering functions and filesystem utilities in process. There is no task queue, service bus, ORM or independently deployed calculation service in the source.

Source: [main.py](../proj/main.py), [engine.py](../proj/engine.py), [page.jsx](../frontend/app/page.jsx).

## Actual technology stack

| Area | Technology in source | Responsibility and integration |
| --- | --- | --- |
| Browser framework | Next.js `15.4.6`, React/React DOM `19.1.1` | App Router routes, client-side editing, navigation and React state |
| Styling | Tailwind CSS/PostCSS `^4.1.12`, global CSS, inline styles | Responsive panels, dialogs, PDF text layers and document styling |
| Animation | Framer Motion `^14.14.0` | UI transitions with AnimatePresence/motion; CSS also supplies animations |
| State | React state, refs, memoization and callbacks | Report model and editor state; sessionStorage for draft metadata; module variables preserve media across route remounts |
| PDF display | `pdfjs-dist ^6.5.438` | PDF workers, canvases, selectable text layers, CMaps and standard fonts |
| Browser PDF tooling | `pdf-lib ^1.17.1` | Legacy/client overlay export in `pdfExport.js`; separate from the main backend report renderer |
| API service | FastAPI, Uvicorn, Starlette sessions, python-multipart | JSON/multipart routes, signed cookies and uploads; Python dependencies are unpinned in requirements |
| Database | MySQL via PyMySQL | Separate configurable connections for users, RAE projects, libraries and reports; parameterized SQL |
| Authentication | bcrypt, signed Starlette SessionMiddleware cookies, itsdangerous dependency | Password hashing and signed browser session state; CSRF token checked by FastAPI helpers |
| Report PDF | ReportLab Platypus and canvas | Story construction, tables, image slots, forms, page layout and decorations |
| PDF manipulation | PyMuPDF (`fitz`/`pymupdf`), pypdf | PDF overlays, text editing, extraction, rasterization and template cleanup |
| Word | python-docx plus PyMuPDF | Final report embeds PDF page rasters; PDF Studio has a different text-extraction DOCX export |
| Images | Browser Canvas 2D, Pillow, ReportLab ImageReader | Layer editing/flattening in browser; decode/conversion in selected server paths; PDF placement |
| QR artwork | qrcode and a bundled QR PNG | Helper generation and default certificate artwork; no online verification transaction is implemented by displaying it |
| Other document conversion | openpyxl, python-pptx; optional LibreOffice or Microsoft Office | PDF Studio workbook/presentation exports and Office-to-PDF imports |
| Tests | Python unittest, Node `node:test` | Isolated report, text-edit, manual-page, QR and media-restore regression tests |
| Deployment | Next scripts and documented Uvicorn command | Two-process development/run configuration; no inspected container, CI or infrastructure deployment manifest |

These responsibilities are observed usage, not a claim about the original authors' technology-selection rationale. Sources: [frontend package](../frontend/package.json), [Python requirements](../proj/requirements.txt), [Next config](../frontend/next.config.mjs). Root `package.json` contains only two dependencies and is not the frontend run entry point.

## System architecture

```mermaid
flowchart LR
    U[Browser] --> N[Next.js App Router]
    N --> R[ReportGenix page state]
    R --> S[SectionPdfEditor shell]
    S --> L[LiveReportPreview HTML editor]
    R --> I[ImageEditor Canvas 2D]
    N --> P[PDFStudio document workspace]
    N -->|api and avatar rewrites| F[FastAPI main.py]
    F --> A[auth.py]
    F --> Q[project_lookup.py]
    F --> C[standards and materials libraries]
    F --> D[reports_store.py]
    F --> E[engine.py shared story and calculations]
    E --> H[HTML blocks]
    E --> B[ReportLab PDF]
    B --> O[report_overlays.py]
    O --> W[PDF download or page rasters in DOCX]
    F --> T[pdf_studio.py]
    F --> M[Optional HTML master adapter]
    A --> DB[(Internal MySQL)]
    C --> DB
    D --> DB
    Q --> RAE[(External RAE MySQL)]
    D -. legacy images .-> FS[(Local uploads)]
    A --> FS
    T --> FS
    H --> L
```

Next rewrites `/api/:path*` and `/avatars/:path*` to `BACKEND_ORIGIN`, defaulting to `http://127.0.0.1:8000`. The browser generally speaks to its own Next origin and sends cookies. FastAPI `/` redirects to `FRONTEND_ORIGIN`, default `http://127.0.0.1:3000`. No Next API route handlers implement business logic. Backend branding assets are whitelisted routes; avatars are a public static mount.

### Frontend component boundaries

`app/layout.jsx` imports global CSS and wraps all routes. Most report route files re-export the same `ReportGenix` component from `app/page.jsx`. That component chooses dashboard, section, layout or issue UI from the pathname, owns the report state, provides the authenticated request wrapper and renders field/library editors.

`SectionPdfEditor` is an editor shell with navigation, thumbnails, fields panel, zoom and toolbars. The main report page passes it `livePreview`, making `LiveReportPreview` the normal section editing surface. The component also retains a PDF-backed path with generated-preview sessions. These paths should not be treated as a single editor implementation.

`ImageEditor` edits a source image into a flattened PNG while preserving serializable layer state. `PDFStudio` is the standalone `/studio` route and edits a server-side PDF workspace. `PdfEditor.jsx` and `pdfExport.js` retain client overlay code but are not the authoritative final report export path.

### Backend boundaries

| Module | Public responsibility | Persistence/rendering boundary |
| --- | --- | --- |
| `main.py` | Auth/library/template/generation routes, security, normalization, cache | Calls modules directly; includes report-store and PDF routers |
| `auth.py` | Accounts, password verification, profile/avatar changes | Existing users table; filesystem avatars; adds two optional columns |
| `project_lookup.py` | Exact/prefix RAE lookup | Read-only SELECT joins against external MySQL |
| `standards_library.py` | Standard/clause listing and manual upsert | MySQL transaction covering standard and clause |
| `materials_library.py` | Material listing and manual upsert | Independent MySQL connection/transaction |
| `reports_store.py` | Report/folder/media CRUD and duplication | Report snapshots and BLOB images; legacy disk fallback |
| `engine.py` | Schema, narrative, calculations, story, PDF, HTML blocks and report DOCX | No database reads; consumes data/images supplied by caller |
| `report_overlays.py` | Post-build positioning, tables and added text | Modifies in-memory generated PDF |
| `pdf_studio.py` | Imported/generated PDF editing and conversion | Local PDF sessions, metadata, undo/redo; no report-store writeback |
| `html_master_template.py` | Optional fixed HTML master substitution/export | Local template + headless browser or PyMuPDF Story |

## Complete report workflow

The sequence below describes the current UI. A new report is not necessarily inserted before RAE lookup or template display: report creation on the server is an eventual PUT after the UI detects content and the autosave debounce fires.

```mermaid
flowchart TD
    A[Load application] --> B[CSRF and current user]
    B --> C{Authenticated}
    C -->|No| D[Login or signup]
    D --> B
    C -->|Yes| E[Load schema libraries report list folders]
    E --> F{Open existing or create}
    F -->|Existing| G[Metadata then all required media]
    F -->|Create| H[Initialize schema defaults and compliance rows]
    H --> J[Enter RAE and project fields]
    J --> K[External exact or prefix lookup]
    K --> L[Populate project and applicant fields]
    G --> M[Report editor]
    L --> M
    M --> N[Select materials standards clauses]
    N --> O[Enter engineering results and evidence]
    O --> P[Shared story and calculations]
    P --> Q[HTML blocks and browser pagination]
    Q --> M
    M --> R[Debounced snapshot PUT]
    R --> S[Separate image PUT or DELETE]
    M --> T[Generate multipart request]
    T --> V[ReportLab PDF and editor overlays]
    V --> W[Download PDF]
    V --> X[Raster pages into DOCX]
    V --> Y[Optional copy into PDF Studio]
```

### Stage contracts

Shared error behavior: the frontend `request()` adds CSRF to non-GET/HEAD methods, includes credentials and throws a message-bearing error for non-2xx responses. A 401 clears frontend user/CSRF state. FastAPI generally emits `{"detail": "..."}`. Some generic generation/report-store input and database exceptions are not translated consistently and can become 500 responses.

| Stage | Input and frontend processing | API/backend/database | Output, state and errors |
| --- | --- | --- | --- |
| 1 Authentication | Email/password and optional full name; obtain pre-login CSRF | GET `/api/auth/csrf`, GET `/api/auth/me`, POST login/signup; bcrypt; users SELECT/INSERT, last login UPDATE | User and rotated CSRF; signed 12-hour cookie. 400 validation, 401 invalid login/session, 403 CSRF, 503 auth configuration |
| 2 Dashboard initialization | User and token; parallel schema/standards/materials and report/folder loading | GET schema, standards, materials, report-store reports/folders; report store lazily ensures tables | Catalogs, schema, reports and folders. List requests retry; `reportsLoaded` gates saving. `loadStudio` uses Promise.all, so one failed catalog can reject that initialization |
| 3 New report | `createReport()` resets workspace, dates, initials and default compliance rows; writes session draft and navigates | No synchronous create-report API | Blank/default editor state. Pending ID generated when content tracking creates a card; no server record until save |
| 4 RAE lookup | Numeric `data.rae_no`, 500 ms debounce | GET project-by-rae; two possible external SELECTs | Project/applicant/address update; lookup status shows match type or error. Current React implementation does not cancel stale lookup responses |
| 5 Internal record | Content/card signature and UUID/pending ID | PUT report-store report after 1200 ms; insert if absent, otherwise update | `syncedReports`, `lastSaved`, `syncTick`; failure logged. Association to external project is copied strings, not a cross-database FK |
| 6 Template initialization | GET schema; general defaults and common selected sections; section fields have engine defaults | `engine.GENERAL`, `SECTIONS`, `BUILD` define report structure | Placeholders for missing values and default wording; no template instance SQL table |
| 7 Dynamic fields | `data` values and library/copied values; linked field edits update central state | HTML preview/build reads field keys via Ctx | Same value rendered in multiple locations; missing fields remain placeholders. Rebuild deferred during active inline editing |
| 8 Standards and materials | Catalog dropdowns, selected clauses, manual entries, material rows | GET clauses; POST manual standards/materials after 850 ms where complete; upserts shared library | Compliance rows and material properties copied into report. Validation/status errors stay in corresponding editor |
| 9 Engineering inputs | ATM, dimensions, material strengths, stress/deformation/modal observations and connection geometry | No calculate API; engine functions calculate during preview/export | Values, check narrative and warnings; missing/invalid values often become placeholders. No global engineering completeness gate |
| 10 Images | File selection; original/current File maps; optional canvas annotations, white background and flattening | Separate image PUT after report exists; `rg_images` REPLACE | Current PNG/original bytes stored independently; metadata in report editor_states. Limits and sync errors described in media document |
| 11 Dynamic content | `buildGenerationPayload()` combines reportData, normalized standards, selected sections, extra/removed figures | POST preview/html; engine resolves compliance rows into calculation templates or generic narrative | JSON blocks. Unrecognized clauses get generic sections, not new calculation logic |
| 12 Inline editing | Fields, paragraph token text, styles, captions, added text/tables, heading/page commands | Most changes remain frontend state until preview/autosave; no per-paragraph CRUD API | `para__`, `pstyle__`, `pinline__`, `txt__`, `tbl__`, `pgops` etc. update; local history tracks report model |
| 13 Preview synchronization | Local field patching plus 200 ms debounced HTML rebuild; image object URLs | `/api/preview/html` receives image IDs, not uploaded bytes | Shared story blocks refreshed; stale fetches aborted; pending blocks held while editing; error shown in preview |
| 14 Pagination | Browser measures loaded-font/image block heights; greedy page fitting | PDF later uses independent ReportLab frame/flowable layout | Page list/TOC/navigation; explicit breaks and manual page anchors honored. Oversized blocks and different font metrics remain limitations |
| 15 Autosave | Session draft on changes; signature/card derivation; snapshot debounce then media debounce | PUT snapshot/editor_states, then individual current/original image PUT/DELETE | Save bookkeeping changes only on success; failures log. No all-assets commit, server revision compare or durable offline outbox |
| 16 Reopen | Select ID; metadata callback hydrates report then bounded media workers fetch required blobs | GET report updates viewed timestamp; GET each image BLOB or legacy file | Ready only after all listed media loads; retry partial failures, abort obsolete restores, merge concurrent edits; saves gated until hydrated |
| 17 Export | Flush editor interactions where supported; multipart payload and all current images; choose pdf/word | POST generate builds PDF/overlays; word renders that PDF into images and packages DOCX | Download and warnings/section headers; export itself does not save an issued version or ensure prior autosave completed |

Sources: `ReportGenix`, `loadStudio`, `lookupRae`, `createReport`, `openReport`, `buildGenerationPayload`, `generate`, dashboard/autosave effects in [page.jsx](../frontend/app/page.jsx); endpoint handlers in [main.py](../proj/main.py).

## RAE integration in detail

`project_lookup._settings()` requires host, user, password and database; an empty password is treated as unconfigured. Connections use DictCursor, autocommit and 8-second connect/read/write timeouts. `find_project()` accepts a positive integer string; invalid values return no match. IDs are supplied by the user, not fetched as a complete frontend ID catalog.

`_query_record()` starts from `projects`, LEFT JOINs `contacts` using `contact_id`, and LEFT JOINs `subprojects` using `project_id`. This preserves projects with no subprojects. Exact matching checks project ID or subproject table ID and prefers a project ID match. If absent, prefix matching casts IDs to CHAR, orders ascending, and takes only one result. It is not a ranked search or a user-confirmed disambiguation list.

```mermaid
sequenceDiagram
    actor E as Engineer
    participant UI as ReportGenix lookupRae
    participant API as GET project-by-rae
    participant Q as project_lookup
    participant DB as External MySQL
    E->>UI: Enter numeric RAE ID
    UI->>UI: Debounce 500 ms
    UI->>API: Cookie and URL-encoded ID
    API->>API: require_user
    API->>Q: find_project(id)
    Q->>DB: Exact projects/contacts/subprojects SELECT
    alt Exact row found
        DB-->>Q: Row with match_type exact
    else No exact row
        Q->>DB: Prefix SELECT LIMIT 1
        DB-->>Q: Fuzzy row or none
    end
    Q-->>API: Row or None
    alt Match
        API-->>UI: Project, applicant, address and source
        UI->>UI: setData project_name/applicant/applicant_address
    else Missing or unavailable
        API-->>UI: 404, 503 or 502 detail
        UI->>UI: Lookup error state
    end
```

Response fields are `rae_id`, `subproject_name`, `project_id`, `project_name`, `customer_name`, `address`, `applicant`, `applicant_address`, `source` (`project`/`subproject`) and `match_type` (`exact`/`fuzzy`). The frontend copies project name, applicant and applicant address into `data`. It displays subproject/match information but does not persist a normalized external relationship. The entered `rae_no` is not automatically replaced with the matched ID. Prefix ambiguity and old responses arriving late are substantive association risks.

Errors: unconfigured settings produce 503; invalid/no-match IDs produce 404; other exceptions are logged on the server and produce a generic 502. The React lookup has no explicit client timeout/retry or sequence guard. Restoration's retry wrapper does not automatically apply to RAE requests.

## Report construction and export

The schema is Python code, not JSON Schema/Pydantic or a stored database template. `F()` and `I()` construct field/image descriptors. `GENERAL` declares project, dates, ATM, materials and signoff fields. `SECTIONS` declares certificate, index, background, summary, requirements, geometry, methodology/material, meshing, seven built-in analyses, conclusion and references.

`Ctx` supplies defaults, escaping, numeric parsing, tagged linked values, selected standards/materials, headings and image slots. `Ctx.n()` accepts floats and also extracts a numeric token from text such as `3,000 kg`; it is permissive parsing, not dimensional validation.

`_analysis_sections_for_report()` creates one analysis per compliance row. `_resolve_calculation_template()` recognizes supported clause/wording patterns and chooses one of `a1`–`a7`; unknown requirements produce generic narrative/evidence sections. The first seven headings have hardcoded position-specific titles, even when the selected calculation differs. Dynamic field namespace remapping uses the active analysis ID. This makes row ordering relevant to previously saved engineering values.

`_story()` builds section flowables, custom `body__<section>` content, paragraph overrides, anchored images and manual blank pages. Analysis generation comes from compliance rows and is not independently filtered by the legacy `selected` analysis list. Common sections are merged back into frontend export selection. A custom body can replace common default narrative; recognized dynamic analyses also append the corresponding calculation content.

```mermaid
flowchart TD
    A[Multipart JSON payload and image bytes] --> B[main normalizes body and standards]
    B --> C[Ctx defaults fields materials and compliance]
    C --> D[Resolve analysis templates]
    D --> E[Section story and calculations]
    E --> F[Paragraph styles linked tokens and image anchors]
    F --> G{Renderer}
    G -->|Live preview| H[Serialized HTML blocks]
    H --> I[Browser measurements and pagination]
    G -->|Final PDF| J[ReportLab US Letter frame]
    J --> K[PageMarker and NumCanvas]
    K --> L[Second pass for actual index pages]
    L --> M[PyMuPDF images text and table overlays]
    M --> N[PDF bytes and warnings]
    N --> O[PDF download]
    N --> P[200 DPI page PNGs]
    P --> Q[Page-anchored DOCX]
```

### Layout and overflow

The authoritative report is US Letter, 612 × 792 points. The main frame is x=90, width=468, bottom=70 and top=654 (584 points high). `Slot` sizes images in millimetres, preserves aspect ratio and records actual PDF geometry under `section_pages.__images`. Missing/undecodable images draw dashed boxes; unfilled non-template image slots are also filtered in `Ctx.slot` as appropriate. Paragraphs, tables, KeepTogether and explicit PageBreaks determine flow; excessively large unsplittable flowables can still raise layout errors.

`PageMarker` records section/TOC start pages. `NumCanvas` saves page states, applies legacy manual insert/delete operations, remaps pages, then draws sidebars, cover artwork, footer identity and page `i/n`. `build()` uses a second `_render()` pass when the index is selected and TOC entries exist. This is a two-pass build, not a convergence loop for arbitrarily changing index size.

`report_overlays.apply_editor_overlays()` works after story pagination: it moves/resizes filled image objects and draws positioned text/tables. These overlays do not generally trigger ReportLab reflow. All exceptions at its top boundary are logged and return the base report, so a successful download can omit intended overlay edits. Word applies the same overlays before rasterizing.

```mermaid
sequenceDiagram
    participant UI as ReportGenix
    participant API as POST generate
    participant EN as engine
    participant OV as report_overlays
    UI->>API: FormData payload and img__ files
    API->>API: Session, CSRF, normalize
    alt PDF
        API->>API: Look up base PDF cache
        API->>EN: build on miss
        EN-->>API: PDF, warnings, section_pages
        API->>OV: Apply editor geometry/text/tables
        OV-->>API: Final PDF and geometry
    else Word
        API->>EN: build_word
        EN->>EN: Build PDF
        EN->>OV: Apply editor overlays
        EN->>EN: Rasterize at 200 DPI and anchor in DOCX
        EN-->>API: DOCX and warnings
    end
    API-->>UI: Bytes, Content-Disposition, encoded metadata headers
```

Final Word is intentionally a page-faithful image document: it sacrifices editable text, accessibility/search and small file size. In contrast, PDF Studio `/export?format=docx` extracts PDF text into editable paragraphs and does not preserve report layout. `engine.build_word_template()` retains an alternate, older Word-template implementation; current `/api/template/word` calls `build_word(template=True)`.

### Optional HTML master

`html_master_template` locates `REPORT_HTML_TEMPLATE`, an assets path or a developer-specific Downloads fallback. It replaces literal `[ label ]` tokens using escaped values. It does not consume the full dynamic story, current image upload map, section selection or editor overlays. It uses local headless Chrome/Edge with a 90-second timeout, then a best-effort PyMuPDF Story fallback (A4). It must not be presented as equivalent to the normal report export. The inspected assets directory did not contain the local HTML master; availability through external configured/default paths was not tested.

## Source tree and entry points

The tree below covers authored modules and meaningful resource groups. Generated dependency/build trees and individual user-upload filenames are intentionally grouped.

```text
ReportGeneration/
  package.json, package-lock.json          root dependency manifest
  CSA_Engineering_Report_Template_Current.pdf, test_template.pdf
  frontend/
    package.json, package-lock.json        Next runtime/scripts
    next.config.mjs                       backend rewrites
    postcss.config.mjs                    Tailwind plugin
    .env.example                         backend-origin example
    asset/Section interface.png           interface reference artwork
    app/
      layout.jsx, globals.css             root HTML and styles
      page.jsx                            report application and dashboard
      dashboard/page.jsx                  re-export report application
      [sectionId]/page.jsx                direct section route
      section/[sectionId]/page.jsx        alternate section route
      projects/page.jsx                   report application alias
      layout/page.jsx, issue/page.jsx      layout/export route aliases
      ImageEditor.jsx                     canvas layers and flattening
      LiveReportPreview.jsx               story rendering and live editing
      SectionPdfEditor.jsx                editor shell and PDF fallback
      PDFStudio.jsx                       standalone PDF workspace
      PdfEditor.jsx, pdfExport.js          retained client PDF overlay path
      reportMediaRestore.mjs              retry/restore/merge helpers
      reportMediaRestore.test.mjs          media regression tests
      mediaStore.js                       standalone IndexedDB utility
      TourGuide.jsx                       UI tour
      studio/
        page.jsx, api.js, ui.jsx           route, request helpers, UI primitives
        Landing.jsx                       document opening/creation screen
        Stage.jsx, PageSurface.jsx         PDF display and pointer mapping
        ThumbsRail.jsx, PagesPanel.jsx     thumbnails and page organization
        MarkupPanel.jsx, EditPanel.jsx     annotations, text and image tools
        FormsPanel.jsx, ToolsPanel.jsx     forms and document tools
    public/
      pdf.worker.min.mjs                  PDF.js worker
      cmaps/, standard_fonts/             PDF.js font resources/licenses
      *.webp                              UI branding/illustrations
  proj/
    main.py                               Uvicorn main:app entry point
    config.py, .env.example               environment loading/examples
    auth.py, project_lookup.py            users and RAE SQL
    standards_library.py, materials_library.py
    reports_store.py                      snapshot/media/folder persistence
    engine.py                             schema, story and exporters
    report_overlays.py                    final PDF editor overlays
    pdf_studio.py                         PDF workspace routes/tools
    html_master_template.py               optional HTML master export
    cleanup_pdf_previews.py               legacy preview quarantine utility
    dump_template.py, template_dump.txt   template inspection tool/output
    dbtest.py, authtest.py                ad hoc DB probes
    requirements.txt, README.md           dependency/run documentation
    static/index.html                    retained older browser client
    tests/                                unittest modules
    assets/                               templates, logo, watermark, QR
    uploads/
      avatars/                            public avatar files
      reports/files/<owner>/<report>/     legacy current__/original__ images
      pdf-studio/<doc_id>/                working PDFs, metadata and history
      pdf-studio/_fonts/                  extracted fonts
      .auth_session_secret               persistent local development secret
  docs/                                   this technical documentation
```

The old `static/index.html` contains a standalone client with duplicated historical function declarations. It is not served by the current `/` handler, which redirects to Next. The inspected `mediaStore.js` defines IndexedDB read/write helpers, but the main `page.jsx` does not import it; comments about files being in IndexedDB do not establish current persistence behavior. Current restoration relies on the server plus module-level navigation media.

Initialization imports config before database modules, loads `.env` without overwriting existing environment variables, registers fonts/routers, prepares upload roots and configures session/security middleware. Schema initialization is lazy on report requests; authentication checks may also alter users columns. There is no full database provisioning startup migration or readiness gate.
