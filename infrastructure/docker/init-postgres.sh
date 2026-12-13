#!/usr/bin/env bash

# The image can source non-executable init files. Keep shell options scoped.
(
  set -euo pipefail

  psql -X --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 <<'SQL'
\getenv migrator_password NEXUS_DB_MIGRATOR_PASSWORD
\getenv app_password NEXUS_DB_APP_PASSWORD

BEGIN;

CREATE ROLE nexus_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE nexus_app LOGIN PASSWORD :'app_password';

REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
REVOKE ALL ON DATABASE nexus FROM PUBLIC;
GRANT CONNECT ON DATABASE nexus TO nexus_migrator, nexus_app;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO nexus_migrator;
GRANT USAGE ON SCHEMA public TO nexus_app;

COMMIT;
SQL
)
