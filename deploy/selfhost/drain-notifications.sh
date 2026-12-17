#!/usr/bin/env bash
#
# Ask the API to send any waiting notification emails. Run every ten minutes
# by /etc/cron.d/dci-backend; without it, queued mail waits for the next sign-in.
# Runs inside the API's container, where the shared secret already is.

set -euo pipefail

docker exec dci-map-api node -e "
fetch('http://127.0.0.1:3000/api/notifications/drain-cron', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + process.env.CRON_SECRET },
}).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));
"
