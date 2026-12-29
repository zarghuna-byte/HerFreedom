"""The people a user trusts. SheRoute writes to one only when she asks for an overdue email on a trip."""

from fastapi import APIRouter
from sqlalchemy.orm import Session

from backend.api.deps import CurrentUser, Database
from backend.api.errors import BY_STATUS, ApiError
from backend.database.trips import Contact
from backend.database.users import User
from backend.schemas.trips import ContactIn, ContactOut
from backend.services import trip_service

router = APIRouter(prefix="/api/contacts", tags=["contacts"])


def checked_phone(typed: str | None) -> str | None:
    if typed is None or not typed.strip():
        return None
    phone = trip_service.to_e164(typed)
    if phone is None:
        raise ApiError(
            422,
            "invalid_input",
            "Please check the phone number. Type it like 07700 900123, or start with + and the country code.",
        )
    return phone


def contact_to_change(db: Session, user: User, contact_id: str) -> Contact:
    trip_service.begin_change(db, user.id)
    contact = trip_service.find_contact(db, user.id, contact_id)
    if contact is None:
        raise ApiError(404, *BY_STATUS[404])
    return contact


@router.get("")
def list_contacts(user: CurrentUser, db: Database) -> list[ContactOut]:
    return [ContactOut.model_validate(contact) for contact in trip_service.list_contacts(db, user.id)]


@router.post("", status_code=201)
def add_contact(body: ContactIn, user: CurrentUser, db: Database) -> ContactOut:
    trip_service.begin_change(db, user.id)
    contact = Contact(user_id=user.id, name=body.name, phone=checked_phone(body.phone), email=body.email)
    db.add(contact)
    db.flush()
    added = ContactOut.model_validate(contact)
    db.commit()
    return added


@router.put("/{contact_id}")
def change_contact(contact_id: str, body: ContactIn, user: CurrentUser, db: Database) -> ContactOut:
    contact = contact_to_change(db, user, contact_id)
    contact.name = body.name
    contact.phone = checked_phone(body.phone)
    contact.email = body.email
    changed = ContactOut.model_validate(contact)
    db.commit()
    return changed


@router.delete("/{contact_id}", status_code=204)
def delete_contact(contact_id: str, user: CurrentUser, db: Database) -> None:
    trip_service.delete_contact(db, contact_to_change(db, user, contact_id))
    db.commit()
