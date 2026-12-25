import math
import unittest
from unittest.mock import patch

from app.services.pcmc_external_tools import PCMCMapTool
from app.services.pcmc_optimizer import generate_candidates


def _point(name: str, lon: float, lat: float, source: str = "PCMC Spatial GIS Database") -> dict:
    return {
        "matched_location": name,
        "coords": (lon, lat),
        "elevation_m": 565,
        "ward": "Test Ward",
        "land_use": "Urban Corridor",
        "avg_uhi_severity_c": 2.5,
        "flood_vulnerability": "Moderate",
        "source": source,
    }


def _offset_lat(lat: float, distance_km: float) -> float:
    return lat + math.degrees(distance_km / 6371.0)


class TestCorridorDistance(unittest.TestCase):
    def _metrics_for_distance(self, target_km: float) -> dict:
        tool = PCMCMapTool()
        base_lon, base_lat = 73.8000, 18.6300
        start = _point("Point A", base_lon, base_lat)
        end = _point("Point B", base_lon, _offset_lat(base_lat, target_km))
        with patch.object(tool, "resolve_location", side_effect=[start, end]):
            return tool.compute_corridor_metrics("Point A", "Point B")

    def test_preserves_short_and_long_positive_distances(self):
        for target_km in (0.2, 0.49, 0.5, 4.25):
            with self.subTest(target_km=target_km):
                metrics = self._metrics_for_distance(target_km)
                self.assertEqual(metrics["distance_km"], target_km)
                self.assertFalse(metrics["distance_is_assumed"])
                self.assertEqual(metrics["distance_source"], "haversine")

    def test_identical_endpoints_are_labeled_as_assumed(self):
        metrics = self._metrics_for_distance(0.0)
        self.assertEqual(metrics["distance_km"], 1.8)
        self.assertTrue(metrics["distance_is_assumed"])
        self.assertEqual(metrics["distance_source"], "assumed_identical_endpoints")

    def test_missing_or_unresolved_endpoint_is_labeled_as_assumed(self):
        tool = PCMCMapTool()
        known = _point("Wakad", 73.7600, 18.5980)
        default = _point("PCMC Metropolitan Area", 73.8000, 18.6300, source="PCMC Default Centroid")

        with patch.object(tool, "resolve_location", side_effect=[known]):
            blank = tool.compute_corridor_metrics("Wakad", "   ")
        self.assertEqual(blank["distance_km"], 1.8)
        self.assertTrue(blank["distance_is_assumed"])
        self.assertEqual(blank["distance_source"], "assumed_missing_endpoint")

        with patch.object(tool, "resolve_location", side_effect=[known, default]):
            unresolved = tool.compute_corridor_metrics("Wakad", "Unknown Place")
        self.assertEqual(unresolved["distance_km"], 1.8)
        self.assertTrue(unresolved["distance_is_assumed"])
        self.assertEqual(unresolved["distance_source"], "assumed_missing_endpoint")

    def test_downstream_optimizer_uses_returned_short_distance(self):
        short_metrics = self._metrics_for_distance(0.2)
        default_metrics = self._metrics_for_distance(1.8)
        species = [{"id": "banyan", "name": "Banyan", "db_id": "1", "co2_kg_yr": 32.0}]

        with patch("app.services.pcmc_optimizer.load_tree_species_catalog", return_value=species):
            short_candidates = generate_candidates(
                project_type="drainage",
                length_km=short_metrics["distance_km"],
                budget_crores=25.0,
                deadline_months=None,
            )
            default_candidates = generate_candidates(
                project_type="drainage",
                length_km=default_metrics["distance_km"],
                budget_crores=25.0,
                deadline_months=None,
            )

        short_cost = short_candidates[0]["estimated_cost_crores"]
        default_cost = default_candidates[0]["estimated_cost_crores"]
        self.assertLess(short_cost, default_cost)
        self.assertAlmostEqual(short_cost / default_cost, 0.2 / 1.8, delta=0.05)


if __name__ == "__main__":
    unittest.main()
