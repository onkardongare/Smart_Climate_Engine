import sys
import types
import unittest
from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

try:
    import langgraph  # noqa: F401
except ImportError:
    _stub = types.ModuleType("app.services.pcmc_langgraph_workflow")
    _stub.run_pipeline = MagicMock()
    sys.modules.setdefault("app.services.pcmc_langgraph_workflow", _stub)

from app.api.routes.pcmc_infra import router

_app = FastAPI()
_app.include_router(router)
_client = TestClient(_app)

_SPECIES = [
    {
        "id": "banyan",
        "name": "Banyan",
        "db_id": "1",
        "species_name": "Banyan",
        "local_name": "Vad",
        "cost_per_sapling": 2500.0,
        "canopy_radius_m": 8.0,
        "heat_factor": 0.8,
        "co2_kg_yr": 22.0,
        "water_lt_day": 15.0,
        "suitable_for_roads": True,
        "suitable_for_metro": True,
        "native_to_maharashtra": True,
    }
]


class TestSimulateParkAreaValidation(unittest.TestCase):
    def _post(self, payload: dict):
        explainer = MagicMock()
        explainer.explain_candidate.return_value = "test brief"
        with (
            patch("app.services.pcmc_optimizer.load_tree_species_catalog", return_value=_SPECIES),
            patch("app.api.routes.pcmc_infra.load_tree_species_catalog", return_value=_SPECIES, create=True),
            patch("app.api.routes.pcmc_infra.get_explainer", return_value=explainer),
        ):
            return _client.post("/api/v1/infra/simulate", json=payload)

    def test_invalid_park_areas_return_422(self):
        for bad_area in (0, -1, "NaN", "Infinity", True, False, "abc"):
            with self.subTest(area_hectares=bad_area):
                resp = self._post({"project_type": "park", "length_km": 0, "area_hectares": bad_area})
                self.assertEqual(resp.status_code, 422)

    def test_invalid_simulation_fields_return_422(self):
        invalid = {
            "length_km": [-1, "NaN", "Infinity"],
            "area_hectares": [0, -1, "Infinity"],
            "budget_crores": [0, -1, "NaN"],
            "deadline_months": [0, -1],
            "road_width_target_m": [0, -1, "Infinity"],
            "tree_strip_width_m": [-1, "NaN"],
            "permeable_paving_pct": [-1, 101, "Infinity"],
        }
        for field, values in invalid.items():
            for value in values:
                with self.subTest(field=field, value=value):
                    resp = self._post({"project_type": "road", field: value})
                    self.assertEqual(resp.status_code, 422, resp.text)

    def test_weights_are_validated_and_normalized(self):
        from app.schemas.pcmc_infra import WeightOverride

        for weights in (
            {"priority_flood": -1},
            {"priority_heat": "Infinity"},
            dict.fromkeys(("priority_flood", "priority_heat", "priority_traffic", "priority_cost"), 0),
        ):
            with self.subTest(weights=weights):
                resp = self._post({"project_type": "road", "weights": weights})
                self.assertEqual(resp.status_code, 422, resp.text)
        weights = WeightOverride(priority_flood=2, priority_heat=1, priority_traffic=1, priority_cost=0)
        self.assertEqual(weights.priority_flood, 0.5)
        self.assertAlmostEqual(sum(weights.model_dump().values()), 1.0)
        resp = self._post({"project_type": "road", "tree_strip_width_m": 0, "permeable_paving_pct": 100,
                           "weights": {"priority_flood": 2, "priority_heat": 1, "priority_traffic": 1, "priority_cost": 0}})
        self.assertEqual(resp.status_code, 200, resp.text)
        for candidate in resp.json()["data"]["candidates"]:
            self.assertGreaterEqual(candidate["score"], 0)
            self.assertLessEqual(candidate["score"], 1)

    def test_valid_park_areas_succeed(self):
        for area in (0.75, 2.5, 7):
            with self.subTest(area_hectares=area):
                resp = self._post({"project_type": "park", "length_km": 0, "area_hectares": area})
                self.assertEqual(resp.status_code, 200)
                candidates = resp.json()["data"]["candidates"]
                self.assertEqual(max(c["area_hectares"] for c in candidates), float(area))

    def test_omitted_park_area_uses_defaults(self):
        resp = self._post({"project_type": "park", "length_km": 0})
        self.assertEqual(resp.status_code, 200)
        candidates = resp.json()["data"]["candidates"]
        self.assertEqual(sorted(c["area_hectares"] for c in candidates), [1.5, 2.5, 3.5])

    def test_road_request_preserves_existing_behavior(self):
        resp = self._post({"project_type": "road", "length_km": 2.0})
        self.assertEqual(resp.status_code, 200)
        self.assertGreater(resp.json()["data"]["count"], 0)

    def test_road_width_increase_affects_deadline_estimation(self):
        resp = self._post(
            {
                "project_type": "road",
                "length_km": 2.0,
                "deadline_months": 10,
                "budget_crores": 100.0,
                "permeable_paving_pct": 20.0,
                "tree_strip_width_m": 1.5,
            }
        )
        self.assertEqual(resp.status_code, 200)
        candidates = resp.json()["data"]["candidates"]
        by_width = {}
        for c in candidates:
            by_width.setdefault(c["road_width_increase_m"], set()).add(
                (c["estimated_duration_months"], c["within_deadline"])
            )
        self.assertEqual(by_width[2.0], {(10, True)})
        self.assertEqual(by_width[4.0], {(11, False)})
        self.assertEqual(by_width[6.0], {(12, False)})
