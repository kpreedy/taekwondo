# South Eastern Taekwondo — Attendance

An iPhone-friendly attendance app for Tuesday/Thursday classes, Sunday training days and Saturday gradings.
It installs to the home screen like a normal app, and every instructor sees the same records, updating live.

**What it does**
- **Week view (default):** this week's classes, training days and gradings. Tap one to tick off who's there. Juniors and seniors are shown separately, with a search box.
- **Students:** add anyone at any time as a junior or senior, with their rank. Each student shows a tally of sessions at their current rank against that rank's minimum, when they became eligible, and the earliest grading they could make.
- **Gradings:** tick who attended, then tap **Passed** to promote someone. Their tally restarts at the new rank, and a promotion can be undone.
- **Breaks:** add a break (e.g. Christmas) and the classes in that period are cancelled automatically.
- **Archive:** when someone leaves, archive them. Their history is kept and they can be restored later.
- **Settings:** minimum sessions per rank, whether training days and extra classes count toward the tally, class days, the start date (1 Jan 2027), and CSV export.

Until it's connected to a database (below), the app runs in **demo mode** with made-up sample students stored only on that one device.

---

## One-time setup (about 20 minutes)

### 1. Create the shared database (free)
1. Sign up at **https://supabase.com** and click **New project**. Pick the **Sydney** region and set a database password (store it somewhere safe; the app doesn't need it).
2. When the project is ready, open **SQL Editor → New query**. Paste in everything from [`supabase/schema.sql`](supabase/schema.sql) and click **Run**.
3. **Lock it down:** go to **Authentication → Sign In / Providers** and turn **off** "Allow new users to sign up".
4. **Set the website address:** in **Authentication → URL Configuration**, set **Site URL** to `https://kpreedy.github.io/taekwondo/`.
5. **Add instructors:** go to **Authentication → Users → Invite user** and enter each instructor's email. They'll get an email; tapping the link lets them choose a password.

### 2. Connect the app to the database
1. In Supabase, open **Project Settings → API** (or **Data API**) and copy the **Project URL** and the **anon public** key.
2. In this repo, edit [`js/config.js`](js/config.js) and paste them between the quotes:
   ```js
   SUPABASE_URL: 'https://abcdefgh.supabase.co',
   SUPABASE_ANON_KEY: 'eyJhbGciOi...',
   ```
   The anon key is meant to be public. Only signed-in instructors can read or change any data, so committing it to this public repo is fine. **Never** put the `service_role` key here.

### 3. Publish the app (free)
1. On GitHub: **Settings → Pages → Build and deployment**. Set Source to **Deploy from a branch**, Branch to **main**, folder **/ (root)**, then **Save**.
2. After a minute or two the app is live at **https://kpreedy.github.io/taekwondo/**

### 4. Put it on each iPhone
Open the link in **Safari** and sign in. Then tap **Share → Add to Home Screen**. From then on it opens full-screen from its own icon.

> Sign in from the home-screen app itself. iPhone keeps home-screen apps separate from Safari, so you sign in once in each.

---

## Entering the starting data (for 1 January 2027)
For each student, go to **Students → + Add**:
- **Group:** Junior or Senior. **Rank:** their current rank.
- **Count sessions from:** leave this as 1 Jan 2027.
- **Sessions already done at this rank before that date:** how many sessions they've already done since their last grading (from the spreadsheet). This carries their progress over.

Then add the year's dates in **Calendar**: grading days, Sunday training days, and breaks such as Christmas and school holidays.

Finally, go to **Settings** and replace the placeholder **minimum sessions** for each rank with your real numbers.

## How the tally works
- A session counts if it's a regular class, an extra class, or a training day (the last two can be switched off in Settings). Grading days themselves don't count.
- Tally = carried-over sessions + sessions attended since the student's current rank started.
- At a grading, eligibility is judged on sessions *before* that day.
- When a student is promoted, their rank changes and the tally restarts from the grading date.

## Good to know
- **Backups:** the free Supabase plan has no automatic backups, so use **Settings → Export** every so often to keep a CSV copy.
- **Holiday pauses:** Supabase pauses free databases after about a week of no use. The included GitHub Action (`.github/workflows/keep-alive.yml`) pings the database every 3 days, which covers long breaks. If the database ever does get paused, open the Supabase dashboard and click **Resume project**; no data is lost.
- **Removing an instructor:** delete them in Supabase under **Authentication → Users**.

## Files
| Path | What it is |
|---|---|
| `index.html`, `css/`, `js/` | The app (plain HTML/JS, no build step) |
| `js/logic.js` | Session, tally and eligibility rules |
| `js/config.js` | Your Supabase URL and anon key |
| `supabase/schema.sql` | Database tables and security rules |
| `tests/logic.test.mjs` | `node tests/logic.test.mjs` checks the tally rules |
