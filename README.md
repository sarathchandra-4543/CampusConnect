# CampusConnect API

Flask API for CampusConnect. The API reads and writes event, user, and registration data in Supabase.

## Local development

Use Python 3.13. From the repository root, create and activate a virtual environment:

```powershell
cd Backend
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `Backend/.env`, then run:

```powershell
python app.py
```

The API responds at `http://127.0.0.1:5000/`.

## Deploy on Render

The root `render.yaml` defines a Python web service with `Backend` as its root directory. To deploy:

1. Push this repository to GitHub.
2. In Render, create a new Blueprint and connect the GitHub repository.
3. Provide `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` when Render prompts for the service environment variables. If Supabase Row Level Security blocks organizer writes, also provide a server-only `SUPABASE_SECRET_KEY`; never expose it in the frontend.
4. Apply the Blueprint and wait for the first deploy to finish.

The service installs `Backend/requirements.txt` and runs `gunicorn app:app` on Render's assigned port. The root endpoint (`/`) is used as the health check.

The Supabase project must already contain the `events`, `users`, and `registrations` tables and the relationships queried by the API. Its API key also needs the permissions required by your database policies. The included Free Render plan can spin down while idle, so the first request after a quiet period can take longer to respond.

## API routes

- `GET /` — API information
- `GET /api/events` — list events
- `GET /api/events/<event_id>` — get one event
- `POST /api/registrations` — register a user for an event
- `GET /api/me/registrations?user_id=<user_id>` — list a user's registrations
- `GET /api/events/<event_id>/registrations` — list an event's registrations
