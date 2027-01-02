import unittest
from importlib.util import find_spec
from unittest.mock import patch

if find_spec("langgraph") is None:
    raise unittest.SkipTest("Install LangGraph to run the PCMC park-area tests.")

from app.services.pcmc_langgraph_workflow import stage_optimize_and_model, stage_parse
from app.services.pcmc_nlp_parser import PCMCNLPParser


class TestParkAreaParsing(unittest.TestCase):
    def test_positive_hectare_measurements(self):
        parser = PCMCNLPParser()
        for text, expected in (
            ("Create a 0.75 hectare park in Wakad", 0.75),
            ("Plan a .5ha park", 0.5),
            ("Create a 2-hectare garden", 2.0),
            ("Plan a park on 3 HECTARES", 3.0),
        ):
            with self.subTest(text=text):
                self.assertEqual(parser.parse(text).area_hectares, expected)

    def test_invalid_missing_and_unrelated_measurements(self):
        parser = PCMCNLPParser()
        for text in (
            "Create a 0 ha park",
            "Create a -0.75 hectare park",
            "Create a park on - 0.75 ha",
            "Create a park on − 0.75 ha",
            "Create a park in Wakad",
            "Build a road across 2 hectares",
            "Run 1.2.3 ha of park analysis",
        ):
            with self.subTest(text=text):
                self.assertIsNone(parser.parse(text).area_hectares)


class TestParkAreaAnalysis(unittest.TestCase):
    def test_parsed_site_area_limits_generated_candidates(self):
        for text, expected_max in (
            ("Create a 0.75 hectare park in Wakad", 0.75),
            ("Create a park in Wakad", 3.5),
        ):
            with self.subTest(text=text):
                state = stage_parse({"raw_request": text})
                species = {"id": "banyan", "name": "Banyan", "db_id": "1"}
                with patch("app.services.pcmc_optimizer.load_tree_species_catalog", return_value=[species]):
                    result = stage_optimize_and_model(state)
                areas = [candidate["area_hectares"] for candidate in result["candidates"]]
                self.assertEqual(len(areas), 3)
                self.assertTrue(all(0 < area <= expected_max for area in areas))
                self.assertEqual(max(areas), expected_max)
