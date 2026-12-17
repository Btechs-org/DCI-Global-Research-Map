# Rehearsing a migration without applying it

There is no local database in this project — `script/run-sql.ts` connects
straight to the production Supabase instance. That means no rehearsal, which
is how a bad column name reaches production before anyone sees it.

This gets the rehearsal back. Wrap the file in a transaction that always
rolls back:

```bash
{ echo "BEGIN;"; cat sql/phase-h-3-data-model.sql; echo "ROLLBACK;"; } \
  | npx tsx script/run-sql.ts -
```

Everything runs against the real live schema — every CREATE, every ALTER,
every verification SELECT, with real output — and then none of it is kept.
If it fails, you learn exactly where, having changed nothing. If it passes,
re-run it for real without the wrapper.

Worth doing for any file that has not run successfully before.

## Why this works

`run-sql.ts` sends the whole file as one simple-query batch, which Postgres
already wraps in an implicit transaction — an error anywhere rolls back the
entire file. The BEGIN/ROLLBACK wrapper just makes that rollback
unconditional, so a *successful* run is discarded too.

## What it will not catch

- Anything outside a transaction's reach: `CREATE INDEX CONCURRENTLY`
  (there is none in these files), and changes to Supabase dashboard settings.
- Whether the *application* still works afterwards. A migration can apply
  cleanly and still break a screen that was reading a table directly — which
  is exactly what phase-h-1b would have done to the review queue.
