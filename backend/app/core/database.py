import os
from collections.abc import AsyncGenerator, Callable
from contextlib import AbstractContextManager, contextmanager
from functools import cache
from typing import Annotated

from fastapi import Depends
from sqlalchemy import create_engine
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.observability.database import instrument_engine

# ------------------------------------------------------------------
# Base - all models inherit from this.
# Defined here at module level so Alembic can import it without
# triggering engine creation.
# ------------------------------------------------------------------


class Base(DeclarativeBase):
    pass


def _uses_transaction_pooler(url: str) -> bool:
    """Detect transaction-mode poolers where server-side prepared statements break."""
    lowered = url.lower()
    return (
        "pooler.supabase.com" in lowered
        or "-pooler." in lowered
        or "pgbouncer=true" in lowered
    )


# ------------------------------------------------------------------
# Get Synchronous engine and session for Alembic migrations and workers
# ------------------------------------------------------------------


@cache
def get_sync_engine():
    engine_kwargs: dict = {}
    if os.getenv("VERCEL"):
        engine_kwargs["poolclass"] = NullPool
    else:
        # Tracker/reconciliation uses a single worker writer, so a small pool
        # keeps total connections within free-tier DB limits when embedded.
        engine_kwargs.update(
            pool_pre_ping=True,
            pool_size=4,
            max_overflow=4,
            pool_timeout=30,
            pool_recycle=300,
        )
    engine = create_engine(
        settings.DATABASE_URL_SYNC,
        **engine_kwargs,
    )
    instrument_engine(engine, "sync")
    return engine


@cache
def get_sync_session_factory():
    return sessionmaker(bind=get_sync_engine(), expire_on_commit=False)


@contextmanager
def get_sync_db():
    factory = get_sync_session_factory()
    session = factory()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


@contextmanager
def get_sync_read_db():
    factory = get_sync_session_factory()
    session = factory()
    try:
        yield session
    finally:
        session.close()


# How repository functions for blocking workers open one transaction.
SyncSessions = Callable[[], AbstractContextManager[Session]]


# ------------------------------------------------------------------
# Lazy engine + session factory.
# Not created at import time - only when get_engine() is first called.
# This prevents the asyncpg/psycopg2 conflict when Alembic imports Base.
# ------------------------------------------------------------------


@cache
def get_engine():
    is_serverless = bool(os.getenv("VERCEL"))
    engine_kwargs: dict = {
        "echo": settings.DEBUG,
    }
    if is_serverless:
        # Serverless functions can reuse a warm module across different asyncio
        # event loops and hit Supabase pooler limits if connections stay pooled.
        engine_kwargs["poolclass"] = NullPool
    else:
        engine_kwargs.update(
            pool_pre_ping=True,
            pool_size=5,
            max_overflow=10,
            pool_timeout=30,
            pool_recycle=300,
        )

    if settings.DATABASE_URL.startswith("postgresql+asyncpg://") and (
        is_serverless or _uses_transaction_pooler(settings.DATABASE_URL)
    ):
        engine_kwargs["connect_args"] = {"statement_cache_size": 0}

    engine = create_async_engine(
        settings.DATABASE_URL,
        **engine_kwargs,
    )
    instrument_engine(engine.sync_engine, "async")
    return engine


@cache
def get_session_factory():
    return async_sessionmaker(
        bind=get_engine(),
        class_=AsyncSession,
        expire_on_commit=False,
    )


async def dispose_engines() -> None:
    """Dispose initialized async and sync pools on graceful shutdown."""
    if get_engine.cache_info().currsize:
        await get_engine().dispose()
    get_session_factory.cache_clear()
    get_engine.cache_clear()
    if get_sync_engine.cache_info().currsize:
        get_sync_engine().dispose()
    get_sync_session_factory.cache_clear()
    get_sync_engine.cache_clear()


# ------------------------------------------------------------------
# FastAPI dependency - yields a session per request, always closes it
# ------------------------------------------------------------------


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    factory = get_session_factory()
    async with factory() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise


async def get_read_db() -> AsyncGenerator[AsyncSession, None]:
    factory = get_session_factory()
    async with factory() as session:
        yield session


# scope="function" returns the connection before the response body is sent, so a
# video stream never holds one for as long as somebody is watching.
DbSession = Annotated[AsyncSession, Depends(get_db, scope="function")]
ReadDbSession = Annotated[AsyncSession, Depends(get_read_db, scope="function")]
