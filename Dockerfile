# The map's Node/Express API as one container, built with `npm run build`
# and started like `npm start`. Used by deploy/selfhost/docker-compose.dci.yml.
#
#   docker build -t dci-map-api .
#   docker run --rm -p 3000:3000 --env-file .env.local dci-map-api
#
# The first two stages use the full image, which has the build tools an
# optional native package (bufferutil) may need. All three share Debian bookworm.

FROM node:22-bookworm AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
# Without HOST the server listens on localhost, unreachable from outside the container.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require('net').connect(3000,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"
CMD ["node", "dist/index.cjs"]
