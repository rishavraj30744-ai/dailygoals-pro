import argparse
import csv
import datetime
import http.server
import io
import json
import mimetypes
import os
import shutil
import socketserver
import subprocess
import sys
import threading
import time
import urllib.parse
import uuid
import webbrowser

# --- Directory & Persistence Configuration ---
if getattr(sys, "frozen", False):
    RESOURCE_DIR = getattr(sys, "_MEIPASS", os.path.dirname(sys.executable))
    DATA_DIR = os.path.dirname(sys.executable)
else:
    RESOURCE_DIR = os.path.dirname(os.path.abspath(__file__))
    DATA_DIR = RESOURCE_DIR

WEB_DIR = os.path.join(RESOURCE_DIR, "web")
MOBILE_DIR = os.path.join(RESOURCE_DIR, "mobile")
ASSETS_DIR = os.path.join(RESOURCE_DIR, "assets")
DATA_FILE = os.path.join(DATA_DIR, "goals.json")
HISTORY_FILE = os.path.join(DATA_DIR, "goals_history.json")
SETTINGS_FILE = os.path.join(DATA_DIR, "app_settings.json")

CATEGORIES = ["Work", "Study", "Health", "Personal", "Finance", "Other"]
PRIORITIES = ["High", "Medium", "Low"]
VALID_THEMES = ["midnight", "daylight", "emerald", "royal"]
DEFAULT_DURATION_HOURS = 24.0

STATE_LOCK = threading.Lock()


# --- JSON Helpers ---
def _read_json(path, default):
    if not os.path.exists(path):
        return default
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, type(default)) else default
    except (json.JSONDecodeError, OSError):
        return default


def _write_json(path, data):
    tmp_path = f"{path}.tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=4, ensure_ascii=False)
    os.replace(tmp_path, path)


def normalize_subtasks(raw_subtasks):
    """Normalizes subtask entries into {id, title, done} dicts."""
    if not isinstance(raw_subtasks, list):
        return []
    result = []
    for item in raw_subtasks:
        if isinstance(item, str) and item.strip():
            result.append({"id": str(uuid.uuid4())[:8], "title": item.strip(), "done": False})
        elif isinstance(item, dict) and str(item.get("title", "")).strip():
            result.append({
                "id": str(item.get("id") or uuid.uuid4())[:8],
                "title": str(item["title"]).strip(),
                "done": bool(item.get("done", False)),
            })
    return result


def normalize_goal(raw):
    """Normalizes legacy or partial goal objects into the full Pro schema."""
    now_iso = datetime.datetime.now().isoformat()
    goal = dict(raw) if isinstance(raw, dict) else {}
    goal["id"] = str(goal.get("id") or uuid.uuid4())[:8]
    goal["name"] = str(goal.get("name") or "Untitled Goal").strip()
    goal["completed"] = bool(goal.get("completed", False))
    goal["incorrect"] = bool(goal.get("incorrect", False))
    if goal["completed"]:
        goal["incorrect"] = False

    category = goal.get("category", "Personal")
    goal["category"] = category if category in CATEGORIES else "Other"

    priority = goal.get("priority", "Medium")
    goal["priority"] = priority if priority in PRIORITIES else "Medium"

    goal["notes"] = str(goal.get("notes") or "").strip()
    goal["is_daily"] = bool(goal.get("is_daily", False))
    try:
        dur = float(goal.get("duration_hours", DEFAULT_DURATION_HOURS))
        goal["duration_hours"] = dur if dur > 0 else DEFAULT_DURATION_HOURS
    except (TypeError, ValueError):
        goal["duration_hours"] = DEFAULT_DURATION_HOURS

    goal["created_at"] = goal.get("created_at") or now_iso
    goal["completed_at"] = goal.get("completed_at")
    goal["subtasks"] = normalize_subtasks(goal.get("subtasks", []))

    habit_hist = goal.get("habit_history")
    goal["habit_history"] = habit_hist if isinstance(habit_hist, dict) else {}

    try:
        goal["focus_minutes"] = max(0, int(goal.get("focus_minutes", 0)))
    except (TypeError, ValueError):
        goal["focus_minutes"] = 0

    if not goal.get("deadline"):
        goal["deadline"] = (
            datetime.datetime.now() + datetime.timedelta(hours=goal["duration_hours"])
        ).isoformat()
    return goal


def load_settings():
    defaults = {
        "theme": "midnight",
        "user_name": "Achiever",
        "sound_enabled": True,
        "daily_target": 5,
        "focus_minutes_default": 25,
        "break_minutes_default": 5,
    }
    raw = _read_json(SETTINGS_FILE, {})
    merged = {**defaults, **raw}
    # Map legacy dark/light names cleanly
    if merged["theme"] == "dark":
        merged["theme"] = "midnight"
    elif merged["theme"] == "light":
        merged["theme"] = "daylight"
    elif merged["theme"] not in VALID_THEMES:
        merged["theme"] = "midnight"
    return merged


def save_settings(settings):
    _write_json(SETTINGS_FILE, settings)


def load_goals():
    raw_list = _read_json(DATA_FILE, [])
    return [normalize_goal(g) for g in raw_list if isinstance(g, dict) and g.get("name")]


def save_goals(goals):
    _write_json(DATA_FILE, goals)


def load_history():
    return _read_json(HISTORY_FILE, {})


def save_history(history):
    _write_json(HISTORY_FILE, history)


# --- Domain Logic ---
def check_deadlines(goals):
    """Marks overdue incomplete goals as missed ('incorrect')."""
    now = datetime.datetime.now()
    changed = False
    for g in goals:
        if not g["completed"] and not g["incorrect"] and g.get("deadline"):
            try:
                deadline_dt = datetime.datetime.fromisoformat(g["deadline"])
            except ValueError:
                continue
            if now > deadline_dt:
                g["incorrect"] = True
                changed = True
    return changed


def sync_today_history(goals, history):
    """Updates today's summary counts inside history dict."""
    today = datetime.date.today().isoformat()
    existing = history.get(today, {}) if isinstance(history.get(today), dict) else {}
    completed = sum(1 for g in goals if g["completed"])
    missed = sum(1 for g in goals if g["incorrect"])
    active = len(goals) - completed - missed
    history[today] = {
        "completed": completed,
        "missed": missed,
        "active": active,
        "focus_minutes": int(existing.get("focus_minutes", 0)),
        "focus_sessions": int(existing.get("focus_sessions", 0)),
    }
    return history


def compute_stats(goals, history, settings):
    """Computes KPI metrics, streak, XP level, and 7-day analytics."""
    total = len(goals)
    completed = sum(1 for g in goals if g["completed"])
    missed = sum(1 for g in goals if g["incorrect"])
    active = total - completed - missed
    daily_habits = [g for g in goals if g.get("is_daily")]
    daily_done = sum(1 for g in daily_habits if g["completed"])

    # Streak calculation
    streak = 0
    today = datetime.date.today()
    if history.get(today.isoformat(), {}).get("completed", 0) > 0:
        streak += 1
    cursor = today - datetime.timedelta(days=1)
    while history.get(cursor.isoformat(), {}).get("completed", 0) > 0:
        streak += 1
        cursor -= datetime.timedelta(days=1)

    # XP & Level from historical completions + focus sessions
    total_hist_completed = sum(int(v.get("completed", 0)) for v in history.values() if isinstance(v, dict))
    total_focus_mins = sum(int(v.get("focus_minutes", 0)) for v in history.values() if isinstance(v, dict))
    xp = total_hist_completed * 25 + total_focus_mins * 2 + streak * 15
    level = max(1, (xp // 200) + 1)
    xp_in_level = xp % 200

    today_entry = history.get(today.isoformat(), {})
    completion_rate = round((completed / total) * 100) if total else 0

    return {
        "total": total,
        "completed": completed,
        "active": active,
        "missed": missed,
        "completion_rate": completion_rate,
        "daily_total": len(daily_habits),
        "daily_done": daily_done,
        "streak": streak,
        "xp": xp,
        "level": level,
        "xp_in_level": xp_in_level,
        "xp_next_level": 200,
        "today_focus_minutes": int(today_entry.get("focus_minutes", 0)),
        "today_focus_sessions": int(today_entry.get("focus_sessions", 0)),
        "total_focus_minutes": total_focus_mins,
        "daily_target": int(settings.get("daily_target", 5)),
    }


def get_full_state():
    """Loads, reconciles deadlines, syncs history, and returns full app state."""
    with STATE_LOCK:
        goals = load_goals()
        history = load_history()
        settings = load_settings()

        if check_deadlines(goals):
            save_goals(goals)
        sync_today_history(goals, history)
        save_history(history)
        stats = compute_stats(goals, history, settings)
        return {
            "goals": goals,
            "history": history,
            "settings": settings,
            "stats": stats,
            "server_time": datetime.datetime.now().isoformat(),
        }


# --- Client Lifecycle Tracker (for standalone Desktop App mode) ---
class LifecycleMonitor:
    """Tracks connected desktop app clients and exits cleanly when closed."""

    def __init__(self, auto_exit=True, shutdown_callback=None):
        self.auto_exit = auto_exit
        self.shutdown_callback = shutdown_callback
        self.has_seen_client = False
        self.last_heartbeat = time.monotonic()
        self.closed_beacon_at = None
        self._lock = threading.Lock()

    def ping(self):
        with self._lock:
            self.has_seen_client = True
            self.last_heartbeat = time.monotonic()
            self.closed_beacon_at = None

    def mark_closing(self):
        with self._lock:
            self.closed_beacon_at = time.monotonic()

    def start_watchdog(self):
        if not self.auto_exit:
            return
        thread = threading.Thread(target=self._watch_loop, daemon=True)
        thread.start()

    def _watch_loop(self):
        while True:
            time.sleep(1.0)
            with self._lock:
                if not self.has_seen_client:
                    continue
                now = time.monotonic()
                # If window sent unload beacon and hasn't reconnected (refresh) within 2.5s
                if self.closed_beacon_at is not None and (now - self.closed_beacon_at) > 2.5:
                    break
                # Or if heartbeat missed for 12s
                if (now - self.last_heartbeat) > 12.0:
                    break
        if self.shutdown_callback:
            self.shutdown_callback()


# --- HTTP Server & REST API ---
class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def make_handler(lifecycle: LifecycleMonitor):
    class AppRequestHandler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):
            # Keep terminal clean unless debugging
            pass

        def _send_json(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _send_bytes(self, status, data, content_type, extra_headers=None):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        def _read_json_body(self):
            length = int(self.headers.get("Content-Length", "0") or 0)
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            if not raw:
                return {}
            try:
                return json.loads(raw.decode("utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError):
                return None

        def _serve_static(self, base_dir, rel_path):
            safe_rel = os.path.normpath(rel_path).lstrip("\\/")
            if safe_rel.startswith(".."):
                self._send_json(403, {"error": "Forbidden"})
                return
            full_path = os.path.join(base_dir, safe_rel)
            if not os.path.isfile(full_path):
                self._send_json(404, {"error": "Not found"})
                return
            mime, _ = mimetypes.guess_type(full_path)
            if full_path.endswith(".js"):
                mime = "application/javascript; charset=utf-8"
            elif full_path.endswith(".css"):
                mime = "text/css; charset=utf-8"
            elif full_path.endswith(".html"):
                mime = "text/html; charset=utf-8"
            elif full_path.endswith(".json"):
                mime = "application/manifest+json; charset=utf-8" if full_path.endswith("manifest.json") else "application/json; charset=utf-8"
            elif not mime:
                mime = "application/octet-stream"
            with open(full_path, "rb") as f:
                self._send_bytes(200, f.read(), mime, {"Cache-Control": "no-cache"})

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path == "/" or path == "/index.html":
                self._serve_static(WEB_DIR, "index.html")
            elif path.startswith("/web/"):
                self._serve_static(WEB_DIR, path[len("/web/"):])
            elif path == "/mobile" or path == "/mobile/":
                self._serve_static(MOBILE_DIR, "index.html")
            elif path.startswith("/mobile/"):
                self._serve_static(MOBILE_DIR, path[len("/mobile/"):])
            elif path.startswith("/assets/"):
                self._serve_static(ASSETS_DIR, path[len("/assets/"):])
            elif path == "/favicon.ico":
                self._serve_static(ASSETS_DIR, "app_icon.ico")
            elif path == "/api/state":
                lifecycle.ping()
                self._send_json(200, get_full_state())
            elif path == "/api/export/csv":
                self._handle_export_csv()
            elif path == "/api/export/json":
                self._handle_export_json()
            else:
                self._send_json(404, {"error": "Unknown endpoint"})

        def do_POST(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path == "/api/heartbeat":
                lifecycle.ping()
                self._send_json(200, {"ok": True})
                return
            if path == "/api/shutdown":
                lifecycle.mark_closing()
                self._send_json(200, {"ok": True})
                return

            body = self._read_json_body()
            if body is None:
                self._send_json(400, {"error": "Invalid JSON body"})
                return

            if path == "/api/goals":
                self._handle_create_goal(body)
            elif path == "/api/goals/reset-daily":
                self._handle_reset_daily()
            elif path == "/api/goals/clear-completed":
                self._handle_clear_completed()
            elif path == "/api/focus/complete":
                self._handle_focus_complete(body)
            elif path == "/api/import/json":
                self._handle_import_json(body)
            else:
                self._send_json(404, {"error": "Unknown endpoint"})

        def do_PATCH(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            body = self._read_json_body()
            if body is None:
                self._send_json(400, {"error": "Invalid JSON body"})
                return

            if path == "/api/settings":
                self._handle_update_settings(body)
            elif path.startswith("/api/goals/"):
                goal_id = path[len("/api/goals/"):].strip("/")
                self._handle_update_goal(goal_id, body)
            else:
                self._send_json(404, {"error": "Unknown endpoint"})

        def do_DELETE(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            if path.startswith("/api/goals/"):
                goal_id = path[len("/api/goals/"):].strip("/")
                self._handle_delete_goal(goal_id)
            else:
                self._send_json(404, {"error": "Unknown endpoint"})

        # --- API Handlers ---
        def _handle_create_goal(self, body):
            name = str(body.get("name", "")).strip()
            if not name:
                self._send_json(400, {"error": "Goal name cannot be empty."})
                return

            with STATE_LOCK:
                goals = load_goals()
                if any(g["name"].lower() == name.lower() for g in goals):
                    self._send_json(409, {"error": "A goal with this name already exists."})
                    return

                try:
                    hours = float(body.get("duration_hours", DEFAULT_DURATION_HOURS))
                    if hours <= 0:
                        hours = DEFAULT_DURATION_HOURS
                except (TypeError, ValueError):
                    hours = DEFAULT_DURATION_HOURS

                now = datetime.datetime.now()
                goal = normalize_goal({
                    "id": str(uuid.uuid4())[:8],
                    "name": name,
                    "completed": False,
                    "incorrect": False,
                    "category": body.get("category", "Work"),
                    "priority": body.get("priority", "Medium"),
                    "notes": body.get("notes", ""),
                    "is_daily": bool(body.get("is_daily", False)),
                    "duration_hours": hours,
                    "created_at": now.isoformat(),
                    "deadline": (now + datetime.timedelta(hours=hours)).isoformat(),
                    "subtasks": body.get("subtasks", []),
                })
                goals.append(goal)
                save_goals(goals)

            self._send_json(201, {"goal": goal, "state": get_full_state()})

        def _handle_update_goal(self, goal_id, body):
            with STATE_LOCK:
                goals = load_goals()
                target = next((g for g in goals if g["id"] == goal_id), None)
                if not target:
                    self._send_json(404, {"error": "Goal not found"})
                    return

                today_str = datetime.date.today().isoformat()

                if "name" in body:
                    new_name = str(body["name"]).strip()
                    if not new_name:
                        self._send_json(400, {"error": "Goal name cannot be empty."})
                        return
                    if any(g["name"].lower() == new_name.lower() and g["id"] != goal_id for g in goals):
                        self._send_json(409, {"error": "Another goal already has that name."})
                        return
                    target["name"] = new_name

                if "category" in body and body["category"] in CATEGORIES:
                    target["category"] = body["category"]
                if "priority" in body and body["priority"] in PRIORITIES:
                    target["priority"] = body["priority"]
                if "notes" in body:
                    target["notes"] = str(body["notes"]).strip()
                if "is_daily" in body:
                    target["is_daily"] = bool(body["is_daily"])
                if "subtasks" in body:
                    target["subtasks"] = normalize_subtasks(body["subtasks"])

                if body.get("retry"):
                    hours = float(body.get("duration_hours") or target.get("duration_hours") or DEFAULT_DURATION_HOURS)
                    target["duration_hours"] = hours
                    target["completed"] = False
                    target["incorrect"] = False
                    target["completed_at"] = None
                    target["deadline"] = (datetime.datetime.now() + datetime.timedelta(hours=hours)).isoformat()
                elif body.get("new_hours") is not None:
                    try:
                        hrs = float(body["new_hours"])
                        if hrs > 0:
                            target["duration_hours"] = hrs
                            target["deadline"] = (datetime.datetime.now() + datetime.timedelta(hours=hrs)).isoformat()
                            target["incorrect"] = False
                    except (TypeError, ValueError):
                        pass

                if "completed" in body:
                    comp = bool(body["completed"])
                    target["completed"] = comp
                    if comp:
                        target["incorrect"] = False
                        target["completed_at"] = datetime.datetime.now().isoformat()
                        if target.get("is_daily"):
                            target["habit_history"][today_str] = True
                    else:
                        target["completed_at"] = None
                        if target.get("is_daily"):
                            target["habit_history"][today_str] = False
                        try:
                            if target.get("deadline") and datetime.datetime.now() > datetime.datetime.fromisoformat(target["deadline"]):
                                target["incorrect"] = True
                        except ValueError:
                            pass

                if "toggle_subtask_id" in body:
                    sub_id = body["toggle_subtask_id"]
                    for sub in target["subtasks"]:
                        if sub["id"] == sub_id:
                            sub["done"] = not sub["done"]
                            break

                save_goals(goals)

            self._send_json(200, {"goal": target, "state": get_full_state()})

        def _handle_delete_goal(self, goal_id):
            with STATE_LOCK:
                goals = load_goals()
                remaining = [g for g in goals if g["id"] != goal_id]
                if len(remaining) == len(goals):
                    self._send_json(404, {"error": "Goal not found"})
                    return
                save_goals(remaining)
            self._send_json(200, {"state": get_full_state()})

        def _handle_reset_daily(self):
            now = datetime.datetime.now()
            count = 0
            with STATE_LOCK:
                goals = load_goals()
                for g in goals:
                    if g.get("is_daily"):
                        hrs = float(g.get("duration_hours") or DEFAULT_DURATION_HOURS)
                        g["completed"] = False
                        g["incorrect"] = False
                        g["completed_at"] = None
                        g["deadline"] = (now + datetime.timedelta(hours=hrs)).isoformat()
                        for sub in g.get("subtasks", []):
                            sub["done"] = False
                        count += 1
                save_goals(goals)
            self._send_json(200, {"reset_count": count, "state": get_full_state()})

        def _handle_clear_completed(self):
            with STATE_LOCK:
                goals = load_goals()
                kept = [g for g in goals if not g["completed"]]
                removed = len(goals) - len(kept)
                save_goals(kept)
            self._send_json(200, {"removed_count": removed, "state": get_full_state()})

        def _handle_focus_complete(self, body):
            try:
                minutes = max(1, int(body.get("minutes", 25)))
            except (TypeError, ValueError):
                minutes = 25
            goal_id = body.get("goal_id")

            with STATE_LOCK:
                goals = load_goals()
                if goal_id:
                    for g in goals:
                        if g["id"] == goal_id:
                            g["focus_minutes"] = int(g.get("focus_minutes", 0)) + minutes
                            break
                    save_goals(goals)

                history = load_history()
                today = datetime.date.today().isoformat()
                entry = history.get(today, {}) if isinstance(history.get(today), dict) else {}
                entry["focus_minutes"] = int(entry.get("focus_minutes", 0)) + minutes
                entry["focus_sessions"] = int(entry.get("focus_sessions", 0)) + 1
                history[today] = entry
                save_history(history)

            self._send_json(200, {"state": get_full_state()})

        def _handle_update_settings(self, body):
            with STATE_LOCK:
                settings = load_settings()
                if body.get("theme") in VALID_THEMES:
                    settings["theme"] = body["theme"]
                if "user_name" in body:
                    name = str(body["user_name"]).strip()
                    if name:
                        settings["user_name"] = name[:40]
                if "sound_enabled" in body:
                    settings["sound_enabled"] = bool(body["sound_enabled"])
                if "daily_target" in body:
                    try:
                        settings["daily_target"] = max(1, min(50, int(body["daily_target"])))
                    except (TypeError, ValueError):
                        pass
                if "focus_minutes_default" in body:
                    try:
                        settings["focus_minutes_default"] = max(1, min(180, int(body["focus_minutes_default"])))
                    except (TypeError, ValueError):
                        pass
                if "break_minutes_default" in body:
                    try:
                        settings["break_minutes_default"] = max(1, min(60, int(body["break_minutes_default"])))
                    except (TypeError, ValueError):
                        pass
                save_settings(settings)
            self._send_json(200, {"state": get_full_state()})

        def _handle_export_csv(self):
            with STATE_LOCK:
                goals = load_goals()
            buf = io.StringIO()
            fields = [
                "name", "status", "category", "priority", "is_daily",
                "deadline", "completed_at", "focus_minutes", "notes",
            ]
            writer = csv.DictWriter(buf, fieldnames=fields)
            writer.writeheader()
            for g in goals:
                status = "completed" if g["completed"] else ("missed" if g["incorrect"] else "active")
                writer.writerow({
                    "name": g["name"],
                    "status": status,
                    "category": g["category"],
                    "priority": g["priority"],
                    "is_daily": g.get("is_daily", False),
                    "deadline": g.get("deadline", ""),
                    "completed_at": g.get("completed_at") or "",
                    "focus_minutes": g.get("focus_minutes", 0),
                    "notes": g.get("notes", ""),
                })
            filename = f"daily_goals_{datetime.date.today().isoformat()}.csv"
            self._send_bytes(
                200,
                buf.getvalue().encode("utf-8-sig"),
                "text/csv; charset=utf-8",
                {"Content-Disposition": f'attachment; filename="{filename}"'},
            )

        def _handle_export_json(self):
            with STATE_LOCK:
                payload = {
                    "exported_at": datetime.datetime.now().isoformat(),
                    "goals": load_goals(),
                    "history": load_history(),
                    "settings": load_settings(),
                }
            filename = f"daily_goals_backup_{datetime.date.today().isoformat()}.json"
            self._send_bytes(
                200,
                json.dumps(payload, indent=4, ensure_ascii=False).encode("utf-8"),
                "application/json; charset=utf-8",
                {"Content-Disposition": f'attachment; filename="{filename}"'},
            )

        def _handle_import_json(self, body):
            raw_goals = body.get("goals") if isinstance(body, dict) else None
            if raw_goals is None and isinstance(body, list):
                raw_goals = body
            if not isinstance(raw_goals, list):
                self._send_json(400, {"error": "Invalid backup format: expected 'goals' list."})
                return

            imported = [normalize_goal(g) for g in raw_goals if isinstance(g, dict) and g.get("name")]
            mode = body.get("mode", "merge") if isinstance(body, dict) else "merge"

            with STATE_LOCK:
                if mode == "replace":
                    save_goals(imported)
                else:
                    existing = load_goals()
                    existing_names = {g["name"].lower() for g in existing}
                    for g in imported:
                        if g["name"].lower() not in existing_names:
                            existing.append(g)
                            existing_names.add(g["name"].lower())
                    save_goals(existing)

                if isinstance(body, dict) and isinstance(body.get("history"), dict) and mode == "replace":
                    save_history(body["history"])

            self._send_json(200, {"imported_count": len(imported), "state": get_full_state()})

    return AppRequestHandler


# --- Desktop App Launcher ---
def find_desktop_browser():
    """Finds Edge or Chrome executable for standalone Chromium --app window."""
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for exe in candidates:
        if os.path.isfile(exe):
            return exe
    for name in ("msedge", "chrome", "google-chrome", "chromium"):
        found = shutil.which(name)
        if found:
            return found
    return None


def launch_desktop_window(url):
    """Opens the app in a dedicated frameless-chrome desktop window (--app mode)."""
    browser_exe = find_desktop_browser()
    if browser_exe:
        profile_dir = os.path.join(
            os.environ.get("LOCALAPPDATA", DATA_DIR),
            "DailyGoalsPro",
            "DesktopProfile",
        )
        os.makedirs(profile_dir, exist_ok=True)
        cmd = [
            browser_exe,
            f"--app={url}",
            f"--user-data-dir={profile_dir}",
            "--new-window",
            "--window-size=1320,840",
            "--no-first-run",
            "--no-default-browser-check",
        ]
        try:
            subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return True
        except OSError:
            pass
    webbrowser.open(url)
    return False


def main():
    parser = argparse.ArgumentParser(description="DailyGoals Pro Desktop Application")
    parser.add_argument("--host", default="127.0.0.1", help="Host interface to bind (use 0.0.0.0 for LAN mobile preview)")
    parser.add_argument("--port", type=int, default=0, help="Port to bind local server (0 = auto)")
    parser.add_argument("--no-launch", action="store_true", help="Run server without opening desktop window")
    parser.add_argument("--browser", action="store_true", help="Open in default web browser tab instead of --app window")
    args = parser.parse_args()

    server_holder = {}

    def shutdown_server():
        srv = server_holder.get("server")
        if srv:
            threading.Thread(target=srv.shutdown, daemon=True).start()

    auto_exit = not args.no_launch and not args.browser
    lifecycle = LifecycleMonitor(auto_exit=auto_exit, shutdown_callback=shutdown_server)
    handler_cls = make_handler(lifecycle)

    server = ThreadingHTTPServer((args.host, args.port), handler_cls)
    server_holder["server"] = server
    actual_port = server.server_address[1]
    display_host = "127.0.0.1" if args.host == "0.0.0.0" else args.host
    url = f"http://{display_host}:{actual_port}/"

    if args.no_launch:
        print(f"DailyGoals Pro Desktop: {url}")
        print(f"DailyGoals Pro Mobile:  {url}mobile/")
    else:
        lifecycle.start_watchdog()
        if args.browser:
            threading.Timer(0.25, lambda: webbrowser.open(url)).start()
        else:
            threading.Timer(0.25, lambda: launch_desktop_window(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
