import logging
import os
import re
import traceback
from contextvars import ContextVar
from datetime import UTC, datetime

import structlog

request_id: ContextVar[str | None] = ContextVar("request_id", default=None)
_STANDARD = set(logging.makeLogRecord({}).__dict__) | {"message", "asctime"}
_SENSITIVE = (
    "password",
    "secret",
    "authorization",
    "cookie",
    "body",
    "prompt",
    "query",
    "url",
)
_CREDENTIAL_TOKEN_KEY = re.compile(r"(?:^|_)token(?:$|_)")


def _is_sensitive_key(key: object) -> bool:
    lower = str(key).lower()
    return any(s in lower for s in _SENSITIVE) or bool(
        _CREDENTIAL_TOKEN_KEY.search(lower)
    )


def safe(value):
    if isinstance(value, dict):
        return {
            k: "[REDACTED]" if _is_sensitive_key(k) else safe(v)
            for k, v in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [safe(v) for v in value]
    return value


def _redact_processor(_logger, _method_name, event_dict):
    return {
        k: "[REDACTED]" if _is_sensitive_key(k) else safe(v)
        for k, v in event_dict.items()
    }


def _enrich_processor(_logger, _method_name, event_dict):
    event_dict.setdefault("service", os.getenv("SERVICE_NAME", "backend"))
    event_dict.setdefault("environment", os.getenv("APP_ENV", "development"))
    current_request_id = request_id.get()
    if current_request_id:
        event_dict["request_id"] = current_request_id
    record = event_dict.get("_record")
    if isinstance(record, logging.LogRecord):
        event_dict["timestamp"] = datetime.fromtimestamp(
            record.created, UTC
        ).isoformat()
        event_dict["level"] = record.levelname
        event_dict["logger"] = record.name
        event_dict["message"] = record.getMessage()
        for k, v in record.__dict__.items():
            if k not in _STANDARD and k not in event_dict:
                event_dict[k] = v
        if record.exc_info and record.exc_info[0] is not None:
            # Exception messages can contain SQL parameters or credentials. Keep type and stack locations only.
            event_dict["exception_type"] = record.exc_info[0].__name__
            event_dict["stack"] = [
                {"file": f.filename, "line": f.lineno, "function": f.name}
                for f in traceback.extract_tb(record.exc_info[2])
            ]
        event_dict.pop("event", None)
    return event_dict


_PRE_CHAIN = [
    structlog.contextvars.merge_contextvars,
    _enrich_processor,
    _redact_processor,
]


class JsonFormatter(structlog.stdlib.ProcessorFormatter):
    def __init__(self) -> None:
        super().__init__(
            processor=structlog.processors.JSONRenderer(default=str),
            foreign_pre_chain=_PRE_CHAIN,
        )


def configure_logging():
    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.stdlib.filter_by_level,
            structlog.stdlib.add_log_level,
            structlog.stdlib.add_logger_name,
            _redact_processor,
            structlog.stdlib.ProcessorFormatter.wrap_for_formatter,
        ],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=True,
    )
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO"), handlers=[handler], force=True
    )
    for name in ("uvicorn", "uvicorn.error", "celery"):
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.propagate = True
    # Access logs include raw query strings. Our middleware emits sanitized route templates.
    for name in ("uvicorn.access", "httpx", "httpcore", "sqlalchemy.engine"):
        logging.getLogger(name).setLevel(logging.WARNING)
