"""add material source metadata and supporting documents

Revision ID: o4p5q6r7s8t9
Revises: seoctrl000001
Create Date: 2026-12-08 13:00:00.000000

Additive/non-destructive migration. It is idempotent because application startup
uses Base.metadata.create_all(), which may already have created the supporting
documents table on a live database before Alembic runs. No existing tables,
columns, or rows are dropped; the only data update is a compatibility backfill
that labels existing YouTube-linked materials as YouTube sources.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'o4p5q6r7s8t9'
# Rebased onto the SEO control-plane head; the media-library lane had
# forked before n3o4p5q6r7s8/seoctrl000001 and produced a second head.
down_revision: Union[str, Sequence[str], None] = 'seoctrl000001'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _offline_sql_generation(bind) -> bool:
    # Alembic offline SQL uses a MockConnection that cannot inspect the database.
    # Render the complete additive DDL there; online migrations use real inspection.
    return bind.__class__.__name__ == 'MockConnection'


def _table_exists(bind, table_name: str) -> bool:
    if _offline_sql_generation(bind):
        return False
    return sa.inspect(bind).has_table(table_name)


def _column_exists(bind, table_name: str, column_name: str) -> bool:
    if _offline_sql_generation(bind):
        return False
    insp = sa.inspect(bind)
    if not insp.has_table(table_name):
        return False
    return column_name in [c['name'] for c in insp.get_columns(table_name)]


def _index_exists(bind, table_name: str, index_name: str) -> bool:
    if _offline_sql_generation(bind):
        return False
    insp = sa.inspect(bind)
    if not insp.has_table(table_name):
        return False
    return index_name in [idx['name'] for idx in insp.get_indexes(table_name)]


def upgrade() -> None:
    bind = op.get_bind()

    if not _column_exists(bind, 'course_materials', 'source_type'):
        op.add_column(
            'course_materials',
            sa.Column('source_type', sa.String(length=30), server_default='upload', nullable=True),
        )
    if not _column_exists(bind, 'course_materials', 'lesson_coverage'):
        op.add_column(
            'course_materials',
            sa.Column('lesson_coverage', sa.Text(), nullable=True),
        )
    if not _index_exists(bind, 'course_materials', 'ix_course_materials_source_type'):
        op.create_index('ix_course_materials_source_type', 'course_materials', ['source_type'])

    if not _table_exists(bind, 'course_material_documents'):
        op.create_table(
            'course_material_documents',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('material_id', sa.Integer(), nullable=False),
            sa.Column('title', sa.String(length=255), nullable=False),
            sa.Column('description', sa.Text(), nullable=True),
            sa.Column('file_type', sa.String(length=50), server_default='document', nullable=False),
            sa.Column('source_type', sa.String(length=30), server_default='upload', nullable=False),
            sa.Column('file_url', sa.Text(), nullable=True),
            sa.Column('file_key', sa.String(length=500), nullable=True),
            sa.Column('mime_type', sa.String(length=150), nullable=True),
            sa.Column('file_size', sa.Integer(), nullable=True),
            sa.Column('order_position', sa.Integer(), server_default='0', nullable=True),
            sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True),
            sa.Column('updated_at', sa.DateTime(timezone=True), nullable=True),
            sa.ForeignKeyConstraint(['material_id'], ['course_materials.id']),
            sa.PrimaryKeyConstraint('id'),
        )
    else:
        # Startup create_all() normally creates the complete table already. These
        # additive guards make the migration safe if an older/partial copy exists.
        document_columns = [
            ('material_id', sa.Column('material_id', sa.Integer(), nullable=True)),
            ('title', sa.Column('title', sa.String(length=255), nullable=True)),
            ('description', sa.Column('description', sa.Text(), nullable=True)),
            ('file_type', sa.Column('file_type', sa.String(length=50), server_default='document', nullable=True)),
            ('source_type', sa.Column('source_type', sa.String(length=30), server_default='upload', nullable=True)),
            ('file_url', sa.Column('file_url', sa.Text(), nullable=True)),
            ('file_key', sa.Column('file_key', sa.String(length=500), nullable=True)),
            ('mime_type', sa.Column('mime_type', sa.String(length=150), nullable=True)),
            ('file_size', sa.Column('file_size', sa.Integer(), nullable=True)),
            ('order_position', sa.Column('order_position', sa.Integer(), server_default='0', nullable=True)),
            ('created_at', sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True)),
            ('updated_at', sa.Column('updated_at', sa.DateTime(timezone=True), nullable=True)),
        ]
        for column_name, column in document_columns:
            if not _column_exists(bind, 'course_material_documents', column_name):
                op.add_column('course_material_documents', column)

    if not _index_exists(bind, 'course_material_documents', 'ix_course_material_documents_id'):
        op.create_index('ix_course_material_documents_id', 'course_material_documents', ['id'])
    if not _index_exists(bind, 'course_material_documents', 'ix_course_material_documents_material_id'):
        op.create_index('ix_course_material_documents_material_id', 'course_material_documents', ['material_id'])

    bind.execute(
        sa.text("UPDATE course_materials SET source_type = 'youtube' WHERE youtube_url IS NOT NULL AND youtube_url != ''")
    )


def downgrade() -> None:
    # Irreversible by policy: dropping the new supporting-document table or
    # metadata columns could destroy production data. Roll forward instead.
    pass
