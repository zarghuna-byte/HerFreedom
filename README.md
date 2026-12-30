# SheRoute

**A journey planner for women in Leeds that shows its evidence.**

Say where you are going and what matters to you. SheRoute finds the ways there, compares them on travel time, past road collisions, mapped walkways and community reports, and explains the order with every number. Along the way it offers checked support services, a map, community reports and a check-in that you can share.

It does not say that a route is safe. Nobody has the data for that, and SheRoute says so.

This version runs on one computer, to try it out. Read [the limitations](documentation/limitations.md) before you let other people use it. [The implementation status](documentation/implementation-status.md) says what is finished and what is not.

## What it does

| Page | What you can do there |
|---|---|
| Dashboard | Type a destination, see your open trip and recent routes, find support services that are open day and night |
| SafeRoute | Compare up to three ways on foot or by car, weigh what matters to you, see why one comes first, read directions |
| Safety Map | See reports, help places, transport, walkways, lighting and past road collisions, each as its own layer |
| Nearby Help | Support services that were checked against official pages, and places close to you from OpenStreetMap |
| Safety Check-in | Set an arrival time, share a link, check in, arrive or cancel. One email to a contact if you are late, where email is set up |
| Community Reports | Report a concern without an account. A moderator reads it first |
| Moderation | Moderator-only queue for checking community reports before they become public |
| Insights | The research behind it: Reports in numbers, Transport Research, ML Research, Women’s Road Safety Research and Harassment Research |
| Rumi Assistant | A guide with prepared answers. After a comparison it explains your routes with their real numbers |
| Settings & Privacy | Account, trusted contacts, route history, your data as a file, and what is stored for how long |

An Emergency button with phone numbers is on every page.

## What it does not do

- **It does not call any route or place safe or unsafe.** There is too little data for that. When something is not known, SheRoute says so.
- **It does not call for help.** Without an email server it contacts nobody at all. In an emergency, call 999 yourself.
- **It does not mix its sources.** Road collisions are about traffic, not harassment. Survey results are never points on a map.
- **It does not invent data.** A new copy has no reports. The map of reports is empty until people send some and a moderator approves them.
- **Rumi is a guide, not an emergency service** and not a language model.

## Set up

You need:

- a Mac, a Linux computer or Windows. On Windows, see [below](#windows)
- [uv](https://docs.astral.sh/uv/getting-started/installation/). It also downloads Python 3.13 if your computer does not have it
- [Node.js](https://nodejs.org/) 26, or a current 24 or 22 release
- `git` and `make`. On a Mac, `xcode-select --install` installs both
- an internet connection, for the set-up and for the pictures of the map

Then, in a terminal:

```sh
git clone <address of this repository> sheroute
cd sheroute
make setup
```

The address is behind the **Code** button on the page of this repository. `make setup` installs the packages in the project folder, in `.venv` and `frontend/node_modules`, and creates `.env` with a random secret key. It never replaces an existing `.env`. Two things are outside the folder: Python itself, and the downloads that uv and npm keep in your home folder.

### Windows

Windows has no `make`. The script `scripts/windows.ps1` does the same with Python 3.12 or 3.13 and Node.js. In PowerShell, in the project folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows.ps1 setup
powershell -ExecutionPolicy Bypass -File scripts\windows.ps1 start
```

Then open http://localhost:8010. Keep the project in a short path, such as `C:\SheRoute`. Windows cannot load some packages from a very long one. The other words are `test`, `ml` and `research`.

## Run

```sh
make start
```

Wait for the line `Uvicorn running on http://127.0.0.1:8010`. Then open http://localhost:8010 in a browser. To stop SheRoute, press Ctrl+C in the terminal.

Only your own computer can open this address. The first start creates the database, the file `sheroute.db` in the project folder. To begin again with an empty one, stop SheRoute and delete that file.

If another program already uses the port, take another one: `make start API_PORT=9000`.

### Update

Stop SheRoute first. Then, in the project folder:

```sh
git pull
make setup
make start
```

Your `.env` and your database stay as they are. SheRoute does not change the tables of an older database. When an update changes them, you have to start with a new file or change the old one by hand, so make a copy of `sheroute.db` before you update.

## First steps in the app

Open **SafeRoute**, choose a start and a destination in Leeds, and press **Find routes**. Then open "How this order was made" under the routes.

To read reports as a moderator, make a moderator account in the terminal: `.venv/bin/python -m backend.cli create-moderator you@example.org`. On Windows, the Python is `.venv\Scripts\python.exe`. Then **Moderation** is in the menu.

## Commands

| Command | What it does |
|---|---|
| `make setup` | Installs everything, and creates `.env` |
| `make start` | Builds the pages and runs the whole app on http://localhost:8010 |
| `make dev` | For work on the code: open http://localhost:5183. Changes appear at once. The API runs on port 8010 |
| `make test` | Tests the server, the pages and the types, and compares some tables in the documents with the files and the code |
| `make e2e` | Tests the whole app in a browser |
| `make ml` | Runs the UK road-collision study again |
| `make research-data` | Downloads official ONS and DfT aggregate research workbooks |
| `make notebooks` | Runs the five notebooks of the study again |

`make dev` takes other ports too: `make dev API_PORT=9000 WEB_PORT=9001`.

## Settings

They are in `.env`, and [.env.example](.env.example) explains them. Never share `.env` or put it into git.

**Emails for overdue trips.** Set `SHEROUTE_SMTP_HOST`, `SHEROUTE_SMTP_FROM` and, if your provider needs them, the user name and the password. Without them SheRoute contacts nobody, and the pages say so.

### Behind a proxy

`make start` ignores the address that a proxy reports, because without a proxy any visitor could invent one and get around the login limit. If you put SheRoute behind a proxy, start uvicorn yourself. Build the pages first, also after each update: `cd frontend && npm run build`. The server looks for them only when it starts. Then use the options from the `Makefile`, but replace `--no-proxy-headers` with `--proxy-headers --forwarded-allow-ips <address of the proxy>`. The proxy must set `X-Forwarded-For` and `X-Forwarded-Proto` itself and drop any values that the visitor sent. List the public address, such as `https://example.org`, in `SHEROUTE_ALLOWED_ORIGINS`.

Turn off the access log of the proxy as well. SheRoute keeps none, because the addresses of some requests hold what a visitor typed into a search, or the secret part of a trip link. [The privacy document](documentation/privacy.md) has more advice for people who run SheRoute for others.

## Test

```sh
make test   # the API, the components and the types
make e2e    # the whole app in a browser, on a phone and on a desktop, with a new database each time
```

`make e2e` builds the frontend again, so first stop a `make start` that runs from the same folder: both use the folder `frontend/dist`. `make dev` can stay open.

It needs the Chromium that belongs to Playwright. If you do not have it: `cd frontend && npx playwright install chromium`. When a test fails, its pictures and its trace are in `frontend/test-results`.

Each run starts a new server with its real limits, for example five reports an hour. So the tests that send reports are not made for `--repeat-each` with 3 or more.

## Build the data again

The evaluation results, the collision records for the map, the casualty totals and the survey tables are in the repository, so every page works without training. Saved model bundles are generated locally under the ignored `models/` folder. Run `make ml` to create them before using the severity prediction endpoint; the app explains when that endpoint is unavailable.

**The map.** `make geo` builds the streets, facilities and place names again. It downloads them from OpenStreetMap the first time and keeps the downloads in `data/raw/osm`. For newer map data, delete that folder first. [data/geographic/README.md](data/geographic/README.md) explains the files.

**The study.** `make ml` downloads about 250 MB of official records, preprocesses them, trains and evaluates the models, then writes `data/processed/ml_results.json`, `data/processed/collision_explorer.parquet` and saved model artifacts in `models/`. Model bundles are ignored by git because the Random Forest bundle is about 88 MB. Keep the generated `models/` folder on the machine running SheRoute. The app loads these artifacts and never trains during a page request. [data/README.md](data/README.md) explains the schemas, temporal split, exclusions and limitations.

**The study in numbers.** Snapshot generated 29 December 2026 from the 2021–2025 STATS19 files; exact places in `data/processed/ml_results.json` and `docs/SheRoute_ML_Experiment_Report.md`.

| Part | Data | Method | Main result |
|---|---|---|---|
| Recorded collision severity | 513,748 collisions in Great Britain; 311,298 train (2021–2023), 100,927 tune (2024), 101,523 test (2025) | Random forest, with logistic regression and most-frequent baselines | Random forest: 0.3962 macro-F1, 0.4841 balanced accuracy, 0.0620 fatal precision. Logistic regression: 0.3443 macro-F1, 0.5006 balanced accuracy |
| Leeds collision groups | 5,903 collisions in Leeds, 2021–2024 | K-Means on easting/northing; k=4…20 | 13 groups, silhouette 0.3951; 5.8% of 1,395 collisions in 2025 within 500 m of a centre, versus 8.0% for random centres |
| Unusual records | 513,748 collisions, 2021–2025 | Isolation forest at 1% contamination | 5,138 flagged (1%); repeat overlap 0.669; bus/coach 25.3% of flagged vs 2.9% overall |

The severity model is weak, especially for fatal collisions. These are descriptive road-collision results, not harassment data and not a prediction that a place or route is safe. K-Means groups and unusual records are shown beside a route but do not change its order; the random forest is not used in route comparison.

**Women's experience research.** `make research-data` downloads the ONS harassment workbook (England and Wales, year ending March 2026) and DfT Personal Safety on Transport supplementary tables (Great Britain survey fieldwork in 2025). It writes the tables that the pages show to `data/processed`. Their aggregate estimates are served separately from STATS19. They contain no precise harassment incident locations and are never turned into map pins. The published workbook tables and suppression marks are preserved for the dashboards.

The UK collision map shows historical road-safety evidence only. Survey findings remain aggregate. No model or map layer tells a person whether a location or route is safe.

**The notebooks.** `make notebooks` needs the files that `make ml` downloads. It took about 12 minutes on a busy laptop and up to 2.6 GB of memory.

After each of these, run `make test`. It fails when a notebook, or a table of results in the documents, still shows numbers from the old data. It does not check most numbers in sentences. [architecture.md](documentation/architecture.md#when-you-change-something) says exactly what it compares.

## Licences

- **Map data:** © OpenStreetMap contributors, under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).
- **UK road collisions:** Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- **Community reports:** the file with the public ones is under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Software and fonts from others:** [data-sources.md](documentation/data-sources.md) lists them. Each build writes their licence texts into `frontend/dist/licences.txt`. After `make start` you can read them at http://localhost:8010/licences.txt. One of them, react-leaflet, has a licence with conditions about how it may be used.
- **SheRoute's own code** is under the [MIT licence](LICENSE). You may use, change and share it if you keep the text of the licence with it. This is only about the code: the map data, the UK data, the community reports and the parts from others keep their own licences.

## Read more

- [Architecture](documentation/architecture.md): the parts, the folders, the settings and the limits
- [Methodology](documentation/methodology.md): how routes, groups of reports, Rumi and the study work
- [Data sources](documentation/data-sources.md): where everything comes from, with licences and emergency numbers
- [Privacy](documentation/privacy.md): what is stored, for how long, and who can see it
- [Limitations](documentation/limitations.md): what SheRoute cannot do, and what was not tested
- [ML experiment report](docs/SheRoute_ML_Experiment_Report.md): the full UK road-collision study with methods, results and figures
- [Notebooks](notebooks): the study, step by step

[SheRoute_Blueprint.md](documentation/SheRoute_Blueprint.md), [SheRoute_STATS19_Dataset.md](documentation/SheRoute_STATS19_Dataset.md) and [docs/superpowers](docs/superpowers) hold plans from before the app was built. The app differs from them in places. Where they differ, the documents above are right. [docs](docs) also holds the ML experiment report and its figures.
