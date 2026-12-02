// Shared cloud backend (Supabase). Every instructor sees the same data, live.
const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export async function createSupabaseBackend(url, anonKey) {
  // Remember whether we arrived from an invite / password-reset email link
  // before supabase-js consumes the URL hash.
  const hash = new URLSearchParams(location.hash.slice(1));
  let needsPassword = ['invite', 'recovery'].includes(hash.get('type'));

  const { createClient } = await import(SUPABASE_JS);
  const sb = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  sb.auth.onAuthStateChange(evt => { if (evt === 'PASSWORD_RECOVERY') needsPassword = true; });

  const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

  // PostgREST returns at most 1000 rows per request — page through.
  async function all(query) {
    const out = []; const page = 1000;
    for (let from = 0; ; from += page) {
      const rows = check(await query().range(from, from + page - 1));
      out.push(...rows);
      if (rows.length < page) return out;
    }
  }

  return {
    mode: 'supabase',
    get needsPassword() { return needsPassword; },

    async currentUser() {
      const { data } = await sb.auth.getSession();
      return data.session ? data.session.user : null;
    },
    async signIn(email, password) { check(await sb.auth.signInWithPassword({ email, password })); },
    async signOut() { await sb.auth.signOut(); },
    async resetPassword(email) {
      check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }));
    },
    async setPassword(password) {
      check(await sb.auth.updateUser({ password }));
      needsPassword = false;
      history.replaceState(null, '', location.pathname);
    },

    async loadCore() {
      const [ranks, students, events, breaks, promotions, settingsRows] = await Promise.all([
        all(() => sb.from('ranks').select('*').order('sort')),
        all(() => sb.from('students').select('*').order('name')),
        all(() => sb.from('events').select('*').order('date')),
        all(() => sb.from('breaks').select('*').order('start_date')),
        all(() => sb.from('promotions').select('*').order('date')),
        all(() => sb.from('settings').select('*')),
      ]);
      const settings = Object.fromEntries(settingsRows.map(r => [r.key, r.value]));
      return { ranks, students, events, breaks, promotions, settings };
    },

    async loadAttendance(from, to) {
      return all(() => {
        let q = sb.from('attendance').select('student_id,date,kind').order('date');
        if (from) q = q.gte('date', from);
        if (to) q = q.lte('date', to);
        return q;
      });
    },

    async setAttendance(student_id, date, kind, present) {
      if (present) check(await sb.from('attendance').upsert({ student_id, date, kind }, { onConflict: 'student_id,date,kind', ignoreDuplicates: true }));
      else check(await sb.from('attendance').delete().match({ student_id, date, kind }));
    },

    async saveStudent(s) {
      const row = { ...s }; delete row.created_at; delete row.updated_at;
      if (!row.id) delete row.id;
      return check(await sb.from('students').upsert(row).select().single());
    },
    async saveEvent(e) { const r = { ...e }; if (!r.id) delete r.id; return check(await sb.from('events').upsert(r).select().single()); },
    async deleteEvent(id) { check(await sb.from('events').delete().eq('id', id)); },
    async saveBreak(b) { const r = { ...b }; if (!r.id) delete r.id; return check(await sb.from('breaks').upsert(r).select().single()); },
    async deleteBreak(id) { check(await sb.from('breaks').delete().eq('id', id)); },
    async saveRank(r) { check(await sb.from('ranks').update({ min_sessions: r.min_sessions }).eq('name', r.name)); },
    async saveSetting(key, value) { check(await sb.from('settings').upsert({ key, value })); },

    async promote(student, date, toRank) {
      const promo = check(await sb.from('promotions').insert({
        student_id: student.id, date, from_rank: student.rank, to_rank: toRank,
        prev_rank_since: student.rank_since, prev_carried_sessions: student.carried_sessions,
      }).select().single());
      check(await sb.from('students').update({ rank: toRank, rank_since: date, carried_sessions: 0 }).eq('id', student.id));
      return promo;
    },
    async undoPromotion(promo) {
      check(await sb.from('students').update({
        rank: promo.from_rank, rank_since: promo.prev_rank_since, carried_sessions: promo.prev_carried_sessions ?? 0,
      }).eq('id', promo.student_id));
      check(await sb.from('promotions').delete().eq('id', promo.id));
    },

    subscribe(handler) {
      const ch = sb.channel('tkd-all');
      for (const table of ['attendance', 'students', 'events', 'breaks', 'promotions', 'ranks', 'settings']) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table }, p =>
          handler({ table, type: p.eventType, new: p.new, old: p.old }));
      }
      ch.subscribe();
      // iOS suspends home-screen apps; resync when brought back to the front.
      document.addEventListener('visibilitychange', () => { if (!document.hidden) handler({ table: '*', type: 'RESYNC' }); });
    },
  };
}
