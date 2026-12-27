"""Saved outputs and CPU-friendly inference for the UK road-collision study."""

import logging
import math
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Query, Request

from backend.api.errors import ApiError
from backend.config import REPO_ROOT
from backend.schemas.ml import (
    RESULTS_FILE, Anomalies, CollisionExplorer, Hotspots, MlResults, SeverityPrediction, SeverityPredictionRequest,
)
from backend.ml.casualty_analysis import casualty_summary

router = APIRouter(prefix="/api/models", tags=["models"])
logger = logging.getLogger(__name__)

EXPLORER_FILE = Path("processed") / "collision_explorer.parquet"
MODELS_DIR = Path("models")
SEVERITY_FILE = MODELS_DIR / "severity_classifier.joblib"


@lru_cache(maxsize=2)
def _explorer(path: str, modified: int):
    """Read the compact processed artifact once per process, not once per map request."""
    del modified  # part of the cache key; a retraining run invalidates the cached table
    import pandas as pd

    return pd.read_parquet(path)


@lru_cache(maxsize=2)
def _severity_model(path: str, modified: int) -> dict:
    del modified
    import joblib

    return joblib.load(path)


def _results(request: Request) -> MlResults:
    file = request.app.state.settings.data_dir / RESULTS_FILE
    try:
        return MlResults.model_validate_json(file.read_bytes())
    except (OSError, ValueError) as error:
        logger.warning("Cannot use %s (%s). Run `make ml` to write it again.", RESULTS_FILE, type(error).__name__)
        raise ApiError(
            503,
            "results_missing",
            "We cannot show the results of the UK road-collision study right now. The rest of SheRoute works as usual.",
        ) from None


@router.get("/metrics")
def metrics(request: Request) -> MlResults:
    return _results(request)


@router.get("/hotspots")
def hotspots(request: Request) -> Hotspots:
    """The fitted Leeds K-Means analysis and its actual centres and validation."""
    return _results(request).hotspots


@router.get("/anomalies")
def anomalies(request: Request) -> Anomalies:
    """Isolation Forest counts, conditions and methodological checks."""
    return _results(request).anomalies


@router.get("/casualties")
def casualties(request: Request) -> dict:
    """Aggregated casualty-level STATS19 sex/age summaries; unknown codes stay separate."""
    try:
        data_dir = request.app.state.settings.data_dir
        return casualty_summary(data_dir / "raw", data_dir / "processed" / EXPLORER_FILE)
    except (OSError, ValueError) as error:
        logger.warning("Cannot read STATS19 casualty files (%s). Run `make ml` to download them.", type(error).__name__)
        raise ApiError(503, "results_missing", "Casualty analysis is unavailable until STATS19 data are downloaded.") from None


@router.get("/explore", response_model=CollisionExplorer)
def explore(
    request: Request,
    year: int | None = Query(default=None, ge=2021, le=2025),
    anomalies_only: bool = False,
    cluster: int | None = Query(default=None, ge=1, le=20),
    severity: int | None = Query(default=None, ge=1, le=3),
    area: str | None = Query(default=None, pattern="^leeds$"),
    limit: int = Query(default=500, ge=1, le=2000),
    offset: int = Query(default=0, ge=0),
) -> CollisionExplorer:
    """Filter genuine collision rows for the interactive map; no population risk is implied."""
    data_dir = request.app.state.settings.data_dir
    file = data_dir / EXPLORER_FILE
    try:
        table = _explorer(str(file), file.stat().st_mtime_ns)
    except (OSError, ValueError) as error:
        logger.warning("Cannot use collision explorer (%s). Run `make ml` to write it again.", type(error).__name__)
        raise ApiError(503, "results_missing", "Map exploration is not available until the STATS19 pipeline has run.") from None
    filtered = table
    if year is not None:
        filtered = filtered[filtered["collision_year"] == year]
    if anomalies_only:
        filtered = filtered[filtered["is_anomaly"]]
    if cluster is not None:
        filtered = filtered[filtered["hotspot_cluster"] == cluster]
    if severity is not None:
        filtered = filtered[filtered["collision_severity"] == severity]
    if area == "leeds" or cluster is not None:
        filtered = filtered[filtered["local_authority_ons_district"] == "E08000035"]
    total = len(filtered)
    # A fixed shuffle avoids drawing the first chunk of a time-ordered national file, while
    # keeping pages repeatable for the same filters and small enough for a mobile map.
    filtered = filtered.sample(frac=1, random_state=42)
    page = filtered.iloc[offset : offset + limit]
    records = page.astype(object).where(page.notna(), None).to_dict("records")
    return CollisionExplorer(
        total=total,
        years=sorted(int(value) for value in table["collision_year"].unique()),
        year=year,
        anomalies_only=anomalies_only,
        cluster=cluster,
        records=records,
        note=(
            "Historical police-recorded road collisions in Great Britain. These records describe road safety, "
            "not harassment, gender-based violence, personal safety or future collisions."
        ),
    )


@router.post("/predict/severity", response_model=SeverityPrediction)
def predict_severity(body: SeverityPredictionRequest, request: Request) -> SeverityPrediction:
    """Use the saved temporal-holdout Random Forest; the app never trains during a request."""
    file = REPO_ROOT / SEVERITY_FILE
    try:
        saved = _severity_model(str(file), file.stat().st_mtime_ns)
    except (OSError, ValueError, KeyError) as error:
        logger.warning("Cannot load the saved severity model (%s). Run `make ml` to write it again.", type(error).__name__)
        raise ApiError(503, "results_missing", "Severity estimates are unavailable until the STATS19 pipeline has run.") from None
    encoder, model = saved["encoder"], saved["random_forest"]
    allowed = {key for key in encoder.inputs if key != "hour"}
    allowed.add("hour")
    if unexpected := body.features.keys() - allowed:
        raise ApiError(422, "invalid_input", f"Unknown contextual feature: {sorted(unexpected)[0]}.")
    row = {name: None for columns in encoder.inputs.values() for name in columns}
    for name, value in body.features.items():
        if name == "hour":
            if value is not None and not 0 <= value < 24:
                raise ApiError(422, "invalid_input", "Hour must be between 0 and 23.")
            if value is not None:
                row["hour_sin"] = math.sin(2 * math.pi * value / 24)
                row["hour_cos"] = math.cos(2 * math.pi * value / 24)
        else:
            row[name] = value
    import pandas as pd

    matrix = encoder.transform(pd.DataFrame([row]))
    probabilities = model.predict_proba(matrix)[0]
    predicted = int(model.classes_[int(probabilities.argmax())])
    labels = {1: "Fatal", 2: "Serious", 3: "Slight"}
    return SeverityPrediction(
        predicted_code=predicted,
        predicted_label=labels[predicted],
        probabilities={
            labels[int(code)]: float(probability)
            for code, probability in zip(model.classes_, probabilities, strict=True)
        },
        note=(
            "An experimental estimate of the severity category recorded in historical data. It is not a prediction "
            "of whether a collision will happen, and must not be used to judge a route or a person's safety."
        ),
    )
