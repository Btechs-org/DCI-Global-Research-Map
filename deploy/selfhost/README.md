# Self-hosting the map's backend

How to run the DCI Global Research Map's backend on one Linux VM, with the
website itself served from GitHub Pages.

Everything here is free, open-source software. Nothing in this folder is
secret: passwords and keys are generated on the VM and stay there.

## What is in the build

One VM runs these containers. All but two are published by Supabase and are
downloaded by the VM directly.

| Container | What it does | Published by |
|---|---|---|
| `db` | The database: Supabase's build of PostgreSQL 17, with the extensions the map uses (`pg_cron`, `pg_net`, `supabase_vault`, `pgcrypto`) | Supabase |
| `auth` | Sign-in: email, Google, password resets, invitations | Supabase |
| `rest` | Turns the database into a web API (PostgREST). The website reads map data through it | PostgREST |
| `api-gw` | The front door for `auth` and `rest` (Envoy) | Envoy |
| `studio`, `meta` | The admin dashboard and its helper. Never public | Supabase |
| `supavisor` | Database connection pooler. Never public | Supabase |
| `realtime`, `storage`, `imgproxy`, `functions` | Part of Supabase but unused by the map. See "A smaller VM" | Supabase |
| `map-api` | The map's own Node/Express server: submissions, admin user management, organisation edits, notification emails. Built on the VM from this repository's `Dockerfile` | this repo |
| `caddy` | HTTPS, and the only thing listening on the internet | Caddy |

Files in this folder:

| File | Purpose |
|---|---|
| `setup.sh` | Installs everything, and re-applies settings later. Safe to re-run |
| `dci.env.example` | The settings a person has to supply. Copy to `dci.env` |
| `docker-compose.dci.yml` | The map's additions, layered on Supabase's own compose file |
| `docker-compose.dci-slim.yml` | Optional: switches the unused services off |
| `Caddyfile` | Which paths are public |
| `backup.sh` | Nightly backup |
| `drain-notifications.sh` | Ten-minute timer for notification emails |

## What the VM needs

- **Size:** 4 cores, 8 GB memory, 80 GB SSD. The minimum is 2 cores, 4 GB,
  40 GB, with the slim option.
- **System:** Ubuntu 24.04 LTS, a user who can `sudo`, `git`.
- **Inbound:** ports 80 and 443 from the internet. SSH from wherever
  administrators connect (ideally the VPN only).
- **Outbound:** HTTPS to GitHub and Docker Hub (install and updates), Let's
  Encrypt (certificate), Google (sign-in), Resend (email), Cloudflare
  (Turnstile), and `buzz.btechs.io` (activity posts).
- **DNS:** one name for the backend, for example `api.map.example.edu`,
  pointing at the VM before setup runs.

Nothing else is exposed. The dashboard and the database listen only on the
VM itself and are reached through an SSH tunnel.

If the VM cannot be reached on port 80/443 from the internet, or must use a
certificate issued by the institution, the `Caddyfile` needs changing first:
as written it obtains its certificate from Let's Encrypt.

## Install

On the VM:

```
git clone https://github.com/Btechs-org/DCI-Global-Research-Map.git
cd DCI-Global-Research-Map/deploy/selfhost
cp dci.env.example dci.env
nano dci.env
bash setup.sh
```

`dci.env` explains each value. The first run takes about ten minutes, most
of it downloading images. It ends by printing the public address, how to
open the dashboard, and where the keys are.

To change a setting later, edit `dci.env` and run `bash setup.sh` again.

Before the first run, in the accounts the map already uses:

- **Google Cloud Console:** add `https://<API_DOMAIN>/auth/v1/callback` to
  the OAuth client's authorised redirect URIs.
- **Cloudflare Turnstile:** add the website's hostname to the widget.
- **Resend:** verify the sending domain.

## Moving the data

This follows Supabase's own guide,
[Restore a Platform Project to Self-Hosted](https://supabase.com/docs/guides/self-hosting/restore-from-platform).
**Rehearse it once on a throwaway copy before the real cutover.** The guide
warns that the hosted service can be slightly ahead of the self-hosted
release, in which case a few lines of `data.sql` need commenting out; a
rehearsal is how that is found on a quiet day.

It runs on a laptop with Docker Desktop, `psql`, and Node. User accounts and
their passwords come across. Sign-in sessions do not, so everybody signs in
again once.

1. **Export from Supabase Cloud.** The connection string is in the Supabase
   dashboard under Connect.

   ```
   npx supabase db dump --remote="$CLOUD_DB_URL" -f roles.sql --role-only
   npx supabase db dump --remote="$CLOUD_DB_URL" -f schema.sql
   npx supabase db dump --remote="$CLOUD_DB_URL" -f data.sql --use-copy --data-only
   ```

   (If the CLI rejects `--remote`, the same option is spelled `--db-url` in
   other versions.)

2. **Open a tunnel to the new database** and leave it running:

   ```
   ssh -L 5432:localhost:5432 <user>@<vm>
   ```

   The new database's address is then
   `postgres://postgres.dci:<POSTGRES_PASSWORD>@localhost:5432/postgres`,
   with the password from `sh run.sh secrets` on the VM. Call it `$NEW_DB_URL`.

3. **Switch on the two extensions** the map uses that are off by default:

   ```
   psql "$NEW_DB_URL" -c 'create extension if not exists pg_cron; create extension if not exists pg_net;'
   ```

4. **Restore**, all or nothing:

   ```
   psql --single-transaction --variable ON_ERROR_STOP=1 \
     --file roles.sql --file schema.sql \
     --command 'SET session_replication_role = replica' \
     --file data.sql --dbname "$NEW_DB_URL"
   ```

5. **Check it.** These should match the old database:

   ```
   psql "$NEW_DB_URL" -c 'select (select count(*) from auth.users) users, (select count(*) from public.works) works, (select count(*) from public.researchers) researchers, (select count(*) from research_staging.openalex_works) staged'
   ```

6. **Put back what an export cannot carry.**
   - *The activity feed's timer.* Scheduled jobs are not exported:

     ```
     psql "$NEW_DB_URL" -c "select cron.schedule('buzz-activity-digest', '*/15 * * * *', \$\$select activity.post_digest()\$\$)"
     ```

   - *The activity feed's two secrets.* In the dashboard, under Vault, add
     `buzz_activity_webhook_url` and `buzz_activity_webhook_secret` again.
     They are encrypted with a key that never leaves the old project.
   - *The permission fixes.* A restored database can come back with
     Supabase's default permissions layered on top of the map's, which would
     undo the December 2026 hardening. Run the three files again and read
     the check query at the end of each. They are safe to run twice.

     ```
     psql "$NEW_DB_URL" -f sql/phase-q-1-lock-internal-functions.sql \
       -f sql/phase-q-2-tidy-function-paths-and-grants.sql \
       -f sql/phase-q-3-hide-quarantined-works.sql
     ```

   - *Sign-in settings.* Compare Authentication settings in the old
     dashboard (email templates, one-time-code expiry, CAPTCHA protection)
     with the new one. Only the address, redirect, Google and SMTP settings
     are carried over by `setup.sh`.

## Pointing the website at it

The website needs two public values at build time:

- `VITE_SUPABASE_URL` = `https://<API_DOMAIN>`
- `VITE_SUPABASE_ANON_KEY` = the `ANON_KEY` printed by `sh run.sh secrets`

Its calls to `/api/...` must also go to `https://<API_DOMAIN>` rather than
to its own address, since GitHub Pages cannot answer them. That is a
change to the website's code and is not part of this folder.

## Day to day

All of this is done over SSH. Nobody needs to be at the machine.

| Task | How |
|---|---|
| Open the dashboard | `ssh -L 8000:localhost:8000 <user>@<vm>`, then `http://localhost:8000`. User name and password: `sh run.sh secrets` |
| Connect to the database | `ssh -L 5432:localhost:5432 <user>@<vm>`, then the address in "Moving the data", step 2 |
| See what is running | `cd /opt/dci/supabase && sh run.sh status` |
| Read logs | `sh run.sh logs map-api` (or `auth`, `rest`, `caddy`, `db`) |
| Deploy a new version of the API | `git pull` in the repository, then `bash deploy/selfhost/setup.sh` |
| Back up now | `sudo bash deploy/selfhost/backup.sh` |
| Update Supabase | Back up, then `cd /opt/dci/supabase && sh update.sh`. Read its notes first |
| Operating system patches | The VM's own unattended upgrades |

### Backups

Every night at 03:17 (server time) `backup.sh` writes a folder to
`/opt/dci/backups` and keeps the newest 14. **The database stops for a few
seconds while its files are copied**; the site recovers by itself.

The folder contains every password and key. Copy backups off the VM
regularly, to somewhere private:

```
rsync -a <user>@<vm>:/opt/dci/backups/ ./dci-backups/
```

(Root owns them, so this needs a user who can read that folder.)

### Restoring

On the same VM, or a new one after `setup.sh` has run there:

```
cd /opt/dci/supabase
sudo docker compose down
sudo mv volumes/db/data volumes/db/data.before-restore
sudo tar -C volumes/db -xzf /opt/dci/backups/<stamp>/db-data.tar.gz
sudo cp /opt/dci/backups/<stamp>/env .env
sudo docker compose create db
gunzip -c /opt/dci/backups/<stamp>/db-config.tar.gz | sudo docker cp - supabase-db:/etc/
sudo docker compose up --detach --wait
```

The third and fourth lines put the decryption key back before the database
first starts, so the secrets stored in it can be read.

Do a restore test on a spare VM once, and again after any Supabase update.

### A smaller VM

`SLIM=1 bash setup.sh` leaves Realtime, Storage, imgproxy and the Edge
Runtime switched off. The map uses none of them. This has not been tried on
a running stack yet; see the note at the top of
`docker-compose.dci-slim.yml`.

## Going back

Until the old Supabase Cloud project and the Vercel deployment are removed,
going back is a DNS change and a rebuild of the website with the old two
values. Supabase pauses free projects after a week without activity, so take
a final export before relying on it as a fallback for longer than that.

## What has been tested, and what has not

Tested, in a sandbox without the ability to download container images:

- The API builds, installs with production dependencies only, starts, and
  answers, using exactly the commands in the `Dockerfile`.
- `setup.sh` end to end against Supabase release `self-hosted/v0.8.6`, up to
  the point of starting containers: Supabase's bootstrap, key generation,
  every setting written, the compose files layered. The merged configuration
  passes `docker compose config`, with only ports 80 and 443 published.
- The `Caddyfile`, with the real Caddy, the real API, and a stand-in for
  Supabase's gateway: what is public, what is refused, and the browser
  permission (CORS) headers.
- `backup.sh`'s control flow: the database is restarted when a step fails, a
  failed backup is never kept as a good one, and old backups are pruned.

Not yet tested, and to be covered by the rehearsal:

- `docker build` of the image itself, and the containers running together.
- Certificate issuance.
- The data move from Supabase Cloud.
- A backup and restore against a real database.
- The slim option.
