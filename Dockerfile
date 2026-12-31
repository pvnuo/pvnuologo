FROM node:24-trixie-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --chown=node:node package.json server.js ./
COPY --chown=node:node archive.js media.js png.js ./lib/
COPY --chown=node:node index.html studio.js style.css *.ttf *.webp *.svg *.png *.mp4 ./public/
COPY --chown=node:node dm-sans.txt lucide.txt manrope.txt ./licenses/

ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000

USER node
EXPOSE 3000

CMD ["node","server.js"]
