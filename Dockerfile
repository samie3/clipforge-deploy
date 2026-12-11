FROM ghcr.io/xixihhhh/clipforge:latest
USER root
WORKDIR /app
# Arabic glyphs for burned-in captions (libass falls back to system fonts)
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core && rm -rf /var/lib/apt/lists/* && fc-cache -f || true
# TikTok/Reels caption sizing: bigger karaoke words, raised above the bottom UI (patches the built server code; no-op if not found)
RUN find /app/.next/server -name '*.js' -print0 | xargs -0 perl -0pi -e 's/fontSize:46,primaryColour:"&H0000F0FF"/fontSize:92,primaryColour:"&H0000F0FF"/g; s/(playResY:1920,marginV:)240/${1}520/g' && (grep -rl 'fontSize:92,primaryColour' /app/.next/server >/dev/null && echo "karaoke size patched" || echo "karaoke size pattern not found")
# TikTok/Reels look at render time: blurred full-bleed fill instead of black bars, 2-3 word pop-in captions
COPY ffmpeg-social.mjs /app/ffmpeg-social.mjs
RUN ln -sf "$(command -v ffmpeg)" /usr/local/bin/ffmpeg-real && printf '#!/bin/sh\nexec node /app/ffmpeg-social.mjs "$@"\n' > /app/ffmpeg-social.sh && chmod +x /app/ffmpeg-social.sh && /app/ffmpeg-social.sh -version | head -1
ENV REAL_FFMPEG=/usr/local/bin/ffmpeg-real FFMPEG_PATH=/app/ffmpeg-social.sh
COPY rotator.mjs authgate.mjs start.sh /app/
RUN chmod +x /app/start.sh && mkdir -p /tmp/clipforge && chmod -R 777 /tmp/clipforge /app
# HF Spaces run as uid 1000 with no persistent /data on the free tier
ENV APP_DATA_DIR=/tmp/clipforge PORT=3000 HOSTNAME=0.0.0.0 ROTATOR_PORT=8787
# Keyless free fallback (1 reply / 45s per IP), no sign-up needed
ENV ROTATE_GROQ_FALLBACK="zai:glm-4.5-flash,openrouter:openai/gpt-oss-120b:free,pollinations:openai-fast"
ENV ROTATE_POLLINATIONS_UPSTREAM=https://gen.pollinations.ai/v1 ROTATE_POLLINATIONS_KEYS=none
USER 1000
EXPOSE 3000
CMD ["/app/start.sh"]
