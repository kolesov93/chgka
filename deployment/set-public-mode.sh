#!/bin/sh
set -eu

# Host deployment operation, not a container/application configuration change.
# Run with sudo; never obtain sudo through the Docker socket.
case "${1:-}" in
    demo-only) config_name=chgka-demo-only-location.conf ;;
    full) config_name=chgka-location.conf ;;
    *) printf 'Usage: sudo sh %s demo-only|full\n' "$0" >&2; exit 2 ;;
esac

if [ "$(id -u)" -ne 0 ]; then
    printf 'Run this script with sudo in your own terminal.\n' >&2
    exit 1
fi

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
source_config="$script_dir/nginx/$config_name"
target=/etc/nginx/snippets/chgka-location.conf
backup_dir=/var/backups/chgka-nginx

test -f "$source_config"
test -f "$target"
test ! -L "$target"
nginx -t

install -d -m 0700 "$backup_dir"
backup=$(mktemp "$backup_dir/chgka-location.XXXXXXXX.conf")
install -m 0600 "$target" "$backup"

restore_on_failure() {
    status=$?
    if [ "$status" -ne 0 ]; then
        printf 'Activation failed; restoring %s\n' "$backup" >&2
        install -m 0644 "$backup" "$target"
        nginx -t && systemctl reload nginx
    fi
    exit "$status"
}
trap restore_on_failure EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

install -m 0644 "$source_config" "$target"
nginx -t
systemctl reload nginx
trap - EXIT INT TERM
printf 'Public mode: %s\nBackup: %s\n' "$1" "$backup"
