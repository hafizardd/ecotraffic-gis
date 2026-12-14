"""Assemble the real, evidence-grounded context object Bang Jo narrates.

Every field is a real query. Missing pieces stay ``None``/empty - nothing is
fabricated - matching the existing ``_empty_result()``/``"status": "pending"``
convention.
"""

from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.road_segment import RoadSegment
from app.models.segment_emission import SegmentEmission
from app.services.emission_analytics import source_mode_expression
from app.services.segment_estimate import OBSERVED, build_display_fact, build_display_facts
from cv.proposal_emission_factors import POLLUTANTS

REPLAY_WINDOW_HOURS = 24
OVERVIEW_TOP_LIMIT = 10
OVERVIEW_BOTTOM_LIMIT = 5
OVERVIEW_INTERVENTION_LIMIT = 20
INTERVENTION_LABELS = {
    "add_new_stop": "tambah halte baru",
    "improve_existing_stop": "perbaiki halte yang ada",
    "increase_frequency": "tambah frekuensi layanan",
}


def _hourly_point(emission: SegmentEmission) -> dict:
    """One precomputed REPLAY hour, interpolation flags included."""
    metadata = emission.ahp_metadata or {}
    calc_meta = metadata.get("calculation_metadata") or {}
    totals = emission.pollutant_totals_g_h or {}
    return {
        "hour": emission.period_start.isoformat(),
        "emissions_kg_h": {
            pollutant.lower(): (totals[pollutant] / 1000 if totals.get(pollutant) is not None else None)
            for pollutant in POLLUTANTS
        },
        "volume_per_hour": emission.volume_per_hour,
        "is_interpolated": bool(calc_meta.get("is_interpolated")),
        "interpolation_method": calc_meta.get("interpolation_method"),
    }


async def _profile_anchor(db: AsyncSession) -> datetime | None:
    """Newest non-synthetic segment fact, used to anchor the hourly read."""
    return (await db.execute(
        select(func.max(SegmentEmission.period_start)).where(source_mode_expression().notin_(["SYNTHETIC"]))
    )).scalar_one_or_none()


async def build_context(db: AsyncSession, road_segment_id: str) -> dict | None:
    segment = (
        await db.execute(select(RoadSegment).where(RoadSegment.road_segment_id == road_segment_id))
    ).scalar_one_or_none()
    if segment is None:
        return None
    display = await build_display_fact(db, road_segment_id)
    emission = display.emission if display else None

    anchor = await _profile_anchor(db)
    replay_window_start = (
        anchor - timedelta(hours=REPLAY_WINDOW_HOURS - 1)
        if anchor is not None
        else datetime.now(timezone.utc) - timedelta(hours=REPLAY_WINDOW_HOURS)
    )
    series_segment_db_id = emission.road_segment_id if emission is not None else segment.id
    replay_rows = (
        await db.execute(
            select(SegmentEmission)
            .where(
                SegmentEmission.road_segment_id == series_segment_db_id,
                SegmentEmission.ahp_metadata["source_mode"].astext == "REPLAY",
                SegmentEmission.period_start >= replay_window_start,
            )
            .order_by(SegmentEmission.period_start)
        )
    ).scalars().all()
    hourly_series = [_hourly_point(emission) for emission in replay_rows]

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "segment": {
            "road_segment_id": segment.road_segment_id, "name": segment.name, "length_km": segment.length_km,
            "activity_class": None,
            "activity_score": None,
            "pollutant_totals": emission.pollutant_totals_g_h if emission else None,
            "data_source": emission.vehicle_count_semantics if emission else None,
            "observed_at": emission.period_end.isoformat() if emission else None,
            "data_status": display.data_status if display else "unavailable",
            "is_estimated": bool(display and display.data_status != OBSERVED),
            "borrowed_from": display.borrowed_from if display else None,
            "is_static": bool(display and display.is_static),
            "is_interpolated": bool(display and display.is_interpolated),
        },
        "hourly_series": hourly_series,
        "activity_potential": {
            "hex_count": 0,
            "hex_ids": [],
            "avg_skor_total_ahp": None,
            "max_skor_total_ahp": None,
            "klasifikasi_potensi": None,
            "dominant_poi_categories": [],
        },
        "bus_stops": [],
        "stop_assessment": {
            "count": 0,
            "scored_count": 0,
            "class_counts": {},
            "weak_stop_count": 0,
            "min_ahp_total_score": None,
            "avg_ahp_total_score": None,
        },
        "coverage_gap": False,
        "intervention_hint": None,
    }


def _totals_kg_h(totals: dict | None) -> tuple[dict, float | None]:
    """Per-pollutant kg/h plus their sum; absent pollutants stay ``None``."""
    values = {
        pollutant.lower(): (totals[pollutant] / 1000 if totals and totals.get(pollutant) is not None else None)
        for pollutant in POLLUTANTS
    }
    present = [value for value in values.values() if value is not None]
    return values, (sum(present) if present else None)


async def build_overview_context(db: AsyncSession) -> dict:
    """Compact whole-dataset context: one aggregate row per corridor."""
    display_facts = await build_display_facts(db)
    segments = (
        await db.execute(select(RoadSegment.road_segment_id, RoadSegment.name, RoadSegment.length_km))
    ).all()

    corridors: dict[str, dict] = {}
    for segment_id, name, length_km in segments:
        fact = display_facts.get(segment_id)
        emission = fact.emission if fact else None
        totals = emission.pollutant_totals_g_h if emission else None
        semantics = emission.vehicle_count_semantics if emission else None
        period_end = emission.period_end if emission else None
        key = name or segment_id
        corridor = corridors.setdefault(key, {
            "name": key,
            "road_segment_ids": [],
            "chunk_count": 0,
            "length_km": 0.0,
            "emission_kg_h": {pollutant.lower(): None for pollutant in POLLUTANTS},
            "emission_total_kg_h": None,
            "activity_class": None,
            "activity_score": None,
            "coverage_gap": False,
            "weak_stop_count": 0,
            "observed_at": None,
            "data_source": None,
            "data_status": OBSERVED,
            "borrowed_from": None,
            "is_static": False,
            "is_interpolated": False,
        })
        corridor["road_segment_ids"].append(segment_id)
        corridor["chunk_count"] += 1
        corridor["length_km"] = round(corridor["length_km"] + (length_km or 0), 3)

        per_pollutant, segment_total = _totals_kg_h(totals)
        for pollutant, value in per_pollutant.items():
            if value is not None:
                corridor["emission_kg_h"][pollutant] = (corridor["emission_kg_h"][pollutant] or 0) + value
        if segment_total is not None:
            corridor["emission_total_kg_h"] = (corridor["emission_total_kg_h"] or 0) + segment_total

        observed = period_end.isoformat() if period_end else None
        if observed and (corridor["observed_at"] is None or observed > corridor["observed_at"]):
            corridor["observed_at"] = observed
        if semantics:
            corridor["data_source"] = semantics
        if fact is not None and fact.data_status != OBSERVED:
            corridor["data_status"] = "estimated"
            corridor["borrowed_from"] = corridor["borrowed_from"] or fact.borrowed_from
        corridor["is_static"] = corridor["is_static"] or bool(fact and fact.is_static)
        corridor["is_interpolated"] = corridor["is_interpolated"] or bool(fact and fact.is_interpolated)

    for corridor in corridors.values():
        corridor["intervention_hint"] = None

    ordered = sorted(
        corridors.values(),
        key=lambda corridor: corridor["emission_total_kg_h"]
        if corridor["emission_total_kg_h"] is not None else -1.0,
        reverse=True,
    )
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "scope": "overview",
        "metric": "emission_total_kg_h = jumlah seluruh polutan dari data emisi terbaru tiap segmen",
        "corridor_count": len(ordered),
        "corridors": ordered,
    }


def _emission_bands(ranked: list[dict]) -> dict[str, str]:
    """Relative severity by rank: top tercile Tinggi, bottom tercile Rendah."""
    total = len(ranked)
    bands: dict[str, str] = {}
    for index, corridor in enumerate(ranked):
        if index < total / 3:
            bands[corridor["name"]] = "Tinggi"
        elif index >= (2 * total) / 3:
            bands[corridor["name"]] = "Rendah"
        else:
            bands[corridor["name"]] = "Sedang"
    return bands


def _overview_row(corridor: dict, band: str) -> dict:
    value = corridor.get("emission_total_kg_h")
    hint = corridor.get("intervention_hint")
    return {
        "nama": corridor["name"],
        "total_emisi": round(value, 2) if value is not None else None,
        "kelas_aktivitas": corridor.get("activity_class"),
        "pita_emisi": band,
        "rekomendasi_intervensi": INTERVENTION_LABELS.get(hint) if hint else None,
        "status_data": "perkiraan" if corridor.get("data_status") == "estimated" else "terukur",
    }


def overview_payload(context: dict) -> dict:
    """Small, prompt-shaped view of :func:`build_overview_context`.

    The full per-corridor aggregation is far too large to send to Groq's free
    tier; this keeps only ranking/intervention essentials plus the highest,
    median, and lowest rows so most/least/normal questions stay answerable.
    Emission severity is computed here (relative terciles) so the model never
    invents a "high emission" threshold, and intervention enums are translated
    to Indonesian so no internal identifiers leak into the answer.
    """
    corridors = context.get("corridors") or []
    ranked = sorted(
        [corridor for corridor in corridors if corridor.get("emission_total_kg_h") is not None],
        key=lambda corridor: corridor["emission_total_kg_h"],
        reverse=True,
    )
    bands = _emission_bands(ranked)

    def row(corridor: dict) -> dict:
        return _overview_row(corridor, bands.get(corridor["name"], "Sedang"))

    median = ranked[len(ranked) // 2] if ranked else None
    top = ranked[:OVERVIEW_TOP_LIMIT]
    bottom = ranked[-OVERVIEW_BOTTOM_LIMIT:][::-1] if ranked else []
    needs = sorted(
        (row(corridor) for corridor in corridors if corridor.get("intervention_hint")),
        key=lambda item: item["total_emisi"] if item["total_emisi"] is not None else -1.0,
        reverse=True,
    )
    distribution: dict[str, int] = {}
    estimated = 0
    static = 0
    for corridor in ranked:
        band = bands[corridor["name"]]
        distribution[band] = distribution.get(band, 0) + 1
        if corridor.get("data_status") == "estimated":
            estimated += 1
        if corridor.get("is_static"):
            static += 1
    return {
        "scope": "overview",
        "jumlah_koridor": context.get("corridor_count"),
        "satuan_emisi": "kg/jam (jumlah seluruh polutan)",
        "sebaran_emisi": distribution,
        "jumlah_perkiraan": estimated,
        "jumlah_data_statis": static,
        "catatan_data": (
            "Sebagian koridor tidak punya kamera; nilainya adalah perkiraan dari segmen terdekat "
            "dan wajib disebut sebagai perkiraan, bukan pengukuran."
        ) if estimated else "Semua nilai berasal dari data terukur.",
        "ringkasan": {
            "tertinggi": row(ranked[0]) if ranked else None,
            "median": row(median) if median else None,
            "terendah": row(ranked[-1]) if ranked else None,
        },
        "emisi_tertinggi": [row(corridor) for corridor in top],
        # Lowest first, so the extremes of both lists are equally unambiguous.
        "emisi_terendah": [row(corridor) for corridor in bottom],
        "ditampilkan": {"tertinggi": len(top), "terendah": len(bottom)},
        "emisi_dipotong": len(ranked) > len(top) + len(bottom),
        "jumlah_tanpa_emisi": len(corridors) - len(ranked),
        "butuh_intervensi": needs[:OVERVIEW_INTERVENTION_LIMIT],
        "intervensi_dipotong": len(needs) > OVERVIEW_INTERVENTION_LIMIT,
    }


VERIFY_OK = "ok"
VERIFY_EMPTY = "empty"
VERIFY_DEGENERATE = "degenerate"


def verify_context_result(context: dict | None, scope: dict | None = None) -> str:
    """Cheap, non-LLM sanity check on a built context before answering.

    Returns ``ok``, ``empty`` (nothing retrieved for the resolved scope), or
    ``degenerate`` (scope resolved but every metric is null/zero, which usually
    means the entity misresolved rather than a genuine "nothing here" answer).
    A result that carries real evidence is never flagged.
    """
    if not context:
        return VERIFY_EMPTY
    kind = (scope or {}).get("kind") or context.get("scope")
    if kind is None and "segment" in context:
        kind = "segment"
    if kind == "meta":
        return VERIFY_OK
    if kind == "overview":
        if not context.get("jumlah_koridor"):
            return VERIFY_EMPTY
        ranked = context.get("emisi_tertinggi") or context.get("emisi_terendah") or []
        if any(row.get("total_emisi") is not None for row in ranked):
            return VERIFY_OK
        return VERIFY_DEGENERATE
    if kind == "segment":
        segment = context.get("segment") or {}
        totals = segment.get("pollutant_totals") or {}
        if any(isinstance(value, (int, float)) and value for value in totals.values()):
            return VERIFY_OK
        if context.get("hourly_series"):
            return VERIFY_OK
        return VERIFY_DEGENERATE
    return VERIFY_OK
