"""Results of the UK road-collision study. This only reads a saved file: no model runs in the app."""

import logging

from fastapi import APIRouter, Request

from backend.api.errors import ApiError
from backend.schemas.ml import RESULTS_FILE, MlResults

router = APIRouter(prefix="/api/models", tags=["models"])
logger = logging.getLogger(__name__)


@router.get("/metrics")
def metrics(request: Request) -> MlResults:
    file = request.app.state.settings.data_dir / RESULTS_FILE
    try:
        return MlResults.model_validate_json(file.read_bytes())
    except (OSError, ValueError) as error:  # not there, not readable, or not the expected content
        logger.warning("Cannot use %s (%s). Run `make ml` to write it again.", RESULTS_FILE, type(error).__name__)
        raise ApiError(
            503,
            "results_missing",
            "We cannot show the results of the UK road-collision study right now. The rest of SheRoute works as usual.",
        ) from None
