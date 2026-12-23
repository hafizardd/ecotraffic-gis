"""Turn a raw LLM reply into an answer that is safe to show, or reject it."""

import re

_THINK_RE = re.compile(
    r"<think(?:ing)?>.*?(?:</think(?:ing)?>|$)", re.IGNORECASE | re.DOTALL
)


def strip_reasoning(text: str) -> str:
    """Drop literal <think>...</think> blocks a raw reasoning format leaks into content."""
    return _THINK_RE.sub("", text or "").strip()


def validate_markdown(raw: str) -> str:
    """Accept only non-empty, non-placeholder prose; anything else retries."""
    text = raw.strip()
    for fence in ("```markdown", "```md", "```"):
        if text.startswith(fence):
            text = text[len(fence) :]
            break
    text = text.strip().removesuffix("```").strip()
    collapsed = text.casefold()
    if len(text) < 20:
        raise ValueError("LLM answer too short")
    if collapsed in {"str", "[str]", "...", "str.", "tidak tersedia"}:
        raise ValueError("LLM answer is a placeholder")
    if text.startswith("{"):
        raise ValueError("LLM answer is JSON, not markdown")
    return text
