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

### Behind a proxy

`make start` ignores the address that a proxy reports, because without a proxy any visitor could invent one and get around the login limit. If you put SheRoute behind a proxy, start uvicorn yourself with the options from the `Makefile`, but replace `--no-proxy-headers` with `--proxy-headers --forwarded-allow-ips <address of the proxy>`. The proxy must set `X-Forwarded-For` and `X-Forwarded-Proto` itself and drop any values that the visitor sent. List the public address, such as `https://example.org`, in `SHEROUTE_ALLOWED_ORIGINS`.

## Test

```sh
make test   # the API, the components and the types
make e2e    # the whole app in a browser, on a phone and on a desktop, with a new database each time
```

`make e2e` builds the frontend again, so first stop a `make start` that runs from the same folder. `make dev` can stay open.

It needs the Chromium that belongs to Playwright. If you do not have it: `cd frontend && npx playwright install chromium`. When a test fails, its pictures and its trace are in `frontend/test-results`.

Each run starts a new server with its real limits, for example five reports an hour. So the tests that send reports are not made for `--repeat-each` with 3 or more.

## Map data

The roads, facilities and places come from OpenStreetMap, © OpenStreetMap contributors, under the ODbL. They are saved in [data/geographic](data/geographic/README.md), so the app does not download them. `make geo` rebuilds them.
