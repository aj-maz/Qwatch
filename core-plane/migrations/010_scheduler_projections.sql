ALTER TABLE qwatch_core.step_runs ADD COLUMN publication_token text;
ALTER TABLE qwatch_core.step_runs ADD COLUMN published_at timestamptz;
ALTER TABLE qwatch_core.step_runs ADD COLUMN reused_from_step_run_id text REFERENCES qwatch_core.step_runs(step_run_id);

CREATE TABLE qwatch_core.run_attempts (
  run_attempt_id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES qwatch_core.workflow_runs(run_id),
  attempt integer NOT NULL CHECK (attempt > 0),
  status text NOT NULL CHECK (status IN ('queued','running','completed','partial','failed','cancelled')),
  reason text NOT NULL,
  created_at timestamptz NOT NULL,
  completed_at timestamptz,
  UNIQUE(run_id,attempt)
);

CREATE TABLE qwatch_core.registered_artifacts (
  artifact_id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES qwatch_core.workflow_runs(run_id),
  step_run_id text NOT NULL REFERENCES qwatch_core.step_runs(step_run_id),
  kind text NOT NULL,
  object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  media_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  created_at timestamptz NOT NULL,
  UNIQUE(run_id,step_run_id,kind,object_id)
);

CREATE TABLE qwatch_core.compat_dao_runs (
  run_id text PRIMARY KEY REFERENCES qwatch_core.workflow_runs(run_id),
  document jsonb NOT NULL CHECK (jsonb_typeof(document)='object'),
  source_event_sequence bigint NOT NULL,
  projected_at timestamptz NOT NULL
);

CREATE TABLE qwatch_core.compat_run_phases (
  step_run_id text PRIMARY KEY REFERENCES qwatch_core.step_runs(step_run_id),
  run_id text NOT NULL REFERENCES qwatch_core.workflow_runs(run_id),
  step_key text NOT NULL,
  document jsonb NOT NULL CHECK (jsonb_typeof(document)='object'),
  source_event_sequence bigint NOT NULL,
  projected_at timestamptz NOT NULL
);

CREATE INDEX run_attempts_status_idx ON qwatch_core.run_attempts(status,created_at);
CREATE INDEX registered_artifacts_run_idx ON qwatch_core.registered_artifacts(run_id,created_at);
CREATE INDEX compat_run_phases_run_idx ON qwatch_core.compat_run_phases(run_id,step_key);

CREATE TRIGGER run_attempts_no_delete BEFORE DELETE ON qwatch_core.run_attempts FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER registered_artifacts_immutable BEFORE UPDATE OR DELETE ON qwatch_core.registered_artifacts FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
