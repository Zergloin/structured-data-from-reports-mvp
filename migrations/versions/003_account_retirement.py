"""Preserve attribution when retiring a login and removing its credentials."""

from alembic import op

revision = "003"
down_revision = "002"


def upgrade():
    op.execute("alter table app_user add column deleted_at timestamptz")
    op.execute("""alter table app_user add constraint retired_login
                 check (deleted_at is null or (not active and password_hash=''))""")


def downgrade():
    # Earlier versions would treat a deleted login as an ordinary blocked account.
    op.execute("""do $$ begin
        if exists(select from app_user where deleted_at is not null) then
            raise exception 'Cannot downgrade with retired accounts';
        end if;
    end $$""")
    op.execute("alter table app_user drop column deleted_at")
