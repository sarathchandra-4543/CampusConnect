# CampusConnect frontend

React + Vite frontend for the existing Flask API. It reads event, user, and
registration data from Supabase through Flask and refreshes the shared views
every 10 seconds.

## Run locally

1. Start the existing Flask API from `Backend` using its `.env` settings.
2. Apply `Backend/migrations/20261230_atomic_registrations.sql` once in the
   Supabase SQL editor. The function locks the event row before checking seats,
   so concurrent registrations cannot exceed capacity. It also rejects closed
   events and duplicate registrations. The cancellation function uses the same
   lock to return a seat consistently.
3. Copy `.env.example` to `.env` for local use and set `VITE_API_URL` to the
   Flask API origin.
4. Run `npm install` and `npm run dev` from this folder.

The profile selector loads records from `users` and does not authenticate.
Organizer writes require the selected profile to have role `organizer` and to
own the event. Event fields match the existing API schema: `title`,
`organizer_id`, `capacity`, and `status`. Attendee details are limited to the
existing `users(id,email,role)` relationship returned by Flask.

## Deploy on Vercel

Import the repository into Vercel and set **Root Directory** to `Frontend`.
The included `vercel.json` sets the Vite build command and `dist` output and
rewrites browser routes to the app entry point. Use the npm install command
`npm ci`; the project requires Node `22.12` or newer.

Add this Vercel environment variable for **Production**, **Preview**, and
**Development**:

| Name | Value |
| --- | --- |
| `VITE_API_URL` | `https://<your-render-service>.onrender.com` |

Use the exact HTTPS URL shown in the Render service's **Settings → Domains**.
Do not include a trailing slash or an API path. Vite embeds this value at build
time, so redeploy after changing it. Production builds fail with a clear API
configuration error instead of silently calling localhost when it is missing.

The Flask API currently sends wildcard CORS headers and allows GET, POST,
PATCH, DELETE, OPTIONS, and the JSON request headers used by the app. This works
for Vercel origins because the app does not send cookies or authorization
credentials. If CORS is later restricted to named origins, add the production
and preview Vercel hostnames to the backend's allowlist.

## Render API environment

Keep `SUPABASE_PUBLISHABLE_KEY` configured as before. The live Supabase project
currently returns permission denied for event writes with that key. For the
existing no-auth role-switching app to perform organizer writes, configure
`SUPABASE_SECRET_KEY` in Render using a server-only Supabase secret key. The
Flask API prefers that key and never sends it to Vercel. The legacy
`SUPABASE_SERVICE_ROLE_KEY` variable is also accepted. Do not add either value
to a `VITE_*` variable or the frontend.

This app does not authenticate users, so organizer IDs supplied by the browser
are not identity proof. A server-side Supabase secret bypasses RLS; use this
configuration only for the intended no-auth deployment and restrict access to
the Render API if the data must be protected. A secure multi-user deployment
needs real identity verification and owner checks against that verified user.
