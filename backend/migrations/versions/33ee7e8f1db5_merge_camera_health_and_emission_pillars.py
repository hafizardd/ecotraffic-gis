"""merge camera health and emission pillars

Revision ID: 33ee7e8f1db5
Revises: c11a4e9f7b2d, c7d4e9a1f2b3
Create Date: 2026-09-03 04:56:58.871500

"""

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = "33ee7e8f1db5"
down_revision: str | None = ("c11a4e9f7b2d", "c7d4e9a1f2b3")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
