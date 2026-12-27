"""Public endpoints over saved, location-safe STATS19 outputs."""

import pandas as pd
import numpy as np
import pytest
from types import SimpleNamespace

from backend.api import models as model_api
from backend.api.errors import ApiError
from backend.api.models import _explorer, _severity_model
from backend.schemas.ml import SeverityPredictionRequest


def request_for(data_dir):
    return SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(settings=SimpleNamespace(data_dir=data_dir))))


def test_filtered_explorer_returns_only_matching_leeds_records(tmp_path):
    data_dir = tmp_path / "data"
    path = data_dir / "processed" / "collision_explorer.parquet"
    path.parent.mkdir(parents=True)
    pd.DataFrame([
        {
            "collision_index": "a", "collision_year": 2022, "latitude": 53.8, "longitude": -1.5,
            "local_authority_ons_district": "E08000035", "collision_severity": 2, "hour": 8.0,
            "month": 1.0, "speed_limit": 30.0, "light_conditions": 1.0, "weather_conditions": 1.0,
            "road_surface_conditions": 1.0, "urban_or_rural_area": 1.0, "number_of_vehicles": 2.0,
            "is_anomaly": True, "hotspot_cluster": 1,
        },
        {
            "collision_index": "b", "collision_year": 2023, "latitude": 53.8, "longitude": -1.5,
            "local_authority_ons_district": "E08000035", "collision_severity": 3, "hour": 9.0,
            "month": 2.0, "speed_limit": 20.0, "light_conditions": 1.0, "weather_conditions": 1.0,
            "road_surface_conditions": 1.0, "urban_or_rural_area": 1.0, "number_of_vehicles": 1.0,
            "is_anomaly": False, "hotspot_cluster": 1,
        },
        {
            "collision_index": "c", "collision_year": 2022, "latitude": 51.5, "longitude": -0.1,
            "local_authority_ons_district": "E09000033", "collision_severity": 3, "hour": 10.0,
            "month": 3.0, "speed_limit": 20.0, "light_conditions": 1.0, "weather_conditions": 1.0,
            "road_surface_conditions": 1.0, "urban_or_rural_area": 1.0, "number_of_vehicles": 1.0,
            "is_anomaly": True, "hotspot_cluster": None,
        },
    ]).to_parquet(path, index=False)
    _explorer.cache_clear()

    response = model_api.explore(
        request_for(data_dir), year=2022, anomalies_only=True, cluster=1, severity=None, area=None, limit=500, offset=0
    )

    assert response.total == 1
    assert [row.collision_index for row in response.records] == ["a"]
    assert response.records[0].hotspot_cluster == 1
    assert "not harassment" in response.note


def test_explorer_missing_data_returns_clear_service_error(tmp_path):
    with pytest.raises(ApiError) as caught:
        model_api.explore(request_for(tmp_path / "data"))
    assert caught.value.status_code == 503
    assert caught.value.code == "results_missing"


def test_saved_model_loader_reads_joblib_artifact(tmp_path):
    path = tmp_path / "severity.joblib"
    _severity_model.cache_clear()
    import joblib

    joblib.dump({"test_marker": [1, 2, 3]}, path)
    assert _severity_model(str(path), path.stat().st_mtime_ns) == {"test_marker": [1, 2, 3]}


def test_severity_endpoint_uses_saved_model_contract_and_explains_its_scope(monkeypatch, tmp_path):
    class Encoder:
        inputs = {"hour": ("hour_sin", "hour_cos"), "speed_limit": ("speed_limit",)}

        def transform(self, frame):
            assert frame.iloc[0]["speed_limit"] == 30
            return np.zeros((1, 3))

    class Forest:
        classes_ = np.array([1, 2, 3])

        def predict_proba(self, matrix):
            assert matrix.shape == (1, 3)
            return np.array([[0.1, 0.7, 0.2]])

    artifact = tmp_path / "models" / "severity_classifier.joblib"
    artifact.parent.mkdir()
    artifact.touch()
    monkeypatch.setattr(model_api, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(model_api, "_severity_model", lambda *_: {"encoder": Encoder(), "random_forest": Forest()})

    response = model_api.predict_severity(
        SeverityPredictionRequest(features={"hour": 8, "speed_limit": 30}), request_for(tmp_path / "data")
    )

    assert response.predicted_label == "Serious"
    assert response.probabilities == {"Fatal": 0.1, "Serious": 0.7, "Slight": 0.2}
    assert "not a prediction of whether a collision will happen" in response.note


def test_severity_endpoint_rejects_unknown_features(monkeypatch, tmp_path):
    artifact = tmp_path / "models" / "severity_classifier.joblib"
    artifact.parent.mkdir()
    artifact.touch()
    monkeypatch.setattr(model_api, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(
        model_api,
        "_severity_model",
        lambda *_: {"encoder": type("Encoder", (), {"inputs": {}})(), "random_forest": object()},
    )
    with pytest.raises(ApiError) as caught:
        model_api.predict_severity(
            SeverityPredictionRequest(features={"police_force": 1}), request_for(tmp_path / "data")
        )
    assert caught.value.status_code == 422
    assert caught.value.code == "invalid_input"
