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


def create_moderator(email: str, password_stdin: bool) -> str:
    """Creates the account, or promotes it if there is one. Returns what to tell the user."""
    email = checked(Email, email, "This is not a valid email address. Nothing was changed.")
    engine = make_engine(Settings().database_url)
    try:
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            user = auth_service.find_user(db, email)
            if user:
                user.role = "moderator"
                db.commit()
                return (
                    "This account already existed. It is now a moderator, and its password did not change.\n"
                    "SheRoute does not confirm email addresses, so make sure the account belongs to the right person."
                )
            auth_service.create_user(db, email, read_password(password_stdin), "Moderator", role="moderator")
            db.commit()
            return "The moderator account is ready."
    finally:
        engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = Parser(prog="python -m backend.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    command = commands.add_parser(
        "create-moderator", help="create a moderator account, or make an existing account a moderator"
    )
    command.add_argument("email")
    command.add_argument(
        "--password-stdin", action="store_true", help="read the password from standard input instead of asking for it"
    )
    options = parser.parse_args(argv)
    try:
        print(create_moderator(options.email, options.password_stdin))
    except BadInput as problem:
        print(problem, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
