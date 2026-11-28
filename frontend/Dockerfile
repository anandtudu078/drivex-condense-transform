# ---- build stage ----------------------------------------------------------
FROM node:20-alpine AS build

WORKDIR /app

# Install deps first so the layer caches across source-only changes.
COPY package.json package-lock.json* ./
RUN npm ci || npm install

COPY tsconfig.json tsconfig.node.json vite.config.ts index.html ./
COPY src ./src

# Vite inlines VITE_* at build time; pass through as build args.
ARG VITE_API_BASE=""
ARG VITE_WS_PATH="/ws/telemetry"
ENV VITE_API_BASE=$VITE_API_BASE
ENV VITE_WS_PATH=$VITE_WS_PATH

RUN npm run build

# ---- runtime stage --------------------------------------------------------
FROM nginx:1.27-alpine AS runtime

# SPA-aware config with /api and /ws proxied to the backend service.
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
