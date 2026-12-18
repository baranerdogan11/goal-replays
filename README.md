# Build-Up

Every Premier League goal of a matchweek, replayed pass by pass.

A Python pipeline reads the event feed from saved WhoScored Match Centre pages, extracts the
build-up to each goal, and writes one data file that a small static site animates.

## Run it

```bash
uv run pytest                      # sequence-extraction tests
uv run python -m pipeline.build    # whoscored-pages/*.html -> site/data.js
python3 -m http.server 8765 --directory site
```

To add matches, open each match's Match Centre page on WhoScored, save it as
"Webpage, HTML Only" into `whoscored-pages/`, and rebuild. Those pages are not in this repository.

## How a build-up is defined

Walking back from the goal, the move continues while the scoring team keeps the ball. It ends
when the opponent has the ball under control or play stops; deflections, blocks and clearances
do not end it. Opta does not record carries, so a carry is inferred wherever the next event
starts more than 3 m from where the previous one ended.

## Data

Event data: Opta, via WhoScored. Non-commercial portfolio project, not affiliated with the
Premier League or its clubs.
