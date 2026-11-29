# Facy Web

React + Vite frontend for the Facy attendance kiosk and admin dashboard, powered by `@vladmandic/human` (browser-side face embeddings) and `amazon-cognito-identity-js` (Cognito SRP authentication).

## Setup

```bash
npm install
cp .env.example .env.local
```

Set `VITE_API_URL`, `VITE_USER_POOL_ID`, and `VITE_CLIENT_ID` in `web/.env.local` from your deployed AWS SAM stack outputs.

Make sure `web/public/models/` contains the `@vladmandic/human` `.json` and `.bin` model files directly (not nested in `models/models/`).

## Scripts

- `npm run dev` — start the Vite dev server at `http://localhost:5173`
- `npm run lint` — run ESLint
- `npm run build` — build production assets into `web/dist/`
- `npm run preview` — preview the production build locally
