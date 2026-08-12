CREATE TABLE qwatch_core.legacy_file_import_batches (
  file_import_batch_id text PRIMARY KEY,
  logical_import_batch_id text REFERENCES qwatch_core.legacy_import_batches(import_batch_id),
  analysis_root_hash text NOT NULL CHECK (analysis_root_hash ~ '^sha256:[0-9a-f]{64}$'),
  workspace_root_hash text NOT NULL CHECK (workspace_root_hash ~ '^sha256:[0-9a-f]{64}$'),
  file_count bigint NOT NULL CHECK (file_count >= 0),
  published_object_count bigint NOT NULL CHECK (published_object_count >= 0),
  mismatch_count bigint NOT NULL CHECK (mismatch_count >= 0),
  missing_count bigint NOT NULL CHECK (missing_count >= 0),
  report_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  imported_at timestamptz NOT NULL
);

CREATE TABLE qwatch_core.legacy_file_bindings (
  binding_id text PRIMARY KEY,
  file_import_batch_id text NOT NULL REFERENCES qwatch_core.legacy_file_import_batches(file_import_batch_id),
  source_kind text NOT NULL CHECK (source_kind IN ('analysis-data', 'repo-work')),
  legacy_path text NOT NULL,
  entry_type text NOT NULL CHECK (entry_type IN ('file', 'symlink', 'missing')),
  classification text NOT NULL,
  object_id text REFERENCES qwatch_core.objects(object_id),
  actual_byte_hash text,
  expected_legacy_hash text,
  size_bytes bigint,
  verification_status text NOT NULL CHECK (verification_status IN ('verified', 'unverified', 'hash_mismatch', 'size_mismatch', 'missing', 'inventory_only')),
  rebuildable boolean NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (file_import_batch_id, source_kind, legacy_path)
);

CREATE INDEX legacy_file_bindings_path_idx ON qwatch_core.legacy_file_bindings(source_kind, legacy_path);

CREATE TABLE qwatch_core.resources (
  resource_id text PRIMARY KEY,
  resource_kind text NOT NULL,
  scope_kind text NOT NULL CHECK (scope_kind IN ('installation', 'dao', 'case', 'run')),
  scope_id text,
  endpoint_fingerprint text NOT NULL,
  sanitized_metadata jsonb NOT NULL,
  secret_object_id text REFERENCES qwatch_core.objects(object_id),
  lifecycle_state text NOT NULL CHECK (lifecycle_state IN ('active', 'staged', 'expired', 'forgotten')),
  source_legacy_record_id text REFERENCES qwatch_core.legacy_records(native_record_id),
  imported_at timestamptz NOT NULL,
  CHECK ((scope_kind = 'installation' AND scope_id IS NULL) OR (scope_kind <> 'installation' AND scope_id IS NOT NULL))
);

CREATE INDEX resources_fingerprint_idx ON qwatch_core.resources(endpoint_fingerprint, lifecycle_state);

CREATE TRIGGER legacy_file_import_batches_immutable BEFORE UPDATE OR DELETE ON qwatch_core.legacy_file_import_batches
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER legacy_file_bindings_immutable BEFORE UPDATE OR DELETE ON qwatch_core.legacy_file_bindings
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER resources_immutable BEFORE UPDATE OR DELETE ON qwatch_core.resources
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
