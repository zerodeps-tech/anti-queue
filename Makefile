include .env
export

COMPOSE  ?= docker compose
FILE     ?= -f docker-compose.yml
API_PORT ?= 8080
RPS      ?= 200
DURATION ?= 10

.PHONY: up-wal up-ingest up-rabbit up-valkey up-all \
        down-wal down-ingest down-rabbit down-valkey down-all \
        load-wal load-ingest load-rabbit load-valkey load-all \
        logs-wal logs-ingest logs-rabbit logs-valkey logs-all \
        export-logs analyze-logs

# ---- UP ----
up-wal:
	@$(COMPOSE) $(FILE) -p wal     --profile wal     up -d postgres-main api-wal     worker-wal     telegraf --remove-orphans

up-ingest:
	@$(COMPOSE) $(FILE) -p ingest  --profile ingest  up -d postgres-main postgres-ingest api-ingest worker-ingest telegraf --remove-orphans

up-rabbit:
	@$(COMPOSE) $(FILE) -p rabbit  --profile rabbit  up -d postgres-main rabbitmq    api-rabbit     worker-rabbit telegraf --remove-orphans

up-valkey:
	@$(COMPOSE) $(FILE) -p valkey  --profile valkey  up -d postgres-main valkey      api-valkey     worker-valkey telegraf --remove-orphans

up-all:
	@$(MAKE) -j 4 up-wal up-ingest up-rabbit up-valkey

# ---- DOWN ----
_down_one:
	@echo ">>> Bringing down $(STACK)"
	@$(COMPOSE) $(FILE) -p $(STACK) down -v --remove-orphans --timeout 10 || true
	@while containers=$$(docker ps -aq --filter "network=$(STACK)_benchnet"); [ -n "$$containers" ]; do \
		echo "Stopping lingering containers on $(STACK)_benchnet: $$containers"; \
		docker stop $$containers >/dev/null 2>&1 || true; \
		docker rm -f $$containers >/dev/null 2>&1 || true; \
		sleep 1; \
	done
	@for i in 1 2 3 4 5; do \
		net_id=$$(docker network ls -q --filter name="^$(STACK)_benchnet$$"); \
		if [ -z "$$net_id" ]; then \
			echo "Network $(STACK)_benchnet already gone"; break; \
		fi; \
		if docker network rm $$net_id >/dev/null 2>&1; then \
			echo "Removed network $(STACK)_benchnet"; break; \
		fi; \
		echo "Waiting for network $(STACK)_benchnet to be free..."; \
		sleep 2; \
	done
	@proj_lc=$$(printf "%s" "$(STACK)" | tr '[:upper:]' '[:lower:]'); \
	for v in vol-logs vol-valkey; do \
		id=$$(docker volume ls -q \
			--filter label=com.docker.compose.project=$$proj_lc \
			--filter label=com.docker.compose.volume=$$v); \
		if [ -n "$$id" ]; then \
			echo "Removing volume $$v for project $$proj_lc: $$id"; \
			docker volume rm -f $$id >/dev/null 2>&1 || true; \
		else \
			echo "No $$v volume found for project $$proj_lc"; \
		fi; \
	done

down-wal:    ; @$(MAKE) _down_one STACK=wal
down-ingest: ; @$(MAKE) _down_one STACK=ingest
down-rabbit: ; @$(MAKE) _down_one STACK=rabbit
down-valkey: ; @$(MAKE) _down_one STACK=valkey

down-all: down-wal down-ingest down-rabbit down-valkey
	@left=$$(docker network ls -q --filter name="_benchnet$$"); \
	if [ -n "$$left" ]; then \
		echo "Removing leftover benchnets: $$left"; \
		docker network rm $$left >/dev/null 2>&1 || true; \
	fi

# ---- LOAD ----
load-wal:
	@$(COMPOSE) $(FILE) -p wal    --profile wal --profile load    run --rm -e TARGET=http://api:$(API_PORT)/tasks -e RPS=$(RPS) -e DURATION=$(DURATION) loadgen
load-ingest:
	@$(COMPOSE) $(FILE) -p ingest --profile ingest --profile load run --rm -e TARGET=http://api:$(API_PORT)/tasks -e RPS=$(RPS) -e DURATION=$(DURATION) loadgen
load-rabbit:
	@$(COMPOSE) $(FILE) -p rabbit --profile rabbit --profile load run --rm -e TARGET=http://api:$(API_PORT)/tasks -e RPS=$(RPS) -e DURATION=$(DURATION) loadgen
load-valkey:
	@$(COMPOSE) $(FILE) -p valkey --profile valkey --profile load run --rm -e TARGET=http://api:$(API_PORT)/tasks -e RPS=$(RPS) -e DURATION=$(DURATION) loadgen

load-all:
	@$(MAKE) -j 4 load-wal load-ingest load-rabbit load-valkey

# ---- LOGS ----
logs-wal:
	@$(COMPOSE) $(FILE) -p wal    logs -f --tail=200
logs-ingest:
	@$(COMPOSE) $(FILE) -p ingest logs -f --tail=200
logs-rabbit:
	@$(COMPOSE) $(FILE) -p rabbit logs -f --tail=200
logs-valkey:
	@$(COMPOSE) $(FILE) -p valkey logs -f --tail=200

logs-all:
	@$(MAKE) -j 4 logs-wal logs-ingest logs-rabbit logs-valkey

# ---- EXPORT / ANALYZE ----
export-logs:
	@scripts/export-logs.sh $(RUN)

analyze-logs:
	@node utils/analyze-logs.mjs artifacts/$(RUN)
