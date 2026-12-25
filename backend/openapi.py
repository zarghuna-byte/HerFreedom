"""Prints the API description as JSON. `npm run gen:api` turns it into TypeScript types."""

import json
import secrets

from backend.config import Settings
from backend.main import create_app

if __name__ == "__main__":
    # The key is thrown away. It is only here because the app does not start without one.
    print(json.dumps(create_app(Settings(_env_file=None, secret_key=secrets.token_hex())).openapi()))
