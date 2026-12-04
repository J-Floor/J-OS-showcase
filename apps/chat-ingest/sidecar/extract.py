"""Spans (GLiNER2) and date resolution (dateparser) for the chat extractor. Reads one JSON request on stdin."""
import json
import sys
from datetime import datetime

import dateparser

DATE_SETTINGS_BASE = {"PREFER_DATES_FROM": "future", "DATE_ORDER": "DMY", "TIMEZONE": "Europe/Zurich", "RETURN_AS_TIMEZONE_AWARE": False}


def resolve_date(phrase: str, base_iso: str) -> str | None:
    base = datetime.fromisoformat(base_iso)
    parsed = dateparser.parse(phrase, settings={**DATE_SETTINGS_BASE, "RELATIVE_BASE": base.replace(hour=0, minute=0, second=0, microsecond=0)})
    if parsed is None:
        return None
    has_time = parsed.hour != 0 or parsed.minute != 0
    return parsed.strftime("%Y-%m-%dT%H:%M") if has_time else parsed.strftime("%Y-%m-%d")


def spans(requests: list[dict]) -> dict:
    from gliner2 import GLiNER2  # heavy import only when spans are asked for

    model = GLiNER2.from_pretrained("fastino/gliner2-base-v1")
    out = {}
    for request in requests:
        result = model.extract_entities(request["text"], request["labels"], include_spans=True)
        out[request["id"]] = {label: [{"text": s["text"], "start": s["start"], "end": s["end"]} for s in found] for label, found in result["entities"].items()}
    return out


def main() -> None:
    request = json.load(sys.stdin)
    if request["op"] == "dates":
        json.dump({r["id"]: resolve_date(r["phrase"], r["base"]) for r in request["items"]}, sys.stdout)
    elif request["op"] == "spans":
        json.dump(spans(request["items"]), sys.stdout)
    else:
        raise SystemExit(f"unknown op {request['op']}")


if __name__ == "__main__":
    main()
