# k-express-api

K Delivery Tracker API (package name `k-express-api`): Node 24, Express 5, mysql2 (raw SQL), Knex for migrations only.
Layout: `docs/structure.md`. Contract: `docs/openapi.yaml`. Deployment: `docs/deployment.md`.

## Settings

`src/config/env.js` is the only file that reads the environment.

- Development: `k-express-api/.env` (never committed).
- Production: pm2 `env_production` in `ecosystem.config.js` holds every variable; fill the
  empty placeholders on the server only. `.env` is loaded only when it exists and never
  overrides a variable that is already set, so pm2's values win.

## Run

```bat
npm install
npm run db:migrate        :: dev databases (never dropped or seeded)
npm test                  :: rebuilds the _test databases, then Jest
npm run dev               :: http://localhost:3000
```

Production:

```bat
npm ci --omit=dev
npm run db:migrate
pm2 start ecosystem.config.js --env production
pm2 save
```
# k-delivery-tracker-api
