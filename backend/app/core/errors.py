"""Errors services raise, and the handler that turns them into HTTP responses."""

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse


class AppError(Exception):
    status_code = 500

    def __init__(self, detail: str) -> None:
        self.detail = detail
        super().__init__(detail)


class BadRequest(AppError):
    status_code = 400


class Forbidden(AppError):
    status_code = 403


class NotFound(AppError):
    status_code = 404


class TooLarge(AppError):
    status_code = 413


class InvalidInput(AppError):
    status_code = 422


class RateLimited(AppError):
    status_code = 429

    def __init__(
        self,
        detail: str,
        *,
        retry_after_seconds: int | None = None,
    ) -> None:
        self.retry_after_seconds = retry_after_seconds
        super().__init__(detail)


class UpstreamFailed(AppError):
    status_code = 502


class Unavailable(AppError):
    status_code = 503


def add_app_error_handler(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
        content: dict[str, object] = {"detail": exc.detail}
        headers: dict[str, str] = {"Cache-Control": "no-store"}
        if isinstance(exc, RateLimited):
            content["retry_after_seconds"] = exc.retry_after_seconds
            if exc.retry_after_seconds is not None:
                headers["Retry-After"] = str(exc.retry_after_seconds)
        return JSONResponse(
            status_code=exc.status_code,
            content=content,
            headers=headers,
        )
