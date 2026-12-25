"""Bang Jo: evidence-grounded assistant for the single monitored CCTV.

The LLM narrates a context object assembled from real queries in the requested
language (Indonesian or English); it is never asked to recall or invent values.
When the LLM is unavailable or returns unusable prose, the chat fails loudly
with a retryable error instead of substituting a deterministic answer.
"""

import json
import logging
import time

import redis.asyncio as aioredis
from sqlalchemy.ext.asyncio import AsyncSession

from app.bangjo import client, repository
from app.bangjo.client import BangJoLLMError
from app.bangjo.domain.context import (
    chat_cache_key,
    context_digest,
    verify_context_result,
)
from app.bangjo.domain.guardrails import (
    DECLINE_MESSAGE,
    NO_SCOPE_MATCH,
    sanitize_history,
    screen_query,
)
from app.bangjo.domain.intent import classify_intent, dispatch_scope
from app.bangjo.schema import ChatRequest
from app.bangjo.service import context as contexts
from app.core.config import settings
from app.core.database import get_session_factory
from app.core.errors import RateLimited, UpstreamFailed
from app.live.repository.reader import LiveStore

logger = logging.getLogger(__name__)


async def chat(
    db: AsyncSession | None,
    live: LiveStore,
    redis: aioredis.Redis | None,
    payload: ChatRequest,
) -> dict:
    started = time.monotonic()
    timings: dict = {"cache_hit": False, "blocked": False}
    gate = screen_query(payload.message)
    timings["guardrail_ms"] = round((time.monotonic() - started) * 1000, 2)
    if gate["blocked"]:
        timings["blocked"] = True
        logger.info("bangjo_llm_call", extra={**timings, "source": "blocked"})
        return {
            "needs_selection": False,
            "answer": None,
            "context_label": None,
            "blocked": True,
            "message": gate["message"],
        }

    history = sanitize_history(payload.history)
    style = (
        "intervention" if classify_intent(payload.message) == "analysis" else "general"
    )
    scope = dispatch_scope(
        payload.message, meta_enabled=settings.BANGJO_META_SCOPE_ENABLED
    )
    if gate.get("reason") == NO_SCOPE_MATCH and scope["kind"] != "meta":
        # Project-shaped question with the project-knowledge path disabled:
        # decline instead of narrating unrelated traffic data.
        timings["retrieval_ms"] = round((time.monotonic() - started) * 1000, 2)
        logger.info("bangjo_llm_call", extra={**timings, "source": "declined"})
        return {
            "needs_selection": False,
            "answer": None,
            "context_label": None,
            "blocked": True,
            "message": DECLINE_MESSAGE,
        }
    timings["resolve_ms"] = round((time.monotonic() - started) * 1000, 2)

    context_started = time.monotonic()
    # Keep any DB session scoped strictly to context retrieval so we never hold
    # an open transaction while waiting on Groq HTTP calls.
    if db is not None:
        context, label, error = await contexts.build_for_scope(
            db, live, scope, payload.message
        )
    else:
        context, label, error = await contexts.build_for_scope(
            None, live, scope, payload.message, session_factory=get_session_factory()
        )
    if error is not None:
        timings["retrieval_ms"] = round((time.monotonic() - started) * 1000, 2)
        return error

    # The key includes the data itself, so a repeated question is served from cache
    # only while the numbers behind it are unchanged; new live data re-asks the LLM.
    cache_scope = {
        **scope,
        "language": payload.language,
        "data": context_digest(context),
    }
    cache_key = chat_cache_key(payload.message, cache_scope, history)
    cached = await repository.get_cached_answer(redis, cache_key)
    if cached:
        try:
            response = json.loads(cached)
            response["blocked"] = False
            response["message"] = None
            timings["cache_hit"] = True
            logger.info("bangjo_llm_call", extra={**timings, "source": "cache"})
            return response
        except ValueError:
            pass
    verdict = verify_context_result(context, scope)
    timings["verify"] = verdict
    timings["context_ms"] = round((time.monotonic() - context_started) * 1000, 2)
    try:
        answer = await client.ask(
            payload.message,
            context,  # ty: ignore[invalid-argument-type]
            history,
            timings,
            style=style,
            language=payload.language,
        )
    except BangJoLLMError as exc:
        logger.warning(
            "bangjo_llm_unavailable",
            extra={
                **timings,
                "reason": exc.reason,
                **(
                    {"retry_after_seconds": exc.retry_after_seconds}
                    if exc.retry_after_seconds is not None
                    else {}
                ),
            },
        )
        if exc.reason == "rate_limited":
            raise RateLimited(
                "Bang Jo sedang sibuk. Coba lagi sebentar lagi.",
                retry_after_seconds=exc.retry_after_seconds,
            )
        raise UpstreamFailed(
            f"Maaf, Bang Jo tidak dapat dihubungi ({exc.reason}). Coba lagi."
        )
    response = {
        "needs_selection": False,
        "answer": answer,
        "context_label": label,
        "blocked": False,
        "message": None,
    }
    await repository.cache_answer(
        redis, cache_key, json.dumps(response), settings.BANGJO_CACHE_TTL_SECONDS
    )
    return response
