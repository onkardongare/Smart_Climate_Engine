"""
PCMC LangGraph Decision Workflow
Orchestrates the 6-stage municipal decision pipeline:
Stage 1: NLP Query Parsing & Intent Extraction
Stage 2: PostGIS Sensor Telemetry & Corridor GIS Enrichment
Stage 3: PostgreSQL Climate Rules Compliance Auditing
Stage 4: Multi-Hazard Physics Modeling (UHI Cooling, Runoff, Traffic, Cost)
Stage 5: Multi-Objective Pareto Optimization
Stage 6: Explainable AI Synthesis
"""
from typing import TypedDict, Optional, List
from app.db import query_one, query_all
from .pcmc_nlp_parser import get_parser, ParsedRequest
from .pcmc_optimizer import generate_candidates
from .pcmc_ai_explainer import get_explainer
from .pcmc_external_tools import map_tool, web_tool


class PipelineState(TypedDict):
    raw_request: str
    officer_name: str
    parsed: Optional[dict]
    gis_enrichment: Optional[dict]
    benchmark_data: Optional[dict]
    climate_rules: Optional[dict]
    candidates: Optional[List[dict]]
    explained_candidates: Optional[List[dict]]
    summary: Optional[str]
    error: Optional[str]


def stage_parse(state: PipelineState) -> PipelineState:
    """Stage 1: NLP parsing to decompose officer query."""
    try:
        parser = get_parser()
        parsed: ParsedRequest = parser.parse(state["raw_request"])
        state["parsed"] = parsed.model_dump()
    except Exception as e:
        state["error"] = f"NLP Parse Error: {str(e)}"
    return state


def stage_enrich_external_tools(state: PipelineState) -> PipelineState:
    """Stage 2: Compute corridor geometry and query nearest PostGIS sensor telemetry."""
    if state.get("error"):
        return state

    parsed = state["parsed"]
    start_loc = parsed.get("start_location") or "Nigdi"
    end_loc = parsed.get("end_location") or start_loc
    project_type = parsed.get("project_type", "road")

    gis_data = map_tool.compute_corridor_metrics(start_loc, end_loc)

    # Query nearest real PostGIS environmental sensors to corridor midpoint
    try:
        c1 = gis_data["start_point"]["coords"]
        c2 = gis_data["end_point"]["coords"]
        mid_lon = (c1[0] + c2[0]) / 2.0
        mid_lat = (c1[1] + c2[1]) / 2.0
        sensors = query_all(
            """
            SELECT
                source,
                variable,
                value,
                unit,
                ROUND((ST_Distance(location::geography, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography) / 1000.0)::numeric, 2)::float AS distance_km
            FROM environmental.data_points
            ORDER BY ST_Distance(location::geography, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography) ASC
            LIMIT 4
            """,
            (mid_lon, mid_lat, mid_lon, mid_lat),
        )
        gis_data["nearby_sensors"] = sensors
    except Exception:
        gis_data["nearby_sensors"] = []

    state["gis_enrichment"] = gis_data
    state["benchmark_data"] = web_tool.get_project_benchmark(project_type)
    return state


def stage_climate_rules(state: PipelineState) -> PipelineState:
    """Stage 3: Load PCMC Climate Action Plan rules from PostgreSQL."""
    if state.get("error"):
        return state

    pt = state["parsed"].get("project_type", "road")
    row = query_one(
        """
        SELECT
            rule_name,
            min_tree_strip_m::float,
            min_green_cover_pct::float,
            max_impervious_pct::float,
            max_road_width_m::float,
            required_permeable_paving_pct::float AS required_permeable_pct,
            min_carbon_offset_t_per_km::float,
            max_flood_risk_increase_pct::float,
            notes
        FROM climate.rules
        WHERE project_type = %s
        LIMIT 1
        """,
        (pt,),
    )
    if not row:
        raise RuntimeError(f"Missing climate.rules entry for project_type '{pt}'")

    # Strip null numeric keys for clean presentation
    cleaned = {k: v for k, v in row.items() if v is not None}
    state["climate_rules"] = cleaned
    return state


def stage_optimize_and_model(state: PipelineState) -> PipelineState:
    """Stage 4 & 5: Run physics simulation & multi-objective Pareto optimization."""
    if state.get("error"):
        return state

    parsed = state["parsed"]
    gis = state.get("gis_enrichment", {})

    project_type = parsed.get("project_type", "road")
    length_km = gis.get("distance_km") or 2.0
    budget = parsed.get("budget_crores") or 25.0

    candidates = generate_candidates(
        project_type=project_type,
        length_km=length_km,
        budget_crores=budget,
        deadline_months=parsed.get("deadline_months"),
        priority_flood=0.25,
        priority_heat=0.30,
        priority_traffic=0.25,
        priority_cost=0.20,
        green_infra_requested=True,
        road_width_target_m=parsed.get("road_width_target_m"),
    )

    state["candidates"] = candidates
    return state


def stage_explain_and_brief(state: PipelineState) -> PipelineState:
    """Stage 6: Generate human-in-the-loop executive briefing."""
    if state.get("error"):
        return state

    parsed = state["parsed"]
    candidates = state.get("candidates", [])
    gis = state.get("gis_enrichment", {})
    explainer = get_explainer()

    location = parsed.get("location_description") or gis.get("corridor") or "PCMC Area"
    budget = parsed.get("budget_crores") or 25.0
    project_type = parsed.get("project_type", "road")

    explained = []
    for i, cand in enumerate(candidates):
        brief = explainer.explain_candidate(
            candidate=cand,
            project_type=project_type,
            location=location,
            budget_crores=budget,
            rank=i + 1,
            is_recommended=(i == 0),
        )
        explained.append(
            {
                **cand,
                "brief": brief,
                "rank": i + 1,
                "is_recommended": (i == 0),
            }
        )

    state["explained_candidates"] = explained
    state["summary"] = explainer.generate_summary(explained, project_type, location, budget)
    return state


def run_pipeline(raw_request: str, officer_name: str = "PCMC Officer") -> dict:
    """Executes the full 6-stage decision pipeline."""
    state: PipelineState = {
        "raw_request": raw_request,
        "officer_name": officer_name,
        "parsed": None,
        "gis_enrichment": None,
        "benchmark_data": None,
        "climate_rules": None,
        "candidates": None,
        "explained_candidates": None,
        "summary": None,
        "error": None,
    }

    for stage in (
        stage_parse,
        stage_enrich_external_tools,
        stage_climate_rules,
        stage_optimize_and_model,
        stage_explain_and_brief,
    ):
        state = stage(state)
        if state.get("error"):
            break

    candidates = state.get("explained_candidates") or []
    recommended = candidates[0] if candidates else None
    gis = state.get("gis_enrichment") or {}

    return {
        "success": state.get("error") is None,
        "error": state.get("error"),
        "parsed_request": state.get("parsed"),
        "location": {
            "corridor": gis.get("corridor"),
            "estimated_length_km": gis.get("distance_km"),
            "start_coords": gis.get("start_point", {}).get("coords") if isinstance(gis.get("start_point"), dict) else None,
            "end_coords": gis.get("end_point", {}).get("coords") if isinstance(gis.get("end_point"), dict) else None,
            "uhi_baseline_severity_c": gis.get("avg_uhi_severity_c"),
            "flood_vulnerability": gis.get("dominant_vulnerability"),
            "nearby_sensors": gis.get("nearby_sensors", []),
        },
        "climate_rules_applied": state.get("climate_rules"),
        "benchmark_data_source": (state.get("benchmark_data") or {}).get("source"),
        "candidates": candidates,
        "summary": state.get("summary"),
        "recommended": recommended,
    }
