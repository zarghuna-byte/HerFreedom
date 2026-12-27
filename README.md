# SheRoute

**Your journey. Your choices. Your safety.**

SheRoute combines a UK road-safety machine-learning study with community mobility tools. The research uses official STATS19 collision, vehicle and casualty records from Great Britain. Existing SafeRoute, community reports and support-facility tools remain scoped to Peshawar and are kept separate from those collision records. STATS19 does not measure harassment or women's personal safety.

This version runs on one computer, to try it out. Read [the limitations](documentation/limitations.md) before you let other people use it.

## What it does

| Page | What you can do there |
|---|---|
| Command Center | See your trip and community updates, plus a dataset-backed snapshot of the UK STATS19 models |
| SafeRoute | Compare up to three ways between two places, with facts about each |
| Safety Map | See public reports, groups of reports, mapped walkways and lighting, and facilities |
| Risk Intelligence | Explore temporal Random Forest evaluation, Leeds K-Means clusters, Isolation Forest findings and filtered collision records |
| Nearby Help | Find hospitals, clinics, police stations, pharmacies, fire stations and transport stops near a point |
| Safety Check-in | Plan a trip, press "I'm OK" on the way, and share a link to the trip |
| Community Reports | Report a problem at a place, without your name |
| Reports & Insights | See the public reports in charts, and download them |
| Settings & Privacy | Change your account, and read what is stored |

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

You can do steps 1 to 4 without an account.

1. Press **Explore SheRoute** on the first page.
2. Open **SafeRoute**. Type `Lady Reading Hospital` as the start and choose it from the list. Do the same with `University of Peshawar` as the destination. The list can hold several places with one name, and the map gives some names in Urdu first. Press **Compare routes**. Each option says what is known about it and what is not.
3. Open **Safety Map**, and press on the map to read about the area around a point.
4. Open **Community Reports**, fill in the form and press **Send report**. The report then waits for a moderator. The next section shows how to approve it.
5. Create an account, and open **Safety Check-in**. Say where you are going and when you expect to arrive, choose **Share this trip with a link**, and press **Start trip**. Then press **I'm OK**, and open the link in another browser window to see what others see. The alert to a contact is simulated. Nobody gets a message.

### Create a moderator

A moderator reads reports before they become public. Moderators are made in the terminal, never in the app. Open a second terminal in the project folder:

```sh
.venv/bin/python -m backend.cli create-moderator moderator@example.org
```

Use your own address in place of the example. The command asks twice for a password of 10 to 128 characters. Then sign in with it in the app, and open **Moderation** in the menu.

Most reports are public as soon as they are approved. Reports about harassment or worrying conditions appear only in the next month, and only when there are at least three in the same area.

If the address already has an account, the command changes nothing and tells you so. SheRoute does not confirm email addresses, so make sure that the account belongs to the right person. Then add `--promote-existing`.

## Commands

| Command | What it does |
|---|---|
| `make setup` | Installs everything, and creates `.env` |
| `make start` | Builds the pages and runs the whole app on http://localhost:8010 |
| `make dev` | For work on the code: open http://localhost:5183. Changes appear at once. The API runs on port 8010 |
| `make test` | Tests the server, the pages and the types, and compares some tables in the documents with the files and the code |
| `make e2e` | Tests the whole app in a browser |
| `make geo` | Builds the map data again |
| `make ml` | Runs the UK road-collision study again |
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

The UK model analysis and map are historical road-safety evidence. The route planner and community reporting tools still use the separate Peshawar OSM snapshot; they do not consume STATS19 records. UK collision counts do not measure exposure, harassment, gender-based violence or future route risk.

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
