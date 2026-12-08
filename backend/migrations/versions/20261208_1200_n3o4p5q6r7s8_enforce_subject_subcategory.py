"""enforce subject subcategory invariant and repair orphan smoke rows

Revision ID: n3o4p5q6r7s8
Revises: m2n3o4p5q6r7
Create Date: 2026-12-08 12:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'n3o4p5q6r7s8'
down_revision: Union[str, Sequence[str], None] = 'm2n3o4p5q6r7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()

    orphan_count = conn.execute(
        sa.text("SELECT COUNT(*) FROM subjects WHERE subcategory_id IS NULL")
    ).scalar_one()

    if orphan_count:
        category_name = "Legacy Test Artifacts"
        subcategory_name = "Orphaned Smoke Test Subjects"

        category_id = conn.execute(
            sa.text("SELECT id FROM categories WHERE name = :name"),
            {"name": category_name},
        ).scalar()
        if category_id is None:
            conn.execute(
                sa.text("INSERT INTO categories (name, is_active) VALUES (:name, false)"),
                {"name": category_name},
            )
            category_id = conn.execute(
                sa.text("SELECT id FROM categories WHERE name = :name"),
                {"name": category_name},
            ).scalar_one()

        subcategory_id = conn.execute(
            sa.text("SELECT id FROM subcategories WHERE category_id = :category_id AND name = :name"),
            {"category_id": category_id, "name": subcategory_name},
        ).scalar()
        if subcategory_id is None:
            conn.execute(
                sa.text(
                    "INSERT INTO subcategories (name, category_id, is_active) "
                    "VALUES (:name, :category_id, false)"
                ),
                {"name": subcategory_name, "category_id": category_id},
            )
            subcategory_id = conn.execute(
                sa.text("SELECT id FROM subcategories WHERE category_id = :category_id AND name = :name"),
                {"category_id": category_id, "name": subcategory_name},
            ).scalar_one()

        conn.execute(
            sa.text("UPDATE subjects SET subcategory_id = :subcategory_id WHERE subcategory_id IS NULL"),
            {"subcategory_id": subcategory_id},
        )

    op.alter_column(
        "subjects",
        "subcategory_id",
        existing_type=sa.Integer(),
        nullable=False,
    )


def downgrade() -> None:
    op.alter_column(
        "subjects",
        "subcategory_id",
        existing_type=sa.Integer(),
        nullable=True,
    )
