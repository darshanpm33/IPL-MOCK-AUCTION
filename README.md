# AUCTION X AI — IPL Real-Time Multiplayer Mock Auction

A full-stack, real-time multiplayer IPL Mock Auction platform built with **React + Vite + Tailwind CSS**, **Express + Socket.IO**, and **SQLite (WAL mode)**.

## Project Structure

```
AUCTION X AI/
├── frontend/                  # React + Vite + TypeScript UI (Port 5173)
│   ├── src/
│   │   ├── components/        # Landing, Lobby, Live Auction, Summary & Badges
│   │   ├── hooks/             # useAuctionRoom (Socket.IO, clock sync, reconnect)
│   │   ├── services/          # Centralized API client (VITE_API_URL)
│   │   ├── lib/               # CSV/Excel import & report export utilities
│   │   └── shared/            # Shared TypeScript types & IPL franchise constants
│   ├── .env.example
│   ├── vite.config.ts
│   └── tsconfig.json
│
├── backend/                   # Express + Socket.IO + Auction Engine (Port 3001)
│   ├── src/
│   │   ├── config/            # Environment validation & database connection
│   │   ├── controllers/       # Room, Player, and Auction HTTP controllers
│   │   ├── routes/            # REST API routes (/api/...)
│   │   ├── services/          # Authoritative AuctionService & TimerService
│   │   ├── middleware/        # Auth token extractors & error handler
│   │   ├── socket/            # Real-time Socket.IO room & bid handlers
│   │   ├── app.ts
│   │   └── server.ts
│   ├── .env.example
│   └── tsconfig.json
│
├── database/
│   ├── data/                  # Preserved SQLite databases (auction.db active)
│   ├── migrations/            # SQLite schema migrations (001_initial_schema.sql)
│   ├── seeds/                 # Initial IPL franchise seed templates
│   ├── schema.sql             # Optional PostgreSQL/Supabase migration blueprint
│   └── database.ts            # Single SQLite connection + WAL + transactions
│
├── scripts/                   # Port guards, dev launcher, and session stop script
├── tests/                     # End-to-end multiplayer test suite (Vitest)
└── package.json               # Root workspace & orchestration scripts
```

## Database Notes

- **Active Database**: `database/data/auction.db` (configured via `DATABASE_PATH` in `backend/.env`). All existing rooms, participants, teams, and audit events are preserved.
- `database/data/ipl_auction_v2.db` is also preserved untouched in `database/data/`.
- `database/schema.sql` provides an optional PostgreSQL/Supabase migration blueprint if you migrate off SQLite in the future.

## Installation & Setup

1. Install all dependencies from the root:
   ```bash
   npm install
   ```
2. (Optional) Create local `.env` files from the examples:
   - Copy `frontend/.env.example` to `frontend/.env`
   - Copy `backend/.env.example` to `backend/.env`

## Running the Application

- **Start both Frontend (5173) and Backend (3001):**
  ```bash
  npm run dev
  ```
- **Start only Frontend:**
  ```bash
  npm run dev:frontend
  ```
- **Start only Backend:**
  ```bash
  npm run dev:backend
  ```
- **Stop current dev session:**
  ```bash
  npm run stop
  ```
- **Build Frontend & Typecheck Backend:**
  ```bash
  npm run build
  ```
- **Run End-to-End Tests:**
  ```bash
  npm test
  ```

## Supabase Cloud Setup & Online Deployment

1. **Create a Supabase Project** and run `database/supabase/001_supabase_schema.sql` in the **Supabase SQL Editor** to create all PostgreSQL tables, indexes, RLS policies, atomic bidding/settlement RPCs (`place_bid_atomic`, `settle_player_atomic`), and Realtime publications.
2. **Configure Environment Variables**:
   - `frontend/.env`:
     ```env
     VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
     VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
     VITE_API_URL=https://your-backend-domain.com
     ```
   - `backend/.env`:
     ```env
     PORT=3001
     SUPABASE_URL=https://YOUR_PROJECT.supabase.co
     SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY
     CORS_ORIGIN=https://your-frontend-domain.vercel.app
     NODE_ENV=production
     ```
3. **Migrate Existing SQLite Records Safely**:
   - Dry run (creates a timestamped backup in `database/backups/` and validates records):
     ```bash
     npm run migrate:dry-run
     ```
   - Live migration to Supabase PostgreSQL (preserves SQLite files as archived local backup):
     ```bash
     npm run migrate:supabase
     ```
4. **Deploy**:
   - **Frontend**: Deploy `frontend/` to **Vercel** (`frontend/vercel.json`) or **Netlify** (`frontend/netlify.toml`).
   - **Backend**: Deploy `backend/` to **Render** (`backend/render.yaml`), Railway, or Fly.io with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `CORS_ORIGIN` configured.

## Troubleshooting Port Conflicts

Both services enforce fixed ports (`5173` for Vite with `strictPort: true`, `3001` for Backend). If a port is already occupied, startup will exit with a clear message instead of silently switching ports.

To inspect and stop an old process on Windows PowerShell:
```powershell
netstat -ano | findstr :5173
Get-Process -Id <PID>
Stop-Process -Id <PID>
```
