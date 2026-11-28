"""Modelos de entrada da API (Pydantic v2). Os nomes do JSON são camelCase, como no frontend."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")

    def to_params(self) -> dict:
        """Dicionário camelCase sem campos vazios, no formato esperado pelos serviços."""
        return self.model_dump(by_alias=True, exclude_none=True)


class Athlete(CamelModel):
    mass_kg: float = Field(ge=30, le=200)
    height_m: float = Field(gt=0.5, lt=2.5)
    sex: Literal["male", "female"]
    stance: Literal["orthodox", "southpaw"] = "orthodox"


class Point(CamelModel):
    x: float
    y: float


class Reference(CamelModel):
    p1: Point
    p2: Point
    length_m: float = Field(gt=0)


class Thresholds(CamelModel):
    hand: Optional[float] = Field(default=None, gt=0)
    foot: Optional[float] = Field(default=None, gt=0)
    knee: Optional[float] = Field(default=None, gt=0)


class ExtractOptions(CamelModel):
    mode: Literal["training", "fight"] = "training"
    model: Literal["heavy", "full", "lite"] = "heavy"
    fps: Optional[float] = Field(default=None, gt=0, le=1000)
    start_time: Optional[float] = Field(default=None, ge=0)
    end_time: Optional[float] = Field(default=None, gt=0)


class TrainingRequest(CamelModel):
    athlete: Athlete
    reference: Optional[Reference] = None
    training_type: str = "bag"  # bag, pads, shadow, sparring, fight (só "sparring" gera aviso)
    thresholds: Optional[Thresholds] = None
    window: Optional[int] = Field(default=None, ge=4, le=51)
    order: Optional[int] = Field(default=None, ge=2, le=6)


class FightRequest(CamelModel):
    athlete: Athlete
    track_id: str
    opponent_height_m: Optional[float] = Field(default=None, gt=0.5, lt=2.5)
    camera_mode: Literal["handheld", "fixed"] = "handheld"
    window: Optional[int] = Field(default=None, ge=4, le=51)
    order: Optional[int] = Field(default=None, ge=2, le=6)


class CalibrationRequest(CamelModel):
    height_m: Optional[float] = Field(default=None, gt=0.5, lt=2.5)
    reference: Optional[Reference] = None


class ReferenceCalibrationRequest(CamelModel):
    p1: Point
    p2: Point
    length_m: float = Field(gt=0)


class KinematicsRequest(CamelModel):
    joint: str
    meters_per_pixel: Optional[float] = Field(default=None, gt=0)
    body_height_m: Optional[float] = Field(default=None, gt=0.5, lt=2.5)
    window: Optional[int] = Field(default=None, ge=4, le=51)
    order: Optional[int] = Field(default=None, ge=2, le=6)


class PowerAthlete(CamelModel):
    mass_kg: float = Field(ge=30, le=200)
    sex: Literal["male", "female"]


class PowerMetricsRequest(CamelModel):
    athlete: PowerAthlete
    strikes: list[dict] = Field(default_factory=list)


class SummaryRequest(CamelModel):
    strikes: list[dict]
    include_flagged: bool = False


class ImpactSample(CamelModel):
    type: str
    momentum: float
    force_n: float


class FitImpactRequest(CamelModel):
    samples: list[ImpactSample]
    min_samples: int = Field(default=8, ge=3)


class PredictImpactRequest(CamelModel):
    models: dict
    strike: dict
