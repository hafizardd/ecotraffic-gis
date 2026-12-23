"""Bang Jo: evidence-grounded assistant for the single monitored CCTV.

The LLM narrates a context object assembled from real queries in the requested
language (Indonesian or English); it is never asked to recall or invent values.
When the LLM is unavailable or returns unusable prose, the chat fails loudly
with a retryable error instead of substituting a deterministic answer.
"""

import json
import logging
import time

from app.bangjo.client import BangJoClient, BangJoLLMError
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
from app.bangjo.repository import AnswerCache
from app.bangjo.schema import ChatRequest
from app.bangjo.service.context import ContextService
from app.core.config import settings
from app.core.errors import UpstreamFailed

logger = logging.getLogger(__name__)


class ChatService:
    def __init__(
        self, contexts: ContextService, client: BangJoClient, cache: AnswerCache
    ) -> None:
        self.contexts = contexts
        self.client = client
        self.cache = cache

    async def chat(self, payload: ChatRequest) -> dict:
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
            "intervention"
            if classify_intent(payload.message) == "analysis"
            else "general"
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
        context, label, error = await self.contexts.build_for_scope(
            scope, payload.message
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
        cached = await self.cache.get(cache_key)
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
            answer = await self.client.ask(
                payload.message,
                context,  # ty: ignore[invalid-argument-type]
                history,
                timings,
                style=style,
                language=payload.language,
            )
        except BangJoLLMError as exc:
            logger.warning(
                "bangjo_llm_unavailable", extra={**timings, "reason": exc.reason}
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
        await self.cache.set(
            cache_key, json.dumps(response), settings.BANGJO_CACHE_TTL_SECONDS
        )
        return response
