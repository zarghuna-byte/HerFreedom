# SheRoute

**Your journey. Your choices. Your safety.**

A travel-safety web app for women in Peshawar. This version is being built step by step.

## Set up

You need [uv](https://docs.astral.sh/uv/), Node.js (26, or a current 24 or 22 release) and `make`.

```sh
make setup
```

This installs everything inside the project folder and creates `.env` with a random secret key. It never replaces an existing `.env`.

## Run

```sh
make start   # the whole app on http://localhost:8010
make dev     # live reload: open http://localhost:5183, API on port 8010
```

To use other ports: `make dev API_PORT=9000 WEB_PORT=9001`.

## Test

```sh
make test
```

## Map data

The roads, facilities and places come from OpenStreetMap, © OpenStreetMap contributors, under the ODbL. They are saved in [data/geographic](data/geographic/README.md), so the app does not download them. `make geo` rebuilds them.
