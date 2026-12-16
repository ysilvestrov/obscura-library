#!/usr/bin/env bash
# Fixed control helper: restart and stop only. No data reset: rollback keeps library.db and files.
set -euo pipefail
[[ $# == 1 ]] || exit 64
case "$1" in
  restart) exec /usr/bin/systemctl restart obscura-library.service ;;
  stop) exec /usr/bin/systemctl stop obscura-library.service ;;
  *) exit 64 ;;
esac
