"""The LLM provider. When it is unavailable or returns unusable prose, asking fails
loudly with ``BangJoLLMError`` instead of substituting a deterministic answer."""

import logging
import time
from functools import cache

import httpx
from tenacity import (
    AsyncRetrying,
    retry_if_exception,
    stop_after_attempt,
    wait_exponential_jitter,
)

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


class _RetryableAttemptError(RuntimeError):
    """Signal tenacity to advance to the next fallback model attempt."""


def _is_retryable_attempt_error(exc: BaseException) -> bool:
    return isinstance(exc, _RetryableAttemptError)


@cache
def _cached_http_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        timeout=settings.BANGJO_TIMEOUT_SECONDS,
        headers={"Content-Type": "application/json"},
    )


def get_http_client() -> httpx.AsyncClient:
    return _cached_http_client()


async def close_http_client() -> None:
    if _cached_http_client.cache_info().currsize:
        await _cached_http_client().aclose()
    _cached_http_client.cache_clear()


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


async def ask(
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

    attempts = _llm_attempts()
    attempt_idx = 0
    try:
        async for retry_state in AsyncRetrying(
            stop=stop_after_attempt(len(attempts)),
            wait=wait_exponential_jitter(multiplier=0.1, max=0.5),
            retry=retry_if_exception(_is_retryable_attempt_error),
            reraise=True,
        ):
            attempt = attempts[attempt_idx]
            attempt_idx += 1
            result: dict | None = None
            llm_ms: float | None = None
            parse_ms: float | None = None

            with retry_state:
                try:
                    client = get_http_client()
                    result = await _call(client, attempt, conversation)
                    if result["finish_reason"] == "length":
                        reason = "length"
                        logger.warning(
                            "bangjo_llm_attempt_failed",
                            extra=_diagnostics(
                                attempt, result, estimated_input, reason
                            ),
                        )
                        raise _RetryableAttemptError(reason)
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
                        result = await _call(client, attempt, retry)
                        if result["finish_reason"] == "length":
                            reason = "length"
                            logger.warning(
                                "bangjo_llm_attempt_failed",
                                extra=_diagnostics(
                                    attempt, result, estimated_input, reason
                                ),
                            )
                            raise _RetryableAttemptError(reason)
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
                except _RetryableAttemptError:
                    raise
                except httpx.TimeoutException as exc:
                    reason = "timeout"
                    logger.warning(
                        "bangjo_llm_attempt_failed",
                        extra=_diagnostics(attempt, result, estimated_input, reason),
                    )
                    raise _RetryableAttemptError(reason) from exc
                except httpx.HTTPStatusError as exc:
                    status = (
                        exc.response.status_code if exc.response is not None else None
                    )
                    reason = "payload_too_large" if status == 413 else "http_error"
                    logger.warning(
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
                                result = await _call(
                                    get_http_client(), attempt, reduced
                                )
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
                                logger.warning(
                                    "bangjo_llm_reduced_failed", exc_info=True
                                )
                        raise BangJoLLMError(reason)
                    if status not in _RETRYABLE_LLM_STATUS:
                        raise BangJoLLMError(reason)
                    raise _RetryableAttemptError(reason) from exc
                except ValueError:
                    logger.warning(
                        "bangjo_llm_attempt_failed",
                        extra=_diagnostics(
                            attempt, result, estimated_input, "parse_error"
                        ),
                    )
                    raise BangJoLLMError("parse_error")
                except BangJoLLMError:
                    raise
                except Exception:
                    logger.exception(
                        "bangjo_llm_attempt_failed",
                        extra=_diagnostics(
                            attempt, result, estimated_input, "llm_error"
                        ),
                    )
                    raise BangJoLLMError("llm_error")

    except _RetryableAttemptError:
        pass

    logger.warning("bangjo_llm_failed", extra={"reason": reason, **(timings or {})})
    raise BangJoLLMError(reason)


async def _call(client: httpx.AsyncClient, attempt: dict, messages: list[dict]) -> dict:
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
