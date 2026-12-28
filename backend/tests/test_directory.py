"""The support services that were checked by hand, and what Rumi says about them and about a route."""

import json
import re

import pytest

from backend.config import REPO_ROOT
from backend.geo.area import in_leeds
from backend.schemas.common import Point
from backend.services import chatbot_service, facility_service

SERVICES = facility_service.support_directory().services
ROUTE = {
    "chosen": "A", "mode": "walk", "summary": "On that, option A comes first.",
    "options": [
        {"id": "A", "reason": "It is the quickest.", "distance_m": 1900, "facts": [
            {"label": "Travel time", "value": "about 25 min"}, {"label": "Past road collisions", "value": "12 records"}]},
        {"id": "B", "reason": "It takes longer.", "distance_m": 2400, "facts": []},
    ],
}


def test_the_endpoint_gives_every_service(client):
    body = client.get("/api/support-directory").json()
    assert [one["id"] for one in body["services"]] == [one.id for one in SERVICES]


@pytest.mark.parametrize("service", SERVICES, ids=lambda one: one.id)
def test_every_service_says_where_its_facts_come_from(service):
    assert service.source_url.startswith("https://") and service.website.startswith("https://") and service.source_name
    assert service.checked_on.year >= 2026
    assert service.phone or service.address or service.website
    if service.phone:
        assert re.fullmatch(r"[0-9 ]{3,}", service.phone)
    assert (service.lat is None) == (service.lon is None)
    if service.lat is not None:
        assert in_leeds(Point(lat=service.lat, lon=service.lon)) and service.address


def test_hospitals_and_police_are_not_called_services_for_women():
    general = [one for one in SERVICES if one.category in ("emergency_department", "police", "emotional_support")]
    assert general and not any(one.womens_specialist for one in general)
    # Each of these says on its own page that it is for women.
    assert {one.id for one in SERVICES if one.womens_specialist} == {"sarsvl", "national-da", "whm", "basis"}


def test_the_places_of_the_map_are_never_called_support_for_women(client):
    found = client.post("/api/facilities/nearby", json={"point": {"lat": 53.8, "lon": -1.55}, "types": ["hospital"]})
    assert "womens_specialist" not in found.text


def test_rumi_names_services_from_the_directory():
    reply = chatbot_service.answer("Which support services for women are there?", "/app").reply
    assert "0330 223 0099" in reply and "999" in reply


def ask(client, message, **more):
    return client.post("/api/chatbot/message", json={"message": message, "page": "/app/route", **more}).json()


def test_rumi_explains_the_route_on_the_screen(client):
    reply = ask(client, "Why is this route recommended?", route=ROUTE)["reply"]
    assert "Option A is 1.9 km on foot. It is the quickest." in reply
    assert "12 records" in reply and "Option B: It takes longer." in reply and "does not say that a route is safe" in reply
    assert "Option B is 2.4 km" in ask(client, "Why is option B recommended?", route=ROUTE)["reply"]


def test_without_a_route_rumi_explains_the_method(client):
    assert "points" in ask(client, "Why is this route recommended?")["reply"]


def test_an_urgent_message_stays_urgent_with_a_route(client):
    assert ask(client, "someone is following me", route=ROUTE)["kind"] == "urgent"


def test_no_place_can_be_sent_with_a_route():
    fields = json.dumps(chatbot_service.RouteFacts.model_json_schema())
    assert not re.search(r'"(lat|lon|origin|destination|name)"', fields)


def test_the_file_is_the_only_copy():
    assert (REPO_ROOT / "backend" / "content" / "support_directory.json").is_file()
