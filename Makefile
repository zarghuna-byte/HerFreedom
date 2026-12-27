API_PORT ?= 8010
WEB_PORT ?= 5183
export API_PORT WEB_PORT

SHEROUTE_ALLOWED_ORIGINS ?= http://localhost:$(API_PORT),http://127.0.0.1:$(API_PORT),http://localhost:$(WEB_PORT),http://127.0.0.1:$(WEB_PORT)

# Keep the access log off. It would record visitors' IP addresses and the pages they open.
# Keep proxy headers off. Without a proxy, any visitor can write them and so get around the login limit.
# Each visitor needs an open file or two, and a Mac allows 256. So raise that first, where it is allowed.
SERVER = [ "$$(ulimit -S -n)" -lt 4096 ] 2>/dev/null && ulimit -S -n 4096 2>/dev/null; exec env SHEROUTE_ALLOWED_ORIGINS="$(SHEROUTE_ALLOWED_ORIGINS)" .venv/bin/uvicorn backend.main:create_app --factory --no-access-log --no-proxy-headers --host 127.0.0.1 --port $(API_PORT)

.PHONY: setup dev dev-api dev-web start test geo ml research-data

# Install everything the app needs.
setup: .env
	uv venv --python 3.13 --allow-existing .venv
	uv pip install --python .venv -r requirements-dev.txt
	cd frontend && npm ci

# Created once, with a new random key. An existing .env is never replaced, even by `make -B`.
.env:
	@test -e $@ || (umask 077 && sed "s/^SHEROUTE_SECRET_KEY=.*/SHEROUTE_SECRET_KEY=$$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')/" .env.example > $@)

# API and frontend with live reload.
dev:
	@$(MAKE) --no-print-directory -j2 dev-api dev-web

dev-api:
	$(SERVER) --reload --reload-dir backend

dev-web:
	cd frontend && exec npm run dev

# Build the frontend and serve the whole app from one address.
start:
	cd frontend && npm run build
	$(SERVER)

test:
	.venv/bin/python -m pytest backend
	cd frontend && npm test
	cd frontend && npm run typecheck

# Rebuild the Leeds pilot map snapshot in data/geographic from OpenStreetMap.
geo:
	.venv/bin/python -m backend.geo.build_leeds

# The UK road-collision study: get the files that are missing (about 250 MB), train, score and write
# data/processed/ml_results.json. One thread for the maths library keeps the numbers the same in every run.
.PHONY: ml
ml:
	env OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1 .venv/bin/python -m backend.ml.evaluate

# Download ONS harassment and DfT public-transport safety aggregate tables.
research-data:
	.venv/bin/python -m backend.research.download

# Run the five notebooks from top to bottom and save what they show in the same files. They need the raw files, so run
# `make ml` first. The settings are the same as there, so the numbers are too.
.PHONY: notebooks
notebooks:
	env OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1 .venv/bin/python -m notebooks.run

# Browser tests. They run `make start` on a free port, with a new database in a folder that goes away at the end.
# That builds the frontend again, so first stop a `make start` that runs from this folder. `make dev` can stay open.
# For some of the tests: make e2e ARGS="reports --project=phone"
.PHONY: e2e
e2e:
	@cd frontend && exec node_modules/.bin/playwright test $(ARGS)
