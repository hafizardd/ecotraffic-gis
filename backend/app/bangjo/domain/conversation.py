"""Fit the prompt into the provider's token limit: context first, then history."""

import json
import re

from app.bangjo.domain.prompt import system_prompt
from app.core.config import settings


def estimate_tokens(text: str) -> int:
    """Deliberately conservative char estimate (chars/2).

    JSON, numbers, and Indonesian tokenize far denser than the old chars/4 guess;
    over-estimating only trims a little sooner, while under-estimating is what let
    ``prompt + max_tokens`` cross Groq's free-tier ceiling and return 413.
    """
    return max(1, len(text or "") // 2)


# Prompt headroom kept free beyond the output reservation, for provider-side drift.
BANGJO_SAFETY_TOKENS = 200
_TREND_QUERY = re.compile(
    r"\b(tren|trend|per jam|tiap jam|sepanjang hari|naik|turun|puncak|jam sibuk|pola|histori|history)\b",
    re.IGNORECASE,
)


def input_budget() -> int:
    """Prompt allowance once the full (untrimmed) output reservation is set aside."""
    return max(
        0,
        settings.BANGJO_REQUEST_TOKEN_LIMIT
        - settings.BANGJO_MAX_TOKENS
        - BANGJO_SAFETY_TOKENS,
    )


def series_summary(series: list[dict] | None) -> dict | None:
    """One-line summary of the time series so it doesn't dominate every prompt."""
    points = series or []
    if not points:
        return None
    present = []
    for point in points:
        values = [
            value
            for value in (point.get("emissions_kg_h") or {}).values()
            if value is not None
        ]
        if values:
            present.append((point.get("hour"), sum(values)))
    summary = {
        "jumlah_jam": len(points),
        "jumlah_jam_interpolasi": sum(
            1 for point in points if point.get("is_interpolated")
        ),
        "catatan": "ringkasan jam; minta 'tren per jam' bila perlu rincian tiap jam",
    }
    if present:
        peak_hour, peak_total = max(present, key=lambda item: item[1])
        low_hour, low_total = min(present, key=lambda item: item[1])
        summary.update(
            {
                "jam_puncak": peak_hour,
                "total_tertinggi_kg_h": round(peak_total, 3),
                "jam_terendah": low_hour,
                "total_terendah_kg_h": round(low_total, 3),
            }
        )
    return summary


def compact_context(context: dict, message: str, minimal: bool = False) -> dict:
    """Shrink the context for the prompt only; the full context is still built.

    Full time series is kept only when the question is time/trend-shaped.
    """
    compact = dict(context)
    compact.pop("generated_at", None)
    series = compact.pop("hourly_series", None)
    if series and not minimal and _TREND_QUERY.search(message or ""):
        compact["hourly_series"] = series
    else:
        summary = series_summary(series)
        if summary:
            compact["hourly_series_ringkasan"] = summary
    return compact


def user_turn(message: str, context: dict) -> str:
    return (
        f"Konteks:\n{json.dumps(context, ensure_ascii=False)}\n\nPertanyaan: {message}"
    )


def fit_messages(
    system: str, user_content: str, history: list[dict], tail: list[dict] | None = None
) -> list[dict] | None:
    """System + as much recent history as fits the prompt budget (newest kept).

    Returns ``None`` when even the current user turn does not fit, so the caller
    compacts the context. Output tokens are never reduced; input is trimmed.
    """
    budget = input_budget()
    tail = tail or []
    used = (
        estimate_tokens(system)
        + estimate_tokens(user_content)
        + sum(estimate_tokens(turn.get("content") or "") for turn in tail)
    )
    if used > budget:
        return None
    kept: list[dict] = []
    for turn in reversed(history):
        cost = estimate_tokens(turn.get("content") or "")
        if used + cost > budget:
            break
        kept.append(turn)
        used += cost
    kept.reverse()
    return [
        {"role": "system", "content": system},
        *kept,
        {"role": "user", "content": user_content},
        *tail,
    ]


def fit_context_conversation(
    message: str, context: dict, history: list[dict], style: str, language: str
) -> tuple[list[dict], dict]:
    """Pick the smallest context that fits, then fit history around it."""
    system = system_prompt(style, language)
    minimal = compact_context(context, message, minimal=True)
    for candidate in (context, compact_context(context, message), minimal):
        conversation = fit_messages(system, user_turn(message, candidate), history)
        if conversation is not None:
            return conversation, candidate
    # Extremely large context: send the minimal form without history, never 413.
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": user_turn(message, minimal)},
    ], minimal
