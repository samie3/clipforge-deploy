FROM ghcr.io/xixihhhh/clipforge:latest
USER root
WORKDIR /app
# Arabic glyphs for burned-in captions (libass falls back to system fonts)
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core && rm -rf /var/lib/apt/lists/* && fc-cache -f || true
COPY rotator.mjs authgate.mjs start.sh /app/
RUN chmod +x /app/start.sh && mkdir -p /tmp/clipforge && chmod -R 777 /tmp/clipforge /app
# HF Spaces run as uid 1000 with no persistent /data on the free tier
ENV APP_DATA_DIR=/tmp/clipforge PORT=3000 HOSTNAME=0.0.0.0 ROTATOR_PORT=8787
# Keyless free fallback (1 reply / 45s per IP), no sign-up needed
ENV ROTATE_POLLINATIONS_UPSTREAM=https://gen.pollinations.ai/v1 ROTATE_POLLINATIONS_KEYS=none
USER 1000
EXPOSE 3000
CMD ["/app/start.sh"]
