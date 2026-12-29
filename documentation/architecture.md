# Architecture

How SheRoute is built, for somebody who wants to change it or run it. [The README](../README.md) says how to start it.

## The parts

SheRoute is one program with one database file. A browser shows the pages. A server answers the pages' questions. Both live in this repository.

```mermaid
flowchart LR
  subgraph Browser
    P[Pages, made with React]
    M[Map, drawn by Leaflet]
  end
  subgraph Server[Server, one process]
    A[API, made with FastAPI]
    S[Services: routes, reports, trips, Rumi]
    L[Limits, only in memory]
  end
  D[(Database file, SQLite)]
  G[Map snapshot and study results, files in data/]
  T[OpenStreetMap: map pictures]
  P -->|"questions to /api"| A
  A --> S
  A --> L
  S --> D
  S --> G
  M -->|asks for pictures| T
```

In words:

- **The pages** are a React app in `frontend/`. After `make start` they are plain files that the server sends out.
- **The API** is a FastAPI app in `backend/`. Every address of it starts with `/api/`.
- **The database** is one SQLite file, `sheroute.db`. It holds accounts, reports, contacts, trips and saved routes.
- **The map snapshot** in `data/geographic/` holds the streets and the places of Leeds. Searching for a place and comparing routes need no other server.
- **The study results** in `data/processed/` are made once with `make ml`, and the survey tables with `make research-data`. The app only reads the files. It never trains a model.
- **OpenStreetMap** sends the pictures of the map straight to the browser. It is the only outside service that a page loads something from. [privacy.md](privacy.md) says what it can see.

SheRoute uses no language model. It sends nothing, with one exception: when an email server is set up, one email goes to a contact when a trip with an overdue alert is late.

## Folders

| Folder | What it holds |
|---|---|
| `backend/api/` | The addresses of the API: they check what comes in and choose the answer |
| `backend/services/` | The rules: how routes, reports, trips and hotspots work |
| `backend/schemas/` | The shape of each question and answer |
| `backend/database/` | The tables |
| `backend/geo/` | Reads the map snapshot, and builds it (`make geo`) |
| `backend/ml/` | The UK road-collision study (`make ml`). The server does not load it |
| `backend/content/` | What Rumi can say |
| `backend/tests/` | The tests of the server, the study, the notebooks and the documents |
| `frontend/src/pages/` | One folder for each page, with its tests |
| `frontend/src/components/`, `layouts/`, `hooks/` | What several pages share |
| `frontend/src/content/` | Texts and lists, such as the emergency numbers |
| `frontend/src/services/` | How the pages call the API. `api-types.ts` is made from the API |
| `frontend/e2e/` | The tests of the whole app in a browser (`make e2e`) |
| `data/` | The map snapshot and the study results, with a README each for how they are made |
| `notebooks/` | The study, step by step |

## One question from start to end

This is what happens when a person compares routes.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant R as Route service
  participant D as Database
  B->>A: POST /api/routes/compare
  A->>A: Did it come from our own page?
  A->>A: Too many from this internet address?
  A->>A: Is the input valid?
  A->>D: Public reports
  A->>R: Start, destination, choice
  R-->>A: Up to three options with facts
  opt Signed in and route history is on
    A->>D: Save the route
  end
  A-->>B: The options, or an error in plain words
```

In words: the API refuses a request that another website sent, counts the request, and checks the input. So a request with a mistake in it counts too. Then the route service searches the streets, which are already in memory. The route is saved only for a person who is signed in and has turned route history on.

Every error has the same shape, `{"detail": {"code": "...", "message": "..."}}`. The page shows the message, so it is written for people.

## The life of a report

```mermaid
stateDiagram-v2
  [*] --> Waiting: somebody sends it
  Waiting --> Rejected: a moderator says no
  Waiting --> Approved: a moderator says yes
  Approved --> Public: most kinds, at once
  Approved --> Held: harassment or worrying conditions
  Held --> Public: next month, when enough are in the same square
```

In words: nothing is public before a moderator has read it. Reports about harassment or worrying conditions wait longer, until the first of the next month and until several are in the same square. Only moderators and whoever runs SheRoute can read the text of a report, and it is deleted after a while. A moderator can change a decision later.

## What the server keeps where

| Table | What it holds |
|---|---|
| `users`, `user_sessions` | Accounts, and who is signed in. Passwords are kept only as an Argon2id value, sign-in tokens only as a SHA-256 value |
| `reports` | Reports without any link to an account, with the map square and not the point |
| `contacts`, `trips`, `demo_notifications` | Trusted contacts, trips in Safety Check-in, and what came of an overdue alert |
| `recent_routes` | Saved routes, only while route history is on |

The server makes missing tables and adds missing columns when it starts (`add_missing_columns` in `backend/db.py`). It never changes or removes a column.

The limits against abuse are kept only in memory. They start again from zero when the server restarts, and they work only while there is **one** server process.

## Work without a visitor

The server runs some jobs when it starts and then once a minute (`backend/services/housekeeping.py`): it deletes old report texts, records the alerts for late trips and sends their emails, closes trips that nobody ended, deletes old trips, and keeps a flood of reports from one sender from filling the database. This happens only while the server runs.

When it starts, it also loads the map in the background. Until that is ready, the first person who asks for a route waits a little.

## Protection

- When a browser says that another website sent a request, the API refuses it with a 403 and the code `bad_origin`. This holds for every request that is not a plain read. The addresses in `SHEROUTE_ALLOWED_ORIGINS` are SheRoute's own.
- A strict content policy lets the browser load scripts only from SheRoute, and pictures only from SheRoute and the map server.
- The sign-in cookie cannot be read by scripts.
- The browser is told not to keep answers of the API. Only the public map layers and the list of facilities may stay for ten minutes.
- Pages of trip links ask search engines not to list them.
- The access log is off, and the error log leaves out the messages of errors, because both could hold personal details.
- SQLite overwrites what is deleted (`secure_delete`).
- Other accounts on the same computer cannot read the database file. SheRoute sets its mode to 600 each time it opens the file. When it may not do that, for example because the file belongs to another account, the server does not start. Then run the server with that account, or give the file to the account of the server with `chown`. SheRoute does not do this for an SQLite address that begins with `file:` or for another kind of database. Protect these yourself.

## Settings

`make setup` writes them to `.env`. [.env.example](../.env.example) explains each one.

| Setting | What it does |
|---|---|
| `SHEROUTE_SECRET_KEY` | A random key. The server needs it to start. It hides internet addresses and email addresses inside the counters in memory |
| `SHEROUTE_TILE_HOST`, `VITE_TILE_URL` | Where map pictures come from. Change both together |
| `SHEROUTE_DATABASE_URL` | Another place for the database file |
| `SHEROUTE_DATA_DIR` | Another data folder |
| `SHEROUTE_SMTP_HOST`, `_PORT`, `_USERNAME`, `_PASSWORD`, `_FROM`, `_SECURITY` | The email server for overdue alerts. Without a host and a sender, nothing is sent, and the app says so |
| `SHEROUTE_ALLOWED_ORIGINS` | The addresses that people open SheRoute with. `make` sets it for your own computer |

## Limits against abuse

| What | Limit | What happens after it | Where in the code |
|---|---|---|---|
| Wrong passwords, for one email address from one internet address | 10 in 15 minutes | 429, also for the right password | `login_limiter` in `backend/main.py` |
| Passwords that are being checked or wait for it, to sign in, to register, or to change or delete an account | 4 from one internet address, 20 in all | 429 | `HASHES_FOR_ONE_ADDRESS`, `HASHES_AT_ONCE`, `HASHES_WAITING` in `backend/services/auth_service.py` |
| Route comparisons from one internet address | 30 in 1 minute | 429 | `route_limiter` in `backend/main.py` |
| Route comparisons that run or wait | 18 in all | 503 | `COMPARING_AT_ONCE`, `WAITING` in `backend/api/routes.py` |
| Searches for hotspots that run or wait. People with the same filters share one | 20 in all | 503 | `CALCULATIONS_AT_MOST` in `backend/api/map.py` |
| Wrong trip links from one internet address | 60 in 1 minute | 429 for wrong links. A link that works still opens | `shared_trip_limiter` in `backend/main.py` |
| Reports from one internet address | 5 in an hour | Nothing is refused. The report gets a mark, and moderators see it last | `REPORTS_PER_HOUR` in `backend/services/report_service.py` |
| Size of one request, counted while it arrives | 64 KB | 413 | `MAX_BODY_BYTES` in `backend/api/body_limit.py` |

A 429 has the code `rate_limited`, a 503 has the code `too_busy` and a 413 has the code `invalid_input`. All come with a message in plain words.

IPv6 addresses are counted in blocks of the size that one connection usually gets (/64).

## Settings of the methods

[methodology.md](methodology.md) explains the methods. These are their numbers.

| Setting | Value | Where in the code |
|---|---|---|
| Farthest that a start or a destination may be from a street | 500 m | `MAX_METRES_TO_ROAD` in `backend/services/route_service.py` |
| Walking speed | 4.5 km/h | `WALKING_KPH`, same file |
| Extra cost of a metre without any infrastructure | Infrastructure 100%, Balanced 50%, Shortest 0% | `EXTRA_COST`, same file |
| What counts as infrastructure when walking | 70% the walkway, 30% a place nearby | `cost_factor`, same file |
| What counts as a place nearby | Half of the street within 150 m | `NEAR_FACILITY_METRES`, `near_facility` in `backend/geo/build_leeds.py` |
| Corridor along a route in which past collisions count | 50 m | `CORRIDOR_METRES` in `backend/services/collision_service.py` |
| Verified reports in Leeds before they count in the order of routes | 30 | `LEAST_VERIFIED_REPORTS` in `backend/services/ranking_service.py` |
| Longest route that is still shown | 1.5 times the shortest one | `MAX_TIMES_LONGER` in `backend/services/route_service.py` |
| Side of a map square | 0.0025 degrees, about 250 m | `CELL_DEGREES` in `backend/geo/area.py` |
| Sensitive reports that must be in one square | 3 | `MIN_SENSITIVE_IN_CELL` in `backend/services/report_service.py` |
| Report texts are deleted after | 30 days after the decision, 90 days without one | `KEEP_MODERATED_TEXT`, `KEEP_PENDING_TEXT`, same file |
| Public reports before SheRoute looks for hotspots | 30 | `MIN_LOCAL_REPORTS` in `backend/geo/area.py` |
| Reports in a hotspot, at least | 5 | `MIN_CLUSTER_REPORTS` in `backend/services/safety_service.py` |
| Silhouette of the groups, at least | 0.70 | `MIN_SILHOUETTE`, same file |
| Radius of a hotspot | 250 m to 650 m | `MIN_RADIUS_M`, `MAX_RADIUS_M`, same file |
| Reports around a hotspot that must be inside it | 90% | `MIN_SHARE_INSIDE`, same file |
| Hotspots shown, at most | 8 | `MAX_SHOWN`, same file |
| A late trip gets its alert after | 15 minutes | `ALERT_AFTER` in `backend/services/trip_service.py` |
| A trip that nobody ends closes after | 12 hours after its arrival time | `CLOSES_AFTER`, same file |
| Closeness of a message for an answer from Rumi | 0.6, and 0.25 to suggest a question | `CLEARLY_MEANT`, `CLOSE_ENOUGH` in `backend/services/chatbot_service.py` |

## When you change something

- After a change to the API, run `npm run gen:api` in `frontend/`. It writes `frontend/src/services/api-types.ts`, so the type check finds pages that no longer fit.
- After a change to `requirements.in`, make `requirements.txt` again. The command is at the top of that file.
- Support services have one place, `backend/content/support_directory.json`. Check each number on the official page, and write the page and the date.
- Emergency numbers have one place, `frontend/src/content/emergency-contacts.json`. The pages, Rumi and the API all read it.
- When you change what is stored, change the page Settings & Privacy and [privacy.md](privacy.md) too.
- `make test` checks the server, the pages and the types. It also compares some parts of the documents with the files and the code: the tables about limits and settings on this page (but not the column "What happens after it"), the tables with results in [methodology.md](methodology.md) and [limitations.md](limitations.md), and the emergency numbers in [data-sources.md](data-sources.md). Most numbers in sentences are not checked. Read those again yourself.
