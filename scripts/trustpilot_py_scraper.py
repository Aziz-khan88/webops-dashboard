#!/usr/bin/env python3
"""OpsPulse bridge for the `trustpilot-scraper` PyPI library (requests + BeautifulSoup).

Usage:
  Live scrape:
    python scripts/trustpilot_py_scraper.py --mode live --target https://www.trustpilot.com/review/example.com --max-pages 3 --delay 1.5 --timeout 20

  Parse saved HTML from stdin:
    python scripts/trustpilot_py_scraper.py --mode parse-html < saved_page.html

Outputs a single JSON object to stdout. Never attempts to bypass WAF/anti-bot checks;
reports `status: "blocked"` when `TrustpilotBlockedError` is raised.
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

from trustpilot_scraper import (
    TrustpilotBlockedError,
    TrustpilotError,
    TrustpilotParseError,
    normalize_review,
    parse_next_data,
    parse_reviews_html,
    scrape_trustpilot_reviews,
)


def _extract_meta(next_data: dict[str, Any]) -> dict[str, Any]:
    props = (next_data.get("props") or {}).get("pageProps") or {}
    bu = props.get("businessUnit") or {}
    filters = props.get("filters") or {}
    pagination = filters.get("pagination") or {}
    ratings = (filters.get("reviewStatistics") or {}).get("ratings") or {}

    stars_distribution: dict[str, int] = {}
    mapping = [("5", "five"), ("4", "four"), ("3", "three"), ("2", "two"), ("1", "one")]
    for star_key, field in mapping:
        val = ratings.get(field)
        if isinstance(val, int):
            stars_distribution[star_key] = val

    return {
        "businessName": str(bu.get("displayName") or ""),
        "trustScore": "" if bu.get("trustScore") is None else str(bu.get("trustScore")),
        "totalReviews": bu.get("numberOfReviews")
        if isinstance(bu.get("numberOfReviews"), int)
        else pagination.get("totalCount")
        if isinstance(pagination.get("totalCount"), int)
        else None,
        "totalPages": pagination.get("totalPages")
        if isinstance(pagination.get("totalPages"), int)
        else 1,
        "starsDistribution": stars_distribution,
    }


def run_live(target: str, max_pages: int, delay: float, timeout: float) -> dict[str, Any]:
    try:
        reviews = scrape_trustpilot_reviews(
            target,
            max_pages=max_pages,
            delay=delay,
            extended=True,
            timeout=timeout,
        )
        return {
            "ok": True,
            "status": "ok",
            "library": "trustpilot-scraper",
            "pagesScraped": max(1, (len(reviews) + 19) // 20) if reviews else 1,
            "reviews": reviews,
        }
    except TrustpilotBlockedError as exc:
        return {
            "ok": False,
            "status": "blocked",
            "library": "trustpilot-scraper",
            "httpStatus": exc.status_code or 403,
            "retryAfter": exc.retry_after,
            "error": str(exc),
        }
    except TrustpilotParseError as exc:
        return {
            "ok": False,
            "status": "error",
            "library": "trustpilot-scraper",
            "error": str(exc),
        }
    except TrustpilotError as exc:
        msg = str(exc)
        if "page not found" in msg.lower() or "404" in msg:
            return {
                "ok": False,
                "status": "not_found",
                "library": "trustpilot-scraper",
                "httpStatus": 404,
                "error": msg,
            }
        return {
            "ok": False,
            "status": "error",
            "library": "trustpilot-scraper",
            "error": msg,
        }


def run_parse_html(html: str) -> dict[str, Any]:
    try:
        next_data = parse_next_data(html)
        raw_reviews = parse_reviews_html(html)
        reviews = [normalize_review(r, extended=True) for r in raw_reviews]
        meta = _extract_meta(next_data)
        return {
            "ok": True,
            "status": "ok",
            "library": "trustpilot-scraper",
            **meta,
            "reviews": reviews,
        }
    except TrustpilotBlockedError as exc:
        return {
            "ok": False,
            "status": "blocked",
            "library": "trustpilot-scraper",
            "httpStatus": exc.status_code or 403,
            "retryAfter": exc.retry_after,
            "error": str(exc),
        }
    except (TrustpilotParseError, TrustpilotError, ValueError) as exc:
        return {
            "ok": False,
            "status": "error",
            "library": "trustpilot-scraper",
            "error": str(exc),
        }


def main() -> int:
    parser = argparse.ArgumentParser(description="OpsPulse trustpilot-scraper Python bridge")
    parser.add_argument("--mode", choices=["live", "parse-html"], required=True)
    parser.add_argument("--target", default="")
    parser.add_argument("--max-pages", type=int, default=3)
    parser.add_argument("--delay", type=float, default=1.5)
    parser.add_argument("--timeout", type=float, default=20.0)
    args = parser.parse_args()

    if args.mode == "live":
        if not args.target.strip():
            result = {
                "ok": False,
                "status": "error",
                "library": "trustpilot-scraper",
                "error": "Missing --target URL or domain",
            }
        else:
            result = run_live(args.target.strip(), args.max_pages, args.delay, args.timeout)
    else:
        html = sys.stdin.read()
        result = run_parse_html(html)

    sys.stdout.write(json.dumps(result, ensure_ascii=False))
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
