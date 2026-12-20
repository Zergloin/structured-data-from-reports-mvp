"""Private inference queue, explicit matching decisions and approved examples."""

from alembic import op

revision = "004"
down_revision = "003"


def upgrade():
    op.execute("""
    create table ai_setting(project_id text primary key references project,model text not null,author uuid not null references app_user,changed_at timestamptz not null default now());
    create table ai_request (
      id uuid primary key default gen_random_uuid(),project_id text not null references project,
      owner_id uuid not null references app_user,operation text not null, roles jsonb not null,
      instruction integer not null, models jsonb not null, context jsonb not null,
      status text not null default 'queued',created_at timestamptz not null default now(),
      dispatched_at timestamptz, started_at timestamptz,finished_at timestamptz, result jsonb);
    create index ai_owner on ai_request(project_id,owner_id,created_at desc);
    create index ai_pending on ai_request(created_at) where finished_at is null;
    create table ai_alias (
      id uuid primary key default gen_random_uuid(), project_id text not null references project,
      author uuid not null references app_user, kind text not null, spelling text not null,
      normalized text not null, target text not null, created_at timestamptz not null default clock_timestamp());
    create index alias_lookup on ai_alias(project_id,kind,normalized,created_at desc);
    create table ai_resolution (
      job_id uuid not null references job, position int not null, draft_id uuid not null references draft,
      author uuid not null references app_user,created_at timestamptz not null default now(),
      primary key(job_id,position));
    create table ai_example (
      id uuid primary key default gen_random_uuid(),project_id text not null references project,
      author uuid not null references app_user,draft_id uuid not null references draft,
      revision int not null, field_id text not null, signature text not null, checksum text not null,
      sample jsonb not null, created_at timestamptz not null default now(),
      unique(draft_id,revision,field_id));
    create table ai_measure (
      job_id uuid not null references job, attempt int not null, position int not null,
      metrics jsonb not null, primary key(job_id,attempt,position));
    do $$ begin
      if exists(select from pg_roles where rolname='iso_api') then
        grant select,insert on ai_request,ai_resolution,ai_alias,ai_example to iso_api;
        grant select on ai_measure to iso_api;
        grant update on ai_request to iso_api; grant select,insert,update on ai_setting to iso_api;
      end if;
      if exists(select from pg_roles where rolname='iso_worker') then
        grant select,update on ai_request to iso_worker;
        grant select on role_assignment to iso_worker;
        grant insert on ai_measure to iso_worker;
      end if;
    end $$;
    """)


def downgrade():
    op.execute("""do $$ begin
      if exists(select from ai_setting) or exists(select from ai_request) or exists(select from ai_resolution)
      or exists(select from ai_example) or exists(select from ai_alias) or exists(select from ai_measure)
      then raise exception 'AI history exists'; end if;
    end $$;
    drop table ai_setting,ai_resolution,ai_alias,ai_example,ai_measure,ai_request;""")
