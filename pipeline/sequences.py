"""Turn a match's event feed into the build-up sequence for each goal.

Opta coordinates are 0-100 on both axes and every team attacks towards x=100.
Output coordinates are metres on a 105 x 68 pitch, scoring team attacking to
the right, y measured from the top of the screen.
"""

import math

PITCH_X, PITCH_Y = 105.0, 68.0
CARRY_MIN_M = 3.0

# Play has stopped: nothing before one of these belongs to the move.
STOPPAGES = {
    "Foul", "CornerAwarded", "OffsideGiven", "Card", "SubstitutionOff",
    "SubstitutionOn", "Start", "End", "Goal",
}
RESTARTS = {
    "ThrowIn": "Throw-in", "CornerTaken": "Corner", "FreekickTaken": "Free kick",
    "IndirectFreekickTaken": "Free kick", "GoalKick": "Goal kick", "KickOff": "Kick-off",
}
SHOTS = {"SavedShot", "MissedShots", "ShotOnPost"}
# The opponent has the ball under control: the move starts after this.
OPP_CONTROL = {"BallRecovery", "KeeperPickup", "Claim", "Smother"} | SHOTS
# Opponent touches that do not end the move.
OPP_TOUCHES = {
    "Clearance": "Clearance", "Tackle": "Tackle", "Interception": "Interception",
    "Save": "Save", "Punch": "Punch", "KeeperSweeper": "Sweeper", "BallTouch": "Touch",
    "BlockedPass": "Block", "Pass": "Touch", "Claim": "Keeper spills",
}


def _quals(e):
    return {q["type"]["displayName"] for q in e.get("qualifiers", [])}


def _ok(e):
    return e["outcomeType"]["displayName"] == "Successful"


def _xy(x, y, flip):
    """Opta point -> pitch metres in the scoring team's frame."""
    if flip:
        x, y = 100 - x, 100 - y
    return [round(x * PITCH_X / 100, 1), round((100 - y) * PITCH_Y / 100, 1)]


def _clock(e):
    return f'{e["minute"]}:{e.get("second", 0):02d}'


def _minute_label(e):
    minute, period = e["minute"], e["period"]["value"]
    if period == 1 and minute >= 45:
        return f"45+{minute - 44}'"
    if period == 2 and minute >= 90:
        return f"90+{minute - 89}'"
    return f"{minute + 1}'"


def _pass_label(quals):
    for q, label in RESTARTS.items():
        if q in quals:
            return label
    for q, label in (("Cross", "Cross"), ("Throughball", "Through ball"),
                     ("HeadPass", "Header"), ("Longball", "Long ball")):
        if q in quals:
            return label
    return "Pass"


def _build_up(events, goal_index, team):
    """Events of the move that ends with the goal, oldest first."""
    goal = events[goal_index]
    kept = [goal]
    for e in reversed(events[:goal_index]):
        kind = e["type"]["displayName"]
        if e["period"]["value"] != goal["period"]["value"] or kind in STOPPAGES:
            break
        mine = e.get("teamId") == team
        quals = _quals(e)
        if mine:
            if kind == "Pass":
                kept.append(e)
                if quals & RESTARTS.keys():
                    break
            elif kind in SHOTS or kind in ("BallRecovery", "Interception"):
                kept.append(e)
            elif kind in ("TakeOn", "Tackle") and _ok(e):
                kept.append(e)
        else:
            if kind in SHOTS or (kind in OPP_CONTROL | {"TakeOn"} and _ok(e)):
                break
            if kind == "Pass" and (_ok(e) or quals & RESTARTS.keys()):
                break
            if kind in OPP_TOUCHES and (kind != "Tackle" or _ok(e)):
                kept.append(e)
    kept.reverse()
    # A move cannot start with an opponent touch.
    while kept[0].get("teamId") != team and kept[0] is not goal:
        kept.pop(0)
    return kept


def _goal_mouth(e, flip):
    """Where the ball crossed the line, as fractions of the goal frame.

    u runs left post -> right post as the shooter sees it, v ground -> bar.
    """
    gy = e.get("goalMouthY")
    gz = e.get("goalMouthZ")
    if gy is None or gz is None:
        return None
    if flip:
        gy = 100 - gy
    u = (54.8 - gy) / 9.6
    v = gz / 38.0
    return {"u": round(min(max(u, 0.03), 0.97), 3), "v": round(min(max(v, 0.03), 0.95), 3)}


def _step(e, team, names, shirts, is_goal_event):
    kind = e["type"]["displayName"]
    mine = e.get("teamId") == team
    own_goal = bool(e.get("isOwnGoal"))
    # Own goals are recorded for the conceding team, in its own frame.
    flip = not mine
    pid = e.get("playerId")
    quals = _quals(e)
    step = {
        "team": "for" if mine else "against",
        "player": names.get(str(pid), ""),
        "shirt": shirts.get(pid),
        "clock": _clock(e),
        "from": _xy(e["x"], e["y"], flip),
    }
    step["to"] = step["from"]

    if is_goal_event:
        gy = e.get("goalMouthY", 50.0)
        step["to"] = _xy(100 if not own_goal else 0, gy, flip)
        step["kind"] = "goal"
        if own_goal:
            step["label"] = "Own goal"
        elif "Penalty" in quals:
            step["label"] = "Penalty"
        elif "Head" in quals:
            step["label"] = "Header"
        else:
            step["label"] = "Shot"
    elif mine and kind in SHOTS:
        step["kind"] = "shot"
        step["label"] = {"SavedShot": "Shot saved", "MissedShots": "Shot off target",
                         "ShotOnPost": "Shot hits the post"}[kind]
        if "blockedX" in e:
            step["to"] = _xy(e["blockedX"], e["blockedY"], flip)
        elif "goalMouthY" in e:
            step["to"] = _xy(100, e["goalMouthY"], flip)
    elif kind == "Pass" and mine:
        step["kind"] = "pass"
        step["label"] = _pass_label(quals)
        step["ok"] = _ok(e)
        step["to"] = _xy(e["endX"], e["endY"], flip)
    elif mine:
        step["kind"] = "dribble" if kind == "TakeOn" else "recovery"
        step["label"] = {"TakeOn": "Take-on", "BallRecovery": "Recovery",
                         "Interception": "Interception", "Tackle": "Tackle"}[kind]
    else:
        step["kind"] = "touch"
        step["label"] = OPP_TOUCHES[kind]
        if "endX" in e:
            step["to"] = _xy(e["endX"], e["endY"], flip)
    return step


def _with_ball_movement(steps):
    """Insert a carry (or a loose ball) wherever the ball jumps between steps."""
    out = []
    for step in steps:
        if out:
            prev = out[-1]
            gap = math.dist(prev["to"], step["from"])
            if gap >= CARRY_MIN_M:
                controlled = (
                    prev["team"] == "for" and step["team"] == "for"
                    and prev["kind"] != "shot" and prev.get("ok", True)
                )
                out.append({
                    "team": step["team"],
                    "kind": "carry" if controlled else "loose",
                    "label": "Carry" if controlled else "Loose ball",
                    "player": step["player"] if controlled else "",
                    "shirt": step["shirt"] if controlled else None,
                    "clock": prev["clock"],
                    "from": prev["to"],
                    "to": step["from"],
                })
            else:
                # Close enough: snap to the ball so the path has no tiny jumps.
                is_point = step["to"] == step["from"]
                step["from"] = prev["to"]
                if is_point:
                    step["to"] = step["from"]
        out.append(step)
    return out


def goal_sequences(match):
    """All goals of a match, in order, each with its build-up steps."""
    home, away = match["home"], match["away"]
    names = match["playerIdNameDictionary"]
    shirts = {p["playerId"]: p["shirtNo"] for side in (home, away) for p in side["players"]}
    team_names = {home["teamId"]: home["name"], away["teamId"]: away["name"]}
    events = match["events"]

    goals, score = [], {home["teamId"]: 0, away["teamId"]: 0}
    for i, e in enumerate(events):
        if not e.get("isGoal"):
            continue
        own_goal = bool(e.get("isOwnGoal"))
        team = e["teamId"]
        if own_goal:
            team = away["teamId"] if team == home["teamId"] else home["teamId"]
        score[team] += 1

        raw = _build_up(events, i, team)
        steps = [_step(ev, team, names, shirts, ev is e) for ev in raw]
        steps = _with_ball_movement(steps)
        quals = _quals(e)
        goals.append({
            "minute": _minute_label(e),
            "team": team_names[team],
            "side": "home" if team == home["teamId"] else "away",
            "scorer": names.get(str(e.get("playerId")), ""),
            "own_goal": own_goal,
            "penalty": "Penalty" in quals,
            "score": [score[home["teamId"]], score[away["teamId"]]],
            "goal_mouth": _goal_mouth(e, flip=own_goal),
            "passes": sum(1 for s in steps if s["kind"] == "pass" and s["team"] == "for"),
            "players": len({s["player"] for s in steps if s["team"] == "for" and s["player"]}),
            "steps": steps,
        })
    return goals
