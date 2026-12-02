// Demo backend: stores everything in this browser only (localStorage).
// Used automatically until Supabase details are added to js/config.js.
import { addDays, today, weekStart, sessionsBetween } from './logic.js';

const KEY = 'tkd-demo-v1';
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

const RANKS = [
  ['10th Gup', 10, 20, '#ffffff', null], ['9th Gup', 20, 20, '#ffffff', '#f5c400'], ['8th Gup', 30, 20, '#f5c400', null],
  ['7th Gup', 40, 20, '#f5c400', '#1e9e48'], ['6th Gup', 50, 24, '#1e9e48', null], ['5th Gup', 60, 24, '#1e9e48', '#1f5fbf'],
  ['4th Gup', 70, 24, '#1f5fbf', null], ['3rd Gup', 80, 30, '#1f5fbf', '#d32f2f'], ['2nd Gup', 90, 30, '#d32f2f', null],
  ['1st Gup', 100, 30, '#d32f2f', '#111111'], ['Black', 110, 40, '#111111', '#d32f2f'], ['1st Dan', 120, 60, '#111111', null],
  ['2nd Dan', 130, 80, '#111111', null], ['3rd Dan', 140, 100, '#111111', null], ['4th Dan', 150, null, '#111111', null],
  ['5th Dan', 160, null, '#111111', null], ['6th Dan', 170, null, '#111111', null],
  ['7th Dan', 180, null, '#111111', null], ['8th Dan', 190, null, '#111111', null], ['9th Dan', 200, null, '#111111', null],
  ['10th Dan', 210, null, '#111111', null],
].map(([name, sort, min_sessions, color, tip_color]) => ({ name, sort, min_sessions, color, tip_color }));

// Invented sample people — not real students.
const SAMPLE = [
  ['Ava Demo', 'junior', '9th Gup'], ['Ben Sample', 'junior', '8th Gup'], ['Chloe Test', 'junior', '7th Gup'],
  ['Dylan Example', 'junior', '6th Gup'], ['Ella Placeholder', 'junior', '4th Gup'], ['Finn Mock', 'junior', '3rd Gup'],
  ['Grace Trial', 'senior', '1st Dan'], ['Henry Pilot', 'senior', 'Black'], ['Isla Draft', 'senior', '1st Gup'],
  ['Jack Prototype', 'senior', '2nd Gup'], ['Kate Sketch', 'senior', '3rd Gup'], ['Liam Model', 'senior', '4th Gup'],
  ['Mia Specimen', 'senior', '6th Gup'], ['Noah Dummy', 'senior', '8th Gup'],
];

function seed() {
  const t = today();
  const start = addDays(weekStart(t), -7 * 10);
  const settings = { start_date: start, class_days: [2, 4], training_counts: true, extra_counts: true, club_name: 'South Eastern Taekwondo (demo)' };
  const students = SAMPLE.map(([name, division, rank], i) => ({
    id: uid(), name, division, rank, rank_since: start, carried_sessions: (i * 3) % 9,
    joined_on: start, archived_at: null, notes: '', created_at: new Date().toISOString(),
  }));
  const events = [
    { id: uid(), date: addDays(weekStart(t), 5 + 21), type: 'grading', title: 'Grading', notes: '' },
    { id: uid(), date: addDays(weekStart(t), 6 - 14), type: 'training', title: 'Sunday training', notes: '' },
    { id: uid(), date: addDays(weekStart(t), 5 + 7 * 12), type: 'grading', title: 'Grading', notes: '' },
  ];
  const breaks = [{ id: uid(), start_date: addDays(weekStart(t), -7 * 5), end_date: addDays(weekStart(t), -7 * 5 + 6), reason: 'School holidays' }];
  const attendance = [];
  const past = sessionsBetween(start, addDays(t, -1), { settings, events, breaks }).filter(s => !s.cancelled && s.kind !== 'grading');
  let n = 7;
  for (const s of past) for (const st of students) {
    n = (n * 9301 + 49297) % 233280;               // deterministic pseudo-random
    if (n / 233280 < 0.72) attendance.push({ student_id: st.id, date: s.date, kind: s.kind });
  }
  return { ranks: RANKS, students, events, breaks, promotions: [], settings, attendance };
}

export function createDemoBackend() {
  let db;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; }
  if (!db) { db = seed(); save(); }
  let handler = () => {};
  function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* storage unavailable */ } }
  const emit = (table, type, row, old) => handler({ table, type, new: row, old });
  const clone = x => JSON.parse(JSON.stringify(x));

  return {
    mode: 'demo',
    needsPassword: false,
    async currentUser() { return { email: 'demo@example.com' }; },
    async signIn() {}, async signOut() {}, async resetPassword() {}, async setPassword() {},
    reset() { localStorage.removeItem(KEY); },

    async loadCore() {
      const { ranks, students, events, breaks, promotions, settings } = clone(db);
      return { ranks, students, events, breaks, promotions, settings };
    },
    async loadAttendance(from, to) {
      return clone(db.attendance.filter(a => (!from || a.date >= from) && (!to || a.date <= to)));
    },
    async setAttendance(student_id, date, kind, present) {
      const i = db.attendance.findIndex(a => a.student_id === student_id && a.date === date && a.kind === kind);
      const row = { student_id, date, kind };
      if (present && i < 0) { db.attendance.push(row); save(); emit('attendance', 'INSERT', row); }
      if (!present && i >= 0) { db.attendance.splice(i, 1); save(); emit('attendance', 'DELETE', null, row); }
    },
    async saveStudent(s) {
      const row = { ...s };
      if (!row.id) { row.id = uid(); row.created_at = new Date().toISOString(); db.students.push(row); }
      else db.students = db.students.map(x => x.id === row.id ? { ...x, ...row } : x);
      save(); emit('students', 'UPSERT', row); return row;
    },
    async saveEvent(e) {
      const row = { ...e };
      if (db.events.some(x => x.date === row.date && x.type === row.type && x.id !== row.id)) throw new Error('There is already one of those on that date.');
      if (!row.id) { row.id = uid(); db.events.push(row); } else db.events = db.events.map(x => x.id === row.id ? row : x);
      save(); emit('events', 'UPSERT', row); return row;
    },
    async deleteEvent(id) { db.events = db.events.filter(x => x.id !== id); save(); emit('events', 'DELETE'); },
    async saveBreak(b) {
      const row = { ...b };
      if (!row.id) { row.id = uid(); db.breaks.push(row); } else db.breaks = db.breaks.map(x => x.id === row.id ? row : x);
      save(); emit('breaks', 'UPSERT', row); return row;
    },
    async deleteBreak(id) { db.breaks = db.breaks.filter(x => x.id !== id); save(); emit('breaks', 'DELETE'); },
    async saveRank(r) { db.ranks = db.ranks.map(x => x.name === r.name ? { ...x, min_sessions: r.min_sessions } : x); save(); emit('ranks', 'UPDATE'); },
    async saveSetting(key, value) { db.settings[key] = value; save(); emit('settings', 'UPDATE'); },
    async promote(student, date, toRank) {
      const promo = { id: uid(), student_id: student.id, date, from_rank: student.rank, to_rank: toRank,
        prev_rank_since: student.rank_since, prev_carried_sessions: student.carried_sessions, created_at: new Date().toISOString() };
      db.promotions.push(promo);
      db.students = db.students.map(x => x.id === student.id ? { ...x, rank: toRank, rank_since: date, carried_sessions: 0 } : x);
      save(); emit('promotions', 'INSERT', promo); return promo;
    },
    async undoPromotion(promo) {
      db.students = db.students.map(x => x.id === promo.student_id
        ? { ...x, rank: promo.from_rank, rank_since: promo.prev_rank_since, carried_sessions: promo.prev_carried_sessions ?? 0 } : x);
      db.promotions = db.promotions.filter(p => p.id !== promo.id);
      save(); emit('promotions', 'DELETE');
    },
    subscribe(h) { handler = h; },
  };
}
