import os
import unittest
from datetime import UTC, datetime
from importlib.util import find_spec
from unittest.mock import patch

import psycopg2
from psycopg2.extras import RealDictCursor

from app.repositories.environmental_data_repository import EnvironmentalDataRepository
from app.services.pcmc_external_tools import call_tool_by_name

QUERY = "app.repositories.environmental_data_repository.query_all"
TEST_DB = os.getenv("PCMC_TEST_DATABASE_URL")


class TestNearbySensors(unittest.TestCase):
    @unittest.skipUnless(find_spec("langgraph"), "Install LangGraph to test the PCMC workflow.")
    @patch(QUERY)
    def test_corridor_and_research_tool_use_the_same_limits(self, query):
        from app.services import pcmc_langgraph_workflow as workflow

        recorded = datetime(2026, 6, 1, 10, 30, tzinfo=UTC)
        reading = {
            "source": "A",
            "variable": "rainfall",
            "value": 0.0,
            "unit": "mm",
            "recorded_at": recorded,
            "distance_km": 0.25,
        }
        query.side_effect = lambda *_: [reading.copy()]
        corridor = {"start_point": {"coords": [73, 18]}, "end_point": {"coords": [74, 19]}}
        with (
            patch.dict(os.environ, PCMC_SENSOR_RADIUS_KM="2.5", PCMC_SENSOR_MAX_AGE_HOURS="6"),
            patch.object(workflow.map_tool, "compute_corridor_metrics", return_value=corridor),
            patch.object(workflow, "open_meteo_tool"),
            patch.object(workflow, "web_tool"),
        ):
            state = workflow.stage_enrich_external_tools({"parsed": {}})
            tool = call_tool_by_name("postgis_sensor_query", {"longitude": 73.5, "latitude": 18.5})
        expected = [dict(reading, recorded_at=recorded.isoformat())]
        self.assertEqual(state["gis_enrichment"]["nearby_sensors"], expected)
        self.assertEqual(tool["result"]["sensors"], expected)
        self.assertEqual(
            [call.args[1] for call in query.call_args_list],
            [(73.5, 18.5, 6, 2500, 4), (73.5, 18.5, 6, 2500, 5)],
        )

    @patch(QUERY)
    def test_invalid_limits_do_not_widen_the_search(self, query):
        for key in ("PCMC_SENSOR_RADIUS_KM", "PCMC_SENSOR_MAX_AGE_HOURS"):
            for value in ("bad", "0", "-1", "nan", "inf"):
                with self.subTest(key=key, value=value), patch.dict(os.environ, {key: value}):
                    self.assertEqual(EnvironmentalDataRepository().get_nearby_sensors(73, 18), [])
        query.assert_not_called()


@unittest.skipUnless(TEST_DB, "Set PCMC_TEST_DATABASE_URL to an initialized PostGIS test database")
class TestSensorSelectionPostGIS(unittest.TestCase):
    """Run the actual selection on a temporary table. Closing the connection rolls it back."""

    def setUp(self):
        conn = psycopg2.connect(TEST_DB, cursor_factory=RealDictCursor)
        self.addCleanup(conn.close)
        self.cursor = conn.cursor()
        self.cursor.execute("CREATE TEMP TABLE samples (LIKE environmental.data_points INCLUDING DEFAULTS)")
        self.repository = EnvironmentalDataRepository()
        self.enterContext(patch(QUERY, side_effect=self.query))
        self.enterContext(patch.dict(os.environ, PCMC_SENSOR_RADIUS_KM="10", PCMC_SENSOR_MAX_AGE_HOURS="24"))

    def query(self, sql, params):
        self.cursor.execute(sql.replace("environmental.data_points", "pg_temp.samples"), params)
        return self.cursor.fetchall()

    def add(self, source, variable, value, metres, hours):
        self.cursor.execute(
            """
            INSERT INTO samples (source, variable, value, unit, location, recorded_at)
            VALUES (%s, %s, %s, 'unit',
                    ST_Project(ST_SetSRID(ST_Point(73, 18), 4326)::geography, %s, 0)::geometry,
                    NOW() - %s * INTERVAL '1 hour')
            """,
            (source, variable, value, metres, hours),
        )

    def test_unavailable_readings_do_not_hide_a_dry_gauge(self):
        self.add("stale", "rainfall", 100, 0, 25)
        self.add("future", "rainfall", 100, 50, -1)
        self.add("distant", "rainfall", 100, 10001, 1)
        self.add("missing", "rainfall", None, 100, 1)
        self.add("invalid", "rainfall", float("nan"), 100, 1)
        self.assertEqual(self.repository.get_nearby_sensors(73, 18), [])
        self.add("dry", "rainfall", 0, 1500, 24)
        (row,) = self.repository.get_nearby_sensors(73, 18)
        self.assertEqual((row["source"], row["value"], row["distance_km"]), ("dry", 0, 1.5))
        self.assertIsNotNone(datetime.fromisoformat(row["recorded_at"]).tzinfo)

    def test_latest_per_station_and_variable_then_diverse_before_repeats(self):
        self.add("A", "rainfall", 50, 100, 12)
        self.add("A", "rainfall", 0, 100, 1)
        self.add("B", "rainfall", 2, 200, 1)
        self.add("C", "rainfall", 3, 300, 1)
        self.add("A", "air_quality", 78, 100, 2)
        self.add("D", "water_level", 4, 500, 1)
        rows = self.repository.get_nearby_sensors(73, 18)
        self.assertEqual(
            [(r["source"], r["variable"], r["value"]) for r in rows],
            [("A", "rainfall", 0), ("A", "air_quality", 78), ("D", "water_level", 4), ("B", "rainfall", 2)],
        )

    def test_fractional_limits_use_unrounded_distance_and_recording_time(self):
        self.add("outside", "rainfall", 1, 1001, 0.1)
        self.add("inside", "rainfall", 2, 999, 0.5)
        self.add("old", "rainfall", 3, 100, 0.51)
        with patch.dict(os.environ, PCMC_SENSOR_RADIUS_KM="1", PCMC_SENSOR_MAX_AGE_HOURS="0.5"):
            rows = self.repository.get_nearby_sensors(73, 18)
        self.assertEqual([r["source"] for r in rows], ["inside"])
