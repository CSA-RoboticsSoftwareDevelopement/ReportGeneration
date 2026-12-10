# ReportGenix editor state and image lifecycle

## Editor ownership and data flow

`ReportGenix` in [page.jsx](../frontend/app/page.jsx) owns the durable report model. The section shell [SectionPdfEditor.jsx](../frontend/app/SectionPdfEditor.jsx) receives `data`, `setData`, schema, image actions and a `LiveReportPreview` element. Its normal live mode uses HTML blocks, while a retained PDF mode uses generated PDF sessions and PDF.js surfaces. The independent [PDFStudio.jsx](../frontend/app/PDFStudio.jsx) edits PDF bytes and does not write structured report changes back to ReportGenix.

```mermaid
flowchart TD
    A[Schema and stored snapshot] --> B[ReportGenix state]
    B --> C[Fields and library panels]
    B --> D[LiveReportPreview]
    D -->|onFieldChange| B
    C -->|setData and standards| B
    B --> E[preview html API]
    E --> F[engine shared story blocks]
    F --> D
    D --> G[DOM measurement and pagination]
    B --> H[Session draft and report autosave]
    B --> I[Generation payload and current files]
    I --> J[PDF story plus overlays]
    K[ImageEditor] -->|flattened File and layers| B
```

### State inventory

| State/ref | Contents and lifetime |
| --- | --- |
| `schema` | Backend field/section definitions, loaded after auth |
| `data` | Main values, material rows, section/paragraph/overlay editing instructions |
| `standards` | Compliance rows; transformed to report rows and stored alongside data |
| `selected`, `layout` | Selected IDs and global alignment/caption preferences |
| `materialMode`, `selectedMaterialId`, `materialMeta` | Library/manual selection metadata and classification |
| `files`, `originals` | Current flattened/selected File and untouched File maps, keyed by image ID |
| `editorStates` | Serializable image canvas/layer state, separate from binary files |
| `extraImages`, `removedSchemaImages` | Extra figure descriptors per section and schema-image visibility map |
| `reports`, `folders`, `activeReportId` | Dashboard metadata/current report association |
| `navigationMedia`, `MEDIA`, `WORK` | Module-level media/data continuity across route remounts; not durable across reload |
| `syncedReports`, `syncedImages`, `lastSaved` | Server existence, uploaded File identities and save dedup bookkeeping |
| `hydratedRef`, `restoreRef`, `restoreState` | Restoration gate, sequence/controller, partial cache and progress/error |
| report history/redo | Up to 50 structured snapshots, browser memory |
| preview/PDF URL, page/zoom/tool/selection state | UI-only state; separate from report semantics |

The main session draft key is `reportgenix-draft-v2`. It holds report metadata/data, not File bytes or the complete image editor state. The separate `mediaStore.js` defines IndexedDB `reportgenix-media`/`media` helpers, but is not imported by the main report page. A legacy IndexedDB database is explicitly removed by migration code. Do not rely on comments claiming current files are persisted in IndexedDB.

## Inline and linked text editing

Source: [LiveReportPreview.jsx](../frontend/app/LiveReportPreview.jsx), `patch`, `startParaEdit`, `endParaEdit`, `saveAddedText`; [engine.py](../proj/engine.py), `Ctx._tag`, `_plain_tokens`, `_para_overrides`, `_inline_para_markup`.

The engine tags field values with internal markers, which HTML serialization turns into `data-f` spans. Browser `patch()` updates those spans from central `data`. It skips the active editable element, handles date formatting, and inserts text nodes rather than raw user HTML. Blank placeholders are marked so the first edit replaces the hint.

Default narrative paragraphs receive stable IDs based on a hash of default wording with field values replaced by tokens and calculated values replaced by markers. Duplicate wording gains a suffix. Values changing should not change the ID; default wording/verdict changing can. This prevents edits landing on unrelated paragraphs, but can detach old overrides when engine wording changes.

When a paragraph enters edit mode, field spans become `{field_key}` strings. The DOM becomes contentEditable and a contextual toolbar tracks the selection and paragraph. On blur, text is stored as `para__<pid>`; captions use `cap__<image_id>`. Escaped text and recognized tokens are reconstructed by the backend on the next story build. Empty paragraph override resets the default; hiding uses a separate key.

### Editing keys

| Key/pattern | Meaning and export consumer |
| --- | --- |
| Ordinary field ID | Shared linked report variable consumed by Ctx |
| `body__<section>` | Whole custom narrative; normalized as a string with length limit before build |
| `heading__<section>`, `heading_align__<section>` | Main section title/alignment |
| `para__<pid>`, `para_hidden__<pid>` | Paragraph replacement and hiding |
| `para_align__<pid>` | Paragraph alignment |
| `pstyle__<pid>` | Object with family/size/bold/italic/underline/color/background |
| `pinline__<pid>` | JSON character ranges `{start,end,style}` |
| `cap__<iid>`, caption placement/alignment keys | Figure caption content and location |
| `img_height__`, `img_align__`, `img_offset_x__`, `img_gap__` | Image flow dimensions/alignment in story, mostly mm |
| `img_before__`, `img_after__`, `img_pagetop__` | Anchoring relative to stable paragraphs and page-top placement |
| `img_dx__`, `img_dy__`, `img_scale__` | PDF post-build translation/scale instructions in points/unitless scale |
| `txt__<id>` | JSON positioned text box, including page or sec/rel, x/top/w, text/style/runs |
| `tbl__<id>` | JSON table definition, cells, position and table behaviors |
| `pgops` | JSON manual blank-page and page-deletion operations |
| `subsections__<section>` | JSON custom analysis subsections, consumed by engine |

Paragraph styles select from Carlito/Helvetica/Times/Courier families. Backend paragraph size accepts 6–36 points, colors require six-digit hex and inline style ranges are capped at 500 validated runs. Tokens are treated atomically for character styling so a range does not split a dynamic field. Added-text overlays have their own style normalization and point-size bounds.

The browser preserves selection with DOM Range/TreeWalker helpers, captures default bold/italic ranges, serializes inline spans, and avoids replacing edited DOM on every keystroke. A memoized block layer and paragraph revision context recreate edited paragraphs when needed. This is a custom editor, not a third-party rich-text document model.

### Synchronization and preview errors

The preview request serializes story-relevant data and image IDs to POST `/api/preview/html`. It excludes positioned text/table and PDF image-translation keys from story requests, renders them locally and debounces rebuilds by 200 ms after the initial request. An AbortController cancels replaced requests. While a field/paragraph is being typed, incoming blocks are held pending to preserve the caret. Direct field patching provides immediate linked-value updates while calculated sentences require the server rebuild.

Preview errors are placed in local error state. A cancelled browser request does not guarantee cancellation of already-running synchronous Python rendering. Browser preview is an approximation of export layout, even though wording and most styles share the engine.

## Tables and manual content

`LiveReportPreview` creates positioned table definitions in `tbl__`, editable cells and contextual controls. Table data includes row/column counts, header row, cell text, style/preset and position; optional filtering, totals and stored formula values are supported. `report_overlays._apply_tables()` prefers stored `formulaValues` when present, handles filtering and totals (SUM/AVERAGE/COUNT/MIN/MAX), clamps data rows to 1–50 and columns to 1–20, and draws final tables. This is not a general spreadsheet engine or execution of library formula expressions.

Fresh browser tables can be anchored to a preceding block with `after` and `flow` metadata. The browser reserves appropriate layout space. Final user tables are still drawn by the post-PDF overlay layer rather than native ReportLab table flow, so arbitrary browser table reflow is not guaranteed to match final export. Long/oversized overlays can overlap/clamp rather than create semantically new report pages. Native compliance/material tables are separate story tables.

`formulaValuesFor()` implements a limited browser cell-formula evaluator. It handles `=...` arithmetic, A1-style cell references, rectangular ranges, SUM/AVERAGE/COUNT/MIN/MAX, same-row `[@Header]` and named-table column references. Recursive evaluation caches results and returns `#CYCLE!`, `#REF!` or `#VALUE!` where applicable, although numeric-reference substitution can turn a referenced nonnumeric/error cell into zero. After reference/function substitution it restricts expressions to digits and arithmetic punctuation, changes `^` to exponentiation, and evaluates with the JavaScript Function constructor. `withFormulaValues()` persists computed strings alongside cell source text, and PDF export trusts those stored results instead of re-evaluating formulas. Entering a formula also autofills its column with translated row references. Sorting, filtering, duplicate-row removal, row/column edits, copy/paste and totals operate on table state. This evaluator is separate from engineering formulas and is not a complete spreadsheet implementation.

Whole-section `body__` text also supports a small escaped Markdown subset in `_body_flowables`: headings, bullet lists, bold/italic text and pipe tables. Those pipe tables become native ReportLab tables with repeating headers and are distinct from positioned `tbl__` editor overlays. At draft initialization `stripStaleBodies()` removes saved body overrides containing legacy bracket-placeholder patterns; that migration can remove a user's custom body that happens to match the pattern.

Manual blank pages use `pgops.blank`: newer entries anchor before/after a paragraph or image (`at:{k,t,v}`), and create actual flowable pages with editable title IDs such as `<section>__blank_<id>`. Legacy entries use section-relative page positions. Anchored figures flow beneath the blank-page heading and can continue to another page. If an anchor disappears, pending content falls back to section/report end rather than being discarded. Page deletion instructions are applied later by NumCanvas and remapped into section/image page metadata.

## Pagination and coordinate mapping

`LiveReportPreview.paginate()` greedily fits measured blocks into the 584-point main frame. Measurement occurs after font loading and on block/image changes, converts CSS pixels to points and permits a 2-point rounding slack. Section markers move with following content; explicit page-break blocks start pages; expanded compliance rows repeat their header on continuation pages.

A block larger than a whole frame is not generally split by this function. Browser layout uses CSS and browser fonts; final PDF uses ReportLab's font metrics and flowables. ReportLab can split paragraphs/tables differently. The editor must therefore be checked against a generated PDF for final layout.

| Coordinate space | Conversion/use |
| --- | --- |
| Report PDF | US Letter 612×792 pt; 72 pt/inch; ReportLab bottom-origin |
| Live preview | 4/3 CSS pixels per point before editor zoom; page constants mirror Letter geometry |
| Image flow controls | `MM = 72/25.4` pt/mm; drag offsets converted back to mm |
| PDF image overlays | Top-origin PyMuPDF rectangles; image metadata converted from bottom-origin using `top = pageHeight - y - h` |
| Added text/tables | Page point x/top/w, or section ID plus relative page for target resolution |
| PDF Studio stage | Pointer position divided by displayed rectangle width/height yields normalized x/y in [0,1] |
| PDF Studio backend | `_norm_rect/_norm_point` map normalized display geometry and account for rotation/derotation |
| Image editor | `(clientX - canvasRect.left) * canvas.width / canvasRect.width`, equivalent y; independent of displayed fit scale |

`SectionPdfEditor` retains A4 constants (595.2756×841.8898) for some fallback/tool calculations, while the normal engine/live surface uses Letter. PDF-backed code also uses actual page dimensions where available. This mixed geometry is a maintenance risk; it is not proof that every interaction is misaligned. Verify each fallback tool before changing shared constants.

Zoom affects presentation scale, not saved report measurements. ResizeObservers measure editor space, fit pages/canvas and avoid redundant dimension changes. Fields panels, thumbnail rails, scrollable surfaces, hidden page scrollbars and responsive CSS support desktop editing. Thumbnail/PDF paths use lazy surfaces in the section editor; live thumbnail rendering is separate. Large live reports still retain page/block DOM and measurement work, so this is not universal virtualization.

## Image canvas implementation

Source: [ImageEditor.jsx](../frontend/app/ImageEditor.jsx), `setAll`, `liveSet`, `toLogical`, `renderFlat`, `serialize`, `handleSave`.

The base image loads into an image layer; saved base transforms, canvas size/background and overlay elements are restored. Supported layer types include additional images, text, arrows/lines, angle/callout shapes, rectangles and ovals, with selection, hit testing, resizing, locking/visibility/opacity and layer order. Crop state is stored with layers; the original source image is retained separately.

Canvas expansion changes logical canvas size and can shift content to create white space. `whiteCanvas` is an explicit boolean, not a backend background-removal service. `renderFlat()` creates a new canvas of saved dimensions, fills white when enabled and draws visible layers. `handleSave()` produces a new PNG File and `serialize()` supplies:

```json
{
  "canvas": {"w": 1200, "h": 900},
  "whiteCanvas": true,
  "base": {"x": 100, "y": 80, "w": 900, "h": 600, "crop": null, "visible": true, "opacity": 1, "lockAspect": true},
  "elements": []
}
```

Runtime HTMLImageElement references are stripped from serialized elements. Added image layers retain data-URL `src` values in serialized state. A flattened PNG is used by report preview/export; layer state plus the original lets users resume editing later. Captions and report positioning are held in `data`, not embedded as image metadata columns.

History snapshots include elements, canvas size and white background, capped at 50. Drag updates are coalesced with requestAnimationFrame; committed actions add history entries. This undo is separate from report-level undo and PDF Studio undo. Image-load errors in the editor are swallowed after loading state clears, so not every failed source produces a detailed visible explanation.

## Upload and persistence lifecycle

```mermaid
sequenceDiagram
    actor U as Engineer
    participant UI as ReportGenix
    participant IE as ImageEditor
    participant RS as Report store API
    participant DB as MySQL
    U->>UI: Choose file for image slot
    UI->>UI: files[id] and originals[id], object URL
    opt Edit evidence
        UI->>IE: Original URL and saved layer state
        U->>IE: Annotate, crop, resize, expand white canvas
        IE-->>UI: Flattened PNG File and serialized layers
        UI->>UI: Update current file and editorStates
    end
    UI->>RS: PUT report snapshot/editor_states after debounce
    RS->>DB: Save report row
    RS-->>UI: Report exists
    loop Changed original/current Files after media debounce
        UI->>RS: PUT image kind and File
        RS->>RS: Check owner, ID, size and MIME prefix
        RS->>DB: REPLACE rg_images with bytes
        RS-->>UI: ok
    end
    UI->>RS: GET report on reopen
    RS-->>UI: Snapshot, editor_states, image manifest
    par Bounded workers
        UI->>RS: GET each original/current image
        RS->>DB: Fetch BLOB
        RS-->>UI: Bytes or legacy fallback/404
    end
    UI->>UI: Commit restored media only when all manifest entries succeed
```

Report images allow up to 25 MiB per File, reject empty uploads and require a declared MIME starting `image/`. They are not decoded or re-encoded at storage time, and the MIME value comes from the client. Files with an image MIME but invalid bytes can be stored and fail later. The binary `data` column is authoritative for new uploads. Filesystem fallback only handles old rows whose BLOB is empty. Neither image dimensions nor checksums nor capture dates have dedicated columns.

Selecting/replacing a file changes its File object identity; media sync compares that identity against `syncedImages`. Removal is detected from missing entries and issues a kind-specific DELETE. Schema-slot removal and extra figure lists are separately persisted in snapshot data. On image edit, original is preserved if already present, while current becomes the flattened PNG. Final generation sends all current files anew in multipart data; it does not retrieve them from MySQL itself.

Persistence ordering is report PUT first, then a 600 ms media debounce; one File upload at a time in the media loop, current and original maps separately. Failed uploads/deletes are logged; there is no independent durable retry queue. An unrelated future dependency change may rerun sync, but the restore retry mechanism must not be assumed to cover writes.

## Report restoration and request safety

Source: [reportMediaRestore.mjs](../frontend/app/reportMediaRestore.mjs), `retryRequest`, `restoreReportMedia`, `mergeRestoredMedia`; `loadServerMedia`/`applyRestoredMedia` in page.jsx.

```mermaid
flowchart TD
    A[Open report ID] --> B{Same report already restoring}
    B -->|Yes| C[Reuse pending promise]
    B -->|No| D[Abort older restore and increment sequence]
    D --> E[Fetch report metadata with retries]
    E --> F[Hydrate snapshot and show fields]
    F --> G[Download manifest with four workers]
    G --> H{Every required image loaded}
    H -->|No| I[Keep partial cache and error state]
    I --> J[Manual retry reuses successful Files]
    J --> E
    H -->|Yes| K[Ignore obsolete sequence]
    K --> L[Merge edits made since baseline]
    L --> M[Mark hydrated and enable save effects]
```

Retry defaults: four attempts, 15-second timeout per attempt and exponential delay starting 400 ms. 400/401/403 are terminal; other failures, including 404 and empty bytes, can retry. The metadata retry validates that `images` is an array. Media workers validate kind/current/original and ID, restore Files with filename/MIME, and report progress. Metadata arrives before slow media completes.

Any required image failure rejects the restoration with partial successful files attached. The parent holds those for explicit retry and keeps `restoreState` in error, preventing an incomplete manifest from being interpreted as user deletions. The local transaction wording in the helper refers to the frontend readiness gate, not a server database transaction. A missing database image row absent from the manifest cannot be detected by this mechanism.

Sequence IDs and AbortControllers discard stale results. `mergeRestoredMedia` compares baseline and current object identities and key presence; additions, replacements and deletions made during restore win over server downloads. This is a local three-way merge for media, not a general conflict merge for report text or multiple browsers.

## Autosave and undo

```mermaid
sequenceDiagram
    participant E as Editor
    participant S as React state
    participant L as Session draft
    participant API as Report API
    E->>S: Edit linked field, paragraph, table or image metadata
    S->>L: Serialize draft on effect
    S->>S: Derive snapshot signature and card metadata
    alt Report list loaded and media hydrated
        S->>S: Debounce 1200 ms and compare lastSaved
        S->>API: PUT snapshot and editor_states
        API-->>S: ok
        S->>S: Mark report synced and increment syncTick
        S->>S: Debounce images 600 ms
        S->>API: Separate changed File PUT/DELETE requests
    else Restore loading, error or stale deleted ID
        S->>S: Keep persistence gated
    end
```

Report save dedup key combines snapshot signature, figure count, thumbnail length and JSON editor-state length. Two editor states of equal serialized length can evade this detector if other key parts do not change; likewise thumbnail identity is approximated by length. `lastSaved` updates only after successful response. Clearing a debounce does not cancel a PUT already sent. There is no server revision guard against reversed completion order, no cross-tab conflict detection and no unload flush guarantee. SessionStorage gives some same-tab recovery but writes can exceed browser quota; error handling varies across draft writes.

Report undo stores up to 50 snapshots of data/standards/selected/layout/extra/removed-image metadata and resets redo on new changes. It does not include binary File maps or all image layer state; undoing metadata is not undoing an image upload. ImageEditor has its own 50-entry layer/canvas history. PDF Studio stores 25 PDF snapshots on disk and clears redo after a new mutation. These histories must be treated independently when debugging a user's undo expectation.

## PDF Studio and final export interaction

`openInPdfStudio()` generates a current report PDF, POSTs it to `/api/pdf/open` and navigates to `/studio?doc=<id>`. The resulting session is an independent copy. Studio `mutate()` updates server PDF info, reloads `/file`, replaces the PDF.js document and bumps a version to redraw. Reload sequence guards discard outdated PDF loads; rendering/text-layer tasks cancel on cleanup. Studio changes persist to disk after each tool operation, not via the report's 1200 ms autosave.

The backend preview API supports replacing an existing transient session using `doc_id` and a newer revision. However, the current SectionPdfEditor rebuild calls `previewForm()` without passing the previous ID, so it creates a new preview and DELETEs the old one. Distinguish this actual frontend behavior from the reusable backend capability. Cleanup on disposal and one-hour TTL provide fallback removal.

`_mutate()` takes an undo snapshot, applies a PyMuPDF function, writes a temporary PDF and atomically replaces `doc.pdf`. A process-wide RLock serializes many mutations, but metadata finalization occurs after the main lock in `_mutate`, and multi-process coordination is absent. Protected output is invalidated after ordinary edits. Imported PDF text uses hit detection and `_insert_editable_text`; replacement is tested for fit before erasing original content, preserves size and uses font fallbacks when needed. PDF Studio remains distinct from editable linked engineering fields.
