import os

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from supabase import Client, create_client

try:
    # Current postgrest-py releases expose the exception from this module.
    from postgrest.exceptions import APIError
except ImportError:  # Compatibility with older postgrest-py releases.
    from postgrest import APIError


load_dotenv()

app = Flask(__name__)
supabase: Client = create_client(
    os.environ.get("SUPABASE_URL"),
    os.environ.get("SUPABASE_PUBLISHABLE_KEY"),
)


@app.after_request
def add_cors_headers(response):
    """Allow this public API to be called by front ends hosted anywhere."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    response.headers["Access-Control-Max-Age"] = "86400"
    return response


def error(message, status_code):
    return jsonify({"error": message}), status_code


def api_error_response(exception):
    """Keep database errors out of public API responses."""
    if getattr(exception, "code", None) == "23505":
        return error("This user is already registered for this event.", 409)
    return error("Unable to complete the database request.", 500)


def get_event(event_id):
    response = (
        supabase.table("events")
        .select("id,organizer_id,title,capacity,status")
        .eq("id", event_id)
        .execute()
    )
    events = response.data or []
    return events[0] if events else None


@app.get("/")
def index():
    return jsonify(
        {
            "message": "CampusConnect API",
            "endpoints": [
                "GET /api/events",
                "GET /api/events/<event_id>",
                "POST /api/registrations",
                "GET /api/me/registrations?user_id=<user_id>",
                "GET /api/events/<event_id>/registrations",
            ],
        }
    )


@app.get("/api/events")
def list_events():
    """Browse every event."""
    try:
        response = (
            supabase.table("events")
            .select("id,organizer_id,title,capacity,status")
            .execute()
        )
        return jsonify(response.data or [])
    except APIError as exception:
        return api_error_response(exception)


@app.get("/api/events/<event_id>")
def event_details(event_id):
    """Return one event, or 404 when its UUID does not exist."""
    try:
        event = get_event(event_id)
        if event is None:
            return error("Event not found.", 404)
        return jsonify(event)
    except APIError as exception:
        return api_error_response(exception)


@app.post("/api/registrations")
def create_registration():
    """Register a user for an event. No authentication is required."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return error("A JSON request body is required.", 400)

    user_id = payload.get("user_id")
    event_id = payload.get("event_id")
    if not isinstance(user_id, str) or not user_id.strip():
        return error("user_id is required.", 400)
    if not isinstance(event_id, str) or not event_id.strip():
        return error("event_id is required.", 400)

    try:
        event = get_event(event_id)
        if event is None:
            return error("Event not found.", 404)

        user_response = supabase.table("users").select("id").eq("id", user_id).execute()
        if not user_response.data:
            return error("User not found.", 404)

        existing = (
            supabase.table("registrations")
            .select("id")
            .eq("user_id", user_id)
            .eq("event_id", event_id)
            .limit(1)
            .execute()
        )
        if existing.data:
            return error("This user is already registered for this event.", 409)

        # A null capacity means the event has no attendance limit.
        if event["capacity"] is not None:
            registrations = (
                supabase.table("registrations")
                .select("id", count="exact")
                .eq("event_id", event_id)
                .execute()
            )
            if (registrations.count or 0) >= event["capacity"]:
                return error("This event is at capacity.", 409)

        response = (
            supabase.table("registrations")
            .insert({"user_id": user_id, "event_id": event_id})
            .execute()
        )
        registration = response.data[0] if response.data else {"user_id": user_id, "event_id": event_id}
        return jsonify(registration), 201
    except APIError as exception:
        return api_error_response(exception)


@app.get("/api/me/registrations")
def my_registrations():
    """List registrations for ?user_id=<uuid>; explicit because this API has no auth."""
    user_id = request.args.get("user_id", type=str)
    if not user_id:
        return error("user_id query parameter is required.", 400)

    try:
        response = (
            supabase.table("registrations")
            .select(
                "id,user_id,event_id,created_at,"
                "events(id,organizer_id,title,capacity,status)"
            )
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .execute()
        )
        return jsonify(response.data or [])
    except APIError as exception:
        return api_error_response(exception)


@app.get("/api/events/<event_id>/registrations")
def event_registrations(event_id):
    """List the event's attendees. This is intentionally public (no authorization)."""
    try:
        if get_event(event_id) is None:
            return error("Event not found.", 404)

        response = (
            supabase.table("registrations")
            .select("id,user_id,event_id,created_at,users(id,email,role)")
            .eq("event_id", event_id)
            .order("created_at", desc=True)
            .execute()
        )
        return jsonify(response.data or [])
    except APIError as exception:
        return api_error_response(exception)


if __name__ == "__main__":
    app.run(debug=True)
