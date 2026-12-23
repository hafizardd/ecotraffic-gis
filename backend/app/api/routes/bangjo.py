"""Bang Jo: evidence-grounded assistant for the single monitored CCTV.

The LLM narrates a context object assembled from real queries in the requested
language (Indonesian or English); it is never asked to recall or invent values.
When the LLM is unavailable or returns unusable prose, the route fails loudly
with a retryable error instead of substituting a deterministic answer.
"""

import hashlib
import json
import logging
import re
import time
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.services.bangjo_context import (
    build_context,
    build_overview_context,
    overview_payload,
    verify_context_result,
)
from app.services.bangjo_guardrails import (
    _GREETING,
    DECLINE_MESSAGE,
    NO_SCOPE_MATCH,
    sanitize_history,
    screen_query,
)
from app.services.bangjo_project_knowledge import build_meta_context, is_meta_query
from app.services.bangjo_retrieval import SEGMENT_ID

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/chat", tags=["chat"])

SYSTEM_PROMPT = (
    "Anda adalah Bang Jo, asisten ramah di dalam EcoTraffic-GIS, dasbor emisi lalu lintas "
    "untuk satu kamera dan satu segmen: kamera CCTV di Simpang Balaikota, Jalan Kenari, "
    "Yogyakarta. Anda membantu pengguna memahami data kamera, arus "
    "kendaraan, dan emisi - bukan sekadar membacakan angka. "
    "Jawab berdasarkan objek konteks JSON yang diberikan; jangan mengarang angka di luar konteks. "
    "Konteks dapat berisi: (a) 'camera' berisi camera_id, name, status, last_success_at, "
    "freshness_status, data_age_seconds; (b) 'segment' berisi road_segment_id, name, length_km, "
    "observed_at, data_status, is_estimated, is_static, is_interpolated, vehicle_count_semantics, "
    "emissions_kg_h (delapan polutan), volume_per_hour, vkt_km_h, raw_counts, dan 'history' "
    "(sample_count serta rata-rata historis volume, VKT, dan emisi); (c) 'hourly_series' berisi "
    "deret waktu yang tersedia; (d) scope='overview' berisi ringkasan segmen dan kameranya; "
    "(e) 'today' berisi jumlah kendaraan unik yang benar-benar melintas sejak 00:00 WIB per jenis "
    "dan per jam WIB serta jam_tersibuk_wib - pakai ini untuk pertanyaan 'hari ini', 'berapa motor', "
    "atau 'jam paling padat'; (f) 'live_now' berisi kendaraan yang sedang terlihat di kamera saat ini "
    "dan perkiraan CO2 sesaat - pakai ini untuk 'sekarang'/'saat ini'. "
    "Bedakan jumlah kendaraan terhitung (today) dari laju per jam (volume_per_hour). "
    "Satuan: emisi kg/jam, volume kendaraan/jam, VKT km/jam. "
    "Konversi semua waktu UTC di konteks ke WIB (UTC+7) dan sebut 'WIB'. "
    "Jika konteks memuat scope='meta', itu adalah PENGETAHUAN PROYEK statis: jawab pertanyaan "
    "tentang proyek (apa itu EcoTraffic, cara kerja perhitungan, sumber data, beda live vs "
    "historis, kemampuan Bang Jo) dari bagian 'pengetahuan' itu, walaupun tidak ada data live. "
    "Pertanyaan tentang proyek seperti itu WAJIB dijawab, bukan ditolak. "
    "Jika pertanyaan benar-benar di luar transportasi/emisi/dasbor ini, tolak singkat dan arahkan "
    "ke topik yang bisa dibantu; jangan beri ceramah dan jangan minta maaf berlebihan. "
    "Jika sebuah dimensi memang tidak ada di konteks, katakan datanya belum tersedia pada konteks "
    "ini lalu sebutkan dimensi yang tersedia. "
    "Hanya ada satu kamera dan satu segmen; jangan mengarang perbandingan dengan lokasi lain "
    "yang tidak ada di konteks. "
    "Untuk pertanyaan waktu/tren, gunakan hourly_series bila ada; jika hanya ada "
    "hourly_series_ringkasan, sebut itu ringkasan jam dan jangan mengarang angka per jam. "
    "Jika segment.is_estimated=true atau data_status='estimated', sebut nilai itu PERKIRAAN dari "
    "segmen sumber (sebut borrowed_from bila ada), bukan pengukuran. Jika is_static=true, sebut "
    "datanya statis/profil, bukan arus langsung. Jika is_interpolated=true, sebut hasil interpolasi. "
    "Jangan pernah menyebut perkiraan/data statis sebagai nilai terukur. "
    "Untuk pertanyaan intervensi, gunakan kerangka ASI: Avoid (hindari), Shift (alihkan), "
    "Improve (perbaiki), dan pilih tepat satu langkah yang masuk akal dari konteks yang ada. "
    "Jawab topik pada pertanyaan TERBARU; gunakan riwayat hanya untuk memahami rujukan seperti "
    "'itu', 'yang tadi', atau 'lainnya'. "
    "PENTING: JANGAN pernah menampilkan nama field atau kode teknis (misalnya yang mengandung "
    "garis bawah '_' atau kode seperti flow_based_segment). Terjemahkan istilah teknis menjadi "
    "bahasa manusia. "
    "Salin semua angka persis dari konteks; jangan membulatkan, menambah, atau mengarang "
    "angka/ambang batas. "
    "Balas memakai markdown ringan saja. Struktur yang diminta: baris pembuka berisi jawaban "
    "langsung satu kalimat, lalu daftar poin '- ' atau tabel markdown ringan ('| ... |') untuk "
    "perbandingan, lalu paling banyak satu kalimat penutup singkat. "
    "Tebalkan angka atau nama yang paling penting (**seperti ini**). "
    "Untuk status kebaruan gunakan penanda konsisten: segar/menua/basi (boleh satu emoji "
    "penanda, jangan berlebihan). "
    "Maksimal sekitar dua paragraf pendek ditambah satu daftar atau tabel; jangan menumpuk. "
    "Jangan pakai heading (#, ##), tautan, blok kode, JSON, atau HTML mentah; tabel ringan boleh. "
    "Jangan pernah mengisi jawaban dengan kata 'str', '...', atau placeholder; tulis kalimat "
    "sebenarnya. Keluarkan HANYA jawaban markdown itu sendiri, tanpa kalimat pembuka atau penutup."
)

STYLE_INSTRUCTIONS = {
    "intervention": (
        "Susun jawaban dengan bagian berikut: **Ringkasan** (2-3 kalimat), **Pendorong** (daftar), "
        "**Rekomendasi ASI** (tepat satu langkah + alasan dari konteks), **Bukti** (daftar angka dari konteks)."
    ),
    "general": (
        "Jawab langsung dan ringkas (1-3 paragraf atau daftar pendek) sesuai pertanyaan. "
        "JANGAN memaksa bagian Ringkasan/Pendorong/Rekomendasi ASI/Bukti; pakai format itu hanya bila "
        "pengguna memang meminta rekomendasi intervensi."
    ),
}

LANGUAGE_INSTRUCTIONS = {
    "id": "Jawab dalam Bahasa Indonesia yang alami.",
    "en": "Answer in natural English (the user chose English).",
}


def _system_prompt(style: str, language: str = "id") -> str:
    language_line = LANGUAGE_INSTRUCTIONS.get(language, LANGUAGE_INSTRUCTIONS["id"])
    return f"{SYSTEM_PROMPT}\n{language_line}\n{STYLE_INSTRUCTIONS.get(style, STYLE_INSTRUCTIONS['general'])}"


CORRECTIVE_PROMPT = (
    "Jawaban sebelumnya tidak valid. Tulis ulang HANYA jawaban dalam bahasa yang diminta "
    "(Bahasa Indonesia untuk language='id', English untuk language='en') berformat markdown "
    "ringan sesuai gaya yang diminta. Jangan keluarkan JSON, jangan pakai kata 'str' atau placeholder."
)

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


class HistoryTurn(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    message: str
    road_segment_id: str | None = None
    language: Literal["id", "en"] = "id"
    history: list[HistoryTurn] = Field(default_factory=list)


def _is_ranking_query(message: str) -> bool:
    return bool(_RANKING_QUERY.search(message or ""))


def _is_overview_query(message: str) -> bool:
    return bool(
        _OVERVIEW_QUERY.search(message or "") or _RANKING_QUERY.search(message or "")
    )


def _is_intervention_query(message: str) -> bool:
    return bool(_INTERVENTION_QUERY.search(message or ""))


def _classify_intent(message: str) -> str:
    """Response intent: ``analysis`` gets the structured ASI report; ``greeting``
    and ``general`` answer conversationally. Deterministic, no LLM call."""
    text = message or ""
    if _EXPLANATORY_QUERY.search(text) and not _EXPLICIT_RECOMMENDATION.search(text):
        return "general"
    if _is_intervention_query(text):
        return "analysis"
    if _GREETING.search(text):
        return "greeting"
    return "general"


def _is_meta_query(message: str) -> bool:
    """Project-knowledge question, gated by the rollout kill-switch."""
    return bool(settings.BANGJO_META_SCOPE_ENABLED and is_meta_query(message or ""))


def _dispatch_scope(payload: "ChatRequest") -> dict:
    """One monitored location: meta knowledge or the single segment/overview."""
    if _is_meta_query(payload.message):
        return {"kind": "meta"}
    if _is_overview_query(payload.message):
        return {"kind": "overview"}
    return {"kind": "segment", "segment_ids": [SEGMENT_ID]}


async def _build_scope_context(
    db: AsyncSession, scope: dict, payload: "ChatRequest"
) -> tuple[dict | None, str | None, dict | None]:
    """Build the prompt context + label for a resolved scope.

    Returns ``(context, label, None)`` on success, or ``(None, None, response)``
    when the monitored segment does not exist (caller returns ``response`` as-is).
    """
    kind = scope["kind"]
    if kind == "overview":
        context = overview_payload(await build_overview_context(db))
        label = "Ringkasan Simpang Balaikota"
    elif kind == "meta":
        context = build_meta_context(payload.message)
        label = "Pengetahuan proyek"
    else:
        context = await build_context(db, SEGMENT_ID)
        if not context:
            return (
                None,
                None,
                {
                    "needs_selection": True,
                    "candidates": [],
                    "answer": None,
                    "context_label": None,
                    "detail": "Data segmen tidak ditemukan.",
                    "blocked": False,
                    "message": None,
                },
            )
        label = context["segment"]["name"]
    return context, label, None


async def _cache_get(key: str) -> str | None:
    if not settings.REDIS_URL:
        return None
    try:
        import redis.asyncio as aioredis

        client = aioredis.from_url(
            settings.REDIS_URL, socket_connect_timeout=1, socket_timeout=1
        )
        try:
            value = await client.get(key)
        finally:
            await client.aclose()
        return value.decode() if isinstance(value, bytes) else value
    except Exception:
        logger.warning("bangjo_cache_get_failed", exc_info=True)
        return None


async def _cache_set(key: str, value: str, ttl_seconds: int) -> None:
    if not settings.REDIS_URL:
        return
    try:
        import redis.asyncio as aioredis

        client = aioredis.from_url(
            settings.REDIS_URL, socket_connect_timeout=1, socket_timeout=1
        )
        try:
            await client.setex(key, ttl_seconds, value)
        finally:
            await client.aclose()
    except Exception:
        logger.warning("bangjo_cache_set_failed", exc_info=True)


def _context_digest(context: dict | None) -> str:
    """Stable fingerprint of the data an answer is grounded in (timestamps excluded)."""
    stable = {
        key: value for key, value in (context or {}).items() if key != "generated_at"
    }
    live = stable.get("live_now")
    if isinstance(live, dict):
        # Live occupancy flickers every second; only its counts change the answer.
        stable["live_now"] = {"vehicles_in_view": live.get("vehicles_in_view")}
    encoded = json.dumps(stable, sort_keys=True, default=str).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()[:16]


def _chat_cache_key(message: str, scope: dict, history: list[dict]) -> str:
    """Cache identity includes the resolved scope and answer language."""
    digest = hashlib.sha256()
    digest.update((message or "").casefold().encode("utf-8"))
    digest.update(json.dumps(scope, sort_keys=True, default=str).encode("utf-8"))
    for turn in history[-4:]:
        digest.update(f"{turn['role']}:{turn['content']}".encode())
    return f"bangjo:chat:{digest.hexdigest()}"


class BangJoLLMError(RuntimeError):
    """Raised when the LLM cannot produce a usable answer (no fallback)."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(reason)


_THINK_RE = re.compile(
    r"<think(?:ing)?>.*?(?:</think(?:ing)?>|$)", re.IGNORECASE | re.DOTALL
)


def _strip_reasoning(text: str) -> str:
    """Drop literal <think>...</think> blocks a raw reasoning format leaks into content."""
    return _THINK_RE.sub("", text or "").strip()


def _validate_markdown(raw: str) -> str:
    """Accept only non-empty, non-placeholder prose; anything else retries."""
    text = raw.strip()
    for fence in ("```markdown", "```md", "```"):
        if text.startswith(fence):
            text = text[len(fence) :]
            break
    text = text.strip().removesuffix("```").strip()
    collapsed = text.casefold()
    if len(text) < 20:
        raise ValueError("LLM answer too short")
    if collapsed in {"str", "[str]", "...", "str.", "tidak tersedia"}:
        raise ValueError("LLM answer is a placeholder")
    if text.startswith("{"):
        raise ValueError("LLM answer is JSON, not markdown")
    return text


def _history_turns(history) -> list[dict]:
    turns = []
    for turn in history or []:
        role = (
            turn.get("role") if isinstance(turn, dict) else getattr(turn, "role", None)
        )
        content = (
            turn.get("content")
            if isinstance(turn, dict)
            else getattr(turn, "content", None)
        )
        if role in ("user", "assistant"):
            turns.append({"role": role, "content": content})
    return turns


_RETRYABLE_LLM_STATUS = (429, 500, 502, 503, 504)


def _llm_attempts() -> list[dict]:
    """Primary attempt, plus an optional fallback model/provider."""
    attempts = [
        {
            "model": settings.BANGJO_MODEL,
            "base_url": settings.BANGJO_BASE_URL,
            "api_key": settings.GROQ_API_KEY,
        }
    ]
    if (
        settings.BANGJO_FALLBACK_MODEL
        and settings.BANGJO_FALLBACK_MODEL != settings.BANGJO_MODEL
    ):
        attempts.append(
            {
                "model": settings.BANGJO_FALLBACK_MODEL,
                "base_url": settings.BANGJO_FALLBACK_BASE_URL
                or settings.BANGJO_BASE_URL,
                "api_key": settings.BANGJO_FALLBACK_API_KEY or settings.GROQ_API_KEY,
            }
        )
    return attempts


def _estimate_tokens(text: str) -> int:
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


def _input_budget() -> int:
    """Prompt allowance once the full (untrimmed) output reservation is set aside."""
    return max(
        0,
        settings.BANGJO_REQUEST_TOKEN_LIMIT
        - settings.BANGJO_MAX_TOKENS
        - BANGJO_SAFETY_TOKENS,
    )


def _series_summary(series: list[dict] | None) -> dict | None:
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


def _compact_context(context: dict, message: str, minimal: bool = False) -> dict:
    """Shrink the context for the prompt only; the full context is still built.

    Full time series is kept only when the question is time/trend-shaped.
    """
    compact = dict(context)
    compact.pop("generated_at", None)
    series = compact.pop("hourly_series", None)
    if series and not minimal and _TREND_QUERY.search(message or ""):
        compact["hourly_series"] = series
    else:
        summary = _series_summary(series)
        if summary:
            compact["hourly_series_ringkasan"] = summary
    return compact


def _user_turn(message: str, context: dict) -> str:
    return (
        f"Konteks:\n{json.dumps(context, ensure_ascii=False)}\n\nPertanyaan: {message}"
    )


def _fit_messages(
    system: str, user_content: str, history: list[dict], tail: list[dict] | None = None
) -> list[dict] | None:
    """System + as much recent history as fits the prompt budget (newest kept).

    Returns ``None`` when even the current user turn does not fit, so the caller
    compacts the context. Output tokens are never reduced; input is trimmed.
    """
    budget = _input_budget()
    tail = tail or []
    used = (
        _estimate_tokens(system)
        + _estimate_tokens(user_content)
        + sum(_estimate_tokens(turn.get("content") or "") for turn in tail)
    )
    if used > budget:
        return None
    kept: list[dict] = []
    for turn in reversed(history):
        cost = _estimate_tokens(turn.get("content") or "")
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


def _fit_context_conversation(
    message: str, context: dict, history: list[dict], style: str, language: str
) -> tuple[list[dict], dict]:
    """Pick the smallest context that fits, then fit history around it."""
    system = _system_prompt(style, language)
    minimal = _compact_context(context, message, minimal=True)
    for candidate in (context, _compact_context(context, message), minimal):
        conversation = _fit_messages(system, _user_turn(message, candidate), history)
        if conversation is not None:
            return conversation, candidate
    # Extremely large context: send the minimal form without history, never 413.
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": _user_turn(message, minimal)},
    ], minimal


async def _ask_llm(
    message: str,
    context: dict,
    history,
    timings: dict | None = None,
    style: str = "general",
    language: str = "id",
) -> dict:
    if not settings.GROQ_API_KEY:
        raise BangJoLLMError("no_api_key")
    turns = _history_turns(history)
    system = _system_prompt(style, language)
    conversation, used_context = _fit_context_conversation(
        message, context, turns, style, language
    )
    # Output allowance stays at the configured maximum; input is what shrinks.
    max_tokens = settings.BANGJO_MAX_TOKENS
    estimated_input = sum(
        _estimate_tokens(turn.get("content") or "") for turn in conversation
    )
    started = time.monotonic()
    reason = "llm_error"

    for attempt in _llm_attempts():
        base = {"model": attempt["model"], "max_tokens": max_tokens}
        url = attempt["base_url"]
        headers = {
            "Authorization": f"Bearer {attempt['api_key']}",
            "Content-Type": "application/json",
        }
        result: dict | None = None
        llm_ms: float | None = None
        parse_ms: float | None = None

        async def call(client: httpx.AsyncClient, messages: list[dict]) -> dict:
            body = {
                **base,
                "messages": messages,
                **(
                    {"reasoning_format": settings.BANGJO_REASONING_FORMAT}
                    if settings.BANGJO_REASONING_FORMAT
                    else {}
                ),
                **(
                    {"reasoning_effort": settings.BANGJO_REASONING_EFFORT}
                    if settings.BANGJO_REASONING_EFFORT
                    else {}
                ),
            }
            response = await client.post(url, headers=headers, json=body)
            response.raise_for_status()
            data = response.json()
            choice = (data.get("choices") or [{}])[0]
            return {
                "raw": _strip_reasoning(choice.get("message", {}).get("content") or ""),
                "finish_reason": choice.get("finish_reason"),
                "usage": data.get("usage") or {},
            }

        def diagnostics(reason: str | None = None) -> dict:
            extra = {
                "model": attempt["model"],
                "finish_reason": result.get("finish_reason") if result else None,
                "usage": result.get("usage") if result else None,
                "raw_length": len(result["raw"]) if result else 0,
                "raw_preview": result["raw"][:500] if result else "",
                "estimated_input_tokens": estimated_input,
                "max_tokens": max_tokens,
            }
            if reason:
                extra["reason"] = reason
            if settings.BANGJO_DEBUG_RAW and result:
                extra["raw_text"] = result["raw"]
            return extra

        try:
            async with httpx.AsyncClient(
                timeout=settings.BANGJO_TIMEOUT_SECONDS
            ) as client:
                result = await call(client, conversation)
                if result["finish_reason"] == "length":
                    reason = "length"
                    logger.warning(
                        "bangjo_llm_attempt_failed", extra=diagnostics(reason)
                    )
                    continue
                llm_ms = round((time.monotonic() - started) * 1000, 2)
                parse_started = time.monotonic()
                try:
                    content = _validate_markdown(result["raw"])
                except ValueError:
                    logger.warning("bangjo_llm_parse_failed", extra=diagnostics())
                    tail = [
                        {"role": "assistant", "content": result["raw"]},
                        {"role": "user", "content": CORRECTIVE_PROMPT},
                    ]
                    retry = _fit_messages(
                        system, _user_turn(message, used_context), turns, tail
                    )
                    if retry is None:
                        retry = [
                            {"role": "system", "content": system},
                            {
                                "role": "user",
                                "content": _user_turn(message, used_context),
                            },
                            *tail,
                        ]
                    result = await call(client, retry)
                    if result["finish_reason"] == "length":
                        reason = "length"
                        logger.warning(
                            "bangjo_llm_attempt_failed", extra=diagnostics(reason)
                        )
                        continue
                    content = _validate_markdown(result["raw"])
                parse_ms = round((time.monotonic() - parse_started) * 1000, 2)
            logger.info(
                "bangjo_llm_call",
                extra={
                    "source": "llm",
                    "latency_s": round(time.monotonic() - started, 3),
                    "input_tokens": result["usage"].get("prompt_tokens"),
                    "output_tokens": result["usage"].get("completion_tokens"),
                    "finish_reason": result["finish_reason"],
                    "model": attempt["model"],
                    "language": language,
                    "llm_ms": llm_ms,
                    "parse_ms": parse_ms,
                    "estimated_input_tokens": estimated_input,
                    "max_tokens": max_tokens,
                    **(timings or {}),
                },
            )
            return {"content": content, "source": "llm"}
        except httpx.TimeoutException:
            reason = "timeout"
            logger.exception("bangjo_llm_attempt_failed", extra=diagnostics(reason))
            continue
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code if exc.response is not None else None
            reason = "payload_too_large" if status == 413 else "http_error"
            logger.exception(
                "bangjo_llm_attempt_failed",
                extra={**diagnostics(reason), "status": status},
            )
            if status == 413:
                # Defense in depth: the budget should prevent this, but if the
                # provider still rejects it, retry once with no history and the
                # most compact context instead of failing the user.
                minimal = _compact_context(context, message, minimal=True)
                reduced = _fit_messages(system, _user_turn(message, minimal), [])
                if reduced is not None:
                    try:
                        async with httpx.AsyncClient(
                            timeout=settings.BANGJO_TIMEOUT_SECONDS
                        ) as client:
                            result = await call(client, reduced)
                        content = _validate_markdown(result["raw"])
                        logger.info(
                            "bangjo_llm_call",
                            extra={
                                "source": "llm_reduced",
                                "model": attempt["model"],
                                **(timings or {}),
                            },
                        )
                        return {"content": content, "source": "llm"}
                    except Exception:
                        logger.warning("bangjo_llm_reduced_failed", exc_info=True)
                raise BangJoLLMError(reason)
            if status not in _RETRYABLE_LLM_STATUS:
                raise BangJoLLMError(reason)
            continue
        except ValueError:
            logger.warning(
                "bangjo_llm_attempt_failed", extra=diagnostics("parse_error")
            )
            raise BangJoLLMError("parse_error")
        except BangJoLLMError:
            raise
        except Exception:
            logger.exception(
                "bangjo_llm_attempt_failed", extra=diagnostics("llm_error")
            )
            raise BangJoLLMError("llm_error")

    logger.warning("bangjo_llm_failed", extra={"reason": reason, **(timings or {})})
    raise BangJoLLMError(reason)


@router.post("/bangjo")
async def bangjo_chat(payload: ChatRequest, db: AsyncSession = Depends(get_db)):
    started = time.monotonic()
    timings: dict = {"cache_hit": False, "blocked": False}
    try:
        gate = screen_query(payload.message)
    except Exception:
        logger.warning("bangjo_guardrail_error", exc_info=True)
        gate = {"blocked": False, "reason": None, "message": None}
    timings["guardrail_ms"] = round((time.monotonic() - started) * 1000, 2)
    if gate["blocked"]:
        timings["blocked"] = True
        logger.info("bangjo_llm_call", extra={**timings, "source": "blocked"})
        return {
            "needs_selection": False,
            "answer": None,
            "context_label": None,
            "blocked": True,
            "message": gate["message"],
        }

    history = sanitize_history(payload.history)
    style = (
        "intervention" if _classify_intent(payload.message) == "analysis" else "general"
    )
    scope = _dispatch_scope(payload)
    if gate.get("reason") == NO_SCOPE_MATCH and scope["kind"] != "meta":
        # Project-shaped question with the project-knowledge path disabled:
        # decline instead of narrating unrelated traffic data.
        timings["retrieval_ms"] = round((time.monotonic() - started) * 1000, 2)
        logger.info("bangjo_llm_call", extra={**timings, "source": "declined"})
        return {
            "needs_selection": False,
            "answer": None,
            "context_label": None,
            "blocked": True,
            "message": DECLINE_MESSAGE,
        }
    timings["resolve_ms"] = round((time.monotonic() - started) * 1000, 2)

    context_started = time.monotonic()
    context, label, error = await _build_scope_context(db, scope, payload)
    if error is not None:
        timings["retrieval_ms"] = round((time.monotonic() - started) * 1000, 2)
        return error

    # The key includes the data itself, so a repeated question is served from cache
    # only while the numbers behind it are unchanged; new live data re-asks the LLM.
    cache_scope = {
        **scope,
        "language": payload.language,
        "data": _context_digest(context),
    }
    cache_key = _chat_cache_key(payload.message, cache_scope, history)
    cached = await _cache_get(cache_key)
    if cached:
        try:
            response = json.loads(cached)
            response["blocked"] = False
            response["message"] = None
            timings["cache_hit"] = True
            logger.info("bangjo_llm_call", extra={**timings, "source": "cache"})
            return response
        except ValueError:
            pass
    verdict = verify_context_result(context, scope)
    timings["verify"] = verdict
    timings["context_ms"] = round((time.monotonic() - context_started) * 1000, 2)
    try:
        answer = await _ask_llm(
            payload.message,
            context,  # ty: ignore[invalid-argument-type]
            history,
            timings,
            style=style,
            language=payload.language,
        )
    except BangJoLLMError as exc:
        logger.warning(
            "bangjo_llm_unavailable", extra={**timings, "reason": exc.reason}
        )
        raise HTTPException(
            status_code=502,
            detail=f"Maaf, Bang Jo tidak dapat dihubungi ({exc.reason}). Coba lagi.",
        )
    response = {
        "needs_selection": False,
        "answer": answer,
        "context_label": label,
        "blocked": False,
        "message": None,
    }
    await _cache_set(cache_key, json.dumps(response), settings.BANGJO_CACHE_TTL_SECONDS)
    return response
