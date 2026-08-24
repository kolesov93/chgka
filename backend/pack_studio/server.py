"""Loopback-only HTTP application for Pack Studio."""

from __future__ import annotations

import secrets
from pathlib import Path

from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .project import PackStudioError, PackStudioProject


STATIC_DIR = Path(__file__).with_name("static")


class DecisionRequest(BaseModel):
    choice: str


def valid_session_token(
    expected: str,
    *,
    query: str | None,
    header: str | None,
) -> bool:
    supplied = header or query or ""
    return secrets.compare_digest(supplied, expected)


def create_app(project: PackStudioProject) -> FastAPI:
    app = FastAPI(title="CHGKA Pack Studio", docs_url=None, redoc_url=None)
    app.state.project = project

    def require_token(
        token: str | None = Query(default=None),
        x_pack_studio_token: str | None = Header(default=None),
    ) -> None:
        if not valid_session_token(
            project.session_token,
            query=token,
            header=x_pack_studio_token,
        ):
            raise PackStudioError(
                "Недействительная локальная сессия Pack Studio"
            )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' data:; "
            "style-src 'self'; script-src 'self'; connect-src 'self'"
        )
        return response

    @app.exception_handler(PackStudioError)
    async def pack_studio_error(_request: Request, error: PackStudioError):
        return JSONResponse(status_code=400, content={"detail": str(error)})

    @app.get("/")
    async def index() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html", media_type="text/html")

    @app.get("/api/project")
    async def project_state(_authorized: None = Depends(require_token)) -> dict:
        return project.summary()

    @app.get("/api/assets/{asset_id}/{variant}")
    async def image_variant(
        asset_id: str,
        variant: str,
        _authorized: None = Depends(require_token),
    ) -> FileResponse:
        return FileResponse(project.variant_path(asset_id, variant))

    @app.get("/api/assets/{asset_id}/{variant}/diff")
    async def image_diff(
        asset_id: str,
        variant: str,
        _authorized: None = Depends(require_token),
    ) -> FileResponse:
        return FileResponse(project.diff_path(asset_id, variant), media_type="image/png")

    @app.post("/api/assets/{asset_id}/decision")
    async def save_decision(
        asset_id: str,
        body: DecisionRequest,
        _authorized: None = Depends(require_token),
    ) -> dict:
        return project.set_decision(asset_id, body.choice)

    @app.post("/api/build")
    async def build(_authorized: None = Depends(require_token)) -> dict:
        return project.build()

    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
    return app
