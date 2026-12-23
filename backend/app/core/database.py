import os
from collections.abc import AsyncGenerator
from contextlib import contextmanager
from typing import Annotated

from fastapi import Depends
from sqlalchemy import create_engine
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker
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


# ------------------------------------------------------------------
# Get Synchronous engine and session for Alembic migrations
# ------------------------------------------------------------------

_sync_engine = None
_SyncSessionLocal = None


def get_sync_engine():
    global _sync_engine
    if _sync_engine is None:
        engine_kwargs: dict = {}
        if os.getenv("VERCEL"):
            engine_kwargs["poolclass"] = NullPool
        else:
            engine_kwargs.update(pool_pre_ping=True, pool_size=10, max_overflow=10)
        _sync_engine = create_engine(
            settings.DATABASE_URL_SYNC,
            **engine_kwargs,
        )
        instrument_engine(_sync_engine, "sync")
    return _sync_engine


def get_sync_session_factory():
    global _SyncSessionLocal
    if _SyncSessionLocal is None:
        _SyncSessionLocal = sessionmaker(bind=get_sync_engine(), expire_on_commit=False)
    return _SyncSessionLocal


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


# ------------------------------------------------------------------
# Lazy engine + session factory.
# Not created at import time - only when get_engine() is first called.
# This prevents the asyncpg/psycopg2 conflict when Alembic imports Base.
# ------------------------------------------------------------------

_engine = None
_AsyncSessionLocal = None


def get_engine():
    global _engine
    if _engine is None:
        is_serverless = bool(os.getenv("VERCEL"))
        engine_kwargs: dict = {
            "echo": settings.DEBUG,
        }
        if is_serverless:
            # Serverless functions can reuse a warm module across different asyncio
            # event loops and hit Supabase pooler limits if connections stay pooled.
            engine_kwargs["poolclass"] = NullPool
        else:
            engine_kwargs["pool_pre_ping"] = True

        if settings.DATABASE_URL.startswith("postgresql+asyncpg://") and (
            is_serverless or "pooler.supabase.com" in settings.DATABASE_URL
        ):
            engine_kwargs["connect_args"] = {"statement_cache_size": 0}

        _engine = create_async_engine(
            settings.DATABASE_URL,
            **engine_kwargs,
        )
        instrument_engine(_engine.sync_engine, "async")
    return _engine


def get_session_factory():
    global _AsyncSessionLocal
    if _AsyncSessionLocal is None:
        _AsyncSessionLocal = async_sessionmaker(
            bind=get_engine(),
            class_=AsyncSession,
            expire_on_commit=False,
        )
    return _AsyncSessionLocal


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
        finally:
            await session.close()


# scope="function" returns the connection before the response body is sent, so a
# video stream never holds one for as long as somebody is watching.
DbSession = Annotated[AsyncSession, Depends(get_db, scope="function")]
