"""create blog_post_views table (IIN-182 blog analytics)

Revision ID: m2n3o4p5q6r7
Revises: l1m2n3o4p5q6
Create Date: 2026-12-05 12:00:00.000000

Additive only — new per-pageview event table powering the /admin/blogs
traffic chart. Existing BlogPost.views counter is untouched.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'm2n3o4p5q6r7'
down_revision: Union[str, Sequence[str], None] = 'l1m2n3o4p5q6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('blog_post_views',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('post_id', sa.Integer(), nullable=False),
        sa.Column('viewed_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('ip_hash', sa.String(length=64), nullable=True),
        sa.ForeignKeyConstraint(['post_id'], ['blog_posts.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_blog_post_views_id'), 'blog_post_views', ['id'], unique=False)
    op.create_index(op.f('ix_blog_post_views_post_id'), 'blog_post_views', ['post_id'], unique=False)
    op.create_index(op.f('ix_blog_post_views_viewed_at'), 'blog_post_views', ['viewed_at'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_blog_post_views_viewed_at'), table_name='blog_post_views')
    op.drop_index(op.f('ix_blog_post_views_post_id'), table_name='blog_post_views')
    op.drop_index(op.f('ix_blog_post_views_id'), table_name='blog_post_views')
    op.drop_table('blog_post_views')
