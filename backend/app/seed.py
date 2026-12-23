"""
Seed script - inserts the known Jogja CCTV camera, its road segment and their mapping.
Safe to run multiple times - existing rows are kept (idempotent).

Usage:
    cd backend
    python -m app.seed
"""

import asyncio
import logging

from app.cameras import repository as camera_repository
from app.core.database import get_session_factory
from app.segments import repository as segment_repository

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s"
)
logger = logging.getLogger(__name__)


async def main() -> None:
    logger.info("Starting camera seed...")
    factory = get_session_factory()
    async with factory() as session:
        await camera_repository.seed(session)
        await segment_repository.seed_segments(session)
        await segment_repository.seed_camera_mappings(session)


if __name__ == "__main__":
    asyncio.run(main())
