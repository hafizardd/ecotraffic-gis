"""Fit the prompt into the provider's token limit: context first, then history."""

import json
from itertools import accumulate, takewhile

from app.bangjo.domain.context import csv_table
from app.bangjo.domain.prompt import system_prompt


def estimate_tokens(text: str) -> int:
    """Deliberately conservative char estimate (chars/2).

    JSON, numbers, and Indonesian tokenize far denser than the old chars/4 guess;
    over-estimating only trims a little sooner, while under-estimating is what let
    ``prompt + max_tokens`` cross Groq's free-tier ceiling and return 413.
    """
    return max(1, len(text or "") // 2)


# Prompt headroom kept free beyond the output reservation, for provider-side drift.
BANGJO_SAFETY_TOKENS = 200


def input_budget(request_limit: int, max_tokens: int) -> int:
    """Prompt allowance once the full (untrimmed) output reservation is set aside."""
    return max(0, request_limit - max_tokens - BANGJO_SAFETY_TOKENS)


def series_summary(series: list[dict] | None) -> dict | None:
    """One-line summary of the time series so it doesn't dominate every prompt."""
    points = series or []
    if not points:
        return None
    # CO2eq is derived from pollutants already in the sum, so it never joins it.
    totals = [
        (point.get("hour"), sum(values))
        for point in points
        if (
            values := [
                value
                for key, value in (point.get("emissions_kg_h") or {}).items()
                if value is not None and key != "co2eq"
            ]
        )
    ]
    return {
        "jumlah_jam": len(points),
        "jumlah_jam_interpolasi": sum(
            1 for point in points if point.get("is_interpolated")
        ),
        "catatan": "rata-rata per jam; total = delapan polutan fisik tanpa co2eq",
        **(_extremes(totals) if totals else {}),
        "puncak_per_polutan_kg_h": _peaks(points),
    }


def _extremes(totals: list[tuple[str | None, float]]) -> dict:
    peak_hour, peak_total = max(totals, key=lambda item: item[1])
    low_hour, low_total = min(totals, key=lambda item: item[1])
    return {
        "jam_puncak": peak_hour,
        "total_tertinggi_kg_h": round(peak_total, 3),
        "jam_terendah": low_hour,
        "total_terendah_kg_h": round(low_total, 3),
    }


def _peaks(points: list[dict]) -> dict:
    """Highest hourly mean of each pollutant, and the hour it fell in."""
    peaks: dict[str, dict] = {}
    for point in points:
        for key, value in (point.get("emissions_kg_h") or {}).items():
            if value is not None and (key not in peaks or value > peaks[key]["nilai"]):
                peaks[key] = {"jam": point.get("hour"), "nilai": value}
    return {
        key: {**peak, "nilai": round(peak["nilai"], 3)} for key, peak in peaks.items()
    }


def hourly_table(series: list[dict]) -> str:
    """Every hour's means, short enough to sit in the prompt."""
    pollutants = list(series[0]["emissions_kg_h"])
    rows = [
        [
            # 2026-12-25T16:00:00+07:00 -> 12-25 16:00
            point["hour"][5:16].replace("T", " "),
            *(_short(point["emissions_kg_h"][key]) for key in pollutants),
            _short(sum(value or 0 for value in point["volume_per_hour"].values())),
        ]
        for point in series
    ]
    return csv_table(["jam_wib", *pollutants, "kendaraan_per_jam"], rows)


def _short(value: float | None) -> str:
    """Four significant digits; empty when there is no value."""
    return "" if value is None else f"{float(f'{value:.4g}'):g}"


def compact_context(context: dict, minimal: bool = False) -> dict:
    """The context as the prompt carries it; ``minimal`` leaves out the hourly table."""
    series = context.get("hourly_series")
    rest = {
        key: value
        for key, value in context.items()
        if key not in ("generated_at", "hourly_series")
    }
    if not series:
        return rest
    summary = {"hourly_series_ringkasan": series_summary(series)}
    if minimal:
        return {**rest, **summary}
    return {**rest, **summary, "hourly_series": hourly_table(series)}


def user_turn(message: str, context: dict) -> str:
    return (
        f"Konteks:\n{json.dumps(context, ensure_ascii=False)}\n\nPertanyaan: {message}"
    )


def fit_messages(
    system: str,
    user_content: str,
    history: list[dict],
    budget: int,
    tail: list[dict] | None = None,
) -> list[dict] | None:
    """System + as much recent history as fits the prompt budget (newest kept).

    Returns ``None`` when even the current user turn does not fit, so the caller
    compacts the context. Output tokens are never reduced; input is trimmed.
    """
    tail = tail or []
    used = (
        estimate_tokens(system)
        + estimate_tokens(user_content)
        + sum(estimate_tokens(turn.get("content") or "") for turn in tail)
    )
    if used > budget:
        return None
    running = accumulate(
        (estimate_tokens(turn.get("content") or "") for turn in reversed(history)),
        initial=used,
    )
    next(running)
    fitting = sum(1 for _ in takewhile(lambda total: total <= budget, running))
    return [
        {"role": "system", "content": system},
        *history[len(history) - fitting :],
        {"role": "user", "content": user_content},
        *tail,
    ]


def fit_context_conversation(
    message: str,
    context: dict,
    history: list[dict],
    style: str,
    language: str,
    budget: int,
) -> tuple[list[dict], dict]:
    """Pick the smallest context that fits, then fit history around it."""
    system = system_prompt(style, language)
    minimal = compact_context(context, minimal=True)
    for candidate in (compact_context(context), minimal):
        conversation = fit_messages(
            system, user_turn(message, candidate), history, budget
        )
        if conversation is not None:
            return conversation, candidate
    # Extremely large context: send the minimal form without history, never 413.
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": user_turn(message, minimal)},
    ], minimal
