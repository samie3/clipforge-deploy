#!/bin/sh
docker rm -f cf 2>/dev/null
mkdir -p /workspaces/cfdata && chmod 777 /workspaces/cfdata
docker run -d --name cf --restart always --network host -e PORT=3000 -v /workspaces/cfdata:/tmp/clipforge $(env | grep -E '^(ROTATE_|PEXELS_API_KEY|PIXABAY_API_KEY|JAMENDO_CLIENT_ID|FREESOUND_API_KEY|COVERR_API_KEY)' | cut -d= -f1 | sed 's/^/-e /') cf
gh codespace ports visibility 3000:public -c $CODESPACE_NAME
