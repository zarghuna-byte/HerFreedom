import io
from base64 import urlsafe_b64decode
from datetime import timedelta
from hashlib import sha256

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text

from backend import cli
from backend.database.users import User, UserSession
from backend.schemas.accounts import Preferences
from backend.services import auth_service
from backend.tests.conftest import TEST_SECRET

EMAIL = "amina@example.org"
PASSWORD = "a long test password"
COOKIE = "sheroute_session"


def register(client, email=EMAIL, password=PASSWORD, **more):
    return client.post(
        "/api/auth/register", json={"email": email, "password": password, "display_name": "Amina"} | more
    )


def login(client, email=EMAIL, password=PASSWORD):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def delete_account(client, password=PASSWORD):
    return client.request("DELETE", "/api/account", json={"password": password})


def count(db, table) -> int:
    db.rollback()  # see what the app has saved since the last look
    return db.scalar(select(func.count()).select_from(table))


@pytest.fixture
def other_client(app, client):
    """The same app, seen from another address and another browser."""
    return TestClient(app, client=("198.51.100.7", 50000))


# Register, sign in, sign out


def test_register_then_me_returns_the_user(client):
    response = register(client)
    assert response.status_code == 201
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json() == response.json()
    assert set(me.json()) == {"id", "email", "display_name", "role", "route_history"}
    assert me.json() | {"id": ""} == {
        "id": "", "email": EMAIL, "display_name": "Amina", "role": "user", "route_history": False,
    }


def test_a_guest_has_no_account(client):
    response = client.get("/api/auth/me")
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "sign_in_required"


def test_nobody_can_choose_her_own_role(client):
    assert register(client, role="moderator", route_history=True).json()["role"] == "user"


def test_register_refuses_an_email_that_is_taken(client, db):
    register(client)
    response = register(client, email=f"  {EMAIL.upper()} ")
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "invalid_input"
    assert count(db, User) == 1


@pytest.mark.parametrize("length, status", [(9, 422), (10, 201), (128, 201), (129, 422)])
def test_password_length(client, length, status):
    assert register(client, password="x" * length).status_code == status


@pytest.mark.parametrize("change", [{"email": "amina"}, {"email": "a b@example.org"}, {"display_name": "  "}])
def test_register_checks_the_details(client, change):
    response = register(client, **change)
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "invalid_input"


def test_login_ignores_case_and_spaces_in_the_email(client, other_client):
    register(client, email=" Amina@Example.ORG ")
    response = login(other_client, email="AMINA@example.org  ")
    assert response.status_code == 200
    assert response.json()["email"] == EMAIL
    assert other_client.get("/api/auth/me").json() == response.json()


def test_wrong_password_and_unknown_email_get_the_same_reply(client, other_client):
    register(client)
    wrong_password = login(other_client, password="not the password")
    unknown_email = login(other_client, email="nobody@example.org")
    assert wrong_password.status_code == unknown_email.status_code == 401
    assert wrong_password.json() == unknown_email.json()
    assert "set-cookie" not in wrong_password.headers


def test_an_unknown_email_takes_the_same_work_as_a_wrong_password(client, monkeypatch):
    register(client)
    checked = []

    class Hasher:
        def verify(self, password_hash, password):
            checked.append(password_hash)
            return real_hasher.verify(password_hash, password)

    real_hasher = auth_service.hasher
    monkeypatch.setattr(auth_service, "hasher", Hasher())
    login(client, password="not the password")
    login(client, email="nobody@example.org")
    wrong_password, unknown_email = checked
    assert wrong_password != unknown_email
    # The part before the salt names the method and its cost.
    assert wrong_password.split("$")[:4] == unknown_email.split("$")[:4]


def test_passwords_are_stored_as_argon2id(client, db):
    register(client)
    stored = db.scalar(select(User.password_hash))
    assert stored.startswith("$argon2id$")
    assert PASSWORD not in stored


# Sessions


def test_session_cookie(client):
    cookie = register(client).headers["set-cookie"]
    parts = {part.strip().lower() for part in cookie.split(";")[1:]}
    assert parts == {"httponly", "samesite=lax", "path=/", "max-age=604800"}


def test_session_cookie_is_secure_over_https(app, client):
    https_client = TestClient(app, base_url="https://sheroute.example")
    assert "; Secure" in register(https_client).headers["set-cookie"]


def test_session_cookie_is_secure_behind_an_https_proxy(client):
    # The proxy talks plain http to the app, and the browser still names the https address.
    client.app.state.settings.allowed_origins.append("https://sheroute.example")
    client.headers["Origin"] = "https://sheroute.example"
    assert "; Secure" in register(client).headers["set-cookie"]


def test_session_token_is_random_and_stored_hashed(client, db):
    register(client)
    token = client.cookies[COOKIE]
    assert len(urlsafe_b64decode(token + "=")) == 32
    assert db.scalars(select(UserSession.token_hash)).all() == [sha256(token.encode()).hexdigest()]


def test_session_ends_after_seven_days(client, clock):
    register(client)
    clock.now += timedelta(days=7, seconds=-1)
    assert client.get("/api/auth/me").status_code == 200
    clock.now += timedelta(seconds=1)
    assert client.get("/api/auth/me").status_code == 401


def test_login_removes_sessions_that_have_ended(client, other_client, clock, db):
    register(client)
    clock.now += timedelta(days=7)
    login(other_client)
    assert count(db, UserSession) == 1


def test_login_replaces_the_session(client, other_client):
    register(client)
    login(other_client)
    old_token = client.cookies[COOKIE]
    login(client)
    assert client.cookies[COOKIE] != old_token
    assert client.get("/api/auth/me").status_code == 200
    assert other_client.get("/api/auth/me").status_code == 200  # her other device stays signed in
    client.cookies.clear()
    client.cookies[COOKIE] = old_token
    assert client.get("/api/auth/me").status_code == 401


def test_logout_ends_the_session_on_the_server(client, db):
    register(client)
    token = client.cookies[COOKIE]
    assert client.post("/api/auth/logout").status_code == 204
    assert COOKIE not in client.cookies
    assert count(db, UserSession) == 0
    client.cookies[COOKIE] = token
    assert client.get("/api/auth/me").status_code == 401


def test_logout_works_without_a_session(client):
    assert client.post("/api/auth/logout").status_code == 204


# Too many wrong passwords


def test_the_eleventh_failed_login_is_refused_for_that_address_only(client, other_client):
    register(client)
    for _ in range(10):
        assert login(client, password="not the password").status_code == 401
    refused = login(client, password="not the password")
    assert refused.status_code == 429
    assert refused.json()["detail"]["code"] == "rate_limited"
    # The right password must not get through either, or the guessing could go on.
    assert login(client).status_code == 429
    assert login(client, email="someone.else@example.org").status_code == 401
    assert login(other_client).status_code == 200


def test_only_failed_logins_count(client):
    register(client)
    for _ in range(12):
        assert login(client).status_code == 200
    for _ in range(9):
        login(client, password="not the password")
    assert login(client).status_code == 200
    assert login(client, password="not the password").status_code == 401


def test_the_limiter_keeps_no_email_or_address(client):
    login(client)
    [key] = client.app.state.login_limiter._hits
    assert len(key) == 64
    assert key != sha256(f"testclient\n{EMAIL}".encode()).hexdigest()


# Preferences


@pytest.fixture
def hooks(monkeypatch):
    """Hooks that a test registers are gone after it."""
    for name in ("_exports", "_erasers", "_preference_hooks"):
        monkeypatch.setattr(auth_service, name, getattr(auth_service, name).copy())


@pytest.fixture
def notes(client, db):
    """A table of a later feature, with one row for each of two people."""
    db.execute(text("create table notes (owner text)"))
    db.execute(text("insert into notes values ('her'), ('someone else')"))
    db.commit()

    def left() -> list[str]:
        db.rollback()
        return list(db.scalars(text("select owner from notes order by owner")))

    return left


def remove_her_note(db, *_):
    db.execute(text("delete from notes where owner = 'her'"))


def fail(*_):
    raise RuntimeError("a hook failed")


def test_route_history_can_be_turned_on_and_off(client):
    register(client)
    for value in (True, False):
        response = client.patch("/api/account/preferences", json={"route_history": value})
        assert response.status_code == 200
        assert response.json()["route_history"] is value
        assert client.get("/api/auth/me").json()["route_history"] is value


def test_preference_hooks_get_the_new_preferences(client, hooks):
    calls = []

    def hook(db, user_id, preferences):
        calls.append((db.get(User, user_id).email, preferences))

    auth_service.on_preference_change(hook)
    auth_service.on_preference_change(hook)
    register(client)
    client.patch("/api/account/preferences", json={"route_history": True})
    assert calls == [(EMAIL, Preferences(route_history=True))]


def test_a_failing_preference_hook_changes_nothing(app, client, hooks, notes):
    register(client)
    auth_service.on_preference_change(remove_her_note)
    auth_service.on_preference_change(fail)
    careful_client = TestClient(app, raise_server_exceptions=False, cookies=client.cookies)
    assert careful_client.patch("/api/account/preferences", json={"route_history": True}).status_code == 500
    assert client.get("/api/auth/me").json()["route_history"] is False
    assert notes() == ["her", "someone else"]


# Export


def test_export_has_the_account_and_no_password_hash(client, db):
    user = register(client).json()
    response = client.get("/api/account/export")
    assert response.status_code == 200
    assert response.json() == {"account": user, "trips": [], "contacts": []}
    assert db.scalar(select(User.password_hash)) not in response.text
    assert "password" not in response.text
    assert "argon2" not in response.text


def test_export_hooks_add_their_part(client, hooks):
    def export_notes(db, user_id):
        return [db.get(User, user_id).email]

    auth_service.register_export("notes", export_notes)
    auth_service.register_export("notes", export_notes)
    register(client)
    assert client.get("/api/account/export").json()["notes"] == [EMAIL]


@pytest.mark.parametrize("name", ["account", "notes"])
def test_two_exports_cannot_share_a_name(hooks, name):
    # One of them would be missing from the export, and nobody would notice.
    with pytest.raises(ValueError, match=name):
        auth_service.register_export(name, remove_her_note)
        auth_service.register_export(name, fail)


# Delete


def test_deleting_the_account_needs_the_password(client, db):
    register(client)
    response = delete_account(client, password="not the password")
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "not_allowed"
    assert client.request("DELETE", "/api/account").status_code == 422
    assert client.get("/api/auth/me").status_code == 200
    assert count(db, User) == 1


def test_deleting_the_account_removes_user_and_sessions(client, other_client, db):
    register(client)
    login(other_client)
    TestClient(client.app).post(
        "/api/auth/register", json={"email": "b@example.org", "password": PASSWORD, "display_name": "B"}
    )
    assert count(db, UserSession) == 3
    assert delete_account(client).status_code == 204
    assert COOKIE not in client.cookies
    assert other_client.get("/api/auth/me").status_code == 401
    assert login(client).status_code == 401
    db.rollback()
    assert db.scalars(select(User.email)).all() == ["b@example.org"]
    assert count(db, UserSession) == 1


def test_password_guesses_on_the_delete_page_are_limited_too(client):
    register(client)
    for _ in range(10):
        assert delete_account(client, password="not the password").status_code == 403
    assert delete_account(client).status_code == 429
    assert login(client).status_code == 429


def test_erase_hooks_run_once_and_before_the_user_is_gone(client, hooks):
    calls = []

    def hook(db, user_id):
        calls.append(db.get(User, user_id).email)

    auth_service.register_erase(hook)
    auth_service.register_erase(hook)
    register(client)
    assert delete_account(client).status_code == 204
    assert calls == [EMAIL]


def test_a_failing_erase_hook_leaves_nothing_half_deleted(app, client, db, hooks, notes):
    register(client)
    auth_service.register_erase(remove_her_note)
    auth_service.register_erase(fail)
    careful_client = TestClient(app, raise_server_exceptions=False, cookies=client.cookies)
    assert delete_account(careful_client).status_code == 500
    assert notes() == ["her", "someone else"]
    assert client.get("/api/auth/me").status_code == 200
    assert count(db, UserSession) == 1


# Command line


@pytest.fixture
def run_cli(client, settings, monkeypatch, capsys):
    """Run the command on the test database. Gives the exit code and everything it printed."""
    monkeypatch.setenv("SHEROUTE_SECRET_KEY", TEST_SECRET)
    monkeypatch.setenv("SHEROUTE_DATABASE_URL", settings.database_url)

    def run(*args: str, stdin: str = "") -> tuple[int, str]:
        monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
        code = cli.main(list(args))
        printed = capsys.readouterr()
        return code, printed.out + printed.err

    return run


def test_create_moderator_makes_a_new_account(client, run_cli):
    code, printed = run_cli("create-moderator", " Mod@Example.org", "--password-stdin", stdin=f"{PASSWORD}\n")
    assert code == 0
    assert PASSWORD not in printed
    assert login(client, email="mod@example.org").json()["role"] == "moderator"


def test_create_moderator_promotes_an_account_and_keeps_its_password(client, run_cli):
    register(client)
    code, printed = run_cli("create-moderator", EMAIL.upper(), "--password-stdin", stdin="another long password\n")
    assert code == 0
    assert "another long password" not in printed
    assert client.get("/api/auth/me").json()["role"] == "moderator"
    assert login(client, password="another long password").status_code == 401
    assert login(client).status_code == 200


def test_create_moderator_asks_for_the_password_twice(client, run_cli, monkeypatch):
    answers = iter([PASSWORD, "something different", PASSWORD, PASSWORD])
    monkeypatch.setattr("getpass.getpass", lambda prompt: next(answers))
    code, printed = run_cli("create-moderator", EMAIL)
    assert code == 1
    assert PASSWORD not in printed and "something different" not in printed
    assert login(client).status_code == 401
    assert run_cli("create-moderator", EMAIL)[0] == 0
    assert login(client).json()["role"] == "moderator"


@pytest.mark.parametrize("email, password", [("not-an-email", PASSWORD), (EMAIL, "too-short")])
def test_create_moderator_refuses_bad_details(client, db, run_cli, email, password):
    code, printed = run_cli("create-moderator", email, "--password-stdin", stdin=password)
    assert code == 1
    assert printed.strip()
    assert "Traceback" not in printed
    assert password not in printed
    assert count(db, User) == 0


@pytest.mark.parametrize("typed", [PASSWORD, f"--password={PASSWORD}", f"--password-stdin={PASSWORD}"])
def test_a_password_typed_as_an_argument_is_refused_and_not_repeated(run_cli, capsys, typed):
    with pytest.raises(SystemExit) as stopped:
        run_cli("create-moderator", EMAIL, typed)
    assert stopped.value.code == 2
    printed = capsys.readouterr()
    assert "create-moderator" in printed.err
    assert PASSWORD not in printed.out + printed.err
