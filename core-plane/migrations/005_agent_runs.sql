CREATE TABLE qwatch_core.agent_runs (
  agent_run_id text PRIMARY KEY,
  parent_agent_run_id text,
  root_agent_run_id text NOT NULL,
  correlation_id text NOT NULL,
  task_kind text NOT NULL,
  profile_version text NOT NULL,
  model_tier text NOT NULL CHECK (model_tier IN ('sol', 'terra', 'luna')),
  requested_model text NOT NULL,
  resolved_model text NOT NULL,
  reasoning_effort text NOT NULL CHECK (reasoning_effort IN ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra')),
  world_revision_id text NOT NULL REFERENCES qwatch_core.world_revisions(world_revision_id),
  scope_kind text NOT NULL CHECK (scope_kind IN ('installation', 'dao', 'case', 'run')),
  scope_id text,
  thread_id text,
  turn_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  input_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  output_object_id text REFERENCES qwatch_core.objects(object_id),
  error_object_id text REFERENCES qwatch_core.objects(object_id),
  tool_lineage jsonb NOT NULL DEFAULT '[]'::jsonb,
  token_usage jsonb NOT NULL DEFAULT '{}'::jsonb,
  duration_ms bigint CHECK (duration_ms IS NULL OR duration_ms >= 0),
  status text NOT NULL CHECK (status IN ('running', 'completed', 'interrupted', 'failed', 'escalated')),
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  CHECK ((scope_kind = 'installation' AND scope_id IS NULL) OR (scope_kind <> 'installation' AND scope_id IS NOT NULL)),
  CHECK ((status = 'running' AND completed_at IS NULL) OR (status <> 'running' AND completed_at IS NOT NULL)),
  CHECK (jsonb_typeof(turn_ids) = 'array'),
  CHECK (jsonb_typeof(tool_lineage) = 'array'),
  CHECK (jsonb_typeof(token_usage) = 'object')
);

CREATE INDEX agent_runs_correlation_idx ON qwatch_core.agent_runs(correlation_id, started_at);
CREATE INDEX agent_runs_scope_idx ON qwatch_core.agent_runs(scope_kind, scope_id, started_at);
CREATE INDEX agent_runs_thread_idx ON qwatch_core.agent_runs(thread_id, started_at) WHERE thread_id IS NOT NULL;

CREATE OR REPLACE FUNCTION qwatch_core.enforce_agent_run_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'running' THEN
    RAISE EXCEPTION 'terminal agent runs are immutable';
  END IF;
  IF NEW.agent_run_id <> OLD.agent_run_id
     OR NEW.parent_agent_run_id IS DISTINCT FROM OLD.parent_agent_run_id
     OR NEW.root_agent_run_id <> OLD.root_agent_run_id
     OR NEW.correlation_id <> OLD.correlation_id
     OR NEW.task_kind <> OLD.task_kind
     OR NEW.profile_version <> OLD.profile_version
     OR NEW.model_tier <> OLD.model_tier
     OR NEW.requested_model <> OLD.requested_model
     OR NEW.reasoning_effort <> OLD.reasoning_effort
     OR NEW.world_revision_id <> OLD.world_revision_id
     OR NEW.scope_kind <> OLD.scope_kind
     OR NEW.scope_id IS DISTINCT FROM OLD.scope_id
     OR NEW.input_object_id <> OLD.input_object_id
     OR NEW.started_at <> OLD.started_at THEN
    RAISE EXCEPTION 'agent run identity and pinning are immutable';
  END IF;
  IF NEW.status = 'running' OR NEW.completed_at IS NULL THEN
    RAISE EXCEPTION 'agent run updates must be terminal';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_runs_transition BEFORE UPDATE ON qwatch_core.agent_runs
FOR EACH ROW EXECUTE FUNCTION qwatch_core.enforce_agent_run_transition();

CREATE TRIGGER agent_runs_no_delete BEFORE DELETE ON qwatch_core.agent_runs
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
