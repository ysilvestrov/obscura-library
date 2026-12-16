#!/usr/bin/env bash
# Installs reviewed infrastructure; never activates a unit or changes the tunnel.
set -euo pipefail
mode=${1:---dry-run}
[[ $# -le 1 && ( "$mode" == --apply || "$mode" == --dry-run ) ]] || exit 64
base=$(cd -- "${BASH_SOURCE[0]%/*}/.." && pwd)
if [[ "$mode" == --dry-run ]]; then
  printf '%s\n' \
    'Create independent nologin accounts: obscura-library, obscura-library-deploy.' \
    'Runtime writable: /var/lib/obscura-library (0700), /var/lib/obscura-library/files (0700).' \
    'Deploy writable: /opt/obscura-library/{staging,releases,current}, /var/lib/obscura-library-deploy/{state,lock}.' \
    'Root-owned: /etc/obscura-library, /usr/local/lib/obscura-library,' \
    ' /usr/local/sbin/obscura-library-control, /etc/sudoers.d/obscura-library,' \
    ' /etc/systemd/system/obscura-library{.service,-deploy.service,-deploy.timer}.' \
    'Preserve existing environment files. New templates require operator edits.' \
    'No unit start/enable, no route, no bot changes, no build/npm install.'
  exit 0
fi
[[ $EUID == 0 ]] || { echo 'Operator root required for --apply' >&2; exit 1; }
[[ $(/usr/bin/node -p 'process.versions.node.split(".")[0]') == 24 ]] || exit 1
/usr/bin/python3 -c 'import sys; assert sys.version_info >= (3,12)'
for parent in /opt /var/lib /etc /usr/local/lib /usr/local/sbin /etc/sudoers.d /etc/systemd/system; do
  [[ -d "$parent" && ! -L "$parent" ]] || { echo 'Unsafe parent' >&2; exit 1; }
done
for account in obscura-library obscura-library-deploy; do
  if ! /usr/bin/id "$account" &>/dev/null; then
    /usr/sbin/useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin "$account"
  else
    [[ $(/usr/bin/getent passwd "$account" | /usr/bin/cut -d: -f7) == /usr/sbin/nologin ]] || exit 1
  fi
done
directory() { [[ ! -L "$1" ]] || exit 1; /usr/bin/install -d -m "$2" -o "$3" -g "$3" "$1"; }
directory /opt/obscura-library 0755 obscura-library-deploy
directory /opt/obscura-library/staging 0700 obscura-library-deploy
directory /opt/obscura-library/releases 0755 obscura-library-deploy
directory /var/lib/obscura-library 0700 obscura-library
directory /var/lib/obscura-library/files 0700 obscura-library
directory /var/lib/obscura-library-deploy 0750 obscura-library-deploy
directory /var/lib/obscura-library-deploy/state 0700 obscura-library-deploy
directory /etc/obscura-library 0700 root
directory /usr/local/lib/obscura-library 0755 root
for name in autodeploy.mjs artifact.mjs observe.mjs run-deploy.mjs safe-extract.py; do
  [[ ! -L "/usr/local/lib/obscura-library/$name" ]] || exit 1
  /usr/bin/install -m 0644 -o root -g root "$base/scripts/$name" "/usr/local/lib/obscura-library/$name"
done
[[ ! -L /usr/local/sbin/obscura-library-control ]] || exit 1
/usr/bin/install -m 0755 -o root -g root "$base/deploy/control-helper.sh" /usr/local/sbin/obscura-library-control
/usr/sbin/visudo -cf "$base/deploy/sudoers"
[[ ! -L /etc/sudoers.d/obscura-library ]] || exit 1
/usr/bin/install -m 0440 -o root -g root "$base/deploy/sudoers" /etc/sudoers.d/obscura-library
for unit in obscura-library.service obscura-library-deploy.service obscura-library-deploy.timer; do
  [[ ! -L "/etc/systemd/system/$unit" ]] || exit 1
  /usr/bin/install -m 0644 -o root -g root "$base/deploy/$unit" "/etc/systemd/system/$unit"
done
for envfile in runtime.env deploy.env; do
  path="/etc/obscura-library/$envfile"
  [[ ! -L "$path" ]] || exit 1
  if [[ ! -e "$path" ]]; then
    /usr/bin/install -m 0600 -o root -g root "$base/deploy/$envfile.example" "$path"
  fi
done
/usr/bin/systemctl daemon-reload
echo 'Prepared only. Edit env files, add the tunnel route, then operator starts first release.'
