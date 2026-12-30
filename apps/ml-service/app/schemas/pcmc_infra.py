import math
from pydantic import BaseModel, Field, model_validator
from typing import Optional


class InfraRequestInput(BaseModel):
    raw_request: str
    officer_name: str = "PCMC Officer"
    officer_email: Optional[str] = None
    enable_web_research: bool = False


class WeightOverride(BaseModel):
    priority_flood: float = Field(default=0.25, ge=0, allow_inf_nan=False)
    priority_heat: float = Field(default=0.25, ge=0, allow_inf_nan=False)
    priority_traffic: float = Field(default=0.25, ge=0, allow_inf_nan=False)
    priority_cost: float = Field(default=0.25, ge=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def normalize_weights(self):
        names = ("priority_flood", "priority_heat", "priority_traffic", "priority_cost")
        largest = max(getattr(self, name) for name in names)
        if largest == 0:
            raise ValueError("objective weights must have a positive total")
        scaled_total = sum(getattr(self, name) / largest for name in names)
        for name in names:
            setattr(self, name, (getattr(self, name) / largest) / scaled_total)
        return self


class SimulateInput(BaseModel):
    project_type: str
    length_km: float = Field(default=2.0, ge=0, allow_inf_nan=False)
    area_hectares: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False)
    spatial_form: str = "corridor"  # "corridor" | "site"
    custom_label: Optional[str] = None
    budget_crores: float = Field(default=50.0, gt=0, allow_inf_nan=False)
    deadline_months: Optional[int] = Field(default=None, gt=0)
    green_infra_requested: bool = True
    road_width_target_m: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False)
    tree_strip_width_m: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)
    permeable_paving_pct: Optional[float] = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    tree_species: Optional[str] = None
    weights: WeightOverride = Field(default_factory=WeightOverride)

    @model_validator(mode="before")
    @classmethod
    def validate_park_area(cls, data):
        if not isinstance(data, dict) or data.get("project_type") != "park":
            return data
        area = data.get("area_hectares")
        if area is None:
            return data
        if isinstance(area, bool):
            raise ValueError("area_hectares must be a positive finite number")
        try:
            value = float(area)
        except (TypeError, ValueError) as exc:
            raise ValueError("area_hectares must be a positive finite number") from exc
        if not math.isfinite(value) or value <= 0:
            raise ValueError("area_hectares must be a positive finite number")
        return data
