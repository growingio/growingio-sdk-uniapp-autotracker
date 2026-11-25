"""Receive and redact UniMP fixture uploads from an adb reverse port or a test LAN."""

import argparse
import gzip
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO
import json
from pathlib import Path
import time
from urllib.parse import urlsplit


MAX_BODY = 2 * 1024 * 1024
COLLECT = "/v3/projects/gio-unimp-android/collect"
DEMO_DOMAINS = {
    "__UNI__834057E", "com.example.giounimpm0host", "com.example.unimpdemo",
    "com.example.giounimpm0host.iosnative", "com.growingio.analytics",
    "com.growingio.unimp.harmonyhost", "com.growingio.unimp.harmonyuniapp",
}
BUILD_MARKERS = {
    "GIO-UNIMP-ANDROID-20261120-B01": "B01",
    "GIO-UNIMP-MOBILE-20261120-C01": "C01",
}
ID_LABELS = {"unimp-user-a": "A", "unimp-user-b": "B", "fixture-host": "host"}
KEY_LABELS = {"unimp-user-key-a": "A", "unimp-user-key-b": "B", "fixture-key": "host"}
ELEMENTS = ("auto-click", "auto-switch", "auto-picker", "auto-input", "auto-password", "auto-sensitive")
EXPECTED_TEXT = {"auto-switch": "true", "auto-picker": "联调乙", "auto-input": "giowgttest"}
NAMES = {
    "uni_mp_host_control", "unimp_android_first", "unimp_android_after_login_a",
    "unimp_android_after_switch_b", "unimp_android_after_clear", "unimp_android_detail",
    "unimp_android_collection_probe",
}


def identity_label(value, labels):
    if value is None or value == "":
        return "none"
    return labels.get(value, "other") if isinstance(value, str) else "other"


def summarize(event, sessions, domains):
    fields = ("eventType", "eventSequenceId", "timestamp", "pageShowTimestamp", "platform", "dataSourceId")
    summary = {key: event[key] for key in fields if key in event}
    if event.get("appState") in ("FOREGROUND", "BACKGROUND"):
        summary["appState"] = event["appState"]
    domain = event.get("domain")
    summary["origin"] = domain if isinstance(domain, str) and domain in domains else "other"
    if event.get("eventName") in NAMES:
        summary["eventName"] = event["eventName"]
    if event.get("path") in ("/pages/home/index", "/pages/detail/index", "pages/home/index", "pages/detail/index"):
        summary["path"] = event["path"]
    if event.get("query") == "from=home":
        summary["query"] = "from=home"
    summary["identity"] = identity_label(event.get("userId"), ID_LABELS)
    summary["identityKey"] = identity_label(event.get("userKey"), KEY_LABELS)
    session = event.get("sessionId")
    if isinstance(session, str) and 0 < len(session) <= 128:
        summary["session"] = sessions.setdefault(session, len(sessions) + 1)
    xpath = event.get("xpath", "")
    for element in ELEMENTS:
        if element in xpath:
            summary["element"] = element
            break
    if "element" in summary:
        value = event.get("textValue")
        if not value:
            summary["textState"] = "empty"
        elif value == EXPECTED_TEXT.get(summary["element"]):
            summary["textState"] = "safe-fixture"
        else:
            summary["textState"] = "present"
    attributes = event.get("attributes") or {}
    fixture = attributes.get("fixture")
    if fixture in ("native", "uniapp", "harmony"):
        summary["fixture"] = "cloud" if fixture == "uniapp" and event.get("platform") == "Android" else fixture
    if attributes.get("demo_stage") == "android_guest" and attributes.get("demo_plan") == "unimp":
        summary["fixtureAttributes"] = True
    build = attributes.get("build")
    if isinstance(build, str) and build in BUILD_MARKERS:
        summary["fixtureBuild"] = BUILD_MARKERS[build]
    return summary


def serve(bind_address, port, output, hold_file, domains):
    sessions = {}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def respond(self, code):
            self.send_response(code)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_POST(self):
            if urlsplit(self.path).path != COLLECT:
                self.respond(404)
                return
            try:
                length = int(self.headers.get("Content-Length", ""))
                if not 0 < length <= MAX_BODY:
                    raise ValueError("invalid content length")
                data = self.rfile.read(length)
                if self.headers.get("Content-Encoding") == "gzip" or data.startswith(b"\x1f\x8b"):
                    with gzip.GzipFile(fileobj=BytesIO(data)) as payload:
                        data = payload.read(MAX_BODY + 1)
                    if len(data) > MAX_BODY:
                        raise ValueError("expanded body too large")
                events = json.loads(data)
                if not isinstance(events, list) or not all(isinstance(event, dict) for event in events):
                    raise ValueError("invalid batch")
                suppressed = hold_file is not None and hold_file.exists()
                entry = {"receivedAt": int(time.time() * 1000), "status": 503 if suppressed else 204,
                         "count": len(events), "passwordLeak": b"giowgtsecret" in data,
                         "events": [summarize(event, sessions, domains) for event in events]}
            except (ValueError, TypeError, AttributeError, OSError, EOFError):
                self.respond(400)
                print("Rejected malformed fixture batch", flush=True)
                return
            with output.open("a", encoding="utf-8") as log:
                log.write(json.dumps(entry, ensure_ascii=False) + "\n")
            self.respond(entry["status"])

    with HTTPServer((bind_address, port), Handler) as server:
        print(f"Listening on {bind_address}:{port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bind-address", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18799)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--hold-file", type=Path)
    parser.add_argument("--host-domain", action="append", default=[])
    args = parser.parse_args()
    serve(args.bind_address, args.port, args.output, args.hold_file, DEMO_DOMAINS | set(args.host_domain))
