import unittest
from unittest.mock import patch

from app.services.pcmc_optimizer import _apply_deadline_ranking, generate_candidates


class TestParkCandidates(unittest.TestCase):
    def parks(self, **kwargs):
        species = {"id": "banyan", "name": "Banyan", "db_id": "1"}
        with patch("app.services.pcmc_optimizer.load_tree_species_catalog", return_value=[species]):
            return generate_candidates("park", 0, 100, None, **kwargs)

    def test_default_areas(self):
        self.assertEqual(sorted(p["area_hectares"] for p in self.parks()), [1.5, 2.5, 3.5])

    def test_designs_scale_to_site(self):
        for area in (0.75, 2.5, 7.0):
            with self.subTest(area=area):
                parks = self.parks(area_hectares=area)
                sizes = sorted(p["area_hectares"] for p in parks)
                self.assertEqual(len(set(sizes)), 3)
                self.assertEqual(sizes[-1], area)
                for park in parks:
                    size = park["area_hectares"]
                    self.assertTrue(0 < size <= area)
                    self.assertEqual(park["trees_count"], int(size * 140))

    def test_invalid_area(self):
        for area in (0, -1, float("nan"), float("inf")):
            with self.subTest(area=area), self.assertRaisesRegex(ValueError, "area_hectares"):
                self.parks(area_hectares=area)


class TestDeadlineRanking(unittest.TestCase):
    def _parks(self, deadline_months):
        species = {"id": "banyan", "name": "Banyan", "db_id": "1"}
        with patch("app.services.pcmc_optimizer.load_tree_species_catalog", return_value=[species]):
            return generate_candidates("park", 0, 100, deadline_months)

    def test_unspecified_deadline_preserves_score_order(self):
        parks = self._parks(None)
        scores = [p["score"] for p in parks]
        self.assertEqual(scores, sorted(scores, reverse=True))
        for p in parks:
            self.assertIsNotNone(p["estimated_duration_months"])
            self.assertEqual(p["deadline_status"], "not_specified")
            self.assertIsNone(p["within_deadline"])

    def test_short_and_long_deadlines_label_and_rank(self):
        short = self._parks(6)
        self.assertTrue(short[0]["within_deadline"])
        self.assertEqual(short[0]["deadline_status"], "within_deadline")
        self.assertFalse(short[-1]["within_deadline"])
        self.assertEqual(short[-1]["deadline_status"], "exceeds_deadline")

        long = self._parks(24)
        self.assertTrue(all(p["within_deadline"] is True for p in long))
        self.assertTrue(all(p["deadline_status"] == "within_deadline" for p in long))

    def test_exact_boundary_and_unknown_duration(self):
        items = [
            {"design_title": "Slow High Score", "score": 0.99, "estimated_duration_months": 10},
            {"design_title": "Unknown Duration", "score": 0.95},
            {"design_title": "Exact Boundary", "score": 0.50, "estimated_duration_months": 6},
        ]
        _apply_deadline_ranking(items, "custom_unknown", 0.0, deadline_months=6)
        self.assertEqual([i["design_title"] for i in items], ["Exact Boundary", "Unknown Duration", "Slow High Score"])
        self.assertTrue(items[0]["within_deadline"])
        self.assertIsNone(items[1]["within_deadline"])
        self.assertEqual(items[1]["deadline_status"], "unknown")
        self.assertFalse(items[2]["within_deadline"])
        self.assertEqual(items[2]["deadline_status"], "exceeds_deadline")
