from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field

from app.schemas.environmental_data import EnvironmentalDataset
from app.schemas.query import StructuredQuery


class AssessmentStatus(str, Enum):
    ASSESSED = "assessed"
    NOT_ASSESSED = "not_assessed"


class RiskLevel(str, Enum):
    LOW = "low"
    MODERATE = "moderate"
    HIGH = "high"
    VERY_HIGH = "very_high"
    UNKNOWN = "unknown"


class RiskFactor(BaseModel):
    name: str
    contribution: float = Field(ge=0, le=100)
    explanation: str


class RiskAnalysisRequest(BaseModel):
    structured_query: StructuredQuery
    environmental_data: EnvironmentalDataset


class RiskAnalysisResult(BaseModel):
    region: str
    problem_type: str

    assessment_status: AssessmentStatus = AssessmentStatus.ASSESSED
    risk_score: Optional[float] = Field(default=None, ge=0, le=100)
    risk_level: RiskLevel

    summary: str
    risk_factors: list[RiskFactor]

    is_mock_data: bool
    data_source: str


class RiskAnalysisResponse(BaseModel):
    request: RiskAnalysisRequest
    result: RiskAnalysisResult
