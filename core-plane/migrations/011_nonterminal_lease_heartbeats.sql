-- Existing installations may already have applied migration 010 before lease
-- heartbeats were introduced. Replacing the transition function in its own
-- migration makes the nonterminal same-state rule upgrade-safe.
CREATE OR REPLACE FUNCTION qwatch_core.enforce_generic_run_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE allowed boolean := false;
BEGIN
  IF TG_TABLE_NAME='workflow_runs' THEN
    IF NEW.run_id<>OLD.run_id OR NEW.workflow_version<>OLD.workflow_version OR NEW.world_revision_id<>OLD.world_revision_id OR NEW.scope_kind<>OLD.scope_kind OR NEW.scope_id IS DISTINCT FROM OLD.scope_id OR NEW.objective_object_id<>OLD.objective_object_id OR NEW.parent_run_id IS DISTINCT FROM OLD.parent_run_id OR NEW.input_bindings<>OLD.input_bindings OR NEW.created_at<>OLD.created_at THEN RAISE EXCEPTION 'workflow run identity and pinning are immutable'; END IF;
    allowed := (NEW.status=OLD.status AND OLD.status NOT IN ('completed','partial','failed','cancelled')) OR (OLD.status='queued' AND NEW.status IN ('waiting_dependency','running','failed','cancelled')) OR (OLD.status='waiting_dependency' AND NEW.status IN ('queued','running','failed','cancelled')) OR (OLD.status='running' AND NEW.status IN ('waiting_agent','waiting_input','completed','partial','failed','cancelled')) OR (OLD.status IN ('waiting_agent','waiting_input') AND NEW.status IN ('running','failed','cancelled'));
  ELSIF TG_TABLE_NAME='step_runs' THEN
    IF NEW.step_run_id<>OLD.step_run_id OR NEW.run_id<>OLD.run_id OR NEW.step_key<>OLD.step_key OR NEW.capability_version<>OLD.capability_version OR NEW.image_digest IS DISTINCT FROM OLD.image_digest OR NEW.input_object_ids<>OLD.input_object_ids OR NEW.input_hash<>OLD.input_hash OR NEW.attempt<>OLD.attempt OR NEW.created_at<>OLD.created_at THEN RAISE EXCEPTION 'step run identity and pinning are immutable'; END IF;
    allowed := (NEW.status=OLD.status AND OLD.status IN ('pending','ready','running')) OR (OLD.status='pending' AND NEW.status IN ('ready','skipped','cancelled')) OR (OLD.status='ready' AND NEW.status IN ('running','skipped','cancelled')) OR (OLD.status='running' AND NEW.status IN ('completed','skipped','failed','cancelled'));
  ELSE
    IF NEW.capability_run_id<>OLD.capability_run_id OR NEW.invoking_run_id<>OLD.invoking_run_id OR NEW.invoking_agent_run_id IS DISTINCT FROM OLD.invoking_agent_run_id OR NEW.capability_version<>OLD.capability_version OR NEW.tool_alias IS DISTINCT FROM OLD.tool_alias OR NEW.request_object_id<>OLD.request_object_id OR NEW.created_at<>OLD.created_at THEN RAISE EXCEPTION 'capability run identity and pinning are immutable'; END IF;
    allowed := (NEW.status=OLD.status AND OLD.status IN ('queued','running')) OR (OLD.status='queued' AND NEW.status IN ('running','failed','cancelled')) OR (OLD.status='running' AND NEW.status IN ('completed','failed','cancelled'));
  END IF;
  IF NOT allowed THEN RAISE EXCEPTION 'invalid % transition: % -> %', TG_TABLE_NAME, OLD.status, NEW.status; END IF;
  RETURN NEW;
END;
$$;
