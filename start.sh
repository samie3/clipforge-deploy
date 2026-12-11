#!/bin/sh
node /app/rotator.mjs &
exec node /app/server.js
