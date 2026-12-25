"""The signed-in user's preferences, password, data export and account deletion."""

from typing import Any

from fastapi import APIRouter, Request, Response

from backend.api.auth import open_session, remove_session_cookie
from backend.api.deps import CurrentUser, Database, Now, check_password, client_address
from backend.api.errors import ApiError
from backend.schemas.accounts import Account, PasswordChange, PasswordCheck, Preferences
from backend.services import auth_service

router = APIRouter(prefix="/api/account", tags=["account"])


@router.patch("/preferences")
def change_preferences(body: Preferences, user: CurrentUser, db: Database) -> Account:
    auth_service.save_preferences(db, user, body)
    account = Account.model_validate(user)
    db.commit()
    return account


@router.post("/password", status_code=204)
def change_password(
    body: PasswordChange, request: Request, response: Response, user: CurrentUser, db: Database, now: Now
) -> None:
    """Signs out every other device. This one gets a new session."""
    if not check_password(request, db, user.email, user, body.current_password):
        raise ApiError(403, "not_allowed", "The current password is not right. Your password was not changed.")
    auth_service.change_password(db, user, body.new_password, client_address(request))
    open_session(request, response, db, user, now)


@router.get("/export")
def export(user: CurrentUser, db: Database) -> dict[str, Any]:
    return auth_service.export_account(db, user.id)


@router.delete("", status_code=204)
def delete_account(
    body: PasswordCheck, request: Request, response: Response, user: CurrentUser, db: Database
) -> None:
    if not check_password(request, db, user.email, user, body.password):
        raise ApiError(403, "not_allowed", "That password is not right. Your account was not deleted.")
    auth_service.erase_account(db, user.id)
    db.commit()
    remove_session_cookie(request, response)
