"""Read the event feed embedded in a saved WhoScored Match Centre page."""

import json
import re
from pathlib import Path


def load_match(path):
    """Return the page's matchCentreData dict, with the match id added."""
    html = Path(path).read_text(encoding="utf-8")
    start = html.index("matchCentreData:") + len("matchCentreData:")
    data, _ = json.JSONDecoder().raw_decode(html[start:].lstrip())
    data["matchId"] = int(re.search(r"matchId:\s*(\d+)", html).group(1))
    return data
