#!/bin/sh
set -eu

DATA_DIR="${DATA_DIR:-/data}"

mkdir -p "$DATA_DIR/db" "$DATA_DIR/uploads"

# Fly volumes are mounted root:root. Keep the data directory writable for the
# process that will own the embedded database and uploads.
if [ "$(id -u)" = "0" ]; then
  chmod 755 "$DATA_DIR" "$DATA_DIR/db" "$DATA_DIR/uploads" || true
fi

if [ ! -w "$DATA_DIR" ] || [ ! -w "$DATA_DIR/db" ] || [ ! -w "$DATA_DIR/uploads" ]; then
  echo "DATA_DIR $DATA_DIR is not writable by uid $(id -u)" >&2
  exit 1
fi

exec "$@"
