# version: 1.4.1
"""Live Music Player - rehearsal remote control.

A single HTTP Cloud Run function (entry point: ``remote``) backed by Firestore.

The laptop player (player.html, Rehearsal mode) polls this site; a phone pairs with
the 6-digit code shown on the laptop and sends commands that the laptop picks up on
its next poll. Show mode never contacts this site.

Routes
  GET  /                      phone remote page (remote.html)
  POST /api/player/register   laptop: start a rehearsal session (song list + pairing code)
  POST /api/player/poll       laptop: report status, collect queued commands (Bearer token)
  OPTIONS /api/player/*       CORS preflight (the player runs from a local file)
  POST /api/remote/pair       phone: exchange the 6-digit code for a signed cookie
  GET  /api/remote/state      phone: song list and live status
  POST /api/remote/command    phone: queue a command (CSRF token required)
  POST /api/remote/logout     phone: unpair this phone

Firestore (collection names carry COLLECTION_PREFIX, default "lmp_")
  lmp_config/app        {cookieKey}  - signing key, created automatically on first use
  lmp_session/current   the single active rehearsal session
"""

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
from urllib.parse import urlparse

import functions_framework
from flask import make_response
from google.cloud import firestore

# ----------------------------------------------------------------------------
# Settings
# ----------------------------------------------------------------------------
_prefix = os.environ.get("COLLECTION_PREFIX", "lmp_")
PREFIX = _prefix if re.fullmatch(r"[A-Za-z0-9_]{0,20}", _prefix) else "lmp_"
DATABASE = os.environ.get("FIRESTORE_DATABASE", "(default)")


def _file_version(path, pattern):
    """Read a file's version from its first-line version comment (shown on the phone page)."""
    try:
        with open(path, "rb") as fh:
            m = re.search(pattern, fh.readline().decode("utf-8", "replace"))
        return m.group(1) if m else "unknown"
    except OSError:
        return "unknown"


SERVER_VERSION = _file_version(os.path.abspath(__file__), r"#\s*version:\s*([0-9A-Za-z.\-]{1,20})")

CONFIG_DOC = (PREFIX + "config", "app")
SESSION_DOC = (PREFIX + "session", "current")

COOKIE_NAME = "lmp_phone"
COOKIE_MAX_AGE = 30 * 24 * 3600          # phones stay paired for 30 days (or until the code changes)
MAX_BODY = 256 * 1024
MAX_SONGS = 500
PAIR_MAX_FAILS = 10                      # wrong codes allowed per window...
PAIR_WINDOW = 10 * 60                    # ...of 10 minutes
STATUS_HEARTBEAT = 5                     # seconds between status writes when nothing changes
PHONE_ACTIVE = 60                        # a phone counts as active if it checked in this recently
PHONE_SEEN_WRITE = 15                    # record a phone's check-in at most this often (fewer writes)
PHONE_FORGET = 7 * 24 * 3600             # drop phones not seen for a week
KEEP_COMMANDS = 50
ACTIONS = {"play", "pause", "next", "prev", "back", "restart", "cue", "cueplay"}   # cueplay = cue a song and play it
PLAY_STATES = {"stopped", "playing", "paused"}

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Strict-Transport-Security": "max-age=31536000",
    "X-Frame-Options": "DENY",
    "Cache-Control": "no-store",
}

# ----------------------------------------------------------------------------
# Firestore access (kept in a few small helpers)
# ----------------------------------------------------------------------------
_client = None


def _db():
    global _client
    if _client is None:
        _client = firestore.Client(database=DATABASE)
    return _client


def _ref(doc):
    return _db().collection(doc[0]).document(doc[1])


def _read(doc):
    snap = _ref(doc).get()
    return snap.to_dict() if snap.exists else None


def _update(doc, fields):
    _ref(doc).update(fields)


def _transact(doc, mutate):
    """Atomically read a document, pass its data (or None) to mutate(), and write back.

    mutate(data) returns (new_data_or_None, result); None means "don't write".
    """
    ref = _ref(doc)

    @firestore.transactional
    def run(transaction):
        snap = ref.get(transaction=transaction)
        new, result = mutate(snap.to_dict() if snap.exists else None)
        if new is not None:
            transaction.set(ref, new)
        return result

    return run(_db().transaction())


# ----------------------------------------------------------------------------
# Secrets, signing and hashing
# ----------------------------------------------------------------------------
_key = None


def _secret_key():
    """Signing key, stored in Firestore (never in code); created on first use."""
    global _key
    if _key is None:
        def mutate(data):
            existing = (data or {}).get("cookieKey")
            if isinstance(existing, str) and re.fullmatch(r"[0-9a-f]{64}", existing):
                return None, existing
            new = dict(data or {})
            new["cookieKey"] = secrets.token_hex(32)
            return new, new["cookieKey"]
        _key = bytes.fromhex(_transact(CONFIG_DOC, mutate))
    return _key


def _b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _sign(purpose, value):
    return _b64(hmac.new(_secret_key(), purpose.encode() + b":" + value.encode(), hashlib.sha256).digest())


def _code_hash(code):
    return hmac.new(_secret_key(), b"code:" + code.encode(), hashlib.sha256).hexdigest()


def _token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _phone_id(nonce):
    """Short, field-name-safe id for a paired phone (used in the session's `phones` map)."""
    return hashlib.sha256(nonce.encode()).hexdigest()[:16]


def _phones_summary(doc, now):
    """{active, paired, lastSeenAgo} for the phones paired with the current code."""
    seen = [float(t) for t in (doc.get("phones") or {}).values() if isinstance(t, (int, float))]
    return {
        "active": sum(1 for t in seen if now - t <= PHONE_ACTIVE),
        "paired": len(seen),
        "lastSeenAgo": round(now - max(seen), 1) if seen else None,
    }


def _make_phone_cookie(epoch, nonce):
    """Return (cookie_value, phone_payload) for a newly paired phone."""
    phone = {"e": epoch, "x": int(time.time()) + COOKIE_MAX_AGE, "n": nonce}
    payload = _b64(json.dumps(phone).encode())
    return payload + "." + _sign("phone", payload), phone


def _read_phone_cookie(request):
    """Return the verified phone payload {e, x, n}, or None."""
    value = request.cookies.get(COOKIE_NAME, "")
    if not value or len(value) > 512 or "." not in value:
        return None
    payload, sig = value.rsplit(".", 1)
    if not hmac.compare_digest(sig, _sign("phone", payload)):
        return None
    try:
        data = json.loads(_unb64(payload))
    except (ValueError, TypeError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("x"), int) or data["x"] < time.time():
        return None
    if not isinstance(data.get("e"), int) or not isinstance(data.get("n"), str):
        return None
    return data


def _csrf_for(phone):
    return _sign("csrf", phone["n"])


# ----------------------------------------------------------------------------
# Request / response helpers
# ----------------------------------------------------------------------------
def _add_cors(resp):
    # The player is a local file (Origin "null") and authenticates with a bearer
    # token, never cookies, so a wildcard origin is safe for /api/player/* only.
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    resp.headers["Access-Control-Max-Age"] = "600"
    return resp


def _json(data, status=200, cors=False):
    resp = make_response(json.dumps(data, separators=(",", ":")), status)
    resp.headers["Content-Type"] = "application/json"
    for name, value in SECURITY_HEADERS.items():
        resp.headers[name] = value
    return _add_cors(resp) if cors else resp


def _err(message, status, cors=False):
    return _json({"error": message}, status, cors)


def _body(request):
    """Parse a small JSON object body, or return None."""
    if request.content_length is not None and request.content_length > MAX_BODY:
        return None
    raw = request.get_data(cache=False)
    if not raw or len(raw) > MAX_BODY:
        return None
    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None
    return data if isinstance(data, dict) else None


def _same_origin(request):
    """Phone POSTs must come from this site's own page."""
    if request.headers.get("Sec-Fetch-Site", "same-origin") not in ("same-origin", "none"):
        return False
    origin = request.headers.get("Origin")
    return bool(origin) and urlparse(origin).netloc == request.host


def _text(value, limit):
    return value.replace("\x00", "").strip()[:limit] if isinstance(value, str) else ""


def _num(value, low, high, default=0.0):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value:
        return default
    return max(low, min(high, float(value)))


def _bearer(request):
    auth = request.headers.get("Authorization", "")
    token = auth[7:].strip() if auth.startswith("Bearer ") else ""
    return token if 20 <= len(token) <= 200 else ""


def _connected(doc, now):
    poll = _num(doc.get("pollSeconds"), 1, 60, 2)
    return now - float(doc.get("playerSeenAt", 0)) <= max(15.0, poll * 3 + 6)


# ----------------------------------------------------------------------------
# Laptop player endpoints
# ----------------------------------------------------------------------------
def player_register(request):
    data = _body(request)
    if data is None:
        return _err("Bad request", 400, cors=True)
    code = data.get("code")
    if not isinstance(code, str) or not re.fullmatch(r"\d{6}", code):
        return _err("The pairing code must be 6 digits", 400, cors=True)
    songs_in = data.get("songs")
    if not isinstance(songs_in, list) or len(songs_in) > MAX_SONGS:
        return _err("Bad song list", 400, cors=True)
    songs = []
    for song in songs_in:
        if not isinstance(song, dict):
            return _err("Bad song list", 400, cors=True)
        songs.append({
            "title": _text(song.get("title"), 200) or "Untitled",
            "notes": _text(song.get("notes"), 2000),
            "length": round(_num(song.get("length"), 0, 86400), 1),
            "loop": song.get("loop") is True,
        })
    show_name = _text(data.get("showName"), 120)
    poll = int(_num(data.get("pollSeconds"), 1, 60, 2))
    player_id = data.get("playerId") if isinstance(data.get("playerId"), str) else ""
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", player_id):
        player_id = ""
    player_id_hash = _token_hash(player_id) if player_id else ""
    force = data.get("force") is True
    token = secrets.token_urlsafe(32)
    code_hash = _code_hash(code)
    now = time.time()

    def mutate(cur):
        # Only one player can use the phone remote at a time. Don't silently take over
        # from a different player that is still active, unless asked to ("Take over").
        if (cur and not force and cur.get("playerTokenHash") and _connected(cur, now)
                and (not player_id_hash or cur.get("playerIdHash") != player_id_hash)):
            return None, ("busy", {"showName": cur.get("showName", ""),
                                   "seenAgo": round(max(0.0, now - float(cur.get("playerSeenAt", 0))), 1)})
        cur = cur or {}
        epoch = int(cur.get("epoch", 0))
        phones = {k: v for k, v in (cur.get("phones") or {}).items()
                  if isinstance(v, (int, float)) and now - v <= PHONE_FORGET}
        if cur.get("codeHash") != code_hash:
            epoch += 1                    # a new code unpairs every phone
            phones = {}
        seq = int(cur.get("cmdSeq", 0))
        new = {
            "showName": show_name,
            "songs": songs,
            "codeHash": code_hash,
            "epoch": epoch,
            "playerTokenHash": _token_hash(token),
            "playerIdHash": player_id_hash,   # which player (browser tab) owns the session
            "pollSeconds": poll,
            "registeredAt": now,
            "playerSeenAt": now,
            "status": {"index": 0, "playState": "stopped", "elapsed": 0.0, "length": 0.0},
            "statusAt": now,
            "commands": [],
            "cmdSeq": seq,
            "ackSeq": seq,                # last command the laptop has carried out
            "pairFails": int(cur.get("pairFails", 0)),
            "pairWindowStart": float(cur.get("pairWindowStart", 0)),
            "phones": phones,             # phone id -> last check-in time
        }
        return new, ("ok", seq)

    outcome, value = _transact(SESSION_DOC, mutate)
    if outcome == "busy":
        return _json({"error": "busy", "showName": value["showName"], "seenAgo": value["seenAgo"]}, 409, cors=True)
    return _json({"playerToken": token, "lastSeq": value}, cors=True)


def player_poll(request):
    token = _bearer(request)
    data = _body(request)
    if not token or data is None:
        return _err("Bad request", 400, cors=True)
    doc = _read(SESSION_DOC)
    if not doc:
        return _err("Session ended", 401, cors=True)
    if not hmac.compare_digest(str(doc.get("playerTokenHash", "")), _token_hash(token)):
        # Another player has started (or taken over) the rehearsal session.
        return _json({"error": "replaced", "showName": doc.get("showName", "")}, 409, cors=True)

    ack = int(_num(data.get("ack"), 0, 1e12))
    raw = data.get("status") if isinstance(data.get("status"), dict) else {}
    status = {
        "index": int(_num(raw.get("index"), -1, MAX_SONGS, -1)),
        "playState": raw.get("playState") if raw.get("playState") in PLAY_STATES else "stopped",
        "elapsed": round(_num(raw.get("elapsed"), 0, 86400), 1),
        "length": round(_num(raw.get("length"), 0, 86400), 1),
    }

    # Write only when something changed, the position drifted, or as a heartbeat,
    # to keep Firestore writes low.
    now = time.time()
    old = doc.get("status") or {}
    since = now - float(doc.get("statusAt", 0))
    expected = float(old.get("elapsed", 0)) + (since if old.get("playState") == "playing" else 0)
    changed = (old.get("index"), old.get("playState")) != (status["index"], status["playState"])
    acked = int(doc.get("ackSeq", 0)) != ack
    if changed or acked or since >= STATUS_HEARTBEAT or abs(expected - status["elapsed"]) > 1.5:
        # ackSeq is stored with the status it produced, so the phone knows when
        # the laptop has caught up with its commands.
        _update(SESSION_DOC, {"status": status, "statusAt": now, "playerSeenAt": now, "ackSeq": ack})

    ttl = max(30.0, _num(doc.get("pollSeconds"), 1, 60, 2) * 2 + 10)
    commands = [
        {"seq": c["seq"], "action": c["action"], "index": c.get("index")}
        for c in doc.get("commands") or []
        if isinstance(c, dict) and c.get("seq", 0) > ack and now - float(c.get("at", 0)) <= ttl
    ]
    # Tell the laptop whether a phone is actually there, not just whether the website is.
    return _json({"commands": commands, "phones": _phones_summary(doc, now)}, cors=True)


# ----------------------------------------------------------------------------
# Phone endpoints
# ----------------------------------------------------------------------------
def remote_pair(request):
    if not _same_origin(request):
        return _err("Forbidden", 403)
    data = _body(request) or {}
    code = re.sub(r"\s", "", data.get("code", "")) if isinstance(data.get("code"), str) else ""
    code_hash = _code_hash(code) if re.fullmatch(r"\d{6}", code) else None
    now = time.time()
    nonce = secrets.token_urlsafe(16)

    def mutate(cur):
        if not cur:
            return None, ("nosession", 0)
        fails = int(cur.get("pairFails", 0))
        start = float(cur.get("pairWindowStart", 0))
        if now - start > PAIR_WINDOW:
            fails, start = 0, now
        if fails >= PAIR_MAX_FAILS:
            return None, ("locked", int(start + PAIR_WINDOW - now))
        if code_hash and hmac.compare_digest(str(cur.get("codeHash", "")), code_hash):
            phones = dict(cur.get("phones") or {})
            phones[_phone_id(nonce)] = now       # this phone counts as seen straight away
            cur["phones"] = phones
            return cur, ("ok", int(cur.get("epoch", 0)))
        cur["pairFails"] = fails + 1
        cur["pairWindowStart"] = start
        return cur, ("bad", 0)

    outcome, value = _transact(SESSION_DOC, mutate)
    if outcome == "nosession":
        return _err("The laptop isn't in Rehearsal mode yet.", 409)
    if outcome == "locked":
        minutes = max(1, (value + 59) // 60)
        return _err("Too many wrong codes. Try again in %d minute%s." % (minutes, "" if minutes == 1 else "s"), 429)
    if outcome == "bad":
        time.sleep(0.5)                   # slows down guessing
        return _err("That code isn't right. Check the code on the laptop.", 403)

    cookie, phone = _make_phone_cookie(value, nonce)
    resp = _json({"ok": True, "csrf": _csrf_for(phone)})
    resp.set_cookie(COOKIE_NAME, cookie, max_age=COOKIE_MAX_AGE, secure=True,
                    httponly=True, samesite="Strict", path="/")
    return resp


def _paired(request):
    """Return (phone, session_doc) if this phone is paired with the current session."""
    phone = _read_phone_cookie(request)
    if not phone:
        return None, None
    doc = _read(SESSION_DOC)
    if not doc or int(doc.get("epoch", -1)) != phone["e"]:
        return None, None
    return phone, doc


def remote_state(request):
    phone, doc = _paired(request)
    if not phone:
        return _err("Not paired", 401)
    now = time.time()
    # Record that this phone checked in (throttled to keep Firestore writes low).
    pid = _phone_id(phone["n"])
    if now - float((doc.get("phones") or {}).get(pid, 0)) >= PHONE_SEEN_WRITE:
        _update(SESSION_DOC, {"phones." + pid: now})
    return _json({
        "showName": doc.get("showName", ""),
        "songs": doc.get("songs") or [],
        "status": doc.get("status") or {},
        "statusAge": max(0.0, now - float(doc.get("statusAt", now))),
        "playerAge": max(0.0, now - float(doc.get("playerSeenAt", 0))),
        "connected": _connected(doc, now),
        "pollSeconds": int(_num(doc.get("pollSeconds"), 1, 60, 2)),
        "ackSeq": int(doc.get("ackSeq", 0)),
        "csrf": _csrf_for(phone),
    })


def _check_csrf(request, phone):
    sent = request.headers.get("X-CSRF-Token", "")
    return bool(sent) and hmac.compare_digest(sent, _csrf_for(phone))


def remote_command(request):
    if not _same_origin(request):
        return _err("Forbidden", 403)
    phone = _read_phone_cookie(request)
    if not phone:
        return _err("Not paired", 401)
    if not _check_csrf(request, phone):
        return _err("Forbidden", 403)
    data = _body(request)
    if data is None or data.get("action") not in ACTIONS:
        return _err("Unknown command", 400)
    action = data["action"]
    index = data.get("index")
    now = time.time()

    def mutate(cur):
        if not cur or int(cur.get("epoch", -1)) != phone["e"]:
            return None, ("unpaired", 0)
        idx = None
        if action in ("cue", "cueplay"):
            if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < len(cur.get("songs") or []):
                return None, ("badindex", 0)
            idx = index
        seq = int(cur.get("cmdSeq", 0)) + 1
        commands = [c for c in (cur.get("commands") or []) if isinstance(c, dict)][-(KEEP_COMMANDS - 1):]
        commands.append({"seq": seq, "action": action, "index": idx, "at": now})
        cur["commands"] = commands
        cur["cmdSeq"] = seq
        return cur, ("ok", seq)

    outcome, seq = _transact(SESSION_DOC, mutate)
    if outcome == "unpaired":
        return _err("Not paired", 401)
    if outcome == "badindex":
        return _err("Unknown song", 400)
    return _json({"ok": True, "seq": seq})


def remote_logout(request):
    if not _same_origin(request):
        return _err("Forbidden", 403)
    phone = _read_phone_cookie(request)
    if phone and not _check_csrf(request, phone):
        return _err("Forbidden", 403)
    resp = _json({"ok": True})
    resp.delete_cookie(COOKIE_NAME, path="/", secure=True, httponly=True, samesite="Strict")
    return resp


REMOTE_ROUTES = {
    ("POST", "/api/remote/pair"): remote_pair,
    ("GET", "/api/remote/state"): remote_state,
    ("POST", "/api/remote/command"): remote_command,
    ("POST", "/api/remote/logout"): remote_logout,
}

# ----------------------------------------------------------------------------
# Phone page (remote.html) - served with a strict CSP built from hashes of its
# own inline <style> and <script>, so nothing else can run on the page.
# ----------------------------------------------------------------------------
_page_cache = None


def _page():
    global _page_cache
    if _page_cache is None:
        page_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "remote.html")
        with open(page_path, "rb") as fh:
            html = fh.read().decode("utf-8")
        page_version = _file_version(page_path, r"<!--\s*version:\s*([0-9A-Za-z.\-]{1,20})\s*-->")
        html = html.replace("__PAGE_VERSION__", page_version).replace("__SERVER_VERSION__", SERVER_VERSION)

        def hashes(tag):
            # Browsers hash inline code after turning CRLF into LF, so do the same.
            text = html.replace("\r\n", "\n").replace("\r", "\n")
            blocks = re.findall(r"<%s>(.*?)</%s>" % (tag, tag), text, flags=re.S)
            return " ".join("'sha256-%s'" % base64.b64encode(hashlib.sha256(b.encode()).digest()).decode()
                            for b in blocks)

        csp = ("default-src 'none'; script-src %s; style-src %s; img-src 'self' data:; "
               "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
               % (hashes("script"), hashes("style")))
        _page_cache = (html, csp)
    html, csp = _page_cache
    resp = make_response(html, 200)
    resp.headers["Content-Type"] = "text/html; charset=utf-8"
    resp.headers["Content-Security-Policy"] = csp
    for name, value in SECURITY_HEADERS.items():
        resp.headers[name] = value
    return resp


# ----------------------------------------------------------------------------
# Entry point
# ----------------------------------------------------------------------------
@functions_framework.http
def remote(request):
    path = request.path or "/"
    is_player = "/api/player/" in path
    try:
        if "/api/" in path:
            route = path[path.index("/api/"):].rstrip("/")
            if is_player:
                if request.method == "OPTIONS":
                    return _add_cors(make_response("", 204))
                if request.method != "POST":
                    return _err("Method not allowed", 405, cors=True)
                if route == "/api/player/register":
                    return player_register(request)
                if route == "/api/player/poll":
                    return player_poll(request)
                return _err("Not found", 404, cors=True)
            handler = REMOTE_ROUTES.get((request.method, route))
            return handler(request) if handler else _err("Not found", 404)
        if request.method not in ("GET", "HEAD"):
            return _err("Method not allowed", 405)
        if "." in path.rsplit("/", 1)[-1]:
            return _err("Not found", 404)          # e.g. /favicon.ico
        return _page()
    except Exception:  # never expose internals to the client
        logging.exception("Unhandled error on %s %s", request.method, path)
        return _err("Something went wrong. Please try again.", 500, cors=is_player)
