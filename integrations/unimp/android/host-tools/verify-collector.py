"""Verify the Android test fixture's redacted SDK upload receipts."""

import argparse
import json
from pathlib import Path


GUEST = "__UNI__834057E"
HOSTS = {"native": "com.example.unimpdemo", "cloud": "com.example.giounimpm0host"}
CUSTOM_IDENTITIES = {
    "unimp_android_first": "host",
    "unimp_android_after_login_a": "A",
    "unimp_android_after_switch_b": "B",
    "unimp_android_after_clear": "none",
    "unimp_android_detail": "none",
    "unimp_android_collection_probe": "none",
}
VIEW_EXPECTATIONS = {
    "auto-click": "VIEW_CLICK",
    "auto-switch": "VIEW_CHANGE",
    "auto-picker": "VIEW_CHANGE",
    "auto-input": "VIEW_CHANGE",
    "auto-password": "VIEW_CHANGE",
}


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def check(batches, fixture, retry):
    require(not any(batch["passwordLeak"] for batch in batches), "Password marker reached Collector")
    uploaded = [event for batch in batches if batch["status"] == 204 for event in batch["events"]]
    host = [event for event in uploaded if event["origin"] == HOSTS[fixture]
            and event.get("eventName") == "uni_mp_host_control"
            and event["identity"] == event["identityKey"] == "host"]
    require(host, "Host control event missing")
    start_time = min(event["timestamp"] for event in host)
    guest = [event for event in uploaded if event["origin"] == GUEST and event["timestamp"] >= start_time]
    require(all(event["platform"] == "Android" and event["dataSourceId"] == "unimp-android"
                for event in guest), "Guest attribution mismatch")

    pages = [event for event in guest if event["eventType"] == "PAGE"]
    page_count = len(pages)
    require(page_count and min(pages, key=lambda event: event["eventSequenceId"])["identity"] == "host",
            "First guest PAGE did not inherit host identity")
    page_links = {(event["path"], event.get("query"), event["timestamp"]): event["eventSequenceId"] for event in pages}

    def check_link(event):
        link = (event.get("path"), event.get("query"), event.get("pageShowTimestamp"))
        require(link in page_links and page_links[link] < event["eventSequenceId"],
                f"Missing accepted PAGE for guest event {event['eventSequenceId']}")

    custom_sequences = []
    for name, identity in CUSTOM_IDENTITIES.items():
        matches = [event for event in guest if event.get("eventName") == name]
        require(len(matches) == 1, f"Expected one successful upload for {name}, got {len(matches)}")
        event = matches[0]
        require(event["identity"] == event["identityKey"] == identity, f"Wrong execution-time identity for {name}")
        require(event.get("fixtureBuild") == "B01", f"Wrong guest build for {name}")
        query = "from=home" if name == "unimp_android_detail" else None
        require(event.get("query") == query, f"Unexpected page query for {name}")
        check_link(event)
        custom_sequences.append(event["eventSequenceId"])
    require(custom_sequences == sorted(set(custom_sequences)), "Unexpected order of guest custom events")

    attributes = [event for event in guest if event["eventType"] == "LOGIN_USER_ATTRIBUTES"]
    require(len(attributes) == 1 and attributes[0].get("fixtureAttributes") and
            attributes[0]["identity"] == attributes[0]["identityKey"] == "B", "Wrong user attributes")
    for element, event_type in VIEW_EXPECTATIONS.items():
        matches = [event for event in guest if event.get("element") == element]
        require(len(matches) == 1 and matches[0]["eventType"] == event_type, f"Wrong tracking for {element}")
        if element == "auto-password":
            require(matches[0].get("textState") == "empty", "Password event contains a value")
        if element in ("auto-input", "auto-switch", "auto-picker"):
            require(matches[0].get("textState") == "safe-fixture", f"Wrong fixture value for {element}")
        check_link(matches[0])
    require(not any(event.get("element") == "auto-sensitive" for event in guest), "Sensitive input was collected")

    recovered = []
    if retry:
        refused = [event for batch in batches if batch["status"] == 503 for event in batch["events"]
                   if event["timestamp"] >= start_time]
        recovered = sorted({event["eventSequenceId"] for event in refused if event in uploaded})
        require(recovered, "No rejected HTTP batch was later successfully delivered")
    return {"host": fixture, "guestPages": page_count, "guestCustomEvents": len(custom_sequences),
            "nativeEventTypes": sorted({event["eventType"] for event in guest}),
            "guestSequences": custom_sequences, "retriedSequences": recovered, "passwordLeak": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collector-log", type=Path, required=True)
    parser.add_argument("--host", choices=HOSTS, required=True)
    parser.add_argument("--after-line", type=int, default=0)
    parser.add_argument("--through-line", type=int)
    parser.add_argument("--expect-retry", action="store_true")
    args = parser.parse_args()
    lines = args.collector_log.read_text().splitlines()[args.after_line:args.through_line]
    report = check([json.loads(line) for line in lines], args.host, args.expect_retry)
    print(json.dumps(report, indent=2, ensure_ascii=False))
