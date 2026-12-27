"""
schemas.py — Pydantic request/response models.

Keep validation logic here (field constraints, default values).
No database imports — this module has zero heavy dependencies.
"""
from typing import Optional
from pydantic import BaseModel


class RegisterInput(BaseModel):
    name: str
    email: str
    password: str
    city: str = ""
    diet: str = "any"
    allergens: list[str] = []
    address: str = ""
    budget: float = 500


class LoginInput(BaseModel):
    email: str
    password: str


class ProfileInput(BaseModel):
    name: Optional[str] = None
    city: Optional[str] = None
    address: Optional[str] = None
    diet: Optional[str] = None
    allergens: Optional[list[str]] = None
    budget: Optional[float] = None
    lat: Optional[float] = None
    lng: Optional[float] = None


class ConversationTitleInput(BaseModel):
    title: str


class EvalTokenInput(BaseModel):
    diet: str = "veg"
    allergens: list[str] = []
    city: str = ""
    budget: float = 500


class ChatInput(BaseModel):
    message: str
    conversation_id: Optional[str] = None
    city: Optional[str] = None
    stream: bool = False
    language: Optional[str] = None
