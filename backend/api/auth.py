"""Register, sign in, sign out, and who is signed in."""

from datetime import datetime
from urllib.parse import urlsplit

from fastapi import APIRouter, Request, Response
from sqlalchemy.orm import Session

from backend.api.deps import SESSION_COOKIE, CurrentUser, Database, Now, check_password, client_address
from backend.api.errors import ApiError
from backend.database.users import User
from backend.schemas.accounts import Account, Registration, SignIn
from backend.services import auth_service

router = APIRouter(prefix="/api/auth", tags=["auth"])


def cookie_rules(request: Request) -> dict[str, object]:
    # A proxy may talk plain http to this app while the browser uses https. The browser's own
    # Origin header shows that. Plain http is left for http://localhost.
    schemes = {request.url.scheme, urlsplit(request.headers.get("origin", "")).scheme}
    return {"httponly": True, "samesite": "lax", "secure": "https" in schemes}


def open_session(request: Request, response: Response, db: Session, user: User, now: datetime) -> Account:
    """Sign the user in with a new token. The one this browser had stops working."""
    if old_token := request.cookies.get(SESSION_COOKIE):
        auth_service.end_session(db, old_token)
    token = auth_service.start_session(db, user, now)
    account = Account.model_validate(user)
    db.commit()
    max_age = int(auth_service.SESSION_LENGTH.total_seconds())
    response.set_cookie(SESSION_COOKIE, token, max_age=max_age, **cookie_rules(request))
    return account


def remove_session_cookie(request: Request, response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, **cookie_rules(request))


@router.post("/register", status_code=201)
def register(body: Registration, request: Request, response: Response, db: Database, now: Now) -> Account:
    try:
        user = auth_service.create_user(
            db, body.email, body.password, body.display_name, address=client_address(request)
        )
    except auth_service.EmailTaken:
        raise ApiError(
            409,
            "invalid_input",
            "We could not create an account with these details. If you already have an account, please sign in.",
        ) from None
    return open_session(request, response, db, user, now)


@router.post("/login")
def login(body: SignIn, request: Request, response: Response, db: Database, now: Now) -> Account:
    user = auth_service.find_user(db, body.email)
    if not check_password(request, db, body.email, user, body.password):
        raise ApiError(
            401, "sign_in_required", "The email or password is not right. Please check both and try again."
        )
    return open_session(request, response, db, user, now)


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Database) -> None:
    if token := request.cookies.get(SESSION_COOKIE):
        auth_service.end_session(db, token)
        db.commit()
    remove_session_cookie(request, response)


@router.get("/me")
def me(user: CurrentUser) -> Account:
    return Account.model_validate(user)
