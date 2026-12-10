"""Request bodies. Pydantic rejects bad input with HTTP 422 before any SQL runs."""
from datetime import date
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator


class RegisterIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str | None = Field(default=None, max_length=30)
    password: str = Field(min_length=8, max_length=72)


class LoginIn(BaseModel):
    # Plain string: a login only has to match a stored address. EmailStr would reject the
    # reserved ".local" domain used by the demo accounts (admin@findback.local).
    email: str = Field(min_length=3, max_length=190)
    password: str = Field(min_length=1, max_length=72)


class _ItemBase(BaseModel):
    category_id: int = Field(gt=0)
    title: str = Field(min_length=3, max_length=120)
    description: str = Field(min_length=5, max_length=2000)
    color: str | None = Field(default=None, max_length=40)
    location: str = Field(min_length=2, max_length=160)

    @field_validator("title", "description", "location", "color")
    @classmethod
    def strip(cls, v):
        return v.strip() if isinstance(v, str) else v


class LostIn(_ItemBase):
    date_lost: date

    @field_validator("date_lost")
    @classmethod
    def not_future(cls, v: date) -> date:
        if v > date.today():
            raise ValueError("date_lost cannot be in the future")
        return v


class FoundIn(_ItemBase):
    date_found: date
    hidden_details: str | None = Field(default=None, max_length=255)
    storage_location: str | None = Field(default=None, max_length=120)

    @field_validator("date_found")
    @classmethod
    def not_future(cls, v: date) -> date:
        if v > date.today():
            raise ValueError("date_found cannot be in the future")
        return v


class LostUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=120)
    description: str | None = Field(default=None, min_length=5, max_length=2000)
    color: str | None = Field(default=None, max_length=40)
    location: str | None = Field(default=None, min_length=2, max_length=160)
    status: Literal["open", "closed"] | None = None


class FoundUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=120)
    description: str | None = Field(default=None, min_length=5, max_length=2000)
    color: str | None = Field(default=None, max_length=40)
    location: str | None = Field(default=None, min_length=2, max_length=160)
    storage_location: str | None = Field(default=None, max_length=120)
    status: Literal["returned"] | None = None


class ClaimIn(BaseModel):
    found_item_id: int = Field(gt=0)
    lost_item_id: int | None = Field(default=None, gt=0)
    verification_details: str = Field(min_length=10, max_length=2000)


class ReviewIn(BaseModel):
    note: str | None = Field(default=None, max_length=255)
    # The admin must confirm the claimant's answers match the private details before release.
    verification_confirmed: bool = False


class DemoIn(BaseModel):
    claim_id: int = Field(gt=0)
    mode: Literal["commit", "rollback"]
