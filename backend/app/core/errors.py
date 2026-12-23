"""Errors services raise; ``app.main`` turns them into HTTP responses."""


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


class UpstreamFailed(AppError):
    status_code = 502


class Unavailable(AppError):
    status_code = 503
