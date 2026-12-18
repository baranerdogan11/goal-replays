(function () {
  "use strict";

  const SVG = "http://www.w3.org/2000/svg";
  const MATCHES = window.MATCHES || [];
  const W = 105, H = 68;
  const TAIL = 1.4; // seconds held on the finished move

  const $ = (id) => document.getElementById(id);
  const pitch = $("pitch"), mouth = $("mouth");
  const theme = new URLSearchParams(location.search).get("theme");
  if (theme) document.documentElement.dataset.theme = theme;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function svg(tag, attrs, parent) {
    const n = document.createElementNS(SVG, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function el(tag, cls, text, parent) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  }
  const lerp = (a, b, p) => a + (b - a) * p;
  const ease = (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------- static pitch ----------
  function drawPitch() {
    svg("title", { id: "pitch-title" }, pitch).textContent = "Pitch showing the build-up to the goal";
    const turf = svg("g", {}, pitch);
    const bands = 14;
    for (let i = 0; i < bands; i++) {
      svg("rect", { x: (i * W) / bands, y: 0, width: W / bands + 0.05, height: H, class: i % 2 ? "stripe-b" : "stripe-a" }, turf);
    }
    const g = svg("g", { class: "chalk" }, pitch);
    svg("rect", { x: 0, y: 0, width: W, height: H }, g);
    svg("line", { x1: W / 2, y1: 0, x2: W / 2, y2: H }, g);
    svg("circle", { cx: W / 2, cy: H / 2, r: 9.15 }, g);
    for (const side of [0, 1]) {
      const x = side ? W : 0, d = side ? -1 : 1;
      svg("rect", { x: side ? W - 16.5 : 0, y: H / 2 - 20.16, width: 16.5, height: 40.32 }, g);
      svg("rect", { x: side ? W - 5.5 : 0, y: H / 2 - 9.16, width: 5.5, height: 18.32 }, g);
      // penalty arc: the part of the 9.15 m circle outside the box
      const ax = x + d * 16.5, dy = 7.31;
      svg("path", { d: `M ${ax} ${H / 2 - dy} A 9.15 9.15 0 0 ${side ? 0 : 1} ${ax} ${H / 2 + dy}` }, g);
      svg("circle", { cx: x + d * 11, cy: H / 2, r: 0.3, class: "chalk-fill", stroke: "none" }, pitch);
      const frame = svg("rect", { x: side ? W : -2, y: H / 2 - 3.66, width: 2, height: 7.32, class: "goal-frame" }, pitch);
      if (side) frame.id = "goal-frame";
    }
    svg("circle", { cx: W / 2, cy: H / 2, r: 0.35, class: "chalk-fill" }, pitch);
    svg("g", { id: "layer-segs" }, pitch);
    svg("g", { id: "layer-nodes" }, pitch);
    svg("g", { id: "layer-top" }, pitch);
  }

  function drawMouth() {
    const gw = 73.2, gh = 24.4;
    const net = svg("g", { class: "m-net" }, mouth);
    for (let x = 6.1; x < gw; x += 6.1) svg("line", { x1: x, y1: 0, x2: x, y2: gh }, net);
    for (let y = 6.1; y < gh; y += 6.1) svg("line", { x1: 0, y1: y, x2: gw, y2: y }, net);
    svg("line", { x1: -6, y1: gh, x2: gw + 6, y2: gh, class: "m-ground" }, mouth);
    svg("path", { d: `M0 ${gh} V0 H${gw} V${gh}`, class: "m-frame" }, mouth);
    svg("circle", { id: "m-ring", class: "m-ring", r: 4.2 }, mouth);
    svg("circle", { id: "m-ball", class: "m-ball", r: 2.1 }, mouth);
  }

  // ---------- timeline ----------
  function duration(s) {
    const d = dist(s.from, s.to);
    if (s.kind === "goal") return 0.45 + d * 0.012;
    if (d < 0.05) return 0.42;
    if (s.kind === "pass") return Math.min(0.35 + d * 0.022, 1.5);
    if (s.kind === "carry") return Math.min(0.3 + d * 0.04, 1.6);
    if (s.kind === "shot") return 0.3 + d * 0.014;
    return Math.min(0.25 + d * 0.02, 1.0);
  }

  let state = null; // the goal being shown
  let playing = false, speed = 1, lastFrame = 0;

  function load(match, goalIndex) {
    const goal = match.goals[goalIndex];
    const segs = $("layer-segs"), nodes = $("layer-nodes"), top = $("layer-top");
    segs.replaceChildren(); nodes.replaceChildren(); top.replaceChildren();
    $("goal-frame").classList.remove("lit");

    const scoring = goal.side === "home" ? match.home : match.away;
    const other = goal.side === "home" ? match.away : match.home;
    const root = document.documentElement.style;
    root.setProperty("--team", scoring.colour);
    root.setProperty("--team-ink", scoring.ink);
    root.setProperty("--opp", other.colour);

    let t = 0, lastNode = null;
    const steps = goal.steps.map((s, i) => {
      const moves = dist(s.from, s.to) >= 0.05;
      const item = { s, i, start: t, dur: duration(s), moves, line: null, node: null, pulse: null };
      t += item.dur;

      if (moves) {
        const cls = "seg " + s.kind + (s.kind === "pass" && s.ok === false ? " fail" : "");
        item.line = svg("line", { x1: s.from[0], y1: s.from[1], x2: s.from[0], y2: s.from[1], class: cls }, segs);
      }
      const touches = s.kind !== "carry" && s.kind !== "loose";
      if (touches) {
        const mine = s.team === "for";
        const same = lastNode && lastNode.player === s.player && dist(lastNode.at, s.from) < 1.2;
        if (!same) {
          const g = svg("g", { class: "node" + (mine ? "" : " opp"), transform: `translate(${s.from[0]} ${s.from[1]})` }, nodes);
          svg("circle", { r: mine ? 1.65 : 0.95 }, g);
          if (mine && s.shirt != null) svg("text", {}, g).textContent = s.shirt;
          item.node = g;
          lastNode = { player: s.player, at: s.from };
        }
        if (!moves) item.pulse = svg("circle", { class: "pulse", cx: s.from[0], cy: s.from[1], r: 1.65 }, segs);
      }
      return item;
    });

    const ball = svg("circle", { class: "ball", r: 0.85 }, top);
    const tag = svg("g", { class: "tag" }, top);
    const tagBox = svg("rect", { height: 5.5 }, tag);
    const tagWho = svg("text", { class: "who", x: 1.1, y: 2.55 }, tag);
    const tagWhat = svg("text", { class: "what", x: 1.1, y: 4.55 }, tag);

    state = { match, goalIndex, goal, steps, total: t + TAIL, moveEnd: t, t: 0, ball, tag, tagBox, tagWho, tagWhat, shown: -1 };
    renderPanel();
    render();
  }

  function currentIndex() {
    const { steps, t } = state;
    let k = 0;
    for (let i = 0; i < steps.length; i++) if (steps[i].start <= t) k = i;
    return k;
  }

  function render() {
    const st = state;
    if (!st) return;
    const k = currentIndex();
    let ballAt = st.steps[0].s.from;

    for (const it of st.steps) {
      const raw = clamp((st.t - it.start) / it.dur, 0, 1);
      const started = st.t >= it.start, done = raw >= 1;
      const p = ease(raw);
      const x = lerp(it.s.from[0], it.s.to[0], p), y = lerp(it.s.from[1], it.s.to[1], p);
      if (it.line) {
        it.line.style.display = started ? "" : "none";
        it.line.setAttribute("x2", x);
        it.line.setAttribute("y2", y);
        it.line.classList.toggle("past", done && it.i !== k);
      }
      if (it.node) {
        it.node.style.display = started ? "" : "none";
        it.node.classList.toggle("past", it.i < k);
      }
      if (it.pulse) {
        const on = started && !done;
        it.pulse.style.display = on ? "" : "none";
        if (on) {
          it.pulse.setAttribute("r", 1.65 + raw * 2.6);
          it.pulse.style.opacity = 1 - raw;
        }
      }
      if (started) ballAt = [x, y];
    }

    st.ball.setAttribute("cx", ballAt[0]);
    st.ball.setAttribute("cy", ballAt[1]);

    const finished = st.t >= st.moveEnd;
    $("goal-frame").classList.toggle("lit", finished);
    $("m-ball").classList.toggle("on", finished && !!st.goal.goal_mouth);
    $("m-ring").classList.toggle("on", finished && !!st.goal.goal_mouth);

    if (k !== st.shown) {
      st.shown = k;
      const s = st.steps[k].s;
      st.tagWho.textContent = s.player || s.label;
      st.tagWhat.textContent = s.player ? s.label : "";
      const w = Math.max(st.tagWho.getComputedTextLength(), st.tagWhat.getComputedTextLength()) + 2.2;
      st.tagBox.setAttribute("width", w);
      st.tagBox.setAttribute("height", s.player ? 5.5 : 3.6);
      st.tagW = w;
      st.tagH = s.player ? 5.5 : 3.6;
      markSteps(k);
    }
    const tx = clamp(ballAt[0] - st.tagW / 2, 0.5, W - st.tagW - 0.5);
    const above = ballAt[1] - st.tagH - 2.6;
    const ty = above < 0.5 ? ballAt[1] + 2.6 : above;
    st.tag.setAttribute("transform", `translate(${tx} ${ty})`);

    const frac = st.t / st.total;
    const scrub = $("scrub");
    scrub.value = Math.round(frac * 1000);
    scrub.style.setProperty("--fill", frac * 100 + "%");
  }

  // ---------- playback ----------
  function setPlaying(on) {
    playing = on;
    $("play").setAttribute("aria-label", on ? "Pause" : "Play");
    $("play-shape").setAttribute("d", on ? "M7 5v14M17 5v14" : "M7 4.5v15l13-7.5Z");
    if (on) {
      lastFrame = performance.now();
      requestAnimationFrame(frame);
    }
  }
  function frame(now) {
    if (!playing || !state) return;
    state.t += ((now - lastFrame) / 1000) * speed;
    lastFrame = now;
    if (state.t >= state.total) {
      state.t = state.total;
      render();
      setPlaying(false);
      return;
    }
    render();
    requestAnimationFrame(frame);
  }
  function seek(t) {
    state.t = clamp(t, 0, state.total);
    render();
  }
  function stepBy(d) {
    if (!state) return;
    setPlaying(false);
    const k = currentIndex();
    const it = state.steps[k];
    const done = state.t >= it.start + it.dur - 1e-6;
    let target = d > 0 ? (done ? k + 1 : k) : (done ? k - 1 : k - 1);
    if (target < 0) return seek(0);
    target = Math.min(target, state.steps.length - 1);
    const to = state.steps[target];
    seek(target === state.steps.length - 1 ? state.total : to.start + to.dur);
  }

  // ---------- panel ----------
  function seconds(clock) {
    const [m, s] = clock.split(":").map(Number);
    return m * 60 + s;
  }

  function renderPanel() {
    const { match, goal } = state;
    const line = $("scoreline");
    line.replaceChildren();
    for (const side of ["home", "away"]) {
      if (side === "away") el("div", "num", goal.score[0] + "–" + goal.score[1], line);
      const t = el("div", "t " + side + (goal.side === side ? " scored" : ""), null, line);
      const sw = el("i", "sw", null, t);
      sw.style.background = match[side].colour;
      el("span", null, match[side].name, t);
      if (side === "away") t.appendChild(sw);
    }

    $("minute").textContent = goal.minute + " · " + goal.team;
    $("scorer").textContent = goal.scorer + (goal.own_goal ? " (own goal)" : "");
    const facts = [];
    if (goal.penalty) facts.push("Penalty");
    else {
      const n = goal.steps.length;
      const secs = seconds(goal.steps[n - 1].clock) - seconds(goal.steps[0].clock);
      facts.push(goal.passes + (goal.passes === 1 ? " pass" : " passes"));
      facts.push(goal.players + (goal.players === 1 ? " player" : " players"));
      facts.push(secs + " seconds");
    }
    $("facts").textContent = facts.join(" · ");
    $("attacking").textContent = goal.team + " attacking";

    const gm = goal.goal_mouth;
    $("mouth-wrap").style.display = gm ? "" : "none";
    if (gm) {
      for (const id of ["m-ball", "m-ring"]) {
        $(id).setAttribute("cx", gm.u * 73.2);
        $(id).setAttribute("cy", (1 - gm.v) * 24.4);
      }
    }

    const list = $("steps");
    list.replaceChildren();
    state.rows = state.steps.map((it) => {
      const s = it.s;
      const li = el("li", s.kind === "loose" || s.kind === "touch" ? "minor" : "", null, list);
      const b = el("button", null, null, li);
      el("span", "i", String(it.i + 1).padStart(2, "0"), b);
      const w = el("span", "w", s.player || s.label, b);
      if (s.player) el("em", null, s.label + (s.team === "against" && s.kind !== "goal" ? " (opp.)" : ""), w);
      el("span", "c", s.clock, b);
      b.addEventListener("click", () => { seek(it.start); setPlaying(true); });
      return li;
    });
  }

  function markSteps(k) {
    if (!state.rows) return;
    state.rows.forEach((li, i) => {
      li.classList.toggle("on", i === k);
      li.classList.toggle("todo", i > k);
    });
    const list = $("steps"), row = state.rows[k];
    if (list.scrollHeight > list.clientHeight) {
      const target = row.offsetTop - list.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2;
      list.scrollTop = target;
    }
  }

  // ---------- navigation ----------
  function renderMatches(selected) {
    const nav = $("matches");
    nav.replaceChildren();
    for (const m of MATCHES) {
      const b = el("button", "match", null, nav);
      b.setAttribute("aria-current", m === selected ? "true" : "false");
      for (const side of ["home", "away"]) {
        const mine = m.score[side === "home" ? 0 : 1], theirs = m.score[side === "home" ? 1 : 0];
        const lose = mine < theirs ? " lose" : "";
        el("i", "sw", null, b).style.background = m[side].colour;
        el("span", "n" + lose, m[side].name, b);
        el("span", "s" + lose, mine, b);
      }
      b.addEventListener("click", () => select(m, 0, true));
      if (m === selected) requestAnimationFrame(() => { nav.scrollLeft = b.offsetLeft - nav.offsetLeft - 40; });
    }
  }

  function renderGoals(match, index) {
    const box = $("goals");
    box.replaceChildren();
    match.goals.forEach((g, i) => {
      const b = el("button", "goal-chip", null, box);
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", i === index ? "true" : "false");
      el("i", null, null, b).style.background = match[g.side].colour;
      el("b", null, g.minute, b);
      el("span", null, g.scorer + (g.own_goal ? " (OG)" : g.penalty ? " (pen)" : ""), b);
      b.addEventListener("click", () => select(match, i, true));
    });
  }

  function select(match, index, autoplay) {
    setPlaying(false);
    renderMatches(match);
    renderGoals(match, index);
    const has = match.goals.length > 0;
    $("empty").hidden = has;
    $("transport").setAttribute("aria-disabled", has ? "false" : "true");
    document.querySelector(".panel").style.visibility = has ? "" : "hidden";
    document.querySelector(".direction").style.display = has ? "" : "none";
    if (!has) {
      state = null;
      for (const id of ["layer-segs", "layer-nodes", "layer-top"]) $(id).replaceChildren();
      history.replaceState(null, "", "#" + match.id);
      return;
    }
    load(match, index);
    history.replaceState(null, "", "#" + match.id + "/" + (index + 1));
    if (reduceMotion) seek(state.total);
    else if (autoplay) setPlaying(true);
  }

  function fromHash() {
    const m = /^#(\d+)(?:\/(\d+))?/.exec(location.hash);
    if (!m) return null;
    const match = MATCHES.find((x) => String(x.id) === m[1]);
    if (!match) return null;
    const i = clamp((Number(m[2]) || 1) - 1, 0, Math.max(match.goals.length - 1, 0));
    return [match, i];
  }

  function longestMove() {
    let best = null;
    for (const m of MATCHES) m.goals.forEach((g, i) => { if (!best || g.passes > best[2]) best = [m, i, g.passes]; });
    return best;
  }

  function weekLabel() {
    if (!MATCHES.length) return "";
    const fmt = (d, o) => new Date(d + "T12:00:00").toLocaleDateString("en-GB", o);
    const a = MATCHES[0].date, b = MATCHES[MATCHES.length - 1].date;
    const goals = MATCHES.reduce((n, m) => n + m.goals.length, 0);
    const range = a === b ? fmt(a, { day: "numeric", month: "short", year: "numeric" })
      : fmt(a, { day: "numeric" }) + "–" + fmt(b, { day: "numeric", month: "short", year: "numeric" });
    return "Premier League · " + range + " · " + goals + " goals";
  }

  // ---------- wiring ----------
  drawPitch();
  drawMouth();
  $("week-label").textContent = weekLabel();

  $("play").addEventListener("click", () => {
    if (!state) return;
    if (!playing && state.t >= state.total) state.t = 0;
    setPlaying(!playing);
  });
  $("prev").addEventListener("click", () => stepBy(-1));
  $("next").addEventListener("click", () => stepBy(1));
  $("scrub").addEventListener("input", (e) => {
    if (!state) return;
    setPlaying(false);
    seek((e.target.value / 1000) * state.total);
  });
  document.querySelectorAll(".speeds button").forEach((b) =>
    b.addEventListener("click", () => {
      speed = Number(b.dataset.speed);
      document.querySelectorAll(".speeds button").forEach((x) => x.classList.toggle("on", x === b));
    })
  );
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, button") && e.key === " ") return;
    if (e.key === " ") { e.preventDefault(); $("play").click(); }
    else if (e.key === "ArrowRight" && e.target.id !== "scrub") stepBy(1);
    else if (e.key === "ArrowLeft" && e.target.id !== "scrub") stepBy(-1);
  });
  window.addEventListener("hashchange", () => {
    const h = fromHash();
    if (h && (!state || h[0] !== state.match || h[1] !== state.goalIndex)) select(h[0], h[1], true);
  });

  const first = fromHash() || longestMove();
  if (first) select(first[0], first[1], true);
  else if (MATCHES.length) select(MATCHES[0], 0, false);
})();
