from typing import Literal

from pydantic import BaseModel, Field


class HistoryTurn(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    message: str
    road_segment_id: str | None = None
    language: Literal["id", "en"] = "id"
    history: list[HistoryTurn] = Field(default_factory=list)
