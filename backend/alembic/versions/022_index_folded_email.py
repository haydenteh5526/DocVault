"""index account emails the way sign-in looks them up

Not unique: accounts from before the case-insensitive lookup may differ only in case.

Revision ID: 022
Revises: 021
Create Date: 2026-12-27
"""
from typing import Sequence, Union

from alembic import op

revision: str = "022"
down_revision: Union[str, None] = "021"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Must stay the same expression as FOLDED_EMAIL in app/routers/auth.py, or lookups stop using it.
    op.execute('CREATE INDEX ix_users_email_folded ON users (lower(email COLLATE "C"))')


def downgrade() -> None:
    op.drop_index("ix_users_email_folded", table_name="users")
