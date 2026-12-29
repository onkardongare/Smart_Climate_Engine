import unittest

from app.services.recommendation_service import (
    MOCK_DATA_SOURCE,
    recommend_for_scenario,
)


def _option_a(budget="480000000.00"):
    return {
        "id": "a0000000-0000-0000-0000-000000000001",
        "name": "Option A: Conventional Heavy Drainage Expansion",
        "budget": budget,
        "interventions": ["drainage_expansion", "culvert_reinforcement"],
    }


def _option_c(budget="150000000.00"):
    return {
        "id": "a0000000-0000-0000-0000-000000000003",
        "name": "Option C: Permeable Pavements & Bioswales Integration",
        "budget": budget,
        "interventions": ["permeable_pavement", "bioswales", "rainwater_harvesting"],
    }


def _option_d(budget="350000000.00"):
    return {
        "id": "a0000000-0000-0000-0000-000000000004",
        "name": "Option D: Integrated Climate Resilience Framework",
        "budget": budget,
        "interventions": [
            "wetland_restoration",
            "permeable_pavement",
            "bioswales",
            "drainage_maintenance",
        ],
    }


class TestRecommendationService(unittest.TestCase):
    def test_contrasting_scenarios_produce_distinct_consistent_outputs(self) -> None:
        res_a = recommend_for_scenario(scenario=_option_a())
        res_c = recommend_for_scenario(scenario=_option_c())

        self.assertEqual(res_a["status"], "recommended")
        self.assertEqual(res_c["status"], "recommended")

        rec_a = res_a["recommended"]
        rec_c = res_c["recommended"]

        self.assertNotEqual(rec_a["combination_id"], rec_c["combination_id"])
        self.assertNotEqual(rec_a["scenario_ids"], rec_c["scenario_ids"])
        self.assertNotEqual(rec_a["total_cost"], rec_c["total_cost"])
        self.assertNotEqual(res_a["scores"]["overall"], res_c["scores"]["overall"])

        for res, budget in ((res_a, 480_000_000.0), (res_c, 150_000_000.0)):
            rec = res["recommended"]
            self.assertEqual(res["budget"], budget)
            self.assertEqual(rec["budget"], budget)
            self.assertLessEqual(rec["total_cost"], budget)
            expected_headroom = round(budget - rec["total_cost"], 2)
            self.assertEqual(res["headroom"], expected_headroom)
            self.assertEqual(rec["headroom"], expected_headroom)
            self.assertTrue(res["is_mock_data"])
            self.assertTrue(rec["is_mock_estimate"])
            self.assertEqual(res["data_source"], MOCK_DATA_SOURCE)

            explanation = res["explanation"]
            self.assertIn(rec["combination_id"], explanation)
            self.assertIn(f"INR {rec['total_cost']:,.0f}", explanation)
            self.assertIn(f"INR {expected_headroom:,.0f}", explanation)
            self.assertIn(f"INR {budget:,.0f}", explanation)
            self.assertIn("mock", explanation.lower())
            self.assertIn("not evidence-backed", explanation.lower())
            self.assertNotIn("combo-optimal-d", explanation)
            self.assertNotIn("Rs. 50.00 Cr", explanation)
            self.assertNotIn("Smart Drain Telemetry", explanation)
            self.assertNotIn("1.6°C", explanation)

        # Concrete drainage retains negative groundwater recharge instead of +64%
        self.assertLess(rec_a["groundwater_recharge_benefit_percentage"], 0.0)
        self.assertGreater(rec_c["groundwater_recharge_benefit_percentage"], 0.0)

    def test_contrasting_budgets_change_selected_portfolio_and_headroom(self) -> None:
        high = recommend_for_scenario(scenario=_option_d(), budget_constraint=350_000_000.0)
        low = recommend_for_scenario(scenario=_option_d(), budget_constraint=150_000_000.0)

        self.assertEqual(high["status"], "recommended")
        self.assertEqual(low["status"], "recommended")

        self.assertNotEqual(
            high["recommended"]["combination_id"],
            low["recommended"]["combination_id"],
        )
        self.assertLessEqual(low["recommended"]["total_cost"], 150_000_000.0)
        self.assertEqual(
            low["headroom"],
            round(150_000_000.0 - low["recommended"]["total_cost"], 2),
        )
        self.assertEqual(
            high["headroom"],
            round(350_000_000.0 - high["recommended"]["total_cost"], 2),
        )
        # Cost must not be clamped to budget when a full option is affordable or excluded
        self.assertIn(f"INR {low['headroom']:,.0f}", low["explanation"])
        self.assertIn(f"INR {high['headroom']:,.0f}", high["explanation"])

    def test_infeasible_budget_returns_explicit_no_feasible_without_clamping(self) -> None:
        res = recommend_for_scenario(scenario=_option_a(), budget_constraint=100_000_000.0)

        self.assertEqual(res["status"], "no_feasible_option")
        self.assertIsNone(res["recommended"])
        self.assertIsNone(res["scores"])
        self.assertIsNone(res["headroom"])
        self.assertEqual(res["budget"], 100_000_000.0)
        self.assertGreater(res["alternatives_evaluated"], 0)
        self.assertTrue(all(not alt["feasible"] for alt in res["alternatives"]))

        cheapest = res["alternatives"][0]
        self.assertEqual(cheapest["total_cost"], 180_000_000.0)
        self.assertEqual(cheapest["budget_shortfall"], 80_000_000.0)
        self.assertIn("INR 100,000,000", res["explanation"])
        self.assertIn("INR 180,000,000", res["explanation"])
        self.assertIn("INR 80,000,000", res["explanation"])
        self.assertIn("not evidence-backed", res["explanation"].lower())
        self.assertIn("do not treat as approved or operationally safe", res["explanation"].lower())

    def test_missing_or_invalid_inputs_return_insufficient_data(self) -> None:
        cases = [
            {"scenario": None, "budget_constraint": 100_000_000.0},
            {"scenario": {}, "budget_constraint": 100_000_000.0},
            {"scenario": {"id": "s-1", "name": "No Interventions", "budget": 100_000_000.0}},
            {"scenario": {"id": "s-2", "name": "Empty", "budget": 100_000_000.0, "interventions": []}},
            {"scenario": {"id": "s-3", "name": "Unknown", "budget": 100_000_000.0, "interventions": ["teleporter"]}},
            {"scenario": _option_c(budget=None)},
            {"scenario": _option_c(), "budget_constraint": "not-a-number"},
            {"scenario": _option_c(), "budget_constraint": -50.0},
            {"scenario": _option_c(), "budget_constraint": True},
            {"scenario": _option_c(), "budget_constraint": float("nan")},
            {"scenario": _option_c(), "priorities": {"resilience": 0.0, "cost": 0.0, "environment": 0.0, "feasibility": 0.0}},
            {"scenario": _option_c(), "priorities": {"resilience": -0.5, "cost": 1.0}},
        ]

        for kwargs in cases:
            with self.subTest(kwargs=kwargs):
                res = recommend_for_scenario(**kwargs)
                self.assertEqual(res["status"], "insufficient_data")
                self.assertIsNone(res["recommended"])
                self.assertIsNone(res["scores"])
                self.assertIsNone(res["headroom"])
                self.assertIn("do not treat this result as safe", res["explanation"].lower())

    def test_mixed_known_and_unknown_interventions_reports_excluded_keys(self) -> None:
        scenario = {
            "id": "sc-mixed",
            "name": "Mixed Scenario",
            "budget": 100_000_000.0,
            "interventions": ["drainage_maintenance", "experimental_cloud_seeding"],
        }
        res = recommend_for_scenario(scenario=scenario)

        self.assertEqual(res["status"], "recommended")
        self.assertEqual(res["unmodeled_interventions"], ["experimental_cloud_seeding"])
        self.assertEqual(res["recommended"]["scenario_ids"], ["drainage_maintenance"])
        self.assertEqual(res["recommended"]["total_cost"], 40_000_000.0)
        self.assertEqual(res["headroom"], 60_000_000.0)
        self.assertIn("experimental_cloud_seeding", res["explanation"])
        self.assertIn("INR 60,000,000", res["explanation"])


if __name__ == "__main__":
    unittest.main()
