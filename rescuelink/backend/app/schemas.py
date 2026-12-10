"""Request bodies and fixed vocabularies for RescueLink."""
from typing import Literal

from pydantic import BaseModel, Field

Category = Literal["fire", "medical", "flood", "earthquake", "road_accident", "rescue", "other"]
Priority = Literal["low", "medium", "high", "critical"]
Skill = Literal["first_aid", "paramedic", "firefighting", "water_rescue", "search_rescue", "hazmat", "traffic"]
ResourceType = Literal["ambulance", "fire_truck", "rescue_boat", "medical_kit", "stretcher", "generator", "rope_kit"]

CATEGORY_SKILLS: dict[str, list[str]] = {
    "fire": ["firefighting", "first_aid"],
    "medical": ["paramedic", "first_aid"],
    "flood": ["water_rescue", "first_aid"],
    "earthquake": ["search_rescue", "first_aid"],
    "road_accident": ["paramedic", "traffic"],
    "rescue": ["search_rescue"],
    "other": ["first_aid"],
}


class RegisterIn(BaseModel):
    username: str = Field(min_length=3, max_length=40, pattern=r"^[a-zA-Z0-9_.]+$")
    full_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=8, max_length=72)


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=40)
    password: str = Field(min_length=1, max_length=72)


class Location(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    address: str = Field(min_length=2, max_length=200)


class NeedIn(BaseModel):
    type: ResourceType
    quantity: int = Field(ge=1, le=20)


class IncidentIn(BaseModel):
    title: str = Field(min_length=3, max_length=120)
    description: str = Field(min_length=5, max_length=2000)
    category: Category
    priority: Priority
    location: Location
    people_affected: int = Field(default=0, ge=0, le=100000)
    required_skills: list[Skill] | None = None
    required_resources: list[NeedIn] = Field(default_factory=list, max_length=10)


class IncidentUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=120)
    description: str | None = Field(default=None, min_length=5, max_length=2000)
    priority: Priority | None = None
    status: Literal["in_progress", "resolved", "cancelled"] | None = None


class ResponderIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    unit: str = Field(min_length=2, max_length=80)
    skills: list[Skill] = Field(min_length=1)
    level: int = Field(ge=1, le=3, description="1 basic, 2 advanced, 3 specialist")
    location: Location
    equipment: list[ResourceType] = Field(default_factory=list)
    contact: str | None = Field(default=None, max_length=40)


class ResponderUpdate(BaseModel):
    status: Literal["available", "off_duty"] | None = None
    location: Location | None = None
    skills: list[Skill] | None = None
    equipment: list[ResourceType] | None = None


class ResourceIn(BaseModel):
    type: ResourceType
    name: str = Field(min_length=2, max_length=120)
    station: str = Field(min_length=2, max_length=120)
    total: int = Field(ge=0, le=1000)


class ResourceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    station: str | None = Field(default=None, min_length=2, max_length=120)
    total: int | None = Field(default=None, ge=0, le=1000)


class ReserveIn(BaseModel):
    resource_id: str = Field(pattern=r"^[0-9a-f]{24}$")
    quantity: int = Field(ge=1, le=20)


class AssignIn(BaseModel):
    incident_id: str = Field(pattern=r"^[0-9a-f]{24}$")
    responder_id: str = Field(pattern=r"^[0-9a-f]{24}$")
    resources: list[ReserveIn] = Field(default_factory=list, max_length=10)
    note: str | None = Field(default=None, max_length=255)


class AssignmentUpdate(BaseModel):
    status: Literal["completed", "cancelled"]


class DemoIn(BaseModel):
    mode: Literal["commit", "abort"]
    incident_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{24}$")
    responder_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{24}$")
