import glob

import pytest

from pipeline.parse import load_match
from pipeline.sequences import goal_sequences

HOME, AWAY = 1, 2


def ev(kind, team, x=50, y=50, minute=10, second=0, ok=True, player=None, quals=(), **extra):
    e = {
        "minute": minute, "second": second, "teamId": team, "x": x, "y": y,
        "playerId": player or team * 10,
        "period": {"value": 1},
        "type": {"displayName": kind},
        "outcomeType": {"displayName": "Successful" if ok else "Unsuccessful"},
        "qualifiers": [{"type": {"displayName": q}} for q in quals],
    }
    e.update(extra)
    return e


def goal(team, **kw):
    kw.setdefault("x", 90)
    return ev("Goal", team, isGoal=True, goalMouthY=50.0, goalMouthZ=10.0, **kw)


def match(events):
    side = lambda tid, name: {"teamId": tid, "name": name,
                              "players": [{"playerId": tid * 10, "shirtNo": 9},
                                          {"playerId": tid * 10 + 1, "shirtNo": 8}]}
    return {"home": side(HOME, "Home"), "away": side(AWAY, "Away"),
            "playerIdNameDictionary": {"10": "H Nine", "11": "H Eight", "20": "A Nine", "21": "A Eight"},
            "events": events}


def kinds(g):
    return [s["kind"] for s in g["steps"]]


def test_move_starts_after_opponent_had_control():
    g, = goal_sequences(match([
        ev("Pass", HOME, x=20, endX=30, endY=50),            # before the turnover: excluded
        ev("Pass", AWAY, x=60, endX=70, endY=50),            # opponent in control
        ev("Pass", HOME, x=60, y=50, endX=90, endY=50, second=5),
        goal(HOME, second=7),
    ]))
    assert kinds(g) == ["pass", "goal"]
    assert g["passes"] == 1


def test_restart_is_the_first_step():
    g, = goal_sequences(match([
        ev("Pass", HOME, x=50, endX=99, endY=1),
        ev("CornerAwarded", HOME),
        ev("Pass", HOME, x=99.5, y=0.5, endX=90, endY=50, quals=["CornerTaken"], second=30),
        goal(HOME, second=32),
    ]))
    assert kinds(g) == ["pass", "goal"]
    assert g["steps"][0]["label"] == "Corner"


def test_gap_between_events_becomes_a_carry():
    g, = goal_sequences(match([
        ev("Pass", HOME, x=40, y=50, endX=60, endY=50, player=11),
        goal(HOME, x=85, y=50, second=6),
    ]))
    assert kinds(g) == ["pass", "carry", "goal"]
    carry = g["steps"][1]
    assert carry["player"] == "H Nine"
    assert carry["from"] == g["steps"][0]["to"] and carry["to"] == g["steps"][2]["from"]


def test_deflection_keeps_the_move_alive_as_a_loose_ball():
    g, = goal_sequences(match([
        ev("Pass", HOME, x=70, y=20, endX=90, endY=40, ok=False, quals=["Cross"]),
        ev("BallTouch", AWAY, x=12, y=58),
        goal(HOME, x=92, y=55, second=3),
    ]))
    assert kinds(g)[0] == "pass" and kinds(g)[-1] == "goal"
    assert "touch" in kinds(g)
    assert g["steps"][0]["ok"] is False


def test_penalty_is_a_single_step():
    g, = goal_sequences(match([
        ev("Pass", HOME, x=60, endX=80, endY=50),
        ev("Foul", AWAY, ok=False, quals=["Penalty"]),
        goal(HOME, x=88.5, quals=["Penalty"], minute=12),
    ]))
    assert kinds(g) == ["goal"]
    assert g["penalty"] and g["steps"][0]["label"] == "Penalty"


def test_own_goal_counts_for_the_other_team_and_is_flipped():
    g, = goal_sequences(match([
        ev("Pass", HOME, x=80, y=10, endX=95, endY=45, ok=False, quals=["Cross"]),
        ev("Goal", AWAY, x=3, y=52, isGoal=True, isOwnGoal=True, goalMouthY=50.0,
           goalMouthZ=5.0, second=2, quals=["OwnGoal"]),
    ]))
    assert g["team"] == "Home" and g["own_goal"] and g["score"] == [1, 0]
    last = g["steps"][-1]
    assert last["label"] == "Own goal"
    assert last["from"][0] > 95 and last["to"][0] == 105.0   # at the goal Home attacks


def test_coordinates_are_pitch_metres_with_y_from_the_top():
    g, = goal_sequences(match([goal(HOME, x=100, y=0)]))
    assert g["steps"][0]["from"] == [105.0, 68.0]


def test_running_score_and_minute_label():
    a, b = goal_sequences(match([goal(HOME, minute=9), ev("Start", HOME), goal(AWAY, minute=47)]))
    assert a["score"] == [1, 0] and a["minute"] == "10'"
    assert b["score"] == [1, 1] and b["minute"] == "45+3'"


PAGES = sorted(glob.glob("whoscored-pages/*.html"))


@pytest.mark.parametrize("path", PAGES)
def test_saved_page_goals_match_the_final_score(path):
    m = load_match(path)
    goals = goal_sequences(m)
    home, away = (int(n) for n in m["score"].split(" : "))
    assert len(goals) == home + away
    if goals:
        assert goals[-1]["score"] == [home, away]
    for g in goals:
        assert g["steps"][-1]["kind"] == "goal"
        assert g["steps"][0]["team"] == "for" or len(g["steps"]) == 1
        for s in g["steps"]:
            assert 0 <= s["from"][0] <= 105 and 0 <= s["from"][1] <= 68


def test_keeper_spilling_the_ball_does_not_end_the_move():
    g, = goal_sequences(match([
        ev("Pass", HOME, x=80, y=10, endX=95, endY=50, quals=["Cross"]),
        ev("Claim", AWAY, x=5, y=50, ok=False, second=2),
        goal(HOME, x=96, y=50, second=3),
    ]))
    assert kinds(g) == ["pass", "touch", "goal"]
