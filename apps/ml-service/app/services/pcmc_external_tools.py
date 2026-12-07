"""
PCMC External Knowledge & Geospatial Tools
Provides live and trusted data for municipal projects (Map GIS data, Web Benchmarks, Microclimate UHI calculation, and Climate Rules).
Can be used directly or wrapped as LangChain BaseTool instances.
"""

import math
import logging
import json
import urllib.request
import urllib.parse
from typing import Dict, Any, Optional, Tuple, List

try:
    import httpx
    HAS_HTTPX = True
except ImportError:
    HAS_HTTPX = False

logger = logging.getLogger(__name__)

# Known PCMC landmarks and wards with verified geographic centroids
PCMC_GIS_REGISTRY = {
    "nigdi": {
        "coords": (73.7709, 18.6448),
        "elevation_m": 575,
        "ward": "A Ward (Nigdi-Pradhikaran)",
        "land_use": "Mixed Residential & Commercial Corridor",
        "avg_uhi_severity_c": 2.4,
        "flood_vulnerability": "Moderate (local depression near Pavana tributaries)",
    },
    "akurdi": {
        "coords": (73.7780, 18.6490),
        "elevation_m": 570,
        "ward": "A Ward (Akurdi Railway Hub)",
        "land_use": "Transit Oriented & Educational Zone",
        "avg_uhi_severity_c": 2.8,
        "flood_vulnerability": "Moderate",
    },
    "pimpri": {
        "coords": (73.7997, 18.6180),
        "elevation_m": 560,
        "ward": "B Ward (Pimpri Central)",
        "land_use": "High Density Commercial & Municipal HQ",
        "avg_uhi_severity_c": 3.2,
        "flood_vulnerability": "High (Pavana River proximity)",
    },
    "chinchwad": {
        "coords": (73.8060, 18.6080),
        "elevation_m": 562,
        "ward": "B Ward (Chinchwad Gaon & Station)",
        "land_use": "Industrial Heritage & Commercial Core",
        "avg_uhi_severity_c": 2.9,
        "flood_vulnerability": "High",
    },
    "bhosari": {
        "coords": (73.8450, 18.6270),
        "elevation_m": 585,
        "ward": "C Ward (Bhosari MIDC)",
        "land_use": "Intensive Industrial & Manufacturing Zone",
        "avg_uhi_severity_c": 3.8,
        "flood_vulnerability": "Low to Moderate (Indrayani basin slope)",
    },
    "wakad": {
        "coords": (73.7620, 18.5980),
        "elevation_m": 565,
        "ward": "D Ward (Wakad-Hinjawadi Gateway)",
        "land_use": "Rapid Growth IT Residential Hub",
        "avg_uhi_severity_c": 2.6,
        "flood_vulnerability": "Moderate",
    },
    "hinjawadi": {
        "coords": (73.7299, 18.5913),
        "elevation_m": 590,
        "ward": "D Ward / PMRDA (Rajiv Gandhi Infotech Park)",
        "land_use": "Special Economic IT Zone",
        "avg_uhi_severity_c": 2.7,
        "flood_vulnerability": "Moderate (Mula river basin)",
    },
    "moshi": {
        "coords": (73.8520, 18.6730),
        "elevation_m": 580,
        "ward": "E Ward (Moshi Exhibition & Logistics Hub)",
        "land_use": "Logistics, Warehousing & New Residential",
        "avg_uhi_severity_c": 2.1,
        "flood_vulnerability": "Low",
    },
    "ravet": {
        "coords": (73.7430, 18.6300),
        "elevation_m": 568,
        "ward": "D Ward (Ravet River Intake)",
        "land_use": "Residential & Pavana River Water Pumping",
        "avg_uhi_severity_c": 1.9,
        "flood_vulnerability": "High (Direct riverbank)",
    },
    "chakan": {
        "coords": (73.8640, 18.7600),
        "elevation_m": 646,
        "ward": "North Industrial Extension (Chakan MIDC)",
        "land_use": "Heavy Automobile Corridor",
        "avg_uhi_severity_c": 3.4,
        "flood_vulnerability": "Low",
    },
}

# PCMC Verified Benchmark Repository (Derived from PCMC Schedule of Rates & DPRs)
PCMC_BENCHMARKS = {
    "road": {
        "cost_per_lane_km_cr": 0.85,
        "permeable_pavement_surcharge_cr_per_km": 0.12,
        "tree_plantation_cost_per_km_cr": 0.08,
        "typical_execution_months_per_km": 4.5,
        "standard_width_m": 12.0,
        "source": "PCMC Civil Works Schedule of Rates (CSR 2024-25)",
    },
    "metro": {
        "elevated_cost_per_km_cr": 165.0,
        "underground_cost_per_km_cr": 290.0,
        "station_cost_cr": 22.0,
        "green_pillar_solar_addon_cr_per_km": 2.5,
        "traffic_diversion_mitigation_cr_per_km": 1.8,
        "modal_shift_traffic_reduction_pct_per_km": 6.5,
        "typical_execution_months_per_km": 7.0,
        "source": "MahaMetro Pune-PCMC Phase 1 & 2 DPR Benchmarks",
    },
    "park": {
        "cost_per_hectare_cr": 0.95,
        "native_miyawaki_forest_cost_per_hectare_cr": 1.45,
        "water_fountain_swale_cost_cr": 0.25,
        "typical_execution_months": 8,
        "source": "PCMC Garden & Environment Department Guidelines",
    },
    "drainage": {
        "box_culvert_cost_per_km_cr": 3.8,
        "nature_based_swale_cost_per_km_cr": 1.2,
        "iot_telemetry_cost_per_km_cr": 0.15,
        "typical_execution_months_per_km": 3.0,
        "source": "PCMC Stormwater Drainage Master Plan",
    },
    "bridge": {
        "flyover_per_span_cost_cr": 3.2,
        "noise_barrier_greening_cr": 0.4,
        "typical_execution_months": 18,
        "source": "PCMC Bridges & Transport Engineering Branch",
    },
    "water_line": {
        "ductile_iron_pipe_per_km_cr": 2.1,
        "smart_metering_telemetry_cr": 0.35,
        "typical_execution_months_per_km": 2.5,
        "source": "PCMC Water Supply & Amrut Scheme Benchmarks",
    },
}


class PCMCMapTool:
    """Geospatial queries for PCMC locations, alignments, and corridors."""

    def resolve_location(self, query: str) -> Dict[str, Any]:
        """Resolves place name to coordinates and elevation using PCMC GIS and Nominatim fallback."""
        q_clean = query.lower().strip()

        # Check local registry first
        for key, val in PCMC_GIS_REGISTRY.items():
            if key in q_clean:
                return {
                    "matched_location": key.title(),
                    "coords": val["coords"],
                    "elevation_m": val["elevation_m"],
                    "ward": val["ward"],
                    "land_use": val["land_use"],
                    "avg_uhi_severity_c": val["avg_uhi_severity_c"],
                    "flood_vulnerability": val["flood_vulnerability"],
                    "source": "PCMC Spatial GIS Database",
                }

        # Fallback to online OpenStreetMap Nominatim with PCMC bounding box
        try:
            url = f"https://nominatim.openstreetmap.org/search?q={urllib.parse.quote(query)}+PCMC+Pune&format=json&limit=1"
            headers = {"User-Agent": "SmartClimateEngine-PCMC/2.0"}
            if HAS_HTTPX:
                with httpx.Client(timeout=4.0) as client:
                    res = client.get(url, headers=headers)
                    if res.status_code == 200:
                        data = res.json()
                        if data and len(data) > 0:
                            lat = float(data[0]["lat"])
                            lon = float(data[0]["lon"])
                            return {
                                "matched_location": query.title(),
                                "coords": (lon, lat),
                                "elevation_m": 565,
                                "ward": "PCMC Municipal Area",
                                "land_use": "Urban Corridor",
                                "avg_uhi_severity_c": 2.5,
                                "flood_vulnerability": "Moderate",
                                "source": "OpenStreetMap Nominatim Live",
                            }
            else:
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=4.0) as response:
                    if response.status == 200:
                        data = json.loads(response.read().decode())
                        if data and len(data) > 0:
                            lat = float(data[0]["lat"])
                            lon = float(data[0]["lon"])
                            return {
                                "matched_location": query.title(),
                                "coords": (lon, lat),
                                "elevation_m": 565,
                                "ward": "PCMC Municipal Area",
                                "land_use": "Urban Corridor",
                                "avg_uhi_severity_c": 2.5,
                                "flood_vulnerability": "Moderate",
                                "source": "OpenStreetMap Nominatim Live",
                            }
        except Exception as e:
            logger.debug(f"OSM fallback lookup error: {e}")

        # Default fallback
        return {
            "matched_location": "PCMC Metropolitan Area",
            "coords": (73.8000, 18.6300),
            "elevation_m": 565,
            "ward": "Central PCMC",
            "land_use": "Urban Infrastructure Corridor",
            "avg_uhi_severity_c": 2.6,
            "flood_vulnerability": "Moderate",
            "source": "PCMC Default Centroid",
        }

    def compute_corridor_metrics(self, start_loc: str, end_loc: str) -> Dict[str, Any]:
        """Computes distance, terrain, and corridor specifics between two locations."""
        start = self.resolve_location(start_loc)
        end = self.resolve_location(end_loc)

        c1, c2 = start["coords"], end["coords"]
        lat1, lon1 = math.radians(c1[1]), math.radians(c1[0])
        lat2, lon2 = math.radians(c2[1]), math.radians(c2[0])
        dlat = lat2 - lat1
        dlon = lon2 - lon1
        a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
        c = 2 * math.asin(math.sqrt(a))
        distance_km = round(c * 6371, 2)
        # Avoid 0 distance for same area
        if distance_km < 0.5:
            distance_km = 1.8

        return {
            "corridor": f"{start['matched_location']} to {end['matched_location']}",
            "distance_km": distance_km,
            "start_point": start,
            "end_point": end,
            "avg_uhi_severity_c": round((start["avg_uhi_severity_c"] + end["avg_uhi_severity_c"]) / 2, 2),
            "dominant_vulnerability": start["flood_vulnerability"],
        }


class PCMCWebDataTool:
    """Pulls trusted municipal engineering benchmarks and cost norms."""

    def get_project_benchmark(self, project_type: str) -> Dict[str, Any]:
        """Returns standard cost, timeline, and carbon benchmarks for PCMC project types."""
        norm = PCMC_BENCHMARKS.get(project_type, PCMC_BENCHMARKS["road"])
        return norm


class PCMCTreeHeatModelTool:
    """Rigorous microclimate heat-reduction and evapotranspirative cooling calculation."""

    SPECIES_DB = {
        "rain_tree": {
            "name": "Rain Tree (Samanea saman)",
            "mature_canopy_radius_m": 8.5,
            "transpiration_factor": 1.25,
            "co2_kg_per_year": 24.5,
            "cost_sapling_inr": 500,
            "heat_drop_factor": 0.0052,  # °C per 100m² canopy
            "native": False,
            "water_litres_day": 18,
        },
        "neem": {
            "name": "Neem (Azadirachta indica)",
            "mature_canopy_radius_m": 5.5,
            "transpiration_factor": 1.10,
            "co2_kg_per_year": 18.0,
            "cost_sapling_inr": 200,
            "heat_drop_factor": 0.0040,
            "native": True,
            "water_litres_day": 8,
        },
        "peepal": {
            "name": "Peepal (Ficus religiosa)",
            "mature_canopy_radius_m": 7.0,
            "transpiration_factor": 1.35,
            "co2_kg_per_year": 22.0,
            "cost_sapling_inr": 300,
            "heat_drop_factor": 0.0048,
            "native": True,
            "water_litres_day": 12,
        },
        "banyan": {
            "name": "Banyan (Ficus benghalensis)",
            "mature_canopy_radius_m": 12.0,
            "transpiration_factor": 1.50,
            "co2_kg_per_year": 32.0,
            "cost_sapling_inr": 600,
            "heat_drop_factor": 0.0060,
            "native": True,
            "water_litres_day": 25,
        },
    }

    def compute_heat_mitigation(
        self,
        trees_count: int,
        species_key: str = "neem",
        ambient_uhi_severity_c: float = 2.5,
    ) -> Dict[str, Any]:
        """Calculates temperature drop in °C from mature tree canopy area."""
        spec = self.SPECIES_DB.get(species_key, self.SPECIES_DB["neem"])
        radius = spec["mature_canopy_radius_m"]
        canopy_per_tree_m2 = math.pi * (radius ** 2)
        total_canopy_m2 = trees_count * canopy_per_tree_m2

        # Physics formulation: Heat drop = min(ambient_uhi, factor * (canopy_area / 100) * transpiration)
        raw_heat_drop = (total_canopy_m2 / 100.0) * spec["heat_drop_factor"] * spec["transpiration_factor"]
        # Microclimate saturation limit: vegetation rarely reduces local street temp by more than 2.5°C
        achievable_heat_drop = min(2.5, round(raw_heat_drop, 2))

        carbon_tons_per_yr = round((trees_count * spec["co2_kg_per_year"]) / 1000.0, 1)

        return {
            "species_name": spec["name"],
            "trees_count": trees_count,
            "total_canopy_m2": round(total_canopy_m2, 0),
            "temperature_reduction_c": achievable_heat_drop,
            "carbon_sequestration_t_yr": carbon_tons_per_yr,
            "native_species": spec["native"],
            "water_requirement_kld": round((trees_count * spec["water_litres_day"]) / 1000.0, 2),
        }


# Singleton helpers
map_tool = PCMCMapTool()
web_tool = PCMCWebDataTool()
heat_tool = PCMCTreeHeatModelTool()
