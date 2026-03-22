// PrepForge — Core Application (Supabase-integrated)
"use strict";

let currentUser = null, profile = null, dsaData = {}, ivData = {}, notesData = [], streakData = [], revData = [], badgesData = [];
let app = {};
try { app = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch (e) { app = {}; }
if (!app.activeTab) app = { activeTab: 'dashboard', activeTopic: 'arrays' };
let ytPlayer = null, ytTick = null, notesView = 'grid';

const $ = id => document.getElementById(id);
const esc = v => String(v).replace(/</g, '&lt;').replace(/"/g, '&quot;');
const today = () => new Date().toISOString().slice(0, 10);
const save = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(app));

function toast(msg, type = '') {
  const s = $('toastStack'); if (!s) return;
  const el = document.createElement('div'); el.className = 'toast ' + type; el.textContent = msg;
  s.appendChild(el); setTimeout(() => el.remove(), 3000);
}

function getLevel(xp) { let r = LEVELS[0]; LEVELS.forEach(l => { if (xp >= l.min) r = l; }); return r; }
function hoursLeft() { const n = new Date(); return 23 - n.getHours() + (60 - n.getMinutes()) / 60; }

// ═══ INIT ═══
async function init() {
  // Render immediately for non-logged-in state
  wireEvents();
  renderAll();

  // Check existing session
  try {
    const session = await DB.getSession();
    if (session?.user) {
      currentUser = session.user;
      await loadUserData();
      renderAll();
    }
  } catch (e) { console.error('Session check error:', e); }

  // Listen for auth changes (login/logout)
  pfSupabase.auth.onAuthStateChange(async (event, session) => {
    if (event === 'SIGNED_IN' && session?.user) {
      currentUser = session.user;
      await loadUserData();
      renderAll();
    } else if (event === 'SIGNED_OUT') {
      currentUser = null; profile = null;
      dsaData = {}; ivData = {}; notesData = []; streakData = []; revData = []; badgesData = [];
      renderAll();
    }
  });
}

async function loadUserData() {
  if (!currentUser) return;
  try {
    profile = await DB.getProfile(currentUser.id);
    if (!profile) { profile = { id: currentUser.id, full_name: currentUser.user_metadata?.full_name || '', onboarding_done: false, xp_points: 0, level: 1, current_streak: 0, longest_streak: 0, streak_freezes_remaining: 2, daily_goal_minutes: 60, target_company: 'Google', target_role: 'SDE1' };
      profile = await DB.upsertProfile(profile); }
    const [dsa, ws, notes, streak, iv, ach, rev] = await Promise.all([
      DB.getDSAProgress(currentUser.id), DB.getWatchSessions(currentUser.id),
      DB.getNotes(currentUser.id), DB.getStreakLog(currentUser.id),
      DB.getInterviewProgress(currentUser.id), DB.getAchievements(currentUser.id),
      DB.getRevisions(currentUser.id)
    ]);
    dsaData = {}; dsa.forEach(d => { dsaData[`${d.section_id}:${d.problem_name}`] = d; });
    ivData = {}; iv.forEach(d => { ivData[`${d.section_id}:${d.question_id}`] = d; });
    notesData = notes; streakData = streak; badgesData = ach.map(a => a.badge_id); revData = rev;
  } catch (e) { console.error('Load error:', e); toast('Error loading data', 'error'); }
}

// ═══ HELPERS ═══
function getDSA(tid, pname) { return dsaData[`${tid}:${pname}`] || { status: 'unseen', confidence: 0, attempt_count: 0, is_flagged: false, is_bookmarked: false }; }
function getIV(sid, qid) { return ivData[`${sid}:${qid}`] || { status: 'unseen', confidence: 0, quick_note: '' }; }

function topicStats(tid) {
  const t = DSA_TOPICS.find(x => x.id === tid); if (!t) return { solved: 0, total: 0, pct: 0 };
  let solved = 0; t.problems.forEach(p => { if (getDSA(tid, p).status === 'solved') solved++; });
  return { solved, total: t.problems.length, pct: Math.round(solved / t.problems.length * 100) };
}

function totalStats() {
  let total = 0, solved = 0;
  DSA_TOPICS.forEach(t => { total += t.problems.length; t.problems.forEach(p => { if (getDSA(t.id, p).status === 'solved') solved++; }); });
  return { solved, total, pct: total ? Math.round(solved / total * 100) : 0 };
}

function streakLogMap() { const m = {}; streakData.forEach(s => { m[s.date] = s; }); return m; }

async function addXP(amt, reason) {
  if (!profile) return;
  profile.xp_points = Math.max(0, (profile.xp_points || 0) + amt);
  profile.level = getLevel(profile.xp_points).l;
  toast(`${amt >= 0 ? '+' : ''}${amt} XP — ${reason}`);
  try { await DB.upsertProfile({ id: currentUser.id, xp_points: profile.xp_points, level: profile.level }); } catch (e) { console.error(e); }
}

async function updateStreakLog(field, inc = 1) {
  if (!currentUser) return;
  const existing = streakData.find(s => s.date === today());
  const row = existing ? { ...existing } : { user_id: currentUser.id, date: today(), problems_solved: 0, videos_watched: 0, interview_marked: 0, notes_added: 0, xp_earned: 0, minutes_watched: 0 };
  row[field] = (row[field] || 0) + inc;
  try { const r = await DB.upsertStreakLog(row); const idx = streakData.findIndex(s => s.date === today());
    if (idx >= 0) streakData[idx] = r; else streakData.unshift(r);
  } catch (e) { console.error(e); }
}

async function refreshStreak() {
  if (!profile) return;
  const log = streakData.find(s => s.date === today());
  if (!log || !(log.problems_solved >= 1 || log.minutes_watched >= 15 || log.interview_marked >= 3 || log.notes_added >= 1)) return;
  const last = profile.last_active_date;
  if (!last) profile.current_streak = 1;
  else { const d = Math.round((new Date(today()) - new Date(last)) / 864e5); if (d === 1) profile.current_streak++; else if (d > 1) profile.current_streak = 1; }
  profile.last_active_date = today();
  profile.longest_streak = Math.max(profile.longest_streak || 0, profile.current_streak);
  try { await DB.upsertProfile({ id: currentUser.id, current_streak: profile.current_streak, longest_streak: profile.longest_streak, last_active_date: profile.last_active_date }); } catch (e) { console.error(e); }
  if (profile.current_streak === 7 && !badgesData.includes('on-fire')) await addXP(XP.streak7, '7-day streak!');
  if (profile.current_streak === 30 && !badgesData.includes('ice-cold')) await addXP(XP.streak30, '30-day streak!');
}

async function checkBadges() {
  if (!currentUser) return;
  const ts = totalStats(), log = streakData.find(s => s.date === today()) || {};
  const checks = {
    'first-blood': ts.solved >= 1, 'on-fire': (profile?.current_streak || 0) >= 7,
    'ice-cold': (profile?.current_streak || 0) >= 30, 'speed-demon': (log.problems_solved || 0) >= 10,
    'array-master': topicStats('arrays').pct >= 100, 'dp-god': topicStats('dp').pct >= 100,
    'observer': streakData.reduce((a, s) => a + (s.videos_watched || 0), 0) >= 50,
    'note-taker': notesData.length >= 10, 'diamond': ts.pct >= 100,
  };
  for (const [id, met] of Object.entries(checks)) {
    if (!badgesData.includes(id) && met) {
      try { await DB.addAchievement(currentUser.id, id); badgesData.push(id);
        toast(`🏅 Badge: ${BADGES.find(b => b.id === id)?.label}`);
      } catch (e) { console.error(e); }
    }
  }
}

function dueRevisions() { return revData.filter(r => r.next_revision_date <= today()).slice(0, 8); }

function cycleStatus(cur, kind) {
  const f = kind === 'dsa' ? ['unseen', 'attempted', 'solved', 'revised'] : ['unseen', 'read', 'understood', 'can_explain'];
  return f[(f.indexOf(cur) + 1) % f.length];
}

// ═══ RENDER ═══
function renderAll() { renderTopbar(); renderAuth(); renderApp(); }

function renderTopbar() {
  const s = $('authControls');
  if (!profile) { s.innerHTML = ''; return; }
  const lv = getLevel(profile.xp_points || 0);
  s.innerHTML = `<div class="topbar-xp"><small>Lvl ${lv.l} ${lv.name}</small><b>${profile.xp_points || 0} XP</b></div>
    <button class="ghost-btn" data-action="logout">Logout</button>`;
}

function renderAuth() {
  const av = $('authView'), ap = $('appView');
  if (currentUser && profile?.onboarding_done) { av.classList.add('hidden'); ap.classList.remove('hidden'); return; }
  av.classList.remove('hidden'); ap.classList.add('hidden');
  if (!currentUser) {
    av.innerHTML = `<div class="auth-layout"><div class="auth-hero card"><h2>Crack your <span style="color:var(--y)">dream interview</span> in 90 days</h2>
      <p>455 DSA problems · 19 topics · 200+ interview questions · XP & streaks · embedded YouTube sessions.</p>
      <div class="stat-pills"><div class="pill"><span>455</span>Problems</div><div class="pill"><span>19</span>Topics</div><div class="pill"><span>200+</span>Interview Qs</div><div class="pill"><span>10</span>Features</div></div>
      <div class="callout"><strong>PrepForge</strong><p>Full DSA + Interview prep with gamification, streaks, spaced repetition, and AI hints.</p></div></div>
      <div class="auth-form card"><h3>🚀 Get Started</h3>
        <div class="auth-tabs"><button class="auth-tab active" data-mode="login">Login</button><button class="auth-tab" data-mode="signup">Sign Up</button></div>
        <div id="authFields"><div class="form-row" id="nameRow" style="display:none"><label>Full Name</label><input id="nameIn" placeholder="Your name"></div>
        <div class="form-row"><label>Email</label><input id="emailIn" type="email" placeholder="you@example.com"></div>
        <div class="form-row"><label>Password</label><input id="passIn" type="password" placeholder="••••••••"></div></div>
        <button class="primary-btn" data-action="auth-submit" style="width:100%;margin-top:8px">Continue →</button>
        <div class="auth-divider"><span>or</span></div>
        <button class="google-btn" data-action="google-auth"><svg viewBox="0 0 24 24" width="18" height="18"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg> Continue with Google</button>
      </div></div>`;
  } else if (currentUser && profile && !profile.onboarding_done) {
    const name = profile.full_name || currentUser.user_metadata?.full_name || 'there';
    av.innerHTML = `<div class="onboarding-card card"><h2>Welcome, <span style="color:var(--y)">${esc(name)}</span> 👋</h2><p>Quick setup to personalize your journey.</p>
      <div class="form-row"><label><span class="step-num">01</span> Target Company</label>
        <div class="choice-row">${['Google', 'Amazon', 'Flipkart', 'Microsoft', 'Startup'].map(t => `<button class="chip ${profile.target_company === t ? 'active' : ''}" data-action="set-target" data-v="${t}">${t}</button>`).join('')}</div></div>
      <div class="form-row"><label><span class="step-num">02</span> Role Focus</label>
        <div class="choice-row">${['SDE1', 'SDE2', 'Intern', 'FAANG Dream'].map(r => `<button class="chip ${profile.target_role === r ? 'active' : ''}" data-action="set-role" data-v="${r}">${r}</button>`).join('')}</div></div>
      <div class="form-row"><label><span class="step-num">03</span> Daily Commitment — ${profile.daily_goal_minutes || 60} min</label>
        <input id="goalIn" type="range" min="30" max="180" step="30" value="${profile.daily_goal_minutes || 60}"></div>
      <button class="primary-btn" data-action="finish-onboarding" style="width:100%">Launch PrepForge 🚀</button></div>`;
  }
}

function renderApp() {
  if (!currentUser || !profile?.onboarding_done) return;
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  $(app.activeTab)?.classList.add('active');
  document.querySelectorAll('.main-nav .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === app.activeTab));
  renderDashboard(); renderDSA(); renderInterview(); renderNotes(); renderGamification();
}

function renderDashboard() {
  const r = $('dashboard'); if (!r) return;
  const stats = totalStats(), hrs = hoursLeft(), warn = hrs <= 2, due = dueRevisions();
  const q = QUOTES[Math.floor(new Date().getDate() * 7 + new Date().getMonth()) % QUOTES.length];
  const logMap = streakLogMap(), todayLog = logMap[today()] || {};
  const circ = 2 * Math.PI * 65, dashPct = stats.pct / 100 * circ;
  r.innerHTML = `
    <div class="quote-card">"${q[0]}"<div class="quote-author">— ${q[1]}</div></div>
    ${warn ? '<div class="streak-warn-bar">⚠️ Streak ends in ' + hrs.toFixed(1) + ' hours! Complete an activity now!</div>' : ''}
    <div class="grid-3" style="margin-top:16px">
      <div class="metric glow"><small>🔥 Current Streak</small><b>${profile.current_streak || 0} days</b></div>
      <div class="metric glow"><small>⚡ Total XP</small><b>${profile.xp_points || 0}</b></div>
      <div class="metric glow"><small>📊 DSA Progress</small><b>${stats.pct}%</b></div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="streak-banner ${warn ? 'warn' : ''}"><span class="streak-fire">🔥</span><strong>${warn ? '⚠️ Streak in danger!' : 'Streak: Healthy'}</strong><span>${hrs.toFixed(1)}h left</span></div>
      <h3 style="margin:14px 0 10px">Daily Missions</h3>
      <div class="grid-3">
        <div class="mission-item"><span class="mission-emoji">📺</span><div><small>Watch Sessions</small><div class="progress-line"><span style="width:${Math.min(100, (todayLog.videos_watched || 0) * 100)}%"></span></div></div></div>
        <div class="mission-item"><span class="mission-emoji">✅</span><div><small>Solve Problems</small><div class="progress-line"><span style="width:${Math.min(100, (todayLog.problems_solved || 0) * 50)}%"></span></div></div></div>
        <div class="mission-item"><span class="mission-emoji">📝</span><div><small>Revise Items</small><div class="progress-line"><span style="width:${Math.min(100, (todayLog.interview_marked || 0) * 33)}%"></span></div></div></div>
      </div>
    </div>
    <div class="grid-2" style="margin-top:16px">
      <div class="card"><h3>📅 Activity Heatmap</h3><div class="heatmap">${renderHeatmap()}</div></div>
      <div class="card" style="text-align:center"><h3>📊 Progress Donut</h3>
        <div class="donut-wrap"><svg class="donut-svg" viewBox="0 0 160 160"><circle class="donut-bg" cx="80" cy="80" r="65"/><circle class="donut-fill" cx="80" cy="80" r="65" stroke-dasharray="${circ}" stroke-dashoffset="${circ - dashPct}"/></svg>
        <div class="donut-text"><span class="donut-pct">${stats.pct}%</span><span class="donut-lbl">${stats.solved}/${stats.total} solved</span></div></div></div>
    </div>
    <div class="grid-2" style="margin-top:16px">
      <div class="card"><h3>📅 Due for Revision</h3>${due.length ? due.map(d => `<div class="rev-item"><span class="tag tag-o">${d.section_id}</span> ${esc(d.problem_name)}</div>`).join('') : '<p class="muted-text">No revisions due today 🎉</p>'}</div>
      <div class="card"><h3>🎯 LeetCode Bridge</h3><p>Practice one external challenge daily to sharpen your skills.</p>
        <a class="primary-btn" href="https://leetcode.com/problemset/" target="_blank" style="display:inline-block;text-decoration:none;margin-top:8px">Open LeetCode →</a></div>
    </div>`;
}

function renderHeatmap() {
  const cells = [], n = new Date(), logMap = streakLogMap();
  for (let i = 370; i >= 0; i--) { const d = new Date(n); d.setDate(n.getDate() - i);
    const k = d.toISOString().slice(0, 10), l = logMap[k], score = l ? (l.problems_solved + l.videos_watched + Math.floor((l.minutes_watched || 0) / 15)) : 0;
    const lv = score >= 6 ? 4 : score >= 4 ? 3 : score >= 2 ? 2 : score >= 1 ? 1 : 0;
    cells.push(`<span class="heat-cell${lv ? ` lv-${lv}` : ''}" title="${k}: ${score} activities"></span>`); }
  return cells.join('');
}

function renderDSA() {
  const r = $('dsa'); if (!r) return;
  const t = DSA_TOPICS.find(x => x.id === app.activeTopic) || DSA_TOPICS[0];
  const ts = topicStats(t.id);
  
  // If the layout already exists and we are on the same topic, just update the stats and problems list
  const existingLayout = r.querySelector('.dsa-layout');
  const problemsHtml = `<div class="row-between"><h3>Problems (${t.problems.length})</h3>
    <div class="inline-actions"><button class="small-btn ${app.filterFlag ? 'active-filter' : ''}" data-action="filter-flag">🚩 Flagged</button>
      <button class="small-btn ${app.filterBookmark ? 'active-filter' : ''}" data-action="filter-bookmark">🔖 Bookmarked</button></div></div>
    ${t.problems.map(p => { const ps = getDSA(t.id, p);
      if (app.filterFlag && !ps.is_flagged) return '';
      if (app.filterBookmark && !ps.is_bookmarked) return '';
      return `<div class="problem-row"><div class="row-between"><div><strong>${esc(p)}</strong>
        <p style="margin:2px 0;font-size:.78rem;color:var(--muted)">Attempts: ${ps.attempt_count || 0}</p></div>
        <div class="problem-actions">
          <button class="flag-btn ${ps.is_flagged ? 'on' : ''}" data-action="flag-p" data-t="${t.id}" data-p="${esc(p)}" title="Flag for review">🚩</button>
          <button class="flag-btn ${ps.is_bookmarked ? 'on' : ''}" data-action="bookmark-p" data-t="${t.id}" data-p="${esc(p)}" title="Bookmark">🔖</button>
          <button class="status-btn status-${ps.status}" data-action="cycle-p" data-t="${t.id}" data-p="${esc(p)}">${ps.status}</button>
        </div></div>
        <div class="row-between" style="margin-top:6px">
          <div class="stars">${[1, 2, 3, 4, 5].map(v => `<button class="star${v <= (ps.confidence || 0) ? ' on' : ''}" data-action="star-p" data-t="${t.id}" data-p="${esc(p)}" data-v="${v}"></button>`).join('')}</div>
          <div class="inline-actions">
            <a class="small-btn" href="https://leetcode.com/problemset/" target="_blank">LeetCode</a>
            <a class="small-btn" href="https://www.geeksforgeeks.org/" target="_blank">GFG</a>
            <button class="small-btn" data-action="ai-p" data-p="${esc(p)}">🤖 Hint</button>
            <button class="small-btn" data-action="open-notes" data-t="${t.id}" data-p="${esc(p)}">📝 Note</button>
          </div></div></div>`; }).join('')}`;

  if (existingLayout && r.dataset.renderedTopic === t.id) {
    const listCont = r.querySelector('#dsaProblemsList');
    if (listCont) listCont.innerHTML = problemsHtml;
    // update topic list percentages
    r.querySelectorAll('.topic-item').forEach(btn => {
      const s = topicStats(btn.dataset.id);
      btn.querySelector('.pct').textContent = `${s.pct}%`;
      btn.querySelector('.progress-line span').style.width = `${s.pct}%`;
    });
    const headerTag = r.querySelector('.dsa-topic-header .tag');
    if (headerTag) headerTag.textContent = `${ts.solved}/${ts.total}`;
    return;
  }

  r.dataset.renderedTopic = t.id;
  r.innerHTML = `<div class="dsa-layout">
    <aside class="topic-list">${DSA_TOPICS.map(tp => { const s = topicStats(tp.id);
      return `<button class="topic-item${tp.id === t.id ? ' active' : ''}" data-action="select-topic" data-id="${tp.id}">
        <div class="row-between"><span class="name">${tp.icon} ${tp.name}</span><span class="pct">${s.pct}%</span></div>
        <div class="progress-line" style="margin-top:6px"><span style="width:${s.pct}%"></span></div></button>`; }).join('')}</aside>
    <section>
      <div class="card" style="margin-bottom:14px">
        <div class="row-between dsa-topic-header"><h3>${t.icon} ${t.name}</h3><span class="tag tag-y">${ts.solved}/${ts.total}</span></div>
        <div class="video-shell"><div id="ytPlayer"></div></div>
      </div>
      <div class="card" id="dsaProblemsList">${problemsHtml}</div>
    </section></div>`;
  mountPlayer(t);
}

function mountPlayer(topic) {
  if (!window.YT?.Player) return;
  if (ytPlayer) { try { ytPlayer.destroy(); } catch (e) {} ytPlayer = null; }
  ytPlayer = new window.YT.Player('ytPlayer', { height: '100%', width: '100%',
    playerVars: { list: topic.playlist, listType: 'playlist', rel: 0, modestbranding: 1, origin: window.location.origin },
    events: { 
      onReady: e => { e.target.cuePlaylist({list: topic.playlist}); },
      onStateChange: e => { if (e.data === window.YT.PlayerState.PLAYING) startTicker(topic.id); } 
    } 
  });
}
window.onYouTubeIframeAPIReady = () => { if (currentUser && profile?.onboarding_done) { const t = DSA_TOPICS.find(x => x.id === app.activeTopic); if (t) mountPlayer(t); } };

function startTicker(topicId) {
  if (ytTick) clearInterval(ytTick);
  ytTick = setInterval(async () => {
    if (!currentUser || !ytPlayer || typeof ytPlayer.getDuration !== 'function') return;
    const dur = ytPlayer.getDuration(); if (!dur) return;
    const cur = ytPlayer.getCurrentTime(), pct = Math.min(100, Math.round(cur / dur * 100));
    await updateStreakLog('minutes_watched', 0); // just update
    try {
      const vidId = ytPlayer.getVideoData?.()?.video_id || 'unknown';
      await DB.upsertWatchSession({ user_id: currentUser.id, section_id: topicId, video_id: vidId, video_title: ytPlayer.getVideoData?.()?.title || '', watch_percentage: pct, watched: pct >= 90, watched_at: pct >= 90 ? new Date().toISOString() : null });
      if (pct >= 90) { await updateStreakLog('videos_watched'); await addXP(XP.watch, 'Session watched!'); await refreshStreak(); await checkBadges(); }
    } catch (e) { console.error(e); }
  }, 10000);
}

function renderInterview() {
  const r = $('interview'); if (!r) return;
  r.innerHTML = `<div class="section-head"><div class="section-icon" style="background:rgba(74,222,128,.1);border:1px solid rgba(74,222,128,.2)">🎙️</div>
    <div><h3>Interview Prep</h3><p>CS Fundamentals — track your mastery</p></div></div>
    <div class="interview-grid">${INTERVIEW_SECTIONS.map(sec => `<div class="card interview-card">
      <div class="interview-card-header" data-action="toggle-section" data-sec="${sec.id}">
        <h3>${sec.icon} ${sec.title}</h3><span class="chevron">▼</span></div>
      <div class="interview-questions" id="sec-${sec.id}">
      ${sec.questions.map((q, i) => { const qid = `q${i}`, qs = getIV(sec.id, qid);
        return `<div class="question-row"><strong>${esc(q)}</strong>
          <div class="row-between" style="margin-top:6px">
            <button class="status-btn status-${qs.status}" data-action="cycle-iv" data-sec="${sec.id}" data-q="${qid}">${qs.status.replace('_', ' ')}</button>
            <div class="stars">${[1, 2, 3, 4, 5].map(v => `<button class="star${v <= (qs.confidence || 0) ? ' on' : ''}" data-action="star-iv" data-sec="${sec.id}" data-q="${qid}" data-v="${v}"></button>`).join('')}</div>
          </div>
          <div class="inline-actions">
            <a class="small-btn" href="https://www.geeksforgeeks.org/" target="_blank">GFG →</a>
            <button class="small-btn" data-action="ai-iv" data-q="${esc(q)}">🤖 AI</button>
            <button class="small-btn" data-action="quick-note" data-sec="${sec.id}" data-q="${qid}" data-qt="${esc(q)}">📝 Note</button>
          </div></div>`; }).join('')}</div></div>`).join('')}</div>`;
}

function renderNotes() {
  const r = $('notes'); if (!r) return;
  const topics = ['all', ...DSA_TOPICS.map(t => t.id)];
  const filtered = notesData.filter(n => {
    const q = ($('noteSearch')?.value || '').toLowerCase();
    return (!q || `${n.title} ${n.content || ''} ${(n.tags || []).join(' ')}`.toLowerCase().includes(q));
  }).sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned));
  r.innerHTML = `<div class="card" style="margin-bottom:14px">
    <div class="row-between" style="margin-bottom:12px"><h3>📝 Notes Center</h3>
      <button class="small-btn" data-action="toggle-notes">View: ${notesView}</button></div>
    <input id="noteSearch" placeholder="🔍 Search notes..." data-action="search-notes" style="width:100%;margin-bottom:12px">
    <div class="dropzone" id="dropzone">📎 Drag & drop files here or click to upload</div></div>
    <div id="notesList" class="${notesView === 'grid' ? 'grid-3' : ''}">
      ${filtered.length ? filtered.map(n => `<div class="note-card card"><div class="row-between"><strong>${esc(n.title)}</strong>
        <div class="note-actions"><button class="small-btn" data-action="pin-note" data-id="${n.id}">${n.is_pinned ? '📌 Unpin' : '📌 Pin'}</button>
          <button class="small-btn" data-action="delete-note" data-id="${n.id}" style="color:var(--r)">✕</button></div></div>
        <p>${n.content ? esc(n.content.slice(0, 200)) : '<em>File note</em>'}</p>
        <div class="note-meta"><span class="tag tag-b">${n.section_id || 'general'}</span>
          ${(n.tags || []).map(t => `<span class="tag tag-p">${t}</span>`).join('')}</div></div>`).join('')
        : '<p class="muted-text" style="padding:20px">No notes yet. Add notes from DSA or Interview tabs, or drop files above.</p>'}</div>`;
}

function renderGamification() {
  const r = $('gamification'); if (!r) return;
  const lv = getLevel(profile?.xp_points || 0);
  const nextLv = LEVELS.find(l => l.min > (profile?.xp_points || 0)) || LEVELS[LEVELS.length - 1];
  const xpPct = nextLv.min > lv.min ? Math.round(((profile?.xp_points || 0) - lv.min) / (nextLv.min - lv.min) * 100) : 100;
  r.innerHTML = `<div class="section-head"><div class="section-icon" style="background:rgba(251,146,60,.1);border:1px solid rgba(251,146,60,.2)">🏆</div>
    <div><h3>XP, Levels & Badges</h3><p>Your gamification dashboard</p></div></div>
    <div class="level-showcase card" style="margin-bottom:16px;text-align:center">
      <div class="level-icon">${lv.icon}</div><h2>Level ${lv.l} — ${lv.name}</h2>
      <p style="color:var(--muted)">${profile?.xp_points || 0} XP · Next: ${nextLv.name} at ${nextLv.min} XP</p>
      <div class="xp-bar"><div class="xp-fill" style="width:${xpPct}%"><span>${xpPct}%</span></div></div></div>
    <div class="grid-2">
      <div class="card"><h3>⚡ XP Rules</h3><div class="xp-grid">
        ${[['Watch full session', '+50'], ['Solve problem', '+30'], ['Revise problem', '+15'], ['Interview understood', '+20'], ['Add note', '+10'], ['7-day streak', '+200'], ['30-day streak', '+1000'], ['Use hint', '-10']]
          .map(([a, v]) => `<div class="xp-item"><span class="xp-action">${a}</span><span class="xp-value">${v} XP</span></div>`).join('')}</div></div>
      <div class="card"><h3>🎯 All Levels</h3><div class="level-grid">${LEVELS.map(l => `<div class="level-card${l.l === lv.l ? ' current' : ''}"><span class="level-icon-sm">${l.icon}</span><h4>L${l.l} ${l.name}</h4><p>${l.min}+ XP</p></div>`).join('')}</div></div>
    </div>
    <div class="card" style="margin-top:16px"><h3>🏅 Badges</h3><div class="badge-grid">${BADGES.map(b => { const unlocked = badgesData.includes(b.id);
      return `<div class="badge-card ${unlocked ? 'unlocked' : 'locked'}"><span class="badge-emoji">${b.emoji}</span><div><div class="badge-name">${b.label}</div><div class="badge-desc">${b.desc}</div></div></div>`; }).join('')}</div></div>
    <div class="card" style="margin-top:16px"><h3>🔥 Streak Info</h3>
      <div class="grid-3"><div class="metric"><small>Current</small><b>${profile?.current_streak || 0} days</b></div>
        <div class="metric"><small>Best Ever</small><b>${profile?.longest_streak || 0} days</b></div>
        <div class="metric"><small>Freezes Left</small><b>${profile?.streak_freezes_remaining || 0}/2</b></div></div></div>`;
}

function openModal(title, body) { $('modalTitle').textContent = title; $('modalBody').innerHTML = body; $('modal').classList.remove('hidden'); }
function closeModal() { $('modal').classList.add('hidden'); }

function aiExplain(text, type) {
  const frame = type === 'problem' ? 'Think: brute force → optimized pattern → interview narration.' : 'Explain with concept, real-world scenario, and 60-second summary.';
  return `<p><strong>Topic:</strong> ${esc(text)}</p><p>${frame}</p>
    <div class="hint-box"><div class="hint-level"><span class="hint-num">1</span><strong>Data Structure Hint</strong><p>Identify the core data structure needed.</p></div>
    <div class="hint-level"><span class="hint-num">2</span><strong>Approach Hint</strong><p>Derive time & space complexity before coding.</p></div>
    <div class="hint-level"><span class="hint-num">3</span><strong>Key Insight</strong><p>Cover edge cases + real-world analogy for interview clarity.</p></div></div>
    <p style="color:var(--muted);margin-top:12px"><em>Full AI integration coming via Claude API. This is a structured hint framework.</em></p>`;
}

function openDrawer(tid, pid) {
  const d = $('notesDrawer'), o = $('drawerOverlay');
  d.classList.add('open'); o.classList.remove('hidden');
  const related = notesData.filter(n => n.section_id === tid && (!pid || n.problem_name === pid));
  d.innerHTML = `<div class="row-between"><h3>📝 Notes</h3><button class="ghost-btn" data-action="close-drawer">✕</button></div>
    <p style="color:var(--muted)">Topic: ${tid}${pid ? ` · ${pid}` : ''}</p>
    <div class="form-row"><label>Title</label><input id="dTitle" placeholder="Pattern, trick, formula..."></div>
    <div class="form-row"><label>Tags (comma separated)</label><input id="dTags" placeholder="hashing, trick, dp"></div>
    <div class="form-row"><label>Content</label><textarea id="dContent" placeholder="Write your notes..."></textarea></div>
    <button class="primary-btn" data-action="save-note" data-t="${tid}" data-p="${pid || ''}" style="width:100%">Save Note</button>
    <hr class="divider">${related.length ? related.map(n => `<div class="card" style="margin-top:8px"><strong>${esc(n.title)}</strong><p>${esc(n.content || '')}</p></div>`).join('') : '<p class="muted-text">No notes yet for this item.</p>'}`;
}

// ═══ EVENTS ═══
let authMode = 'login';
function wireEvents() {
  document.body.addEventListener('click', async e => {
    const tabBtn = e.target.closest('.auth-tab');
    if (tabBtn) {
      authMode = tabBtn.dataset.mode;
      document.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === authMode));
      const nameRow = $('nameRow'); if (nameRow) nameRow.style.display = authMode === 'signup' ? '' : 'none';
      return;
    }

    const b = e.target.closest('[data-action]'); if (!b) return;
    const a = b.dataset.action;

    // Auth
    if (a === 'auth-submit') {
      const email = $('emailIn')?.value?.trim(), pass = $('passIn')?.value?.trim();
      if (!email || !pass) return toast('Email & password required');
      try {
        if (authMode === 'signup') { const name = $('nameIn')?.value?.trim() || ''; await DB.signUp(email, pass, name); toast('Check your email for confirmation!'); }
        else { await DB.signIn(email, pass); }
      } catch (e) { toast(e.message || 'Auth error', 'error'); }
      return;
    }
    if (a === 'google-auth') { try { await DB.signInWithGoogle(); } catch (e) { toast(e.message, 'error'); } return; }
    if (a === 'logout') { await DB.signOut(); currentUser = null; profile = null; renderAll(); return; }

    if (!currentUser || !profile) return;

    // Onboarding
    if (a === 'set-target') { profile.target_company = b.dataset.v; await DB.upsertProfile({ id: currentUser.id, target_company: b.dataset.v }); renderAuth(); return; }
    if (a === 'set-role') { profile.target_role = b.dataset.v; await DB.upsertProfile({ id: currentUser.id, target_role: b.dataset.v }); renderAuth(); return; }
    if (a === 'finish-onboarding') { profile.daily_goal_minutes = +($('goalIn').value); profile.onboarding_done = true;
      await DB.upsertProfile({ id: currentUser.id, daily_goal_minutes: profile.daily_goal_minutes, onboarding_done: true }); renderAll(); return; }

    // DSA
    if (a === 'select-topic') { app.activeTopic = b.dataset.id; app.filterFlag = false; app.filterBookmark = false; save(); renderDSA(); return; }
    if (a === 'watch') { const t = DSA_TOPICS.find(x => x.id === b.dataset.t); if (t) mountPlayer(t); return; }
    if (a === 'filter-flag') { app.filterFlag = !app.filterFlag; app.filterBookmark = false; save(); renderDSA(); return; }
    if (a === 'filter-bookmark') { app.filterBookmark = !app.filterBookmark; app.filterFlag = false; save(); renderDSA(); return; }

    if (a === 'cycle-p') {
      const ps = getDSA(b.dataset.t, b.dataset.p);
      const newStatus = cycleStatus(ps.status, 'dsa');
      const row = { user_id: currentUser.id, section_id: b.dataset.t, problem_name: b.dataset.p, status: newStatus, attempt_count: (ps.attempt_count || 0) + 1 };
      if (newStatus === 'solved') row.solved_at = new Date().toISOString();
      if (newStatus === 'revised') row.revised_at = new Date().toISOString();
      try { const r = await DB.upsertDSAProgress(row); dsaData[`${b.dataset.t}:${b.dataset.p}`] = r;
        if (newStatus === 'solved') { await updateStreakLog('problems_solved'); await addXP(XP.solve, 'Problem solved!');
          await DB.upsertRevision({ user_id: currentUser.id, section_id: b.dataset.t, problem_name: b.dataset.p, next_revision_date: new Date(Date.now() + 864e5).toISOString().slice(0, 10), interval_days: 1, ease_factor: 2.5 }); }
        if (newStatus === 'revised') { await addXP(XP.revise, 'Revised!'); }
        await refreshStreak(); await checkBadges();
      } catch (e) { console.error(e); toast('Error saving', 'error'); }
      renderDSA(); renderDashboard(); return;
    }

    if (a === 'star-p') { try { const r = await DB.upsertDSAProgress({ user_id: currentUser.id, section_id: b.dataset.t, problem_name: b.dataset.p, confidence: +b.dataset.v });
      dsaData[`${b.dataset.t}:${b.dataset.p}`] = { ...getDSA(b.dataset.t, b.dataset.p), ...r }; } catch (e) { console.error(e); } renderDSA(); return; }

    if (a === 'flag-p') { const ps = getDSA(b.dataset.t, b.dataset.p);
      try { const r = await DB.upsertDSAProgress({ user_id: currentUser.id, section_id: b.dataset.t, problem_name: b.dataset.p, is_flagged: !ps.is_flagged });
        dsaData[`${b.dataset.t}:${b.dataset.p}`] = { ...ps, ...r }; toast(r.is_flagged ? '🚩 Flagged' : 'Unflagged'); } catch (e) { console.error(e); } renderDSA(); return; }

    if (a === 'bookmark-p') { const ps = getDSA(b.dataset.t, b.dataset.p);
      try { const r = await DB.upsertDSAProgress({ user_id: currentUser.id, section_id: b.dataset.t, problem_name: b.dataset.p, is_bookmarked: !ps.is_bookmarked });
        dsaData[`${b.dataset.t}:${b.dataset.p}`] = { ...ps, ...r }; toast(r.is_bookmarked ? '🔖 Bookmarked' : 'Removed bookmark'); } catch (e) { console.error(e); } renderDSA(); return; }

    if (a === 'ai-p') { openModal('🤖 AI Explanation', aiExplain(b.dataset.p, 'problem')); return; }
    if (a === 'ai-iv') { openModal('🤖 AI Coach', aiExplain(b.dataset.q, 'interview')); return; }
    if (a === 'open-notes') { openDrawer(b.dataset.t, b.dataset.p || ''); return; }
    if (a === 'close-drawer') { $('notesDrawer').classList.remove('open'); $('drawerOverlay').classList.add('hidden'); return; }

    // Notes
    if (a === 'save-note') {
      const title = $('dTitle')?.value?.trim() || 'Untitled', content = $('dContent')?.value?.trim() || '', tags = ($('dTags')?.value || '').split(',').map(s => s.trim()).filter(Boolean);
      try { const n = await DB.createNote({ user_id: currentUser.id, section_id: b.dataset.t || null, problem_name: b.dataset.p || null, title, content, tags, note_type: 'text' });
        notesData.unshift(n); await updateStreakLog('notes_added'); await addXP(XP.note, 'Note saved'); await refreshStreak(); await checkBadges();
        toast('📝 Note saved!'); openDrawer(b.dataset.t, b.dataset.p); renderNotes();
      } catch (e) { console.error(e); toast('Error saving note', 'error'); } return;
    }
    if (a === 'pin-note') { const n = notesData.find(x => x.id === b.dataset.id); if (n) { try { await DB.updateNote(n.id, { is_pinned: !n.is_pinned }); n.is_pinned = !n.is_pinned; renderNotes(); } catch (e) { console.error(e); } } return; }
    if (a === 'delete-note') { if (!confirm('Delete this note?')) return; try { await DB.deleteNote(b.dataset.id); notesData = notesData.filter(n => n.id !== b.dataset.id); renderNotes(); toast('Note deleted'); } catch (e) { console.error(e); } return; }
    if (a === 'toggle-notes') { notesView = notesView === 'grid' ? 'list' : 'grid'; renderNotes(); return; }

    // Interview
    if (a === 'toggle-section') { const el = $(`sec-${b.dataset.sec}`); if (el) el.classList.toggle('collapsed'); return; }
    if (a === 'cycle-iv') {
      const qs = getIV(b.dataset.sec, b.dataset.q), newS = cycleStatus(qs.status, 'interview');
      try { const r = await DB.upsertInterviewProgress({ user_id: currentUser.id, section_id: b.dataset.sec, question_id: b.dataset.q, status: newS });
        ivData[`${b.dataset.sec}:${b.dataset.q}`] = r; await updateStreakLog('interview_marked');
        if (newS === 'understood') await addXP(XP.interview, 'Concept understood!');
        await refreshStreak(); await checkBadges();
      } catch (e) { console.error(e); } renderInterview(); return;
    }
    if (a === 'star-iv') { try { const r = await DB.upsertInterviewProgress({ user_id: currentUser.id, section_id: b.dataset.sec, question_id: b.dataset.q, confidence: +b.dataset.v });
      ivData[`${b.dataset.sec}:${b.dataset.q}`] = { ...getIV(b.dataset.sec, b.dataset.q), ...r }; } catch (e) { console.error(e); } renderInterview(); return; }
    if (a === 'quick-note') {
      const text = prompt('Quick note:');
      if (text?.trim()) { try { const n = await DB.createNote({ user_id: currentUser.id, section_id: b.dataset.sec, problem_name: b.dataset.qt, title: `Interview: ${b.dataset.qt}`, content: text.trim(), tags: ['interview'], note_type: 'text' });
        notesData.unshift(n); await updateStreakLog('notes_added'); await addXP(XP.note, 'Quick note'); await refreshStreak(); toast('📝 Note saved!');
      } catch (e) { console.error(e); } } return;
    }
  });

  document.body.addEventListener('input', e => {
    if (e.target.id === 'goalIn') { const l = e.target.closest('.form-row')?.querySelector('label'); if (l) l.innerHTML = `<span class="step-num">03</span> Daily Commitment — ${e.target.value} min`; }
    if (e.target.id === 'noteSearch') renderNotes();
  });

  // File drop
  document.body.addEventListener('dragover', e => { const z = e.target.closest('#dropzone'); if (z) { e.preventDefault(); z.classList.add('dragover'); } });
  document.body.addEventListener('dragleave', e => { const z = e.target.closest('#dropzone'); if (z) z.classList.remove('dragover'); });
  document.body.addEventListener('drop', async e => {
    const z = e.target.closest('#dropzone'); if (!z || !currentUser) return; e.preventDefault(); z.classList.remove('dragover');
    const f = e.dataTransfer.files[0]; if (!f) return;
    try { const n = await DB.createNote({ user_id: currentUser.id, title: `Upload: ${f.name}`, content: 'Uploaded via drag & drop', tags: ['upload'], note_type: f.type.startsWith('image/') ? 'image' : 'file', file_name: f.name });
      notesData.unshift(n); await updateStreakLog('notes_added'); await addXP(XP.note, 'File uploaded'); toast('📎 File note created!'); renderNotes();
    } catch (e) { console.error(e); toast('Upload error', 'error'); }
  });

  $('closeModal')?.addEventListener('click', closeModal);
  $('drawerOverlay')?.addEventListener('click', () => { $('notesDrawer').classList.remove('open'); $('drawerOverlay').classList.add('hidden'); });
  document.querySelectorAll('.main-nav .nav-btn').forEach(b => b.addEventListener('click', () => { app.activeTab = b.dataset.tab; save(); renderApp(); }));
}

init();
