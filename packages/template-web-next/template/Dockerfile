# The build: the dependencies and the sources, compiled into machine code by Bun (npm run package:exe): dist/{$APP_ID}
# holds the executable and what it loads
FROM node:22-alpine AS build
WORKDIR /project
COPY . .
RUN npm ci --no-audit --no-fund && npm run package:exe

# The image: the executable, without Node.js, run by an unprivileged user; it needs the C++ library of the system
FROM alpine:3
RUN apk add --no-cache libstdc++ && adduser -D -H app
ENV NODE_ENV=production PORT=8080
COPY --from=build --chown=app:app /project/dist/{$APP_ID} /app
WORKDIR /app
USER app
EXPOSE 8080
# Whether the process answers: the dependencies (database, message broker) are not part of it, the service stays up
# while they recover
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/health" || exit 1
CMD ["/app/{$APP_ID}"]
