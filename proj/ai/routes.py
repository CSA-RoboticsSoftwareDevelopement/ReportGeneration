
from __future__ import annotations

import json
import logging

from fastapi import (
    APIRouter,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
)
from fastapi.responses import JSONResponse

from .image_processor import prepare_image, MAX_IMAGE_BYTES
from .ollama_service import analyse_image
from .validation_service import validate_model_result


logger = logging.getLogger(__name__)


def create_router(require_user, require_csrf) -> APIRouter:
    router = APIRouter(
        prefix="/api/ai",
        tags=["AI suggestions"],
    )

    @router.post("/suggestions")
    async def suggestions(
        request: Request,
        image: UploadFile = File(...),
        report_id: str = Form(""),
        section_id: str = Form(...),
        image_id: str = Form(...),
        section_context: str = Form(""),
    ):
        # --------------------------------------------------
        # 1. Authentication and CSRF validation
        # --------------------------------------------------
        require_user(request)
        require_csrf(request)

        # --------------------------------------------------
        # 2. Validate request fields
        # --------------------------------------------------
        section_id = (section_id or "").strip()
        image_id = (image_id or "").strip()
        report_id = (report_id or "").strip()

        if not section_id or not image_id:
            raise HTTPException(
                status_code=400,
                detail="A report section and image are required for AI suggestions.",
            )

        if not image or not image.filename:
            raise HTTPException(
                status_code=400,
                detail="Please upload an image before requesting suggestions.",
            )

        try:
            # --------------------------------------------------
            # 3. Read uploaded image with a size limit
            # --------------------------------------------------
            data = await image.read(MAX_IMAGE_BYTES + 1)

            if not data:
                raise HTTPException(
                    status_code=400,
                    detail="The uploaded image is empty.",
                )

            if len(data) > MAX_IMAGE_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail="Images for AI suggestions must be 10 MB or smaller.",
                )

            # --------------------------------------------------
            # 4. Validate and prepare image
            # --------------------------------------------------
            payload = prepare_image(data)

            # --------------------------------------------------
            # 5. Parse section context
            # --------------------------------------------------
            try:
                if section_context.strip().startswith("{"):
                    context = json.loads(section_context)
                else:
                    context = section_context

            except json.JSONDecodeError:
                logger.warning(
                    "Invalid section_context JSON for image_id=%s",
                    image_id,
                )
                context = section_context

            if isinstance(context, dict):
                context_text = json.dumps(
                    context,
                    ensure_ascii=False,
                )
            else:
                context_text = str(context or "")

            # --------------------------------------------------
            # 6. Run local vision model through Ollama
            # --------------------------------------------------
            logger.info(
                "Starting AI image analysis: report_id=%s section_id=%s image_id=%s",
                report_id,
                section_id,
                image_id,
            )

            raw, model = analyse_image(
                payload,
                section_id,
                context_text,
            )

            # --------------------------------------------------
            # 7. Validate model output
            # --------------------------------------------------
            result = validate_model_result(
                raw,
                image_id=image_id,
                section_id=section_id,
                model=model,
            )

            logger.info(
                "AI image analysis completed: image_id=%s model=%s",
                image_id,
                model,
            )

            # --------------------------------------------------
            # 8. Return suggestions to frontend
            # --------------------------------------------------
            return JSONResponse(
                content=result.model_dump(),
                status_code=200,
            )

        except HTTPException as exc:
            # Preserve the actual HTTP status and error message.
            logger.warning(
                "AI suggestion request failed: status=%s image_id=%s detail=%s",
                exc.status_code,
                image_id,
                exc.detail,
            )
            raise

        except ValueError as exc:
            logger.exception(
                "AI suggestion validation failed for image_id=%s",
                image_id,
            )
            raise HTTPException(
                status_code=502,
                detail=str(exc),
            ) from exc

        except Exception as exc:
            logger.exception(
                "Unexpected AI suggestion failure: report_id=%s section_id=%s image_id=%s",
                report_id,
                section_id,
                image_id,
            )

            raise HTTPException(
                status_code=502,
                detail=(
                    "AI suggestions could not be generated. "
                    "Check the FastAPI terminal logs and confirm that "
                    "Ollama and the configured vision model are available."
                ),
            ) from exc

        finally:
            if image:
                await image.close()

    return router
