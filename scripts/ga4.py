#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "google-auth>=2.0",
#   "requests>=2.31",
# ]
# ///
"""GA4 Admin + Data API helper for invention.cards using a property-scoped
service account (gitignored service-account.json in repo root).

Usage:
  uv run scripts/ga4.py properties
  uv run scripts/ga4.py dimensions [--property properties/123456]
  uv run scripts/ga4.py ensure-dimension --parameter site_locale --name "Site locale" --scope USER
  uv run scripts/ga4.py report --days 28 --by language
  uv run scripts/ga4.py report --days 28 --by locale
  uv run scripts/ga4.py report --days 28 --by page
  uv run scripts/ga4.py report --days 28 --by country
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import requests
from google.auth.transport.requests import Request
from google.oauth2 import service_account

ROOT = Path(__file__).resolve().parent.parent
SA_PATH = ROOT / "service-account.json"
MEASUREMENT_ID = "G-02307ST8RC"

SCOPES = [
    "https://www.googleapis.com/auth/analytics.edit",
    "https://www.googleapis.com/auth/analytics.readonly",
]
ADMIN_BASE = "https://analyticsadmin.googleapis.com/v1beta"
DATA_BASE = "https://analyticsdata.googleapis.com/v1beta"


def auth_headers() -> dict[str, str]:
    if not SA_PATH.exists():
        sys.exit(f"Missing {SA_PATH}. Create the service account key first.")
    creds = service_account.Credentials.from_service_account_file(str(SA_PATH), scopes=SCOPES)
    creds.refresh(Request())
    return {"Authorization": f"Bearer {creds.token}"}


def api_request(method: str, url: str, body: dict | None = None) -> dict:
    resp = requests.request(method, url, headers=auth_headers(), json=body, timeout=20)
    if not resp.ok:
        sys.exit(f"HTTP {resp.status_code} {method} {url}\n{resp.text}")
    return resp.json() if resp.text.strip() else {}


def list_properties() -> list[dict]:
    data = api_request("GET", f"{ADMIN_BASE}/accountSummaries")
    props = []
    for acct in data.get("accountSummaries", []):
        for p in acct.get("propertySummaries", []):
            props.append({
                "account": acct.get("displayName"),
                "property": p.get("property"),
                "displayName": p.get("displayName"),
            })
    return props


def resolve_property(explicit: str | None) -> str:
    if explicit:
        return explicit if explicit.startswith("properties/") else f"properties/{explicit}"
    props = list_properties()
    if not props:
        sys.exit(
            "No GA4 properties visible to this service account yet. "
            "Add its client_email in GA4 Admin -> Property Access Management."
        )
    if len(props) == 1:
        return props[0]["property"]
    # Disambiguate by matching measurement ID G-02307ST8RC on web data streams.
    for p in props:
        streams = api_request("GET", f"{ADMIN_BASE}/{p['property']}/dataStreams").get("dataStreams", [])
        for s in streams:
            mid = (s.get("webStreamData") or {}).get("measurementId")
            if mid == MEASUREMENT_ID:
                return p["property"]
    for p in props:
        if "invention" in (p.get("displayName") or "").lower():
            return p["property"]
    sys.exit(f"Multiple properties found; pass --property explicitly:\n{json.dumps(props, indent=2)}")


def cmd_properties(_args):
    props = list_properties()
    if not props:
        print("No GA4 properties accessible yet.")
        return
    for p in props:
        streams = api_request("GET", f"{ADMIN_BASE}/{p['property']}/dataStreams").get("dataStreams", [])
        mids = [
            (s.get("webStreamData") or {}).get("measurementId")
            for s in streams
            if (s.get("webStreamData") or {}).get("measurementId")
        ]
        print(f"{p['property']}  name={p['displayName']!r}  account={p['account']!r}  streams={mids}")


def cmd_dimensions(args):
    prop = resolve_property(args.property)
    data = api_request("GET", f"{ADMIN_BASE}/{prop}/customDimensions")
    dims = data.get("customDimensions", [])
    print(f"Custom dimensions on {prop} ({len(dims)}):")
    for d in dims:
        print(f"  {d.get('parameterName'):<24} scope={d.get('scope'):<6} name={d.get('displayName')!r} ({d.get('name')})")


def cmd_ensure_dimension(args):
    prop = resolve_property(args.property)
    data = api_request("GET", f"{ADMIN_BASE}/{prop}/customDimensions")
    for d in data.get("customDimensions", []):
        if d.get("parameterName") == args.parameter and d.get("scope") == args.scope:
            print(f"Already exists: {d.get('name')} ({d.get('displayName')!r}, scope={d.get('scope')})")
            return
    payload = {
        "parameterName": args.parameter,
        "displayName": args.name,
        "scope": args.scope,
    }
    if args.description:
        payload["description"] = args.description
    created = api_request("POST", f"{ADMIN_BASE}/{prop}/customDimensions", body=payload)
    print(f"Created custom dimension: {json.dumps(created, indent=2)}")


REPORT_DIMS = {
    "language": ["language"],
    "locale": ["customUser:site_locale", "language"],
    "page": ["pagePath"],
    "country": ["country"],
    "events": ["eventName"],
}


def cmd_report(args):
    prop = resolve_property(args.property)
    dims = REPORT_DIMS[args.by]
    body = {
        "dateRanges": [{"startDate": f"{args.days}daysAgo", "endDate": "today"}],
        "dimensions": [{"name": d} for d in dims],
        "metrics": [
            {"name": "activeUsers"},
            {"name": "sessions"},
            {"name": "engagedSessions"},
            {"name": "userEngagementDuration"},
            {"name": "screenPageViews"},
        ],
        "orderBys": [{"metric": {"metricName": "activeUsers"}, "desc": True}],
        "limit": args.limit,
    }
    data = api_request("POST", f"{DATA_BASE}/{prop}:runReport", body=body)
    rows = data.get("rows", [])
    print(f"Report ({args.by}, last {args.days}d) on {prop} — {len(rows)} row(s):")
    header = " | ".join(dims) + " | users | sessions | eng_rate | avg_eng_s | views"
    print(header)
    print("-" * max(len(header), 72))
    for r in rows:
        dvals = " | ".join(v["value"] for v in r.get("dimensionValues", []))
        mvals = [float(v["value"]) for v in r.get("metricValues", [])]
        users, sessions, eng_sessions, eng_dur, views = mvals
        eng_rate = (eng_sessions / sessions * 100) if sessions else 0.0
        avg_eng = (eng_dur / users) if users else 0.0
        print(f"{dvals} | {int(users)} | {int(sessions)} | {eng_rate:.0f}% | {avg_eng:.0f}s | {int(views)}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--property", default=None, help="GA4 property ID, e.g. properties/123456789")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("properties", help="List GA4 properties visible to service-account.json")
    sub.add_parser("dimensions", help="List custom dimensions")

    ed = sub.add_parser("ensure-dimension", help="Idempotently create a custom dimension")
    ed.add_argument("--parameter", required=True)
    ed.add_argument("--name", required=True)
    ed.add_argument("--scope", choices=["EVENT", "USER", "ITEM"], default="USER")
    ed.add_argument("--description", default="")

    rp = sub.add_parser("report", help="Run a quick GA4 summary report")
    rp.add_argument("--days", type=int, default=28)
    rp.add_argument("--by", choices=sorted(REPORT_DIMS), default="language")
    rp.add_argument("--limit", type=int, default=20)

    args = ap.parse_args()
    {
        "properties": cmd_properties,
        "dimensions": cmd_dimensions,
        "ensure-dimension": cmd_ensure_dimension,
        "report": cmd_report,
    }[args.cmd](args)


if __name__ == "__main__":
    main()
