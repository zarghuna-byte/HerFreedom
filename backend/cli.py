"""Command line tools. Run them from the project folder: `.venv/bin/python -m backend.cli --help`."""

import argparse
import getpass
import sys
from typing import NoReturn

from pydantic import TypeAdapter, ValidationError
from sqlalchemy.orm import Session

from backend.config import Settings
from backend.db import Base, make_engine
from backend.schemas.accounts import Email, NewPassword
from backend.services import auth_service


class BadInput(Exception):
    """Shown to the person at the keyboard. Never put a password in it."""


class Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        # The usual message repeats what was typed, and that could be a password.
        self.print_usage(sys.stderr)
        self.exit(2, "Please check the command. The password is never part of it.\n")


def checked(kind: object, value: str, message: str) -> str:
    try:
        return TypeAdapter(kind).validate_python(value)
    except ValidationError:
        raise BadInput(message) from None


def read_password(from_stdin: bool) -> str:
    if from_stdin:
        password = sys.stdin.readline().rstrip("\r\n")
    else:
        password = getpass.getpass("Password (10 to 128 characters): ")
        if getpass.getpass("Same password again: ") != password:
            raise BadInput("The two passwords are not the same. Nothing was changed.")
    return checked(NewPassword, password, "The password must have 10 to 128 characters. Nothing was changed.")


ALREADY_EXISTS = (
    "An account with this email already exists. Nothing was changed.\n"
    "SheRoute does not confirm email addresses, so somebody else may have made it. If you know that it belongs\n"
    "to the right person, run the command again with --promote-existing."
)


def create_moderator(email: str, password_stdin: bool, promote_existing: bool) -> str:
    """Returns what to tell the user."""
    email = checked(Email, email, "This is not a valid email address. Nothing was changed.")
    engine = make_engine(Settings().database_url)
    try:
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            user = auth_service.find_user(db, email)
            if user and not promote_existing:
                raise BadInput(ALREADY_EXISTS)
            if user:
                user.role = "moderator"
                auth_service.end_all_sessions(db, user.id)
                db.commit()
                return "This account is now a moderator. Its password did not change. It must sign in again."
            try:
                password = read_password(password_stdin)
                auth_service.create_user(db, email, password, "Moderator", address="", role="moderator")
            except auth_service.EmailTaken:
                raise BadInput(ALREADY_EXISTS) from None
            db.commit()
            return "The moderator account is ready."
    finally:
        engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = Parser(prog="python -m backend.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    command = commands.add_parser("create-moderator", help="create a moderator account")
    command.add_argument("email")
    command.add_argument(
        "--password-stdin", action="store_true", help="read the password from standard input instead of asking for it"
    )
    command.add_argument(
        "--promote-existing",
        action="store_true",
        help="if the email already has an account, make it a moderator and sign it out everywhere",
    )
    options = parser.parse_args(argv)
    try:
        print(create_moderator(options.email, options.password_stdin, options.promote_existing))
    except BadInput as problem:
        print(problem, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
