FROM node:22-alpine AS base
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ .


FROM base AS dev
EXPOSE 3000
CMD ["npm", "run", "dev"]


FROM base AS build
RUN npm run build


# Serves the built files and forwards /api and /tiles. Runs as an unprivileged user.
FROM nginxinc/nginx-unprivileged:1.28-alpine AS prod
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
