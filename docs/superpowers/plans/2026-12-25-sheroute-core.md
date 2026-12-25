# SheRoute Core App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Context

The GitHub repo `zarghuna-byte/HerFreedom` holds a product blueprint and a dataset note, and no code. The ChatGPT share holds the same blueprint under the name SheRoute. The user wants the app built from that spec with subagent-driven development. The outcome is a working, tested SheRoute web app that runs locally with one command.

**What the user decided (25 Dec 2026):** name is **SheRoute**; the app covers **Peshawar only**; scope is the **full core app**; **Opus 5.5 builds** as well as reviews.

**What the checks found, and what follows from it:**

| Finding | Consequence |
|---|---|
| Peshawar has about 15,700 mapped walkable ways, 81 hospitals and clinics, 28 police stations, 108 bus stops | Real routing and Nearby Help work |
| Only 5 of those ways carry a lighting tag, 0 mapped street lamps | Lighting shows as "Not mapped" and does not affect route choice |
| No open geocoded incident data found for Peshawar | Incidents come only from SheRoute's own moderated reports. Hotspots stay off below 30 approved reports, so **a fresh install shows none** |
| A street nobody reports from is not a safer street | The blueprint's "lower historical exposure" route option is shown but **switched off, with the reason**. Each route shows its nearby report count instead |
| STATS19 is UK road collisions (2021–2025 validated) | It appears only in Risk Intelligence, labelled as a separate UK study |
| Many Peshawar place names are in Urdu script | Search and layout must handle mixed scripts |
| White on Berry `#C45F88` is 3.93:1, under the 4.5:1 minimum | Buttons and small text use a darker berry, `#A9446E` (5.62:1) |

**Goal:** Build the complete SheRoute web app for Peshawar: landing page, seven modules, Reports & Insights, Settings & Privacy, the Rumi assistant and an honest ML study.

**Architecture:** A FastAPI backend serves a JSON API and, in production mode, the built React app from the same origin. Peshawar roads and facilities are a versioned OpenStreetMap snapshot in the repo, so SheRoute itself processes route requests and place searches. Map tiles still come from OpenStreetMap's servers, which see the user's IP address and the area being viewed. ML runs offline and writes one JSON results file that the API serves.

**Tech Stack:** Python 3.13 (uv), FastAPI, SQLAlchemy 2, SQLite, OSMnx 2, NetworkX, GeoPandas, scikit-learn, pandas; React 19, TypeScript 5.9, Vite 8, Tailwind 4, React Router 8, TanStack Query 5, Leaflet + React-Leaflet 5, Recharts 3; pytest, Vitest, Playwright, axe.

**Spec:** `documentation/SheRoute_Blueprint.md` and `documentation/SheRoute_STATS19_Dataset.md` (moved there in Task 1).

## Global Constraints

- Name is `SheRoute`. Tagline: "Your journey. Your choices. Your safety." No "Her Freedom" or "UrbanShield" in the product or docs.
- Never label a route or place safe or unsafe. These must not appear in UI copy or API text: `safest`, `completely safe`, `guaranteed safe`, `unsafe route`, `dangerous area`, `dangerous route`.
- "All figures must come from real data, not decorative placeholders." No seeded or invented reports, trips or statistics outside test fixtures.
- Missing data is never shown as zero risk, and never improves a route's rank. An unavailable indicator says it is unavailable and why.
- Every important result answers: what is shown, why, and how complete the data is (use `Indicator` and `Evidence` below).
- STATS19 results are labelled "UK road-collision study. Not about Peshawar and not about harassment." wherever shown.
- Location is opt-in, sharing can be stopped, live location is never public.
- Community reports need no account. Never store or log anything that ties a report to a person: no user id, IP, exact point or exact time. The web server access log stays off.
- Public features read reports only through `public_reports()` (Task 5), which hides small numbers of sensitive reports.
- Notifications are simulated and labelled "Demo: no message was sent." No text may promise an emergency response.
- Rumi is a guide, not an emergency service. Urgent messages get emergency numbers first.
- Palette: Pearl `#FFF7FA`, Blush `#F7DFE9`, Rose `#E9A8C2`, Berry `#C45F88`, Plum `#653A51`; added `berry-strong #A9446E` for buttons and small text. Status pairs (text on background): mint `#1F6B57` on `#E3F4EE`, amber `#7A4B00` on `#FFF1D6`, soft red `#A3282F` on `#FDE8E8`. Berry itself is for decoration and large text only. No `berry-strong` text on Blush (4.46:1).
- WCAG 2.2 AA, mobile-first from 360 px, keyboard operable, animation off under `prefers-reduced-motion`.
- CPU only. No LLM call, no paid API, no secret in the repo. TypeScript stays on 5.x (`openapi-typescript` does not support 7).
- Raw STATS19 CSVs and model binaries are gitignored. Committed data stays under 30 MB. The laptop has about 16 GB free: one working copy, no extra worktrees.
- Work on branch `feat/sheroute-core`. Commit locally after each task. **Never push, open a PR or rename the GitHub repo** unless the user says so in that session.

## Review Focus

1. Origin or destination outside Peshawar, or more than 500 m from a mapped road: a clear message, not a crash or an absurd route. (Task 7)
2. GPS denied, unavailable, or the user is outside Peshawar: search and map click still work. (Task 13)
3. Place names in Urdu script, or with no English name: searchable and readable in a left-to-right page. (Tasks 4, 9)
4. Arrival times across midnight or in the past, with the server on UTC and the user on Asia/Karachi. (Task 8)
5. The session expires during an active trip: the trip survives and the user is asked to sign in again. (Task 18)

## Shared Contracts

The controller puts this section in every task brief, plus the **Produces** block of every task named in that task's **Consumes** line.

**Layout:** `backend/{main,config,db,cli}.py`, `backend/{api,services,schemas,database,geo,ml,content,tests}/`; `frontend/src/{pages,components,services,hooks,layouts,styles,content}/`; `data/{raw,processed,geographic}/`; `notebooks/`; `documentation/`.

**Commands:** `make setup`, `make dev` (API on 8010, Vite on 5183 with `/api` proxy), `make start` (built app from FastAPI on 8010); ports come from `API_PORT` and `WEB_PORT`, `make test` (pytest, Vitest, `tsc --noEmit`), `make e2e`, `make geo`, `make ml`, `make notebooks`.

**Shared Python** (`backend/schemas/common.py`, `backend/geo/area.py`, `backend/db.py`, `backend/services/rate_limit.py`):

```python
class Point(BaseModel): lat: float; lon: float
class Evidence(BaseModel):
    source: str; collected_on: date | None; coverage: float | None  # 0..1
    level: Literal["high", "partial", "low", "none"]                 # >=.8, >=.4, >0, 0/None
    note: str
class Indicator(BaseModel):
    key: str; label: str; available: bool; value: float | None; unit: str | None
    plain: str; why: str; evidence: Evidence
class UnavailablePreference(BaseModel): preference: str; reason: str
def evidence_level(coverage: float | None) -> str: ...
PESHAWAR_BBOX = (71.38, 33.93, 71.66, 34.07)   # left, bottom, right, top (OSMnx 2 order)
MIN_LOCAL_REPORTS = 30
def in_peshawar(p: Point) -> bool: ...
def cell_key(p: Point) -> tuple[int, int]: ... # 0.0025 degree cell, about 250 m
def snap_to_cell(p: Point) -> Point: ...       # centre of that cell
class UTCDateTime(TypeDecorator): ...          # rejects naive values, returns aware UTC (SQLite drops offsets)
def get_now() -> datetime: ...                 # FastAPI dependency, overridden in tests
class RateLimiter: def __init__(self, limit: int, window_s: int); def hit(self, key: str) -> bool  # in memory
```

**Errors:** every 4xx and 503 is `{"detail": {"code": str, "message": str}}`, with a message a non-technical user understands. Codes: `invalid_input`, `not_found`, `sign_in_required`, `not_allowed`, `bad_origin`, `rate_limited`, `outside_area`, `no_road_nearby`, `no_route`, `same_place`, `trip_active`, `location_sharing_off`, `results_missing`; the frontend adds `offline`.

**Auth:** HttpOnly, SameSite=Lax cookie `sheroute_session`. Dependencies `current_user`, `optional_user`, `require_moderator` in `backend/api/deps.py`. State-changing requests from an `Origin` not in `Settings.allowed_origins` get 403 `bad_origin`.

**API:**

| Endpoint | Access | Task |
|---|---|---|
| `POST /api/auth/{register,login,logout}`, `GET /api/auth/me`, `PATCH /api/account/preferences`, `GET /api/account/export`, `DELETE /api/account` | mixed | 3 |
| `GET /api/places/search`, `GET /api/facilities/nearby`, `GET /api/facilities/{id}`, `GET /api/emergency-contacts` | public | 4 |
| `POST /api/reports`, `GET /api/reports` | public | 5 |
| `GET /api/moderation/reports`, `POST /api/moderation/reports/{id}` | moderator | 5 |
| `GET /api/map/{incidents,hotspots,layers,area-summary}` | public | 6 |
| `POST /api/routes/compare` | public | 7 |
| `GET /api/routes/recent`, `DELETE /api/routes/recent` | user | 7 |
| `POST /api/trips/{start,checkin,complete,stop-sharing}`, `GET /api/trips/current`, `GET /api/trips`, `DELETE /api/trips/{id}`, `/api/contacts` CRUD | user | 8 |
| `GET /api/shared-trips/{token}` | token | 8 |
| `POST /api/chatbot/message` | public | 16 |
| `GET /api/models/metrics` | public | 20 |
| `GET /api/dashboard/summary`, `GET /api/insights`, `GET /api/insights/reports.csv` | public, personal parts only when signed in | 23 |

---

## Tasks

Each task follows the same cycle: write the listed tests, run them and see them fail, implement, run them and see them pass, run `make test`, commit with the given message.

### Task 1: Foundation

**Files:** Create `backend/{main,config,db}.py`, `backend/schemas/common.py`, `backend/geo/area.py`, `backend/services/rate_limit.py`, `backend/api/security_headers.py`, `backend/tests/{conftest,test_foundation,test_copy}.py`, `requirements.txt`, `Makefile`, `.gitignore`, `.env.example`, Vite app in `frontend/`. Move both spec files to `documentation/`.

**Produces:** everything in Shared Contracts except auth; `create_app(settings: Settings | None = None) -> FastAPI`; `Settings` (env prefix `SHEROUTE_`: `database_url`, `secret_key`, `data_dir`, `allowed_origins`, `tile_host`); `get_db()`; pytest fixtures `client`, `db`, `clock`.

- [ ] Rename the blueprint to `documentation/SheRoute_Blueprint.md` with `git mv`. Replace the old name, use the SheRoute tagline, and use the hero line "A smarter way to navigate your city." Change nothing else.
- [ ] Tests:
```python
def test_health(client): assert client.get("/api/health").json() == {"status": "ok"}
def test_evidence_level(): assert [evidence_level(x) for x in (None, 0, .01, .4, .8)] == ["none", "none", "low", "partial", "high"]
def test_area(): assert in_peshawar(Point(lat=34.01, lon=71.55)) and not in_peshawar(Point(lat=51.5, lon=-0.1))
def test_snap_is_coarse_and_stable(): p = snap_to_cell(Point(lat=34.01234, lon=71.55678)); assert p == snap_to_cell(p) and p.lat != 34.01234
def test_error_shape(client): assert set(client.get("/api/nope").json()["detail"]) == {"code", "message"}
```
- [ ] More tests: `UTCDateTime` rejects a naive value and round-trips `+05:00` as the same instant; `RateLimiter(2, 60)` refuses the third hit and recovers after the window; a request writes no IP or path to the logs.
- [ ] Headers: CSP limited to self plus the tile host (inline styles allowed for Leaflet), `X-Content-Type-Options`, `frame-ancestors 'none'`, and `Referrer-Policy: strict-origin-when-cross-origin`. OpenStreetMap blocks tiles sent with no referrer, so do not use `no-referrer`.
- [ ] `test_copy` scans frontend source, API text and content files for the banned phrases and old names. `documentation/` is exempt from the phrase check.
- [ ] `make dev` and `make start` run Uvicorn with `--no-access-log`. Tables are created with `create_all`; there is no migration tool in this version. `secret_key` has no default outside tests, and `make setup` writes a random one to `.env`.
- [ ] Frontend smoke test: `App` renders "SheRoute". `make setup && make test` passes from a clean clone.
- [ ] Commit `feat: project foundation`

### Task 2: Peshawar map snapshot

**Files:** `backend/geo/{build_peshawar,store}.py`, `backend/tests/test_geo_store.py`, outputs in `data/geographic/`, `data/geographic/README.md` (ODbL attribution), `frontend/src/content/peshawar-streets.svg`.

**Produces:** `GeoStore.load(data_dir)` with `.graph(mode: Literal["walk","drive"]) -> nx.MultiDiGraph`, `.facilities: list[Facility]`, `.places: list[Place]`, `.manifest`. Edge attributes: `length`, `geometry`, `name`, `highway`, `walkway` and `lit` (each `"yes" | "no" | "unknown"`), `near_facility: bool`, `speed_kph`. `Facility(id, type, name, name_en, lat, lon, phone, opening_hours, osm_url)`, `type` one of `hospital, clinic, police, pharmacy, transport, fire_station`. `Place(id, kind, name, name_en, lat, lon)`.

- [ ] Add `lit`, `footway`, `sidewalk`, `sidewalk:left`, `sidewalk:right`, `sidewalk:both`, `foot`, `surface` to `ox.settings.useful_tags_way` before download. OSMnx drops them otherwise.
- [ ] `walkway` is `yes` for a mapped sidewalk, `footway=sidewalk|crossing` or `highway=pedestrian`; `no` for `sidewalk=no`; otherwise `unknown`. `path` and `track` earn no credit. `near_facility` means a hospital, clinic, police station or transport stop within 150 m.
- [ ] Places are named features only: `place=*`, amenities, healthcare, malls, universities, parks, government offices, stations, and named roads.
- [ ] Store nodes and edges as GeoParquet, not pickle or GraphML. Keep the largest connected component for walking and the largest **strongly** connected one for driving. Merged edges with conflicting tags become `unknown`.
- [ ] `manifest.json` records the OSM timestamp, counts, and coverage: share of walk-network length with known `walkway` and with known `lit`.
- [ ] Export the main streets as a simplified SVG for the landing page, under 60 KB.
- [ ] Tests on the snapshot: both graphs load in under 15 s; more than 5,000 walk nodes; at least 60 hospitals and clinics and 20 police stations; every facility inside `PESHAWAR_BBOX`; `manifest.coverage.lit < 0.05`; files total under 30 MB. Tests on tag rules: `both -> yes`, `no -> no`, missing `-> unknown`, `[yes, no] -> unknown`, `highway=path -> unknown`.
- [ ] Commit `feat: Peshawar road and facility snapshot`

### Task 3: Accounts, sessions and preferences

**Files:** `backend/database/users.py`, `backend/services/auth_service.py`, `backend/api/{auth,account,deps}.py`, `backend/cli.py`, `backend/tests/{test_auth,test_security}.py`. **Consumes:** Task 1.

**Produces:** `User(id, email, display_name, role, route_history: bool = False)`, the three dependencies, `python -m backend.cli create-moderator <email> [--password-stdin]`, `register_export(name, fn)`, `register_erase(fn)`, `on_preference_change(fn)`.

- [ ] Argon2id hashes. Session tokens are 32 random bytes, stored as SHA-256, valid 7 days, rotated at login. Passwords are 10 to 128 characters.
- [ ] Failed logins are limited by an HMAC of IP plus email, 10 per 15 minutes, so someone who knows only her email cannot lock her out.
- [ ] Without email confirmation, registration can reveal that an address is already registered. Keep the wording neutral and list this under limitations in Task 25.
- [ ] Tests: register then `me` returns the user; a wrong password and an unknown email give the same reply; the 11th failed login returns 429 while the same email from another IP still works; logout invalidates the token server-side; a foreign `Origin` returns 403; the cookie is HttpOnly and SameSite=Lax; account deletion needs the password and removes user and sessions; export has no password hash; a normal user gets 403 on a moderator route.
- [ ] `test_security` walks every registered route and checks that it is on an explicit public list or returns 401 to a guest. Later tasks extend the list.
- [ ] Commit `feat: accounts and sessions`

### Task 4: Places, facilities, emergency contacts

**Files:** `backend/services/facility_service.py`, `backend/api/{places,facilities}.py`, `backend/tests/test_facilities.py`, `frontend/src/content/emergency-contacts.json` (the only copy; the backend reads this file). **Consumes:** Task 2.

**Produces:** `search_places(q, limit=8) -> list[PlaceOut]`; `nearby(p: Point, types: list[str] | None, radius_m=2000, limit=30) -> list[FacilityOut]` (adds `distance_m`, `directions_url`, `evidence`); `emergency_contacts() -> list[EmergencyContact]` with `{id, name, number, for, hours_note, source_url, checked_on, confirmed}`.

- [ ] Search ignores case and accents, matches Urdu and English names, and treats Urdu letter variants as equal (ي/ی, ك/ک, ه/ہ). `directions_url` carries the destination only, never the user's position.
- [ ] Contacts to check against an official page: Rescue `1122` (rescuekp.gov.pk), Police `15`, Human Rights helpline `1099`, Bolo helpline for women `0800-22227` (published hours conflict, so say so). Set `confirmed: true` only when an official government page shows the number. Otherwise the UI labels it "Listed by third parties. Not confirmed."
- [ ] Tests: results are sorted by distance and within the radius; the type filter works; a point outside Peshawar returns 422 `outside_area`; missing phone or hours come back as `null`, never guessed; an Urdu query finds a facility that has only an Urdu name, including with Arabic-keyboard letters; a one-character query returns 422; every contact has a `source_url`.
- [ ] Commit `feat: places, facilities and emergency contacts`

### Task 5: Community reports and moderation

**Files:** `backend/database/reports.py`, `backend/services/report_service.py`, `backend/api/{reports,moderation}.py`, `backend/tests/test_reports.py`. **Consumes:** Tasks 1, 3.

**Produces:** `public_reports(db, category=None, date_from=None, date_to=None, time_band=None) -> list[PublicReport]`; `PublicReport(id, category, cell: Point, month: "YYYY-MM", time_band, verification)`; `SENSITIVE = {"street_harassment", "concerning_conditions"}`. Categories: `poor_lighting, pedestrian_infrastructure, street_harassment, concerning_conditions, broken_facility, other`. Time bands in Asia/Karachi: `morning` 5–12, `afternoon` 12–17, `evening` 17–21, `night` 21–5.

- [ ] Store the cell centre, date and time band only. Convert the exact time to a band and discard it. Ids are random. `submitted_on` is a date. The endpoint never reads the session, so a signed-in reporter stays anonymous.
- [ ] A sensitive report becomes public only when its cell holds 3 or more approved sensitive reports. Apply this before user filters, so filtering cannot isolate one. Other categories may appear singly.
- [ ] Public output leaves out the description and supporting text. Only moderators see them, and they are erased 30 days after moderation. No file uploads.
- [ ] "Verified" means a moderator checked it against a second source. "Unverified" means it passed moderation without an independent check.
- [ ] Limits: 5 reports per hour per client, keyed by an HMAC of the IP with a salt that changes daily, in memory only. A hidden honeypot field returns 201 and stores nothing. Same category, cell, day and text is a duplicate.
- [ ] Tests: a new report is `pending` and not public; an approved `poor_lighting` report appears with exactly the `PublicReport` keys; 1 or 2 approved harassment reports in a cell stay hidden and the 3rd reveals them; the stored row holds no exact point, time, IP or user id even when signed in; future dates and points outside Peshawar return 422; the 6th report returns 429; rejected reports stay hidden; descriptions are gone after 30 days; a non-moderator gets 403.
- [ ] Commit `feat: community reports with moderation`

### Task 6: Safety evidence for the map

**Files:** `backend/services/safety_service.py`, `backend/api/map.py`, `backend/tests/test_safety.py`. **Consumes:** Tasks 2, 4, 5.

**Produces:** `hotspots(reports) -> HotspotResult(available, reason, clusters, evidence)`; `area_summary(p, radius_m=1000) -> list[Indicator]`; `/api/map/layers` returns ways with known `walkway` or `lit` as GeoJSON with their `Evidence`.

- [ ] Hotspots use K-Means on projected metres, with k from 2 to 8 chosen by silhouette and `random_state=42`. Each cluster has centre, radius, count, category mix, time bands and date range. Drop clusters under 5 reports.
- [ ] K-Means always finds clusters, even in noise. If the best silhouette is under 0.70 (measured: evenly scattered points reach 0.71, real groups start at 0.76), return none with "No clear concentration in the reports." Drop any cluster with a radius over 1 km.
- [ ] Tests: 0 and 29 reports give `available=False` with a reason that names the number 30; three synthetic groups of 20 give 3 clusters within 300 m of their centres; 60 reports spread evenly over 2 by 2 km, and 200 along one 4 km road, give no hotspot; reports all in one cell do not crash; `/api/map/incidents` honours category, date and time-band filters; `area_summary` with no reports says "No local reports yet. That does not mean lower risk." and has no 0 value; lighting is unavailable where nothing is mapped.
- [ ] Commit `feat: map evidence and hotspots`

### Task 7: SafeRoute engine

**Files:** `backend/services/route_service.py`, `backend/database/recent_routes.py`, `backend/api/routes.py`, `backend/tests/test_routes.py`. **Consumes:** Tasks 2, 3, 4, 5.

**Produces:** `compare(req: RouteCompareRequest, store, reports) -> RouteCompareResponse`.

```python
Preference = Literal["shortest", "lower_exposure", "infrastructure", "balanced"]
class RouteCompareRequest(BaseModel):
    origin: Point; destination: Point; mode: Literal["walk","drive"] = "walk"; preference: Preference = "balanced"
class RouteSegment(BaseModel): name: str | None; length_m: float; highway: str; walkway: str; lit: str; geometry: list[Point]
class RouteOption(BaseModel):
    id: Literal["A","B","C"]; matched_preferences: list[Preference]; distance_m: float; duration_s: float
    indicators: list[Indicator]; why: list[str]; limitations: list[str]; segments: list[RouteSegment]; facilities: list[FacilityOut]
class RouteCompareResponse(BaseModel):
    options: list[RouteOption]; recommended_id: str; unavailable_preferences: list[UnavailablePreference]; disclaimer: str
```

Edge cost, with `L` the length and `w` = 1 for walkway `yes`, 0.5 for `unknown`, 0 for `no`. Walking: `infra = 0.7*w + 0.3*near_facility`. Driving: `infra = near_facility`.

| Preference | Cost |
|---|---|
| shortest | `L` |
| infrastructure | `L * (1 + (1 - infra))` |
| balanced | `L * (1 + 0.5*(1 - infra))` |
| lower_exposure | Not offered. Always in `unavailable_preferences`: "SheRoute does not have enough incident records for Peshawar to compare routes this way." If requested, recommend the balanced option and say so. |

- [ ] Reports and lighting never enter the cost. The `reports` indicator gives the number of public reports in the cells the route crosses. With none it is unavailable and says "No local reports here. That does not mean lower risk."
- [ ] Merge options whose shared length is over 90% of the longer one, and join their `matched_preferences`. If one remains, add an alternative by multiplying the used edges' cost by 1.5. Drop any option longer than 1.5 times the shortest. Return 1 to 3.
- [ ] A `why` line appears only when options differ by at least 10% (and 100 m for distances), and it quotes the numbers.
- [ ] Walking speed is 4.5 km/h. Driving uses edge speeds and says "Estimate without traffic."
- [ ] Indicators: `reports`, `lighting`, `pedestrian`, `facilities`, `coverage`. Unknown tags lower coverage and are listed in `limitations`.
- [ ] `disclaimer`: "This comparison uses mapped data that is incomplete. It is not a guarantee of safety."
- [ ] Recent routes are saved only for signed-in users with `route_history` on. Keep the last 10. Turning it off deletes them. They join account export and erase.
- [ ] Tests on a small hand-built graph: `shortest` picks the short edge; `infrastructure` picks a 1.3 times longer path with walkways over a short one tagged `no`, but not over a short one tagged `unknown`; adding reports to a street changes no route; `lower_exposure` is always listed as unavailable; the 90% merge works; no `why` line for a 5% difference. Tests on the snapshot: two named hospitals at least 3 km apart return options with continuous geometry in under 3 s for both modes; Islamabad returns 422 `outside_area`; a point over 500 m from a road returns 422 `no_road_nearby`; same start and end returns 422 `same_place`; unconnected nodes return 422 `no_route`.
- [ ] Commit `feat: SafeRoute comparison engine`

### Task 8: Trips, contacts and simulated alerts

**Files:** `backend/database/trips.py`, `backend/services/trip_service.py`, `backend/api/{trips,contacts,shared_trips}.py`, `backend/tests/test_trips.py`. **Consumes:** Tasks 1, 3.

**Produces:** `Trip(id, destination_name, destination, expected_arrival, status, share_enabled, share_location, notify_contact, contact_id)` with status `active | overdue | completed | closed`; `process_trips(db, now) -> list[DemoNotification]`, run every 60 s by the app lifespan; `Contact(id, name, phone | None)` with phone in E.164; start returns `share_url` once.

- [ ] A trip is `overdue` at `expected_arrival`, which triggers the in-app reminder. The simulated notification is recorded 15 minutes later, only if `notify_contact` is on, and only once.
- [ ] A trip nobody completes becomes `closed` 12 hours after the expected arrival. Its link dies and it no longer blocks a new trip.
- [ ] Share tokens are 32 random bytes, stored hashed. The shared view shows destination, expected arrival, status, and the last voluntary check-in point if `share_location` is on. The link stops working on stop-sharing, completion and closing. Check-in points are deleted at the same moments. Responses are `no-store` and `noindex`.
- [ ] Finished trips are deleted after 30 days. Trips and contacts join account export and erase.
- [ ] Tests with an injected clock: start 23:50, arrive 00:20 Asia/Karachi is valid and turns overdue at 19:20 UTC; an arrival in the past, or a time without an offset, returns 422; a second active trip returns 409 `trip_active`, but not once the first is closed; sending a location with `share_location` off returns 422 and stores nothing; check-in can extend the arrival time; notifications say "Demo: no message was sent."; another user's trip returns 404; the link returns 404 after stop, completion and 12-hour closing; no check-in point remains after any of them.
- [ ] Commit `feat: trip check-in with simulated alerts`

### Task 9: Design system

Implementer loads the `frontend-design` and `ui-ux-pro-max` skills first. Global Constraints win over either.

**Files:** `frontend/src/styles/theme.css`, `components/common/*`, `services/{api,api-types}.ts`. **Consumes:** Task 1.

**Produces:** `Button`, `Card`, `Field`, `Dialog`, `Badge(tone: "mint" | "amber" | "red" | "neutral")`, `EmptyState`, `ErrorState(onRetry)`, `Skeleton`, `Tooltip`, `IndicatorCard({indicator})`, `EvidenceBadge({evidence})`, `WhyDialog({title, what, why, reliability})`, `PlaceName({name, nameEn})`, `api.get/post/patch/del` throwing `ApiError(code, message, status)`, `npm run gen:api`.

- [ ] Look: premium SaaS, white cards on Pearl, plum type, soft shadows. Fonts are self-hosted: Bricolage Grotesque for headings, Figtree for text.
- [ ] Tests: `IndicatorCard` with `available=false` shows the reason and no number; `WhyDialog` traps focus, closes on Escape and returns focus; `PlaceName` sets `dir="auto"` and shows the English name when present; the contrast of every token pair in use is computed and is at least 4.5:1; a network failure throws `ApiError` with code `offline`.
- [ ] Commit `feat: design system`

### Task 10: App shell, mascot and Emergency panel

**Files:** `frontend/src/components/chatbot/RumiMascot.tsx`, `components/layout/{Logo,Sidebar,BottomBar}.tsx`, `components/common/EmergencyPanel.tsx`, `layouts/{AppLayout,PublicLayout}.tsx`, `hooks/useMe.ts`, `routes.tsx`. **Consumes:** Tasks 3, 4, 9.

**Produces:** `RumiMascot({mood: "idle" | "wave" | "think", size})`, `EmergencyPanel`, both layouts, route paths `/`, `/app`, `/app/route`, `/app/map`, `/app/risk`, `/app/help`, `/app/check-in`, `/app/reports`, `/app/insights`, `/app/settings`, `/app/moderation`, `/sign-in`, `/register`, `/t/:token`.

- [ ] The mascot and logo are original inline SVG. Do not copy the images linked in the blueprint.
- [ ] Navigation order: Command Center, SafeRoute, Safety Map, Risk Intelligence, Nearby Help, Safety Check-in, Community Reports, Reports & Insights, Settings & Privacy. Sidebar from 1024 px. Below that, a bottom bar with SafeRoute, Map, Help, Check-in and More. Unbuilt pages show "Coming in this build", never fake content.
- [ ] An Emergency button on every app screen opens the panel. Contacts are bundled, so it works with no network once the app is loaded. It uses `tel:` links and says SheRoute does not contact the services itself.
- [ ] Tests: the panel renders with `fetch` failing; unconfirmed numbers carry their label; the current page is marked in the navigation; keyboard order is correct; a skip link works; reduced motion stops the mascot.
- [ ] Commit `feat: app shell and emergency panel`

### Task 11: Landing page

**Files:** `frontend/src/pages/LandingPage/*`. **Consumes:** Tasks 2 (street SVG), 9, 10.

- [ ] Seven sections in blueprint order (hero, problem, how it works, features, Rumi, privacy and trust, final call). Exact copy: "Every journey deserves to feel safer."; buttons "Explore SheRoute" and "How It Works"; "Your city. Your journey. More informed choices."
- [ ] The hero has the animated mascot on the right over the real Peshawar street SVG. Rumi's sample questions show fixed answers until Task 16 connects them.
- [ ] State plainly what SheRoute covers today: Peshawar roads and facilities, community reports as they are approved, no official incident data. The privacy section names the map tile exception.
- [ ] Tests: all seven headings in order; both buttons go to the right place; no invented user numbers, testimonials or partner logos.
- [ ] Commit `feat: landing page`

### Task 12: Account, Settings and Privacy pages

**Files:** `frontend/src/pages/{SignIn,Register,Settings}/*`, `hooks/usePreferences.ts`. **Consumes:** Tasks 3, 8, 9, 10.

- [ ] Settings covers profile, route history (off by default), trusted contacts, data export, account deletion with password, and sign-out. A privacy section says in plain words what is stored, for how long, and that OpenStreetMap's tile servers see the user's IP address and the area being viewed.
- [ ] Tests: form errors are linked to fields with `aria-describedby`; signing in returns the user to the page they came from, and only to a same-origin path; deletion asks for confirmation; turning route history off warns that saved routes will be deleted.
- [ ] Commit `feat: account and privacy pages`

### Task 13: Map components and Nearby Help

**Files:** `frontend/src/components/maps/{BaseMap,PlaceSearch,Legend,FacilityMarkers}.tsx`, `hooks/useLocation.ts`, `pages/NearbyHelp/*`. **Consumes:** Tasks 4, 9, 10.

**Produces:** `BaseMap({center, onPick, children})`; `useLocation() -> {point, status: "idle" | "asking" | "ok" | "denied" | "unavailable" | "outside_area", request}`; `PlaceSearch({onSelect, label})`; `FacilityMarkers`, `Legend`.

- [ ] Tiles come from `VITE_TILE_URL`, default `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, with attribution always visible.
- [ ] Ask for location only after a button press, never on load. Every map has a list view with the same content for keyboard and screen-reader users.
- [ ] Nearby Help: type filter, distance, details, directions link. Phone numbers are labelled "From OpenStreetMap. Not verified." Notice: "A listed place is not a confirmed refuge. Call ahead when you can."
- [ ] Tests: denied, unavailable and outside-area states each keep search and map click working and explain what happened; failed tiles leave the list usable; no location request happens on load.
- [ ] Commit `feat: nearby help`

### Task 14: Safety Map

**Files:** `frontend/src/components/maps/{HotspotLayer,InfrastructureLayer,ReportLayer}.tsx`, `pages/SafetyMap/*`. **Consumes:** Tasks 6, 13.

- [ ] Filters for category, date and time band; hotspot inspection; layers for facilities, walkways and lighting; an area summary on map click. The lighting layer states its coverage. Hotspots carry "A pattern in reports, not proof that a place is dangerous."
- [ ] Tests: fewer than 30 reports shows the reason text; an empty map says that no reports does not mean lower risk; filters change the request; the list view matches the map.
- [ ] Commit `feat: safety map`

### Task 15: SafeRoute page

**Files:** `frontend/src/pages/SafeRoute/*`, `components/maps/RouteLayer.tsx`. **Consumes:** Tasks 7, 13.

- [ ] Origin and destination by search, map click or location. Mode and preference selectors. Options as cards A, B, C with distance, time, coverage, reasons, limitations and a "Why am I seeing this?" button. Selecting a card highlights its route. Clicking a segment shows its street, walkway status, and "Mapped as lit", "Mapped as unlit" or "Not mapped".
- [ ] Routes differ by letter label and line pattern as well as colour. The disclaimer is always visible beside the results. "Start a check-in for this trip" passes the destination to `/app/check-in`.
- [ ] Tests: `lower_exposure` is visible, disabled and explained; each error code from Task 7 shows its message and keeps the form values; one option renders without a comparison claim; changing the inputs clears old results.
- [ ] Commit `feat: SafeRoute page`

### Task 16: Rumi assistant

**Files:** `backend/services/chatbot_service.py`, `backend/api/chatbot.py`, `backend/content/rumi_kb.json`, `backend/tests/test_chatbot.py`, `frontend/src/components/chatbot/RumiChat.tsx`. **Consumes:** Tasks 4, 10, 11.

**Produces:** `answer(message: str, page: str | None) -> ChatReply(kind: "answer" | "urgent" | "fallback", reply, emergency, suggestions, links)`.

- [ ] Matching is TF-IDF with cosine similarity over the knowledge base, a boost for the current page, and a fallback below 0.25. At least 25 entries cover all eight responsibilities and all five example questions in the blueprint. Messages are not stored or logged.
- [ ] Check urgency first, in English, Roman Urdu, Urdu and Pashto (for example "being followed", "help me", "madad", "bachao", "مدد", "مرسته"). An urgent reply puts the emergency contacts first and still adds a matching answer. A keyword list will miss some messages, so **every fallback reply also carries the emergency link**.
- [ ] The widget has a floating button bottom-right that clears the mobile bar, a welcome message, question chips, text input, send, and minimise. First-time visitors get a short dismissible introduction. Connect the landing page samples.
- [ ] Tests: the five example questions return the expected entry ids; 12 urgent phrases across the four languages return `urgent` with contacts; 5 urgent paraphrases not on the list still show the emergency link; "How do emergency contacts work?" includes its answer; nonsense returns `fallback` with chips; messages over 500 characters return 422; new replies are announced through `aria-live`; HTML in a message renders as text.
- [ ] Commit `feat: Rumi assistant`

### Task 17: Community Reports and moderation pages

**Files:** `frontend/src/pages/{CommunityReports,Moderation}/*`. **Consumes:** Tasks 5, 10, 13.

- [ ] The form has category, approximate location, date and time, optional description and supporting text, with the hint "Do not include names, phone numbers or number plates." The browser snaps the location to the 250 m cell before sending, and shows that cell. It works without an account. The moderation queue has approve as unverified, approve as verified, and reject, with both terms defined.
- [ ] Tests: the request body holds the cell centre, not the clicked point; the confirmation says the report is waiting for review, and that sensitive reports appear only once several exist nearby; the public list shows a verification badge; a street-harassment report also shows the support contacts; a 429 keeps the typed text; non-moderators cannot open the queue.
- [ ] Commit `feat: community report pages`

### Task 18: Safety Check-in page

**Files:** `frontend/src/pages/{SafetyCheckIn,SharedTrip}/*`. **Consumes:** Tasks 8, 10, 13.

- [ ] Start form: destination, arrival time (Asia/Karachi), contact, and separate switches for sharing the trip, sharing location at check-in, and the simulated alert, all off by default. The alert switch says "Simulated. Nobody is contacted." before the trip starts. The page says reminders work only while SheRoute is open.
- [ ] The active view has "I'm OK", "Add 15 minutes", "Stop sharing" and "I've arrived". Real sharing goes through the user's own phone: copy link, `sms:` and `https://wa.me/` links with prefilled text. The overdue screen offers the same links and the Emergency panel.
- [ ] Tests: a 401 during an active trip shows a sign-in prompt, and the same trip returns after signing in; overdue shows the reminder; the simulated alert shows "Demo: no message was sent."; the shared page shows no location when it is off, and a clear message when the link has ended.
- [ ] Commit `feat: safety check-in`

### Task 19: STATS19 pipeline

**Files:** `backend/ml/{download,clean}.py`, `backend/tests/test_stats19.py`, `data/README.md`.

**Produces:** `download(years=range(2021, 2026))` into `data/raw/`; `load_clean(raw_dir) -> CleanResult(frame, quality)`, one row per collision; constants `FEATURES`, `EXCLUDED`, `TARGET = "collision_severity"`.

Source pattern: `https://data.dft.gov.uk/road-accidents-safety-data/dft-road-casualty-statistics-{collision|vehicle|casualty}-{year}.csv`. Licence: OGL v3.0.

- [ ] Read ids as strings. `-1` means missing. Drop duplicate `collision_index` and rows without coordinates, and count both in `quality`.
- [ ] `FEATURES`: hour (sine and cosine), `day_of_week`, month, `speed_limit`, `number_of_vehicles`, `first_road_class`, `road_type`, `junction_detail`, `pedestrian_crossing`, `light_conditions`, `weather_conditions`, `road_surface_conditions`, `urban_or_rural_area`, and flags `involves_{pedestrian,cycle,motorcycle,hgv,bus}` from the vehicle and casualty tables.
- [ ] `EXCLUDED`, with a reason for each: severity-derived columns (`enhanced_*`, `*_injury_based`, `*_adjusted_*`), `number_of_casualties`, `did_police_officer_attend_scene_of_accident`, `police_force`, all `*_historic`, and personal fields (sex, age, IMD decile, home LSOA).
- [ ] Coding changed between years. Report each feature's codes per year. Drop a feature if over 1% of its **2024** values are codes never seen in 2021–2023. Map unseen 2025 codes to missing, and count them. Never use 2025 to choose features.
- [ ] Tests on small CSV fixtures: leading zeros survive; `-1` becomes missing; duplicates are removed and counted; no `EXCLUDED` column reaches the frame; flags match the fixture vehicles; 2024 drift drops a feature and 2025 drift does not.
- [ ] Commit `feat: STATS19 download and cleaning`

### Task 20: Severity classifier

**Files:** `backend/ml/{train_classifier,evaluate}.py`, `backend/api/models.py`, `backend/schemas/ml.py`, `backend/tests/test_classifier.py`, output `data/processed/ml_results.json`. **Consumes:** Task 19.

**Produces:** `MlResults` with `dataset`, `data_quality`, `classifier`, `patterns` (by hour, month, light, weather, severity), `hotspots | None`, `anomalies | None`, `generated_on`; `encoder(train_frame)`, one-hot and fitted on training years only. `GET /api/models/metrics` serves the file, or 503 `results_missing`.

- [ ] Random Forest, 3-class severity. Train 2021–2023, tune on 2024, test once on 2025. `class_weight="balanced_subsample"`, `min_samples_leaf=20`, `random_state=42`. Compare with a majority-class baseline and a class-weighted logistic regression on the same one-hot features.
- [ ] Report macro-F1, balanced accuracy, per-class precision, recall and F1, confusion matrix, and permutation importance on a 2025 sample. Publish whatever the numbers are. If the forest does not beat a baseline, `plain_summary` says so.
- [ ] Tests on a synthetic frame: the three year sets do not overlap; the encoder never sees 2024 or 2025; the result validates against `MlResults`; confusion-matrix rows sum to class support; two runs give identical metrics; the Peshawar services import nothing from `backend.ml`.
- [ ] Run on the real data and commit the JSON. Models go to the gitignored `models/`.
- [ ] Commit `feat: STATS19 severity classifier`

### Task 21: Collision clusters and unusual records

**Files:** `backend/ml/{train_hotspots,train_anomaly}.py`, `backend/tests/test_unsupervised.py`; updates `ml_results.json`. **Consumes:** Tasks 19, 20.

- [ ] **K-Means**: Leeds only (`local_authority_ons_district == "E08000035"`), fitted on 2021–2024 easting and northing, k from 4 to 20 by silhouette. Report silhouette, stability across 5 seeds (adjusted Rand), and the share of 2025 collisions within 500 m of a centre, against k random training collisions averaged over 100 draws.
- [ ] **Isolation Forest**: `contamination=0.01` on the one-hot features. Report which conditions are over-represented among flagged records. Text: "Unusual means rare in the records. It does not mean dangerous."
- [ ] Tests: clusters use no 2025 row; both sections validate and become required in `MlResults`; two runs match; the baseline uses the same k.
- [ ] Commit `feat: collision clusters and anomalies`

### Task 22: Risk Intelligence page

Implementer loads the `dataviz` skill first. **Files:** `frontend/src/pages/RiskIntelligence/*`, `components/charts/*`. **Consumes:** Tasks 13, 20, 21.

- [ ] A fixed banner carries the STATS19 label from Global Constraints. Sections: what the records show (hour, month, light, weather), model comparison with baselines, confusion matrix, what the model relied on, Leeds collision clusters on their own map, unusual records, and data quality.
- [ ] A short explainer separates pattern, classification and prediction. Each metric has a plain-language tooltip. Each chart has a table alternative.
- [ ] Tests: the banner is present in every state; 503 shows setup help rather than a blank page; the baselines are always beside the forest; Peshawar is named only in the banner.
- [ ] Commit `feat: risk intelligence page`

### Task 23: Command Center and Reports & Insights

**Files:** `backend/services/insight_service.py`, `backend/api/{dashboard,insights}.py`, `backend/tests/test_insights.py`, `frontend/src/pages/{CommandCenter,ReportsInsights}/*`. **Consumes:** Tasks 5, 6, 7, 8, 13, 14, 22 (charts).

**Produces:** `DashboardSummary` with `indicators` (reported incidents, hotspots, facilities, route alternatives, data coverage), `recent_reports`, `trend` (by month), `current_trip | None`, `recent_routes`.

- [ ] Command Center also holds the interactive city map and an area panel for the selected point. "Route alternatives" counts the options in the user's saved routes, and is unavailable for guests or with route history off.
- [ ] Guests see the public parts and a sign-in prompt in place of trip and route panels. Insights shows report counts by category, month and time band, data-source dates and coverage, and a CSV of public fields only. Every count comes from `public_reports()`.
- [ ] Tests: with an empty database every indicator is either real (facilities) or unavailable with a reason; hidden sensitive reports do not change any public count; a guest response has no personal keys; another user's trip never appears; CSV cells starting with `=`, `+`, `-` or `@` are escaped; the trend is hidden below 30 reports.
- [ ] Commit `feat: command center and insights`

### Task 24: End-to-end and accessibility

**Files:** `frontend/e2e/*.spec.ts`. **Consumes:** all pages.

- [ ] Playwright runs the blueprint's ten-step demo story (section 15) against `make start` on a fresh database, at 390 px and 1280 px, with a stubbed tile server. It submits a `poor_lighting` report, approves it as a moderator, and sees it on the map.
- [ ] axe finds no serious or critical issue on any page. No page scrolls sideways at 360 px. The SafeRoute flow works with the keyboard alone.
- [ ] Commit `test: end-to-end story and accessibility`

### Task 25: Notebooks and documentation

**Files:** `notebooks/01_data_exploration.ipynb`, `02_preprocessing.ipynb`, `03_supervised_learning.ipynb`, `04_hotspot_clustering.ipynb`, `05_anomaly_detection.ipynb`, `README.md`, `documentation/{architecture,methodology,data-sources,privacy,limitations}.md`.

- [ ] Notebooks import from `backend.ml` rather than copying code, run top to bottom with `make notebooks`, and are committed with outputs. Diagrams use Mermaid.
- [ ] The README covers setup, commands, creating a moderator, rebuilding map and ML data, licences (ODbL, OGL) and known limits. `methodology.md` quotes numbers only from `ml_results.json`. `privacy.md` names the map tile exception.
- [ ] Check: follow the README in a fresh clone in the scratchpad, and reach the running app without any extra step.
- [ ] Commit `docs: notebooks and technical documentation`

---

## How it will be run

1. Clone the repo into `/Users/mac/projects/she-route` (empty now) and create `feat/sheroute-core`. Copy this plan to `docs/superpowers/plans/2026-12-25-sheroute-core.md`.
2. For each task, in order: a fresh **doer** agent on **Opus 5.5** builds it, then a fresh **reviewer** agent on Opus 5.5 checks it against the spec and for quality. Problems go back for fixing before the next task starts. That is at least 50 agent runs.
3. **Checkpoint after Task 16:** landing page, SafeRoute, Safety Map, Nearby Help and Rumi all work. The run pauses there so the user can try the app before the other nine tasks.
4. If the same error happens twice, the advisor is asked before a third attempt.
5. At the end: a whole-branch review, then the checker. Then the user decides on push or PR.

**Approving this plan allows** local commits on the branch, package installs inside the project, the OpenStreetMap and STATS19 downloads (about 250 MB), and the agent runs above. **It does not allow** pushing or deploying.

**Left out:** LLM chatbot, real messaging, SHAP, Urdu interface, PWA, other cities, the written semester report and slides.

## Verification

- `make setup && make test && make e2e` passes from a fresh clone.
- `make start`, then walk the ten demo steps by hand in a browser at phone and desktop width, with screenshots checked by eye.
- With an empty database, no screen shows a made-up number or implies that no data means no risk.
- Submit a report while signed in, then inspect the database and server output: nothing links it to the account, IP, exact point or exact time.
- `data/processed/ml_results.json` can be regenerated with `make ml` and gives the same metrics.
- `git log origin/main..HEAD` shows the task commits, and nothing has been pushed.
