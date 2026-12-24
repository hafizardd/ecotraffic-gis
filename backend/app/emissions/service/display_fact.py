from sqlalchemy.ext.asyncio import AsyncSession

from app.emissions import repository
from app.emissions.domain.display_fact import (
    ESTIMATED,
    OBSERVED,
    UNAVAILABLE,
    DisplayFact,
)
from app.emissions.model import SegmentEmission
from app.segments import repository as segment_repository
from app.segments.model import RoadSegment


async def get_all(
    db: AsyncSession, *, known_segment_ids: list[str] | None = None
) -> dict[str, DisplayFact]:
    """One fact per road segment: measured where possible, else borrowed."""
    observed = await repository.latest_observed_facts(db)
    if known_segment_ids is not None and all(
        segment_id in observed for segment_id in known_segment_ids
    ):
        return {
            segment_id: DisplayFact(emission=observed[segment_id], data_status=OBSERVED)
            for segment_id in known_segment_ids
        }
    all_ids = set(await segment_repository.list_road_segment_ids(db))
    missing = sorted(all_ids - set(observed))
    nearest = await segment_repository.nearest_by_segment(db, missing, sorted(observed))

    return {
        **{
            segment_id: DisplayFact(emission=emission, data_status=OBSERVED)
            for segment_id, emission in observed.items()
        },
        **{
            segment_id: _borrowed(observed, nearest.get(segment_id))
            for segment_id in missing
        },
    }


async def get(
    db: AsyncSession,
    road_segment_id: str,
    *,
    known_segment: RoadSegment | None = None,
) -> DisplayFact | None:
    """Display fact for one segment, borrowing only when it has no own observation."""
    own = await repository.latest_observed_facts(db, road_segment_id=road_segment_id)
    emission = own.get(road_segment_id)
    if emission is not None:
        return DisplayFact(emission=emission, data_status=OBSERVED)
    if (
        known_segment is None
        and await segment_repository.get(db, road_segment_id) is None
    ):
        return None
    observed = await repository.latest_observed_facts(db)
    nearest = await segment_repository.nearest_by_segment(
        db, [road_segment_id], list(observed)
    )
    return _borrowed(observed, nearest.get(road_segment_id))


def _borrowed(
    observed: dict[str, SegmentEmission], source_id: str | None
) -> DisplayFact:
    if source_id is None:
        return DisplayFact(emission=None, data_status=UNAVAILABLE)
    return DisplayFact(
        emission=observed[source_id], data_status=ESTIMATED, borrowed_from=source_id
    )
