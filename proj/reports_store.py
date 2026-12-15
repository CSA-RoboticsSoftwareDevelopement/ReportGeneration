"""Server-side storage for reports, folders and photos (MariaDB/MySQL).

The RAE ID (digits, from the company database) IS the report id: the URL id, reports.rae_id, and the key
of every child table.  Tables (see migration 001): reports, report_documents, report_images,
report_folders, report_issues, audit_log.  Run the migration BEFORE starting this version - the app
no longer creates tables itself.
"""
import calendar, collections, hashlib, io, json, os, re, shutil
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
import pymysql
from pymysql.cursors import DictCursor
from fastapi import APIRouter, HTTPException, Request, UploadFile, File
from fastapi.responses import JSONResponse, Response

ROOT = Path(__file__).with_name("uploads") / "reports"
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,120}$")      # image ids
RAE_RE = re.compile(r"^[0-9]{1,20}$")                 # RAE IDs are digits
RAE_LOOKUP_STRICT = os.getenv("RAE_LOOKUP_STRICT", "1").strip().lower() in ("1", "true", "yes", "on")
KINDS = {"current", "original"}
STATUSES = {"draft", "in_review", "approved", "archived"}   # 'issued' is set only through /issue
CERTIFY_ROLES = {"certifier", "admin"}
MAX_IMG = 25 * 1024 * 1024
MAX_JSON = 20 * 1024 * 1024
MAX_PDF = 60 * 1024 * 1024
IMG_COMPRESS = os.getenv("IMAGE_COMPRESS", "1").strip().lower() in ("1", "true", "yes", "on")
IMG_MAX_PX = int(os.getenv("IMAGE_MAX_PX", "2000"))          # longest side, in pixels (about 290 dpi on an A4 page width)
IMG_JPEG_QUALITY = int(os.getenv("IMAGE_JPEG_QUALITY", "82"))
_IMG_CACHE = collections.OrderedDict()                        # sha1 of the original -> (bytes, mime); keeps repeated PDF builds cheap


def _compress_uncached(data):
    from PIL import Image, ImageOps
    src = Image.open(io.BytesIO(data))
    fmt = (src.format or "").upper()
    if fmt not in ("JPEG", "PNG", "WEBP", "BMP", "TIFF") or getattr(src, "is_animated", False):
        return data, None
    img = ImageOps.exif_transpose(src)                         # bake in the phone's rotation; EXIF/GPS is dropped
    if max(img.size) > IMG_MAX_PX:
        img.thumbnail((IMG_MAX_PX, IMG_MAX_PX), Image.LANCZOS)
    has_alpha = img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info)
    if has_alpha:
        out = io.BytesIO(); img.convert("RGBA").save(out, "PNG", optimize=True)
        best, mime = out.getvalue(), "image/png"
    else:
        rgb = img.convert("RGB")
        jpg = io.BytesIO(); rgb.save(jpg, "JPEG", quality=IMG_JPEG_QUALITY, optimize=True)
        best, mime = jpg.getvalue(), "image/jpeg"
        if fmt in ("PNG", "BMP", "TIFF"):                      # screenshots / drawings stay lossless unless JPEG is much smaller
            png = io.BytesIO(); rgb.save(png, "PNG", optimize=True)
            if len(png.getvalue()) <= len(best) / 0.6:
                best, mime = png.getvalue(), "image/png"
    if len(best) >= len(data) and max(src.size) <= IMG_MAX_PX:
        return data, None                                      # already small: keep the original bytes
    return best, mime


def compress_image(data, mime=""):
    """Return (bytes, mime) for the image shrunk to IMG_MAX_PX and re-encoded; any failure returns the original unchanged."""
    if not IMG_COMPRESS or not data:
        return data, mime
    key = hashlib.sha1(data).hexdigest()
    hit = _IMG_CACHE.get(key)
    if hit is None:
        try:
            out, new_mime = _compress_uncached(data)
            hit = (out, new_mime or mime)
        except Exception:
            hit = (data, mime)
        _IMG_CACHE[key] = hit
        while len(_IMG_CACHE) > 64:
            _IMG_CACHE.popitem(last=False)
    else:
        _IMG_CACHE.move_to_end(key)
    return hit


# ---------------------------------------------------------------- database
def _conn():
    return pymysql.connect(
        host=os.getenv("DB_HOST", os.getenv("AUTH_DB_HOST", "127.0.0.1")),
        port=int(os.getenv("DB_PORT", os.getenv("AUTH_DB_PORT", "3306"))),
        user=os.getenv("DB_USER", os.getenv("AUTH_DB_USER", "root")),
        password=os.getenv("DB_PASSWORD", os.getenv("AUTH_DB_PASSWORD", "")),
        database=os.getenv("DB_NAME", os.getenv("AUTH_DB_NAME", "csareport")),
        charset="utf8mb4", cursorclass=DictCursor, autocommit=False,
        connect_timeout=8, read_timeout=15, write_timeout=15,
        init_command="SET time_zone='+00:00'",
    )


@contextmanager
def _tx():
    """One connection, one transaction: commit on success, roll back on any error."""
    with closing(_conn()) as con:
        try:
            with con.cursor() as cur:
                yield cur
            con.commit()
        except Exception:
            con.rollback()
            raise


def _run(sql, args=(), *, one=False, all_=False):
    with _tx() as cur:
        cur.execute(sql, args)
        return cur.fetchone() if one else cur.fetchall() if all_ else None


def _locked(exc):
    """The DB trigger raised 'issued ... locked/immutable'."""
    return isinstance(exc, pymysql.err.OperationalError) and "issued" in str(exc).lower()


# ---------------------------------------------------------------- helpers
def _ms(dt):
    """naive-UTC datetime -> epoch milliseconds (what the frontend already uses)."""
    if not dt:
        return 0
    return calendar.timegm(dt.utctimetuple()) * 1000 + dt.microsecond // 1000


def _dt(ms=None):
    t = datetime.now(timezone.utc) if ms is None else datetime.fromtimestamp(ms / 1000, timezone.utc)
    return t.replace(tzinfo=None)


def _uid(user):
    try:
        return int(user.get("id"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Sign in is required.")


def _check(value, what="id"):
    if not ID_RE.match(str(value or "")):
        raise HTTPException(status_code=400, detail=f"Invalid {what}.")
    return value


def _rae(value):
    value = str(value or "").strip()
    if not RAE_RE.match(value):
        raise HTTPException(status_code=400, detail="The RAE ID must be digits only.")
    return value


def _verify_rae(rae):
    """Confirm the RAE ID exists in the company's main database; returns its project name (or None)."""
    try:
        import project_lookup
        found = project_lookup.find_project(rae)
    except ImportError:
        return None
    except Exception:
        if RAE_LOOKUP_STRICT:
            raise HTTPException(status_code=503, detail="The RAE lookup is unavailable right now. Try again shortly.")
        return None
    if not found:
        raise HTTPException(status_code=404, detail="This RAE ID was not found in the company database.")
    return found.get("project_name") or None


def _dir(uid, key):
    return ROOT / "files" / str(uid) / str(key)


def _role(uid):
    row = _run("SELECT role FROM users WHERE id=%s AND is_active=1", (uid,), one=True)
    return (row or {}).get("role") or "engineer"


def _audit(cur, uid, action, entity_id=None, detail=None, request=None):
    ip = (request.client.host if request is not None and request.client else None)
    cur.execute("INSERT INTO audit_log(user_id,action,entity,entity_id,detail,ip) VALUES(%s,%s,'report',%s,%s,%s)",
                (uid, action[:50], entity_id, json.dumps(detail) if detail is not None else None, ip))


def _own(uid, rid, cur=None, lock=False):
    sql = "SELECT * FROM reports WHERE rae_id=%s AND owner_id=%s" + (" FOR UPDATE" if lock else "")
    if cur is not None:
        cur.execute(sql, (rid, uid))
        row = cur.fetchone()
    else:
        row = _run(sql, (rid, uid), one=True)
    if not row:
        raise HTTPException(status_code=404, detail="Report not found.")
    return row


def _pub(r):
    return {
        "id": r["rae_id"], "title": r["title"] or "Untitled report", "rae": r["rae_id"],
        "project": r["project"] or "", "rev": r["rev"] or "", "axle": r["axle"] or "",
        "editor": r["editor_name"] or "", "status": r["status"] or "draft",
        "starred": bool(r["starred"]), "pinned": bool(r["pinned"]), "folder": r["folder"] or "",
        "sections": r["sections_count"] or 0, "figures": r["figures_count"] or 0, "thumb": r["thumb"] or "",
        "sig": r["sig"] or "", "createdAt": _ms(r["created_at"]), "updatedAt": _ms(r["updated_at"]),
        "lastViewedAt": _ms(r["viewed_at"]), "version": r["row_version"],
    }


def _dates_from(snapshot):
    """Small date fields from the snapshot, so the dashboard list needn't ship the whole snapshot."""
    try:
        if isinstance(snapshot, str):
            snapshot = json.loads(snapshot or "{}")
        data = (snapshot or {}).get("data") or {}
    except Exception:
        return {}
    return {k: v for k, v in data.items() if "date" in k.lower() and isinstance(v, str) and len(v) <= 40}


_LIST_COLS = ("rae_id,title,project,rev,axle,editor_name,status,starred,pinned,folder,sections_count,"
              "figures_count,thumb,sig,dates_json,row_version,created_at,updated_at,viewed_at")


# ---------------------------------------------------------------- routes
def create_router(require_user, require_csrf) -> APIRouter:
    router = APIRouter(prefix="/api/report-store", tags=["Report store"])

    @router.get("/reports")
    def list_reports(request: Request):
        uid = _uid(require_user(request))
        rows = _run(f"SELECT {_LIST_COLS} FROM reports WHERE owner_id=%s ORDER BY updated_at DESC", (uid,), all_=True)
        out = []
        for r in rows:
            item = _pub(r)
            if r["dates_json"] is None:   # one-time backfill for rows migrated from the old tables
                doc = _run("SELECT snapshot FROM report_documents WHERE rae_id=%s", (r["rae_id"],), one=True)
                dates = _dates_from((doc or {}).get("snapshot"))
                _run("UPDATE reports SET dates_json=%s WHERE rae_id=%s", (json.dumps(dates), r["rae_id"]))
            else:
                dates = json.loads(r["dates_json"] or "{}")
            item["dates"] = dates
            out.append(item)
        return JSONResponse({"reports": out})

    @router.get("/reports/{rid}")
    def get_report(rid: str, request: Request):
        uid = _uid(require_user(request)); rid = _rae(rid)
        row = _own(uid, rid)
        _run("UPDATE reports SET viewed_at=UTC_TIMESTAMP(3) WHERE rae_id=%s", (rid,))
        doc = _run("SELECT snapshot,editor_states FROM report_documents WHERE rae_id=%s", (rid,), one=True) or {}
        imgs = _run("SELECT image_id,kind,filename,mime FROM report_images WHERE rae_id=%s", (rid,), all_=True)
        out = _pub(row)
        out["snapshot"] = json.loads(doc.get("snapshot") or "{}")
        out["editor_states"] = json.loads(doc.get("editor_states") or "{}")
        out["images"] = list(imgs)
        return JSONResponse(out)

    @router.put("/reports/{rid}")
    async def save_report(rid: str, request: Request):
        user = require_user(request); require_csrf(request)
        uid = _uid(user); rid = _rae(rid)
        try:
            p = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid report data.")
        if not isinstance(p, dict):
            raise HTTPException(status_code=400, detail="Invalid report data.")
        snap_obj = p.get("snapshot") or {}
        snapshot = json.dumps(snap_obj)
        states = json.dumps(p.get("editor_states") or {})
        if len(snapshot) + len(states) > MAX_JSON:
            raise HTTPException(status_code=413, detail="Report data is too large.")
        s = lambda k, n=200: str(p.get(k) or "")[:n]
        try:
            i = lambda k: max(0, int(p.get(k) or 0))
            base_version = int(p["version"]) if p.get("version") is not None else None
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid report data.")
        thumb = str(p.get("thumb") or "")
        thumb = thumb if len(thumb) < 400_000 else ""
        dates = json.dumps(_dates_from(snap_obj))
        now = _dt()
        snap_rae = str(((snap_obj.get("data") or {}) if isinstance(snap_obj, dict) else {}).get("rae_no") or "").strip()
        if snap_rae != rid:
            raise HTTPException(status_code=400, detail=f"The RAE ID in the report ({snap_rae or 'blank'}) must match this report's RAE ID ({rid}). The RAE ID cannot be changed here.")
        known = _run("SELECT owner_id FROM reports WHERE rae_id=%s", (rid,), one=True)
        if known is None:
            _verify_rae(rid)    # new report: the RAE ID must exist in the company database
        try:
            with _tx() as cur:
                cur.execute("SELECT owner_id,status,row_version FROM reports WHERE rae_id=%s FOR UPDATE", (rid,))
                existing = cur.fetchone()
                if existing and existing["owner_id"] != uid:
                    raise HTTPException(status_code=409, detail=f"A report for RAE {rid} already exists and belongs to another user.")
                if existing and p.get("create") is True:
                    raise HTTPException(status_code=409, detail=f"Report with RAE ID {rid} already exists. Open it from the dashboard to continue where you left off.")
                if existing and existing["status"] == "issued":
                    raise HTTPException(status_code=423, detail="This report is issued and locked. Ask an admin to reopen it.")
                if existing and base_version is not None and base_version != existing["row_version"]:
                    raise HTTPException(status_code=409, detail="This report was changed elsewhere. Reload to get the latest version.")
                vals = (s("title", 255), s("project", 255), s("rev", 40), s("axle", 60), s("editor", 255),
                        i("sections"), i("figures"), thumb, s("sig", 200000), dates, now)
                if existing:
                    cur.execute("UPDATE reports SET title=%s,project=%s,rev=%s,axle=%s,editor_name=%s,"
                                "sections_count=%s,figures_count=%s,thumb=%s,sig=%s,dates_json=%s,updated_at=%s,"
                                "row_version=row_version+1 WHERE rae_id=%s", vals + (rid,))
                    version = existing["row_version"] + 1
                else:
                    folder = str(p.get("folder") or "")
                    if folder:
                        cur.execute("SELECT name FROM report_folders WHERE owner_id=%s AND name=%s FOR UPDATE", (uid, folder))
                        folder_row = cur.fetchone()
                        if not folder_row or folder_row["name"] != folder:
                            raise HTTPException(status_code=400, detail="Folder not found.")
                    cur.execute("INSERT INTO reports(title,project,rev,axle,editor_name,sections_count,figures_count,"
                                "thumb,sig,dates_json,updated_at,rae_id,owner_id,created_at,viewed_at,folder) "
                                "VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)", vals + (rid, uid, now, now, folder))
                    version = 1
                    _audit(cur, uid, "report.create", rid, {"title": s("title", 255)}, request)
                cur.execute("INSERT INTO report_documents(rae_id,snapshot,editor_states) VALUES(%s,%s,%s) "
                            "ON DUPLICATE KEY UPDATE snapshot=VALUES(snapshot),editor_states=VALUES(editor_states)",
                            (rid, snapshot, states))
        except pymysql.err.IntegrityError:
            raise HTTPException(status_code=409, detail="This report was changed elsewhere. Reload and try again.")
        except pymysql.err.OperationalError as exc:
            if _locked(exc):
                raise HTTPException(status_code=423, detail="This report is issued and locked.")
            raise
        return JSONResponse({"ok": True, "updatedAt": _ms(now), "version": version})

    @router.patch("/reports/{rid}")
    async def patch_report(rid: str, request: Request):
        user = require_user(request); require_csrf(request)
        uid = _uid(user); rid = _rae(rid)
        try:
            p = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid request.")
        if not isinstance(p, dict):
            raise HTTPException(status_code=400, detail="Invalid request.")
        role = _role(uid)
        with _tx() as cur:
            row = _own(uid, rid, cur, lock=True)
            sets, vals = [], []
            if "status" in p and p["status"] != row["status"]:
                if p["status"] not in STATUSES:
                    raise HTTPException(status_code=400, detail="Invalid status.")
                if row["status"] == "issued":
                    raise HTTPException(status_code=423, detail="An issued report must be reopened by an admin.")
                if p["status"] == "approved" and role not in CERTIFY_ROLES:
                    raise HTTPException(status_code=403, detail="Only a certifier or admin can approve a report.")
                sets.append("status=%s"); vals.append(p["status"])
                _audit(cur, uid, "report.status", rid, {"from": row["status"], "to": p["status"]}, request)
            for key in ("starred", "pinned"):
                if key in p:
                    sets.append(f"{key}=%s"); vals.append(1 if p[key] else 0)
            if "folder" in p:
                folder = str(p["folder"] or "")
                if folder:
                    cur.execute("SELECT name FROM report_folders WHERE owner_id=%s AND name=%s FOR UPDATE", (uid, folder))
                    folder_row = cur.fetchone()
                    if not folder_row or folder_row["name"] != folder:
                        raise HTTPException(status_code=400, detail="Folder not found.")
                sets.append("folder=%s"); vals.append(folder)
            if sets:
                cur.execute(f"UPDATE reports SET {','.join(sets)} WHERE rae_id=%s", tuple(vals) + (rid,))
        return JSONResponse({"ok": True})

    @router.delete("/reports/{rid}")
    def delete_report(rid: str, request: Request):
        user = require_user(request); require_csrf(request)
        uid = _uid(user); rid = _rae(rid)
        try:
            with _tx() as cur:
                row = _own(uid, rid, cur, lock=True)
                if row["status"] == "issued":
                    raise HTTPException(status_code=409, detail="An issued report cannot be deleted.")
                _audit(cur, uid, "report.delete", rid, {"title": row["title"]}, request)
                cur.execute("DELETE FROM reports WHERE rae_id=%s", (rid,))   # documents + images cascade
        except pymysql.err.IntegrityError:
            raise HTTPException(status_code=409, detail="This report has issued revisions and cannot be deleted.")
        shutil.rmtree(_dir(uid, rid), ignore_errors=True)
        return JSONResponse({"ok": True})

    @router.post("/reports/{rid}/duplicate")
    async def duplicate(rid: str, request: Request):
        """Copy a report to a NEW RAE ID (one report per RAE ID): body {"rae_id": "<new RAE ID>"}."""
        user = require_user(request); require_csrf(request)
        uid = _uid(user); rid = _rae(rid)
        try:
            body = await request.json()
        except Exception:
            body = {}
        new = _rae((body or {}).get("rae_id"))
        if new == rid:
            raise HTTPException(status_code=400, detail="Enter a different RAE ID for the copy.")
        project_name = _verify_rae(new)
        now = _dt()
        try:
            with _tx() as cur:
                row = _own(uid, rid, cur)
                cur.execute("SELECT snapshot,editor_states FROM report_documents WHERE rae_id=%s", (rid,))
                doc = cur.fetchone() or {}
                try:
                    snap = json.loads(doc.get("snapshot") or "{}") or {}
                except Exception:
                    snap = {}
                data = snap.setdefault("data", {})
                data["rae_no"] = new
                if project_name:
                    data["project_name"] = project_name
                title = (row["title"] or "Untitled report")
                cur.execute("INSERT INTO reports(rae_id,owner_id,title,project,rev,axle,editor_name,status,starred,pinned,"
                            "folder,sections_count,figures_count,thumb,sig,dates_json,created_at,updated_at,viewed_at) "
                            "VALUES(%s,%s,%s,%s,%s,%s,%s,'draft',0,0,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                            (new, uid, title[:240], project_name or row["project"], row["rev"], row["axle"], row["editor_name"],
                             row["folder"], row["sections_count"], row["figures_count"], row["thumb"], None, None, now, now, now))
                cur.execute("INSERT INTO report_documents(rae_id,snapshot,editor_states) VALUES(%s,%s,%s)",
                            (new, json.dumps(snap), doc.get("editor_states")))
                cur.execute("INSERT INTO report_images(rae_id,image_id,kind,filename,mime,byte_size,sha256,storage_path,data) "
                            "SELECT %s,image_id,kind,filename,mime,byte_size,sha256,storage_path,data FROM report_images WHERE rae_id=%s",
                            (new, rid))
                _audit(cur, uid, "report.duplicate", new, {"from": rid}, request)
                created = _own(uid, new, cur)
        except pymysql.err.IntegrityError:
            raise HTTPException(status_code=409, detail=f"A report for RAE {new} already exists.")
        src = _dir(uid, rid)
        if src.is_dir():
            shutil.copytree(src, _dir(uid, new))
        return JSONResponse(_pub(created))

    @router.post("/reports/{rid}/change-rae")
    async def change_rae(rid: str, request: Request):
        """Admin only: correct a wrong RAE ID. Documents and photos follow automatically."""
        user = require_user(request); require_csrf(request)
        uid = _uid(user); rid = _rae(rid)
        if _role(uid) != "admin":
            raise HTTPException(status_code=403, detail="Only an admin can change a report's RAE ID.")
        try:
            body = await request.json()
        except Exception:
            body = {}
        new = _rae((body or {}).get("rae_id"))
        project_name = _verify_rae(new)
        try:
            with _tx() as cur:
                cur.execute("SELECT owner_id,status FROM reports WHERE rae_id=%s FOR UPDATE", (rid,))
                row = cur.fetchone()
                if not row:
                    raise HTTPException(status_code=404, detail="Report not found.")
                cur.execute("SELECT COUNT(*) AS n FROM report_issues WHERE rae_id=%s", (rid,))
                if cur.fetchone()["n"]:
                    raise HTTPException(status_code=409, detail="A report with issued revisions keeps its RAE ID.")
                cur.execute("SELECT snapshot FROM report_documents WHERE rae_id=%s", (rid,))
                try:
                    snap = json.loads((cur.fetchone() or {}).get("snapshot") or "{}") or {}
                except Exception:
                    snap = {}
                data = snap.setdefault("data", {})
                data["rae_no"] = new
                if project_name:
                    data["project_name"] = project_name
                cur.execute("UPDATE reports SET rae_id=%s,row_version=row_version+1,updated_at=UTC_TIMESTAMP(3)"
                            + (",project=%s" if project_name else "") + " WHERE rae_id=%s",
                            (new,) + ((project_name,) if project_name else ()) + (rid,))
                cur.execute("UPDATE report_documents SET snapshot=%s WHERE rae_id=%s", (json.dumps(snap), new))
                _audit(cur, uid, "report.change_rae", new, {"from": rid, "to": new}, request)
        except pymysql.err.IntegrityError:
            raise HTTPException(status_code=409, detail=f"A report for RAE {new} already exists.")
        old_dir = _dir(row["owner_id"], rid)
        if old_dir.is_dir():
            old_dir.rename(_dir(row["owner_id"], new))
        return JSONResponse({"ok": True, "id": new})

    # ---- issuing (certifier / admin) ----------------------------------------
    @router.post("/reports/{rid}/issue")
    async def issue_report(rid: str, request: Request, pdf: UploadFile = File(None)):
        """Freeze the approved report as an immutable issued revision (optionally with the certified PDF)."""
        user = require_user(request); require_csrf(request)
        uid = _uid(user); rid = _rae(rid)
        if _role(uid) not in CERTIFY_ROLES:
            raise HTTPException(status_code=403, detail="Only a certifier or admin can issue a report.")
        pdf_bytes = None
        if pdf is not None and pdf.filename:
            pdf_bytes = await pdf.read(MAX_PDF + 1)
            if not pdf_bytes or len(pdf_bytes) > MAX_PDF or pdf_bytes[:5] != b"%PDF-":
                raise HTTPException(status_code=400, detail="The issued file must be a PDF under 60 MB.")
        try:
            with _tx() as cur:
                row = _own(uid, rid, cur, lock=True)
                if row["status"] != "approved":
                    raise HTTPException(status_code=409, detail="Only an approved report can be issued.")
                rev = (row["rev"] or "").strip()
                if not rev:
                    raise HTTPException(status_code=400, detail="Set a revision label before issuing.")
                cur.execute("SELECT snapshot FROM report_documents WHERE rae_id=%s", (rid,))
                snap = (cur.fetchone() or {}).get("snapshot") or "{}"
                path = digest = None
                if pdf_bytes:
                    digest = hashlib.sha256(pdf_bytes).hexdigest()
                    target = ROOT / "issued" / rid
                    target.mkdir(parents=True, exist_ok=True)
                    file = target / f"{re.sub(r'[^A-Za-z0-9_.-]', '_', rev)}.pdf"
                    file.write_bytes(pdf_bytes)
                    path = str(file.relative_to(ROOT))
                cur.execute("INSERT INTO report_issues(rae_id,rev,snapshot,pdf_path,pdf_sha256,issued_by,approved_by) "
                            "VALUES(%s,%s,%s,%s,%s,%s,%s)", (rid, rev, snap, path, digest, uid, uid))
                cur.execute("UPDATE reports SET status='issued',updated_at=UTC_TIMESTAMP(3) WHERE rae_id=%s", (rid,))
                _audit(cur, uid, "report.issue", rid, {"rev": rev, "pdf_sha256": digest}, request)
        except pymysql.err.IntegrityError:
            raise HTTPException(status_code=409, detail="This revision label has already been issued. Use a new revision label.")
        return JSONResponse({"ok": True, "rev": rev, "pdfSha256": digest})

    @router.post("/reports/{rid}/reopen")
    def reopen_report(rid: str, request: Request):
        """Admin only. Unlocks an issued report as a draft; change the revision label before issuing again."""
        user = require_user(request); require_csrf(request)
        uid = _uid(user); rid = _rae(rid)
        if _role(uid) != "admin":
            raise HTTPException(status_code=403, detail="Only an admin can reopen an issued report.")
        with _tx() as cur:
            cur.execute("SELECT status FROM reports WHERE rae_id=%s FOR UPDATE", (rid,))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Report not found.")
            if row["status"] != "issued":
                raise HTTPException(status_code=409, detail="This report is not issued.")
            cur.execute("UPDATE reports SET status='draft',updated_at=UTC_TIMESTAMP(3),row_version=row_version+1 WHERE rae_id=%s", (rid,))
            _audit(cur, uid, "report.reopen", rid, None, request)
        return JSONResponse({"ok": True})

    @router.get("/reports/{rid}/issues")
    def list_issues(rid: str, request: Request):
        uid = _uid(require_user(request)); rid = _rae(rid)
        _own(uid, rid)
        rows = _run("SELECT rev,pdf_sha256,issued_by,issued_at FROM report_issues WHERE rae_id=%s ORDER BY issued_at DESC",
                    (rid,), all_=True)
        return JSONResponse({"issues": [{"rev": r["rev"], "pdfSha256": r["pdf_sha256"], "issuedBy": r["issued_by"],
                                         "issuedAt": _ms(r["issued_at"])} for r in rows]})

    # ---- photos ----------------------------------------------------------
    @router.put("/reports/{rid}/images/{iid}")
    async def put_image(rid: str, iid: str, request: Request, kind: str = "current", file: UploadFile = File(...)):
        uid = _uid(require_user(request)); require_csrf(request); rid = _rae(rid); _check(iid, "image id")
        if kind not in KINDS:
            raise HTTPException(status_code=400, detail="Invalid image kind.")
        row = _own(uid, rid)
        if row["status"] == "issued":
            raise HTTPException(status_code=423, detail="This report is issued and locked.")
        data = await file.read(MAX_IMG + 1)
        if not data or len(data) > MAX_IMG:
            raise HTTPException(status_code=413, detail="Image is empty or larger than 25 MB.")
        mime = file.content_type or ""
        if not mime.startswith("image/"):
            raise HTTPException(status_code=400, detail="Only image files can be stored.")
        data, mime = compress_image(data, mime)    # store the compressed picture as the blob
        _run("REPLACE INTO report_images(rae_id,image_id,kind,filename,mime,byte_size,sha256,data) VALUES(%s,%s,%s,%s,%s,%s,%s,%s)",
             (rid, iid, kind, (file.filename or iid)[:120], mime[:100], len(data), hashlib.sha256(data).hexdigest(), data))
        return JSONResponse({"ok": True})

    @router.get("/reports/{rid}/images/{iid}")
    def get_image(rid: str, iid: str, request: Request, kind: str = "current"):
        uid = _uid(require_user(request)); rid = _rae(rid); _check(iid, "image id")
        if kind not in KINDS:
            raise HTTPException(status_code=400, detail="Invalid image kind.")
        _own(uid, rid)
        row = _run("SELECT mime,data FROM report_images WHERE rae_id=%s AND image_id=%s AND kind=%s", (rid, iid, kind), one=True)
        if not row:
            raise HTTPException(status_code=404, detail="Image not found.")
        data = row.get("data")
        if not data:
            # Images uploaded before the database migration may still be files on disk.
            owner_row = _run("SELECT legacy_id FROM reports WHERE rae_id=%s", (rid,), one=True) or {}
            path = next((p for p in (_dir(uid, rid) / f"{kind}__{iid}",
                                     _dir(uid, owner_row.get("legacy_id") or "-") / f"{kind}__{iid}") if p.is_file()), None)
            if path is None:
                raise HTTPException(status_code=404, detail="Image not found.")
            data = path.read_bytes()
        return Response(data, media_type=row["mime"] or "application/octet-stream",
                        headers={"Cache-Control": "private, max-age=3600"})

    @router.delete("/reports/{rid}/images/{iid}")
    def delete_image(rid: str, iid: str, request: Request, kind: str = "current"):
        uid = _uid(require_user(request)); require_csrf(request); rid = _rae(rid); _check(iid, "image id")
        row = _own(uid, rid)
        if row["status"] == "issued":
            raise HTTPException(status_code=423, detail="This report is issued and locked.")
        _run("DELETE FROM report_images WHERE rae_id=%s AND image_id=%s AND kind=%s", (rid, iid, kind))
        (_dir(uid, rid) / f"{kind}__{iid}").unlink(missing_ok=True)
        return JSONResponse({"ok": True})

    # ---- folders ---------------------------------------------------------
    @router.get("/folders")
    def folders(request: Request):
        uid = _uid(require_user(request))
        rows = _run("SELECT name FROM report_folders WHERE owner_id=%s ORDER BY name", (uid,), all_=True)
        return JSONResponse({"folders": [r["name"] for r in rows]})

    @router.post("/folders")
    async def add_folder(request: Request):
        uid = _uid(require_user(request)); require_csrf(request)
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid request.")
        name = str((body or {}).get("name") or "").strip()[:60]
        if not name:
            raise HTTPException(status_code=400, detail="Enter a folder name.")
        _run("INSERT IGNORE INTO report_folders(owner_id,name) VALUES(%s,%s)", (uid, name))
        return JSONResponse({"ok": True})

    @router.patch("/folders")
    async def rename_folder(request: Request):
        uid = _uid(require_user(request)); require_csrf(request)
        try:
            payload = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid request.")
        old_name = str(payload.get("oldName") or "").strip()
        name = str(payload.get("name") or "").strip()
        if not name or len(name) > 60:
            raise HTTPException(status_code=400, detail="Enter a folder name of 1 to 60 characters.")
        try:
            with _tx() as cur:
                cur.execute(
                    "SELECT name FROM report_folders WHERE owner_id=%s AND name=%s FOR UPDATE",
                    (uid, old_name),
                )
                row = cur.fetchone()
                if not row:
                    raise HTTPException(status_code=404, detail="Folder not found.")
                cur.execute(
                    "UPDATE report_folders SET name=%s WHERE owner_id=%s AND name=%s",
                    (name, uid, old_name),
                )
                cur.execute(
                    "UPDATE reports SET folder=%s WHERE owner_id=%s AND folder=%s",
                    (name, uid, old_name),
                )
                _audit(cur, uid, "folder.rename", None, {"oldName": old_name, "name": name}, request)
        except pymysql.err.IntegrityError:
            raise HTTPException(status_code=409, detail="A folder with this name already exists.")
        return JSONResponse({"ok": True, "name": name})

    @router.delete("/folders")
    def delete_folder(request: Request, name: str):
        uid = _uid(require_user(request)); require_csrf(request)
        with _tx() as cur:
            cur.execute("SELECT name FROM report_folders WHERE owner_id=%s AND name=%s FOR UPDATE", (uid, name))
            if not cur.fetchone():
                raise HTTPException(status_code=404, detail="Folder not found.")
            cur.execute("DELETE FROM report_folders WHERE owner_id=%s AND name=%s", (uid, name))
            cur.execute("UPDATE reports SET folder='' WHERE owner_id=%s AND folder=%s", (uid, name))
            _audit(cur, uid, "folder.delete", None, {"name": name}, request)
        return JSONResponse({"ok": True})

    return router