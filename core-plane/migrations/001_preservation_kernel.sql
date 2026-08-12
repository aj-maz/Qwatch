BEGIN;

CREATE SCHEMA IF NOT EXISTS qwatch_core;

CREATE TABLE qwatch_core.objects (
  object_id text PRIMARY KEY,
  media_type text NOT NULL,
  byte_hash text NOT NULL UNIQUE CHECK (byte_hash ~ '^[0-9a-f]{64}$'),
  semantic_hash text,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  created_at timestamptz NOT NULL,
  created_by_run_id text,
  provenance jsonb NOT NULL DEFAULT '{}'::jsonb,
  storage_locations jsonb NOT NULL
);

CREATE TABLE qwatch_core.catalog_versions (
  kind text NOT NULL,
  logical_id text NOT NULL,
  version text NOT NULL,
  lifecycle_state text NOT NULL CHECK (lifecycle_state IN ('draft', 'built', 'published', 'staged', 'active', 'rejected', 'superseded')),
  manifest_object_id text REFERENCES qwatch_core.objects(object_id),
  created_at timestamptz NOT NULL,
  created_by_agent_run_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (kind, logical_id, version)
);

CREATE TABLE qwatch_core.world_revisions (
  world_revision_id text PRIMARY KEY,
  parent_world_revision_id text REFERENCES qwatch_core.world_revisions(world_revision_id),
  scope_kind text NOT NULL CHECK (scope_kind IN ('installation', 'dao', 'case', 'run')),
  scope_id text,
  lockfile jsonb NOT NULL,
  created_by_agent_run_id text,
  created_at timestamptz NOT NULL,
  CHECK ((scope_kind = 'installation' AND scope_id IS NULL) OR (scope_kind <> 'installation' AND scope_id IS NOT NULL))
);

CREATE TABLE qwatch_core.events (
  global_sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  scope_kind text NOT NULL CHECK (scope_kind IN ('installation', 'dao', 'case', 'run')),
  scope_id text,
  scope_key text GENERATED ALWAYS AS (scope_kind || ':' || COALESCE(scope_id, '')) STORED,
  scope_sequence bigint NOT NULL CHECK (scope_sequence > 0),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  world_revision_id text REFERENCES qwatch_core.world_revisions(world_revision_id),
  actor jsonb NOT NULL,
  correlation_id text NOT NULL,
  causation_id text REFERENCES qwatch_core.events(event_id),
  payload_object_id text REFERENCES qwatch_core.objects(object_id),
  provenance jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (scope_key, scope_sequence),
  CHECK ((scope_kind = 'installation' AND scope_id IS NULL) OR (scope_kind <> 'installation' AND scope_id IS NOT NULL))
);

CREATE INDEX events_correlation_idx ON qwatch_core.events(correlation_id, global_sequence);
CREATE INDEX events_scope_idx ON qwatch_core.events(scope_key, scope_sequence);

CREATE TABLE qwatch_core.active_worlds (
  scope_kind text NOT NULL CHECK (scope_kind IN ('installation', 'dao', 'case', 'run')),
  scope_id text,
  scope_key text GENERATED ALWAYS AS (scope_kind || ':' || COALESCE(scope_id, '')) STORED PRIMARY KEY,
  world_revision_id text NOT NULL REFERENCES qwatch_core.world_revisions(world_revision_id),
  previous_world_revision_id text REFERENCES qwatch_core.world_revisions(world_revision_id),
  changed_at timestamptz NOT NULL,
  actor jsonb NOT NULL,
  CHECK ((scope_kind = 'installation' AND scope_id IS NULL) OR (scope_kind <> 'installation' AND scope_id IS NOT NULL))
);

CREATE OR REPLACE FUNCTION qwatch_core.reject_immutable_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'qwatch_core immutable records cannot be updated or deleted';
END;
$$;

CREATE TRIGGER objects_immutable BEFORE UPDATE OR DELETE ON qwatch_core.objects
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER catalog_versions_immutable BEFORE UPDATE OR DELETE ON qwatch_core.catalog_versions
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER world_revisions_immutable BEFORE UPDATE OR DELETE ON qwatch_core.world_revisions
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER events_immutable BEFORE UPDATE OR DELETE ON qwatch_core.events
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();

COMMIT;
