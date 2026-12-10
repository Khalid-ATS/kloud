const LC_TZ = "Asia/Dubai";
const LC_ELO = "#38b6ff";
const LC_WON = "#2fb34e";
const LC_PAD = { l: 60, r: 60, t: 14, b: 30 };

const lcFmt = (o) => new Intl.DateTimeFormat("en-US", { timeZone: LC_TZ, ...o });
const LC_F = {
  full: lcFmt({ weekday: "long", year: "numeric", month: "long", day: "numeric" }),
  time: lcFmt({ hour: "numeric", minute: "2-digit" }),
  hour: lcFmt({ month: "short", day: "numeric", hour: "numeric" }),
  day: lcFmt({ month: "short", day: "numeric" }),
  month: lcFmt({ month: "short", year: "numeric" }),
  last: lcFmt({ month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }),
};

const LC_ICONS = {
  elo: `<svg viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/></svg>`,
  rank: `<svg viewBox="0 0 24 24"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>`,
  streak: `<svg viewBox="0 0 24 24"><path d="M3 17l5-6 4 4 8-9"/><path d="M16 6h4v4"/></svg>`,
  won: `<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>`,
};

let lcMode = "solo";
let lcId = null;
let lcData = null;
let lcStatus = "idle";
let lcErr = "";
let lcToken = 0;
let lcHover = -1;
let lcV0 = 0, lcV1 = 0;
const lcCache = new Map();
let lcNavDrag = null;
let lcPan = null;

const lcPlayer = () => players.find(p => p.id === lcId) || null;
const lcView = (p) => forMode(p, lcMode);
const lcGames = (v) => n0(v.games_won) + n0(v.games_lost);
const lcSigned = (x) => (x > 0 ? "+" : "") + fmt(x);

async function logHistory(ids, modes, source) {
  const rows = [];
  for (const id of ids) {
    const p = players.find(x => x.id === id);
    if (!p) continue;
    for (const m of modes) {
      const v = forMode(p, m);
      rows.push({
        player_id: p.id,
        mode: m,
        elo: eloOf(v),
        games_won: n0(v.games_won),
        games_lost: n0(v.games_lost),
        source,
      });
    }
  }
  if (!rows.length) return;
  const { error } = await db.rpc("log_elo_history", { p_password: adminPassword, p_rows: rows });
  if (error) {
    console.error(error);
    alert("Saved, but the chart history could not be saved: " + error.message);
    return;
  }
  lcCache.clear();
  if (lcId) lcLoad();
}

async function lcLoad() {
  const token = ++lcToken;
  if (!lcId) { lcStatus = "idle"; lcData = null; lcDrawAll(); lcRenderInfo(); return; }
  const key = lcId + "|" + lcMode;
  if (lcCache.has(key)) { lcApply(lcCache.get(key)); return; }

  lcStatus = "loading";
  lcData = null;
  lcDrawAll();

  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await db.from("elo_history")
      .select("elo,games_won,games_lost,source,played_at")
      .eq("player_id", lcId).eq("mode", lcMode)
      .order("played_at", { ascending: true }).order("id", { ascending: true })
      .range(from, from + 999);
    if (token !== lcToken) return;
    if (error) { lcStatus = "error"; lcErr = error.message; lcDrawAll(); return; }
    rows.push(...data);
    if (data.length < 1000) break;
    from += 1000;
  }

  let lastGame = null;
  const pts = [];
  for (const r of rows) {
    const pt = { t: Date.parse(r.played_at), elo: n0(r.elo), won: n0(r.games_won), lost: n0(r.games_lost) };
    if (r.source === "game") lastGame = pt.t;
    const prev = pts[pts.length - 1];
    if (!prev || prev.elo !== pt.elo || prev.won !== pt.won || prev.lost !== pt.lost) pts.push(pt);
  }
  const data = { pts, lastGame, empty: pts.length === 0 };
  lcCache.set(key, data);
  lcApply(data);
}

function lcApply(data) {
  lcData = data;
  lcStatus = "ready";
  lcHover = -1;
  if (data.pts.length) {
    let t0 = data.pts[0].t;
    const t1 = Math.max(data.pts[data.pts.length - 1].t, Date.now());
    if (t1 - t0 < 3600e3) t0 = t1 - 3600e3;
    data.t0 = t0; data.t1 = t1;
    lcV0 = t0; lcV1 = t1;
  }
  lcDrawAll();
  lcRenderInfo();
}

function lcSelect(id) {
  lcId = id;
  lcData = null;
  lcHover = -1;
  renderChartPage();
  lcLoad();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function lcSetMode(m) {
  lcMode = m;
  lcData = null;
  lcHover = -1;
  renderChartPage();
  lcLoad();
}

function lcRankOf(p) {
  const list = players.map(x => ({ x, elo: eloOf(forMode(x, lcMode)) }));
  list.sort((a, b) => b.elo - a.elo || byId(a.x, b.x));
  return list.findIndex(e => e.x.id === p.id) + 1;
}

function lcStat(icon, label, value) {
  return `<div class="lc-stat">${LC_ICONS[icon]}<div><small>${label}</small><b>${value}</b></div></div>`;
}

function lcRenderHead() {
  const p = lcPlayer();
  const name = $("lcName");
  name.disabled = !p;
  name.textContent = p ? p.display_name : "Display Name";
  if (p) {
    const ext = document.createElement("span");
    ext.className = "lc-ext";
    ext.innerHTML = `<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`;
    name.append(ext);
  }
  $("lcSub").textContent = p ? tagFor(p) : "Player Profile";

  const pfp = $("lcPfp");
  pfp.innerHTML = "";
  if (!p) pfp.textContent = "?";
  else if (p.avatar_url) {
    const img = document.createElement("img");
    img.src = p.avatar_url; img.alt = "";
    pfp.append(img);
  } else pfp.textContent = (p.display_name[0] || "?").toUpperCase();
}

function lcRenderStats() {
  const p = lcPlayer();
  const dash = "—";
  let elo = dash, won = dash, rank = dash, streak = dash;
  if (p) {
    const v = lcView(p);
    elo = fmt(eloOf(v));
    won = fmt(n0(v.games_won));
    rank = "#" + lcRankOf(p);
    streak = fmt(n0(v.game_best_streak));
  }
  $("lcStats").innerHTML =
    lcStat("elo", "Elo", elo) + lcStat("won", "Games Won", won) +
    lcStat("rank", "Rank", rank) + lcStat("streak", "Peak Win Streak", streak);
}

function lcRenderInfo() {
  const p = lcPlayer();
  const dash = "—";
  let last = dash, played = dash, peak = dash, avg = dash;
  if (p) {
    const v = lcView(p);
    played = fmt(lcGames(v));
    peak = fmt(n0(v.peak_elo));
    const row = statSections(v).Elo.find(r => r[0] === "Average Elo Change Per Game");
    avg = row ? row[1] : dash;
    if (lcData && lcData.lastGame) last = LC_F.last.format(lcData.lastGame);
    else if (lcData) last = "No games yet";
  }
  $("lcLast").textContent = last;
  $("lcPlayed").textContent = played;
  $("lcPeak").textContent = peak;
  $("lcAvg").textContent = avg;
}

function lcRenderBadges() {
  const p = lcPlayer();
  const box = $("lcBadges");
  if (!p) { box.innerHTML = `<span class="lc-muted">Select a player to see their badges.</span>`; return; }
  const html = sortBadges(p.badges).map(chipHtml).join("");
  box.innerHTML = html || `<span class="lc-muted">No badges yet.</span>`;
}

function lcRenderPicker() {
  const q = $("search").value.trim().toLowerCase();
  const list = players
    .map(p => ({ p, elo: eloOf(lcView(p)) }))
    .sort((a, b) => b.elo - a.elo || byId(a.p, b.p))
    .filter(({ p }) =>
      p.display_name.toLowerCase().includes(q) ||
      p.username.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      tagFor(p).toLowerCase().includes(q));

  const box = $("lcPicker");
  if (!list.length) { box.innerHTML = `<div class="lc-muted">No players found.</div>`; return; }
  const frag = document.createDocumentFragment();
  for (const { p, elo } of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "lc-pcard" + (p.id === lcId ? " on" : "");
    b.onclick = () => lcSelect(p.id);
    const info = document.createElement("div");
    info.className = "lc-pinfo";
    const nm = document.createElement("div");
    nm.className = "lc-pname";
    nm.textContent = p.display_name;
    const sub = document.createElement("div");
    sub.className = "lc-psub";
    sub.textContent = "Elo " + fmt(elo);
    info.append(nm, sub);
    b.append(makeAvatar(p), info);
    frag.append(b);
  }
  box.replaceChildren(frag);
}

function renderChartPage() {
  lcRenderHead();
  lcRenderStats();
  lcRenderInfo();
  lcRenderBadges();
  lcRenderPicker();
  buildModeSeg($("lcSeg"), lcMode, lcSetMode);
  lcDrawAll();
}

function chartShown() {
  renderChartPage();
}

/* ---------- Chart drawing ---------- */
function lcSetup(c) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return null;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function lcNice(max, whole) {
  const raw = Math.max(max, 1) / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const n = whole ? (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) : (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10);
  const s = n * p;
  return whole ? Math.max(1, s) : s;
}

const LC_INTERVALS = [3600e3, 3 * 3600e3, 6 * 3600e3, 12 * 3600e3, 86400e3, 2 * 86400e3, 7 * 86400e3, 14 * 86400e3, 30 * 86400e3, 91 * 86400e3, 182 * 86400e3, 365 * 86400e3];
const LC_OFFSET = 4 * 3600e3;

function lcTickLabel(t, step) {
  if (step < 86400e3) return LC_F.hour.format(t);
  if (step < 60 * 86400e3) return LC_F.day.format(t);
  return LC_F.month.format(t);
}

function lcMinWin() {
  const span = lcData.t1 - lcData.t0;
  return Math.min(span, Math.max(span / 200, 60e3));
}

function lcClampView() {
  const { t0, t1 } = lcData;
  const w = Math.min(lcV1 - lcV0, t1 - t0);
  if (lcV0 < t0) lcV0 = t0;
  lcV1 = lcV0 + w;
  if (lcV1 > t1) { lcV1 = t1; lcV0 = t1 - w; }
}

function lcPath(ctx, pts, key, X, Y, tEnd) {
  ctx.beginPath();
  ctx.moveTo(X(pts[0].t), Y(pts[0][key]));
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(X(pts[i].t), Y(pts[i - 1][key]));
    ctx.lineTo(X(pts[i].t), Y(pts[i][key]));
  }
  ctx.lineTo(X(tEnd), Y(pts[pts.length - 1][key]));
}

function lcDrawMain() {
  const c = $("lcMain");
  const s = lcSetup(c);
  if (!s) return;
  const { ctx, w, h } = s;
  const L = LC_PAD.l, R = w - LC_PAD.r, T = LC_PAD.t, B = h - LC_PAD.b;
  const pw = R - L, ph = B - T;

  ctx.font = "12px system-ui, sans-serif";
  ctx.textBaseline = "middle";

  const ready = lcStatus === "ready" && lcData && lcData.pts.length;
  let eTop = 4, wTop = 4, eStep = 1, wStep = 1;

  if (ready) {
    const pts = lcData.pts;
    let eMax = 1, wMax = 1;
    let before = null;
    for (const p of pts) {
      if (p.t <= lcV0) before = p;
      else if (p.t <= lcV1) { eMax = Math.max(eMax, p.elo); wMax = Math.max(wMax, p.won); }
    }
    if (before) { eMax = Math.max(eMax, before.elo); wMax = Math.max(wMax, before.won); }
    eStep = lcNice(eMax, false); wStep = lcNice(wMax, true);
    eTop = eStep * 4; wTop = wStep * 4;
  }

  ctx.strokeStyle = "#2a2a31";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = Math.round(B - ph * i / 4) + 0.5;
    ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke();
    ctx.textAlign = "right"; ctx.fillStyle = LC_ELO;
    ctx.fillText(fmt(eStep * i), L - 8, y);
    ctx.textAlign = "left"; ctx.fillStyle = LC_WON;
    ctx.fillText(fmt(wStep * i), R + 8, y);
  }

  ctx.fillStyle = "#8b8b95";
  ctx.textAlign = "center";
  if (!ready) {
    const msg = lcStatus === "loading" ? "Loading chart…"
      : lcStatus === "error" ? "Could not load the chart: " + lcErr
      : lcStatus === "ready" ? "No games recorded for this player yet."
      : "Select a player below to see their chart.";
    ctx.fillText(msg, (L + R) / 2, (T + B) / 2);
    $("lcTip").style.display = "none";
    return;
  }

  const span = lcV1 - lcV0;
  const X = (t) => L + (t - lcV0) / span * pw;
  const YE = (v) => B - v / eTop * ph;
  const YW = (v) => B - v / wTop * ph;

  const maxTicks = Math.max(2, Math.floor(pw / 95));
  let step = LC_INTERVALS[LC_INTERVALS.length - 1];
  for (const iv of LC_INTERVALS) if (span / iv <= maxTicks) { step = iv; break; }
  ctx.fillStyle = "#8b8b95";
  for (let t = Math.ceil((lcV0 + LC_OFFSET) / step) * step - LC_OFFSET; t <= lcV1; t += step) {
    const x = X(t);
    ctx.fillText(lcTickLabel(t, step), Math.min(Math.max(x, L + 30), R - 30), B + 16);
  }

  ctx.save();
  ctx.beginPath(); ctx.rect(L, T - 2, pw, ph + 4); ctx.clip();
  ctx.lineWidth = 2.5; ctx.lineJoin = "round"; ctx.lineCap = "round";
  const pts = lcData.pts;
  lcPath(ctx, pts, "won", X, YW, lcData.t1);
  ctx.strokeStyle = LC_WON; ctx.stroke();
  lcPath(ctx, pts, "elo", X, YE, lcData.t1);
  ctx.strokeStyle = LC_ELO; ctx.stroke();

  const vis = pts.filter(p => p.t >= lcV0 && p.t <= lcV1);
  if (vis.length <= 80) {
    for (const p of vis) {
      ctx.fillStyle = LC_WON; ctx.beginPath(); ctx.arc(X(p.t), YW(p.won), 3, 0, 7); ctx.fill();
      ctx.fillStyle = LC_ELO; ctx.beginPath(); ctx.arc(X(p.t), YE(p.elo), 3, 0, 7); ctx.fill();
    }
  }
  ctx.restore();

  const tip = $("lcTip");
  if (lcHover >= 0 && pts[lcHover]) {
    const p = pts[lcHover], prev = pts[lcHover - 1];
    const x = X(p.t);
    ctx.strokeStyle = "#8b8b95"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, T); ctx.lineTo(Math.round(x) + 0.5, B); ctx.stroke();
    for (const [col, y] of [[LC_WON, YW(p.won)], [LC_ELO, YE(p.elo)]]) {
      ctx.fillStyle = "#0d0d0f"; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.stroke();
    }
    const de = prev ? ` <span>(${lcSigned(p.elo - prev.elo)})</span>` : "";
    const dw = prev ? ` <span>(${lcSigned(p.won - prev.won)})</span>` : "";
    tip.innerHTML =
      `<div class="lc-tt-date">${LC_F.full.format(p.t)}</div>` +
      `<div class="lc-tt-time">${LC_F.time.format(p.t)} Dubai time</div>` +
      `<div><i style="background:${LC_ELO}"></i>Elo: <b>${fmt(p.elo)}</b>${de}</div>` +
      `<div><i style="background:${LC_WON}"></i>Games Won: <b>${fmt(p.won)}</b>${dw}</div>`;
    tip.style.display = "block";
    const tw = tip.offsetWidth;
    tip.style.left = (x + 16 + tw > w ? x - 16 - tw : x + 16) + "px";
    tip.style.top = (T + 8) + "px";
  } else {
    tip.style.display = "none";
  }
}

function lcDrawNav() {
  const c = $("lcNav");
  const s = lcSetup(c);
  if (!s) return;
  const { ctx, w, h } = s;
  if (lcStatus !== "ready" || !lcData || !lcData.pts.length) return;
  const L = LC_PAD.l, R = w - LC_PAD.r, pw = R - L;
  const { t0, t1, pts } = lcData;
  const X = (t) => L + (t - t0) / (t1 - t0) * pw;
  const eMax = Math.max(1, ...pts.map(p => p.elo));
  const wMax = Math.max(1, ...pts.map(p => p.won));
  const top = 8, bot = h - 8;

  ctx.fillStyle = "#16161a";
  ctx.beginPath(); ctx.roundRect(L, 4, pw, h - 8, 8); ctx.fill();

  ctx.save();
  ctx.beginPath(); ctx.rect(L, 0, pw, h); ctx.clip();
  ctx.lineWidth = 1.5; ctx.lineJoin = "round";
  lcPath(ctx, pts, "won", X, (v) => bot - v / wMax * (bot - top), t1);
  ctx.strokeStyle = LC_WON; ctx.globalAlpha = 0.7; ctx.stroke();
  lcPath(ctx, pts, "elo", X, (v) => bot - v / eMax * (bot - top), t1);
  ctx.strokeStyle = LC_ELO; ctx.stroke();
  ctx.globalAlpha = 1;

  const x0 = X(lcV0), x1 = X(lcV1);
  ctx.fillStyle = "rgba(0,0,0,.5)";
  ctx.fillRect(L, 0, x0 - L, h);
  ctx.fillRect(x1, 0, R - x1, h);
  ctx.restore();

  ctx.strokeStyle = "#6b6b78"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(x0, 4, Math.max(x1 - x0, 2), h - 8, 6); ctx.stroke();
  ctx.fillStyle = "#c9c9d1";
  for (const x of [x0, x1]) {
    ctx.beginPath(); ctx.roundRect(x - 4, h / 2 - 13, 8, 26, 4); ctx.fill();
  }
}

function lcDrawAll() {
  lcDrawMain();
  lcDrawNav();
}

/* ---------- Interaction ---------- */
function lcLocalX(e, c) {
  return e.clientX - c.getBoundingClientRect().left;
}

function lcNearest(mx, w) {
  if (!lcData || lcStatus !== "ready") return -1;
  const L = LC_PAD.l, pw = w - LC_PAD.l - LC_PAD.r;
  const span = lcV1 - lcV0;
  let best = -1, bd = Infinity;
  lcData.pts.forEach((p, i) => {
    if (p.t < lcV0 || p.t > lcV1) return;
    const d = Math.abs(L + (p.t - lcV0) / span * pw - mx);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

function lcInitInput() {
  const main = $("lcMain"), nav = $("lcNav");

  main.addEventListener("pointermove", (e) => {
    if (lcStatus !== "ready" || !lcData || !lcData.pts.length) return;
    const mx = lcLocalX(e, main);
    if (lcPan) {
      const pw = main.clientWidth - LC_PAD.l - LC_PAD.r;
      const dt = -(mx - lcPan.x) / pw * lcPan.w;
      lcV0 = lcPan.v0 + dt; lcV1 = lcV0 + lcPan.w;
      lcClampView();
      lcHover = -1;
    } else {
      lcHover = lcNearest(mx, main.clientWidth);
    }
    lcDrawAll();
  });
  main.addEventListener("pointerleave", () => { lcHover = -1; lcDrawMain(); });
  main.addEventListener("pointerdown", (e) => {
    if (lcStatus !== "ready" || !lcData || !lcData.pts.length) return;
    main.setPointerCapture(e.pointerId);
    lcPan = { x: lcLocalX(e, main), v0: lcV0, w: lcV1 - lcV0 };
    main.style.cursor = "grabbing";
  });
  const endPan = () => { lcPan = null; main.style.cursor = ""; };
  main.addEventListener("pointerup", endPan);
  main.addEventListener("pointercancel", endPan);
  main.addEventListener("dblclick", () => {
    if (!lcData || !lcData.pts.length) return;
    lcV0 = lcData.t0; lcV1 = lcData.t1;
    lcDrawAll();
  });
  main.addEventListener("wheel", (e) => {
    if (lcStatus !== "ready" || !lcData || !lcData.pts.length) return;
    e.preventDefault();
    const pw = main.clientWidth - LC_PAD.l - LC_PAD.r;
    const mx = Math.min(Math.max(lcLocalX(e, main) - LC_PAD.l, 0), pw);
    const w = lcV1 - lcV0;
    const nw = Math.min(Math.max(w * (e.deltaY < 0 ? 0.8 : 1.25), lcMinWin()), lcData.t1 - lcData.t0);
    const ta = lcV0 + mx / pw * w;
    lcV0 = ta - mx / pw * nw;
    lcV1 = lcV0 + nw;
    lcClampView();
    lcHover = -1;
    lcDrawAll();
  }, { passive: false });

  const navX = (t) => LC_PAD.l + (t - lcData.t0) / (lcData.t1 - lcData.t0) * (nav.clientWidth - LC_PAD.l - LC_PAD.r);
  const navPick = (e) => {
    const x = lcLocalX(e, nav);
    const x0 = navX(lcV0), x1 = navX(lcV1);
    if (Math.abs(x - x0) <= 10) return "l";
    if (Math.abs(x - x1) <= 10) return "r";
    return "move";
  };

  nav.addEventListener("pointerdown", (e) => {
    if (lcStatus !== "ready" || !lcData || !lcData.pts.length) return;
    nav.setPointerCapture(e.pointerId);
    const kind = navPick(e);
    const pw = nav.clientWidth - LC_PAD.l - LC_PAD.r;
    const x = lcLocalX(e, nav);
    const x0 = navX(lcV0), x1 = navX(lcV1);
    if (kind === "move" && (x < x0 || x > x1)) {
      const w = lcV1 - lcV0;
      const tc = lcData.t0 + (x - LC_PAD.l) / pw * (lcData.t1 - lcData.t0);
      lcV0 = tc - w / 2; lcV1 = lcV0 + w;
      lcClampView();
      lcDrawAll();
    }
    lcNavDrag = { kind, x, v0: lcV0, v1: lcV1 };
  });
  nav.addEventListener("pointermove", (e) => {
    if (lcStatus !== "ready" || !lcData || !lcData.pts.length) return;
    if (!lcNavDrag) {
      const k = navPick(e);
      nav.style.cursor = k === "move" ? "grab" : "ew-resize";
      return;
    }
    const pw = nav.clientWidth - LC_PAD.l - LC_PAD.r;
    const dt = (lcLocalX(e, nav) - lcNavDrag.x) / pw * (lcData.t1 - lcData.t0);
    const { kind, v0, v1 } = lcNavDrag;
    const min = lcMinWin();
    if (kind === "l") lcV0 = Math.min(Math.max(v0 + dt, lcData.t0), v1 - min);
    else if (kind === "r") lcV1 = Math.max(Math.min(v1 + dt, lcData.t1), v0 + min);
    else { lcV0 = v0 + dt; lcV1 = v1 + dt; lcClampView(); }
    lcHover = -1;
    lcDrawAll();
  });
  const endNav = () => { lcNavDrag = null; };
  nav.addEventListener("pointerup", endNav);
  nav.addEventListener("pointercancel", endNav);

  $("lcName").onclick = () => {
    const p = lcPlayer();
    if (p) openProfile(p, lcMode);
  };

  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => lcDrawAll());
    ro.observe(main);
    ro.observe(nav);
  }
}

lcInitInput();
