# ReportGenix technical implementation

ReportGenix combines a Next.js browser application, a FastAPI service, MySQL persistence and local document files. Engineering inputs, selected compliance requirements and uploaded evidence are assembled into ReportLab documents. A browser HTML editor shares the report definition with the PDF builder; a separate PDF Studio edits already generated or imported PDFs.

This documentation describes the checked-out implementation as reviewed on 9 December 2026, based on commit `ebc03938ff98a496ef9a779e54e2684dc27e8100` and the working tree. It covers the implemented report, account, database, image-editing and PDF-tool workflows within the requested scope. Application source and database contents were not changed. Runtime uploads, credentials and personal document contents are not reproduced.

## Reading guide

| Document | Contents |
| --- | --- |
| [Architecture and workflows](architecture.md) | Stack, component boundaries, initialization, all 17 report workflow stages, RAE sequence, rendering and export, source directory map |
| [Database and persistence](database.md) | Exact report-store DDL contract, externally supplied schema contracts, ERD, JSON snapshots, image storage, consistency and recovery |
| [Editor and image lifecycle](editor-and-media.md) | Linked fields, paragraphs, formatting, tables, pagination, coordinate systems, image canvas, restoration and autosave sequences |
| [Engineering calculations](calculations.md) | Inputs, formulas, load cases, material dependencies, checks, hardcoded assumptions and verification gaps |
| [API reference](api.md) | Authentication, libraries, reports, generation and PDF Studio endpoint contracts, handlers, callers and error behavior |
| [Operations and assessment](operations.md) | Running and deployment, security, performance, reliability, existing tests, technical challenges and prioritized improvements |

## Implementation status

| Capability | Status and practical meaning |
| --- | --- |
| Authentication and report ownership | Implemented with signed cookie sessions, bcrypt and owner checks; no role-based approval system |
| RAE project lookup | Implemented as direct read-only MySQL queries, including prefix fallback; no external HTTP RAE service |
| Report and image persistence | Implemented with MySQL snapshot rows and BLOB images; legacy image files remain readable |
| Live editor and PDF generation | Implemented with a shared story and two different pagination engines; exact browser/PDF equivalence is not guaranteed |
| Engineering checks | Specific algebraic load/capacity checks implemented; stresses, displacements and modal results are entered by the engineer |
| Final Word report | Implemented as images of final PDF pages in DOCX; report text is not natively editable in this export |
| Report revision history | Revision labels exist; immutable version history and issuance audit records do not |
| Autosave | Debounced snapshot and separate media saves; no transactional save covering the complete report and no cross-tab conflict control |
| PDF Studio | Implemented as a separate filesystem-backed document workspace, with bounded PDF undo history |
| HTML master export | Optional separate renderer; source master availability and browser installation determine usability |

## Evidence and limits

Source links in these documents are relative to this repository; named functions identify the implementation location. The report tables have DDL in [reports_store.py](../proj/reports_store.py). Other database tables are accessed by SQL but have no complete provisioning DDL in the inspected source. Their actual column types, indexes and enforced foreign keys therefore cannot be asserted from this repository alone.

Database services were not contacted: even apparently read-only authenticated requests call schema-upgrade code. Static analysis and isolated, existing document/media tests were used. The backend checks ran 11 tests: 10 passed and one weld test failed because it expects a prompt absent from the current implementation. The frontend media suite passed all 8 tests. See [validation details](operations.md#verification-performed).

The most consequential limitations are optimistic compliance wording with missing inputs, row-position-based analysis titles, independent snapshot/media saves, and overlay failures that can return the unedited base PDF. These are existing behaviors, not changes made during documentation.
