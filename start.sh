#!/bin/sh
node /app/rotator.mjs &
node /app/authgate.mjs &
PORT=3001 HOSTNAME=127.0.0.1 exec node /app/server.js
