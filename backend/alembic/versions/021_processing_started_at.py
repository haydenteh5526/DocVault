"""record when a document's current read began

Revision ID: 021
Revises: 020
Create Date: 2026-12-15
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "021"
down_revision: Union[str, None] = "020"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("processing_started_at", sa.DateTime(), nullable=True))
    # Documents already waiting get a start time of now, so the sweeper gives them the full grace period.
    op.execute(
        "UPDATE documents SET processing_started_at = timezone('utc', now()) "
        "WHERE processing_status IN ('pending', 'processing')"
    )


def downgrade() -> None:
    op.drop_column("documents", "processing_started_at")
