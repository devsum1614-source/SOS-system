import hashlib
import json
import os
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "db.json")
DB_LOCK = threading.Lock()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalize_phone(phone: str) -> str:
    return re.sub(r"\D", "", str(phone or ""))


def hash_password(password: str, salt: str | None = None) -> str:
    s = salt or uuid.uuid4().hex[:16]
    digest = hashlib.sha256(f"{s}:{password}".encode("utf-8")).hexdigest()
    return f"{s}${digest}"


def verify_password(password: str, stored: str | None, fallback_plain: str | None = None) -> bool:
    if stored and "$" in stored:
        salt, expected = stored.split("$", 1)
        actual = hashlib.sha256(f"{salt}:{password}".encode("utf-8")).hexdigest()
        return actual == expected
    if fallback_plain is not None and password == fallback_plain:
        return True
    return False


def sanitize_db(db: dict) -> dict:
    clean = json.loads(json.dumps(db))
    for u in (clean.get("all_user_info") or {}).values():
        u.pop("password_hash", None)
    for a in (clean.get("adminUsers") or {}).values():
        a.pop("password_hash", None)
    return clean


def default_db() -> dict:
    return {
        "all_user_info": {
            "user_uid_101": {
                "userId": "user_uid_101",
                "name": "Ramya Bai M",
                "phone": "+919876543210",
                "email": "ramya.4km24cd027@kit.edu",
                "role": "user",
                "status": "active",
                "safe_pin": "2468",
                "createdAt": "2026-12-01T09:00:00Z",
                "close_ones": {
                    "c1": {
                        "contactId": "c1",
                        "name": "Mom",
                        "phone": "+919876543211",
                        "relation": "Family",
                        "primary_call": True,
                        "verified": True,
                    },
                    "c2": {
                        "contactId": "c2",
                        "name": "Dad",
                        "phone": "+919876543212",
                        "relation": "Family",
                        "primary_call": False,
                        "verified": True,
                    },
                    "c3": {
                        "contactId": "c3",
                        "name": "Danya Seetharam",
                        "phone": "+919876543213",
                        "relation": "Friend",
                        "primary_call": False,
                        "verified": True,
                    },
                },
                "live_location": {
                    "latitude": 12.9141,
                    "longitude": 74.8560,
                    "accuracy": 12,
                    "battery_level": 82,
                    "sos_active": False,
                    "capturedAt": utc_now_iso(),
                    "source": "GPS (Neerumarga, Mangalore)",
                },
                "settings": {
                    "locationSharing": True,
                    "smsFallback": True,
                    "audioEvidence": True,
                    "smartwatchConnected": True,
                    "smartwatchModel": "boAt Wave Call (Bluetooth HID)",
                    "emergencyRegion": "India (112)",
                    "notificationSound": True,
                    "voiceSosEnabled": True,
                },
            },
            "user_uid_102": {
                "userId": "user_uid_102",
                "name": "Danya Seetharam Agerb",
                "phone": "+919876543299",
                "email": "danya.4kmcd08@kit.edu",
                "role": "user",
                "status": "active",
                "safe_pin": "1357",
                "createdAt": "2026-12-02T10:30:00Z",
                "close_ones": {
                    "c1": {
                        "contactId": "c1",
                        "name": "Guardian",
                        "phone": "+919876543288",
                        "relation": "Family",
                        "primary_call": True,
                        "verified": True,
                    }
                },
                "live_location": {
                    "latitude": 12.9172,
                    "longitude": 74.8595,
                    "accuracy": 18,
                    "battery_level": 76,
                    "sos_active": False,
                    "capturedAt": utc_now_iso(),
                    "source": "GPS (Mangalore)",
                },
                "settings": {
                    "locationSharing": True,
                    "smsFallback": True,
                    "audioEvidence": False,
                    "smartwatchConnected": False,
                    "smartwatchModel": "None",
                    "emergencyRegion": "India (112)",
                },
            },
        },
        "sosAlerts": [],
        "notificationLogs": [],
        "app_reports": [
            {
                "reportId": "rep_01",
                "user_id": "user_uid_101",
                "user_name": "Ramya Bai M",
                "lat": 12.9141,
                "lng": 74.8560,
                "note": "Unsafe street lighting near bus stop",
                "status": "open",
                "createdAt": "2026-12-15T18:45:00Z",
            }
        ],
        "admin_features": {
            "police_helpline": "112",
            "enable_smartwatch_trigger": True,
            "enable_shake_sos": True,
            "enable_fake_call": True,
            "enable_safe_walk": True,
            "enable_audio_evidence": True,
        },
        "adminUsers": {
            "admin_01": {
                "adminId": "admin_01",
                "name": "Ashwani Mam (Faculty Guide)",
                "email": "admin@kit.edu",
                "role": "super_admin",
                "status": "active",
            }
        },
        "auditLogs": [
            {
                "logId": "audit_01",
                "adminId": "admin_01",
                "action": "INITIALIZE_FEATURE_FLAGS",
                "targetId": "admin_features",
                "timestamp": "2026-12-16T08:00:00Z",
            }
        ],
    }


def load_db() -> dict:
    with DB_LOCK:
        if not os.path.exists(DB_PATH):
            data = default_db()
            with open(DB_PATH, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2)
            return data
        with open(DB_PATH, "r", encoding="utf-8") as f:
            return json.load(f)


def save_db(data: dict) -> None:
    with DB_LOCK:
        with open(DB_PATH, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)


class SOSAppHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw) if raw else {}

    def log_message(self, format: str, *args) -> None:
        # Keep console output clean
        pass

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/bootstrap":
            db = load_db()
            self._send_json(200, {"ok": True, "db": sanitize_db(db)})
            return
        if parsed.path == "/api/health":
            self._send_json(200, {"ok": True, "status": "healthy", "time": utc_now_iso()})
            return
        if parsed.path == "/api/sos/history":
            db = load_db()
            params = parse_qs(parsed.query)
            user_id = params.get("userId", [None])[0]
            alerts = db.get("sosAlerts", [])
            if user_id:
                alerts = [a for a in alerts if a.get("userId") == user_id]
            self._send_json(200, {"ok": True, "alerts": alerts})
            return
        super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
            return

        db = load_db()

        if path == "/api/auth/register":
            name = (body.get("name") or "").strip()
            phone = (body.get("phone") or "").strip()
            email = (body.get("email") or "").strip()
            password = str(body.get("password") or "")
            safe_pin = (body.get("safe_pin") or "2468").strip()
            if not name or not phone:
                self._send_json(400, {"ok": False, "error": "Name and phone are required."})
                return
            norm = normalize_phone(phone)
            if len(norm) < 7 or len(norm) > 16:
                self._send_json(400, {"ok": False, "error": "Enter a valid phone number (7-16 digits)."})
                return
            if len(password) < 4:
                self._send_json(400, {"ok": False, "error": "Password must be at least 4 characters."})
                return
            for existing in db["all_user_info"].values():
                if normalize_phone(existing.get("phone", "")) == norm:
                    self._send_json(409, {"ok": False, "error": "This phone number is already registered. Please sign in."})
                    return
            user_id = f"user_uid_{str(uuid.uuid4())[:6]}"
            db["all_user_info"][user_id] = {
                "userId": user_id,
                "name": name,
                "phone": phone,
                "email": email or f"{user_id}@safety.app",
                "role": "user",
                "status": "active",
                "safe_pin": safe_pin,
                "password_hash": hash_password(password),
                "createdAt": utc_now_iso(),
                "close_ones": {},
                "live_location": {
                    "latitude": 12.9141,
                    "longitude": 74.8560,
                    "accuracy": 15,
                    "battery_level": 90,
                    "sos_active": False,
                    "capturedAt": utc_now_iso(),
                    "source": "Default GPS",
                },
                "settings": {
                    "locationSharing": True,
                    "smsFallback": True,
                    "audioEvidence": True,
                    "voiceSosEnabled": True,
                    "notificationSound": True,
                    "emergencyRegion": "India (112)",
                },
            }
            save_db(db)
            self._send_json(200, {"ok": True, "userId": user_id, "role": "user", "db": sanitize_db(db)})
            return

        if path == "/api/auth/login":
            role = (body.get("role") or "user").strip().lower()
            identifier = (body.get("identifier") or body.get("phone") or "").strip()
            password = str(body.get("password") or "")
            if not identifier or not password:
                self._send_json(400, {"ok": False, "error": "Credentials are required."})
                return

            if role == "admin":
                ident_low = identifier.lower()
                matched_admin = None
                for adm in (db.get("adminUsers") or {}).values():
                    candidates = {
                        str(adm.get("adminId", "")).lower(),
                        str(adm.get("email", "")).lower(),
                        str(adm.get("username", "")).lower(),
                        "admin",
                    }
                    if ident_low in candidates:
                        matched_admin = adm
                        break
                if not matched_admin:
                    self._send_json(401, {"ok": False, "error": "Invalid admin username."})
                    return
                if not verify_password(password, matched_admin.get("password_hash"), fallback_plain="admin123"):
                    self._send_json(401, {"ok": False, "error": "Invalid admin password."})
                    return
                if not matched_admin.get("password_hash"):
                    matched_admin["password_hash"] = hash_password(password)
                    save_db(db)
                self._send_json(200, {"ok": True, "role": "admin", "adminId": matched_admin["adminId"], "db": sanitize_db(db)})
                return

            norm = normalize_phone(identifier)
            matched_user = None
            for u in db["all_user_info"].values():
                if normalize_phone(u.get("phone", "")) == norm:
                    matched_user = u
                    break
            if not matched_user:
                self._send_json(401, {"ok": False, "error": "No account found with this phone number. Please register first."})
                return
            if matched_user.get("status") == "disabled":
                self._send_json(403, {"ok": False, "error": "This account has been disabled by Admin."})
                return
            if not verify_password(password, matched_user.get("password_hash"), fallback_plain=matched_user.get("safe_pin")):
                self._send_json(401, {"ok": False, "error": "Incorrect password. Try again or use Forgot Password."})
                return
            if not matched_user.get("password_hash"):
                matched_user["password_hash"] = hash_password(password)
                save_db(db)
            self._send_json(200, {"ok": True, "role": "user", "userId": matched_user["userId"], "db": sanitize_db(db)})
            return

        if path == "/api/auth/reset-password":
            phone = (body.get("phone") or "").strip()
            safe_pin = (body.get("safe_pin") or "").strip()
            new_password = str(body.get("new_password") or "")
            if len(new_password) < 4:
                self._send_json(400, {"ok": False, "error": "New password must be at least 4 characters."})
                return
            norm = normalize_phone(phone)
            matched_user = None
            for u in db["all_user_info"].values():
                if normalize_phone(u.get("phone", "")) == norm:
                    matched_user = u
                    break
            if not matched_user:
                self._send_json(404, {"ok": False, "error": "No account found for this phone number."})
                return
            if matched_user.get("safe_pin") != safe_pin:
                self._send_json(401, {"ok": False, "error": "Invalid Safe PIN."})
                return
            matched_user["password_hash"] = hash_password(new_password)
            save_db(db)
            self._send_json(200, {"ok": True, "message": "Password updated successfully."})
            return

        if path == "/api/contacts/save":
            user_id = body.get("userId", "user_uid_101")
            user = db["all_user_info"].get(user_id)
            if not user:
                self._send_json(404, {"ok": False, "error": "User not found."})
                return
            contact_id = body.get("contactId") or f"c_{str(uuid.uuid4())[:5]}"
            name = (body.get("name") or "").strip()
            phone = (body.get("phone") or "").strip()
            relation = (body.get("relation") or "Family").strip()
            primary_call = bool(body.get("primary_call", False))
            if not name or not phone:
                self._send_json(400, {"ok": False, "error": "Contact name and phone are required."})
                return
            if primary_call:
                for c in user["close_ones"].values():
                    c["primary_call"] = False
            user["close_ones"][contact_id] = {
                "contactId": contact_id,
                "name": name,
                "phone": phone,
                "relation": relation,
                "primary_call": primary_call,
                "verified": True,
            }
            save_db(db)
            self._send_json(200, {"ok": True, "db": sanitize_db(db)})
            return

        if path == "/api/contacts/delete":
            user_id = body.get("userId", "user_uid_101")
            contact_id = body.get("contactId")
            user = db["all_user_info"].get(user_id)
            if user and contact_id in user["close_ones"]:
                del user["close_ones"][contact_id]
                save_db(db)
            self._send_json(200, {"ok": True, "db": sanitize_db(db)})
            return

        if path == "/api/location":
            user_id = body.get("userId", "user_uid_101")
            user = db["all_user_info"].get(user_id)
            if not user:
                self._send_json(404, {"ok": False, "error": "User not found."})
                return
            loc = user["live_location"]
            if "latitude" in body:
                loc["latitude"] = float(body["latitude"])
            if "longitude" in body:
                loc["longitude"] = float(body["longitude"])
            if "accuracy" in body:
                loc["accuracy"] = int(body["accuracy"])
            if "battery_level" in body:
                loc["battery_level"] = int(body["battery_level"])
            if "source" in body:
                loc["source"] = str(body["source"])
            loc["capturedAt"] = utc_now_iso()
            for a in db.get("sosAlerts", []):
                if a.get("userId") == user_id and a.get("status") != "closed":
                    a["location"] = {
                        "latitude": loc["latitude"],
                        "longitude": loc["longitude"],
                        "accuracy": loc.get("accuracy", 15),
                        "capturedAt": loc["capturedAt"],
                    }
            save_db(db)
            self._send_json(200, {"ok": True, "db": sanitize_db(db)})
            return

        if path == "/api/settings":
            user_id = body.get("userId", "user_uid_101")
            user = db["all_user_info"].get(user_id)
            if not user:
                self._send_json(404, {"ok": False, "error": "User not found."})
                return
            for key, val in (body.get("settings") or {}).items():
                user["settings"][key] = val
            save_db(db)
            self._send_json(200, {"ok": True, "db": sanitize_db(db)})
            return

        if path == "/api/sos/trigger":
            user_id = body.get("userId", "user_uid_101")
            user = db["all_user_info"].get(user_id)
            if not user:
                self._send_json(404, {"ok": False, "error": "User not found."})
                return
            is_test = bool(body.get("isTest", False))
            trigger_source = body.get("triggerSource", "3s_hold_button")
            alert_id = f"alert_{str(uuid.uuid4())[:6]}"
            loc = user["live_location"]
            if not is_test:
                loc["sos_active"] = True
            loc["capturedAt"] = utc_now_iso()

            contacts = list(user["close_ones"].values())
            alert_record = {
                "alertId": alert_id,
                "userId": user_id,
                "userName": user["name"],
                "triggerSource": trigger_source,
                "isTest": is_test,
                "status": "sent",
                "startedAt": utc_now_iso(),
                "endedAt": None,
                "location": {
                    "latitude": loc["latitude"],
                    "longitude": loc["longitude"],
                    "accuracy": loc.get("accuracy", 15),
                    "capturedAt": loc["capturedAt"],
                },
                "notifiedCount": len(contacts),
            }
            db["sosAlerts"].insert(0, alert_record)

            for c in contacts:
                db["notificationLogs"].insert(
                    0,
                    {
                        "logId": f"notif_{str(uuid.uuid4())[:6]}",
                        "alertId": alert_id,
                        "recipientName": c["name"],
                        "recipientPhone": c["phone"],
                        "destinationType": "FCM + SMS Fallback",
                        "status": "sent" if not is_test else "test_sent",
                        "sentAt": utc_now_iso(),
                        "failureCode": None,
                    },
                )

            save_db(db)
            self._send_json(200, {"ok": True, "alert": alert_record, "db": sanitize_db(db)})
            return

        if path == "/api/sos/close":
            user_id = body.get("userId", "user_uid_101")
            alert_id = body.get("alertId")
            user = db["all_user_info"].get(user_id)
            if user:
                user["live_location"]["sos_active"] = False
            for a in db["sosAlerts"]:
                if (alert_id and a["alertId"] == alert_id) or (
                    not alert_id and a["userId"] == user_id and a["status"] != "closed"
                ):
                    a["status"] = "closed"
                    a["endedAt"] = utc_now_iso()
            save_db(db)
            self._send_json(200, {"ok": True, "db": sanitize_db(db)})
            return

        if path == "/api/reports/create":
            user_id = body.get("userId", "user_uid_101")
            user = db["all_user_info"].get(user_id)
            note = (body.get("note") or "").strip()
            if not note:
                self._send_json(400, {"ok": False, "error": "Report description is required."})
                return
            loc = user["live_location"] if user else {"latitude": 12.9141, "longitude": 74.8560}
            report = {
                "reportId": f"rep_{str(uuid.uuid4())[:5]}",
                "user_id": user_id,
                "user_name": user["name"] if user else "Unknown",
                "lat": loc["latitude"],
                "lng": loc["longitude"],
                "note": note,
                "status": "open",
                "createdAt": utc_now_iso(),
            }
            db["app_reports"].insert(0, report)
            save_db(db)
            self._send_json(200, {"ok": True, "report": report, "db": sanitize_db(db)})
            return

        if path == "/api/admin/features":
            features = body.get("features") or {}
            admin_id = body.get("adminId", "admin_01")
            for k, v in features.items():
                db["admin_features"][k] = v
            db["auditLogs"].insert(
                0,
                {
                    "logId": f"audit_{str(uuid.uuid4())[:6]}",
                    "adminId": admin_id,
                    "action": "UPDATE_FEATURE_FLAGS",
                    "targetId": ", ".join(features.keys()),
                    "timestamp": utc_now_iso(),
                },
            )
            save_db(db)
            self._send_json(200, {"ok": True, "db": sanitize_db(db)})
            return

        if path == "/api/admin/user-status":
            target_id = body.get("userId")
            new_status = body.get("status", "active")
            admin_id = body.get("adminId", "admin_01")
            if target_id in db["all_user_info"]:
                db["all_user_info"][target_id]["status"] = new_status
                db["auditLogs"].insert(
                    0,
                    {
                        "logId": f"audit_{str(uuid.uuid4())[:6]}",
                        "adminId": admin_id,
                        "action": f"SET_USER_{new_status.upper()}",
                        "targetId": target_id,
                        "timestamp": utc_now_iso(),
                    },
                )
                save_db(db)
            self._send_json(200, {"ok": True, "db": sanitize_db(db)})
            return

        if path == "/api/admin/report-status":
            report_id = body.get("reportId")
            new_status = body.get("status", "resolved")
            admin_id = body.get("adminId", "admin_01")
            for r in db["app_reports"]:
                if r["reportId"] == report_id:
                    r["status"] = new_status
                    db["auditLogs"].insert(
                        0,
                        {
                            "logId": f"audit_{str(uuid.uuid4())[:6]}",
                            "adminId": admin_id,
                            "action": f"SET_REPORT_{new_status.upper()}",
                            "targetId": report_id,
                            "timestamp": utc_now_iso(),
                        },
                    )
                    break
            save_db(db)
            self._send_json(200, {"ok": True, "db": sanitize_db(db)})
            return

        self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})


def main():
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("0.0.0.0", port), SOSAppHandler)
    print(f"SAFELINK Women Safety Alert System running at http://0.0.0.0:{port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
