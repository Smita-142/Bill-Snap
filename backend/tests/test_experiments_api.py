import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.experiment_analytics import DATA_FILE, record_event, get_experiment_analytics


@pytest.fixture(autouse=True)
def clean_experiment_data():
    if DATA_FILE.exists():
        DATA_FILE.unlink()
    yield
    if DATA_FILE.exists():
        DATA_FILE.unlink()


def test_experiment_analytics_empty_state():
    client = TestClient(app)
    response = client.get("/api/experiments/analytics")
    assert response.status_code == 200
    data = response.json()

    assert data["experiment_name"] == "Bill Privacy Flow A/B Test"
    assert data["status"] == "running"
    assert data["total_enrolled_users"] == 0
    assert data["total_exposures"] == 0
    assert data["total_conversions"] == 0
    assert data["variations"]["control"]["exposures"] == 0
    assert data["variations"]["guided_review"]["exposures"] == 0
    assert data["comparison"]["sample_size_sufficient"] is False
    assert data["comparison"]["winner"] is None


def test_track_exposure_and_deduplication():
    client = TestClient(app)
    payload = {
        "identity_id": "user-uuid-123",
        "event_type": "exposure",
        "event_name": "$flag_exposure",
        "variant": "guided_review",
    }
    res1 = client.post("/api/experiments/track", json=payload)
    assert res1.status_code == 202
    assert res1.json()["status"] == "recorded"

    # Repeated exposure should be deduplicated
    res2 = client.post("/api/experiments/track", json=payload)
    assert res2.status_code == 202
    assert res2.json()["status"] == "deduplicated"

    # Analytics should reflect 1 enrolled, 1 exposure, 0 conversions
    analytics_res = client.get("/api/experiments/analytics")
    assert analytics_res.status_code == 200
    data = analytics_res.json()
    assert data["total_enrolled_users"] == 1
    assert data["total_exposures"] == 1
    assert data["variations"]["guided_review"]["exposures"] == 1
    assert data["variations"]["guided_review"]["conversions"] == 0


def test_conversion_attribution_and_lift():
    client = TestClient(app)

    # User 1: Control (exposure + no conversion)
    client.post("/api/experiments/track", json={
        "identity_id": "user-c-1",
        "event_type": "exposure",
        "event_name": "$flag_exposure",
        "variant": "control",
    })

    # User 2: Guided (exposure + conversion)
    client.post("/api/experiments/track", json={
        "identity_id": "user-g-1",
        "event_type": "exposure",
        "event_name": "$flag_exposure",
        "variant": "guided_review",
    })
    client.post("/api/experiments/track", json={
        "identity_id": "user-g-1",
        "event_type": "conversion",
        "event_name": "bill_saved_successfully",
        "variant": "guided_review",
    })

    analytics_res = client.get("/api/experiments/analytics")
    data = analytics_res.json()

    assert data["total_enrolled_users"] == 2
    assert data["total_exposures"] == 2
    assert data["total_conversions"] == 1
    assert data["variations"]["control"]["conversions"] == 0
    assert data["variations"]["control"]["conversion_rate"] == 0.0
    assert data["variations"]["guided_review"]["conversions"] == 1
    assert data["variations"]["guided_review"]["conversion_rate"] == 1.0
    # Small sample size should not declare a winner prematurely
    assert data["comparison"]["sample_size_sufficient"] is False
    assert data["comparison"]["winner"] is None
