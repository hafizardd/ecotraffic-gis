from typing import Annotated

from fastapi import Depends

from app.cameras.repository import CameraRepository
from app.core.database import DbSession
from app.emissions.repository import EmissionRepository, SyncEmissionRepository
from app.emissions.service.display_fact import DisplayFactService
from app.emissions.service.emission import EmissionService
from app.emissions.service.reconciliation import ReconciliationService
from app.live.dependencies import get_live_writer
from app.segments.repository import SegmentRepository, SyncSegmentRepository


async def get_display_fact_service(db: DbSession) -> DisplayFactService:
    return DisplayFactService(EmissionRepository(db), SegmentRepository(db))


DisplayFactServiceDep = Annotated[DisplayFactService, Depends(get_display_fact_service)]


async def get_emission_service(
    db: DbSession, facts: DisplayFactServiceDep
) -> EmissionService:
    return EmissionService(
        EmissionRepository(db), CameraRepository(db), SegmentRepository(db), facts
    )


EmissionServiceDep = Annotated[EmissionService, Depends(get_emission_service)]


def get_reconciliation_service() -> ReconciliationService:
    return ReconciliationService(
        SyncEmissionRepository(), SyncSegmentRepository(), get_live_writer()
    )
