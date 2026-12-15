import collections, hashlib, io, json, logging, os, secrets, time, urllib.parse
from fastapi import FastAPI, Request, UploadFile, File, Form
from fastapi.responses import RedirectResponse, Response, JSONResponse
from fastapi import HTTPException
from starlette.middleware.sessions import SessionMiddleware
import config  # Loads local .env values before database modules are imported.
import engine
import project_lookup
import auth
import standards_library
import materials_library
import pdf_studio
import report_overlays
import reports_store
import feedback
import html_master_template
from ai.routes import create_router as create_ai_router
import re, traceback
import os

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
TEMPLATE_PDF = os.path.join(BASE_DIR, "assets", "Trailer_Report_TEMPLATE_v2.pdf")
HERE = os.path.dirname(os.path.abspath(__file__))


def _enabled(value):
    return str(value or "").strip().lower() in ("1", "true", "yes", "on")


_environment = os.getenv("APP_ENV", "development").strip().lower()
_production = _environment in {"production", "prod"}
_configured_secret = os.getenv("AUTH_SESSION_SECRET", "").strip()

# A random development secret is convenient locally, but a deployment must use
# a stable, private secret. Otherwise sessions could be forged or invalidated
# whenever the service restarts.
if not _configured_secret or _configured_secret == "replace-with-a-long-random-secret":
    if _production:
        raise RuntimeError("AUTH_SESSION_SECRET must be set in production.")
    # Keep local sessions valid when the development server restarts. A new
    # random key on every boot invalidates the signed browser cookie and leaves
    # the frontend attempting background saves with stale auth state.
    secret_path = os.path.join(HERE, "uploads", ".auth_session_secret")
    os.makedirs(os.path.dirname(secret_path), exist_ok=True)
    try:
        with open(secret_path, "x", encoding="utf-8") as secret_file:
            secret_file.write(secrets.token_urlsafe(48))
    except FileExistsError:
        pass
    with open(secret_path, "r", encoding="utf-8") as secret_file:
        _configured_secret = secret_file.read().strip()
    if len(_configured_secret) < 32:
        raise RuntimeError("The local session secret file is invalid; remove it to generate a new one.")
elif len(_configured_secret) < 32:
    raise RuntimeError("AUTH_SESSION_SECRET must contain at least 32 characters.")

_secure_cookie = _enabled(os.getenv("AUTH_COOKIE_SECURE", "1" if _production else "0"))
if _production and not _secure_cookie:
    raise RuntimeError("AUTH_COOKIE_SECURE must be enabled in production.")

app = FastAPI(title="Trailer Certification Report Generator")
app.add_middleware(
    SessionMiddleware,
    secret_key=_configured_secret,
    session_cookie="trailer_report_session",
    max_age=60 * 60 * 12,
    # SessionMiddleware cookies are always HttpOnly. Strict blocks the browser
    # from sending this cookie with cross-site navigation and requests.
    same_site="strict",
    https_only=_secure_cookie,
)


def _csrf_token(request: Request):
    token = request.session.get("csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        request.session["csrf_token"] = token
    return token


def require_csrf(request: Request):
    expected = request.session.get("csrf_token")
    supplied = request.headers.get("X-CSRF-Token", "")
    if not expected or not secrets.compare_digest(str(expected), supplied):
        raise HTTPException(status_code=403, detail="Invalid or missing CSRF token.")


@app.middleware("http")
async def security_headers(request: Request, call_next):
    if request.url.path == "/api/feedback" and request.method == "POST":
        length = request.headers.get("content-length")
        if length:
            try:
                if int(length) > 11 * 1024 * 1024:
                    return JSONResponse({"detail": "Feedback attachments are too large."}, status_code=413)
            except ValueError:
                return JSONResponse({"detail": "Invalid content length."}, status_code=400)
    report_store = request.url.path.startswith("/api/report-store/")
    started = time.perf_counter() if report_store else 0
    try:
        response = await call_next(request)
    except Exception:
        if report_store:
            logging.getLogger("uvicorn.error").exception("Report store request failed: %s %s after %.0f ms", request.method, request.url.path, (time.perf_counter() - started) * 1000)
        raise
    if report_store:
        logger = logging.getLogger("uvicorn.error")
        (logger.warning if response.status_code >= 400 else logger.info)("Report store request: %s %s status=%s duration_ms=%.0f", request.method, request.url.path, response.status_code, (time.perf_counter() - started) * 1000)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), geolocation=(), microphone=()")
    # The page contains inline styling and scripts, so these are allowed while
    # all other script/style sources remain restricted to this application.
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; "
        "frame-src 'self' blob:; img-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'",
    )
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    if _secure_cookie:
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


def _normalise_report_data(payload):
    """Keep editable section narratives in the same data object for preview and export."""
    data = payload.get("data", {})
    if not isinstance(data, dict):
        data = {}
    # body__<section-id> is the shared contract used by the browser editor,
    # PDF builder, page preview and Word export (Word is rendered from the PDF).
    for key, value in list(data.items()):
        if key.startswith("body__"):
            if not isinstance(value, str):
                raise HTTPException(status_code=400, detail=f"Invalid section content for {key[6:]}.")
            if len(value) > 50000:
                raise HTTPException(status_code=413, detail=f"Section content for {key[6:]} exceeds 50,000 characters.")
            data[key] = value
    standards = payload.get("standards", data.get("standards", []))
    if not isinstance(standards, list):
        standards = []
    normalized_standards = []
    for index, row in enumerate(standards, start=1):
        if not isinstance(row, dict):
            continue
        standard = str(row.get("standard") or "").strip()
        requirement = str(row.get("requirement") or "").strip()
        conformity = str(row.get("conformity") or "Full Compliance").strip()
        if not (standard or requirement):
            continue
        normalized_standards.append({
            "id": str(row.get("id") or f"compliance-{index}")[:180],
            "standard": standard[:2000],
            "requirement": requirement[:50000],
            "conformity": conformity[:120],
        })
    data["standards"] = normalized_standards
    return data












def require_user(request: Request):
    user_id = request.session.get("user_id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Sign in is required.")
    try:
        user = auth.get_user(user_id)
    except auth.AuthConfigurationError:
        raise HTTPException(status_code=503, detail="Authentication service is unavailable.")
    if not user:
        request.session.clear()
        raise HTTPException(status_code=401, detail="Your session has expired. Sign in again.")
    return user

app.include_router(reports_store.create_router(require_user, require_csrf))
app.include_router(feedback.create_router(require_user, require_csrf))

app.include_router(pdf_studio.create_router(require_user, require_csrf))
app.include_router(create_ai_router(require_user, require_csrf))

@app.get("/", include_in_schema=False)
def index():
    """Open the Next.js application; FastAPI remains the secured API service."""
    return RedirectResponse(os.getenv("FRONTEND_ORIGIN", "http://127.0.0.1:3031"))

@app.get("/api/schema")
def schema(request: Request):
    require_user(request)
    return engine.schema()


@app.get("/api/auth/me")
def current_user(request: Request):
    return {"user": require_user(request), "csrf_token": _csrf_token(request)}


@app.put("/api/auth/profile")
async def update_profile(request: Request):
    require_csrf(request)
    user = require_user(request)
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid profile request.")
    try:
        updated = auth.update_user_profile(user["id"], payload)
    except auth.AuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except auth.AuthConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    if not updated:
        raise HTTPException(status_code=400, detail="No valid profile fields provided.")
    request.session.clear()
    request.session["user_id"] = updated["id"]
    return {"user": updated, "csrf_token": _csrf_token(request)}


@app.post("/api/auth/reset-password")
async def reset_password(request: Request):
    require_csrf(request)
    user = require_user(request)
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid password reset request.")
    current_password = payload.get("current_password", "")
    new_password = payload.get("new_password", "")
    if not current_password or not new_password:
        raise HTTPException(status_code=400, detail="Current password and new password are required.")
    try:
        updated = auth.reset_password(user["id"], current_password, new_password)
    except auth.AuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except auth.AuthConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    if not updated:
        raise HTTPException(status_code=400, detail="Password reset failed.")
    request.session.clear()
    request.session["user_id"] = updated["id"]
    return {"user": updated, "csrf_token": _csrf_token(request)}


@app.get("/api/auth/csrf")
def csrf_token(request: Request):
    """Issue a same-origin CSRF token for the sign-in and sign-up forms."""
    return {"csrf_token": _csrf_token(request)}


@app.post("/api/auth/signup")
async def signup(request: Request):
    require_csrf(request)
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid signup request.")
    try:
        user = auth.create_user(payload.get("full_name") or payload.get("display_name"), payload.get("email"), payload.get("password"))
    except auth.AuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except auth.AuthConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    request.session.clear()
    request.session["user_id"] = user["id"]
    return {"user": user, "csrf_token": _csrf_token(request)}


@app.post("/api/auth/login")
async def login(request: Request):
    require_csrf(request)
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid login request.")
    try:
        user = auth.authenticate(payload.get("email"), payload.get("password"))
    except auth.AuthError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except auth.AuthConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    request.session.clear()
    request.session["user_id"] = user["id"]
    return {"user": user, "csrf_token": _csrf_token(request)}


@app.post("/api/auth/logout")
def logout(request: Request):
    require_csrf(request)
    request.session.clear()
    return {"ok": True, "csrf_token": _csrf_token(request)}

@app.get("/api/project-by-rae/{rae_id}")
def project_by_rae(rae_id: str, request: Request):
    """Read-only RAE/subproject lookup used to prefill project and applicant details."""
    require_user(request)
    try:
        result = project_lookup.find_project(rae_id)
    except project_lookup.LookupConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except Exception:
        # Do not reveal host, credentials, or internal database details to a browser.
        logging.getLogger("uvicorn.error").exception("RAE project lookup failed")
        raise HTTPException(status_code=502, detail="Project lookup is temporarily unavailable.")
    if not result:
        raise HTTPException(status_code=404, detail="No project was found for this RAE ID.")
    return JSONResponse(result)


@app.get("/api/standards")
def standards(request: Request):
    require_user(request)
    try:
        return {"standards": standards_library.list_standards()}
    except standards_library.StandardsLibraryError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@app.get("/api/standards/{standard_id}/clauses")
def standard_clauses(standard_id: int, request: Request):
    require_user(request)
    try:
        return {"clauses": standards_library.list_clauses(standard_id)}
    except standards_library.StandardsValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except standards_library.StandardsLibraryError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@app.post("/api/standards/manual")
async def save_manual_standard(request: Request):
    require_csrf(request)
    require_user(request)
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid standards-library entry.")
    try:
        return standards_library.save_manual_entry(payload)
    except standards_library.StandardsValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except standards_library.StandardsLibraryError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@app.get("/api/materials")
def materials(request: Request):
    require_user(request)
    try:
        return {"materials": materials_library.list_materials()}
    except materials_library.MaterialsLibraryError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@app.post("/api/materials/manual")
async def save_manual_material(request: Request):
    require_csrf(request)
    require_user(request)
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid material-library entry.")
    try:
        return {"material": materials_library.save_manual_material(payload)}
    except materials_library.MaterialsValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except materials_library.MaterialsLibraryError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

@app.get("/api/template")
def template(request: Request):
    require_user(request)
    if not os.path.isfile(TEMPLATE_PDF):
        raise HTTPException(status_code=503, detail="The v2 template PDF is not available on the server.")
    data = open(TEMPLATE_PDF, "rb").read()
    return Response(data, media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="Trailer_Report_TEMPLATE_v2.pdf"'})

@app.get("/api/template/word")
def template_word(request: Request):
    require_user(request)
    # Generate this from the current report definition.  A checked-in DOCX
    # becomes stale whenever template fields such as the standards table change.
    content, _ = engine.build_word(template=True)
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document", headers={"Content-Disposition": 'attachment; filename="Trailer_Report_TEMPLATE.docx"'})


@app.get("/api/template/html/status")
def html_template_status(request: Request):
    """Expose whether the supplied pdf2htmlEX master is ready for export."""
    require_user(request)
    return html_master_template.status()


@app.post("/api/template/html/pdf")
async def html_template_pdf(request: Request):
    """Export the supplied HTML master after filling its grey field tokens.

    This is deliberately separate from /api/generate: the standard report
    engine remains the editable, multi-page renderer used by Section Editor.
    The HTML source can therefore be used as an exact visual master without
    breaking section navigation, overlays, added figures, or calculations.
    """
    require_csrf(request)
    require_user(request)
    form = await request.form()
    try:
        payload = json.loads(form["payload"])
    except (KeyError, TypeError, json.JSONDecodeError):
        raise HTTPException(status_code=400, detail="Invalid report payload.")
    data = _normalise_report_data(payload)
    try:
        content = html_master_template.build_pdf(data)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    stem = data.get("rae_no") or "Trailer"
    return Response(content, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{stem}_HTML_Master_Report.pdf"'
    })

# Moving / resizing an image or adding text in the section editor changes only the overlay keys below.
# The slow engine build is cached on everything else, so those edits only re-run the fast PDF overlay step.
_OVERLAY_KEYS = ("img_dx__", "img_dy__", "img_scale__", "txt__")
_BUILD_CACHE = collections.OrderedDict()
_BUILD_CACHE_SIZE, _BUILD_CACHE_TTL = 6, 300


def _build_pdf_cached(data, images, selected, layout, extras, removed):
    core = {k: v for k, v in data.items() if not str(k).startswith(_OVERLAY_KEYS)}
    h = hashlib.sha1(json.dumps([core, selected, layout, extras, removed], sort_keys=True, default=str).encode())
    for k in sorted(images):
        h.update(k.encode())
        h.update(hashlib.sha1(images[k]).digest())
    key = h.hexdigest()
    hit = _BUILD_CACHE.get(key)
    if hit and time.time() - hit[0] < _BUILD_CACHE_TTL:
        _BUILD_CACHE.move_to_end(key)
        return hit[1]
    result = engine.build(data, images, selected, layout=layout, extras=extras, removed=removed)
    _BUILD_CACHE[key] = (time.time(), result)
    while len(_BUILD_CACHE) > _BUILD_CACHE_SIZE:
        _BUILD_CACHE.popitem(last=False)
    return result


@app.post("/api/generate")
async def generate(request: Request):
    require_csrf(request)
    require_user(request)
    form = await request.form()
    p = json.loads(form["payload"])
    images = {}
    for k, v in form.items():
        if k.startswith("img__") and hasattr(v, "read"):
            b = await v.read()
            if b: images[k[5:]] = reports_store.compress_image(b)[0]
    output = p.get("output", "pdf")
    data = _normalise_report_data(p)
    selected, layout = p.get("selected"), p.get("layout", {})
    extras, removed = p.get("extra_images", {}), p.get("removed_images", [])
    stem = data.get("rae_no") or "Trailer"
    if output == "word":
        content, warns = engine.build_word(data, images, selected, layout=layout, extras=extras, removed=removed)
        section_pages = {}
        name = stem + "_Certification_Report.docx"
        media_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    else:
        content, warns, section_pages = _build_pdf_cached(data, images, selected, layout, extras, removed)
        # re-apply what the user did by hand in the section editor (moved/resized images, added text)
        content, section_pages = report_overlays.apply_editor_overlays(content, section_pages, data, images, layout)
        name = stem + "_Certification_Report.pdf"
        media_type = "application/pdf"
    return Response(content, media_type=media_type, headers={
        "Content-Disposition": f'attachment; filename="{name}"',
        "X-Warnings": urllib.parse.quote(json.dumps(warns)),
        "X-Section-Pages": urllib.parse.quote(json.dumps(section_pages)),
        "Access-Control-Expose-Headers": "X-Warnings, X-Section-Pages, Content-Disposition"})


@app.post("/api/generate/preview")
async def generate_preview(request: Request):
    """Build a report directly into a temporary PDF Studio workspace."""
    user = require_user(request)
    require_csrf(request)
    form = await request.form()
    try:
        payload = json.loads(form["payload"])
    except (KeyError, TypeError, json.JSONDecodeError):
        raise HTTPException(status_code=400, detail="Invalid report payload.")
    images = {}
    for key, value in form.items():
        if key.startswith("img__") and hasattr(value, "read"):
            content = await value.read()
            if content:
                images[key[5:]] = reports_store.compress_image(content)[0]
    data = _normalise_report_data(payload)
    selected, layout = payload.get("selected"), payload.get("layout", {})
    content, warnings, section_pages = _build_pdf_cached(
        data, images, selected, layout, payload.get("extra_images", {}), payload.get("removed_images", [])
    )
    content, section_pages = report_overlays.apply_editor_overlays(content, section_pages, data, images, layout)
    with pdf_studio.LOCK:
        meta = pdf_studio._new_session(user.get("id"), "Report.pdf", content, kind="section-preview", revision=1)
    return JSONResponse({"info": pdf_studio._info(meta["id"], meta), "warnings": warnings, "section_pages": section_pages})


@app.post("/api/preview/html")
async def preview_html(request: Request):
    """Report story as JSON blocks for the browser's live HTML preview (no PDF render)."""
    require_csrf(request)
    require_user(request)
    try:
        p = await request.json()
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid report payload.")
    if not isinstance(p, dict):
        raise HTTPException(status_code=400, detail="Invalid report payload.")
    image_ids = [x for x in p.get("images") or [] if isinstance(x, str)]
    blocks = engine.build_html(_normalise_report_data(p), p.get("selected"), p.get("layout") or {},
                               p.get("extra_images") or {}, p.get("removed_images") or [], image_ids)
    return {"blocks": blocks}


_FONTS_DIR = os.path.join(engine.HERE, "assets", "fonts")
_FONT_DIRS = (
    _FONTS_DIR,
    os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts"),
    "/usr/share/fonts/truetype/crosextra",
    "/usr/share/fonts/truetype/carlito",
    os.path.abspath(os.path.join(engine.HERE, "..", "frontend", "public", "standard_fonts")),
)
_FONT_FILES = {
    "Carlito-Regular.ttf": ("Carlito-Regular.ttf", "calibri.ttf", "LiberationSans-Regular.ttf"),
    "Carlito-Bold.ttf": ("Carlito-Bold.ttf", "calibrib.ttf", "LiberationSans-Bold.ttf"),
    "Carlito-Italic.ttf": ("Carlito-Italic.ttf", "calibrii.ttf", "LiberationSans-Italic.ttf"),
    "Carlito-BoldItalic.ttf": ("Carlito-BoldItalic.ttf", "calibriz.ttf", "LiberationSans-BoldItalic.ttf"),
}


def _find_report_font(filename):
    if engine.REPORT_FONT_PATHS:
        names = ("Carlito-Regular.ttf", "Carlito-Bold.ttf", "Carlito-Italic.ttf", "Carlito-BoldItalic.ttf")
        return engine.REPORT_FONT_PATHS[names.index(filename)]
    for candidate in _FONT_FILES[filename]:
        for directory in _FONT_DIRS:
            path = os.path.join(directory, candidate)
            if os.path.isfile(path):
                return path
    return os.path.join(_FONTS_DIR, filename)


_REPORT_ASSETS = {"logo.png": engine.LOGO, "watermark.png": engine.AUSTRALIA_WATERMARK, "fatigue.png": engine.FATIGUE,
                  **{f: _find_report_font(f) for f in _FONT_FILES}}


@app.get("/api/report-assets/{name}")
def report_asset(name: str):
    """Static artwork/fonts the live preview draws with (whitelisted, public branding only)."""
    if name == "qr.png":
        with open(engine.DEFAULT_QR, "rb") as qr_file:
            return Response(qr_file.read(), media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})
    path = _REPORT_ASSETS.get(name)
    if not path or not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="Not found.")
    media = "font/ttf" if name.endswith(".ttf") else "image/png"
    return Response(open(path, "rb").read(), media_type=media, headers={"Cache-Control": "public, max-age=86400"})


@app.post("/api/preview/pages")
async def preview_pages(request: Request, png: int = 1):
    """Render the report PDF and return every page as a base64 PNG, plus the
    section -> page-number mapping so the frontend can show the right page."""
    require_csrf(request)
    require_user(request)
    form = await request.form()
    p = json.loads(form["payload"])
    images = {}
    for k, v in form.items():
        if k.startswith("img__") and hasattr(v, "read"):
            b = await v.read()
            if b: images[k[5:]] = reports_store.compress_image(b)[0]
    data = _normalise_report_data(p)
    selected, layout = p.get("selected"), p.get("layout", {})
    extras, removed = p.get("extra_images", {}), p.get("removed_images", [])
    content, warns, section_pages = _build_pdf_cached(data, images, selected, layout, extras, removed)
    content, section_pages = report_overlays.apply_editor_overlays(content, section_pages, data, images, layout)

    try:
        import fitz  # PyMuPDF
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"PDF rendering unavailable: {exc}")

    doc = fitz.open(stream=content, filetype="pdf")
    pages = []
    import base64
    page_count = len(doc)
    if png:  # ?png=0 skips the PNG rasters (the in-app PDF editor renders from the PDF itself)
        for i in range(page_count):
            pix = doc[i].get_pixmap(matrix=fitz.Matrix(1.6, 1.6), alpha=False)
            b64 = base64.b64encode(pix.tobytes("png")).decode()
            pages.append({"page": i + 1, "dataUrl": "data:image/png;base64," + b64})
    doc.close()
    return JSONResponse({"pages": pages, "section_pages": section_pages})
