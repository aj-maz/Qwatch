CREATE TABLE qwatch_core.shadow_mutations (
  shadow_sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mutation_id text NOT NULL UNIQUE,
  event_id text NOT NULL UNIQUE REFERENCES qwatch_core.events(event_id),
  logical_table text NOT NULL,
  legacy_id text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('upsert', 'delete')),
  document_object_id text REFERENCES qwatch_core.objects(object_id),
  document_hash text,
  world_revision_id text NOT NULL REFERENCES qwatch_core.world_revisions(world_revision_id),
  correlation_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  CHECK ((operation = 'upsert' AND document_object_id IS NOT NULL AND document_hash IS NOT NULL) OR
         (operation = 'delete' AND document_object_id IS NULL AND document_hash IS NULL))
);

CREATE TABLE qwatch_core.shadow_projection_records (
  logical_table text NOT NULL,
  legacy_id text NOT NULL,
  document jsonb NOT NULL,
  document_hash text NOT NULL,
  projection_position bigint NOT NULL CHECK (projection_position >= 0),
  source_shadow_sequence bigint REFERENCES qwatch_core.shadow_mutations(shadow_sequence),
  projected_at timestamptz NOT NULL,
  PRIMARY KEY (logical_table, legacy_id),
  UNIQUE (logical_table, projection_position)
);

CREATE TABLE qwatch_core.projection_comparisons (
  comparison_id text PRIMARY KEY,
  comparison_kind text NOT NULL,
  expected_hash text NOT NULL,
  actual_hash text NOT NULL,
  match boolean NOT NULL,
  differences jsonb NOT NULL,
  compared_at timestamptz NOT NULL
);

CREATE TRIGGER shadow_mutations_immutable BEFORE UPDATE OR DELETE ON qwatch_core.shadow_mutations
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER projection_comparisons_immutable BEFORE UPDATE OR DELETE ON qwatch_core.projection_comparisons
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
