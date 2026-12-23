import logging
from collections.abc import AsyncIterator

import redis.asyncio as aioredis

from app.core.config import settings

logger = logging.getLogger(__name__)


async def listen_emissions() -> AsyncIterator[str]:
    # Its own client: the shared one times out reads, and a quiet channel is not an error.
    async with aioredis.from_url(settings.REDIS_URL, decode_responses=True) as client:
        pubsub = client.pubsub()
        # Per-frame track payloads stay on Redis for backend consumers; the
        # browser draws boxes from the MJPEG stream, so they are not fanned out.
        await pubsub.psubscribe("emissions:*")
        logger.info("Subscribed to patterns: emissions:*")

        async for message in pubsub.listen():
            if message["type"] == "pmessage":
                yield message["data"]
