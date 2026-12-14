"""Entity resolution for Bang Jo.

The system monitors one CCTV and one road segment, so any on-topic location
query resolves directly to that location. Document-corpus RAG remains a
reserved seam (:func:`retrieve`) and returns ``[]`` until a corpus exists.
"""

SEGMENT_ID = "SEG-0137"
CAMERA_ID = "atcs_balaikota_timur"


async def resolve_by_embedding(db, query: str) -> list[str] | None:
    """Resolve to the single monitored segment (name kept for the retrieval seam)."""
    return [SEGMENT_ID]


def retrieve(db, query: str, entity=None) -> list:
    """Reserved seam for unstructured-document RAG (no corpus exists yet)."""
    return []
