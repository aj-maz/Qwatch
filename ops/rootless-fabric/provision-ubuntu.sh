#!/bin/sh
set -eu

if [ "${1:-}" = "--print-plan" ]; then
  printf '%s\n' \
    'create qwatch-core and qwatch-fabric system users' \
    'assign non-overlapping subordinate uid/gid ranges' \
    'remove qwatch-fabric from the host docker group' \
    'install separate rootless Docker user services and data roots' \
    'apply qwatch-fabric.slice CPU, memory, task, and disk policy' \
    'restrict Fabric-published ports at the host firewall' \
    'validate sockets, roots, mounts, credentials, and reserves'
  exit 0
fi

if [ "$(id -u)" -ne 0 ]; then
  printf '%s\n' 'Run as root on the target Ubuntu/systemd host, or use --print-plan.' >&2
  exit 1
fi

for command in useradd usermod gpasswd getent grep loginctl runuser install systemctl dockerd-rootless-setuptool.sh; do
  command -v "$command" >/dev/null 2>&1 || { printf 'Missing required command: %s\n' "$command" >&2; exit 1; }
done

ensure_user() {
  id "$1" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$1"
}

ensure_user qwatch-core
ensure_user qwatch-fabric

ensure_subordinate_range() {
  account="$1"
  kind="$2"
  start="$3"
  end="$4"
  count="$((end - start + 1))"
  file="/etc/sub$kind"
  option="--add-sub${kind}s"
  if grep -qx "$account:$start:$count" "$file"; then return; fi
  if grep -q "^$account:" "$file"; then
    printf 'Refusing to replace existing %s ranges for %s; reconcile them manually.\n' "$kind" "$account" >&2
    exit 1
  fi
  usermod "$option" "$start-$end" "$account"
}

ensure_subordinate_range qwatch-core uid 100000 165535
ensure_subordinate_range qwatch-core gid 100000 165535
ensure_subordinate_range qwatch-fabric uid 165536 231071
ensure_subordinate_range qwatch-fabric gid 165536 231071
gpasswd -d qwatch-fabric docker >/dev/null 2>&1 || true
loginctl enable-linger qwatch-core
loginctl enable-linger qwatch-fabric

install -d -o qwatch-core -g qwatch-core -m 0700 /srv/qwatch/core/docker
install -d -o qwatch-fabric -g qwatch-fabric -m 0700 /srv/qwatch/fabric/docker

configure_data_root() {
  account="$1"
  data_root="$2"
  home_dir="$(getent passwd "$account" | cut -d: -f6)"
  install -d -o "$account" -g "$account" -m 0700 "$home_dir/.config/docker"
  temporary="$(mktemp)"
  printf '{\n  "data-root": "%s"\n}\n' "$data_root" > "$temporary"
  install -o "$account" -g "$account" -m 0600 "$temporary" "$home_dir/.config/docker/daemon.json"
  rm -f "$temporary"
}

configure_data_root qwatch-core /srv/qwatch/core/docker
configure_data_root qwatch-fabric /srv/qwatch/fabric/docker

for account in qwatch-core qwatch-fabric; do
  uid="$(id -u "$account")"
  runuser -u "$account" -- env XDG_RUNTIME_DIR="/run/user/$uid" dockerd-rootless-setuptool.sh install
done

fabric_uid="$(id -u qwatch-fabric)"
systemctl set-property "user-$fabric_uid.slice" CPUQuota=400% MemoryMax=8G TasksMax=4096
for account in qwatch-core qwatch-fabric; do
  systemctl --machine="$account@" --user restart docker.service
done
printf '%s\n' 'Rootless users, isolated data roots, daemons, and the Fabric user slice are installed. Apply the site-specific firewall and disk-reserve policy, reboot, capture an isolation snapshot, and run validate-isolation.mjs before activation.'
