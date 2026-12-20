-- One-off maintenance of the original demo. Never run from seed or migrations.
-- psql defaults to preview. Archive and commit require separate explicit flags.
\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply false
\endif
\if :{?archive_legacy}
\else
  \set archive_legacy false
\endif
BEGIN;
SET LOCAL lock_timeout = '4s';
LOCK project IN SHARE ROW EXCLUSIVE MODE;

WITH renamed AS (
  UPDATE project SET name = 'Внедрение корпоративной информационной системы'
  WHERE id = 'PR-024' AND name = 'Внедрение системы' AND active
  RETURNING id, name
)
INSERT INTO audit_event (object_type, object_id, action, changes)
SELECT 'project', id, 'project.rename',
       jsonb_build_object('before','Внедрение системы','after',name,'source','legacy-demo')
FROM renamed;

\if :archive_legacy
-- Check the old fixture under write locks so a concurrent change cannot be lost.
LOCK work_item, performer, project_performer, role_assignment, app_user,
     schema_version, schema_field, field_mapping, document, job, record,
     export_snapshot, operation_key, audit_event IN SHARE MODE;
DO $guard$
DECLARE
  target constant text := 'PR-025';
  original_schema uuid;
BEGIN
  IF NOT EXISTS (SELECT FROM project WHERE id=target AND active) THEN
    RETURN;
  END IF;

  -- SHA-256 of the original PostgreSQL 17 jsonb draft, before any edits.
  SELECT id INTO original_schema FROM schema_version
  WHERE project_id=target AND version_no=1 AND revision=1 AND status='draft'
    AND published_by IS NULL AND published_at IS NULL
    AND encode(sha256(convert_to(definition::text,'UTF8')),'hex') =
        '87e2e9cdb55e80db7150071cc8facedf1e9973b466fa15cc5e56b1a4cfa29295';

  IF NOT EXISTS (SELECT FROM project WHERE id=target AND name='Поддержка')
    OR EXISTS (SELECT FROM document WHERE project_id=target)
    OR EXISTS (SELECT FROM job WHERE project_id=target)
    OR EXISTS (SELECT FROM record WHERE project_id=target)
    OR EXISTS (SELECT FROM export_snapshot WHERE project_id=target)
    OR EXISTS (SELECT FROM operation_key WHERE operation LIKE target || ':%')
    OR original_schema IS NULL
    OR (SELECT count(*) FROM schema_version WHERE project_id=target) <> 1
    OR EXISTS (SELECT FROM schema_field WHERE schema_version_id=original_schema)
    OR EXISTS (SELECT FROM field_mapping WHERE original_schema IN
               (from_schema_version_id,to_schema_version_id))
    OR (SELECT count(*) FROM work_item WHERE project_id=target) <> 1
    OR NOT EXISTS (SELECT FROM work_item WHERE project_id=target AND id='WP-17'
                   AND name='Настройка модулей' AND revision=1 AND active)
    OR (SELECT count(*) FROM project_performer WHERE project_id=target) <> 1
    OR NOT EXISTS (SELECT FROM project_performer p JOIN performer e ON e.id=p.performer_id
                   WHERE p.project_id=target AND p.active AND e.active AND e.id='EMP-07'
                     AND e.display_name='Группа внедрения')
    OR (SELECT count(*) FROM role_assignment WHERE scope_id=target) <> 6
    OR (SELECT count(DISTINCT u.login) FROM role_assignment r JOIN app_user u ON u.id=r.user_id
        JOIN audit_event a ON a.object_id=u.id::text AND a.action='role.bootstrap'
        WHERE r.scope_id=target AND a.actor_id IS NULL AND a.changes->>'scope'=target
          AND a.changes->>'role'=u.login AND u.active
          AND u.login IN ('operator','expert','analyst','consumer','admin','guest')
          AND r.role=CASE WHEN u.login='guest' THEN 'consumer' ELSE u.login END) <> 6
    OR EXISTS (SELECT FROM audit_event WHERE action <> 'role.bootstrap'
               AND (object_id=target OR changes::text LIKE '%' || target || '%'))
  THEN
    RAISE EXCEPTION 'Данные отличаются от исходной демонстрации. Архивация отменена.';
  END IF;

  UPDATE project SET active=false WHERE id=target;
  INSERT INTO audit_event (object_type, object_id, action, changes)
  VALUES ('project',target,'project.archive',
          '{"before":true,"after":false,"source":"legacy-demo"}');
END
$guard$;
\endif

SELECT id,name,active FROM project ORDER BY id;
\if :apply
  COMMIT;
\else
  ROLLBACK;
\endif
