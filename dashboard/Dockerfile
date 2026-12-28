FROM node:22-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@10
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY dashboard/package.json dashboard/
RUN pnpm --filter dashboard install --frozen-lockfile --ignore-scripts
COPY dashboard/ dashboard/
ARG VITE_CORE_API_URL
ARG VITE_ENVIRONMENT
RUN pnpm --filter dashboard build

FROM nginx:alpine
COPY dashboard/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dashboard/dist/ /usr/share/nginx/html/
RUN nginx -t
EXPOSE 80
