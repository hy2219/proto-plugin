#!/usr/bin/env bash
if [ -z "${PROTO_LOGIN:-}" ] && ! shopt -q login_shell; then
  PROTO_LOGIN=1 exec bash -l "$(cd "$(dirname "$0")" && pwd)/$(basename "$0")" "$@"
fi
creation_log="${PROTO_CREATION_LOG:-/workspaces/.codespaces/.persistedshare/creation.log}"
setting_up() { [ -f "$creation_log" ] && awk '/Configuration starting|Running the postCreateCommand/ {r = NR} /Finished configuring codespace/ {f = NR} END {exit !(r > f)}' "$creation_log"; }
if setting_up; then
  echo "the Codespace is still running its setup from .devcontainer/: waiting for it (up to ${PROTO_SETUP_WAIT:-900}s)" >&2
  waited=0
  while setting_up && [ "$waited" -lt "${PROTO_SETUP_WAIT:-900}" ]; do sleep 5; waited=$((waited + 5)); done
fi
command -v node > /dev/null || { echo "no node in this Codespace: its setup from .devcontainer/ failed; read the end of $creation_log, fix .devcontainer/ and rebuild" >&2; exit 6; }
exec node "$(dirname "$0")/codespace.mjs" "$@"
