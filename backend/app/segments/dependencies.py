from typing import Annotated

from fastapi import Depends

from app.core.database import DbSession
from app.emissions.dependencies import DisplayFactServiceDep
from app.emissions.repository import EmissionRepository
from app.segments.repository import SegmentRepository
from app.segments.service import SegmentService


async def get_segment_service(
    db: DbSession, facts: DisplayFactServiceDep
) -> SegmentService:
    return SegmentService(SegmentRepository(db), EmissionRepository(db), facts)


SegmentServiceDep = Annotated[SegmentService, Depends(get_segment_service)]
