#!/usr/bin/env bash
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != "true" ]]; then
  echo "This smoke test recreates its own disposable database on a GitHub-hosted runner." >&2
  exit 1
fi

cp .env.example .env
set -a
source ./.env
set +a

compose=(docker compose --project-name "nexus-ci-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}")
api_log="${RUNNER_TEMP}/nexus-api.log"
api_pid=""

cleanup() {
  local status=$?
  if (( status != 0 )); then
    if [[ -f "$api_log" ]]; then
      cat "$api_log" >&2
    fi
    "${compose[@]}" logs --tail 50 db >&2 || true
  fi
  if [[ -n "$api_pid" ]]; then
    kill "$api_pid" 2>/dev/null || true
  fi
  "${compose[@]}" down --volumes || true
}
trap cleanup EXIT

query_as() {
  local role=$1 password_variable=$2
  shift 2
  "${compose[@]}" exec -T db bash -c '
    role=$1
    password_variable=$2
    shift 2
    PGPASSWORD=${!password_variable} exec psql -X -w -h 127.0.0.1 -U "$role" -d nexus -Atqv ON_ERROR_STOP=1 "$@"
  ' bash "$role" "$password_variable" "$@"
}

assert_value() {
  local expected=$1 actual=$2 explanation=$3
  if [[ "$expected" != "$actual" ]]; then
    printf '%s\n' "$explanation" >&2
    exit 1
  fi
}

"${compose[@]}" up -d --wait --wait-timeout 90 db
assert_value "180007" \
  "$(query_as nexus_app NEXUS_DB_APP_PASSWORD -c 'SHOW server_version_num')" \
  "The application role did not connect to the expected PostgreSQL version."

app_has_expected_access=$(query_as nexus_app NEXUS_DB_APP_PASSWORD <<'SQL'
SELECT NOT rolsuper
   AND NOT rolcreatedb
   AND NOT rolcreaterole
   AND NOT rolreplication
   AND NOT rolbypassrls
   AND NOT pg_has_role('nexus_migrator', 'MEMBER')
   AND has_schema_privilege('public', 'USAGE')
   AND NOT has_schema_privilege('public', 'CREATE')
   AND NOT has_database_privilege(current_database(), 'CREATE')
   AND NOT has_database_privilege(current_database(), 'TEMP')
   AND NOT has_database_privilege('postgres', 'CONNECT')
FROM pg_roles
WHERE rolname = current_user;
SQL
)
assert_value "t" "$app_has_expected_access" "The application role exceeds its intended scope."

pnpm db:migrate

query_as nexus_migrator NEXUS_DB_MIGRATOR_PASSWORD <<'SQL'
CREATE TABLE public.nexus_ci_probe (marker integer PRIMARY KEY);
INSERT INTO public.nexus_ci_probe VALUES (42);
GRANT SELECT ON public.nexus_ci_probe TO nexus_app;
SQL

pnpm --filter @nexus/api start > "$api_log" 2>&1 &
api_pid=$!

node infrastructure/docker/check-health.mjs ready
"${compose[@]}" stop db
node infrastructure/docker/check-health.mjs unavailable
"${compose[@]}" up -d --wait --wait-timeout 90 --force-recreate db
node infrastructure/docker/check-health.mjs ready

assert_value "42" \
  "$(query_as nexus_app NEXUS_DB_APP_PASSWORD -c 'SELECT marker FROM public.nexus_ci_probe')" \
  "The marker did not persist across PostgreSQL container recreation."
echo "PostgreSQL role isolation and volume persistence verified"

NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:identity
NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:rbac
NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:inventory
NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:purchases
NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:work-orders
NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:maintenance
NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:documents
NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:production
NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:operations
NEXUS_IDENTITY_TEST_DB=disposable node infrastructure/docker/check-runtime.mjs
NEXUS_IDENTITY_TEST_DB=disposable pnpm --filter @nexus/api test:rls

pnpm exec playwright install --only-shell chromium
NEXUS_IDENTITY_TEST_DB=disposable pnpm test:e2e
query_as nexus_migrator NEXUS_DB_MIGRATOR_PASSWORD < infrastructure/docker/verify-recovery.sql > /dev/null
query_as nexus_migrator NEXUS_DB_MIGRATOR_PASSWORD < infrastructure/docker/verify-maintenance.sql > /dev/null
query_as nexus_migrator NEXUS_DB_MIGRATOR_PASSWORD < infrastructure/docker/verify-documents.sql > /dev/null
query_as nexus_migrator NEXUS_DB_MIGRATOR_PASSWORD < infrastructure/docker/verify-production.sql > /dev/null
query_as nexus_migrator NEXUS_DB_MIGRATOR_PASSWORD < infrastructure/docker/verify-operations.sql > /dev/null
echo "PostgreSQL inventory, work order audit, scheduling and inbox reconciled"
