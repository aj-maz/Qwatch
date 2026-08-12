CREATE TABLE qwatch_core.fabric_deployments (
  deployment_id text PRIMARY KEY,
  world_revision_id text NOT NULL REFERENCES qwatch_core.world_revisions(world_revision_id),
  project_name text NOT NULL,
  manifest_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  manifest_hash text NOT NULL CHECK (manifest_hash ~ '^[0-9a-f]{64}$'),
  declared_at timestamptz NOT NULL,
  UNIQUE (world_revision_id, project_name)
);

CREATE TABLE qwatch_core.fabric_image_archives (
  image_archive_id text PRIMARY KEY,
  deployment_id text NOT NULL REFERENCES qwatch_core.fabric_deployments(deployment_id),
  image_reference text NOT NULL,
  daemon_image_id text,
  archive_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  archive_hash text NOT NULL CHECK (archive_hash ~ '^[0-9a-f]{64}$'),
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  captured_at timestamptz NOT NULL,
  UNIQUE (deployment_id, image_reference)
);

CREATE TABLE qwatch_core.fabric_volumes (
  volume_id text PRIMARY KEY,
  deployment_id text NOT NULL REFERENCES qwatch_core.fabric_deployments(deployment_id),
  dataset_id text NOT NULL,
  qualified_name text NOT NULL,
  mount_target text NOT NULL,
  helper_image text NOT NULL,
  snapshot_method text NOT NULL CHECK (snapshot_method = 'docker-volume-tar-v1'),
  registered_at timestamptz NOT NULL,
  UNIQUE (deployment_id, qualified_name)
);

CREATE TABLE qwatch_core.fabric_snapshots (
  snapshot_id text PRIMARY KEY,
  volume_id text NOT NULL REFERENCES qwatch_core.fabric_volumes(volume_id),
  archive_object_id text NOT NULL REFERENCES qwatch_core.objects(object_id),
  byte_hash text NOT NULL CHECK (byte_hash ~ '^[0-9a-f]{64}$'),
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  source_watermark text,
  captured_at timestamptz NOT NULL,
  UNIQUE (volume_id, captured_at)
);

CREATE INDEX fabric_images_deployment_idx ON qwatch_core.fabric_image_archives(deployment_id, captured_at);
CREATE INDEX fabric_volumes_deployment_idx ON qwatch_core.fabric_volumes(deployment_id, registered_at);
CREATE INDEX fabric_snapshots_volume_idx ON qwatch_core.fabric_snapshots(volume_id, captured_at DESC);

CREATE TRIGGER fabric_deployments_immutable BEFORE UPDATE OR DELETE ON qwatch_core.fabric_deployments
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER fabric_image_archives_immutable BEFORE UPDATE OR DELETE ON qwatch_core.fabric_image_archives
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER fabric_volumes_immutable BEFORE UPDATE OR DELETE ON qwatch_core.fabric_volumes
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
CREATE TRIGGER fabric_snapshots_immutable BEFORE UPDATE OR DELETE ON qwatch_core.fabric_snapshots
FOR EACH ROW EXECUTE FUNCTION qwatch_core.reject_immutable_change();
