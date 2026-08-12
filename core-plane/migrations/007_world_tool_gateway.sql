CREATE TABLE qwatch_core.tool_runs (
  tool_run_id text PRIMARY KEY,
  invoking_agent_run_id text NOT NULL REFERENCES qwatch_core.agent_runs(agent_run_id),
  world_revision_id text NOT NULL REFERENCES qwatch_core.world_revisions(world_revision_id),
  tool_alias text NOT NULL,
  capability_id text NOT NULL,
  capability_version text NOT NULL,
  operation text NOT NULL,
  request_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  result_object_id text REFERENCES qwatch_core.objects(object_id),
  error_object_id text REFERENCES qwatch_core.objects(object_id),
  credential_scope jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('running','completed','failed')),
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  CHECK ((status = 'running' AND result_object_id IS NULL AND error_object_id IS NULL AND completed_at IS NULL)
      OR (status = 'completed' AND result_object_id IS NOT NULL AND error_object_id IS NULL AND completed_at IS NOT NULL)
      OR (status = 'failed' AND result_object_id IS NULL AND error_object_id IS NOT NULL AND completed_at IS NOT NULL))
);

CREATE INDEX tool_runs_agent_idx ON qwatch_core.tool_runs(invoking_agent_run_id, started_at);
CREATE INDEX tool_runs_world_idx ON qwatch_core.tool_runs(world_revision_id, started_at);

CREATE OR REPLACE FUNCTION qwatch_core.enforce_tool_run_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'running' THEN
    RAISE EXCEPTION 'terminal tool runs are immutable';
  END IF;
  IF NEW.tool_run_id <> OLD.tool_run_id
     OR NEW.invoking_agent_run_id <> OLD.invoking_agent_run_id
     OR NEW.world_revision_id <> OLD.world_revision_id
     OR NEW.tool_alias <> OLD.tool_alias
     OR NEW.capability_id <> OLD.capability_id
     OR NEW.capability_version <> OLD.capability_version
     OR NEW.operation <> OLD.operation
     OR NEW.request_object_id <> OLD.request_object_id
     OR NEW.credential_scope <> OLD.credential_scope
     OR NEW.started_at <> OLD.started_at THEN
    RAISE EXCEPTION 'tool run identity and pinning are immutable';
  END IF;
  IF NEW.status = 'running' OR NEW.completed_at IS NULL THEN
    RAISE EXCEPTION 'tool run update must be terminal';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tool_runs_transition BEFORE UPDATE ON qwatch_core.tool_runs
FOR EACH ROW EXECUTE FUNCTION qwatch_core.enforce_tool_run_transition();

CREATE TRIGGER tool_runs_delete_immutable BEFORE DELETE ON qwatch_core.tool_runs
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
