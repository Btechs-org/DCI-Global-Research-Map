#!/bin/bash
#
# Quick Supabase connection test.
#
# This used to export a hardcoded URL and anon key for the decommissioned
# kewbaauzvcbnzbjmurws project, which meant it cheerfully reported on a
# database the site no longer uses. It now reads .env.local, so it tests
# whatever the app is actually configured against.

set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env.local ]; then
  echo "No .env.local found. Copy .env.example and fill it in first."
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env.local
set +a

echo "Testing connection to ${SUPABASE_URL:-<SUPABASE_URL not set>}"
echo ""
npm run test:supabase
