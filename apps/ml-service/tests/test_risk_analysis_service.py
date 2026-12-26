from datetime import date
import unittest

from app.schemas.environmental_data import (
    DrainageData,
    ElevationData,
    EnvironmentalDataset,
    HistoricalFloodRecord,
    LandUseData,
    RainfallRecord,
    WaterLevelRecord,
)
from app.schemas.optimization import OptimizationRequest
from app.schemas.query import ProblemType, StructuredQuery
from app.schemas.risk_analysis import AssessmentStatus, RiskLevel
from app.services.optimization_service import OptimizationService
from app.services.risk_analysis_service import RiskAnalysisService
from app.services.scenario_engine_service import ScenarioEngineService


def _make_dataset(
    *,
    peak_runoff: float = 120.0,
    capacity: float = 100.0,
    coverage: float = 60.0,
    blocked: float = 40.0,
    impervious: float = 70.0,
    flood_occurred: bool = True,
) -> EnvironmentalDataset:
    return EnvironmentalDataset(
        region="Pune",
        rainfall_records=[RainfallRecord(date=date(2025, 7, 1), rainfall_mm=85.0)],
        water_level_records=[
            WaterLevelRecord(
                date=date(2025, 7, 1),
                water_level_m=2.5,
                station_name="Station-1",
            )
        ],
        land_use=LandUseData(
            built_up_percentage=55.0,
            vegetation_percentage=20.0,
            water_body_percentage=5.0,
            open_land_percentage=20.0,
            impervious_surface_percentage=impervious,
        ),
        drainage=DrainageData(
            drainage_capacity_m3_per_hour=capacity,
            estimated_peak_runoff_m3_per_hour=peak_runoff,
            drainage_coverage_percentage=coverage,
            blocked_drainage_percentage=blocked,
        ),
        elevation=ElevationData(
            minimum_elevation_m=540.0,
            maximum_elevation_m=610.0,
            average_elevation_m=565.0,
            slope_percentage=2.0,
        ),
        historical_floods=[
            HistoricalFloodRecord(
                year=2024,
                flood_occurred=flood_occurred,
                severity=4 if flood_occurred else None,
            )
        ],
        data_source="test-fixture",
        is_mock_data=True,
    )


def _make_query(problem_type: ProblemType) -> StructuredQuery:
    return StructuredQuery(
        region="Pune",
        problem_type=problem_type,
        problem_description=f"Assess {problem_type.value} risk in Pune",
        budget=5000000.0,
        currency="INR",
        confidence=0.9,
    )


class TestRiskAnalysisService(unittest.TestCase):
    def setUp(self) -> None:
        self.risk_service = RiskAnalysisService()
        self.scenario_service = ScenarioEngineService()
        self.optimization_service = OptimizationService()

    def test_urban_heat_returns_not_assessed_without_zero_score(self) -> None:
        result = self.risk_service.analyze_risk(
            _make_query(ProblemType.URBAN_HEAT),
            _make_dataset(),
        )
        self.assertEqual(result.problem_type, "urban_heat")
        self.assertEqual(result.assessment_status, AssessmentStatus.NOT_ASSESSED)
        self.assertEqual(result.risk_level, RiskLevel.UNKNOWN)
        self.assertIsNone(result.risk_score)
        self.assertEqual(result.risk_factors, [])
        self.assertIn("not assessed", result.summary.lower())

    def test_drought_water_scarcity_returns_not_assessed_without_zero_score(self) -> None:
        result = self.risk_service.analyze_risk(
            _make_query(ProblemType.WATER_SCARCITY),
            _make_dataset(),
        )
        self.assertEqual(result.problem_type, "water_scarcity")
        self.assertEqual(result.assessment_status, AssessmentStatus.NOT_ASSESSED)
        self.assertEqual(result.risk_level, RiskLevel.UNKNOWN)
        self.assertIsNone(result.risk_score)
        self.assertEqual(result.risk_factors, [])

    def test_flooding_path_preserved(self) -> None:
        result = self.risk_service.analyze_risk(
            _make_query(ProblemType.FLOODING),
            _make_dataset(),
        )
        self.assertEqual(result.problem_type, "flooding")
        self.assertEqual(result.assessment_status, AssessmentStatus.ASSESSED)
        self.assertIsNotNone(result.risk_score)
        self.assertGreater(result.risk_score, 75.0)
        self.assertEqual(result.risk_level, RiskLevel.VERY_HIGH)
        self.assertEqual(len(result.risk_factors), 5)

    def test_flooding_genuine_low_risk_preserved(self) -> None:
        low_dataset = _make_dataset(
            peak_runoff=0.0,
            capacity=100.0,
            coverage=100.0,
            blocked=0.0,
            impervious=0.0,
            flood_occurred=False,
        )
        result = self.risk_service.analyze_risk(
            _make_query(ProblemType.FLOODING),
            low_dataset,
        )
        self.assertEqual(result.assessment_status, AssessmentStatus.ASSESSED)
        self.assertEqual(result.risk_score, 0.0)
        self.assertEqual(result.risk_level, RiskLevel.LOW)

    def test_downstream_optimization_does_not_score_unassessed_hazard(self) -> None:
        query = _make_query(ProblemType.URBAN_HEAT)
        dataset = _make_dataset()
        risk_result = self.risk_service.analyze_risk(query, dataset)
        scenarios = self.scenario_service.generate_scenarios(
            structured_query=query,
            environmental_data=dataset,
            risk_analysis=risk_result,
        )
        opt = self.optimization_service.optimize(
            OptimizationRequest(
                structured_query=query,
                risk_analysis=risk_result,
                scenarios=scenarios.scenarios,
            )
        )
        self.assertEqual(opt.combinations_evaluated, 0)
        self.assertEqual(opt.recommended_combinations, [])
        self.assertIn("unassessed", opt.optimization_method.lower())

    def test_downstream_optimization_preserved_for_assessed_flood(self) -> None:
        query = _make_query(ProblemType.FLOODING)
        dataset = _make_dataset()
        risk_result = self.risk_service.analyze_risk(query, dataset)
        scenarios = self.scenario_service.generate_scenarios(
            structured_query=query,
            environmental_data=dataset,
            risk_analysis=risk_result,
        )
        opt = self.optimization_service.optimize(
            OptimizationRequest(
                structured_query=query,
                risk_analysis=risk_result,
                scenarios=scenarios.scenarios,
            )
        )
        self.assertGreater(opt.combinations_evaluated, 0)
        self.assertGreater(len(opt.recommended_combinations), 0)
