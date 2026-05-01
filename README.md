# Bean backend (Cloudflare Workers + D1)

Skeleton API for per-user fake currency. Server-authoritative spins.

## One-time setup

Install deps and Wrangler login:

```powershell
cd C:\Users\Notandi\bean-backend
npm install
npx wrangler login
```

Create the D1 database (free tier):

```powershell
npx wrangler d1 create bean-db
```

Copy the printed `database_id` into `wrangler.toml` (replace `REPLACE_WITH_OUTPUT_FROM_d1_create`).

Apply schema (locally and remotely):

```powershell
npm run db:init
npm run db:init:remote
```

Set the JWT signing secret (any 32+ random chars):

```powershell
npm run secret:jwt
```

## Run locally

```powershell
npm run dev
```

Endpoints:

| Method | Path             | Auth   | Body / Query                     |
|--------|------------------|--------|----------------------------------|
| GET    | /api/health      | -      |                                  |
| POST   | /api/register    | -      | `{username, password}`           |
| POST   | /api/login       | -      | `{username, password}`           |
| GET    | /api/me          | bearer |                                  |
| POST   | /api/spin        | bearer | `{variant, betCents}`            |
| GET    | /api/history     | bearer | `?limit=20`                      |

`betCents` must be one of `10, 50, 100, 500, 2500`.
`variant` must be one of `classic3, megaways, geese, sfx`.

## Deploy

```powershell
npm run deploy
```

Worker URL will be printed (e.g. `https://bean-backend.<your-subdomain>.workers.dev`).
Configure that URL in the frontend (next phase).

## Friends-only mode

Set `ALLOWED_USERS` in `wrangler.toml` to a comma-separated allowlist
(e.g. `"alice,bob,bean"`) to restrict who can register. Empty = open.

## Smoke test

```powershell
$base = "http://localhost:8787"
Invoke-RestMethod "$base/api/register" -Method Post -ContentType "application/json" -Body (@{username="alice";password="hunter22"} | ConvertTo-Json)
$tok = (Invoke-RestMethod "$base/api/login" -Method Post -ContentType "application/json" -Body (@{username="alice";password="hunter22"} | ConvertTo-Json)).token
Invoke-RestMethod "$base/api/me" -Headers @{Authorization="Bearer $tok"}
Invoke-RestMethod "$base/api/spin" -Method Post -ContentType "application/json" -Headers @{Authorization="Bearer $tok"} -Body (@{variant="classic3";betCents=100} | ConvertTo-Json)
Invoke-RestMethod "$base/api/history" -Headers @{Authorization="Bearer $tok"}
```
