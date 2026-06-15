#!/usr/bin/env bash
#
# start.sh — launch exxk sanctum
#
# Ensures dependencies are installed and a .env exists, then starts the server.
# Usage:
#   ./start.sh          # production-style start (node server.js)
#   ./start.sh dev      # auto-reload via nodemon

set -euo pipefail

cd "$(dirname "$0")"

# --- Ensure an .env exists ---
if [ ! -f .env ]; then
  echo "→ no .env found; copying from .env.example"
  cp .env.example .env
  echo "  edit .env to set AUTH_TOKEN before writing posts"
fi

# --- Ensure dependencies are installed ---
if [ ! -d node_modules ]; then
  echo "→ installing dependencies"
  npm install
fi

# --- Ensure MongoDB is reachable (start a local instance if needed) ---
MONGODB_URI="$(grep -E '^MONGODB_URI=' .env | head -n1 | cut -d= -f2- | tr -d '"'\''' || true)"
MONGODB_URI="${MONGODB_URI:-mongodb://localhost:27017/sanctum}"

is_mongo_up() {
  mongosh "$MONGODB_URI" --quiet --eval 'db.runCommand({ ping: 1 })' >/dev/null 2>&1
}

# Only auto-start when the URI points at this machine (don't touch remote/Atlas).
case "$MONGODB_URI" in
  *@*|*mongodb+srv*) IS_LOCAL=0 ;;
  *localhost*|*127.0.0.1*) IS_LOCAL=1 ;;
  *) IS_LOCAL=0 ;;
esac

if is_mongo_up; then
  echo "→ MongoDB reachable"
elif [ "$IS_LOCAL" = "1" ] && command -v mongod >/dev/null 2>&1; then
  PORT_NUM="$(echo "$MONGODB_URI" | sed -nE 's#.*://[^/]*:([0-9]+).*#\1#p')"
  PORT_NUM="${PORT_NUM:-27017}"
  echo "→ starting local mongod on port $PORT_NUM (data: .mongo-data)"
  mkdir -p .mongo-data
  mongod --dbpath .mongo-data --port "$PORT_NUM" --fork --logpath .mongo-data/mongod.log >/dev/null
  for _ in $(seq 1 30); do
    is_mongo_up && break
    sleep 0.5
  done
  is_mongo_up && echo "  mongod ready" || { echo "  mongod failed to start — see .mongo-data/mongod.log"; exit 1; }
else
  echo "✗ MongoDB not reachable at $MONGODB_URI and not a local instance to start" >&2
  echo "  start your database or fix MONGODB_URI in .env" >&2
  exit 1
fi

# --- Start ---
if [ "${1:-}" = "dev" ]; then
  echo "→ starting in dev mode (nodemon)"
  exec npm run dev
else
  echo "→ starting sanctum"
  exec npm start
fi
