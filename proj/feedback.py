"""Authenticated feedback intake, stored atomically in the internal report database."""
import hashlib
import io
import json
import uuid
import warnings

import pymysql
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from PIL import Image, UnidentifiedImageError

from reports_store import _tx

CATEGORIES = {"Bug Report", "Feature Request", "Performance Issue", "General Feedback"}
MAX_FILES = 5
MAX_IMAGE = 2 * 1024 * 1024
MAX_PIXELS = 20_000_000


def validate_image(content):
    if not content or len(content) > MAX_IMAGE:
        raise HTTPException(413, "Each screenshot must be between 1 byte and 2 MB.")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as image:
                kind, (width, height) = image.format, image.size
                if kind not in {"PNG", "JPEG"} or width * height > MAX_PIXELS:
                    raise ValueError("unsupported image")
                image.verify()
            with Image.open(io.BytesIO(content)) as image:
                image.load()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise HTTPException(400, "Screenshots must be valid PNG or JPEG images under 20 megapixels.")
    return ("image/png", "png") if kind == "PNG" else ("image/jpeg", "jpg")


def save_feedback(user, key, category, subject, description, images, context=None):
    context = context or {}
    payload = {"category": category, "subject": subject, "description": description,
        "images": [hashlib.sha256(image[2]).hexdigest() for image in images]}
    if any(value is not None for value in context.values()):
        payload["context"] = context
    fingerprint = hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    ref = str(uuid.uuid4())
    try:
        with _tx() as cur:
            cur.execute("INSERT INTO feedback_submissions (id,owner_id,idempotency_key,payload_hash,user_name,user_email,category,subject,description,report_id,rae_id,project_name,page_number,created_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,UTC_TIMESTAMP(6))",
                        (ref, int(user["id"]), key, fingerprint, (user.get("full_name") or "")[:255], user["email"], category, subject, description,
                         context.get("report_id"), context.get("rae_id"), context.get("project_name"), context.get("page_number")))
            for index, (mime, extension, content) in enumerate(images, 1):
                cur.execute("INSERT INTO feedback_attachments (feedback_id,filename,mime,byte_size,data) VALUES (%s,%s,%s,%s,%s)",
                            (ref, f"screenshot-{index}.{extension}", mime, len(content), content))
            cur.execute("INSERT INTO feedback_notifications (feedback_id,next_attempt_at) VALUES (%s,UTC_TIMESTAMP(6))", (ref,))
        return ref, False
    except pymysql.err.IntegrityError as exc:
        if not exc.args or exc.args[0] != 1062:
            raise
        with _tx() as cur:
            cur.execute("SELECT id,payload_hash FROM feedback_submissions WHERE owner_id=%s AND idempotency_key=%s", (int(user["id"]), key))
            existing = cur.fetchone()
        if not existing or existing["payload_hash"] != fingerprint:
            raise HTTPException(409, "This submission key was already used for different feedback.")
        return existing["id"], True


def create_router(require_user, require_csrf):
    router = APIRouter()

    @router.post("/api/feedback")
    async def submit(request: Request, category: str = Form(...), subject: str = Form(...),
                     description: str = Form(...), idempotency_key: str = Form(...),
                     report_id: str = Form(default=""), rae_id: str = Form(default=""),
                     project_name: str = Form(default=""), page_number: int | None = Form(default=None),
                     screenshots: list[UploadFile] = File(default=[])):
        user = require_user(request)
        require_csrf(request)
        try:
            key = str(uuid.UUID(idempotency_key))
        except (ValueError, AttributeError):
            raise HTTPException(400, "Invalid submission key.")
        subject, description = subject.strip(), description.strip()
        if category not in CATEGORIES or not subject or len(subject) > 160 or "\n" in subject or "\r" in subject or not description or len(description) > 10000:
            raise HTTPException(400, "Choose a category and enter a subject (up to 160 characters) and description (up to 10,000 characters).")
        if len(screenshots) > MAX_FILES:
            raise HTTPException(400, "Attach no more than five screenshots.")
        report_id, rae_id, project_name = report_id.strip(), rae_id.strip(), project_name.strip()
        if len(report_id) > 120 or len(rae_id) > 120 or len(project_name) > 500 or (page_number is not None and not 1 <= page_number <= 1_000_000):
            raise HTTPException(400, "Invalid report context.")
        context = {"report_id": report_id or None, "rae_id": rae_id or None,
                   "project_name": project_name or None, "page_number": page_number}
        images = []
        for file in screenshots:
            content = await file.read(MAX_IMAGE + 1)
            mime, extension = validate_image(content)
            images.append((mime, extension, content))
        try:
            ref, duplicate = save_feedback(user, key, category, subject, description, images, context)
        except pymysql.MySQLError:
            raise HTTPException(503, "Feedback could not be saved. Please try again.")
        return JSONResponse({"referenceId": ref, "duplicate": duplicate}, status_code=200 if duplicate else 201)

    return router
