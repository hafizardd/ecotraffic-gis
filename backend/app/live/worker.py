"""Relays emission updates from Redis to every connected browser."""

import asyncio
import logging
from collections.abc import Awaitable, Callable

from app.live.repository.subscription import listen_emissions

logger = logging.getLogger(__name__)


async def relay_emissions(broadcast: Callable[[str], Awaitable[None]]) -> None:
    logger.info("Redis subscriber starting...")

    while True:
        try:
            async for message in listen_emissions():
                await broadcast(message)
        except asyncio.CancelledError:
            logger.info("Redis subscriber shutting down.")
            raise
        except Exception as e:
            logger.error("Redis subscriber error: %s. Reconnecting in 3s...", e)
            await asyncio.sleep(3)
