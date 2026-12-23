from typing import Annotated

import httpx
from fastapi import Depends

from app.cameras.client import get_http_client


async def get_http() -> httpx.AsyncClient:
    return get_http_client()


HttpClient = Annotated[httpx.AsyncClient, Depends(get_http)]
