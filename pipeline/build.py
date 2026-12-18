"""Build site/data.js from the saved match pages.

    uv run python -m pipeline.build
"""

import json
from pathlib import Path

from pipeline.parse import load_match
from pipeline.sequences import goal_sequences

ROOT = Path(__file__).resolve().parent.parent
PAGES = ROOT / "whoscored-pages"
OUT = ROOT / "site" / "data.js"

# Shirt colour and a readable text colour on top of it.
COLOURS = {
    "Arsenal": ("#EF0107", "#fff"), "Aston Villa": ("#7A003C", "#fff"),
    "Bournemouth": ("#DA291C", "#fff"), "Brentford": ("#E30613", "#fff"),
    "Brighton": ("#0057B8", "#fff"), "Chelsea": ("#034694", "#fff"),
    "Coventry": ("#78BFEA", "#0b1220"), "Crystal Palace": ("#1B458F", "#fff"),
    "Everton": ("#003399", "#fff"), "Fulham": ("#F4F4F4", "#0b1220"),
    "Hull": ("#F5A12D", "#0b1220"), "Ipswich": ("#3A64A3", "#fff"),
    "Leeds": ("#FFCD00", "#0b1220"), "Liverpool": ("#C8102E", "#fff"),
    "Man City": ("#6CABDD", "#0b1220"), "Man Utd": ("#DA291C", "#fff"),
    "Newcastle": ("#E8E8E8", "#0b1220"), "Nottingham Forest": ("#DD0000", "#fff"),
    "Sunderland": ("#EB172B", "#fff"), "Tottenham": ("#F4F4F4", "#132257"),
}
FALLBACK = ("#9AA4B2", "#0b1220")


def team(side):
    bg, fg = COLOURS.get(side["name"], FALLBACK)
    return {"name": side["name"], "colour": bg, "ink": fg}


def build():
    matches = []
    for path in sorted(PAGES.glob("*.html")):
        m = load_match(path)
        home, away = (int(n) for n in m["score"].split(" : "))
        matches.append({
            "id": m["matchId"],
            "date": m["startTime"][:10],
            "kickoff": m["startTime"],
            "venue": m.get("venueName", ""),
            "home": team(m["home"]),
            "away": team(m["away"]),
            "score": [home, away],
            "goals": goal_sequences(m),
        })
    matches.sort(key=lambda m: (m["kickoff"], m["id"]))
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text("window.MATCHES = " + json.dumps(matches, ensure_ascii=False, separators=(",", ":")) + ";\n",
                   encoding="utf-8")
    return matches


if __name__ == "__main__":
    built = build()
    goals = sum(len(m["goals"]) for m in built)
    print(f"{len(built)} matches, {goals} goals -> {OUT.relative_to(ROOT)}")
