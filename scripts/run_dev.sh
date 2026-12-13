#!/bin/bash
set -euo pipefail

# Runs the demo's dev server in a container of Dockerfile.dev, the devcontainer's
# environment, at http://localhost:5173, or on $PORT: it installs the packages, then
# starts `bananacms dev`. With arguments, it runs them instead, like
# `scripts/run_dev.sh bash` for a shell.
#
# The repo is mounted at /workspace, so the server takes up edits, and uses
# demo/.env and demo/private as one run on the host does. Its node_modules, where
# npm puts every package, is a volume of its own, named after the repo's folder:
# Linux's builds, which would break the host's, kept from one run to the next, so
# that a run installs only what's changed. The workspaces' node_modules hold only
# Vite's cache, which the container shares with the host.
# ALLOWED_HOSTS, when it's set, goes through to the server.

cd "$(dirname "$0")/.."

name="$(basename "$PWD")-dev"
port="${PORT:-5173}"

# with no context: there's nothing to copy in
docker build --tag "$name" - < Dockerfile.dev

# a terminal, for Ctrl+C and a shell, when there's one
tty_args=()
if [ -t 0 ] && [ -t 1 ]; then
  tty_args=(--interactive --tty)
fi

docker run --rm --init ${tty_args[@]+"${tty_args[@]}"} \
  --name "$name" \
  --publish "$port:5173" \
  --env ALLOWED_HOSTS \
  --mount "type=bind,source=$PWD,target=/workspace" \
  --mount "type=volume,source=${name}_node_modules,target=/workspace/node_modules" \
  "$name" "$@"
