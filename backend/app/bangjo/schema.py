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


class BangJoCitation(BaseModel):
    label: str
    source: str | None = None


class BangJoAnswer(BaseModel):
    content: str
    source: str | None = None
    citations: list[BangJoCitation] | None = None


class BangJoCandidate(BaseModel):
    road_segment_id: str
    name: str
    count: int | None = None


class BangJoReply(BaseModel):
    needs_selection: bool
    answer: BangJoAnswer | None = None
    context_label: str | None = None
    candidates: list[BangJoCandidate] | None = None
    detail: str | None = None
    blocked: bool | None = None
    message: str | None = None
