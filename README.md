# SheRoute

**Women’s mobility and safety, explored through evidence.**

SheRoute is a UK women’s safety and mobility research platform combining published harassment surveys, transport-safety research, historical road collisions and machine learning. ONS harassment estimates, DfT transport survey results and STATS19 records are separate evidence sources with different geographies and units. Survey findings are aggregate, not incident points; STATS19 does not measure harassment or personal safety.

This version runs on one computer, to try it out. Read [the limitations](documentation/limitations.md) before you let other people use it.

## What it does

| Page | What you can do there |
|---|---|
| UK Overview | Review the research sources, coverage and entry points |
| Harassment Intelligence | Explore published ONS harassment estimates and broad settings |
| Women’s Road Safety Explorer | Compare STATS19 casualty-level recorded sex, age and severity summaries |
| Collision Explorer | Explore historical collision records and Leeds clusters |
| ML Intelligence | Review Random Forest, K-Means and Isolation Forest experiments |
| UK Safety & Mobility Map | Open the Leeds-focused collision map; aggregate survey results are not mapped as incidents |
| Mobility Insights | Explore DfT survey tables about transport safety and mobility |
| Rumi Assistant | Ask for plain-language explanations of sources, models and limitations |
| Settings & Privacy | Manage account settings and review stored information |

An Emergency button with phone numbers is on every page. Rumi, a small helper, answers simple questions about the app.

## What it does not do

- **It does not call any route or place safe or unsafe.** There is too little data for that. When something is not known, SheRoute says so.
- **It does not contact anybody.** It sends no messages, no email and no alerts, and it cannot call for help. In an emergency, call one of the numbers yourself.
- **It does not invent data.** A new copy has no reports. The map of reports is empty until people send some and a moderator approves them.
- **Rumi is a guide, not an emergency service** and not a language model.

## Set up

You need:

- a Mac or a Linux computer. SheRoute was only tried on a Mac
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

Open **Harassment Intelligence** for ONS survey estimates, **Mobility Insights** for DfT public transport survey tables, and **Women's Road Safety Explorer** for casualty-level STATS19 comparisons. Use **Collision Explorer** and **ML Intelligence** for historical collision records and model evaluation. Survey evidence is aggregate; it is not plotted as individual incidents.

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

The evaluation results and compact collision explorer are in the repository, so the dashboard and hotspot map work without training. Saved model bundles are generated locally under the ignored `models/` folder. Run `make ml` to create them before using the severity prediction endpoint; the app explains when that endpoint is unavailable.

**The map.** `make geo` builds the streets, facilities and place names again. It downloads them from OpenStreetMap the first time and keeps the downloads in `data/raw/osm`. For newer map data, delete that folder first. [data/geographic/README.md](data/geographic/README.md) explains the files.

**The study.** `make ml` downloads about 250 MB of official records, preprocesses them, trains and evaluates the models, then writes `data/processed/ml_results.json`, `data/processed/collision_explorer.parquet` and saved model artifacts in `models/`. Model bundles are ignored by git because the Random Forest bundle is about 92 MB. Keep the generated `models/` folder on the machine running SheRoute. The app loads these artifacts and never trains during a page request. [data/README.md](data/README.md) explains the schemas, temporal split, exclusions and limitations.

**Women's experience research.** `make research-data` downloads the ONS harassment workbook (England and Wales, year ending March 2026) and DfT Personal Safety on Transport supplementary tables (Great Britain survey fieldwork in 2025). Their aggregate estimates are served separately from STATS19. They contain no precise harassment incident locations and are never turned into map pins. The published workbook tables and suppression marks are preserved for the dashboards.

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
- [Notebooks](notebooks): the study, step by step

[SheRoute_Blueprint.md](documentation/SheRoute_Blueprint.md), [SheRoute_STATS19_Dataset.md](documentation/SheRoute_STATS19_Dataset.md) and the folder [docs](docs) hold plans from before the app was built. The app differs from them in places. Where they differ, the documents above are right.
