FROM ghcr.io/xixihhhh/clipforge:latest
USER root
WORKDIR /app
# Arabic glyphs for burned-in captions (libass falls back to system fonts)
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core && rm -rf /var/lib/apt/lists/* && fc-cache -f || true
# TikTok/Reels caption sizing: bigger karaoke words, raised above the bottom UI (patches the built server code; no-op if not found)
RUN find /app/.next/server -name '*.js' -print0 | xargs -0 perl -0pi -e 's/fontSize:46,primaryColour:"&H0000F0FF"/fontSize:86,primaryColour:"&H0000F0FF"/g; s/(playResY:1920,marginV:)240/${1}520/g' && (grep -rl 'fontSize:86,primaryColour' /app/.next/server >/dev/null && echo "karaoke size patched" || echo "karaoke size pattern not found")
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
