# ReportGenix API reference

## Common conventions

Routes below are backend paths, normally accessed through Next's same-origin `/api/*` rewrite. All paths, handlers and body keys come from [main.py](../proj/main.py), [reports_store.py](../proj/reports_store.py) and [pdf_studio.py](../proj/pdf_studio.py). Scope follows the requested exclusions. FastAPI also provides its default `/docs`, `/redoc` and `/openapi.json` framework endpoints; these are not separately protected by application `require_user` calls.

Protection notation:

- **U**: `require_user()` resolves a signed session's active user from MySQL; unauthenticated 401, auth service unavailable 503.
- **C**: `require_csrf()` requires `X-CSRF-Token` matching the session token; failure 403.
- **O**: owner check in addition to U; report store usually hides other owners with 404, PDF Studio returns 403.
- **Public**: no require_user call. Public share access relies on a secret bearer token.

Bodies are JSON unless `multipart` is stated. Required path variables are shown in braces; query/form defaults are described. Most ordinary successful responses are 200. FastAPI parameter/form validation can return 422. Standard errors are `{"detail":"message"}`; Pydantic parameter failures may return a detail array. Invalid JSON/numeric conversions and raw database errors are not consistently caught, so some malformed requests can return 500 rather than the friendlier codes documented for explicit validation.

Frontend callers: **Report UI** means `ReportGenix`/library editors in `app/page.jsx`; **Live** is `LiveReportPreview`; **Section** is `SectionPdfEditor`; **Studio** is `PDFStudio` with `studio/api.js` and named panels. Generation endpoints are stateless with respect to saved reports: they accept data/files directly and do not take a report ID or read its stored images.

## Authentication and account APIs

All handlers are in main.py and call auth.py where indicated. Returned `User` contains id, email, full_name and optional avatar_url/initials; never password_hash. `AuthResult` is `{user:User, csrf_token:string}`.

| Method and URL | Protection | Input | Response and handler | Database/files, caller and explicit errors |
| --- | --- | --- | --- | --- |
| GET `/api/auth/csrf` | Public | None | `{csrf_token}`; `csrf_token` | Session token created if absent; login/bootstrap |
| GET `/api/auth/me` | U | None | AuthResult; `current_user` | users SELECT via get_user; Report UI/Studio bootstrap |
| POST `/api/auth/signup` | C | full_name (or display_name), email, password | AuthResult; `signup`→create_user | users INSERT; duplicate email/validation 400, configuration 503; auth form |
| POST `/api/auth/login` | C | email, password | AuthResult; `login`→authenticate | users SELECT and last_login_at UPDATE; bad credentials 401, unavailable 503; auth form |
| POST `/api/auth/logout` | C | No required body | `{ok:true,csrf_token}`; `logout` | Clears signed session and creates fresh token; UI logout |
| PUT `/api/auth/profile` | U+C | Any of full_name, email, avatar_url, initials | AuthResult; `update_profile`→update_user_profile | users UPDATE/SELECT; invalid/no fields 400, unavailable 503; profile dialog |
| POST `/api/auth/reset-password` | U+C | current_password, new_password | AuthResult; `reset_password` | users SELECT/check bcrypt/UPDATE; missing/wrong/invalid password 400; profile password dialog. This is authenticated password change, not forgotten-password email reset |
| POST `/api/auth/avatar` | U+C | multipart file | AuthResult; `upload_avatar` | ≤2 MiB accepted MIME file stored on disk, users URL UPDATE; invalid/read/upload 400, unavailable 503; avatar dialog |

Login/signup/profile/password/avatar changes clear the current session then set user_id and issue a new CSRF token. No token revocation database or email verification endpoint exists. Password policy is ≥8 characters and ≤72 UTF-8 bytes. Name is 2–160 chars; email is parsed/normalized with casefold and max 254 chars.

## Schema, RAE and reusable libraries

All use U; manual writes additionally use C. Caller is Report UI unless noted.

| Method and URL | Input | Response | Handler and dependency | Errors |
| --- | --- | --- | --- | --- |
| GET `/api/schema` | None | `{general:[Field],sections:[Section]}` | main `schema`→engine.schema; no report DB | U errors |
| GET `/api/project-by-rae/{rae_id}` | Positive numeric ID string | RAE row fields detailed in architecture | `project_by_rae`→find_project; external projects/contacts/subprojects SELECTs | 404 invalid/no match, 503 unconfigured, 502 lookup exception |
| GET `/api/standards` | None | `{standards:[{id,code,edition_year,title}]}` | `standards`→list_standards; standards table | 503 library |
| GET `/api/standards/{standard_id}/clauses` | Positive integer standard_id | `{clauses:[Clause]}` | `standard_clauses`→list_clauses; standard_clauses INNER JOIN standards | 400 invalid ID, 503 library, 422 path type |
| POST `/api/standards/manual` | code, edition_year, standard_title, clause_no, clause_title; optional requirement_text, formula_expr, min_atm_kg, max_atm_kg | `{standard,clause}` | `save_manual_standard`→save_manual_entry; transaction upserts both tables | 400 invalid JSON/entry/ranges, 503 save |
| GET `/api/materials` | None | `{materials:[Material]}` | `materials`→list_materials; materials table | 503 library |
| POST `/api/materials/manual` | grade, material_type, tensile_mpa; optional yield_mpa, youngs_modulus_gpa, poisson_ratio, density_kg_m3, source_standard_id, category, notes | `{material:Material}` | `save_manual_material`→library save; upsert by assumed unique grade | 400 validation, 503 save |

Field: `{id,label,type,default,opts,unit}`. Section: `{id,title,fields,images}`. Image descriptor: `{id,label,h}` where h is millimetres. Clause includes id, standard_id, clause_no, title, requirement_text, formula_expr, min_atm_kg, max_atm_kg, standard_code, edition_year, standard_title, summary_standard, summary_requirement. Summary standard joins code and clause number; requirement joins clause title and saved requirement text.

Material includes id, grade, material_type, tensile_mpa, yield_mpa, youngs_modulus_gpa, poisson_ratio, density_kg_m3, source_standard_id, category and notes. No separate API executes arbitrary formula_expr or supplies full external RAE ID enumeration.

## Templates, preview and report generation

`ReportPayload`:

```json
{
  "data": {},
  "standards": [],
  "selected": ["cert", "index", "background"],
  "layout": {"text_align": "justify"},
  "extra_images": {},
  "removed_images": [],
  "output": "pdf"
}
```

For multipart routes, `payload` is the JSON serialization of this object; files are named `img__<image_id>`. For live HTML, body is JSON and `images` is an array of image IDs, not bytes. Omitted selected lets the engine use all schema sections; frontend generation also forces common sections into selection. `output="word"` selects DOCX; other values take the PDF branch.

| Method and URL | Protection | Input/output | Handler, dependencies and caller | Error behavior |
| --- | --- | --- | --- | --- |
| GET `/` | Public | Redirect to FRONTEND_ORIGIN | main `index`; browser direct backend navigation | RedirectResponse default 307 |
| GET `/api/template` | U | Binary bundled v2 PDF attachment | `template`; assets file; Report UI template button | 503 missing file |
| GET `/api/template/word` | U | Binary DOCX attachment | `template_word`→engine.build_word(template=True); runtime libraries/assets | Unhandled build exceptions can be 500 |
| GET `/api/template/html/status` | U | `{available,message}` or `{available,name,pages,source}` | `html_template_status`→adapter.status; local file discovery | source exposes local path; availability is not full export readiness |
| POST `/api/template/html/pdf` | U+C | multipart payload; binary PDF | `html_template_pdf`→adapter.build_pdf; local HTML/browser; UI alternate export | 400 payload, 503 missing source/runtime failures; subprocess timeout not explicitly translated here |
| POST `/api/generate` | U+C | multipart ReportPayload/files; binary PDF or DOCX | `generate`; engine, base cache, overlays; Report UI, Section rebuild, Studio handoff | Body text 400/413 normalization; other JSON/missing form/build failures can be 500. No per-file size cap applied in this handler |
| POST `/api/preview/html` | U+C | JSON ReportPayload plus images ID array; `{blocks:[...]}` | `preview_html`→build_html; Live | 400 invalid JSON/non-object, body validation; build errors may be 500 |
| POST `/api/preview/pages?png=1` | U+C | multipart payload/files; `{pages:[{page,dataUrl}],section_pages}` | `preview_pages`; engine/cache/overlays and fitz; retained raster preview API | 503 fitz import; build errors may be 500. png=0 skips raster pages |
| GET `/api/report-assets/{name}` | Public | Binary allowlisted branding/font/QR asset | `report_asset`; Live CSS/artwork | 404 unlisted or missing; fixed cache headers |
| GET `/avatars/{filename}` | Public | Binary static avatar | StaticFiles mount; account avatar rendering | Framework static-file 404 |

Generate headers: Content-Disposition names file from rae_no or Trailer; `X-Warnings` is URL-encoded JSON; `X-Section-Pages` is URL-encoded JSON section start numbers and geometry metadata. Word returns an empty section map at this route. Access-Control-Expose-Headers lists these metadata headers; this does not configure cross-origin access by itself.

Asset allowlist includes logo.png, watermark.png, fatigue.png, qr.png and Carlito regular/bold/italic/bold-italic TTF names. Some allowlisted files (for example fonts/fatigue) are absent from the inspected assets, so the corresponding requests can 404. The QR route reads the configured fixed default asset.

HTML blocks represent paragraphs, tables, image groups, spacing, breaks and markers; paragraph blocks include styling, generated HTML and stable pid metadata. The exact block serializer is `_html_block`/`_html_markup` in engine.py; callers should not treat it as a versioned public API schema.

## Report store APIs

Prefix `/api/report-store`. All handlers are inside `reports_store.create_router`. All require U; writes additionally C; report-specific operations check O. Database dependencies are rg_reports/rg_images/rg_folders as listed. API errors use 400 for invalid IDs, 404 for missing/unowned reports and 413 for explicit payload limits; SQL errors are not mapped to a stable application error contract.

`ReportMeta` fields: id,title,rae,project,rev,axle,editor,status,starred,pinned,folder,sections,figures,thumb,sig,createdAt,updatedAt,lastViewedAt. `ReportSave` fields: title,rae,project,rev,axle,editor,sections,figures,thumb,sig,snapshot,editor_states. Missing strings/objects default to empty values; unknown fields are ignored. PUT does not update status/starred/pinned/folder.

| Method and URL suffix | Body/query | Response | Handler and storage | Frontend use and special errors |
| --- | --- | --- | --- | --- |
| GET `/reports` | None | `{reports:[ReportMeta plus dates]}` | `list_reports`; rg_reports owner list; extracts date fields from snapshot | Dashboard bootstrap; no pagination |
| GET `/reports/{rid}` | ID | ReportMeta plus snapshot, editor_states, images manifest | `get_report`; rg_reports SELECT/viewed UPDATE and rg_images metadata SELECT | Reopen/hydrate; corrupt snapshot JSON can cause 500 |
| PUT `/reports/{rid}` | ReportSave JSON | `{ok:true,updatedAt:epoch_ms}` | `save_report`; owner lookup then insert/update rg_reports | 1200 ms autosave; 400 invalid JSON, 413 serialized snapshot+states >20 MiB; malformed integer metadata can 500 |
| PATCH `/reports/{rid}` | status, starred, pinned and/or folder | `{ok:true}` | `patch_report`; rg_reports UPDATE | Dashboard actions; 400 unsupported status; no approval role check |
| DELETE `/reports/{rid}` | None | `{ok:true}` | `delete_report`; deletes image/report rows and legacy folder | Delete action; multiple independent commits |
| POST `/reports/{rid}/duplicate` | None required | New ReportMeta | `duplicate`; copies report and BLOB rows, legacy files | Duplicate action; copies can partially succeed |
| PUT `/reports/{rid}/images/{iid}?kind=current` | multipart file; kind current/original | `{ok:true}` | `put_image`; REPLACE rg_images including data BLOB | Media sync; 400 invalid kind/ID/non-image MIME; 413 empty or >25 MiB |
| GET `/reports/{rid}/images/{iid}?kind=current` | kind current/original | Binary bytes with stored MIME | `get_image`; rg_images BLOB or legacy file fallback | Four-worker restore; 404 missing metadata/file; GET kind is not explicitly allowlist-validated |
| DELETE `/reports/{rid}/images/{iid}?kind=current` | kind | `{ok:true}` | `delete_image`; image row DELETE and legacy unlink | Media removal; kind lacks PUT's explicit allowlist check |
| GET `/folders` | None | `{folders:[string]}` | `folders`; rg_folders owner SELECT | Dashboard |
| POST `/folders` | `{name}` | `{ok:true}` | `add_folder`; INSERT IGNORE rg_folders | Folder creation; trim/truncate 60, empty 400 |
| DELETE `/folders?name=...` | Required name query | `{ok:true}` | `delete_folder`; folder DELETE, report folder strings cleared | Backend capability; main UI exposes creation/move, no direct delete caller found |

Image manifest entries: `{image_id,kind,filename,mime}`. Report/image IDs must match `[A-Za-z0-9_-]{1,120}`. The SQL owner string is derived from user ID; the client cannot supply an owner field. New report PUT is an upsert endpoint, not a separate POST create API.

## PDF Studio API

Prefix `/api/pdf`. Handler names below are nested functions in `pdf_studio.create_router`. Unless marked Public, all need U+O; all POST/DELETE also need C, including read-like text hit/comparison operations. They depend on local `uploads/pdf-studio/<doc_id>` files and the users lookup for authentication, not report tables.

`doc_id` is 32 lowercase hex characters. Page numbers are 1-based. Display rectangles are `{x,y,w,h}` normalized to the displayed page (0–1 by convention); points `{x,y}` use the same scheme, then backend rotation transforms apply. `_norm_rect` converts coordinates but does not comprehensively clamp them to 0–1.

`Info` contains doc_id,name,page_count,pages (number,width,height,rotation), metadata,toc,annotations,forms,is_form,is_encrypted,was_protected,protected,kind,revision,has_protection_copy,file_size,can_undo,can_redo,updated. Each annotation includes id/page/type/content/title/rect/color/opacity; forms include name/label/type/value/page/rect. Mutation responses generally use `{info:Info,result:{...}}`, except where specified. Session creation often returns `{info:Info}`; info GET returns Info directly.

Common explicit failures: 404 missing/invalid/expired document; 403 wrong owner; 400 invalid page/rectangle/upload/operation; 423 locked working PDF; 413 file >120 MiB; 500 mutation failure. Optional converter/library availability returns 503. Each uploaded file is capped individually, not by aggregate multipart request size.

### Workspace and history

| Method and suffix | Input | Response | Handler, effects and caller |
| --- | --- | --- | --- |
| POST `/create` | multipart files[] | `{info}` | `create_pdf`→create_pdf_from_files; converts/combines supported files into new session; Landing/ToolsPanel |
| POST `/open` | multipart file, optional password/name | `{info}` | `open_pdf`; validates/unlocks PDF and creates session; Studio open/Report UI handoff/Section retained path; password needed/wrong 401 |
| POST `/preview` | multipart file, optional doc_id, revision default 1 | `{info,applied}` | `open_or_replace_preview`; transient section-preview session or replace newer revision; Section PDF fallback; wrong kind 409 |
| DELETE `/preview/{doc_id}` | None | 204 | `delete_preview`; removes transient session only; Section cleanup; wrong kind 409 |
| GET `/{doc_id}/info` | None | Info | `info`; Studio/Section metadata load |
| GET `/{doc_id}/file` | None | Inline working PDF bytes | `file`; PDF.js load/reload; unprotected working document even if protected output exists |
| GET `/{doc_id}/download` | None | PDF attachment | `download`; protected.pdf if present else doc.pdf; Studio download |
| POST `/{doc_id}/undo` | No required body | `{info}` | `undo`; swaps filesystem snapshots and clears protected copy; Studio/Section undo; no history 400 |
| POST `/{doc_id}/redo` | No required body | `{info}` | `redo`; swaps history and clears protected copy; Studio/Section redo; no redo 400 |

### Text, annotations and images

| Method and suffix | Body/form parameters | Result | Handler and frontend caller |
| --- | --- | --- | --- |
| POST `/{doc_id}/text/hit` | page,x,y normalized point | `{hit:null or text-span description}` | `text_hit`; Studio/Section click-to-edit; extracts font/style/geometry |
| POST `/{doc_id}/text/edit` | page,rect,text; optional font_size(default 11),color,font,bold,italic,align(int),background | `{info,result:{page}}` | `text_edit`→_insert_editable_text(fit_to_rect=True); Studio/Section; overflow rejected 400 before erasing original |
| POST `/{doc_id}/text/add` | Same text fields; default font size 14; no replacement background requirement | `{info,result:{page}}` | `text_add`; Studio text composer; tiny box expanded to 220×60 pt |
| POST `/{doc_id}/annotations` | page,kind,color,opacity,rect/rects,points/strokes; per-type text/fill/filled/fontSize/lineWidth/align | `{info,result:{created:[xref],page}}` | `add_annotation`; Stage/MarkupPanel; supported highlight,underline,strikeout,squiggly,note,freetext,ink,rect/square,ellipse/circle,line,arrow,stamp,redact; unsupported kind 400 |
| DELETE `/{doc_id}/annotations/{xref}` | xref path | `{info,result:{deleted:xref}}` | `delete_annotation`; markup removal; missing annotation 404 |
| POST `/{doc_id}/image` | multipart file,page; x=.1,y=.1,w=.3,h=.2,opacity=1 | `{info,result:{page}}` | `add_image`; EditPanel/Section; opacity accepted but not applied by insertion code; invalid image 400 |
| GET `/{doc_id}/images` | None | `{images:[{xref,page,rect,width,height,ext}]}` | `images`; EditPanel; deduplicates repeated xrefs across pages |
| GET `/{doc_id}/images/{xref}` | xref path | Extracted image bytes | `image_bytes`; EditPanel preview/image editing; no extracted image 404 |
| POST `/{doc_id}/image/replace` | multipart page,xref,file | `{info,result:{page}}` | `replace_image`; redacts old image rectangle then inserts replacement; EditPanel/Section; missing xref 404 |
| POST `/{doc_id}/image/delete` | page,xref | `{info,result:{deleted:xref}}` | `delete_image`; redacts selected image area; EditPanel/Section; missing 404 |

Direct PDF redaction removes underlying content; report-overlay image moves instead white-cover the old image and reuse its object. These are different mechanisms with different content-retention semantics.

### Page organization

All return `{info,result}` except extract/split, which create new sessions. Caller: Studio page controls/PagesPanel, with some operations retained in Section PDF mode.

| Method and suffix | JSON or form input | Result/handler and behavior |
| --- | --- | --- |
| POST `/{doc_id}/page/rotate` | pages[],angle default 90 | `{angle}`; `rotate_pages`, modulo 360 rotation |
| POST `/{doc_id}/page/delete` | pages[] | `{deleted:count}`; `delete_pages`, refuses deletion of all pages |
| POST `/{doc_id}/page/move` | from,to | `{from,to}`; `move_page`, clamps destination |
| POST `/{doc_id}/page/duplicate` | page | `{page:new_number}`; `duplicate_page` |
| POST `/{doc_id}/page/insert` | after default 0,width default 595,height default 842 | `{after}`; `insert_blank`, clamps insertion position, A4-like defaults |
| POST `/{doc_id}/page/crop` | pages[] or "all", optional page,rect | `{cropped:count}`; `crop_page`, default 5% inset |
| POST `/{doc_id}/page/extract` | pages[] | `{info:newInfo}`; `extract_pages`, sorted unique selection, empty 400 |
| POST `/{doc_id}/split` | ranges string e.g. `1-3,5` | `{documents:[Info]}`; `split`, one session per range; invalid/empty selection error |
| POST `/{doc_id}/merge` | multipart files[] | `{pages_added}`; `merge`, appends PDFs, rejects encrypted/invalid files |

### Document tools

Caller: ToolsPanel unless noted. Mutation results are wrapped with info.

| Method and suffix | Input | Result/handler, processing and errors |
| --- | --- | --- |
| POST `/{doc_id}/compress` | level light/balanced/strong | result before,after,saved,percent; `compress`; rewrites images at level-specific DPI/quality then saves; rewrite exceptions swallowed, so successful response does not guarantee reduction |
| POST `/{doc_id}/protect` | password, optional owner_password; allow_copy,allow_modify,allow_annotate,allow_forms,allow_assemble booleans | `{protected:true}`; `protect`; writes AES-256 protected copy, password <4 chars 400; keeps plaintext working PDF |
| POST `/{doc_id}/unlock` | No required body | `{protected:false}`; `unlock`; removes protected output copy, not an arbitrary password-bypass endpoint |
| POST `/{doc_id}/watermark` | text,size,angle,opacity,color,tiled,pages[] or "all" | `{pages:doc.page_count}`; `watermark`; draws text; count returned is document count even for subset |
| POST `/{doc_id}/page-numbers` | format with `{page}`/`{total}`,position,size,margin,color,start | `{pages:total}`; `page_numbers`; draws new number text on all pages |
| POST `/{doc_id}/header-footer` | header,footer,size,margin,color | `{pages:total}`; `header_footer`; substitutes page/total tokens and inserts text |
| POST `/{doc_id}/redact` | query, pages[]/"all" or page, rects[] | `{redactions:count}`; `redact`; removes matching text/images/touched graphics |
| POST `/{doc_id}/metadata` | title,author,subject,keywords,creator,producer | `{metadata}`; `set_metadata`; only allowlisted PDF metadata |
| POST `/{doc_id}/forms/fill` | `{values:{fieldName:value}}` | `{filled:count}`; `fill_forms`; handles checkbox/radio/text, skips individual update failures; FormsPanel |
| POST `/{doc_id}/forms/flatten` | No required body | `{flattened:true}`; `flatten`; bakes widgets/annotations; FormsPanel |
| GET `/{doc_id}/ocr/languages` | None | `{languages,available}`; `ocr_languages`; optional installed text-recognition tool capability; ToolsPanel/Section |
| POST `/{doc_id}/ocr` | language default eng,pages[]/"all",force | `{info,result:{pages,language,text:[{page,text,skipped}]}}`; `ocr`; optional local text-recognition workflow; unavailable executable 503, tool failure 500 |
| GET `/{doc_id}/search?q=...` | q query | `{results:[{page,rect,snippet}]}`; `search`; <2 chars empty, up to 40 hits/page and stops after a page reaches ≥250 accumulated; Studio/Section search |
| GET `/{doc_id}/text` | None | `{pages:[{page,text}]}`; `full_text`; PDF extraction API, no primary report editor caller |
| POST `/{doc_id}/compare` | multipart file | `{summary:{added_lines,removed_lines,changed_blocks,page_delta,left_pages,right_pages},changes:[{page,type,text}]}`; `compare`; line diff over corresponding pages, ≤150 detail records; not a pixel/image/layout comparison |

### Export and sharing

| Method and suffix | Protection/input | Response, handler and effects |
| --- | --- | --- |
| GET `/{doc_id}/export?format=txt` | U+O; format pdf/txt/html/docx/xlsx/excel/pptx/powerpoint/png/jpeg/jpg | Binary attachment; `export`; optional missing library 503, unsupported format 400; ToolsPanel |
| POST `/{doc_id}/share` | U+C+O; `{days}` default 7, clamped 1–30 | `{token,expires,url}`; `share`; stores token/expiry in session meta.json; ToolsPanel |
| GET `/shared/{token}` | Public bearer URL | PDF attachment; `shared`; scans session metadata, constant-time token compare, expired 410, missing 404 |

Studio export details: PDF returns protected copy if present; other formats read the plaintext working PDF. PNG/JPEG outputs a ZIP of 150-DPI page images. TXT extracts text by page; HTML uses PyMuPDF extracted positioned markup; DOCX creates editable 10-point paragraphs from text blocks; XLSX extracts tables or falls back to text lines; PPTX places 144-DPI page images on slides. This DOCX behavior differs from `/api/generate` report Word output.

Sharing serves the current document output when the token is used, not an immutable file captured when the token was created. No share revocation endpoint is implemented. Session cleanup can remove documents earlier than a 30-day share duration, since ordinary session TTL is ten days and share downloads do not refresh metadata timestamps.

## Contract maintenance notes

Framework-generated OpenAPI describes declared form/path/query parameters, but many JSON request bodies are read through `request.json()` and lack typed models. Its schema is therefore not a complete representation of the contracts above. Keep the handler, caller and shared state-key definitions aligned when adding fields.

The main report UI API wrapper logs out on any 401. The separate Studio wrapper throws ApiError and handles encrypted-upload 401 as a password prompt. Avoid assuming all 401 responses mean an expired login in every client.
