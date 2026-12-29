"""
Scenario-derived recommendation adapter for /optimization/recommend.

Uses explicit prototype fixture estimates when only mock intervention data is
available, labels them visibly, validates inputs strictly, and returns explicit
insufficient_data / no_feasible_option responses instead of clamping costs.
"""
from itertools import combinations
import math
import re
from typing import Any, Dict, List, Optional, Tuple


MOCK_DATA_SOURCE = "prototype_mock_estimates"
DEFAULT_CURRENCY = "INR"
DEFAULT_PRIORITIES: Dict[str, float] = {
    "resilience": 0.4,
    "cost": 0.3,
    "environment": 0.2,
    "feasibility": 0.1,
}
PRIORITY_KEYS: Tuple[str, ...] = tuple(DEFAULT_PRIORITIES.keys())

MOCK_DISCLAIMER = (
    "Prototype mock estimates only (not evidence-backed field or engineering "
    "outcomes; do not treat as approved or operationally safe)."
)

# Prototype mock fixture estimates aligned with intervention keys in
# infra/db/init/01_init.sql and app/schemas/scenario.py.
# Costs are in INR; environmental_impact_score is a 0-100 co-benefit score
# (higher is better).
INTERVENTION_MOCK_ESTIMATES: Dict[str, Dict[str, Any]] = {
    "drainage_expansion": {
        "name": "Drainage Capacity Expansion",
        "cost": 300_000_000.0,
        "flood_risk_reduction_pct": 48.0,
        "groundwater_recharge_pct": -8.0,
        "urban_heat_reduction_pct": 2.0,
        "environmental_impact_score": 45.0,
        "implementation_time_months": 18,
    },
    "culvert_reinforcement": {
        "name": "Culvert Reinforcement",
        "cost": 180_000_000.0,
        "flood_risk_reduction_pct": 34.0,
        "groundwater_recharge_pct": -4.0,
        "urban_heat_reduction_pct": 0.0,
        "environmental_impact_score": 42.0,
        "implementation_time_months": 14,
    },
    "drainage_maintenance": {
        "name": "Drainage Cleaning & Maintenance",
        "cost": 40_000_000.0,
        "flood_risk_reduction_pct": 18.0,
        "groundwater_recharge_pct": 2.0,
        "urban_heat_reduction_pct": 0.0,
        "environmental_impact_score": 78.0,
        "implementation_time_months": 3,
    },
    "wetland_restoration": {
        "name": "Wetland Restoration",
        "cost": 110_000_000.0,
        "flood_risk_reduction_pct": 32.0,
        "groundwater_recharge_pct": 35.0,
        "urban_heat_reduction_pct": 14.0,
        "environmental_impact_score": 92.0,
        "implementation_time_months": 12,
    },
    "retention_pond": {
        "name": "Stormwater Retention Pond",
        "cost": 80_000_000.0,
        "flood_risk_reduction_pct": 28.0,
        "groundwater_recharge_pct": 24.0,
        "urban_heat_reduction_pct": 8.0,
        "environmental_impact_score": 84.0,
        "implementation_time_months": 14,
    },
    "riparian_buffer": {
        "name": "Riparian Buffer Restoration",
        "cost": 30_000_000.0,
        "flood_risk_reduction_pct": 12.0,
        "groundwater_recharge_pct": 18.0,
        "urban_heat_reduction_pct": 10.0,
        "environmental_impact_score": 94.0,
        "implementation_time_months": 8,
    },
    "permeable_pavement": {
        "name": "Permeable Pavement",
        "cost": 65_000_000.0,
        "flood_risk_reduction_pct": 22.0,
        "groundwater_recharge_pct": 28.0,
        "urban_heat_reduction_pct": 10.0,
        "environmental_impact_score": 86.0,
        "implementation_time_months": 10,
    },
    "bioswales": {
        "name": "Bioswales & Rain Gardens",
        "cost": 55_000_000.0,
        "flood_risk_reduction_pct": 20.0,
        "groundwater_recharge_pct": 26.0,
        "urban_heat_reduction_pct": 12.0,
        "environmental_impact_score": 90.0,
        "implementation_time_months": 8,
    },
    "rainwater_harvesting": {
        "name": "Community Rainwater Harvesting",
        "cost": 30_000_000.0,
        "flood_risk_reduction_pct": 14.0,
        "groundwater_recharge_pct": 34.0,
        "urban_heat_reduction_pct": 4.0,
        "environmental_impact_score": 88.0,
        "implementation_time_months": 6,
    },
    "urban_green_space": {
        "name": "Urban Green Spaces",
        "cost": 45_000_000.0,
        "flood_risk_reduction_pct": 12.0,
        "groundwater_recharge_pct": 22.0,
        "urban_heat_reduction_pct": 20.0,
        "environmental_impact_score": 95.0,
        "implementation_time_months": 12,
    },
}


def _parse_positive_budget(raw_budget: Any) -> Optional[float]:
    if raw_budget is None or isinstance(raw_budget, bool):
        return None
    try:
        value = float(raw_budget)
    except (ValueError, TypeError):
        return None
    if not math.isfinite(value) or value <= 0.0:
        return None
    return value


def _normalize_priorities(
    raw_priorities: Optional[Dict[str, Any]],
) -> Optional[Dict[str, float]]:
    if raw_priorities is None or raw_priorities == {}:
        return dict(DEFAULT_PRIORITIES)
    if not isinstance(raw_priorities, dict):
        return None

    parsed: Dict[str, float] = {}
    for key in PRIORITY_KEYS:
        val = raw_priorities.get(key, 0.0)
        if val is None or isinstance(val, bool):
            return None
        try:
            num = float(val)
        except (ValueError, TypeError):
            return None
        if not math.isfinite(num) or num < 0.0:
            return None
        parsed[key] = num

    total = sum(parsed.values())
    if total <= 0.0:
        return None
    return {key: parsed[key] / total for key in PRIORITY_KEYS}


def _slug(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return cleaned[:32] or "scenario"


def _format_amount(amount: float, currency: str) -> str:
    if currency.upper() == "INR":
        return f"INR {amount:,.0f} (Rs. {amount / 10_000_000:.2f} Cr)"
    return f"{currency} {amount:,.2f}"


def _combine_diminishing(values: List[float]) -> float:
    remaining = 1.0
    for val in values:
        clamped = max(0.0, min(100.0, val))
        remaining *= 1.0 - clamped / 100.0
    return round((1.0 - remaining) * 100.0, 2)


def _combine_groundwater(values: List[float]) -> float:
    positives = [v for v in values if v >= 0.0]
    negatives = [v for v in values if v < 0.0]
    combined = _combine_diminishing(positives) if positives else 0.0
    combined += sum(negatives)
    return round(max(-100.0, min(100.0, combined)), 2)


def _evaluate_combo(
    *,
    scenario_slug: str,
    combo_keys: Tuple[str, ...],
    budget: float,
    currency: str,
    weights: Dict[str, float],
) -> Tuple[Dict[str, Any], Optional[Dict[str, float]]]:
    entries = [INTERVENTION_MOCK_ESTIMATES[k] for k in combo_keys]
    ordered_keys = sorted(combo_keys)
    combination_id = (
        f"combo-{scenario_slug}-"
        + "-".join(k.replace("_", "-") for k in ordered_keys)
    )
    scenario_names = [entry["name"] for entry in entries]
    total_cost = round(sum(entry["cost"] for entry in entries), 2)
    feasible = total_cost <= budget
    headroom = round(budget - total_cost, 2) if feasible else None
    budget_shortfall = round(total_cost - budget, 2) if not feasible else 0.0

    flood_red = _combine_diminishing(
        [entry["flood_risk_reduction_pct"] for entry in entries]
    )
    gw_recharge = _combine_groundwater(
        [entry["groundwater_recharge_pct"] for entry in entries]
    )
    heat_red = _combine_diminishing(
        [entry["urban_heat_reduction_pct"] for entry in entries]
    )
    env_score = round(
        sum(entry["environmental_impact_score"] for entry in entries) / len(entries),
        2,
    )
    impl_months = max(entry["implementation_time_months"] for entry in entries)

    scores: Optional[Dict[str, float]] = None
    optimization_score: Optional[float] = None
    if feasible:
        resilience = round(
            max(0.0, min(1.0, (flood_red * 0.5 + max(0.0, gw_recharge) * 0.3 + heat_red * 0.2) / 100.0)),
            4,
        )
        cost_score = round(max(0.0, min(1.0, (budget - total_cost) / budget)), 4)
        environment = round(max(0.0, min(1.0, env_score / 100.0)), 4)
        feasibility = round(max(0.0, min(1.0, 1.0 - impl_months / 36.0)), 4)
        overall = round(
            weights["resilience"] * resilience
            + weights["cost"] * cost_score
            + weights["environment"] * environment
            + weights["feasibility"] * feasibility,
            4,
        )
        scores = {
            "resilience": resilience,
            "cost": cost_score,
            "environment": environment,
            "feasibility": feasibility,
            "overall": overall,
        }
        optimization_score = round(overall * 100.0, 2)

    candidate: Dict[str, Any] = {
        "combination_id": combination_id,
        "scenario_ids": list(combo_keys),
        "scenario_names": scenario_names,
        "total_cost": total_cost,
        "budget": budget,
        "headroom": headroom,
        "budget_shortfall": budget_shortfall,
        "feasible": feasible,
        "currency": currency,
        "estimated_flood_risk_reduction_percentage": flood_red,
        "groundwater_recharge_benefit_percentage": gw_recharge,
        "urban_heat_reduction_percentage": heat_red,
        "environmental_impact_score": env_score,
        "implementation_time_months": impl_months,
        "optimization_score": optimization_score,
        "is_mock_estimate": True,
        "data_source": MOCK_DATA_SOURCE,
    }
    return candidate, scores


def _insufficient_data_response(
    *,
    reason: str,
    scenario_id: Optional[str] = None,
    scenario_name: Optional[str] = None,
    budget: Optional[float] = None,
    currency: str = DEFAULT_CURRENCY,
    unmodeled_interventions: Optional[List[str]] = None,
) -> Dict[str, Any]:
    return {
        "status": "insufficient_data",
        "scenario_id": scenario_id,
        "scenario_name": scenario_name,
        "budget": budget,
        "headroom": None,
        "currency": currency,
        "is_mock_data": True,
        "data_source": MOCK_DATA_SOURCE,
        "unmodeled_interventions": unmodeled_interventions or [],
        "alternatives_evaluated": 0,
        "alternatives": [],
        "recommended": None,
        "scores": None,
        "explanation": (
            f"Insufficient data to recommend a portfolio: {reason} "
            "No recommendation or feasibility score was generated. "
            "Do not treat this result as safe or approved for operational use."
        ),
    }


def recommend_for_scenario(
    *,
    scenario: Optional[Dict[str, Any]],
    priorities: Optional[Dict[str, Any]] = None,
    budget_constraint: Any = None,
) -> Dict[str, Any]:
    """
    Derive recommendation alternatives, scores, and explanation from the
    supplied scenario, interventions, priorities, and budget constraint.
    """
    if not isinstance(scenario, dict) or not scenario:
        return _insufficient_data_response(
            reason="a scenario object with interventions is required."
        )

    raw_id = scenario.get("id")
    scenario_id = str(raw_id).strip() if raw_id not in (None, "") else None
    raw_name = scenario.get("name")
    scenario_name = str(raw_name).strip() if raw_name not in (None, "") else None
    raw_currency = scenario.get("currency")
    currency = (
        str(raw_currency).strip()
        if isinstance(raw_currency, str) and raw_currency.strip()
        else DEFAULT_CURRENCY
    )

    raw_budget = budget_constraint if budget_constraint is not None else scenario.get("budget")
    budget = _parse_positive_budget(raw_budget)
    if budget is None:
        return _insufficient_data_response(
            reason="a positive, finite numeric budget or budget_constraint is required.",
            scenario_id=scenario_id,
            scenario_name=scenario_name,
            currency=currency,
        )

    weights = _normalize_priorities(priorities)
    if weights is None:
        return _insufficient_data_response(
            reason="priorities must contain finite non-negative weights with a positive total.",
            scenario_id=scenario_id,
            scenario_name=scenario_name,
            budget=budget,
            currency=currency,
        )

    raw_interventions = scenario.get("interventions")
    if not isinstance(raw_interventions, list) or not raw_interventions:
        return _insufficient_data_response(
            reason="scenario.interventions must be a non-empty list of intervention keys.",
            scenario_id=scenario_id,
            scenario_name=scenario_name,
            budget=budget,
            currency=currency,
        )

    normalized_keys: List[str] = []
    seen = set()
    for item in raw_interventions:
        if not isinstance(item, str):
            continue
        key = item.strip().lower()
        if key and key not in seen:
            seen.add(key)
            normalized_keys.append(key)

    if not normalized_keys:
        return _insufficient_data_response(
            reason="scenario.interventions did not contain any valid intervention keys.",
            scenario_id=scenario_id,
            scenario_name=scenario_name,
            budget=budget,
            currency=currency,
        )

    known_keys = [k for k in normalized_keys if k in INTERVENTION_MOCK_ESTIMATES]
    unmodeled_keys = [k for k in normalized_keys if k not in INTERVENTION_MOCK_ESTIMATES]

    if not known_keys:
        return _insufficient_data_response(
            reason=(
                "none of the requested interventions have prototype fixture estimates "
                f"({', '.join(unmodeled_keys)})."
            ),
            scenario_id=scenario_id,
            scenario_name=scenario_name,
            budget=budget,
            currency=currency,
            unmodeled_interventions=unmodeled_keys,
        )

    scenario_slug = _slug(scenario_id or scenario_name or "scenario")
    max_combo_size = len(known_keys) if len(known_keys) <= 4 else 3

    evaluated: List[Tuple[Dict[str, Any], Optional[Dict[str, float]]]] = []
    for size in range(1, max_combo_size + 1):
        for combo_keys in combinations(known_keys, size):
            evaluated.append(
                _evaluate_combo(
                    scenario_slug=scenario_slug,
                    combo_keys=combo_keys,
                    budget=budget,
                    currency=currency,
                    weights=weights,
                )
            )

    feasible = [item for item in evaluated if item[0]["feasible"]]
    infeasible = [item for item in evaluated if not item[0]["feasible"]]

    feasible.sort(
        key=lambda item: (
            -(item[0]["optimization_score"] or 0.0),
            item[0]["total_cost"],
            item[0]["combination_id"],
        )
    )
    infeasible.sort(
        key=lambda item: (
            item[0]["total_cost"],
            item[0]["combination_id"],
        )
    )

    alternatives = [item[0] for item in feasible] + [item[0] for item in infeasible]
    label = scenario_name or scenario_id or "provided scenario"
    unmodeled_note = (
        f" Excluded unmodeled interventions without fixture estimates: {', '.join(unmodeled_keys)}."
        if unmodeled_keys
        else ""
    )

    if not feasible:
        cheapest = infeasible[0][0]
        explanation = (
            f"No feasible portfolio found for '{label}' within the budget of "
            f"{_format_amount(budget, currency)}. Evaluated {len(alternatives)} "
            f"candidate combination(s); the lowest-cost option is "
            f"{', '.join(cheapest['scenario_names'])} ({cheapest['combination_id']}) at "
            f"{_format_amount(cheapest['total_cost'], currency)}, exceeding budget by "
            f"{_format_amount(cheapest['budget_shortfall'], currency)}."
            f"{unmodeled_note} "
            f"{MOCK_DISCLAIMER}"
        )
        return {
            "status": "no_feasible_option",
            "scenario_id": scenario_id,
            "scenario_name": scenario_name,
            "budget": budget,
            "headroom": None,
            "currency": currency,
            "is_mock_data": True,
            "data_source": MOCK_DATA_SOURCE,
            "unmodeled_interventions": unmodeled_keys,
            "alternatives_evaluated": len(alternatives),
            "alternatives": alternatives,
            "recommended": None,
            "scores": None,
            "explanation": explanation,
        }

    best_combo, best_scores = feasible[0]
    recommended = {
        **best_combo,
        "scenario_id": scenario_id,
        "scenario_name": scenario_name,
    }
    headroom = best_combo["headroom"]

    explanation = (
        f"Selected {best_combo['combination_id']} ({', '.join(best_combo['scenario_names'])}) "
        f"for scenario '{label}' within a budget of {_format_amount(budget, currency)}. "
        f"Estimated total cost is {_format_amount(best_combo['total_cost'], currency)}, "
        f"leaving {_format_amount(headroom, currency)} in budget headroom. "
        f"Evaluated {len(alternatives)} candidate combination(s) ({len(feasible)} feasible); "
        f"overall weighted score is {best_scores['overall']:.4f} "
        f"(modeled flood reduction {best_combo['estimated_flood_risk_reduction_percentage']:.1f}%, "
        f"groundwater recharge {best_combo['groundwater_recharge_benefit_percentage']:+.1f}%, "
        f"urban heat reduction {best_combo['urban_heat_reduction_percentage']:.1f}%, "
        f"environmental score {best_combo['environmental_impact_score']:.1f}/100, "
        f"duration {best_combo['implementation_time_months']} months)."
        f"{unmodeled_note} "
        f"{MOCK_DISCLAIMER}"
    )

    return {
        "status": "recommended",
        "scenario_id": scenario_id,
        "scenario_name": scenario_name,
        "budget": budget,
        "headroom": headroom,
        "currency": currency,
        "is_mock_data": True,
        "data_source": MOCK_DATA_SOURCE,
        "unmodeled_interventions": unmodeled_keys,
        "alternatives_evaluated": len(alternatives),
        "alternatives": alternatives,
        "recommended": recommended,
        "scores": best_scores,
        "explanation": explanation,
    }
