"""seo_control_plane_v2: organization identity fields + page meta indexing controls

Extends the Admin SEO control plane (IIN-187 / IIN-183 Task 2):
- site_settings: structured organization identity fields used by the
  Organization/EducationalOrganization schema builder (Task 3) and public
  entity output.
- seo_page_meta: per-page indexing controls (robots index/follow, sitemap and
  llms inclusion, custom-schema toggle) + explicit meta_updated_at stamp so
  admin saves are observable in public output.

All columns are additive and nullable. No data is modified. Idempotent:
every operation is skipped when the column already exists.

Rollback note: downgrade() only removes columns introduced by THIS migration.
Never run alembic downgrade on production without a verified backup and
explicit approval (see .devin/rules/migration-rules.md).

Revision ID: n3o4p5q6r7s8
Revises: m2n3o4p5q6r7
Create Date: 2026-12-08 07:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'n3o4p5q6r7s8'
down_revision: Union[str, Sequence[str], None] = 'm2n3o4p5q6r7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _column_exists(bind, table_name: str, column_name: str) -> bool:
    insp = sa.inspect(bind)
    if not insp.has_table(table_name):
        return False
    return column_name in [c['name'] for c in insp.get_columns(table_name)]


SITE_SETTINGS_COLS = [
    ('org_legal_name', sa.String(length=255)),
    ('org_alternate_name', sa.String(length=255)),
    ('org_type', sa.String(length=100)),
    ('org_phone', sa.String(length=50)),
    ('org_email', sa.String(length=255)),
    ('org_address_line1', sa.String(length=255)),
    ('org_address_line2', sa.String(length=255)),
    ('org_city', sa.String(length=100)),
    ('org_state', sa.String(length=100)),
    ('org_country', sa.String(length=100)),
    ('org_postal_code', sa.String(length=20)),
    ('org_latitude', sa.Float()),
    ('org_longitude', sa.Float()),
    ('org_same_as', sa.Text()),
    ('org_founder_name', sa.String(length=255)),
    ('org_founding_date', sa.String(length=20)),
    ('org_accreditation', sa.Text()),
]

SEO_PAGE_META_COLS = [
    ('robots_index', sa.Boolean()),
    ('robots_follow', sa.Boolean()),
    ('include_in_sitemap', sa.Boolean()),
    ('include_in_llms', sa.Boolean()),
    ('schema_enabled', sa.Boolean()),
    ('meta_updated_at', sa.DateTime(timezone=True)),
]


def upgrade() -> None:
    bind = op.get_bind()

    for col_name, col_type in SITE_SETTINGS_COLS:
        if not _column_exists(bind, 'site_settings', col_name):
            op.add_column('site_settings', sa.Column(col_name, col_type, nullable=True))

    for col_name, col_type in SEO_PAGE_META_COLS:
        if not _column_exists(bind, 'seo_page_meta', col_name):
            op.add_column('seo_page_meta', sa.Column(col_name, col_type, nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    for col_name, _col_type in reversed(SEO_PAGE_META_COLS):
        if _column_exists(bind, 'seo_page_meta', col_name):
            op.drop_column('seo_page_meta', col_name)
    for col_name, _col_type in reversed(SITE_SETTINGS_COLS):
        if _column_exists(bind, 'site_settings', col_name):
            op.drop_column('site_settings', col_name)
