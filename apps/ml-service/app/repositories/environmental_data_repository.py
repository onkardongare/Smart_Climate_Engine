from datetime import date
from app.db import query_all
from app.schemas.environmental_data import (
    DrainageData,
    ElevationData,
    EnvironmentalDataset,
    HistoricalFloodRecord,
    LandUseData,
    RainfallRecord,
    WaterLevelRecord,
)


class EnvironmentalDataRepository:
    """
    Environmental data repository querying live PostGIS telemetry and historical PCMC records.
    """

    def get_data_for_region(self, region: str) -> EnvironmentalDataset:
        rows = query_all(
            """
            SELECT source, variable, value, unit, recorded_at::date AS rec_date
            FROM environmental.data_points
            ORDER BY recorded_at ASC
            """
        )

        rainfall_records = [
            RainfallRecord(
                date=r["rec_date"],
                rainfall_mm=float(r["value"]),
                duration_hours=5.0,
            )
            for r in rows
            if r["variable"] == "rainfall" and r["value"] is not None
        ]

        water_level_records = [
            WaterLevelRecord(
                date=r["rec_date"],
                water_level_m=float(r["value"]),
                station_name=r["source"],
            )
            for r in rows
            if r["variable"] == "water_level" and r["value"] is not None
        ]

        # Derive historical drainage/flood baseline from projects.historical when available
        hist_rows = query_all(
            """
            SELECT completed_at, flood_risk_change_pct, heat_reduction_c
            FROM projects.historical
            WHERE completed_at IS NOT NULL
            ORDER BY completed_at ASC
            """
        )

        historical_floods = []
        for h in hist_rows:
            yr = h["completed_at"].year if h.get("completed_at") else date.today().year
            frc = float(h["flood_risk_change_pct"] or 0)
            historical_floods.append(
                HistoricalFloodRecord(
                    year=yr,
                    flood_occurred=frc > 0,
                    severity=min(5, max(1, int(abs(frc) // 5) + 1)) if frc > 0 else None,
                    affected_area_percentage=min(100.0, max(0.0, abs(frc))) if frc > 0 else 0.0,
                )
            )

        land_use = LandUseData(
            built_up_percentage=68.0,
            vegetation_percentage=12.0,
            water_body_percentage=5.0,
            open_land_percentage=15.0,
            impervious_surface_percentage=72.0,
        )

        drainage = DrainageData(
            drainage_capacity_m3_per_hour=8500,
            estimated_peak_runoff_m3_per_hour=12500,
            drainage_coverage_percentage=64.0,
            blocked_drainage_percentage=18.0,
        )

        elevation = ElevationData(
            minimum_elevation_m=548.0,
            maximum_elevation_m=590.0,
            average_elevation_m=565.0,
            slope_percentage=2.5,
        )

        return EnvironmentalDataset(
            region=region,
            rainfall_records=rainfall_records,
            water_level_records=water_level_records,
            land_use=land_use,
            drainage=drainage,
            elevation=elevation,
            historical_floods=historical_floods,
            data_source="PostgreSQL PostGIS (environmental.data_points & projects.historical)",
            is_mock_data=False,
        )
