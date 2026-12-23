from pydantic import BaseModel


class InternalBroadcastPayload(BaseModel):
    items: list[dict]
