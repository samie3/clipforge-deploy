#!/bin/bash
# Runs on every codespace start: brings ClipForge + Kokoro up and makes port 3000 public.
cd /workspaces/clipforge-deploy
for i in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 2; done
docker image inspect cf >/dev/null 2>&1 || { docker build -t cf . && docker builder prune -af; }
if ! docker ps -a --format '{{.Names}}' | grep -qx kokoro; then
  docker run -d --name kokoro --restart always -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
else docker start kokoro >/dev/null 2>&1; fi
./run.sh
for i in $(seq 1 60); do code=$(curl -s -o /dev/null -w '%{http_code}' localhost:3000); [ "$code" = 307 -o "$code" = 200 ] && break; sleep 3; done
# port must be public; retry because the forwarder may not be ready yet
for i in $(seq 1 20); do gh codespace ports visibility 3000:public -c "$CODESPACE_NAME" && break; sleep 6; done
echo "ClipForge ready at https://${CODESPACE_NAME}-3000.app.github.dev"
