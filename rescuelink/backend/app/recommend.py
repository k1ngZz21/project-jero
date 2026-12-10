"""Smart Emergency Resource Allocation (recommendation only).

Ranks responders for an incident. The dispatcher reviews the list and decides; nothing here
dispatches anyone automatically.

Score out of 100:
  qualifications 35  share of the incident's required skills the responder has
  distance       30  straight-line (haversine) distance; full points at 0 km, zero at 30 km or more
  equipment      20  share of the requested resource types the responder carries
  priority fit   15  responder level against the level the priority needs
                     (low/medium need 1, high needs 2, critical needs 3)
Responders who are not 'available' are listed separately with the reason and get no score.
"""
from math import asin, cos, radians, sin, sqrt

from .schemas import CATEGORY_SKILLS

WEIGHTS = {"qualifications": 35, "distance": 30, "equipment": 20, "priority_fit": 15}
NEEDED_LEVEL = {"low": 1, "medium": 1, "high": 2, "critical": 3}
MAX_KM = 30.0


def haversine_km(a: dict, b: dict) -> float:
    lat1, lng1, lat2, lng2 = map(radians, (a["lat"], a["lng"], b["lat"], b["lng"]))
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lng2 - lng1) / 2) ** 2
    return 6371.0 * 2 * asin(sqrt(h))


def required_skills(incident: dict) -> list[str]:
    return incident.get("required_skills") or CATEGORY_SKILLS.get(incident["category"], ["first_aid"])


def recommend(incident: dict, responders: list[dict]) -> dict:
    skills = set(required_skills(incident))
    needed_types = {r["type"] for r in incident.get("required_resources", [])}
    ranked, unavailable = [], []
    for r in responders:
        km = haversine_km(incident["location"], r["location"])
        if r["status"] != "available":
            unavailable.append({"responder": r, "reason": f"status is {r['status']}", "distance_km": round(km, 2)})
            continue
        parts = {
            "qualifications": len(skills & set(r["skills"])) / len(skills) if skills else 1.0,
            "distance": max(0.0, 1 - km / MAX_KM),
            "equipment": len(needed_types & set(r.get("equipment", []))) / len(needed_types) if needed_types else 1.0,
            "priority_fit": min(1.0, r["level"] / NEEDED_LEVEL[incident["priority"]]),
        }
        breakdown = {k: round(v * WEIGHTS[k], 1) for k, v in parts.items()}
        ranked.append({
            "responder": r,
            "score": round(sum(breakdown.values()), 1),
            "breakdown": breakdown,
            "distance_km": round(km, 2),
            "matched_skills": sorted(skills & set(r["skills"])),
            "missing_skills": sorted(skills - set(r["skills"])),
        })
    ranked.sort(key=lambda x: (-x["score"], x["distance_km"]))
    return {
        "notice": "Recommendation only. A dispatcher must review and confirm every assignment.",
        "required_skills": sorted(skills),
        "weights": WEIGHTS,
        "recommended": ranked,
        "unavailable": unavailable,
    }
