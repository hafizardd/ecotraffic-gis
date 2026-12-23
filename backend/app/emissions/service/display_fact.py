from app.emissions.domain.display_fact import (
    ESTIMATED,
    OBSERVED,
    UNAVAILABLE,
    DisplayFact,
)
from app.emissions.repository import EmissionRepository
from app.segments.repository import SegmentRepository


class DisplayFactService:
    def __init__(
        self, emissions: EmissionRepository, segments: SegmentRepository
    ) -> None:
        self.emissions = emissions
        self.segments = segments

    async def get_all(self) -> dict[str, DisplayFact]:
        """One fact per road segment: measured where possible, else borrowed."""
        observed = await self.emissions.latest_observed_facts()
        all_ids = set(await self.segments.list_road_segment_ids())
        missing = sorted(all_ids - set(observed))
        nearest = await self.segments.nearest_by_segment(missing, sorted(observed))

        facts: dict[str, DisplayFact] = {
            segment_id: DisplayFact(emission=emission, data_status=OBSERVED)
            for segment_id, emission in observed.items()
        }
        for segment_id in missing:
            source_id = nearest.get(segment_id)
            if source_id is None:
                facts[segment_id] = DisplayFact(emission=None, data_status=UNAVAILABLE)
            else:
                facts[segment_id] = DisplayFact(
                    emission=observed[source_id],
                    data_status=ESTIMATED,
                    borrowed_from=source_id,
                )
        return facts

    async def get(self, road_segment_id: str) -> DisplayFact | None:
        """Display fact for one segment, borrowing when it has no own observation."""
        observed = await self.emissions.latest_observed_facts()
        emission = observed.get(road_segment_id)
        if emission is not None:
            return DisplayFact(emission=emission, data_status=OBSERVED)
        if await self.segments.get(road_segment_id) is None:
            return None
        nearest = await self.segments.nearest_by_segment(
            [road_segment_id], list(observed)
        )
        source_id = nearest.get(road_segment_id)
        if source_id is None:
            return DisplayFact(emission=None, data_status=UNAVAILABLE)
        return DisplayFact(
            emission=observed[source_id], data_status=ESTIMATED, borrowed_from=source_id
        )
