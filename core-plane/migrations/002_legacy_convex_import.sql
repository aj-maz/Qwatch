CREATE TABLE qwatch_core.legacy_import_batches (
  import_batch_id text PRIMARY KEY,
  source_system text NOT NULL CHECK (source_system = 'convex'),
  source_world_revision_id text REFERENCES qwatch_core.world_revisions(world_revision_id),
  source_export_hash text NOT NULL UNIQUE CHECK (source_export_hash ~ '^sha256:[0-9a-f]{64}$'),
  source_watermark text,
  table_counts jsonb NOT NULL,
  total_records bigint NOT NULL CHECK (total_records >= 0),
  reference_count bigint NOT NULL CHECK (reference_count >= 0),
  orphan_count bigint NOT NULL CHECK (orphan_count >= 0),
  ordering_hash text NOT NULL CHECK (ordering_hash ~ '^sha256:[0-9a-f]{64}$'),
  report_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  imported_at timestamptz NOT NULL
);

CREATE TABLE qwatch_core.legacy_records (
  native_record_id text PRIMARY KEY,
  source_system text NOT NULL CHECK (source_system = 'convex'),
  logical_table text NOT NULL,
  legacy_id text NOT NULL,
  legacy_creation_time double precision NOT NULL,
  native_target text NOT NULL,
  import_batch_id text NOT NULL REFERENCES qwatch_core.legacy_import_batches(import_batch_id),
  import_stage text NOT NULL,
  source_position bigint NOT NULL CHECK (source_position >= 0),
  import_sequence bigint NOT NULL CHECK (import_sequence > 0),
  base_document jsonb NOT NULL,
  document_hash text NOT NULL CHECK (document_hash ~ '^sha256:[0-9a-f]{64}$'),
  UNIQUE (source_system, logical_table, legacy_id),
  UNIQUE (import_batch_id, import_sequence),
  UNIQUE (import_batch_id, logical_table, source_position)
);

CREATE INDEX legacy_records_lookup_idx ON qwatch_core.legacy_records(source_system, logical_table, legacy_id);

CREATE TABLE qwatch_core.legacy_references (
  reference_id text PRIMARY KEY,
  import_batch_id text NOT NULL REFERENCES qwatch_core.legacy_import_batches(import_batch_id),
  source_record_id text NOT NULL REFERENCES qwatch_core.legacy_records(native_record_id),
  field_name text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  target_table text NOT NULL,
  target_legacy_id text NOT NULL,
  target_record_id text REFERENCES qwatch_core.legacy_records(native_record_id),
  resolution_status text NOT NULL CHECK (resolution_status IN ('resolved', 'orphan')),
  reason text,
  CHECK ((resolution_status = 'resolved' AND target_record_id IS NOT NULL AND reason IS NULL) OR
         (resolution_status = 'orphan' AND target_record_id IS NULL AND reason IS NOT NULL)),
  UNIQUE (source_record_id, field_name, ordinal)
);

CREATE INDEX legacy_references_target_idx ON qwatch_core.legacy_references(target_table, target_legacy_id);

CREATE TABLE qwatch_core.legacy_pointer_bindings (
  binding_id text PRIMARY KEY,
  import_batch_id text NOT NULL REFERENCES qwatch_core.legacy_import_batches(import_batch_id),
  source_record_id text NOT NULL REFERENCES qwatch_core.legacy_records(native_record_id),
  field_name text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  value jsonb NOT NULL,
  target_record_id text REFERENCES qwatch_core.legacy_records(native_record_id),
  resolution_status text NOT NULL CHECK (resolution_status IN ('resolved', 'orphan')),
  UNIQUE (source_record_id, field_name, ordinal)
);

CREATE TRIGGER legacy_import_batches_immutable BEFORE UPDATE OR DELETE ON qwatch_core.legacy_import_batches
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER legacy_records_immutable BEFORE UPDATE OR DELETE ON qwatch_core.legacy_records
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER legacy_references_immutable BEFORE UPDATE OR DELETE ON qwatch_core.legacy_references
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER legacy_pointer_bindings_immutable BEFORE UPDATE OR DELETE ON qwatch_core.legacy_pointer_bindings
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
