ALTER TABLE qwatch_core.agent_runs
  ADD COLUMN checkpointed_at timestamptz;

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
  IF NEW.status = 'running' THEN
    IF NEW.output_object_id IS NOT NULL OR NEW.error_object_id IS NOT NULL OR NEW.duration_ms IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
      RAISE EXCEPTION 'running agent run checkpoints cannot publish terminal fields';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.completed_at IS NULL THEN
    RAISE EXCEPTION 'agent run terminal updates require completion time';
  END IF;
  RETURN NEW;
END;
$$;
