import unittest

from app.services.pcmc_estimator import PCMCEstimator


class TestEstimatorDispatch(unittest.TestCase):
    def setUp(self):
        self.estimator = PCMCEstimator()

    def test_specialized_models(self):
        e = self.estimator
        cases = (
            ("road", e.estimate_road, dict(length_km=1.2, width_increase_m=2)),
            ("metro", e.estimate_metro, dict(length_km=3, stations=2)),
            ("drainage", e.estimate_drainage, dict(length_km=4)),
            ("park", e.estimate_park, dict(area_hectares=0.75)),
            ("bridge", e.estimate_bridge, dict(length_km=0.5)),
            ("water_line", e.estimate_water_line, dict(length_km=5)),
        )
        for project_type, model, params in cases:
            with self.subTest(project_type=project_type):
                self.assertEqual(e.estimate(project_type, **params), model(**params))

    def test_general_site(self):
        e = self.estimator
        params = dict(area_hectares=0.75, budget_crores=5)
        expected = e.estimate_general(spatial_form="site", **params)
        for project_type in ("site", "campus", "ecological"):
            with self.subTest(project_type=project_type):
                self.assertEqual(e.estimate(project_type, **params), expected)
        self.assertEqual(e.estimate("custom", spatial_form="site", **params), expected)

    def test_general_corridor(self):
        e = self.estimator
        expected = e.estimate_general(spatial_form="corridor", length_km=1.2)
        for project_type in ("corridor", "cycleway"):
            with self.subTest(project_type=project_type):
                self.assertEqual(e.estimate(project_type, length_km=1.2), expected)

    def test_general_model_ignores_road_and_metro_options(self):
        e = self.estimator
        expected = e.estimate_general(length_km=1.2)
        self.assertEqual(e.estimate("cycleway", length_km=1.2, width_increase_m=2), expected)
        self.assertEqual(
            e.estimate("custom", length_km=1.2, stations=3, alignment="elevated"),
            expected,
        )

    def test_explicit_form_overrides_default(self):
        e = self.estimator
        self.assertEqual(
            e.estimate("campus", spatial_form="corridor", length_km=1.2),
            e.estimate_general(spatial_form="corridor", length_km=1.2),
        )

    def test_invalid_project_type(self):
        for project_type in (None, "", "  ", 42):
            with self.subTest(project_type=project_type), self.assertRaisesRegex(ValueError, "project_type"):
                self.estimator.estimate(project_type, length_km=1, width_increase_m=2)

    def test_invalid_spatial_form(self):
        with self.assertRaisesRegex(ValueError, "spatial_form"):
            self.estimator.estimate("custom", spatial_form="unknown")
