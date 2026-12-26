import io
import time
from base64 import urlsafe_b64decode
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, as_completed, wait
from datetime import timedelta
from hashlib import sha256
from itertools import islice
from threading import Barrier, Event, Lock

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
NEW_PASSWORD = "another long password"
COOKIE = "sheroute_session"


def register(client, email=EMAIL, password=PASSWORD, **more):
    return client.post(
        "/api/auth/register", json={"email": email, "password": password, "display_name": "Amina"} | more
    )


def login(client, email=EMAIL, password=PASSWORD):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def change_password(client, current=PASSWORD, new=NEW_PASSWORD):
    return client.post("/api/account/password", json={"current_password": current, "new_password": new})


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


@pytest.mark.parametrize(
    "change",
    [
        {"email": "amina"}, {"email": "a b@example.org"}, {"display_name": "  "},
        {"email": "ami\x00na@example.org"}, {"email": "amina@example.org\x7f"}, {"email": "amina@exa\x85mple.org"},
        {"display_name": "Ami\nna"}, {"display_name": "Ami\x1b[31mna"}, {"display_name": "\x9bAmina"},
    ],
)
def test_register_checks_the_details(client, change):
    response = register(client, **change)
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "invalid_input"


@pytest.mark.parametrize("name", ["آمنہ", "Zoë O'Neil", "نورِ\u200cچشم"])
def test_names_in_other_scripts_are_kept(client, name):
    assert register(client, display_name=name).json()["display_name"] == name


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


# Many passwords at once


class SlowHasher:
    """The real one, but every call waits for `go`. Counts how many calls run at the same time."""

    def __init__(self):
        self.real = auth_service.hasher
        self.go = Event()
        self.running = self.most = 0
        self.lock = Lock()

    def work(self):
        with self.lock:
            self.running += 1
            self.most = max(self.most, self.running)
        assert self.go.wait(20)
        with self.lock:
            self.running -= 1

    def hash(self, password):
        self.work()
        return self.real.hash(password)

    def verify(self, password_hash, password):
        self.work()
        return self.real.verify(password_hash, password)


@pytest.fixture
def slow_hasher(client, monkeypatch):
    """Use it after the accounts of a test are there: call it to make the password work slow."""

    def make_slow():
        hasher = SlowHasher()
        monkeypatch.setattr(auth_service, "hasher", hasher)
        return hasher

    return make_slow


def visitor_from(address, client):
    visitor = TestClient(client.app, client=(address, 50000))
    visitor.portal = client.portal  # one event loop, as in the real server
    return visitor


def test_password_work_is_limited_and_the_rest_of_the_app_goes_on(client, slow_hasher):
    register(client)
    hasher = slow_hasher()
    room = auth_service.HASHES_AT_ONCE + auth_service.HASHES_WAITING

    def send(number):
        # Mostly logins: they use the database first, and there are only 15 connections.
        action = login if number % 5 else register
        # Four from each address, which is as many as one address may have.
        return action(visitor_from(f"198.51.100.{number // 4}", client), email=f"visitor{number}@example.org")

    with ThreadPoolExecutor(room + 1) as pool:
        try:
            requests = [pool.submit(send, number) for number in range(room + 1)]
            # Only one gets an answer now: the one for which there was no room left.
            answered, waiting = wait(requests, timeout=10, return_when=FIRST_COMPLETED)
            assert [request.result().status_code for request in answered] == [429]
            assert answered.pop().result().json()["detail"]["code"] == "rate_limited"
            # Everyone else is still served, also from the database.
            started = time.monotonic()
            for _ in range(5):
                assert client.get("/api/auth/me").status_code == 200
            assert time.monotonic() - started < 2
            assert not any(request.done() for request in waiting)
        finally:
            hasher.go.set()
    assert {request.result().status_code for request in waiting} == {201, 401}
    assert hasher.most == auth_service.HASHES_AT_ONCE == 4


def test_one_visitor_cannot_keep_others_from_signing_in(client, slow_hasher):
    register(client)
    hasher = slow_hasher()

    def send(number):
        # One customer can use every address of her IPv6 network.
        return register(visitor_from(f"2001:db8::{number:x}", client), email=f"visitor{number}@example.org")

    with ThreadPoolExecutor(31) as pool:
        try:
            requests = [pool.submit(send, number) for number in range(30)]
            refused = list(islice(as_completed(requests, timeout=10), 26))
            assert {request.result().status_code for request in refused} == {429}
            sign_in = pool.submit(login, client)
            assert not wait([sign_in], timeout=0.3).done  # it waits for its turn
        finally:
            hasher.go.set()
    assert sign_in.result().status_code == 200
    assert [request.result().status_code for request in requests].count(201) == 4


@pytest.mark.parametrize(
    "action, slow_part",
    [
        (register, "hash"), (login, "verify"), (delete_account, "verify"),
        (change_password, "verify"), (change_password, "hash"),
    ],
)
def test_one_address_has_four_places_for_all_password_work(client, other_client, slow_hasher, action, slow_part):
    register(client)
    register(other_client, email="someone.else@example.org")
    other_client.portal = client.portal
    hasher = slow_hasher()
    if slow_part == "hash":
        hasher.verify = hasher.real.verify
    with ThreadPoolExecutor(6) as pool:
        try:
            four = [pool.submit(action, client) for _ in range(4)]
            deadline = time.monotonic() + 10
            while hasher.running < 4 and time.monotonic() < deadline:
                time.sleep(0.01)
            assert hasher.running == 4
            refused = pool.submit(login, client).result(timeout=10)
            assert refused.status_code == 429
            assert refused.json()["detail"]["code"] == "rate_limited"
            elsewhere = pool.submit(login, other_client, email="someone.else@example.org")
            assert not wait([elsewhere], timeout=0.3).done
        finally:
            hasher.go.set()
    assert elsewhere.result().status_code == 200
    assert 429 not in {request.result().status_code for request in four}


def test_a_place_is_free_again_after_an_error(monkeypatch):
    class BrokenHasher:
        def hash(self, password):
            raise MemoryError

    monkeypatch.setattr(auth_service, "hasher", BrokenHasher())
    for _ in range(5):
        with pytest.raises(MemoryError):
            auth_service.hash_password(PASSWORD, "192.0.2.1")
    assert not auth_service._places  # and the address is forgotten


def test_an_account_cannot_be_made_without_saying_the_address(db):
    # Without it, everybody who registers would share the four places of one address.
    with pytest.raises(TypeError, match="address"):
        auth_service.create_user(db, EMAIL, PASSWORD, "Amina")


def test_a_login_without_a_place_is_not_a_failed_login(client, monkeypatch):
    register(client)
    for _ in range(8):
        assert login(client, password="not the password").status_code == 401
    both_counted = Barrier(2)

    def no_place(*_):
        both_counted.wait(10)
        raise auth_service.TooBusy

    with monkeypatch.context() as busy, ThreadPoolExecutor(2) as pool:
        busy.setattr(auth_service, "password_turn", no_place)
        for _ in range(6):
            replies = [pool.submit(login, client) for _ in range(2)]
            assert [reply.result().status_code for reply in replies] == [429, 429]
    # The 8 wrong passwords still count: two more, and even the right one is refused.
    assert login(client, password="not the password").status_code == 401
    assert login(client, password="not the password").status_code == 401
    assert login(client).status_code == 429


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
    assert response.json() == {"account": user, "trips": [], "contacts": [], "recent_routes": []}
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


# Change the password


def test_changing_the_password_signs_out_every_other_device(client, other_client, db):
    register(client)
    login(other_client)
    old_token = client.cookies[COOKIE]
    response = change_password(client)
    assert response.status_code == 204
    assert "httponly" in response.headers["set-cookie"].lower()
    assert client.get("/api/auth/me").status_code == 200
    assert other_client.get("/api/auth/me").status_code == 401
    assert client.cookies[COOKIE] != old_token
    assert count(db, UserSession) == 1
    assert login(other_client).status_code == 401
    assert login(other_client, password=NEW_PASSWORD).status_code == 200


def test_changing_the_password_needs_the_current_one(client, other_client):
    register(client)
    login(other_client)
    response = change_password(client, current="not the password")
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "not_allowed"
    assert "current password" in response.json()["detail"]["message"]
    assert client.get("/api/auth/me").status_code == other_client.get("/api/auth/me").status_code == 200
    assert login(client).status_code == 200


@pytest.mark.parametrize("length", [9, 129])
def test_the_new_password_has_the_same_length_rule(client, length):
    register(client)
    assert change_password(client, new="x" * length).status_code == 422
    assert login(client).status_code == 200


def test_password_guesses_on_the_change_page_are_limited_too(client):
    register(client)
    for _ in range(10):
        assert change_password(client, current="not the password").status_code == 403
    assert change_password(client).status_code == 429
    assert login(client).status_code == 429


@pytest.mark.parametrize("late_action", [login, change_password])
def test_the_old_password_cannot_win_a_race(client, other_client, db, monkeypatch, late_action):
    """Someone uses the old password, and the owner changes it while that is being checked."""
    register(client)
    login(other_client)

    class Hasher:
        def hash(self, password):
            return real_hasher.hash(password)

        def verify(self, password_hash, password):
            real_hasher.verify(password_hash, password)
            monkeypatch.setattr(auth_service, "hasher", real_hasher)
            assert change_password(client, new="chosen by the owner").status_code == 204

    real_hasher = auth_service.hasher
    monkeypatch.setattr(auth_service, "hasher", Hasher())
    assert late_action(other_client).status_code == 401
    assert other_client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me").status_code == 200
    assert count(db, UserSession) == 1
    assert login(client, password="chosen by the owner").status_code == 200


def test_a_password_that_changed_in_between_is_not_replaced(client, db):
    register(client)
    user = db.scalar(select(User))
    db.close()
    change_password(client)
    with pytest.raises(auth_service.AccountChanged):
        auth_service.change_password(db, user, "from the old password", "")
    assert count(db, UserSession) == 1
    assert login(client, password=NEW_PASSWORD).status_code == 200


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


def test_create_moderator_does_not_touch_an_existing_account(client, run_cli):
    register(client)
    code, printed = run_cli("create-moderator", EMAIL.upper(), "--password-stdin", stdin=f"{NEW_PASSWORD}\n")
    assert code == 1
    assert "--promote-existing" in printed
    assert NEW_PASSWORD not in printed
    assert client.get("/api/auth/me").json()["role"] == "user"
    assert login(client, password=NEW_PASSWORD).status_code == 401


def test_create_moderator_sees_an_account_made_while_it_asks_for_the_password(client, run_cli, monkeypatch):
    def slow_typing(prompt):
        register(client)
        return NEW_PASSWORD

    monkeypatch.setattr("getpass.getpass", slow_typing)
    code, printed = run_cli("create-moderator", EMAIL)
    assert code == 1
    assert "--promote-existing" in printed
    assert client.get("/api/auth/me").json()["role"] == "user"


def test_promoting_an_account_ends_its_sessions_and_keeps_its_password(client, run_cli):
    register(client)
    assert run_cli("create-moderator", EMAIL.upper(), "--promote-existing")[0] == 0
    assert client.get("/api/auth/me").status_code == 401
    assert login(client).json()["role"] == "moderator"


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
