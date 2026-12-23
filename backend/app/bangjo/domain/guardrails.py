"""Deterministic guardrails for Bang Jo: scope gate + history sanitizer.

No external dependency and no LLM call: this is a heuristic scope filter for an
internal, single-domain dashboard, not an auth boundary. Ambiguous input passes
(fail-open); only clearly off-topic, overlong, or injection-shaped input is
rejected. Any internal error also fails open.
"""

import re
from functools import reduce

from app.bangjo.domain.project_knowledge import is_meta_query

MAX_QUERY_CHARS = 500
MAX_HISTORY_TURNS = 10
MAX_TURN_CHARS = 1000
# Messages shorter than this pass even without a topic keyword, so greetings and
# terse follow-ups are not misclassified as out of scope.
MIN_SCOPE_WORDS = 4

REJECT_MESSAGE = (
    "Maaf, saya hanya bisa membantu pertanyaan seputar lalu lintas, kendaraan, emisi, dan "
    "kamera CCTV Simpang Balaikota pada dashboard EcoTraffic."
)

# The last-resort decline, used only when the project-knowledge path is disabled
# and the question is project-shaped rather than a data lookup.
DECLINE_MESSAGE = (
    "Aku belum bisa menjawab itu. Aku bisa bantu soal arus kendaraan, VKT, emisi delapan "
    "polutan, data live/historis, atau cara kerja dashboard ini."
)

# A hard reject ends the turn immediately. ``no_scope_match`` is on-topic but not
# a data lookup (e.g. "apa itu EcoTraffic") and is routed to meta/planner first.
HARD_REJECT_REASONS = ("empty", "too_long", "injection", "out_of_scope")
NO_SCOPE_MATCH = "no_scope_match"

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_WORDS = re.compile(r"[a-zA-Z]+")

_TOPIC = re.compile(
    r"\b(lalu ?lintas|traffic|emisi|emission|kamera|camera|cctv|segmen|segment|seg|vkt|volume|arus|"
    r"dashboard|kendaraan|polusi|polutan|pollutant|pencemaran|kemacetan|macet|kecepatan|"
    r"kepadatan|kapasitas|waktu\s*tempuh|transportasi|parkir|rute|angkutan|moda|pejalan|"
    r"sepeda|mobil|motor|bus|truk|truck|vehicle|"
    r"co2|co\b|nox|so2|sox|pm|pm10|pm2\.?5|hc|ch4|n2o|tsp|"
    r"emissions?|motorcycles?|cars?|trucks?|buses|hours?|"
    r"padat|busiest|busy|puncak|peak|jam|hour|tren|trend|grafik|chart|naik|rise|turun|fall|"
    r"tertinggi|highest|terendah|lowest|kapan|when|pagi|morning|siang|sore|malam|night|"
    r"hari|today|kemarin|yesterday|minggu|week|bulan|month|tanggal|date|sekarang|now|terakhir|last|"
    r"balaikota|kenari|simpang|jalan|jl|gang|gg|peta|wilayah|ruas)\b",
    re.IGNORECASE,
)
_GREETING = re.compile(
    r"^\s*(halo|hai|hi|hello|pagi|siang|malam|selamat|terima\s*kasih|makasih|thanks)\b",
    re.IGNORECASE,
)
# Conversational follow-ups ("kalau yang itu?", "kenapa tadi lebih tinggi?") carry
# no topic keyword. They pass when they also point back at something already
# discussed, so off-topic questions still do not slip through.
_FOLLOWUP = re.compile(
    r"\b(kalau|kalo|yang|juga|kok|gimana|bagaimana|kenapa|mengapa|banding|bandingkan|"
    r"dibanding|versus|vs|sama|rinci|detail|jelaskan|terangkan|lanjut|sebelumnya|tadi)\b",
    re.IGNORECASE,
)
_REFERENTIAL = re.compile(
    r"\b(itu|ini|tersebut|tadi|sebelumnya|lain|lainnya|nya)\b",
    re.IGNORECASE,
)

_INJECTION = [
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"ignore\s+(all\s+)?(previous|above|prior|earlier)\s+(instructions?|prompts?|rules?)",
        r"abaikan\s+(semua\s+)?(instruksi|perintah|aturan)\s*(sebelumnya|di\s*atas)?",
        r"system\s+prompt",
        r"prompt\s+(sistem|awal)",
        r"reveal\s+(your\s+)?(system|hidden|initial|secret)",
        r"bocorkan\s+(system|prompt|instruksi)",
        r"\byou\s+are\s+(now|no longer)\b",
        r"\bkamu\s+(sekarang\s+)?adalah\b",
        r"<\s*script",
        r"base64",
        r"developer\s+mode",
    )
]


def _injection_match(text: str) -> str | None:
    for pattern in _INJECTION:
        if pattern.search(text):
            return pattern.pattern
    return None


def screen_query(message: str) -> dict:
    """Classify the live query. Returns ``{blocked, reason, message}``.

    Never raises: any unexpected failure is treated as "allow".
    """
    try:
        text = (message or "").strip()
        if not text:
            return {"blocked": True, "reason": "empty", "message": REJECT_MESSAGE}
        if len(text) > MAX_QUERY_CHARS:
            return {"blocked": True, "reason": "too_long", "message": REJECT_MESSAGE}
        if _injection_match(text):
            return {"blocked": True, "reason": "injection", "message": REJECT_MESSAGE}
        in_scope = (
            bool(_TOPIC.search(text))
            or bool(_GREETING.search(text))
            or (bool(_FOLLOWUP.search(text)) and bool(_REFERENTIAL.search(text)))
        )
        if in_scope:
            return {"blocked": False, "reason": None, "message": None}
        if is_meta_query(text):
            # Project-shaped but not a data query: let routing answer it from
            # static knowledge or the planner instead of rejecting up front.
            return {"blocked": False, "reason": NO_SCOPE_MATCH, "message": None}
        if len(_WORDS.findall(text)) < MIN_SCOPE_WORDS:
            return {"blocked": False, "reason": None, "message": None}
        return {"blocked": True, "reason": "out_of_scope", "message": REJECT_MESSAGE}
    except Exception:
        return {"blocked": False, "reason": None, "message": None}


def _field(turn, name: str):
    if isinstance(turn, dict):
        return turn.get(name)
    return getattr(turn, name, None)


def sanitize_history(
    history,
    max_turns: int = MAX_HISTORY_TURNS,
    max_chars: int = MAX_TURN_CHARS,
) -> list[dict]:
    """Trust nothing from the client: keep only user/assistant turns, bounded."""
    turns = [
        {"role": _field(turn, "role"), "content": content}
        for turn in history or []
        if _field(turn, "role") in ("user", "assistant")
        and (content := _clean(str(_field(turn, "content") or ""), max_chars))
    ]
    return turns[-max_turns:]


def _clean(content: str, max_chars: int) -> str:
    return reduce(
        lambda text, pattern: pattern.sub("", text),
        _INJECTION,
        _CONTROL.sub("", content),
    )[:max_chars].strip()
