import * as L from './logic.js';
import { CONFIG } from './config.js';

// ───────────────────────── State ─────────────────────────
let api;
const S = {
  core: null,              // { ranks, students, events, breaks, promotions, settings }
  att: new Set(),          // "studentId|date|kind"
  byStudent: null,         // cached Map(studentId -> [{date, kind}])
  loadedFrom: null,        // attendance loaded from this date onward
  user: null,
  div: 'all',              // roster filter: all | junior | senior
  studentFilter: 'all',    // all | junior | senior | archived
  search: '',
  calTab: 'upcoming',
};
const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const key = (sid, date, kind) => `${sid}|${date}|${kind}`;

function byStudent() {
  if (!S.byStudent) {
    S.byStudent = new Map();
    for (const k of S.att) {
      const [sid, date, kind] = k.split('|');
      if (!S.byStudent.has(sid)) S.byStudent.set(sid, []);
      S.byStudent.get(sid).push({ date, kind });
    }
  }
  return S.byStudent;
}
const ctx = (extra = {}) => ({ ...S.core, attendanceByStudent: byStudent(), ...extra });
const rankOf = name => S.core.ranks.find(r => r.name === name);
const active = () => S.core.students.filter(s => !s.archived_at);

// ───────────────────────── Boot ─────────────────────────
async function boot() {
  try {
    if (CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY) {
      const { createSupabaseBackend } = await import('./backend-supabase.js');
      api = await createSupabaseBackend(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
    } else {
      const { createDemoBackend } = await import('./backend-demo.js');
      api = createDemoBackend();
    }
    S.user = await api.currentUser();
    if (api.needsPassword && S.user) return renderSetPassword();
    if (!S.user) return renderSignIn();
    await loadEverything();
    api.subscribe(onRemoteChange);
    window.addEventListener('hashchange', render);
    render();
  } catch (e) {
    $app.innerHTML = `<div class="auth"><h1>Couldn't start</h1><p class="muted">${esc(e.message)}</p><button class="btn primary" onclick="location.reload()">Try again</button></div>`;
  }
}

async function loadEverything() {
  S.core = await api.loadCore();
  const from = [L.weekStart(L.today()), S.core.settings.start_date, ...active().map(s => s.rank_since)].sort()[0];
  const rows = await api.loadAttendance(from, null);
  S.att = new Set(rows.map(r => key(r.student_id, r.date, r.kind)));
  S.byStudent = null;
  S.loadedFrom = from;
}

async function ensureFrom(date) {
  if (!date || date >= S.loadedFrom) return;
  const rows = await api.loadAttendance(date, L.addDays(S.loadedFrom, -1));
  rows.forEach(r => S.att.add(key(r.student_id, r.date, r.kind)));
  S.byStudent = null; S.loadedFrom = date;
}

let reloadTimer;
function onRemoteChange(ch) {
  if (ch.table === 'attendance' && (ch.type === 'INSERT' || ch.type === 'DELETE')) {
    const r = ch.type === 'INSERT' ? ch.new : ch.old;
    if (r && r.student_id) {
      const k = key(r.student_id, r.date, r.kind);
      if (ch.type === 'INSERT') S.att.add(k); else S.att.delete(k);
      S.byStudent = null; render(); return;
    }
  }
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    try {
      if (ch.type === 'RESYNC') await loadEverything();
      else { S.core = await api.loadCore(); await ensureFrom([...active().map(s => s.rank_since)].sort()[0]); }
      render();
    } catch { /* offline — next resync will catch up */ }
  }, 250);
}

// ───────────────────────── Rendering helpers ─────────────────────────
function belt(rankName) {
  const r = rankOf(rankName) || { color: '#ccc' };
  return `<span class="belt" style="--c:${esc(r.color)};--t:${esc(r.tip_color || r.color)}" aria-hidden="true"></span>`;
}
function progressBar(p) {
  if (p.min == null) return '';
  const pct = Math.min(100, Math.round(p.tally / Math.max(1, p.min) * 100));
  return `<div class="bar ${p.eligible ? 'ok' : ''}"><i style="width:${pct}%"></i></div>`;
}
function tallyChip(p) {
  if (p.min == null) return `<span class="chip">${p.tally}</span>`;
  return p.eligible ? `<span class="chip ok">${p.tally}/${p.min} ✓</span>` : `<span class="chip">${p.tally}/${p.min}</span>`;
}
function segmented(name, value, options) {
  return `<div class="seg" role="tablist">${options.map(([v, label]) =>
    `<button role="tab" data-action="seg" data-name="${name}" data-value="${v}" class="${v === value ? 'on' : ''}">${label}</button>`).join('')}</div>`;
}
function header(title, { back, right = '', sub = '' } = {}) {
  return `<header class="top">
    ${back ? `<a class="back" href="${back}" aria-label="Back">‹</a>` : '<span></span>'}
    <div class="title"><h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
    <div class="right">${right}</div></header>`;
}
function toast(msg, bad = false) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2600);
}
function demoBanner() {
  return api.mode === 'demo' ? `<div class="demo">Demo mode — sample data on this device only. <a href="#/settings">Set up sharing</a></div>` : '';
}

// Keep the search box focused across re-renders.
function paint(html) {
  const a = document.activeElement;
  const id = a && a.id, pos = a && a.selectionStart;
  const scroll = window.scrollY;
  $app.innerHTML = html;
  if (id) { const el = document.getElementById(id); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} } }
  window.scrollTo(0, scroll);
}

let lastRoute = '';
function render() {
  if (!S.core) return;
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const route = parts[0] || 'week';
  if (location.hash !== lastRoute) { lastRoute = location.hash; window.scrollTo(0, 0); }
  let body;
  switch (route) {
    case 'session': body = viewSession(parts[1], parts[2]); break;
    case 'students': body = viewStudents(); break;
    case 'student': body = parts[1] === 'new' ? viewStudentForm(null) : parts[2] === 'edit' ? viewStudentForm(parts[1]) : viewStudent(parts[1]); break;
    case 'calendar': body = viewCalendar(); break;
    case 'settings': body = viewSettings(); break;
    default: body = viewWeek(parts[1]);
  }
  const tab = route === 'session' ? 'week' : route === 'student' ? 'students' : route;
  const tabs = [['week', 'Week', '📅'], ['students', 'Students', '🥋'], ['calendar', 'Calendar', '🗓️'], ['settings', 'Settings', '⚙️']];
  paint(`${demoBanner()}<main>${body}</main>
    <nav class="tabs">${tabs.map(([r, label, icon]) =>
      `<a href="#/${r}" class="${tab === r ? 'on' : ''}"><span>${icon}</span>${label}</a>`).join('')}</nav>`);
}

// ───────────────────────── Week ─────────────────────────
function viewWeek(startParam) {
  const t = L.today();
  const start = startParam ? L.weekStart(startParam) : L.weekStart(t);
  const end = L.addDays(start, 6);
  if (start < S.loadedFrom) ensureFrom(start).then(render);
  const sessions = L.sessionsBetween(start, end, S.core);
  const isThis = start === L.weekStart(t);
  const cards = sessions.map(s => {
    if (s.cancelled) return `<div class="card session off"><div class="when"><b>${L.fmt(s.date, { long: true })}</b><span>No class — ${esc(s.breakReason)}</span></div></div>`;
    const present = active().concat(S.core.students.filter(x => x.archived_at)).filter(st => S.att.has(key(st.id, s.date, s.kind)));
    const jr = present.filter(p => p.division === 'junior').length, sr = present.length - jr;
    return `<a class="card session k-${s.kind} ${s.date === t ? 'today' : ''}" href="#/session/${s.date}/${s.kind}">
      <div class="when"><b>${L.fmt(s.date, { long: true })}</b><span>${esc(s.title || L.KIND_LABEL[s.kind])}${s.date === t ? ' · Today' : ''}</span></div>
      <div class="count"><b>${present.length}</b><span>${present.length ? `${jr} jnr · ${sr} snr` : 'present'}</span></div></a>`;
  }).join('');
  const preStart = end < S.core.settings.start_date
    ? `<div class="note">Attendance tracking starts ${L.fmt(S.core.settings.start_date, { long: true, year: true })}. <a href="#/week/${S.core.settings.start_date}">Go to that week</a></div>` : '';
  // next grading summary
  const g = S.core.events.filter(e => e.type === 'grading' && e.date >= t).sort((a, b) => a.date.localeCompare(b.date))[0];
  let gradingCard = '';
  if (g) {
    const elig = active().filter(st => L.progress(st, ctx({ asOf: g.date })).eligible).length;
    gradingCard = `<a class="card grading-next" href="#/session/${g.date}/grading"><div><span class="eyebrow">Next grading</span><b>${L.fmt(g.date, { long: true, year: true })}</b></div><div class="count"><b>${elig}</b><span>eligible now</span></div></a>`;
  }
  return `${header(isThis ? 'This week' : 'Week', {
      sub: L.fmtRange(start, end),
      right: isThis ? '' : `<a class="btn small" href="#/week">Today</a>` })}
    <div class="weeknav">
      <a class="btn" href="#/week/${L.addDays(start, -7)}">‹ Prev</a>
      <a class="btn" href="#/week/${L.addDays(start, 7)}">Next ›</a>
    </div>
    ${preStart}
    ${cards || '<div class="empty">No sessions this week.</div>'}
    ${gradingCard}`;
}

// ───────────────────────── Session roster ─────────────────────────
function viewSession(date, kind) {
  if (!date || !kind) return viewWeek();
  if (date < S.loadedFrom) ensureFrom(date).then(render);
  const event = S.core.events.find(e => e.date === date && e.type === kind);
  const br = kind === 'class' ? L.breakOn(date, S.core.breaks) : null;
  const back = `#/week/${L.weekStart(date)}`;
  const title = L.fmt(date, { long: true });
  const sub = (event && event.title) || L.KIND_LABEL[kind];
  const editBtn = event ? `<button class="btn small" data-action="edit-event" data-id="${event.id}">Edit</button>` : '';
  if (br) return `${header(title, { back, sub })}<div class="note">No class — ${esc(br.reason || 'break')}.</div>`;

  const isGrading = kind === 'grading';
  let people = active();
  // include archived students who were present that day, for history
  people = people.concat(S.core.students.filter(s => s.archived_at && S.att.has(key(s.id, date, kind))));
  const presentCount = people.filter(s => S.att.has(key(s.id, date, kind))).length;
  if (S.div !== 'all') people = people.filter(s => s.division === S.div);
  if (S.search) people = people.filter(s => s.name.toLowerCase().includes(S.search.toLowerCase()));
  const groups = S.div === 'all' ? [['senior', 'Seniors'], ['junior', 'Juniors']] : [[S.div, S.div === 'junior' ? 'Juniors' : 'Seniors']];

  const rows = groups.map(([d, label]) => {
    const list = L.rosterSort(people.filter(s => s.division === d), S.core.ranks);
    if (!list.length) return '';
    return `<h2 class="group">${label} <span>${list.filter(s => S.att.has(key(s.id, date, kind))).length}/${list.length}</span></h2>
      <div class="list">${list.map(s => rosterRow(s, date, kind, isGrading)).join('')}</div>`;
  }).join('');

  return `${header(title, { back, sub, right: editBtn })}
    <div class="sticky">
      ${segmented('div', S.div, [['all', 'All'], ['junior', 'Juniors'], ['senior', 'Seniors']])}
      <div class="searchrow"><input id="search" type="search" placeholder="Search names" value="${esc(S.search)}" data-action="search" autocomplete="off"><span class="present">${presentCount} present</span></div>
    </div>
    ${isGrading ? '<p class="hint">Tick who attended. Tap <b>Passed</b> to promote a student — their tally restarts at the new rank.</p>' : ''}
    ${rows || '<div class="empty">No students match.</div>'}`;
}

function rosterRow(s, date, kind, isGrading) {
  const on = S.att.has(key(s.id, date, kind));
  const promo = isGrading ? S.core.promotions.find(p => p.student_id === s.id && p.date === date) : null;
  // At a grading, eligibility is judged on sessions before that day, at the rank they held.
  let chip;
  if (isGrading) {
    const asStudent = promo ? { ...s, rank: promo.from_rank, rank_since: promo.prev_rank_since, carried_sessions: promo.prev_carried_sessions } : s;
    const p = L.progress(asStudent, ctx({ asOf: date }));
    chip = p.min == null || promo ? '' : p.eligible ? `<span class="chip ok">Eligible</span>` : `<span class="chip warn">${p.tally}/${p.min}</span>`;
  } else chip = tallyChip(L.progress(s, ctx()));
  const promoUI = isGrading && on
    ? (promo ? `<span class="passed">→ ${esc(promo.to_rank)} <button class="link" data-action="undo-promo" data-id="${promo.id}">Undo</button></span>`
             : (L.nextRank(s.rank, S.core.ranks) ? `<button class="btn small pass" data-action="promote" data-sid="${s.id}" data-date="${date}">Passed</button>` : ''))
    : '';
  return `<div class="row ${on ? 'on' : ''} ${s.archived_at ? 'archived' : ''}">
    <button class="tap" data-action="toggle" data-sid="${s.id}" data-date="${date}" data-kind="${kind}" aria-pressed="${on}">
      ${belt(promo ? promo.from_rank : s.rank)}
      <span class="who"><b>${esc(s.name)}</b><small>${esc(promo ? promo.from_rank : s.rank)}${s.archived_at ? ' · archived' : ''}</small></span>
      ${chip}
      <span class="check" aria-hidden="true">${on ? '✓' : ''}</span>
    </button>${promoUI}</div>`;
}

// ───────────────────────── Students ─────────────────────────
function viewStudents() {
  let list = S.studentFilter === 'archived' ? S.core.students.filter(s => s.archived_at) : active();
  if (S.studentFilter === 'junior' || S.studentFilter === 'senior') list = list.filter(s => s.division === S.studentFilter);
  if (S.search) list = list.filter(s => s.name.toLowerCase().includes(S.search.toLowerCase()));
  const groups = S.studentFilter === 'all' ? [['senior', 'Seniors'], ['junior', 'Juniors']]
    : S.studentFilter === 'archived' ? [[null, 'Archived']] : [[S.studentFilter, S.studentFilter === 'junior' ? 'Juniors' : 'Seniors']];
  const body = groups.map(([d, label]) => {
    const g = L.rosterSort(d ? list.filter(s => s.division === d) : list, S.core.ranks);
    if (!g.length) return '';
    return `<h2 class="group">${label} <span>${g.length}</span></h2><div class="list">${g.map(s => {
      const p = L.progress(s, ctx());
      return `<a class="row link-row" href="#/student/${s.id}">${belt(s.rank)}
        <span class="who"><b>${esc(s.name)}</b><small>${esc(s.rank)}${d ? '' : ' · ' + s.division}</small>${progressBar(p)}</span>
        ${tallyChip(p)}<span class="chev">›</span></a>`;
    }).join('')}</div>`;
  }).join('');
  return `${header('Students', { right: `<a class="btn small primary" href="#/student/new">+ Add</a>` })}
    <div class="sticky">
      ${segmented('studentFilter', S.studentFilter, [['all', 'All'], ['junior', 'Juniors'], ['senior', 'Seniors'], ['archived', 'Archived']])}
      <div class="searchrow"><input id="search" type="search" placeholder="Search names" value="${esc(S.search)}" data-action="search" autocomplete="off"></div>
    </div>
    ${body || `<div class="empty">${S.core.students.length ? 'No students match.' : 'No students yet. Tap <b>+ Add</b> to add your first.'}</div>`}`;
}

function viewStudent(id) {
  const s = S.core.students.find(x => x.id === id);
  if (!s) return `${header('Student', { back: '#/students' })}<div class="empty">Not found.</div>`;
  if (s.joined_on < S.loadedFrom) ensureFrom(s.joined_on).then(render);
  const p = L.progress(s, ctx());
  const pr = L.projection(s, p, ctx());
  const next = L.nextRank(s.rank, S.core.ranks);
  let status;
  if (p.min == null) status = `<p>No minimum set for ${esc(s.rank)}.</p>`;
  else if (p.eligible) status = `<p class="ok-text"><b>Eligible to grade${next ? ` for ${esc(next)}` : ''}</b> since ${L.fmt(p.eligibleSince, { year: true })}.</p>
    ${pr.grading ? `<p>Next grading: <b>${L.fmt(pr.grading, { long: true, year: true })}</b></p>` : '<p class="muted">No upcoming grading scheduled.</p>'}`;
  else status = `<p>Needs <b>${p.need}</b> more session${p.need === 1 ? '' : 's'}.</p>
    ${pr.reachDate ? `<p>Could be eligible by <b>${L.fmt(pr.reachDate, { year: true })}</b>${pr.grading ? `, in time for the grading on <b>${L.fmt(pr.grading, { long: true, year: true })}</b>` : ' (no grading scheduled after that yet)'}.</p><p class="muted small">Assumes they attend every remaining class.</p>` : ''}`;

  const hist = (byStudent().get(s.id) || []).slice().sort((a, b) => b.date.localeCompare(a.date));
  const counted = L.countedKinds(S.core.settings);
  const promos = S.core.promotions.filter(x => x.student_id === s.id).sort((a, b) => b.date.localeCompare(a.date));
  return `${header(esc(s.name), { back: '#/students', right: `<a class="btn small" href="#/student/${s.id}/edit">Edit</a>` })}
    ${s.archived_at ? `<div class="note">Archived ${L.fmt(s.archived_at.slice(0, 10), { year: true })}. Their records are kept.</div>` : ''}
    <div class="card profile">${belt(s.rank)}<div><b>${esc(s.rank)}</b><span>${s.division === 'junior' ? 'Junior' : 'Senior'} · joined ${L.fmt(s.joined_on, { year: true, day: false })}</span></div></div>
    <div class="card">
      <div class="big">${p.tally}${p.min != null ? `<small> / ${p.min}</small>` : ''}</div>
      <div class="muted small">sessions at ${esc(s.rank)} since ${L.fmt(s.rank_since, { year: true, day: false })}${s.carried_sessions ? ` (incl. ${s.carried_sessions} carried over)` : ''}</div>
      ${progressBar(p)}${status}
    </div>
    ${s.notes ? `<div class="card"><span class="eyebrow">Notes</span><p>${esc(s.notes)}</p></div>` : ''}
    <h2 class="group">Grading history</h2>
    <div class="list">${promos.length ? promos.map((x, i) => `<div class="row plain">${belt(x.to_rank)}<span class="who"><b>${esc(x.from_rank)} → ${esc(x.to_rank)}</b><small>${L.fmt(x.date, { year: true })}</small></span>${i === 0 ? `<button class="link" data-action="undo-promo" data-id="${x.id}">Undo</button>` : ''}</div>`).join('') : '<div class="row plain muted">No gradings recorded yet.</div>'}</div>
    <h2 class="group">Attendance <span>${hist.length}</span></h2>
    <div class="list">${hist.length ? hist.slice(0, 60).map(a => `<a class="row plain" href="#/session/${a.date}/${a.kind}"><span class="who"><b>${L.fmt(a.date, { year: true })}</b><small>${L.KIND_LABEL[a.kind]}${counted.includes(a.kind) && a.date >= s.rank_since ? '' : ' · not in tally'}</small></span><span class="chev">›</span></a>`).join('') : '<div class="row plain muted">No attendance yet.</div>'}</div>
    <div class="actions">${s.archived_at
      ? `<button class="btn" data-action="restore" data-id="${s.id}">Restore student</button>`
      : `<button class="btn danger" data-action="archive" data-id="${s.id}">Archive (left the club)</button>`}</div>`;
}

function viewStudentForm(id) {
  const s = id ? S.core.students.find(x => x.id === id) : null;
  const t = L.today(), start = S.core.settings.start_date;
  const v = s || { name: '', division: 'junior', rank: '10th Gup', joined_on: t, rank_since: t > start ? t : start, carried_sessions: 0, notes: '' };
  const ranks = [...S.core.ranks].sort((a, b) => a.sort - b.sort);
  return `${header(s ? 'Edit student' : 'New student', { back: s ? `#/student/${s.id}` : '#/students' })}
    <form class="form" data-form="student" data-id="${s ? s.id : ''}">
      <label>Name<input name="name" required value="${esc(v.name)}" autocomplete="off"></label>
      <label>Group
        <div class="seg">${['junior', 'senior'].map(d => `<label class="segopt"><input type="radio" name="division" value="${d}" ${v.division === d ? 'checked' : ''}><span>${d === 'junior' ? 'Junior' : 'Senior'}</span></label>`).join('')}</div>
      </label>
      <label>Rank<select name="rank">${ranks.map(r => `<option ${r.name === v.rank ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
      <label>Joined<input type="date" name="joined_on" value="${v.joined_on}" required></label>
      <fieldset><legend>Grading tally</legend>
        <label>Count sessions from<input type="date" name="rank_since" value="${v.rank_since}" required></label>
        <label>Sessions already done at this rank before that date<input type="number" name="carried_sessions" min="0" inputmode="numeric" value="${v.carried_sessions || 0}"></label>
        <p class="hint">For your initial setup, enter how many sessions each student has done since their last grading.</p>
      </fieldset>
      <label>Notes<textarea name="notes" rows="3">${esc(v.notes || '')}</textarea></label>
      <button class="btn primary block" type="submit">${s ? 'Save' : 'Add student'}</button>
    </form>`;
}

// ───────────────────────── Calendar ─────────────────────────
function viewCalendar() {
  const t = L.today();
  const up = S.calTab === 'upcoming';
  const items = [
    ...S.core.events.map(e => ({ date: e.date, end: e.date, html: `<a class="row link-row" href="#/session/${e.date}/${e.type}"><span class="dot k-${e.type}"></span><span class="who"><b>${L.fmt(e.date, { long: true, year: true })}</b><small>${esc(e.title || L.KIND_LABEL[e.type])}</small></span><span class="chev">›</span></a>` })),
    ...S.core.breaks.map(b => ({ date: b.start_date, end: b.end_date, html: `<button class="row link-row" data-action="edit-break" data-id="${b.id}"><span class="dot k-break"></span><span class="who"><b>${L.fmt(b.start_date, { year: b.start_date.slice(0, 4) !== b.end_date.slice(0, 4) })} – ${L.fmt(b.end_date, { year: true })}</b><small>Break · ${esc(b.reason || 'No classes')}</small></span><span class="chev">›</span></button>` })),
  ].filter(i => up ? i.end >= t : i.end < t).sort((a, b) => up ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
  return `${header('Calendar')}
    <div class="addgrid">
      <button class="btn" data-action="new-event" data-type="grading"><span class="dot k-grading"></span>Grading day</button>
      <button class="btn" data-action="new-event" data-type="training"><span class="dot k-training"></span>Training day</button>
      <button class="btn" data-action="new-event" data-type="extra"><span class="dot k-extra"></span>Extra class</button>
      <button class="btn" data-action="new-break"><span class="dot k-break"></span>Break</button>
    </div>
    ${segmented('calTab', S.calTab, [['upcoming', 'Upcoming'], ['past', 'Past']])}
    <p class="hint">Regular classes run every ${(S.core.settings.class_days || []).map(d => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]).join(' and ')} except during breaks.</p>
    <div class="list">${items.map(i => i.html).join('') || `<div class="row plain muted">Nothing ${up ? 'coming up' : 'yet'}.</div>`}</div>`;
}

// ───────────────────────── Settings ─────────────────────────
function viewSettings() {
  const st = S.core.settings;
  const ranks = [...S.core.ranks].sort((a, b) => a.sort - b.sort);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return `${header('Settings')}
    <h2 class="group">Minimum sessions before grading</h2>
    <p class="hint">Sessions a student needs at each rank before they can attend the next grading. Leave blank for no minimum.</p>
    <div class="list">${ranks.map(r => `<label class="row plain">${belt(r.name)}<span class="who"><b>${esc(r.name)}</b></span>
      <input class="num" type="number" min="0" inputmode="numeric" value="${r.min_sessions ?? ''}" data-action="min" data-rank="${esc(r.name)}"></label>`).join('')}</div>

    <h2 class="group">What counts toward the tally</h2>
    <div class="list">
      <label class="row plain"><span class="who"><b>Regular classes</b></span><input type="checkbox" checked disabled></label>
      <label class="row plain"><span class="who"><b>Sunday training days</b></span><input type="checkbox" data-action="setting-bool" data-key="training_counts" ${st.training_counts !== false ? 'checked' : ''}></label>
      <label class="row plain"><span class="who"><b>Extra classes</b></span><input type="checkbox" data-action="setting-bool" data-key="extra_counts" ${st.extra_counts !== false ? 'checked' : ''}></label>
    </div>

    <h2 class="group">Class schedule</h2>
    <div class="list">
      <div class="row plain daypick">${days.map((d, i) => `<label><input type="checkbox" data-action="classday" value="${i}" ${(st.class_days || []).includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>
      <label class="row plain"><span class="who"><b>Tracking starts</b></span><input type="date" value="${st.start_date}" data-action="start-date"></label>
    </div>

    <h2 class="group">Export</h2>
    <div class="list">
      <button class="row link-row" data-action="export-students"><span class="who"><b>Students & tallies (CSV)</b></span><span class="chev">↓</span></button>
      <button class="row link-row" data-action="export-attendance"><span class="who"><b>All attendance (CSV)</b></span><span class="chev">↓</span></button>
    </div>

    <h2 class="group">Account</h2>
    <div class="list">
      ${api.mode === 'demo'
        ? `<div class="row plain"><span class="who"><b>Demo mode</b><small>Data is stored only on this device. Follow the setup guide in the GitHub repo (README) to connect a shared database so all instructors see the same records.</small></span></div>
           <button class="row link-row" data-action="reset-demo"><span class="who"><b>Reset demo data</b></span></button>`
        : `<div class="row plain"><span class="who"><b>Signed in</b><small>${esc(S.user && S.user.email)}</small></span></div>
           <button class="row link-row" data-action="sign-out"><span class="who"><b>Sign out</b></span></button>`}
    </div>
    <p class="hint center">Add to your iPhone: open in Safari → Share → <b>Add to Home Screen</b>.</p>`;
}

// ───────────────────────── Sheets (modal forms) ─────────────────────────
function sheet(html, onSubmit, onDelete) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<form class="sheet form">${html}
    <div class="sheet-actions">
      ${onDelete ? '<button type="button" class="btn danger" data-x="delete">Delete</button>' : ''}
      <button type="button" class="btn" data-x="cancel">Cancel</button>
      <button type="submit" class="btn primary">Save</button></div></form>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('click', async e => {
    if (e.target === wrap || e.target.dataset.x === 'cancel') close();
    if (e.target.dataset.x === 'delete' && confirm('Delete this?')) {
      try { await onDelete(); close(); } catch (err) { toast(err.message, true); }
    }
  });
  wrap.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    try { await onSubmit(data); close(); } catch (err) { toast(err.message, true); }
  });
  const first = wrap.querySelector('input:not([type=hidden]),select');
  if (first && !('ontouchstart' in window)) first.focus();
}

function eventSheet(ev, type) {
  const e = ev || { date: '', type, title: '', notes: '' };
  sheet(`<h2>${ev ? 'Edit' : 'New'} ${L.KIND_LABEL[e.type].toLowerCase()}</h2>
    <label>Date<input type="date" name="date" value="${e.date}" required></label>
    <label>Title (optional)<input name="title" value="${esc(e.title || '')}" placeholder="${L.KIND_LABEL[e.type]}"></label>
    <label>Notes<textarea name="notes" rows="2">${esc(e.notes || '')}</textarea></label>`,
    async d => {
      const wd = L.weekday(d.date);
      if (e.type === 'grading' && wd !== 6 && !confirm('Gradings are usually on a Saturday. Save anyway?')) return;
      if (e.type === 'training' && wd !== 0 && !confirm('Training days are usually on a Sunday. Save anyway?')) return;
      if (ev && ev.date !== d.date && [...S.att].some(k => k.endsWith(`|${ev.date}|${ev.type}`)))
        throw new Error('Attendance has already been recorded for this day, so the date can’t be changed.');
      await api.saveEvent({ ...(ev ? { id: ev.id } : {}), type: e.type, date: d.date, title: d.title || null, notes: d.notes || null });
      S.core = await api.loadCore(); render(); toast('Saved');
    },
    ev ? async () => {
      if ([...S.att].some(k => k.endsWith(`|${ev.date}|${ev.type}`)) && !confirm('Attendance was recorded for this day. Delete it anyway? The attendance records will be hidden.')) return;
      await api.deleteEvent(ev.id); S.core = await api.loadCore(); location.hash = '#/calendar'; render();
    } : null);
}

function breakSheet(br) {
  const b = br || { start_date: '', end_date: '', reason: '' };
  sheet(`<h2>${br ? 'Edit' : 'New'} break</h2>
    <p class="hint">Regular classes between these dates won't run.</p>
    <label>First day off<input type="date" name="start_date" value="${b.start_date}" required></label>
    <label>Last day off<input type="date" name="end_date" value="${b.end_date}" required></label>
    <label>Reason<input name="reason" value="${esc(b.reason || '')}" placeholder="e.g. Christmas"></label>`,
    async d => {
      if (d.end_date < d.start_date) throw new Error('The last day must be on or after the first day.');
      await api.saveBreak({ ...(br ? { id: br.id } : {}), start_date: d.start_date, end_date: d.end_date, reason: d.reason || null });
      S.core = await api.loadCore(); render(); toast('Saved');
    },
    br ? async () => { await api.deleteBreak(br.id); S.core = await api.loadCore(); render(); } : null);
}

function promoteSheet(student, date) {
  const ranks = [...S.core.ranks].sort((a, b) => a.sort - b.sort).filter(r => r.sort > (rankOf(student.rank) || {}).sort);
  const next = L.nextRank(student.rank, S.core.ranks);
  sheet(`<h2>Promote ${esc(student.name)}</h2>
    <p>From <b>${esc(student.rank)}</b> to:</p>
    <label>New rank<select name="to">${ranks.map(r => `<option ${r.name === next ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
    <p class="hint">Their session tally restarts from ${L.fmt(date, { year: true })}.</p>`,
    async d => {
      await api.promote(student, date, d.to);
      S.core = await api.loadCore(); render(); toast(`${student.name} → ${d.to}`);
    });
}

// ───────────────────────── Actions ─────────────────────────
function download(name, rows) {
  const csv = rows.map(r => r.map(c => { const s = String(c ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'INPUT') return;
  const a = el.dataset.action;
  try {
    if (a === 'seg') { S[el.dataset.name] = el.dataset.value; render(); }
    else if (a === 'toggle') {
      const { sid, date, kind } = el.dataset; const k = key(sid, date, kind);
      const present = !S.att.has(k);
      if (kind === 'grading' && !present && S.core.promotions.some(p => p.student_id === sid && p.date === date)) { toast('Undo their promotion first.', true); return; }
      present ? S.att.add(k) : S.att.delete(k); S.byStudent = null; render();
      try { await api.setAttendance(sid, date, kind, present); }
      catch (err) { present ? S.att.delete(k) : S.att.add(k); S.byStudent = null; render(); toast('Not saved — check your connection.', true); }
    }
    else if (a === 'promote') promoteSheet(S.core.students.find(s => s.id === el.dataset.sid), el.dataset.date);
    else if (a === 'undo-promo') {
      const p = S.core.promotions.find(x => x.id === el.dataset.id);
      const later = S.core.promotions.some(x => x.student_id === p.student_id && x.date > p.date);
      if (later) { toast('Undo the later grading first.', true); return; }
      if (!confirm(`Undo promotion to ${p.to_rank}?`)) return;
      await api.undoPromotion(p); S.core = await api.loadCore(); await ensureFrom(p.prev_rank_since); render();
    }
    else if (a === 'edit-event') eventSheet(S.core.events.find(x => x.id === el.dataset.id));
    else if (a === 'new-event') eventSheet(null, el.dataset.type);
    else if (a === 'new-break') breakSheet(null);
    else if (a === 'edit-break') breakSheet(S.core.breaks.find(x => x.id === el.dataset.id));
    else if (a === 'archive') {
      if (!confirm('Archive this student? They\'ll be hidden from rolls but all records are kept. You can restore them later.')) return;
      const s = S.core.students.find(x => x.id === el.dataset.id);
      await api.saveStudent({ ...s, archived_at: new Date().toISOString() }); S.core = await api.loadCore(); render(); toast('Archived');
    }
    else if (a === 'restore') {
      const s = S.core.students.find(x => x.id === el.dataset.id);
      await api.saveStudent({ ...s, archived_at: null }); S.core = await api.loadCore(); await ensureFrom(s.rank_since); render(); toast('Restored');
    }
    else if (a === 'export-students') {
      const rows = [['Name', 'Group', 'Rank', 'Counting from', 'Carried', 'Tally', 'Minimum', 'Eligible', 'Eligible since', 'Joined', 'Archived']];
      for (const s of L.rosterSort(S.core.students, S.core.ranks)) {
        const p = L.progress(s, ctx());
        rows.push([s.name, s.division, s.rank, s.rank_since, s.carried_sessions, p.tally, p.min ?? '', p.eligible ? 'yes' : 'no', p.eligibleSince || '', s.joined_on, s.archived_at ? s.archived_at.slice(0, 10) : '']);
      }
      download(`students-${L.today()}.csv`, rows);
    }
    else if (a === 'export-attendance') {
      const rows = await api.loadAttendance(null, null);
      const names = Object.fromEntries(S.core.students.map(s => [s.id, s]));
      download(`attendance-${L.today()}.csv`, [['Date', 'Session', 'Name', 'Group'],
        ...rows.sort((x, y) => x.date.localeCompare(y.date)).map(r => [r.date, L.KIND_LABEL[r.kind], names[r.student_id]?.name, names[r.student_id]?.division])]);
    }
    else if (a === 'reset-demo') { if (confirm('Reset all demo data?')) { api.reset(); location.reload(); } }
    else if (a === 'sign-out') { await api.signOut(); location.reload(); }
  } catch (err) { toast(err.message, true); }
});

document.addEventListener('input', e => {
  if (e.target.dataset.action === 'search') { S.search = e.target.value; render(); }
});

document.addEventListener('change', async e => {
  const el = e.target, a = el.dataset.action;
  try {
    if (a === 'min') {
      const v = el.value === '' ? null : Math.max(0, parseInt(el.value, 10));
      await api.saveRank({ name: el.dataset.rank, min_sessions: v });
      S.core = await api.loadCore(); toast(`${el.dataset.rank}: ${v ?? 'no minimum'}`);
    } else if (a === 'setting-bool') {
      await api.saveSetting(el.dataset.key, el.checked); S.core = await api.loadCore(); render();
    } else if (a === 'classday') {
      const days = [...document.querySelectorAll('[data-action=classday]:checked')].map(x => +x.value);
      await api.saveSetting('class_days', days); S.core = await api.loadCore(); render();
    } else if (a === 'start-date' && el.value) {
      await api.saveSetting('start_date', el.value); S.core = await api.loadCore(); await ensureFrom(el.value); render();
    }
  } catch (err) { toast(err.message, true); }
});

document.addEventListener('submit', async e => {
  const f = e.target;
  if (f.dataset.form !== 'student') return;
  e.preventDefault();
  const d = Object.fromEntries(new FormData(f));
  const existing = f.dataset.id ? S.core.students.find(s => s.id === f.dataset.id) : null;
  const row = {
    ...(existing || {}), name: d.name.trim(), division: d.division, rank: d.rank, joined_on: d.joined_on,
    rank_since: d.rank_since, carried_sessions: Math.max(0, parseInt(d.carried_sessions || '0', 10)), notes: d.notes || null,
  };
  if (!row.name) return toast('Please enter a name.', true);
  if (!existing) row.archived_at = null;
  try {
    const saved = await api.saveStudent(row);
    S.core = await api.loadCore(); await ensureFrom(row.rank_since);
    toast(existing ? 'Saved' : `${row.name} added`);
    location.hash = `#/student/${saved.id}`;
  } catch (err) { toast(err.message, true); }
});

// ───────────────────────── Auth screens ─────────────────────────
function renderSignIn(msg = '') {
  $app.innerHTML = `<div class="auth">
    <img src="icons/icon-192.png" alt="" width="72" height="72">
    <h1>Attendance</h1><p class="muted">South Eastern Taekwondo</p>
    <form class="form" id="signin">
      <label>Email<input type="email" name="email" autocomplete="username" required></label>
      <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
      <button class="btn primary block">Sign in</button>
      ${msg ? `<p class="hint center">${esc(msg)}</p>` : ''}
      <button type="button" class="link center" id="forgot">Forgot password?</button>
    </form></div>`;
  const f = document.getElementById('signin');
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    try { await api.signIn(d.email.trim(), d.password); location.reload(); }
    catch (err) { renderSignIn(err.message); }
  });
  document.getElementById('forgot').addEventListener('click', async () => {
    const email = f.email.value.trim();
    if (!email) return renderSignIn('Enter your email first, then tap “Forgot password?”.');
    try { await api.resetPassword(email); renderSignIn('Check your email for a link to set a new password.'); }
    catch (err) { renderSignIn(err.message); }
  });
}

function renderSetPassword(msg = '') {
  $app.innerHTML = `<div class="auth"><h1>Choose a password</h1>
    <p class="muted">You'll use this with your email to sign in on any device.</p>
    <form class="form" id="setpw">
      <label>New password<input type="password" name="pw" minlength="8" autocomplete="new-password" required></label>
      <button class="btn primary block">Save password</button>
      ${msg ? `<p class="hint center">${esc(msg)}</p>` : ''}
    </form></div>`;
  document.getElementById('setpw').addEventListener('submit', async e => {
    e.preventDefault();
    try { await api.setPassword(e.target.pw.value); location.reload(); }
    catch (err) { renderSetPassword(err.message); }
  });
}

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
boot();
