from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.road_segment import RoadSegment


class SegmentRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list_road_segment_ids(self) -> list[str]:
        result = await self.db.execute(select(RoadSegment.road_segment_id))
        return list(result.scalars().all())
