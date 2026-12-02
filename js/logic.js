// Pure logic: dates, sessions, tallies and grading eligibility.
// No DOM, no network — so it can be tested in Node.

// ───────── Dates (local, 'YYYY-MM-DD' strings) ─────────
export function iso(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
export function parse(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(s, n) { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); }
export function today() { return iso(new Date()); }
export function weekday(s) { return parse(s).getDay(); }            // 0 = Sun
export function weekStart(s) { const wd = weekday(s); return addDays(s, wd === 0 ? -6 : 1 - wd); } // Monday
export function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmt(s, { long = false, year = false, day = true } = {}) {
  if (!s) return '';
  const d = parse(s);
  let out = `${d.getDate()} ${MON[d.getMonth()]}`;
  if (day) out = `${(long ? DAY_LONG : DAY)[d.getDay()]} ${out}`;
  if (year) out += ` ${d.getFullYear()}`;
  return out;
}
export function fmtRange(a, b) {
  const da = parse(a), db = parse(b);
  if (da.getMonth() === db.getMonth()) return `${da.getDate()}–${db.getDate()} ${MON[db.getMonth()]} ${db.getFullYear()}`;
  return `${da.getDate()} ${MON[da.getMonth()]} – ${db.getDate()} ${MON[db.getMonth()]} ${db.getFullYear()}`;
}

// ───────── Sessions ─────────
export const KIND_LABEL = { class: 'Class', extra: 'Extra class', training: 'Training day', grading: 'Grading day' };

export function breakOn(date, breaks) {
  return breaks.find(b => b.start_date <= date && date <= b.end_date) || null;
}

// All sessions in [from, to] inclusive, sorted. Cancelled regular classes are
// included with cancelled=true so the week view can show "No class – Christmas".
export function sessionsBetween(from, to, { settings, events, breaks }) {
  const out = [];
  const classDays = settings.class_days || [2, 4];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (d >= settings.start_date && classDays.includes(weekday(d))) {
      const br = breakOn(d, breaks);
      out.push({ date: d, kind: 'class', cancelled: !!br, breakReason: br ? (br.reason || 'Break') : null });
    }
  }
  for (const e of events) {
    if (e.date >= from && e.date <= to) out.push({ date: e.date, kind: e.type, title: e.title, event: e, cancelled: false });
  }
  const order = { class: 0, extra: 1, training: 2, grading: 3 };
  return out.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind]);
}

export function countedKinds(settings) {
  const k = ['class'];
  if (settings.extra_counts !== false) k.push('extra');
  if (settings.training_counts !== false) k.push('training');
  return k;
}

// ───────── Progress / eligibility ─────────
// attendanceByStudent: Map(studentId -> array of {date, kind})
export function progress(student, { ranks, settings, attendanceByStudent, asOf = null }) {
  const rank = ranks.find(r => r.name === student.rank);
  const min = rank ? rank.min_sessions : null;
  const kinds = countedKinds(settings);
  const rows = (attendanceByStudent.get(student.id) || [])
    .filter(a => kinds.includes(a.kind) && a.date >= student.rank_since && (!asOf || a.date < asOf))
    .map(a => a.date).sort();
  const carried = student.carried_sessions || 0;
  const tally = carried + rows.length;
  let eligibleSince = null;
  if (min != null) {
    if (carried >= min) eligibleSince = student.rank_since;
    else if (rows.length >= min - carried) eligibleSince = rows[min - carried - 1];
  }
  return { tally, min, eligible: min == null ? null : tally >= min, eligibleSince, need: min == null ? 0 : Math.max(0, min - tally) };
}

export function nextRank(rankName, ranks) {
  const sorted = [...ranks].sort((a, b) => a.sort - b.sort);
  const i = sorted.findIndex(r => r.name === rankName);
  return i >= 0 && i < sorted.length - 1 ? sorted[i + 1].name : null;
}

// Earliest grading the student could attend if they come to every remaining session.
export function projection(student, prog, ctx) {
  const t = ctx.today || today();
  const gradings = ctx.events.filter(e => e.type === 'grading' && e.date >= t).map(e => e.date).sort();
  if (prog.min == null) return { reachDate: null, grading: null };
  if (prog.eligible) return { reachDate: prog.eligibleSince, grading: gradings[0] || null };
  const kinds = countedKinds(ctx.settings);
  const horizon = addDays(t, 730);
  const upcoming = sessionsBetween(t, horizon, ctx).filter(s => !s.cancelled && kinds.includes(s.kind));
  // sessions today already attended are counted in tally; skip them
  const attendedToday = new Set((ctx.attendanceByStudent.get(student.id) || []).filter(a => a.date === t).map(a => a.kind));
  const remaining = upcoming.filter(s => !(s.date === t && attendedToday.has(s.kind)));
  const hit = remaining[prog.need - 1];
  if (!hit) return { reachDate: null, grading: null };
  return { reachDate: hit.date, grading: gradings.find(g => g > hit.date) || null };
}

// Sort: seniors/juniors, highest rank first, then name
export function rosterSort(students, ranks) {
  const sortOf = Object.fromEntries(ranks.map(r => [r.name, r.sort]));
  return [...students].sort((a, b) =>
    (sortOf[b.rank] ?? 0) - (sortOf[a.rank] ?? 0) || a.name.localeCompare(b.name));
}
