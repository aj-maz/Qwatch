CREATE TABLE qwatch_core.workflow_runs (
  run_id text PRIMARY KEY,
  workflow_version text NOT NULL,
  world_revision_id text NOT NULL REFERENCES qwatch_core.world_revisions(world_revision_id),
  scope_kind text NOT NULL CHECK (scope_kind IN ('installation','dao','case','run')),
  scope_id text,
  objective_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  parent_run_id text REFERENCES qwatch_core.workflow_runs(run_id),
  status text NOT NULL CHECK (status IN ('queued','waiting_dependency','running','waiting_agent','waiting_input','completed','partial','failed','cancelled')),
  input_bindings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(input_bindings)='object'),
  output_bindings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(output_bindings)='object'),
  created_at timestamptz NOT NULL,
  started_at timestamptz,
  completed_at timestamptz,
  CHECK ((scope_kind='installation' AND scope_id IS NULL) OR (scope_kind<>'installation' AND scope_id IS NOT NULL)),
  CHECK ((status IN ('completed','partial','failed','cancelled') AND completed_at IS NOT NULL) OR (status NOT IN ('completed','partial','failed','cancelled') AND completed_at IS NULL))
);

CREATE TABLE qwatch_core.step_runs (
  step_run_id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES qwatch_core.workflow_runs(run_id),
  step_key text NOT NULL,
  capability_version text NOT NULL,
  image_digest text,
  input_object_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(input_object_ids)='array'),
  input_hash text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  output_object_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(output_object_ids)='array'),
  attempt integer NOT NULL CHECK (attempt > 0),
  status text NOT NULL CHECK (status IN ('pending','ready','running','completed','skipped','failed','cancelled')),
  lease_owner text,
  lease_expires_at timestamptz,
  error_object_id text REFERENCES qwatch_core.objects(object_id),
  created_at timestamptz NOT NULL,
  started_at timestamptz,
  completed_at timestamptz,
  UNIQUE(run_id,step_key,attempt),
  CHECK ((status IN ('completed','skipped','failed','cancelled') AND completed_at IS NOT NULL) OR (status NOT IN ('completed','skipped','failed','cancelled') AND completed_at IS NULL))
);

CREATE TABLE qwatch_core.capability_runs (
  capability_run_id text PRIMARY KEY,
  invoking_run_id text NOT NULL REFERENCES qwatch_core.workflow_runs(run_id),
  invoking_agent_run_id text REFERENCES qwatch_core.agent_runs(agent_run_id),
  capability_version text NOT NULL,
  tool_alias text,
  request_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  result_object_id text REFERENCES qwatch_core.objects(object_id),
  error_object_id text REFERENCES qwatch_core.objects(object_id),
  status text NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled')),
  created_at timestamptz NOT NULL,
  started_at timestamptz,
  completed_at timestamptz,
  CHECK ((status IN ('completed','failed','cancelled') AND completed_at IS NOT NULL) OR (status NOT IN ('completed','failed','cancelled') AND completed_at IS NULL))
);

CREATE TABLE qwatch_core.run_transitions (
  transition_id text PRIMARY KEY,
  entity_kind text NOT NULL CHECK (entity_kind IN ('workflow','step','capability')),
  entity_id text NOT NULL,
  from_status text,
  to_status text NOT NULL,
  event_id text NOT NULL UNIQUE REFERENCES qwatch_core.events(event_id),
  payload_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  recorded_at timestamptz NOT NULL
);

CREATE INDEX workflow_runs_scope_idx ON qwatch_core.workflow_runs(scope_kind,scope_id,created_at);
CREATE INDEX workflow_runs_status_idx ON qwatch_core.workflow_runs(status,created_at);
CREATE INDEX step_runs_run_idx ON qwatch_core.step_runs(run_id,step_key,attempt);
CREATE INDEX step_runs_status_idx ON qwatch_core.step_runs(status,created_at);
CREATE INDEX capability_runs_invoking_idx ON qwatch_core.capability_runs(invoking_run_id,created_at);
CREATE INDEX run_transitions_entity_idx ON qwatch_core.run_transitions(entity_kind,entity_id,recorded_at);

CREATE OR REPLACE FUNCTION qwatch_core.enforce_generic_run_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE allowed boolean := false;
BEGIN
  IF TG_TABLE_NAME='workflow_runs' THEN
    IF NEW.run_id<>OLD.run_id OR NEW.workflow_version<>OLD.workflow_version OR NEW.world_revision_id<>OLD.world_revision_id OR NEW.scope_kind<>OLD.scope_kind OR NEW.scope_id IS DISTINCT FROM OLD.scope_id OR NEW.objective_object_id<>OLD.objective_object_id OR NEW.parent_run_id IS DISTINCT FROM OLD.parent_run_id OR NEW.input_bindings<>OLD.input_bindings OR NEW.created_at<>OLD.created_at THEN RAISE EXCEPTION 'workflow run identity and pinning are immutable'; END IF;
    allowed := (OLD.status='queued' AND NEW.status IN ('waiting_dependency','running','failed','cancelled')) OR (OLD.status='waiting_dependency' AND NEW.status IN ('queued','running','failed','cancelled')) OR (OLD.status='running' AND NEW.status IN ('waiting_agent','waiting_input','completed','partial','failed','cancelled')) OR (OLD.status IN ('waiting_agent','waiting_input') AND NEW.status IN ('running','failed','cancelled'));
  ELSIF TG_TABLE_NAME='step_runs' THEN
    IF NEW.step_run_id<>OLD.step_run_id OR NEW.run_id<>OLD.run_id OR NEW.step_key<>OLD.step_key OR NEW.capability_version<>OLD.capability_version OR NEW.image_digest IS DISTINCT FROM OLD.image_digest OR NEW.input_object_ids<>OLD.input_object_ids OR NEW.input_hash<>OLD.input_hash OR NEW.attempt<>OLD.attempt OR NEW.created_at<>OLD.created_at THEN RAISE EXCEPTION 'step run identity and pinning are immutable'; END IF;
    allowed := (OLD.status='pending' AND NEW.status IN ('ready','skipped','cancelled')) OR (OLD.status='ready' AND NEW.status IN ('running','skipped','cancelled')) OR (OLD.status='running' AND NEW.status IN ('completed','skipped','failed','cancelled'));
  ELSE
    IF NEW.capability_run_id<>OLD.capability_run_id OR NEW.invoking_run_id<>OLD.invoking_run_id OR NEW.invoking_agent_run_id IS DISTINCT FROM OLD.invoking_agent_run_id OR NEW.capability_version<>OLD.capability_version OR NEW.tool_alias IS DISTINCT FROM OLD.tool_alias OR NEW.request_object_id<>OLD.request_object_id OR NEW.created_at<>OLD.created_at THEN RAISE EXCEPTION 'capability run identity and pinning are immutable'; END IF;
    allowed := (OLD.status='queued' AND NEW.status IN ('running','failed','cancelled')) OR (OLD.status='running' AND NEW.status IN ('completed','failed','cancelled'));
  END IF;
  IF NOT allowed THEN RAISE EXCEPTION 'invalid % transition: % -> %', TG_TABLE_NAME, OLD.status, NEW.status; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER workflow_runs_transition BEFORE UPDATE ON qwatch_core.workflow_runs FOR EACH ROW EXECUTE FUNCTION qwatch_core.enforce_generic_run_transition();
CREATE TRIGGER step_runs_transition BEFORE UPDATE ON qwatch_core.step_runs FOR EACH ROW EXECUTE FUNCTION qwatch_core.enforce_generic_run_transition();
CREATE TRIGGER capability_runs_transition BEFORE UPDATE ON qwatch_core.capability_runs FOR EACH ROW EXECUTE FUNCTION qwatch_core.enforce_generic_run_transition();
CREATE TRIGGER workflow_runs_no_delete BEFORE DELETE ON qwatch_core.workflow_runs FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER step_runs_no_delete BEFORE DELETE ON qwatch_core.step_runs FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER capability_runs_no_delete BEFORE DELETE ON qwatch_core.capability_runs FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER run_transitions_immutable BEFORE UPDATE OR DELETE ON qwatch_core.run_transitions FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
