# ReportGenix database and persistence

## Connections and ownership boundaries

All database access uses PyMySQL and SQL strings with value parameters. Connections are opened per operation/context and closed; there is no application connection pool or ORM. The code supports distinct databases but normally defaults internal modules to `csareport`.

| Consumer | Environment prefix and fallback | Transaction and timeout behavior |
| --- | --- | --- |
| `auth._connection` | `AUTH_DB_*`; host 127.0.0.1, port 3306, user root, empty password, database csareport | autocommit; 8 s connect/read/write; runs users schema checks each connection |
| `reports_store._conn` | `DB_*`, then `AUTH_DB_*`, then same local defaults | autocommit false; `_run` commits each SQL call; 8 s connect/read/write; utf8mb4 |
| `standards_library._connection` | `STANDARDS_DB_*`, then `AUTH_DB_*` | autocommit false; commit context success, rollback exception; 8 s timeouts |
| `materials_library._connection` | `MATERIALS_DB_*`, then `AUTH_DB_*` | same transaction pattern as standards; 8 s timeouts |
| `project_lookup._connection` | `RAE_DB_*`; host/user/password/database must be nonempty | autocommit; read-only queries in application code; 8 s timeouts |

`config.load_local_env()` loads `proj/.env`, preserves process environment precedence and removes matching outer quotes. It is a minimal loader: no interpolation, managed secrets store or complete dotenv syntax. Do not copy real credentials into documentation. No TLS options are explicitly passed to MySQL connections. A read-only RAE database account is an operational requirement; Python itself does not enforce database account privileges.

Sources: [auth.py](../proj/auth.py), [reports_store.py](../proj/reports_store.py), [standards_library.py](../proj/standards_library.py), [materials_library.py](../proj/materials_library.py), [project_lookup.py](../proj/project_lookup.py), [config.py](../proj/config.py).

## Report store schema defined in source

`reports_store._ensure_schema()` creates three tables if absent and upgrades legacy `rg_images` tables with a nullable BLOB column. `_ensure_schema_once()` wraps initialization with a process-local Lock and a readiness boolean. These are runtime DDL operations, not versioned migrations. The following is the exact structural contract expressed by that code; it is not a live database dump or an instruction to run migrations during this review.

```sql
CREATE TABLE IF NOT EXISTS rg_reports (
    id VARCHAR(120) NOT NULL,
    owner VARCHAR(120) NOT NULL,
    title VARCHAR(255) DEFAULT '',
    rae VARCHAR(120) DEFAULT '',
    project VARCHAR(255) DEFAULT '',
    rev VARCHAR(40) DEFAULT '',
    axle VARCHAR(60) DEFAULT '',
    editor VARCHAR(255) DEFAULT '',
    status ENUM('draft','in_review','approved','archived') DEFAULT 'draft',
    starred TINYINT(1) DEFAULT 0,
    pinned TINYINT(1) DEFAULT 0,
    folder VARCHAR(60) DEFAULT '',
    sections INT DEFAULT 0,
    figures INT DEFAULT 0,
    thumb TEXT,
    sig VARCHAR(200000) DEFAULT '',
    snapshot LONGTEXT DEFAULT '',
    editor_states LONGTEXT DEFAULT '',
    updated BIGINT NOT NULL,
    created BIGINT NOT NULL,
    viewed BIGINT DEFAULT 0,
    PRIMARY KEY (id),
    KEY idx_reports_owner_updated (owner, updated)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS rg_folders (
    owner VARCHAR(120) NOT NULL,
    name VARCHAR(60) NOT NULL,
    PRIMARY KEY (owner, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS rg_images (
    report_id VARCHAR(120) NOT NULL,
    image_id VARCHAR(120) NOT NULL,
    kind ENUM('current','original') NOT NULL,
    filename VARCHAR(120) DEFAULT '',
    mime VARCHAR(100) DEFAULT '',
    data LONGBLOB NULL,
    PRIMARY KEY (report_id, image_id, kind),
    KEY idx_images_report (report_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

**DDL portability issue:** `sig VARCHAR(200000)` exceeds ordinary MySQL VARCHAR/row-size limits, particularly with utf8mb4. The source declares it, but that does not prove a clean MySQL instance can create this table. An existing deployed table may have a different definition. Obtain approved, read-only `SHOW CREATE TABLE` output before relying on this schema for rebuilding; use a suitable text column in a future migration if confirmed. No DDL was executed for this analysis.

| Table/column group | Meaning |
| --- | --- |
| `rg_reports.id` | Client-generated report ID; globally primary-keyed, not `(owner,id)` |
| `owner` | Sanitized string of authenticated user ID; association enforced in Python |
| title/rae/project/rev/axle/editor | Denormalized dashboard metadata copied from report state |
| status/starred/pinned/folder | Dashboard workflow/organization metadata, not role-enforced approval |
| sections/figures | Client-supplied counts; not recomputed from stored snapshots/media |
| thumb | Inline thumbnail string; server drops values of length 400,000 or more, but TEXT byte capacity can be lower |
| sig | JSON serialization of snapshot used by frontend change detection, not a digital signature |
| snapshot/editor_states | JSON text in LONGTEXT; no native JSON type/schema constraint |
| created/updated/viewed | Unix epoch milliseconds; generated by server, with frontend card timestamps while editing |
| `rg_folders(owner,name)` | Owner's folder name; no separate folder ID |
| `rg_images` composite PK | One current and one original binary per report/image ID; REPLACE overwrites that version |

No foreign key clauses are declared for these three tables. `rg_images.report_id`, `rg_reports.owner` and `rg_reports.folder` are logical associations. Deletions explicitly remove children; there is no declared ON DELETE CASCADE. A folder string can be assigned without checking that a folder row exists.

## Schema contracts for existing tables

These tables must already exist. Types below are application expectations, not verified SQL types. No complete CREATE TABLE statements or migration set for them was found.

| Table | Columns read or written | Constraints relied upon and verification limits |
| --- | --- | --- |
| `users` | id, email, password_hash, full_name, is_active, last_login_at; avatar_url, initials | ID usable as account identity; duplicate email mapped from MySQL 1062. Email uniqueness is assumed. `last_login_at` accepts UTC_TIMESTAMP(3). Exact base types/keys unknown |
| `standards` | id, code, edition_year, title | Upsert assumes unique standard code/edition semantics as described by module; actual unique index definition absent |
| `standard_clauses` | id, standard_id, clause_no, title, requirement_text, formula_expr, min_atm_kg, max_atm_kg | Join by standard_id; upsert assumes standard/clause uniqueness; FK/index definitions unknown |
| `materials` | id, grade, material_type, tensile_mpa, yield_mpa, youngs_modulus_gpa, poisson_ratio, density_kg_m3, source_standard_id, category, notes | Upsert assumes grade uniqueness; mechanical values numeric-compatible, source standard nullable; actual decimal precision/keys unknown |
| external `projects` | project_id, project_name, contact_id | External ID and contact join columns; exact PK/index definitions unknown |
| external `contacts` | contact_id, customer_name, address | Applicant/customer source; exact types unknown |
| external `subprojects` | table_id, project_id, subproject_name | Subproject lookup ID and parent join; exact types/keys unknown |

Only two users additions have explicit DDL: `avatar_url VARCHAR(500) NULL AFTER full_name` and `initials VARCHAR(10) NULL AFTER avatar_url`. `_ensure_schema()` runs SHOW COLUMNS and ALTER when needed. It does not create users or guarantee unique email. Profile initials validation allows at most five characters despite the ten-character column. Full names are validated at 2–160 characters and email at up to 254, but these lengths must not be mistaken for proven base column widths.

Materials validation requires grade ≤50 chars, material type ≤100, tensile strength numeric, optional mechanical properties numeric in the common range 0–999999.99, optional positive source ID and category steel/weld_metal/bolt. Standards manual validation requires code ≤50, edition ≤20, title ≤255, clause number ≤30, clause title ≤255; optional requirement text ≤20,000, formula ≤255, integer ATM bounds 0–2147483647. There is no check that min ATM ≤ max ATM, or a material-specific physical range such as Poisson ratio <0.5.

### Logical ERD

The relationship lines represent application joins/associations; they do not assert database-enforced foreign keys. `contract` is used for unknown SQL column types rather than inventing DDL.

```mermaid
erDiagram
    USERS ||--o{ RG_REPORTS : "owner string"
    USERS ||--o{ RG_FOLDERS : "owner string"
    RG_FOLDERS o|--o{ RG_REPORTS : "owner plus folder name"
    RG_REPORTS ||--o{ RG_IMAGES : "report_id in application"
    STANDARDS ||--o{ STANDARD_CLAUSES : "standard_id join"
    STANDARDS o|--o{ MATERIALS : "source_standard_id contract"
    CONTACTS o|--o{ PROJECTS : "contact_id left join"
    PROJECTS ||--o{ SUBPROJECTS : "project_id left join"
    USERS {
        contract id
        contract email
        contract password_hash
        contract full_name
        contract is_active
        varchar avatar_url
        varchar initials
    }
    RG_REPORTS {
        varchar id PK
        varchar owner
        varchar rae
        varchar project
        varchar folder
        enum status
        longtext snapshot
        longtext editor_states
        bigint created
        bigint updated
        bigint viewed
    }
    RG_IMAGES {
        varchar report_id PK
        varchar image_id PK
        enum kind PK
        varchar filename
        varchar mime
        longblob data
    }
    RG_FOLDERS {
        varchar owner PK
        varchar name PK
    }
    STANDARDS {
        contract id
        contract code
        contract edition_year
        contract title
    }
    STANDARD_CLAUSES {
        contract id
        contract standard_id
        contract clause_no
        contract requirement_text
        contract formula_expr
        contract min_atm_kg
        contract max_atm_kg
    }
    MATERIALS {
        contract id
        contract grade
        contract tensile_mpa
        contract yield_mpa
        contract source_standard_id
    }
    PROJECTS {
        contract project_id
        contract project_name
        contract contact_id
    }
    CONTACTS {
        contract contact_id
        contract customer_name
        contract address
    }
    SUBPROJECTS {
        contract table_id
        contract project_id
        contract subproject_name
    }
```

There is intentionally no ERD FK between RAE projects and internal report rows. The report stores the RAE text and copied project fields. Standards/material library IDs are frontend selection metadata; actual report output consumes copied properties and compliance strings. Historical reports are not rebuilt by rejoining current library records on every export.

## Snapshot and editing data

The principal snapshot shape is:

```json
{
  "data": {
    "rae_no": "1234",
    "project_name": "Example project",
    "atm": "2000",
    "materials": [{"id": "material-row-id", "material": "Example steel", "fu": "400", "fy": "300"}],
    "heading__background": "Background and scope",
    "para__background__example": "Assessment of {project_name} at {atm} kg.",
    "pstyle__background__example": {"font": "carlito", "size": 11, "bold": false},
    "pinline__background__example": "[]",
    "txt__example": "{\"sec\":\"background\",\"rel\":0,\"x\":90,\"top\":200,\"w\":300,\"text\":\"Note\"}",
    "pgops": "{\"blank\":[],\"del\":[]}"
  },
  "standards": [{"id": "row-id", "standard": "ADR 62/02 - 14.4", "requirement": "Safety chain", "conformity": "Full Compliance"}],
  "selected": ["cert", "index", "background", "summary"],
  "layout": {"heading_align": "left", "text_align": "justify", "image_align": "center"},
  "materialMode": "library",
  "selectedMaterialId": "",
  "materialMeta": {"category": "steel"},
  "extraImages": {"background": [{"id": "extra_background_example", "label": "Evidence", "h": 60}]},
  "removedSchemaImages": {}
}
```

This is an illustrative contract, not an actual user's report or a complete valid build fixture. `para__` IDs must be obtained from the shared story. Some nested editing structures are JSON strings inside the outer JSON; others, such as `pstyle__`, are objects. `editor_states` is a separate top-level save property, keyed by image ID, holding canvas dimensions/background, base image transformation and serializable annotation layers. Binary File objects do not belong in snapshot JSON.

`data` is extensible and not fully schema-validated by the save API. Export normalization separately checks body strings (≤50,000 characters) and standard rows (id ≤180, standard ≤2000, requirement ≤50,000, conformity ≤120). The persisted snapshot can contain data that later fails export validation.

`sig` is the serialized snapshot. PUT limits combined serialized snapshot/editor-state character lengths to 20 MiB, not actual UTF-8 body bytes. Database packet sizes, column limits and network limits may fail sooner. JSON decoding during GET is not guarded against corrupt stored text.

## Database interaction workflow

```mermaid
sequenceDiagram
    participant UI as Browser report state
    participant API as Report store router
    participant DB as Internal MySQL
    participant FS as Legacy disk
    UI->>API: PUT report snapshot and editor_states
    API->>DB: Lazy CREATE/upgrade when first needed
    API->>DB: SELECT existing owner
    API->>DB: INSERT or UPDATE report
    DB-->>API: Commit
    API-->>UI: ok and updatedAt
    loop Each changed current/original image
        UI->>API: PUT image multipart
        API->>DB: Owner SELECT
        API->>DB: REPLACE image row including BLOB
        API-->>UI: ok
    end
    UI->>API: GET report on reopen
    API->>DB: Owner SELECT, viewed UPDATE, image metadata SELECT
    API-->>UI: Snapshot, editor states, image manifest
    loop Each required image
        UI->>API: GET image
        API->>DB: Owner SELECT and image SELECT
        alt data BLOB populated
            DB-->>API: Bytes
        else Legacy row with empty BLOB
            API->>FS: Read kind__image_id
            FS-->>API: Bytes or missing file
        end
        API-->>UI: Binary response or 404
    end
```

### CRUD and consistency

- List reports filters by owner and sorts updated descending. It selects full snapshots to extract small date fields server-side, even though it does not return those snapshots. There is no pagination.
- GET report updates `viewed`; GET is therefore not strictly read-only at the database level.
- PUT checks global ID ownership, then inserts or updates. Existing status/folder/starred/pinned are preserved by this endpoint; PATCH changes those four metadata fields.
- PATCH status checks the enum allowlist; there is no reviewer role, allowed-transition state machine or immutable approval boundary. PATCH does not update `updated`.
- Delete issues separate committed DELETEs for images and report, then removes legacy files. A failure can leave a partial deletion.
- Duplicate inserts a new draft, copies BLOB rows and copies legacy files if present. These are separate steps without a cross-step rollback. The copied snapshot may retain embedded legacy identifiers because it is copied verbatim.
- Folder deletion removes the folder and clears matching report strings in separate commits.
- New image writes use REPLACE into MySQL and do not write a companion file. Image deletion also unlinks a potential legacy file.

Each `_run()` creates a fresh connection and commits independently. Owner checks are followed by separate mutation queries, not one atomic conditional update or transaction. No optimistic concurrency version, ETag, row lock or compare-and-swap protects competing report PUTs. Last completed save wins. The report `rev` value is a user field, not a storage revision.

### Revisions and history

There is one latest report snapshot and one current/original image pair. Report metadata `rev`, `rev_date`, `rev_details`, prepared/checked initials and dashboard status do not constitute an audit trail. Report-level undo is bounded browser memory. No report revision table, issuance record, change-author history, signed artifact hash or immutable final export is stored.

PDF Studio history is different: session `undo/` and `redo/` contain PDF copies (25 undo snapshots), with arrays in `meta.json`. This history does not version the structured engineering report or its MySQL rows.

## Persistence across restarts and rebuilding

For new image uploads, retain MySQL (including `rg_images.data`) to restore images after backend restart or browser reopening. For legacy image rows with no BLOB, retain `uploads/reports/files/<owner>/<rid>/<kind>__<iid>` as well. The fallback requires an image row; disk files without metadata are not automatically discovered or migrated.

Retain avatar files, PDF Studio sessions and the stable development secret separately. Ordinary PDF Studio sessions are eligible for cleanup after 10 days; transient section previews after one hour. Their survival is not equivalent to permanent report storage. Cleanup is opportunistic when creating sessions, not a guaranteed scheduled job.

A complete fresh rebuild also needs real DDL for users, libraries and external RAE contracts, compatible assets/fonts, and database grants. Those cannot be reconstructed exactly from SQL SELECTs alone. Before a future database repair, inspect deployed definitions, back up BLOBs and legacy files together, and establish versioned migrations. These are proposed operational steps, not actions performed here.
