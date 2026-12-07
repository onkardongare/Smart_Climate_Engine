"""
Chat Decision Service for Smart Climate Engine
Grounds responses in real PostgreSQL telemetry, climate rules, uploaded documents,
and active project candidates (plus optional Nugen AI LLM completion when configured).
"""
import datetime
import os
from typing import Any, Dict, List, Optional
import httpx
from pydantic import BaseModel, Field

from app.db import query_all, query_one
from app.services.query_understanding_service import understand_query
from app.schemas.query import QueryUnderstandingRequest


class ChatMessagePayload(BaseModel):
    role: str
    content: str


class ChatDecisionRequest(BaseModel):
    message: str
    history: Optional[List[ChatMessagePayload]] = Field(default_factory=list)
    region: Optional[str] = "PCMC Municipal Area, Pune"
    budget: Optional[float] = 50.0
    priorities: Optional[List[str]] = Field(default_factory=list)
    uploaded_files_context: Optional[List[str]] = Field(default_factory=list)
    active_project: Optional[Dict[str, Any]] = None


class ChatDecisionResponse(BaseModel):
    reply: str
    structured_intent: Optional[Dict[str, Any]] = None
    metrics: Optional[Dict[str, Any]] = None
    suggested_followups: List[str] = Field(default_factory=list)
    region: str
    budget: float
    timestamp: str


class ChatDecisionService:
    def _load_db_context(self) -> Dict[str, Any]:
        sensors = query_all(
            """
            SELECT variable,
                   COUNT(*)::int AS count,
                   ROUND(AVG(value)::numeric, 2)::float AS avg_val,
                   ROUND(MAX(value)::numeric, 2)::float AS max_val
            FROM environmental.data_points
            GROUP BY variable
            ORDER BY variable
            """
        )
        files = query_all(
            """
            SELECT original_name, mime_type, region, summary
            FROM environmental.uploaded_files
            ORDER BY uploaded_at DESC
            LIMIT 10
            """
        )
        rules = query_all(
            """
            SELECT project_type, rule_name, min_tree_strip_m::float, min_green_cover_pct::float,
                   required_permeable_paving_pct::float, notes
            FROM climate.rules
            ORDER BY project_type
            """
        )
        latest_req = query_one(
            """
            SELECT r.id::text, r.project_type, r.location_description, r.budget_crores::float, r.status,
                   pc.design_title, pc.estimated_cost_crores::float, pc.heat_reduction_c::float,
                   pc.flood_risk_change_pct::float, pc.trees_count
            FROM projects.requests r
            LEFT JOIN decisions.project_candidates pc ON pc.request_id = r.id AND pc.is_recommended = TRUE
            ORDER BY r.created_at DESC
            LIMIT 1
            """
        )
        return {
            "sensors": sensors,
            "files": files,
            "rules": rules,
            "latest_project": latest_req,
        }

    def _try_nugen_ai(self, message: str, context_text: str) -> Optional[str]:
        api_key = os.getenv("NUGEN_API_KEY", "").strip()
        base_url = os.getenv("NUGEN_BASE_URL", "https://api.nugen.ai").rstrip("/")
        if not api_key or api_key == "your_nugen_api_key_here":
            return None
        try:
            with httpx.Client(timeout=12.0) as client:
                res = client.post(
                    f"{base_url}/v1/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                    json={
                        "model": "nugen-reasoner",
                        "messages": [
                            {
                                "role": "system",
                                "content": (
                                    "You are the PCMC Climate Infrastructure Decision Assistant. "
                                    "Answer concisely using only the verified database & simulation context provided:\n"
                                    + context_text
                                ),
                            },
                            {"role": "user", "content": message},
                        ],
                    },
                )
                if res.status_code == 200:
                    data = res.json()
                    return data["choices"][0]["message"]["content"]
        except Exception:
            return None
        return None

    def process_chat_message(self, request: ChatDecisionRequest) -> ChatDecisionResponse:
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        raw_query = request.message.strip()
        lower_query = raw_query.lower()

        query_understanding = understand_query(QueryUnderstandingRequest(query=raw_query))
        sq = query_understanding.structured_query

        db_ctx = self._load_db_context()
        proj = request.active_project or {}
        parsed_proj = proj.get("parsed_request") or {}
        candidates = proj.get("candidates") or []
        recommended = proj.get("recommended") or (candidates[0] if candidates else None)

        active_region = sq.region or parsed_proj.get("location_description") or request.region or "PCMC Municipal Area"
        if sq.budget:
            active_budget = round(sq.budget / 10_000_000, 1)
        elif parsed_proj.get("budget_crores"):
            active_budget = float(parsed_proj["budget_crores"])
        else:
            active_budget = float(request.budget or 25.0)

        # Build factual context string for optional LLM or grounded synthesis
        sensor_lines = ", ".join(
            f"{s['variable']}: avg {s['avg_val']} (max {s['max_val']}, {s['count']} stations)"
            for s in db_ctx["sensors"]
        ) or "No telemetry records found"

        cand_lines = "\n".join(
            f"- Rank {c.get('rank')}: {c.get('design_title')} | Cost Rs. {c.get('estimated_cost_crores')} Cr | "
            f"Heat -{c.get('heat_reduction_c')}°C | Flood {c.get('flood_risk_change_pct')}% | "
            f"Traffic +{c.get('traffic_change_pct')}% | {c.get('trees_count', 0)} trees"
            for c in candidates
        )

        context_summary = (
            f"Active Corridor: {active_region} | Budget: Rs. {active_budget} Cr\n"
            f"Live PostGIS Telemetry: {sensor_lines}\n"
            f"Indexed Files: {[f['original_name'] for f in db_ctx['files']]}\n"
            f"Candidates:\n{cand_lines or 'None loaded'}"
        )

        llm_reply = self._try_nugen_ai(raw_query, context_summary)
        if llm_reply:
            return ChatDecisionResponse(
                reply=llm_reply,
                structured_intent={"problem_type": sq.problem_type.value, "confidence": sq.confidence},
                suggested_followups=[
                    "Compare the top candidate options for this corridor",
                    "Draft a municipal approval note for the recommended design",
                    "Summarize live PostGIS sensor telemetry",
                ],
                region=active_region,
                budget=active_budget,
                timestamp=now_iso,
            )

        # Grounded deterministic synthesis using real DB & active project records
        suggested_followups: List[str] = []

        if any(w in lower_query for w in ["file", "document", "upload", "repository", "dataset", "geojson"]):
            files = db_ctx["files"]
            if files:
                file_lines = "\n".join(
                    f"{i + 1}. **{f['original_name']}** ({f.get('region') or 'PCMC'}) — {f.get('summary') or 'Indexed'}"
                    for i, f in enumerate(files)
                )
                reply = (
                    f"### Municipal Document Repository ({len(files)} Indexed Files)\n\n"
                    f"{file_lines}"
                )
            else:
                reply = "### Municipal Document Repository\n\nNo documents are currently uploaded in `environmental.uploaded_files`."
            suggested_followups = [
                "Summarize live PostGIS sensor telemetry",
                "Compare candidate designs for the active project",
            ]

        elif any(w in lower_query for w in ["sensor", "telemetry", "rainfall", "temperature", "aqi", "water level", "postgis"]):
            rows_md = "\n".join(
                f"| {s['variable'].replace('_', ' ').title()} | {s['count']} | {s['avg_val']} | {s['max_val']} |"
                for s in db_ctx["sensors"]
            )
            reply = (
                f"### Live PostGIS Environmental Telemetry\n\n"
                f"| Variable | Stations | Average | Peak |\n"
                f"| :--- | :---: | :---: | :---: |\n"
                f"{rows_md}"
            )
            suggested_followups = [
                "Compare candidate designs for the active project",
                "Show applicable PCMC climate rules",
            ]

        elif any(w in lower_query for w in ["rule", "policy", "compliance", "mandate"]):
            rules_md = "\n".join(
                f"- **{r['project_type'].replace('_', ' ').title()}** ({r['rule_name']}): "
                f"Min green cover {r['min_green_cover_pct']}%, min tree strip {r['min_tree_strip_m']}m, "
                f"permeable paving {r['required_permeable_paving_pct']}%. {r.get('notes') or ''}"
                for r in db_ctx["rules"]
            )
            reply = f"### PCMC Climate Action Rules\n\n{rules_md}"
            suggested_followups = [
                "Draft a municipal approval note for the active project",
                "Summarize live PostGIS sensor telemetry",
            ]

        elif any(w in lower_query for w in ["resolution", "council", "memo", "approval", "commissioner", "note"]):
            if recommended:
                reply = (
                    f"### Municipal Approval Note — {active_region}\n\n"
                    f"**Project Type:** {str(parsed_proj.get('project_type', 'Infrastructure')).replace('_', ' ').title()}  \n"
                    f"**Recommended Option:** {recommended.get('design_title')}  \n"
                    f"**Estimated Capex:** Rs. {recommended.get('estimated_cost_crores')} Cr "
                    f"(Sanctioned ceiling: Rs. {active_budget} Cr)  \n\n"
                    f"**Projected Outcomes:**\n"
                    f"- Surface heat reduction: **-{recommended.get('heat_reduction_c')}°C** "
                    f"({recommended.get('trees_count', 0)} trees, {recommended.get('tree_species', 'native species')})\n"
                    f"- Flood risk change: **{recommended.get('flood_risk_change_pct')}%**\n"
                    f"- Traffic impact: **+{recommended.get('traffic_change_pct')}%**\n"
                    f"- Carbon offset: **{recommended.get('carbon_offset_t_per_yr')} t CO₂/yr**"
                )
            else:
                reply = (
                    f"### Municipal Approval Note — {active_region}\n\n"
                    f"No active project analysis is loaded yet. Run an analysis in **Analyze** first to generate "
                    f"Pareto-optimal candidate metrics for the Rs. {active_budget} Cr sanction."
                )
            suggested_followups = [
                "Compare candidate designs for the active project",
                "Show applicable PCMC climate rules",
            ]

        elif candidates and len(candidates) >= 2 and any(
            w in lower_query for w in ["compare", "trade", "vs", "versus", "alternative", "option", "explain"]
        ):
            table_rows = "\n".join(
                f"| {c.get('design_title')} | Rs. {c.get('estimated_cost_crores')} Cr | "
                f"-{c.get('heat_reduction_c')}°C | {c.get('flood_risk_change_pct')}% | "
                f"+{c.get('traffic_change_pct')}% | {c.get('trees_count', 0)} |"
                for c in candidates
            )
            reply = (
                f"### Candidate Trade-off Comparison — {active_region}\n\n"
                f"| Design Option | Cost | Heat Relief | Flood Risk | Traffic | Trees |\n"
                f"| :--- | :---: | :---: | :---: | :---: | :---: |\n"
                f"{table_rows}\n\n"
                f"**Recommended:** {recommended.get('design_title') if recommended else candidates[0].get('design_title')} "
                f"delivers the highest composite multi-objective score within the Rs. {active_budget} Cr budget."
            )
            suggested_followups = [
                "Draft a municipal approval note for the recommended design",
                "Show applicable PCMC climate rules",
            ]

        else:
            if recommended:
                reply = (
                    f"### Decision Summary — {active_region}\n\n"
                    f"For the active **{str(parsed_proj.get('project_type', 'infrastructure')).replace('_', ' ')}** "
                    f"request (budget Rs. {active_budget} Cr), **{recommended.get('design_title')}** is top-ranked at "
                    f"**Rs. {recommended.get('estimated_cost_crores')} Cr**:\n"
                    f"- **Surface Cooling:** -{recommended.get('heat_reduction_c')}°C ({recommended.get('trees_count', 0)} trees)\n"
                    f"- **Flood Risk Change:** {recommended.get('flood_risk_change_pct')}%\n"
                    f"- **Traffic Capacity:** +{recommended.get('traffic_change_pct')}%\n"
                    f"- **Live PostGIS Context:** {sensor_lines}"
                )
            else:
                latest = db_ctx.get("latest_project")
                latest_note = (
                    f"Latest stored project: **{latest['location_description']}** ({latest['project_type']}, "
                    f"Rs. {latest['budget_crores']} Cr, status: `{latest['status']}`)."
                    if latest
                    else "No project requests have been analyzed yet."
                )
                reply = (
                    f"### PCMC Climate Intelligence Status\n\n"
                    f"{latest_note}\n\n"
                    f"**Live PostGIS Telemetry:** {sensor_lines}"
                )
            suggested_followups = [
                "Compare candidate designs for the active project",
                "Summarize live PostGIS sensor telemetry",
                "Show applicable PCMC climate rules",
            ]

        return ChatDecisionResponse(
            reply=reply,
            structured_intent={
                "problem_type": sq.problem_type.value,
                "confidence": sq.confidence,
                "detected_region": sq.region,
                "detected_budget": sq.budget,
                "priorities": sq.priorities,
            },
            suggested_followups=suggested_followups,
            region=active_region,
            budget=active_budget,
            timestamp=now_iso,
        )
