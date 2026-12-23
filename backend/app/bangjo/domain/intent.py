"""What a question is asking for. Deterministic, no LLM call."""

import re

from app.bangjo.domain.guardrails import _GREETING
from app.bangjo.domain.project_knowledge import is_meta_query as matches_project_topic
from app.core.config import settings
from app.segments.domain import SEGMENT_ID

_RANKING_QUERY = re.compile(
    r"\b(tersibuk|tertinggi|terbesar|terbanyak|terburuk|terbaik|terendah|terkecil|tersedikit|"
    r"paling\s+(sibuk|tinggi|besar|banyak|baik|buruk|rendah|kecil|sedikit)|top|ranking|peringkat)\b",
    re.IGNORECASE,
)

# Whole-dataset questions: summary phrasing rather than one measurement.
_OVERVIEW_QUERY = re.compile(
    r"\b(ringkasan|keseluruhan|seluruh data|semua data|total|dataset|rekap|summary)\b"
    r"|\bjumlah\s+(kamera|segmen|cctv|sampel|data)\b"
    r"|\bberapa\s+(kamera|segmen|cctv)\b",
    re.IGNORECASE,
)

# Requests that should get the structured ASI recommendation format.
_INTERVENTION_QUERY = re.compile(
    r"\b(intervensi|prioritas|asi|avoid|shift|improve|rekomendasi|saran|solusi|atasi|mengatasi|"
    r"perbaiki|perbaikan|strategi|langkah)\b",
    re.IGNORECASE,
)

# Explanatory follow-ups ("kenapa ...", "kok ...") expect a conversational answer,
# not the structured report.
_EXPLANATORY_QUERY = re.compile(
    r"^\s*(kenapa|mengapa|kok|gimana|bagaimana)\b", re.IGNORECASE
)

# Explicit recommendation/analysis intent words (no bare topic nouns), used to keep
# a why-question in report style when it literally asks for a fix.
_EXPLICIT_RECOMMENDATION = re.compile(
    r"\b(intervensi|prioritas|rekomendasi|rekomendasikan|saran|sarankan|solusi|"
    r"strategi|langkah|atasi|mengatasi|perbaiki|perbaikan|asi|avoid|shift|improve)\b",
    re.IGNORECASE,
)


def is_overview_query(message: str) -> bool:
    return bool(
        _OVERVIEW_QUERY.search(message or "") or _RANKING_QUERY.search(message or "")
    )


def is_intervention_query(message: str) -> bool:
    return bool(_INTERVENTION_QUERY.search(message or ""))


def classify_intent(message: str) -> str:
    """Response intent: ``analysis`` gets the structured ASI report; ``greeting``
    and ``general`` answer conversationally. Deterministic, no LLM call."""
    text = message or ""
    if _EXPLANATORY_QUERY.search(text) and not _EXPLICIT_RECOMMENDATION.search(text):
        return "general"
    if is_intervention_query(text):
        return "analysis"
    if _GREETING.search(text):
        return "greeting"
    return "general"


def is_meta_query(message: str) -> bool:
    """Project-knowledge question, gated by the rollout kill-switch."""
    return bool(
        settings.BANGJO_META_SCOPE_ENABLED and matches_project_topic(message or "")
    )


def dispatch_scope(message: str) -> dict:
    """One monitored location: meta knowledge or the single segment/overview."""
    if is_meta_query(message):
        return {"kind": "meta"}
    if is_overview_query(message):
        return {"kind": "overview"}
    return {"kind": "segment", "segment_ids": [SEGMENT_ID]}
