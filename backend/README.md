# backend

openprobe's backend is a stock [PocketBase](https://pocketbase.io) (0.23 or later; tested with 0.40.6). Nothing here is compiled: the schema is a migration PocketBase runs itself, and the two scripts are for development.

| file | what it is |
| --- | --- |
| `pb_migrations/` | the collections, indexes and API rules from `docs/schema.md`: the schema, then the rules that let the probe write what it reads. PocketBase applies them on `serve` and records that it did, so each runs once per instance |
| `seed.mjs` | demo data: the buildings, technicians and probes the frontend used to have hard-coded. Development only; refuses to touch an instance that already has buildings |
| `heartbeat.mjs` | stands in for a probe's check-in when you work on the website without the board, so a probe shows online and a walk can start. The real probe (`firmware/`) does this itself |

## Run it locally

Download PocketBase for your machine from its [releases](https://github.com/pocketbase/pocketbase/releases) into `backend/` (the binary and `pb_data/` are git-ignored), then from the repository root:

```sh
./backend/pocketbase superuser upsert admin@example.test some-long-password --dir backend/pb_data
./backend/pocketbase serve --dir backend/pb_data --migrationsDir backend/pb_migrations --publicDir web
```

`--publicDir web` makes PocketBase serve the frontend too, so it's on the same origin as the API: open <http://127.0.0.1:8090>. The dashboard is at <http://127.0.0.1:8090/_/>.

To serve `web/` from somewhere else instead, set `PB_URL` at the top of `web/js/pb.js`.

Demo data and a probe that's online (Node 22 or later, no packages to install):

```sh
PB_ADMIN_EMAIL=admin@example.test PB_ADMIN_PASSWORD=some-long-password node backend/seed.mjs
node backend/heartbeat.mjs        # leave running; logs in as probe-01
```

Then log in as `j.doe@openprobe.test` (or `m.ito`, `a.kovacs`) with the password `openprobe-demo`.

## Apply the schema to an existing instance

Copy `pb_migrations/` next to that instance's binary (PocketBase looks for `pb_migrations` beside `pb_data` by default) and restart it, or run `./pocketbase migrate up`. Take a backup first (dashboard → Settings → Backups).

The migration creates `probes`, `buildings`, `scans`, `stops`, `devices`, `links` and `findings`, and changes only the list and view rules of the built-in `users`. If any of those collections already exist, the migration fails and changes nothing (it runs in one transaction). Delete them first if their data is disposable, or add a migration that alters them instead.

`./pocketbase migrate down 1` undoes it, data in those collections included.

## Accounts

- **Technicians** are `users` records. Add them in the dashboard; there is no sign-up page.
- **Probes** are `probes` records, an auth collection, so each probe logs in with its own email and password and can update only its own `last_seen`.

## Reach it from the probe (Tailscale Funnel)

The probe is on Wi-Fi (a phone hotspot at the demo), not on your tailnet: an ESP32 can't run Tailscale. Funnel publishes PocketBase on a public HTTPS address that the probe and any phone can reach:

```sh
tailscale funnel --bg 8080      # the port PocketBase listens on (check with: ss -tlnp)
tailscale funnel status          # shows the https://<machine>.<tailnet>.ts.net address
```

The public address has no port (it's 443). Put that address in the probe's `menuconfig` (see `firmware/README.md`) and open it on the phone. The certificate is a normal Let's Encrypt one, which the probe checks with ESP-IDF's built-in root certificates. `tailscale funnel reset` stops it.
