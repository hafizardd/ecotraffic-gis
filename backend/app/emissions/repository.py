import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.emission import Emission


class EmissionRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def latest_by_camera(
        self, camera_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, Emission]:
        if not camera_ids:
            return {}
        result = await self.db.execute(
            select(Emission)
            .where(Emission.camera_id.in_(camera_ids))
            .order_by(Emission.camera_id, Emission.timestamp.desc())
            .distinct(Emission.camera_id)
        )
        return {emission.camera_id: emission for emission in result.scalars().all()}
