"""Race-only reconciliation. A sporting constraint cannot identify a physical tyre."""
import json
from collections import defaultdict
from pathlib import Path

from lap_rules import DRY_COMPOUNDS

REVIEWS = json.loads(Path(__file__).with_name("tyre-review.json").read_text(encoding="utf8"))
WET = {"INTERMEDIATE", "WET", "INTER", "FULL WET"}
LIMIT = {2023: 18, 2025: 25, 2026: 27}


def screen(year, event, laps, finished):
    """Review signals only. An interrupted race, missing laps or remounts require context."""
    if year not in range(2018, 2027):
        return []
    flags = []
    compounds = {r["compound"] for r in laps}
    if finished and (year, event) != (2021, "Belgian Grand Prix") and not compounds & WET and len(compounds & DRY_COMPOUNDS) < 2:
        flags.append("dry specifications")
    groups = defaultdict(list)
    for r in laps:
        if r.get("stint") is not None and r["compound"] in DRY_COMPOUNDS | WET:
            groups[r["stint"]].append(r)
    if finished and year == 2025 and event == "Monaco Grand Prix" and len(groups) < 3:
        flags.append("Monaco sets")
    if event == "Qatar Grand Prix" and year in LIMIT:
        for group in groups.values():
            if len(group) > LIMIT[year]:
                flags.append("Qatar stint length")
                break
    if year == 2026 and event == "Singapore Grand Prix":
        if any(len(g) > {"SOFT": 44, "MEDIUM": 39}.get(g[0]["compound"], 62) for g in groups.values()):
            flags.append("Pirelli observed maximum")
    if len(laps) > 1:
        a, b = laps[:2]
        if (a["lap"] == 1 and b["lap"] == 2 and a["compound"] != b["compound"]
                and {a["compound"], b["compound"]} <= DRY_COMPOUNDS | WET
                and not a.get("pit") and not b.get("pit")
                and not any("5" in str(r.get("track")) for r in (a,b))):
            flags.append("opening change without pit evidence")
    return flags


def reconcile(rows, year, event, finishers):
    reviews = REVIEWS.get(f"{year} {event}", {})
    groups = defaultdict(list)
    for r in rows:
        if r.get("lap"):
            groups[r["driver"]].append(r)
    result = {}
    for driver, laps in sorted(groups.items()):
        laps.sort(key=lambda r: r["lap"])
        review = reviews.get(driver)
        before = screen(year, event, laps, driver in finishers)
        sets = []
        if review:
            for i, (start, compound, age) in enumerate(review["sets"]):
                end = review["sets"][i+1][0]-1 if i+1 < len(review["sets"]) else int(laps[-1]["lap"])
                confidence = ("unresolved" if compound == "UNKNOWN" else
                              "inferred" if review["source"].startswith(("Sequence", "Timing")) else "corroborated")
                sets.append(dict(start=start, end=end, compound=compound, age=age, confidence=confidence))
                for r in laps:
                    if start <= r["lap"] <= end:
                        r.update(compound=compound, stint=i+1, fresh=None,
                                 age=None if age is None else age+r["lap"]-start)
        # Only the FIA can establish compliance. Exclude impossible lengths from age models.
        if event == 'Qatar Grand Prix' and year in LIMIT:
            for r in laps:
                if (r.get("age") or 0) > LIMIT[year]:
                    r["age"] = None
        after = screen(year, event, laps, driver in finishers)
        if review or after:
            result[driver] = dict(source=review["source"] if review else "Timing feed",
                                  sets=sets, before=before, flags=after)
    return result
