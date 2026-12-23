from typing import Annotated

from fastapi import Depends

from app.cameras.client import CctvClient, get_http_client
from app.cameras.repository import CameraRepository
from app.cameras.service import CameraService
from app.core.database import DbSession
from app.live.dependencies import LiveRepositoryDep


async def get_camera_service(db: DbSession, live: LiveRepositoryDep) -> CameraService:
    return CameraService(CameraRepository(db), live, CctvClient(get_http_client()))


CameraServiceDep = Annotated[CameraService, Depends(get_camera_service)]
