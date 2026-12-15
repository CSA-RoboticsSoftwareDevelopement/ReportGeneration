# Trailer Certification Report Generator

## Feedback notifications

Apply `migrations/002_feedback.sql` and then `migrations/003_feedback_context.sql` once to the internal report database selected
by `DB_*` (which falls back to `AUTH_DB_*`). Do not apply it to the RAE database.
The database user needs access to the three feedback tables and the MySQL
`max_allowed_packet` must accommodate a 2 MB screenshot. Include these tables
in the existing database backups.
Configure the reverse proxy to limit `/api/feedback` request bodies to 11 MB,
including chunked requests, before they reach the multipart parser.

Configure `FEEDBACK_EMAIL_TO` (comma-separated addresses), `FEEDBACK_SMTP_FROM`,
`FEEDBACK_SMTP_HOST`, `FEEDBACK_SMTP_PORT`, `FEEDBACK_SMTP_TLS` (`starttls` or
`ssl`), `FEEDBACK_SMTP_USER` and `FEEDBACK_SMTP_PASSWORD` in the backend
environment. Provision an SMTP relay that accepts messages of at least 15 MB.
Run `python feedback_worker.py` as a separately supervised, continuously running
service with the same database and SMTP configuration as the API. Submissions
are saved even when the worker or SMTP relay is unavailable. The worker retries
with backoff and logs failures without logging feedback content or credentials.

Operators can inspect `feedback_notifications` for unsent records, attempt
counts and failure types; join `feedback_submissions` by `feedback_id` to view
the associated submission. After correcting a delivery configuration, set
`next_attempt_at=UTC_TIMESTAMP(6)` for an unsent job to retry it immediately;
leave active leases alone. Screenshots are stored in `feedback_attachments` and
sent only to the configured mailbox, so restrict database and mailbox access.
SMTP is at-least-once: an ambiguous connection failure after relay acceptance
can result in a duplicate email with the same reference ID.

The app now has a Next.js + Tailwind frontend in `../frontend` and a FastAPI
backend in this folder. Run both services during development:

```powershell
# Terminal 1 — API, database access, and document generation
cd proj
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8031 --reload

# Terminal 2 — Next.js ReportGenix UI
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:3031`. Next proxies `/api/*` to FastAPI at
`http://127.0.0.1:8031`; configure `BACKEND_ORIGIN` in `frontend/.env.local`
when the API is elsewhere. The backend root URL redirects to the frontend; set
`FRONTEND_ORIGIN` in its environment when deploying.

For production, use `npm run build` followed by `npm run start` in `frontend`,
and `uvicorn main:app --host 127.0.0.1 --port 8031` in `proj` when starting
the backend directly. Keep production environment values separate from local
development, and set `FRONTEND_ORIGIN` to the public HTTPS origin. Existing
production process managers and reverse proxies can retain their current setup.

Frontend routes:

- `/` — report details only.
- `/projects` — material library and Summary of Compliance.
- `/section/background` (and every other section ID) — that section's fields,
  editable main heading, editable image captions, image placement, and uploads.
- `/layout` — global report layout controls.
- `/issue` — preview and PDF/Word export.

- To enable automatic project lookup, set `RAE_DB_HOST`, `RAE_DB_PORT`, `RAE_DB_NAME`, `RAE_DB_USER`, and `RAE_DB_PASSWORD` on the app server; see `.env.example`.
- Entering an RAE ID looks up `projects.project_id` and fills Project name with `projects.project_name`; it also accepts `subprojects.table_id` when a subproject ID is supplied. Projects without subprojects are supported.
- Sign-up and sign-in use the existing `csareport.users` table. Passwords are bcrypt hashes, and authentication uses an HttpOnly, signed session cookie with `SameSite=Strict` plus CSRF protection for every state-changing request.
- The Summary of Compliance section loads its standard and clause dropdowns from `csareport.standards` and `csareport.standard_clauses`. Select **Manual** to add a reusable entry; completed manual entries are automatically upserted by standard code/edition and clause number. `STANDARDS_DB_*` can point at another MySQL database, or can be omitted to reuse `AUTH_DB_*`.
- The Material library loads grades and mechanical properties from `csareport.materials`. Selecting a grade fills the report's material, tensile/yield strength, Young's modulus, Poisson's ratio, and density. Select **Manual** to upsert a new grade; `MATERIALS_DB_*` is optional and otherwise reuses `AUTH_DB_*`.
- For deployment, set `APP_ENV=production`, a unique random `AUTH_SESSION_SECRET` of at least 32 characters, and serve only through HTTPS. The application then requires HTTPS-only cookies. Set `AUTH_COOKIE_SECURE=1` explicitly if desired; do not use the local-development settings in production.
- Work through the four phases: project details, report content and images, layout, then review/export.
- Use **Preview** to render the actual PDF before downloading it. You can set global text/heading/image placement and override the position and heading placement of each image.
- Download either the controlled-layout PDF or a Word (.docx) companion document.
- "Blank template PDF" downloads the standard template with all placeholders.
- Standard wording lives in engine.py (REQ, ROWS, section builders) - edit there to change the template.
- Template PDF: image headings and the materials table are fillable form fields (type in any PDF reader). Image boxes are blank dashed areas.
- In the app, each image has an editable heading, and material table values start blank.
