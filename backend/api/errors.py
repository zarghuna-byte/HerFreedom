"""One shape for every error: {"detail": {"code": ..., "message": ...}}."""

from collections.abc import Mapping

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from backend.api.security_headers import security_headers
from backend.services.auth_service import AccountChanged, TooBusy

INVALID_INPUT = ("invalid_input", "Some of the information is missing or not valid. Please check it and try again.")
SERVER_ERROR = ("server_error", "Something went wrong on our side. Please try again in a few minutes.")
BY_STATUS = {
    401: ("sign_in_required", "Please sign in first."),
    403: ("not_allowed", "You do not have access to this."),
    404: ("not_found", "We could not find what you asked for."),
    429: ("rate_limited", "Too many tries in a short time. Please wait a little and try again."),
}


class ApiError(HTTPException):
    """Raise this in endpoints. The message is shown to the user, so keep it plain."""

    def __init__(self, status_code: int, code: str, message: str, headers: Mapping[str, str] | None = None):
        super().__init__(status_code, message, headers)
        self.code = code


def error_response(
    status_code: int, code: str, message: str, headers: Mapping[str, str] | None = None
) -> JSONResponse:
    return JSONResponse({"detail": {"code": code, "message": message}}, status_code, headers)


async def handle_http_error(request: Request, error: HTTPException) -> JSONResponse:
    if isinstance(error, ApiError):
        code, message = error.code, error.detail
    else:
        # Raised by the framework, with wording that is not meant for users.
        default = SERVER_ERROR if error.status_code >= 500 else INVALID_INPUT
        code, message = BY_STATUS.get(error.status_code, default)
    return error_response(error.status_code, code, message, error.headers)


async def handle_invalid_input(request: Request, error: RequestValidationError) -> JSONResponse:
    return error_response(422, *INVALID_INPUT)


async def handle_too_busy(request: Request, error: TooBusy) -> JSONResponse:
    return error_response(429, *BY_STATUS[429])


async def handle_account_changed(request: Request, error: AccountChanged) -> JSONResponse:
    return error_response(401, *BY_STATUS[401])


async def handle_crash(request: Request, error: Exception) -> JSONResponse:
    # Crashes are answered outside the middleware, so the headers are added here.
    headers = security_headers(request.app.state.settings.tile_host) | {"Cache-Control": "no-store"}
    return error_response(500, *SERVER_ERROR, headers)


def add_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(HTTPException, handle_http_error)
    app.add_exception_handler(RequestValidationError, handle_invalid_input)
    app.add_exception_handler(TooBusy, handle_too_busy)
    app.add_exception_handler(AccountChanged, handle_account_changed)
    app.add_exception_handler(Exception, handle_crash)
