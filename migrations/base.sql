create table project (
  id text not null,
  name text not null,
  active boolean not null,
  primary key (id)
);
create table work_item (
  project_id text not null,
  id text not null,
  name text not null,
  active boolean not null,
  primary key (project_id,id)
);
create table performer (
  id text not null,
  display_name text not null,
  active boolean not null,
  primary key (id)
);
create table project_performer (
  project_id text not null,
  performer_id text not null,
  active boolean not null,
  primary key (project_id,performer_id)
);
create table app_user (
  id uuid default gen_random_uuid() not null,
  login text not null,
  password_hash text not null,
  active boolean not null,
  must_change_password boolean not null,
  failures integer default 0, failed_at timestamptz, locked_until timestamptz,
  primary key (id),
  unique (login)
);
create table auth_session (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  token_hash char(64) not null,
  created_at timestamptz default now() not null,
  last_seen_at timestamptz default now() not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (id),
  unique (token_hash)
);
create table role_assignment (
  user_id uuid not null,
  role varchar(20) not null,
  scope_id text not null,
  primary key (user_id,role,scope_id)
);
create table document (
  id uuid default gen_random_uuid() not null,
  project_id text not null,
  title text not null,
  primary key (id)
);
create table document_version (
  id uuid default gen_random_uuid() not null,
  document_id uuid not null,
  version_no integer not null,
  object_key text not null,
  checksum char(64) not null,
  format varchar(4) not null,
  metadata jsonb not null,
  created_at timestamptz default now() not null,
  primary key (id),
  unique (document_id,version_no),
  unique (object_key)
);
create table fragment (
  id uuid default gen_random_uuid() not null,
  document_version_id uuid not null,
  ordinal integer not null,
  text text not null,
  locator jsonb not null,
  primary key (id),
  unique (document_version_id,ordinal)
);
create table schema_version (
  id uuid default gen_random_uuid() not null,
  schema_id uuid not null,
  version_no integer not null,
  definition jsonb not null,
  status varchar(16) not null,
  published_by uuid,
  published_at timestamptz,
  project_id text not null references project, revision int not null default 1,
  primary key (id),
  unique (schema_id,version_no)
);
create table schema_field (
  schema_version_id uuid not null,
  field_id text not null,
  field_version integer not null,
  title text not null,
  description text not null,
  datatype varchar(16) not null,
  unit text,
  required boolean not null,
  precision integer,
  primary key (schema_version_id,field_id)
);
create table field_mapping (
  id uuid default gen_random_uuid() not null,
  from_schema_version_id uuid not null,
  from_field_id text not null,
  to_schema_version_id uuid not null,
  to_field_id text not null,
  rule jsonb not null,
  approved_by uuid not null,
  primary key (id),
  unique (from_schema_version_id,from_field_id,to_schema_version_id,to_field_id)
);
create table record (
  id uuid default gen_random_uuid() not null,
  project_id text not null,
  period date not null,
  work_item_id text not null,
  performer_id text not null,
  primary key (id),
  unique (project_id,period,work_item_id,performer_id)
);
create table record_version (
  id uuid default gen_random_uuid() not null,
  record_id uuid not null,
  schema_version_id uuid not null,
  document_version_id uuid not null,
  version_no integer not null,
  values jsonb not null,
  accepted_by uuid not null,
  accepted_at timestamptz default now() not null,
  draft_id uuid not null,
  draft_revision integer not null,
  primary key (id),
  unique (record_id,version_no),
  unique (draft_id)
);
create table accepted_evidence (
  id uuid default gen_random_uuid() not null,
  record_version_id uuid not null,
  schema_version_id uuid not null,
  field_id text not null,
  field_version integer not null,
  fragment_id uuid,
  quote text,
  evidence_status varchar(20) not null,
  review_id uuid not null,
  primary key (id),
  unique (record_version_id,field_id)
);
create table job (
  id uuid default gen_random_uuid() not null,
  kind varchar(16) not null,
  document_version_id uuid,
  schema_version_id uuid,
  export_id uuid,
  parent_job_id uuid,
  config jsonb not null,
  status varchar(16) not null,
  attempt_no integer not null,
  lease_token uuid,
  lease_until timestamptz,
  created_by uuid not null,
  created_at timestamptz default now() not null,
  project_id text not null references project, result jsonb, trace_id uuid default gen_random_uuid(), tries jsonb default '{}'::jsonb,
  primary key (id)
);
create table job_attempt (
  job_id uuid not null,
  attempt_no integer not null,
  status varchar(16) not null,
  error jsonb,
  primary key (job_id,attempt_no)
);
create table checkpoint (
  job_id uuid not null,
  unit_id text not null,
  fingerprint char(64) not null,
  candidates jsonb not null,
  primary key (job_id,unit_id)
);
create table draft (
  id uuid default gen_random_uuid() not null,
  job_id uuid not null,
  entity_key jsonb not null,
  revision integer not null,
  values jsonb not null,
  sources jsonb not null,
  review_status varchar(20) not null,
  candidates jsonb not null, decisions jsonb default '{}'::jsonb,
  primary key (id),
  unique (job_id,entity_key)
);
create table review_decision (
  id uuid default gen_random_uuid() not null,
  draft_id uuid not null,
  revision integer not null,
  field_id text not null,
  basis_hash char(64) not null,
  decision varchar(20) not null,
  actor_id uuid not null,
  created_at timestamptz default now() not null,
  primary key (id)
);
create table export_snapshot (
  id uuid default gen_random_uuid() not null,
  created_by uuid not null,
  created_at timestamptz default now() not null,
  selection jsonb not null,
  status varchar(20) not null,
  payload_hash char(64),
  object_key text,
  project_id text not null references project, sealed boolean default false,
  primary key (id),
  unique (object_key)
);
create table export_item (
  export_id uuid not null,
  record_version_id uuid not null,
  ordinal integer not null,
  primary key (export_id,record_version_id),
  unique (export_id,ordinal)
);
create table delivery_attempt (
  export_id uuid not null,
  attempt_no integer not null,
  outcome varchar(20) not null,
  receipt jsonb,
  job_id uuid references job,
  primary key (export_id,attempt_no)
);
create table outbox_event (
  id uuid default gen_random_uuid() not null,
  job_id uuid not null,
  generation integer not null,
  route varchar(20) not null,
  published_at timestamptz,
  primary key (id),
  unique (job_id,generation,route)
);
create table operation_key (
  actor_id uuid not null,
  operation text not null,
  key text not null,
  request_hash char(64) not null,
  result_ref uuid,
  response jsonb,
  primary key (actor_id,operation,key)
);
create table audit_event (
  id uuid default gen_random_uuid() not null,
  actor_id uuid,
  object_type text not null,
  object_id text not null,
  action text not null,
  created_at timestamptz default now() not null,
  changes jsonb not null,
  primary key (id)
);
alter table work_item add foreign key (project_id) references project(id);
alter table project_performer add foreign key (project_id) references project(id);
alter table project_performer add foreign key (performer_id) references performer(id);
alter table auth_session add foreign key (user_id) references app_user(id);
alter table role_assignment add foreign key (user_id) references app_user(id);
alter table role_assignment add foreign key (scope_id) references project(id);
alter table document add foreign key (project_id) references project(id);
alter table document_version add foreign key (document_id) references document(id);
alter table fragment add foreign key (document_version_id) references document_version(id);
alter table schema_version add foreign key (published_by) references app_user(id);
alter table schema_field add foreign key (schema_version_id) references schema_version(id);
alter table field_mapping add foreign key (approved_by) references app_user(id);
alter table record add foreign key (project_id) references project(id);
alter table record_version add foreign key (record_id) references record(id);
alter table record_version add foreign key (schema_version_id) references schema_version(id);
alter table record_version add foreign key (document_version_id) references document_version(id);
alter table record_version add foreign key (accepted_by) references app_user(id);
alter table record_version add foreign key (draft_id) references draft(id);
alter table accepted_evidence add foreign key (record_version_id) references record_version(id);
alter table accepted_evidence add foreign key (fragment_id) references fragment(id);
alter table accepted_evidence add foreign key (review_id) references review_decision(id);
alter table job add foreign key (document_version_id) references document_version(id);
alter table job add foreign key (schema_version_id) references schema_version(id);
alter table job add foreign key (export_id) references export_snapshot(id);
alter table job add foreign key (parent_job_id) references job(id);
alter table job add foreign key (created_by) references app_user(id);
alter table job_attempt add foreign key (job_id) references job(id);
alter table checkpoint add foreign key (job_id) references job(id);
alter table draft add foreign key (job_id) references job(id);
alter table review_decision add foreign key (draft_id) references draft(id);
alter table review_decision add foreign key (actor_id) references app_user(id);
alter table export_snapshot add foreign key (created_by) references app_user(id);
alter table export_item add foreign key (export_id) references export_snapshot(id);
alter table export_item add foreign key (record_version_id) references record_version(id);
alter table delivery_attempt add foreign key (export_id) references export_snapshot(id);
alter table outbox_event add foreign key (job_id) references job(id);
alter table operation_key add foreign key (actor_id) references app_user(id);
alter table audit_event add foreign key (actor_id) references app_user(id);
alter table record add foreign key(project_id,work_item_id) references work_item, add foreign key(project_id,performer_id) references project_performer, add check(extract(day from period)=1);
alter table field_mapping add foreign key(from_schema_version_id,from_field_id) references schema_field, add foreign key(to_schema_version_id,to_field_id) references schema_field;
alter table accepted_evidence add foreign key(schema_version_id,field_id) references schema_field, add check((evidence_status='missing' and fragment_id is null and quote is null) or (evidence_status='supported' and fragment_id is not null and quote is not null));
alter table role_assignment add check(role in ('operator','expert','analyst','consumer','admin'));
alter table job add check((status='running')=(lease_token is not null and lease_until is not null));
create index pending on outbox_event(published_at) where published_at is null;
create index by_project on job(project_id,created_at desc);
create index history on record_version(record_id, version_no desc);
create function immutable() returns trigger language plpgsql as $$
begin raise exception 'immutable %',TG_TABLE_NAME using errcode='23514'; end $$;
create trigger prevent_change before update or delete on schema_version for each row when(old.status='published') execute function immutable();
create trigger prevent_change before update of config,kind,document_version_id,schema_version_id,export_id,parent_job_id,project_id on job for each row execute function immutable();
create trigger prevent_change before update or delete on export_snapshot for each row when(old.status='ready') execute function immutable();
create function check_seal() returns trigger language plpgsql as $$
begin
 if tg_table_name='export_item' then
  if (select sealed from export_snapshot where id=new.export_id for update) then raise exception 'sealed snapshot'; end if;
 else
  if (select status from schema_version where id=new.schema_version_id for update)='published' then raise exception 'sealed schema'; end if;
 end if;
 return new;
end $$;
create trigger guard before insert on export_item for each row execute function check_seal();
create trigger guard before insert on schema_field for each row execute function check_seal();
create trigger prevent_change before update or delete on record for each row execute function immutable();
create trigger prevent_change before update or delete on record_version for each row execute function immutable();
create trigger prevent_change before update or delete on document_version for each row execute function immutable();
create trigger prevent_change before update or delete on fragment for each row execute function immutable();
create trigger prevent_change before update or delete on accepted_evidence for each row execute function immutable();
create trigger prevent_change before update or delete on checkpoint for each row execute function immutable();
create trigger prevent_change before update or delete on review_decision for each row execute function immutable();
create trigger prevent_change before update or delete on export_item for each row execute function immutable();
create trigger prevent_change before update or delete on schema_field for each row execute function immutable();
create trigger prevent_change before update or delete on audit_event for each row execute function immutable();
