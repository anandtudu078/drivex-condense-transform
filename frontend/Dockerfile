# ---- build stage ----------------------------------------------------------
FROM node:20-alpine AS build

WORKDIR /app

# Install deps first so the layer caches across source-only changes.
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.node.json vite.config.ts vitest.config.ts index.html ./
COPY src ./src

# Vite inlines VITE_* at build time; pass through as build args.
ARG VITE_API_BASE=""
ARG VITE_WS_PATH="/ws/telemetry"
ENV VITE_API_BASE=$VITE_API_BASE
ENV VITE_WS_PATH=$VITE_WS_PATH

RUN npm run build

# ---- runtime stage --------------------------------------------------------
FROM nginx:1.27-alpine AS runtime

# The upstream must be resolved at container start, not image build, so the
# config is shipped as a template. The stock entrypoint runs envsubst over
# /etc/nginx/templates/*.template; the filter keeps nginx's own runtime
# variables ($host, $remote_addr, $uri, $http_upgrade) untouched.
ENV BACKEND_UPSTREAM=backend:8000 \
    NGINX_ENVSUBST_FILTER=^BACKEND_UPSTREAM$

COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
