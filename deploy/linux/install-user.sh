#!/usr/bin/env bash
# Aurora kept alive, and kept up to date, WITHOUT root: both as services of the
# account's own systemd (systemctl --user).
#
#   bash deploy/linux/install-user.sh updates     the auto-updater, every ten minutes
#   bash deploy/linux/install-user.sh keeper      the keeper, which runs the server
#   bash deploy/linux/install-user.sh remove      both away again (the server stops with the keeper)
#
# "keeper" only puts the service there and has it start at boot. The server that
# runs now is not touched: stop that one, then `systemctl --user start aurora`
# (docs/operations.md, "From pm2 to systemd").
#
# After a reboot they start by themselves only when the account may "linger":
# `loginctl enable-linger` once (root may have to). This says so when it is not set.
set -eu

DIR=${AURORA_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}
UNITS="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
NODE=${NODE_BIN:-$(command -v node || true)}
sc() { systemctl --user "$@"; }

[ "$(id -u)" != 0 ] || { echo "Run this as the account that owns the Aurora folder, not as root (root: aurora.service)."; exit 1; }
[ -x "$NODE" ] || { echo "node was not found: NODE_BIN=/path/to/node bash $0 $*"; exit 1; }
sc show-environment >/dev/null 2>&1 || { echo "This account has no systemd of its own here (systemctl --user does not answer)."; exit 1; }

# The unit files of the machine's own systemd, made fit for an account's: no User=, this
# folder, this node, and what runs at boot is "default.target" there.
unit() {
  sed -e '/^# *\(EDIT\|Install\)/d' -e '/^User=/d' -e '/^#/d' \
      -e "s|/opt/aurora|$DIR|g" -e "s|^ExecStart=/usr/bin/node|ExecStart=$NODE|" \
      -e "s|^Environment=PATH=|Environment=PATH=$(dirname "$NODE"):|" \
      -e '/network-online.target/d' -e 's/multi-user.target/default.target/' \
      "$DIR/deploy/linux/$1" > "$UNITS/$1"
}

case "${1:-}" in
  updates)
    mkdir -p "$UNITS"
    unit aurora-update.service; unit aurora-update.timer
    sc daemon-reload
    sc enable --now aurora-update.timer
    echo "Updates by themselves: on. What they do: tail -f $DIR/data/auto-update.log"
    ;;
  keeper)
    mkdir -p "$UNITS"
    unit aurora.service
    sc daemon-reload
    sc enable aurora.service
    echo "The keeper is there and starts at boot. Not started now."
    ;;
  remove)
    sc disable --now aurora-update.timer aurora.service 2>/dev/null || true
    rm -f "$UNITS/aurora.service" "$UNITS/aurora-update.service" "$UNITS/aurora-update.timer"
    sc daemon-reload
    echo "Removed."
    ;;
  *) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac

if [ "${1:-}" != remove ] && [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" != yes ]; then
  echo "NOTE: they stop when you sign out, and do not start at boot, until: sudo loginctl enable-linger $(id -un)"
fi
