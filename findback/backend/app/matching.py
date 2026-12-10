"""Smart Item Matching.

Scores a lost report against a found report from 0 to 100. The score is an estimate
that helps staff look in the right place. It is never proof of ownership: a claim must
still pass ownership verification before an item is released.

Weights (sum 100):
  category    35  same category, else 0
  color       15  same color word, else 0
  keywords    25  overlap of title + description words (Jaccard)
  location    15  overlap of location words (Jaccard)
  date        10  found on/after the loss date: full points within 3 days, falling to 0 at 30 days
"""
import re
from datetime import date

WEIGHTS = {"category": 35, "color": 15, "keywords": 25, "location": 15, "date": 10}

_STOP = {
    "a", "an", "the", "and", "or", "of", "in", "on", "at", "to", "with", "my", "is", "it",
    "was", "for", "near", "by", "from", "this", "that", "has", "have", "i", "lost", "found",
}


def _words(text: str | None) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", (text or "").lower()) if w not in _STOP and len(w) > 1}


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def _date_score(lost: date, found: date) -> float:
    gap = (found - lost).days
    if gap < -1:  # found before it was lost (1 day of slack for late reports)
        return 0.0
    gap = max(gap, 0)
    if gap <= 3:
        return 1.0
    if gap >= 30:
        return 0.0
    return 1 - (gap - 3) / 27


def score(lost: dict, found: dict) -> dict:
    parts = {
        "category": 1.0 if lost["category_id"] == found["category_id"] else 0.0,
        "color": 1.0 if lost.get("color") and found.get("color")
        and lost["color"].strip().lower() == found["color"].strip().lower() else 0.0,
        "keywords": _jaccard(
            _words(f"{lost['title']} {lost['description']}"),
            _words(f"{found['title']} {found['description']}"),
        ),
        "location": _jaccard(_words(lost["location"]), _words(found["location"])),
        "date": _date_score(lost["date_lost"], found["date_found"]),
    }
    breakdown = {k: round(v * WEIGHTS[k], 1) for k, v in parts.items()}
    total = round(sum(breakdown.values()), 1)
    return {"score": total, "breakdown": breakdown}


def rank(lost: dict, candidates: list[dict], minimum: float = 30.0) -> list[dict]:
    results = []
    for found in candidates:
        s = score(lost, found)
        if s["score"] >= minimum:
            results.append({**s, "found_item": found})
    results.sort(key=lambda r: r["score"], reverse=True)
    return results
