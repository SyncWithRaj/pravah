.PHONY: help start dev dev-community stop restart ui seed migrate logs logs-core logs-edge clean build build-all build\:all lint format deploy-core deploy-edge


# Default target
help:
	@echo "=========================================================="
	@echo "Pravah CDN - Development & Operations Command Center"
	@echo "=========================================================="
	@echo "Local Development:"
	@echo "  make start        - One-shot bootstrap: deps, env, docker, migrations, seed & health check"
	@echo "  make dev          - Start all local containers (Core, Edge, PLG Observability)"
	@echo "  make dev-community - Persist the local Community broker choice and start the stack"
	@echo "  make stop         - Stop all running containers"
	@echo "  make restart      - Restart all running containers"
	@echo "  make ui           - Launch Pravah dashboard (http://localhost:8080)"
	@echo "  make seed         - Seed deterministic Edge nodes & admin in PostgreSQL"
	@echo "  make migrate      - Run Prisma database migrations"
	@echo "  make clean        - Stop containers and purge all database & cache volumes"
	@echo ""
	@echo "Monitoring & Logs:"
	@echo "  make logs         - Stream real-time logs from all running containers"
	@echo "  make logs-core    - Stream real-time logs from Core Control Plane"
	@echo "  make logs-edge    - Stream real-time logs from Edge Node"
	@echo "  make test-live    - Exercise the local CDN with your video, image and text"
	@echo "  make test-sizes   - Check size boundaries (optional SIZE_GROUP=20)"
	@echo "  make test-all-live - Run the size and media suites"
	@echo ""
	@echo "Code Quality:"
	@echo "  make build        - Compile all TypeScript packages in monorepo"
	@echo "  make build-all    - Format, lint, and build all packages (Full CI verification)"
	@echo "  make lint         - Run ESLint checks"
	@echo "  make format       - Run Prettier formatter"
	@echo ""
	@echo "Production AWS Deployment:"
	@echo "  make deploy-core  - Deploy Central Core Stack on AWS Mumbai EC2"
	@echo "  make deploy-edge  - Deploy Edge Node Stack on AWS Edge EC2"
	@echo "=========================================================="

start:
	bash scripts/start-local.sh

dev:
	docker compose up -d --build

dev-community:
	bash scripts/dev/select-community-broker.sh
	docker compose up -d --pull never

stop:
	docker compose down

restart:
	docker compose restart

ui:
	pnpm --filter dashboard dev

seed:
	pnpm --filter core exec prisma db push
	pnpm --filter core exec prisma db seed

migrate:
	pnpm --filter core exec prisma migrate dev

logs:
	docker compose logs -f

logs-core:
	docker compose logs -f core-app

logs-edge:
	docker compose logs -f edge-app

clean:
	docker compose down -v

build:
	pnpm -r build

build-all:
	pnpm run build:all

build\:all:
	pnpm run build:all

lint:
	pnpm run lint

format:
	pnpm run format

deploy-core:
	bash infra/docker/deploy-core.sh

deploy-edge:
	bash infra/docker/deploy-edge.sh

.PHONY: test-fixtures test-live test-sizes test-all-live
test-fixtures:
	node scripts/dev/live/fixtures.mjs

test-live:
	bash scripts/dev/live.sh media

test-sizes: test-fixtures
	bash scripts/dev/live.sh sizes

test-all-live: test-fixtures
	bash scripts/dev/live.sh all
