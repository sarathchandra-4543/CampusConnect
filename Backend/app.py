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
supabase_key = (
    os.environ.get("SUPABASE_SECRET_KEY")
    or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    or os.environ.get("SUPABASE_PUBLISHABLE_KEY")
)
supabase: Client = create_client(
    os.environ.get("SUPABASE_URL"),
    supabase_key,
)


@app.after_request
def add_cors_headers(response):
    """Allow this public API to be called by front ends hosted anywhere."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Accept"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
    response.headers["Access-Control-Max-Age"] = "86400"
    return response


def error(message, status_code):
    return jsonify({"error": message}), status_code


def api_error_response(exception):
    """Keep database errors out of public API responses."""
    code = getattr(exception, "code", None)
    if code == "23505":
        return error("This user is already registered for this event.", 409)
    if code == "P0001":
        message = getattr(exception, "message", "")
        if message in ("This event is at capacity.", "This event is closed."):
            return error(message, 409)
    if code == "P0002":
        return error("Event not found.", 404)
    if code == "42501":
        app.logger.warning("Supabase rejected a write because of its database permissions (code=42501).")
        return error("Supabase permissions blocked this write. Check the table policies for the publishable key.", 403)
    if code in ("PGRST202", "42883"):
        app.logger.warning("Required Supabase registration function is missing (code=%s).", code)
        return error("Registration database functions are missing. Apply the CampusConnect registration migration.", 503)
    if code == "23502":
        app.logger.warning("Supabase rejected a write because a required database field is missing (code=23502).")
        return error("A required database field is missing from this request.", 400)
    app.logger.exception("Supabase database request failed (code=%s).", code)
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


def require_organizer(user_id):
    """The app has no authentication; this checks only the selected profile role."""
    if not isinstance(user_id, str) or not user_id.strip():
        return error("organizer_id is required.", 400)
    response = supabase.table("users").select("id,role").eq("id", user_id).execute()
    if not response.data:
        return error("User not found.", 404)
    if (response.data[0].get("role") or "").lower() != "organizer":
        return error("An organizer profile is required.", 403)
    return None


@app.get("/")
def index():
    return jsonify(
        {
            "message": "CampusConnect API",
            "endpoints": [
                "GET /api/events",
                "GET /api/events/<event_id>",
                "GET /api/users?role=student|organizer",
                "POST, PATCH, DELETE /api/events",
                "POST /api/registrations",
                "DELETE /api/registrations/<registration_id>",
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
        events = response.data or []
        for event in events:
            registrations = supabase.table("registrations").select("id", count="exact").eq("event_id", event["id"]).execute()
            event["registered_count"] = registrations.count or 0
        return jsonify(events)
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


@app.get("/api/users")
def list_users():
    role = request.args.get("role", type=str)
    try:
        query = supabase.table("users").select("id,email,role")
        if role:
            query = query.ilike("role", role)
        response = query.order("email").execute()
        return jsonify(response.data or [])
    except APIError as exception:
        return api_error_response(exception)


@app.post("/api/events")
def create_event():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return error("A JSON request body is required.", 400)
    try:
        denial = require_organizer(payload.get("organizer_id"))
        if denial:
            return denial
        title = payload.get("title")
        capacity = payload.get("capacity")
        if not isinstance(title, str) or not title.strip():
            return error("title is required.", 400)
        if capacity is not None and (not isinstance(capacity, int) or isinstance(capacity, bool) or capacity < 1):
            return error("capacity must be a positive integer or null.", 400)
        response = supabase.table("events").insert({
            "organizer_id": payload["organizer_id"], "title": title.strip(),
            "capacity": capacity, "status": "open",
        }).execute()
        return jsonify(response.data[0]), 201
    except APIError as exception:
        return api_error_response(exception)


@app.patch("/api/events/<event_id>")
def update_event(event_id):
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return error("A JSON request body is required.", 400)
    try:
        denial = require_organizer(payload.get("organizer_id"))
        if denial:
            return denial
        event = get_event(event_id)
        if event is None:
            return error("Event not found.", 404)
        if event["organizer_id"] != payload["organizer_id"]:
            return error("You can only manage your own events.", 403)
        changes = {}
        if "title" in payload:
            if not isinstance(payload["title"], str) or not payload["title"].strip():
                return error("title cannot be empty.", 400)
            changes["title"] = payload["title"].strip()
        if "capacity" in payload:
            capacity = payload["capacity"]
            if capacity is not None and (not isinstance(capacity, int) or isinstance(capacity, bool) or capacity < 1):
                return error("capacity must be a positive integer or null.", 400)
            if capacity is not None:
                registrations = supabase.table("registrations").select("id", count="exact").eq("event_id", event_id).execute()
                if capacity < (registrations.count or 0):
                    return error("Capacity cannot be lower than current registrations.", 409)
            changes["capacity"] = capacity
        if "status" in payload:
            if payload["status"] not in ("open", "closed"):
                return error("status must be open or closed.", 400)
            changes["status"] = payload["status"]
        if not changes:
            return error("No event changes were provided.", 400)
        response = supabase.table("events").update(changes).eq("id", event_id).execute()
        return jsonify(response.data[0])
    except APIError as exception:
        return api_error_response(exception)


@app.delete("/api/events/<event_id>")
def delete_event(event_id):
    payload = request.get_json(silent=True) or {}
    try:
        denial = require_organizer(payload.get("organizer_id"))
        if denial:
            return denial
        event = get_event(event_id)
        if event is None:
            return error("Event not found.", 404)
        if event["organizer_id"] != payload["organizer_id"]:
            return error("You can only manage your own events.", 403)
        supabase.table("registrations").delete().eq("event_id", event_id).execute()
        supabase.table("events").delete().eq("id", event_id).execute()
        return jsonify({"deleted": True})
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

        response = supabase.rpc("register_for_event", {"p_user_id": user_id, "p_event_id": event_id}).execute()
        registration = response.data[0] if isinstance(response.data, list) else response.data
        if isinstance(registration, dict) and isinstance(registration.get("register_for_event"), dict):
            registration = registration["register_for_event"]
        return jsonify(registration), 201
    except APIError as exception:
        return api_error_response(exception)


@app.delete("/api/registrations/<registration_id>")
def delete_registration(registration_id):
    user_id = request.args.get("user_id", type=str)
    if not user_id:
        return error("user_id query parameter is required.", 400)
    try:
        response = supabase.rpc("cancel_registration", {"p_user_id": user_id, "p_registration_id": registration_id}).execute()
        if not response.data:
            return error("Registration not found.", 404)
        return jsonify({"deleted": True})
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
