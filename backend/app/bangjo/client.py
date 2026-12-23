"""The LLM provider. When it is unavailable or returns unusable prose, asking fails
loudly with ``BangJoLLMError`` instead of substituting a deterministic answer."""

import logging
import time

import httpx

from app.bangjo.domain.answer import strip_reasoning, validate_markdown
from app.bangjo.domain.conversation import (
    compact_context,
    estimate_tokens,
    fit_context_conversation,
    fit_messages,
    input_budget,
    user_turn,
)
from app.bangjo.domain.prompt import CORRECTIVE_PROMPT, system_prompt
from app.core.config import settings

logger = logging.getLogger(__name__)


class BangJoLLMError(RuntimeError):
    """Raised when the LLM cannot produce a usable answer (no fallback)."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(reason)


_RETRYABLE_LLM_STATUS = (429, 500, 502, 503, 504)


def _llm_attempts() -> list[dict]:
    """Primary attempt, plus an optional fallback model/provider."""
    attempts = [
        {
            "model": settings.BANGJO_MODEL,
            "base_url": settings.BANGJO_BASE_URL,
            "api_key": settings.GROQ_API_KEY,
        }
    ]
    if (
        settings.BANGJO_FALLBACK_MODEL
        and settings.BANGJO_FALLBACK_MODEL != settings.BANGJO_MODEL
    ):
        attempts.append(
            {
                "model": settings.BANGJO_FALLBACK_MODEL,
                "base_url": settings.BANGJO_FALLBACK_BASE_URL
                or settings.BANGJO_BASE_URL,
                "api_key": settings.BANGJO_FALLBACK_API_KEY or settings.GROQ_API_KEY,
            }
        )
    return attempts


def _diagnostics(
    attempt: dict, result: dict | None, estimated_input: int, reason: str | None = None
) -> dict:
    extra = {
        "model": attempt["model"],
        "finish_reason": result.get("finish_reason") if result else None,
        "usage": result.get("usage") if result else None,
        "raw_length": len(result["raw"]) if result else 0,
        "raw_preview": result["raw"][:500] if result else "",
        "estimated_input_tokens": estimated_input,
        "max_tokens": settings.BANGJO_MAX_TOKENS,
    }
    if reason:
        extra["reason"] = reason
    if settings.BANGJO_DEBUG_RAW and result:
        extra["raw_text"] = result["raw"]
    return extra


class BangJoClient:
    async def ask(
        self,
        message: str,
        context: dict,
        history: list[dict],
        timings: dict | None = None,
        style: str = "general",
        language: str = "id",
    ) -> dict:
        if not settings.GROQ_API_KEY:
            raise BangJoLLMError("no_api_key")
        system = system_prompt(style, language)
        budget = input_budget(
            settings.BANGJO_REQUEST_TOKEN_LIMIT, settings.BANGJO_MAX_TOKENS
        )
        conversation, used_context = fit_context_conversation(
            message, context, history, style, language, budget
        )
        estimated_input = sum(
            estimate_tokens(turn.get("content") or "") for turn in conversation
        )
        started = time.monotonic()
        reason = "llm_error"

        for attempt in _llm_attempts():
            result: dict | None = None
            llm_ms: float | None = None
            parse_ms: float | None = None

            try:
                async with httpx.AsyncClient(
                    timeout=settings.BANGJO_TIMEOUT_SECONDS
                ) as client:
                    result = await self._call(client, attempt, conversation)
                    if result["finish_reason"] == "length":
                        reason = "length"
                        logger.warning(
                            "bangjo_llm_attempt_failed",
                            extra=_diagnostics(
                                attempt, result, estimated_input, reason
                            ),
                        )
                        continue
                    llm_ms = round((time.monotonic() - started) * 1000, 2)
                    parse_started = time.monotonic()
                    try:
                        content = validate_markdown(result["raw"])
                    except ValueError:
                        logger.warning(
                            "bangjo_llm_parse_failed",
                            extra=_diagnostics(attempt, result, estimated_input),
                        )
                        tail = [
                            {"role": "assistant", "content": result["raw"]},
                            {"role": "user", "content": CORRECTIVE_PROMPT},
                        ]
                        retry = fit_messages(
                            system,
                            user_turn(message, used_context),
                            history,
                            budget,
                            tail,
                        )
                        if retry is None:
                            retry = [
                                {"role": "system", "content": system},
                                {
                                    "role": "user",
                                    "content": user_turn(message, used_context),
                                },
                                *tail,
                            ]
                        result = await self._call(client, attempt, retry)
                        if result["finish_reason"] == "length":
                            reason = "length"
                            logger.warning(
                                "bangjo_llm_attempt_failed",
                                extra=_diagnostics(
                                    attempt, result, estimated_input, reason
                                ),
                            )
                            continue
                        content = validate_markdown(result["raw"])
                    parse_ms = round((time.monotonic() - parse_started) * 1000, 2)
                logger.info(
                    "bangjo_llm_call",
                    extra={
                        "source": "llm",
                        "latency_s": round(time.monotonic() - started, 3),
                        "input_tokens": result["usage"].get("prompt_tokens"),
                        "output_tokens": result["usage"].get("completion_tokens"),
                        "finish_reason": result["finish_reason"],
                        "model": attempt["model"],
                        "language": language,
                        "llm_ms": llm_ms,
                        "parse_ms": parse_ms,
                        "estimated_input_tokens": estimated_input,
                        "max_tokens": settings.BANGJO_MAX_TOKENS,
                        **(timings or {}),
                    },
                )
                return {"content": content, "source": "llm"}
            except httpx.TimeoutException:
                reason = "timeout"
                logger.exception(
                    "bangjo_llm_attempt_failed",
                    extra=_diagnostics(attempt, result, estimated_input, reason),
                )
                continue
            except httpx.HTTPStatusError as exc:
                status = exc.response.status_code if exc.response is not None else None
                reason = "payload_too_large" if status == 413 else "http_error"
                logger.exception(
                    "bangjo_llm_attempt_failed",
                    extra={
                        **_diagnostics(attempt, result, estimated_input, reason),
                        "status": status,
                    },
                )
                if status == 413:
                    # Defense in depth: the budget should prevent this, but if the
                    # provider still rejects it, retry once with no history and the
                    # most compact context instead of failing the user.
                    minimal = compact_context(context, message, minimal=True)
                    reduced = fit_messages(
                        system, user_turn(message, minimal), [], budget
                    )
                    if reduced is not None:
                        try:
                            async with httpx.AsyncClient(
                                timeout=settings.BANGJO_TIMEOUT_SECONDS
                            ) as client:
                                result = await self._call(client, attempt, reduced)
                            content = validate_markdown(result["raw"])
                            logger.info(
                                "bangjo_llm_call",
                                extra={
                                    "source": "llm_reduced",
                                    "model": attempt["model"],
                                    **(timings or {}),
                                },
                            )
                            return {"content": content, "source": "llm"}
                        except Exception:
                            logger.warning("bangjo_llm_reduced_failed", exc_info=True)
                    raise BangJoLLMError(reason)
                if status not in _RETRYABLE_LLM_STATUS:
                    raise BangJoLLMError(reason)
                continue
            except ValueError:
                logger.warning(
                    "bangjo_llm_attempt_failed",
                    extra=_diagnostics(attempt, result, estimated_input, "parse_error"),
                )
                raise BangJoLLMError("parse_error")
            except BangJoLLMError:
                raise
            except Exception:
                logger.exception(
                    "bangjo_llm_attempt_failed",
                    extra=_diagnostics(attempt, result, estimated_input, "llm_error"),
                )
                raise BangJoLLMError("llm_error")

        logger.warning("bangjo_llm_failed", extra={"reason": reason, **(timings or {})})
        raise BangJoLLMError(reason)

    async def _call(
        self, client: httpx.AsyncClient, attempt: dict, messages: list[dict]
    ) -> dict:
        body = {
            "model": attempt["model"],
            # Output allowance stays at the configured maximum; input is what shrinks.
            "max_tokens": settings.BANGJO_MAX_TOKENS,
            "messages": messages,
            **(
                {"reasoning_format": settings.BANGJO_REASONING_FORMAT}
                if settings.BANGJO_REASONING_FORMAT
                else {}
            ),
            **(
                {"reasoning_effort": settings.BANGJO_REASONING_EFFORT}
                if settings.BANGJO_REASONING_EFFORT
                else {}
            ),
        }
        headers = {
            "Authorization": f"Bearer {attempt['api_key']}",
            "Content-Type": "application/json",
        }
        response = await client.post(attempt["base_url"], headers=headers, json=body)
        response.raise_for_status()
        data = response.json()
        choice = (data.get("choices") or [{}])[0]
        return {
            "raw": strip_reasoning(choice.get("message", {}).get("content") or ""),
            "finish_reason": choice.get("finish_reason"),
            "usage": data.get("usage") or {},
        }
