# Study Coach

A private homework tutor for one student and their parent.

A collector reads Google Classroom on a schedule, and the parent can drop in anything else (pasted text, screenshots, PDFs, JSON). The app keeps a running picture of each class, writes practice questions matched to what is being taught, checks every question before it is shown, tutors the student through them one at a time without giving answers away, and emails reminders.

- **Student**: Today recommends the next step, with a Homework and a Practice button that light up while there is something of each to do. Homework tracks drafts and submissions. Practice and Lessons have their own tabs, with tutor chat beside each practice question (on a wide screen the scratch pad, the question and the tutor are three panes, and a long conversation scrolls inside its own pane so the answer box stays put); practice a parent assigned is under **Practice → Assigned**. Grades shows past work and the latest Aspen marks. Answers can be typed, tapped, drawn on a graph, or photographed. A Mute/Speak button in the tutor pane and the "Teach me" pop-up has the tutor read aloud in the device's own voice (nothing is sent anywhere; the choice is remembered on the device).
- The **parent** can check deadlines, confirm hand-ins, add schoolwork, assign and preview practice and review learning together with their child.

Stack: Next.js (App Router, TypeScript, Tailwind) on Vercel · Supabase (Postgres, Auth, private Storage) · Claude through the Anthropic SDK · Gmail or Resend for email · Vercel Schedules.

---

## Setup

You need accounts with Supabase, Vercel, Anthropic (Claude Console) and Resend. Node 22 or newer.

### 1. Supabase project and migrations

1. Create a project at supabase.com. Note the project ref (the `abcdefgh` part of `https://abcdefgh.supabase.co`).
2. Apply the migrations in `supabase/migrations`:

   ```bash
   npm install
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase db push
   ```

   (Or run all pending SQL files in filename order in the SQL editor.)

3. **Storage bucket.** The second migration creates a private bucket named `uploads`. Check under Storage that it exists and is **not public**. If it is missing, create it by hand: name `uploads`, public off. Do not add storage policies: files are only read and written by the server.
4. **Auth settings** (Authentication → URL Configuration):
   - Site URL: your production address, e.g. `https://study-coach.vercel.app`
   - Redirect URLs: add `https://YOUR-APP/auth/callback` and `http://localhost:3000/auth/callback`
   **Through Vercel instead:** `vercel integration add supabase` (or the Marketplace page) creates the database under your Vercel team and adds the Supabase variables to the project. Then `vercel env pull .env.vercel.local --environment production` and `npx supabase db push --db-url "$POSTGRES_URL_NON_POOLING"` apply the migrations without a Supabase login. `node --env-file=.env.vercel.local scripts/check-db.mjs` confirms the tables, the private bucket and that a signed-out visitor can read nothing.

5. **Sign-in email needs custom SMTP.** Supabase's built-in mail service only delivers to members of the Supabase organization and does not allow editing the email text, so set up SMTP first: Authentication → Emails → SMTP Settings (with Resend: host `smtp.resend.com`, port 465, user `resend`, password = your Resend API key, sender on your verified domain). Then, so the link works even when the email is opened on a different device, set the Magic Link template body to:

   ```html
   <h2>Sign in to Study Coach</h2>
   <p><a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email">Sign in</a></p>
   <p>Or type this code on the sign-in page: <strong>{{ .Token }}</strong></p>
   ```

   **Google sign-in (no email needed).** In Google Cloud → Google Auth Platform: create the consent screen (External), add a Web application client whose authorised redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`, and add each sign-in address under Audience → Test users. In Supabase → Authentication → Sign In / Providers → Google: switch it on and paste the client ID and client secret. `ALLOWED_EMAILS` still decides who gets in.

   With the default template the emailed link still works when opened in the same browser that asked for it; the typed code needs the template above.

### 2. Environment variables

Copy `.env.example` to `.env.local` and fill it in. Every variable is explained in that file. The same names go into Vercel later.

| Variable | What it is |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Same page. Secret. Server only. |
| `ALLOWED_EMAILS` | Who may sign in and as what: `kid@example.com:student,parent@example.com:parent` |
| `ANTHROPIC_API_KEY` | Claude Console → API keys |
| `MODEL_AUTHOR`, `MODEL_TUTOR`, `MODEL_LIGHT` | Model IDs. Defaults: `claude-opus-5-6`, `claude-sonnet-5-6`, `claude-haiku-5-5` |
| `MONTHLY_SPEND_CAP_USD` | Hard monthly stop for Claude spend. Default `45` |
| `PIPELINE_BUDGET_SHARE` | Share of the monthly cap that set-writing may use. Default `0.7` |
| `CURRICULUM_MONTHLY_USD` | The most the Curriculum page's summaries may cost in a month. Default `15` |
| `MAX_SETS_PER_RUN` | Practice sets written per run. Default `3` |
| `INGEST_TOKEN` | A long random string you make up, for `POST /api/ingest` |
| `CRON_SECRET` | A long random string you make up; the Vercel schedules send it |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | A Gmail address and its app password, for sending email (see Daily email) |
| `RESEND_API_KEY`, `EMAIL_FROM` | Resend key and a from-address on your verified domain |
| `APP_URL` | Public address of the app, for links in emails |

Make the two tokens with `openssl rand -hex 32`.

### 3. Resend domain

1. In Resend, add a domain you own (Domains → Add Domain) and create the DNS records it lists.
2. When it shows as verified, set `EMAIL_FROM` to an address on it, e.g. `Study Coach <coach@yourdomain.com>`.
3. Create an API key and put it in `RESEND_API_KEY`.

Without a key the app still runs: reminders are written to the log (`reminders_log`) but not sent, and Settings says so.

### 4. Seed and try it locally

```bash
npm run seed     # Algebra 1, an inequalities unit, sample imports, one ready set, then the pipeline
npm run dev      # http://localhost:3000
```

Sign in with the student address to practice, or the parent address for the parent screens. The seed is safe to run again. `npm run seed -- --no-pipeline` skips the model calls.

### 5. Deploy to Vercel

1. Push this repository to GitHub.
2. In Vercel: Add New → Project → import the repository. The framework is detected.
3. Add every variable from `.env.example` under Settings → Environment Variables (Production). Set `APP_URL` to the production address.
4. Deploy. Then put the production address into Supabase's Site URL and Redirect URLs (step 1.4).

From the command line instead: `npx vercel link`, `npx vercel env add NAME production` for each variable, `npx vercel --prod`.

### 6. The daily jobs (`vercel.json`)

```json
{
  "schedules": {
    "daily-run":   { "schedule": "30 14 * * *", "timezone": "America/New_York", "path": "/api/cron/daily", "requestMethod": "GET" },
    "daily-email": { "schedule": "0 15 * * *",  "timezone": "America/New_York", "path": "/api/cron/email", "requestMethod": "GET" }
  }
}
```

Two Vercel Schedules, both every day in Eastern time (they follow daylight saving; change `timezone` if you live elsewhere). At 2:30 PM `/api/cron/daily` reads the sources and updates everything; at 3:00 PM `/api/cron/email` sends the daily email. Vercel calls each with `Authorization: Bearer $CRON_SECRET`; anything else gets a 401. On the Hobby plan a schedule may start up to 15 minutes after its time.


Running the job twice is harmless: imports are keyed by a hash of their content, assignments by class + title + due date (or their Classroom link), sets by what they were planned for, and emails by recipient + day + content.

---

## Getting information in

Everything arrives through one path and is stored untouched in `imports` before anything reads it. Raw imports are never changed or deleted (the database refuses).

### The Add page

Paste text or JSON, or upload screenshots and PDFs (up to 4 MB per import; images are shrunk in the browser first). Pick the class or let it be worked out. The page shows what was understood straight away, and each assignment can be corrected in place. Corrections stick: a later import will not overwrite them.

### The API

```bash
# one assignment
curl -X POST https://YOUR-APP/api/ingest \
  -H "Authorization: Bearer $INGEST_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"class":"Algebra 1","title":"Lesson 5.3 Practice","due":"2027-01-08","description":"Problems 1-20","materials":["https://example.com/worksheet.pdf"]}'

# several at once
curl -X POST https://YOUR-APP/api/ingest \
  -H "Authorization: Bearer $INGEST_TOKEN" \
  -H "Content-Type: application/json" \
  -d '[{"class":"Algebra 1","title":"Quiz 5","due":"2027-01-12","type":"quiz"},{"class":"Science","title":"Lab report","due":"1/14/2027"}]'

# free text
curl -X POST https://YOUR-APP/api/ingest \
  -H "Authorization: Bearer $INGEST_TOKEN" \
  -H "Content-Type: text/plain" \
  --data-binary @classroom-page.txt
```

Fields: `class` and `title` are expected; `due`, `description`, `materials`, `type` (`homework`, `quiz`, `test`, `project`, `reading`), `status` and `url` are optional. The reply lists the import ids and says which were already known. Imports are read on the next run, or at once with Run now.

### Pull sources (Settings)

Read at the start of every run. Leave a field empty to skip that source.

- **Google Sheet.** File → Share → Publish to web → CSV. Columns: `class`, `title`, `due`, and optionally `description`, `type`, `status`, `link`.
- **Calendar.** Any ICS address, such as a Google Calendar's "secret address in iCal format". Each event becomes an assignment due on the event's date.

### Google Classroom (the collector)

Classroom is read by a script, not a model: the same steps every time, and everything keyed by Classroom's own ids. A **collector** reads three pages of every course and posts one **snapshot**: the Classwork tab (every item; Classroom hides all but the first ten of a topic behind "View more", which the reader opens), the student's "Your work" page (the only place grades show, and a second list of the work to check the first against), and the Stream tab (the teacher's announcements, which are nowhere on Classwork: the day's homework, photos of finished notes, the weekly agenda). It posts the snapshot to `POST /api/ingest/classroom` (bearer `INGEST_TOKEN`). The format is in `lib/classroom/snapshot.ts`; `lib/classroom/apply.ts` takes it in:

1. **Classwork** (`classwork` table): one row per item with its topic, kind (assignment, quiz, question, material, announcement), posted and due dates, Classroom's status, grade and points, the teacher's attachments and what the student handed in. Announcements sit under a unit of their own, "Announcements". Each row gets a **category** by rule (`lib/classroom/category.ts`): assignment, test or quiz, lesson, practice, resource. A parent can correct one on the Curriculum page (under "Teacher's post"); the choice sticks.
2. **What changed** (`classwork_changes`): new, status, grade, due date, edited, attachments, taken down. The first load of a class is the starting point and logs nothing. An item missing from a page that was read to the end is marked removed, never deleted; a page that suddenly shows a quarter fewer items is treated as not fully read.
3. **Homework** follows from classwork: an item with a due date, or one Classroom calls Missing, is homework. Undated items (board notes, slides, review games) are the record of what was taught and stay out of the homework list.
4. **Class notes**: new and reworded lessons become one `classroom` import per class, and the teacher's attachments are shown to the class-notes review (below).
5. **A run record** (`classroom_runs`), shown under Settings → Classroom.

The response lists attachments that have no stored copy yet, each with a one-time upload address; the collector uploads the file straight to the private bucket and confirms with `POST /api/ingest/classroom/files`. `GET /api/ingest/classroom` says when Classroom was last read.

**Collector A: Apps Script, in the student's Google account** (`collectors/apps-script`). Free, runs on Google's servers three times a day (6:00 AM, 2:30 PM and 8:00 PM in the script's time zone; `TIMES` in `Code.gs`, and `install` again after changing them), needs the school to allow it. The 2:30 PM reading lands before the 3:00 PM email.

1. Signed in as the student, create a project at https://script.google.com and paste in `Code.gs`; under Project Settings tick "Show appsscript.json" and paste in `appsscript.json`.
2. Run `probe`. Google asks for permission once (read-only Classroom and Drive). If it lists the courses, the school allows it.
3. Under Project Settings → Script properties set `APP_URL` and `INGEST_TOKEN`. The token is either the app's `INGEST_TOKEN` or, when that one cannot be read back (Vercel hides a sensitive variable for good), a new one saved on Vercel as `CLASSROOM_INGEST_TOKEN`: the Classroom endpoints accept both.
4. Run `dryRun`: it reads everything, sends nothing, and prints one line per class. `npm run classwork -- ids` prints the same line from the database, so the two can be compared. Then run `run` once, `testTimer` to see it fire with nobody at the keyboard (a minute or two later a new reading shows under Settings), and `install` for the daily timers.

**Collector B: a computer that stays on** (`collectors/browser`). Drives Chrome in its own profile, signed in as the student. Put `CLASSROOM_APP_URL` and `CLASSROOM_INGEST_TOKEN` in `.env.local`, then:

```bash
npm run classroom -- login      # once: sign in as the student in the window that opens, then close it
npm run classroom               # read Classroom now and send it (add --show to watch, --force to ignore the 3-hour rule)
npm run classroom -- install    # every hour from 7 AM to 9 PM (launchd); uninstall removes it
```

It needs no database keys. A run that finds Classroom was read in the last three hours exits at once, so a missed or failed hour is simply retried the next hour. Classroom's page can change; when the reader no longer finds what it expects, the run is reported as failed instead of loading bad data.

**When a day is missed.** The 2:30 PM job checks the run record. If the last good reading is more than 20 hours old, or the last attempt failed (for example the student was signed out), each parent gets one email that day saying what happened and what to do. The daily email carries the same warning.

**History by hand.** `scripts/classwork-scrape.js` is the page reader on its own: paste it into the console of a Classroom page with `npm run classwork -- receive` running, call `__classwork.send()` when `__classwork.phase` is `done`, then `npm run classwork -- load`. A load by hand is history: nothing in it is reported as news. `npm run classwork -- wanted` and `-- files <folder>` do the same for attachment copies downloaded by hand.

**One-time cleanup.** `npm run cleanup` prints what it would do and changes nothing; `-- --apply` does it: removes the sample data from `npm run seed` (its imports are set aside, not deleted: imports are a permanent record), sets every category, connects homework rows to their classwork item, takes undated lesson notes out of the homework list, and marks open work from before a date (`--before=2026-11-01`) done without calling it news.

### Aspen grades

The student Grades tab shows past assignments even before Aspen is connected. Only Aspen supplies the displayed scores. An assignment linked to a gradebook entry shows that entry's score; an unlinked one stays separate unless the class name or alias, title and due date identify one record on each side. Each gradebook reading also settles the status of linked homework, the gradebook first (see Homework tracking). Classroom records and practice are unchanged.

Apply the Aspen migration and set a dedicated random `ASPEN_INGEST_TOKEN` of at least 24 characters on Vercel and in the collector Mac’s `.env.local`. Set `ASPEN_APP_URL` to the production app origin and `ASPEN_PORTAL_URL` to the HTTPS student portal home on the Mac. Keep school details and credentials out of the repository. The app must have exactly one student profile. For a family account, set `ASPEN_STUDENT` locally to the exact Student menu label in Academics. The reader verifies this selection on every course list. Set `ASPEN_LOGIN_URL` if the sign-in address differs from the signed-in portal home.

```bash
npm run aspen -- login --dry-run   # sign in and let the collector read without uploading
npm run aspen -- login             # sign in and sync in the same window
npm run aspen -- --force           # refresh now if the session is still active
npm run aspen -- install           # check hourly from 7 AM to 9 PM on this Mac
npm run aspen -- uninstall         # stop the scheduled job
```

The reader expects the desktop student portal's Academics course list, Assignments tab and assignment score table. Compare the first read to the portal across courses and terms before scheduling. If course descriptions differ, set `ASPEN_CLASS_MAP` in the Mac's `.env.local` to a JSON object such as `'{"Algebra I":"Math"}'` and rerun with `--force`. The reader uses its own local Chrome profile. Leave the login window open after signing in. It closes automatically after the read. Scheduled checks rely on Aspen keeping the session active. If Aspen signs out when Chrome closes or the session expires, run `npm run aspen -- login` to refresh grades.

The collector skips checks for three hours after a successful read. It sends only course names, titles, dates and displayed score text to `POST /api/ingest/aspen`. A failed or empty read leaves the latest complete snapshot in place. The page warns after a failure or 20 hours without a fresh reading. A new successful read replaces the previous snapshot, including any corrected or withdrawn marks. The app keeps sync times and failure codes separately.

### Adding another source

A source is one file. For example, to read forwarded Classroom guardian emails:

1. Create `lib/ingest/sources/email.ts` exporting an `ImportSource` (see `lib/ingest/types.ts`): give it `pull(settings)` that returns the raw items, and optionally `structured(imp)` if it can map them to assignments without a model.
2. Register it in `lib/ingest/registry.ts`.

Nothing else changes: storage, de-duplication, extraction and everything after it are shared.

---

## How it works

### Student deadlines

Today puts work due today first, followed by catch-up and upcoming deadlines. The daily student reminder uses the same priorities.

Apply the `20261229000001_student_deadlines.sql` migration before updating the collector. Refresh the Apps Script code or restart the browser collector with the updated version to include clock times in future snapshots. The collector time zone should match the student’s. The app keeps untimed deadlines date-only.

### Parent view

- **Today** shows the last Classroom check, missing or overdue work, and deadlines in the student’s time zone. Practice previews follow the student’s priorities.
- **Schoolwork** opens Homework. Select an assignment to see its status, materials, the submitted work, worksheet progress, feedback and linked practice when available. Marking work done changes reminders here and leaves Classroom untouched. Undo restores the previous status. Curriculum, Classwork, Classes and Add are also under Schoolwork.
- **Progress** shows first tries without hints or a lesson, solutions with help or retries, and skips in finished sessions. A skill gets a comparison when each of two consecutive seven-day periods has at least three questions. The weekly digest uses the same evidence and includes a question to ask at home.
- **More** opens Settings and links to the parent email preview. To get started, use **Schoolwork → Add** or check the Classroom connection in Settings. A manual run processes available data. The separate collector reads Classroom.

### Homework tracking

Every assignment the app learns about is a row in `assignments` (title, class, due date, Classroom's own status). Student **Homework** separates due work, catch-up, and completed or excused items.

**Who decides whether work is done.** The gradebook first, then Classroom (`resolveStatus` in `lib/aspen/score.ts`); the student cannot mark anything in the app.

1. A mark or an exemption in the Aspen gradebook closes the work, even while Classroom still calls it missing.
2. Otherwise Classroom decides. Work the student turned in (or marked done) there is done here. The gradebook counting it as missing does not reopen it: the parent sees the gradebook's score beside it.
3. A parent can overrule either with **Mark done** or **Not needed**.

Every writer goes through that rule, and each Classroom reading puts back a status that has drifted from it. A homework row and its gradebook entry are joined by a stored link (`assignments.gradebook`), because the two rarely word a title the same way: the link is made by itself when exactly one entry and one row share class, title and due date, and by a parent on the assignment's page otherwise (**Gradebook entry**).

`lib/homework.ts` then gives the state:

- **Done**: the status above says graded or handed in, or a parent marked it done.
- **Not needed**: a parent dismissed it (old, optional, excused). It leaves the lists and the daily email.
- **Missing**: Classroom calls it missing, or the due date has passed. Otherwise **To do**.

**Submitted work.** The collector records when work was handed in and, for a question asked on the Classwork page, the answer. Classroom does not show a student the history of a submission, so the hand-in time is the submission's last change while it sits turned in: work a teacher had already returned before a reading saw it turned in has no time. It keeps a copy of every file the student attached and takes a new one when the document changes, including work handed in again after it was returned. A parent opens these under **Homework → the assignment → Submitted work**. Answers given in a Google Form stay inside the form: Google does not let the student's account export them, so that card links to the form instead.

Homework is the classwork that has to be handed in by a date: an item with a due date, or one Classroom calls missing. Whether it was handed in, its grade, the submitted work and the feedback are under **Homework** only.

**Curriculum** (parent, under Schoolwork) is what each class has been studying, from everything posted in Classroom: Stream announcements, Classwork items and assignments. Pick a class to see its chapters newest first, the days under each, and for every post the section (a link to the post in Classroom), a line or two on what the class did, and what the teacher provided. An assignment appears there as what it covers, with a link to its Homework entry. The chapter, section and summary are a `curriculum_notes` row per post, written by the `curriculum` step (`lib/curriculum/notes.ts`, mid-tier model): it reads the post with up to three of the teacher's photos or PDFs, a few posts at a time, and reads a post again only when its wording or files change. Every post of one Classroom topic is kept under one chapter name. A post that has no note yet is shown under its Classroom topic in the teacher's own words. The page offers **Summarize now** while posts are waiting; `npm run curriculum` counts them, `-- --preview "Class name"` prints one batch without storing it and `-- --apply` writes them all. The student's **Lessons** page lists the same posts by unit, with practice.

Homework is tracked for every class, including ones switched off for practice. Work that is done or not needed gets no practice set. Every appearance, status change and manual mark is logged in `homework_changes`.

### Only new work is added

Whatever arrives for a class is compared with what is already on record (`lib/ingest/changes.ts`):

1. **By rule, no model.** A Classroom link identifies an assignment. If nothing about it changed, only its "last seen" date moves. If its status or due date changed, the same row is updated and the change is logged. An item the Classroom collector has on record is left to the collector: something dropped in that mentions it adds nothing.
2. **By a small model (Haiku), only for what is left.** Items dropped in that match nothing by rule while the class already has homework go to one call per class that answers "same as an existing item, or new?".

The result is stored per class per day in `class_days` and shown under **Homework → What changed today**. The class notes (the expensive call) are rewritten only when something about the class changed.

**Classes keep their identity when the school renames them.** A class is matched by its Classroom course id, then by any name it has been seen under, then by a small model's judgement of the name and teacher; only then is a new class created. If one is still created by mistake, open it under **Classes** and use **Merge into**.

### Daily email

At 3 PM Eastern, students with daily email enabled get one short reminder with links to their work, including catch-up items. Parents receive a separate check-in covering missing work, deadlines, feedback and practice. It warns when Classroom updates are incomplete. **More → Daily email** lets a parent preview the message, send a test copy when delivery is configured and open the full activity list.

Parents can control daily email, the weekly digest and alerts separately in Settings. The digest runs with the daily job on the selected day, normally around 2:30 PM Eastern. The schedules in `vercel.json` follow daylight saving time. On the Hobby plan a schedule can start up to 15 minutes late.

To send, the app needs a mail account. The simplest is a Gmail account:

1. On that Google account turn on 2-Step Verification, then create an app password at https://myaccount.google.com/apppasswords (name it "Study Coach").
2. Set `GMAIL_USER` (the address) and `GMAIL_APP_PASSWORD` (the 16 letters) in Vercel and redeploy.

`RESEND_API_KEY` with a verified domain works too. With neither set, emails are logged as "not sent".

### Feedback on his own work, and homework done in the app (`lib/coach`)

**Feedback before it is graded.** The collector reports when each of the student's own documents on ungraded work last changed. A changed document gets a fresh stored copy, and the `evaluate` step reads it (author model) against the grade on his profile (Settings, **Grade**): where the work stands, up to two things done well, up to four things to improve with the reason for each, and which questions have no answer. The feedback (`work_feedback`) is in the parent summary and under the assignment on the Homework pages. Feedback on work handed in on a post that is not homework is under that post on the parent's Curriculum page. Work is read while it is open and near its due date, when it has just been handed in, and whenever the document changes; never once it is graded.

**Homework in the app.** A Google Doc he is given (his own copy) is read once for its questions by the `sheets` step: directions, any text the questions are about, and each question in order (`homework_sheets`, `homework_questions`). What he had already typed becomes his starting answers. On **Homework**, **Start worksheet** or **Continue worksheet** opens the worksheet at the directions, next unanswered question or hand-in checklist. He types each answer (saved as he types, `homework_answers`), presses **Check this answer** (tutor model, five checks an answer) or **Check everything**, then copies individual answers or a numbered list into his document and turns it in himself. Drawings, tables and diagrams are marked "do this one in your document"; a worksheet that is mostly those stays a plain link. The app never writes to his documents or to Classroom.

**It says what to improve, never the words.** The rules are in one place (`coachRules` in `lib/prompts/coach.ts`): say what is missing, unclear, unsupported or wrong and where to look again; never state an answer; never write, start or rewrite a sentence. The check that does not rely on the prompt is `noSuppliedWording` (`lib/coach/guard.ts`): a quoted passage of more than four words is removed unless it is already in front of him (his own answer, the worksheet, the teacher's instructions). His work goes to the model as data inside `<student_work>`.

**Older work.** Catch-up items appear alongside current assignments in Homework and the student reminder. Parents receive a one-time notice when the older Classroom list clears. Teacher-question flags stay on the current device. Hand-in checklist boxes last for the current visit.

### Practice from lessons (`lib/practice`)

Some teachers post what they taught as undated notes (photos of the board, guided notes, slides), and no assignment ever points at them. Practice can be made from those directly.

- **From one lesson.** On the student's Lessons page, any lesson or practice item with a readable file (or enough written by the teacher) has a **Make practice** button. The writer is shown the lesson's own stored files and told to practise what they teach, in their notation, with fresh numbers.
- **A review of several lessons.** "Practice this unit" and "Build a review" let him tick lessons from one class. Up to 3 lessons gives about 10 questions, 4 to 10 about 20, more about 30 (`sizeFor`). More than 3 lessons are too many files to show, so each lesson is read once into a short outline (`lesson_outlines`, mid-tier model) and the review is written from the outlines, as two or three parts at the same time.
- **New lessons get one without asking.** The `plan` step adds a set for each item filed as a lesson that was first read on or after `settings.lesson_sets_from`, once its files have stored copies. Older lessons are only written when he asks.
- **It is kept.** `question_set_lessons` records what a set was made from. The same lessons give the same set back; "New questions" makes a second set and keeps the first. `/practice` lists every set he can use, with Start, Continue or Practice again.
- **Built in stages** (`buildSet`). A set takes longer to write and check than one server call may run, so each stage leaves its work in the database (outlines, `question_set_parts`, verified questions) and the app calls itself for the next stage (`/api/cron/build-set`, with the cron secret). The page that waits, and the daily pipeline, also continue a set that stopped. Whoever is working on a set marks it (`building_since`), so it is never written twice.
- **Assigned by a parent** (`lib/practice/assign.ts`). Beside the parent's **Curriculum** page is an **Assign practice** panel: tick anything the curriculum says the class studied (lessons, readings, worksheets, projects and tests, under their chapters; class notices are left out), or say what is wanted ("everything on fractions since the last test") and press **Pick for me**. That sends the classes with their lessons and the parent's words to the mid-tier model (`lib/practice/pick.ts`), which answers with lesson numbers from the list; a number that is not on the list is dropped, and nothing is written yet. **Create Practice** asks for a due date (tomorrow unless changed) and then asks for the set the same way the student would, so its size, checking and stored answers follow every rule above. A set a parent assigns is written to teach (`build.teach`, "Practice that teaches" in the author prompt): the writer is given each post's curriculum heading (chapter, lesson, what the class did), the work that goes with it (the teacher's files, or the student's own copy of a worksheet when the teacher attached none, marked as his) and the student's grade. Where there is a lot it stays close to it; where there is only a heading it teaches what a class at that grade covers under it. Lessons of several classes make one set a class. Lessons that already have a teaching set he has not finished are assigned as that set; once he has finished it, or when the set he has was not written to teach, new questions are written. `practice_assignments` records the set, the student and the due date. It is done when he finishes a session on that set, or a later version of it, after it was assigned: nothing is marked by hand. It is listed under **Practice → Assigned** and lights the Practice button on Today while it is ready and unfinished. A parent can unassign it; the set stays in his library.
- **Limits.** What he asks for is limited to `settings.asked_sets_daily_usd` a day (default $4, set by a parent in Settings). Each model call for a set is logged with its `set_id`, so the limit counts what sets really cost; a set still being written counts at its estimate. Sets planned for new lessons, and sets a parent assigns, are not counted. Measured in production: a set from one lesson with six photos, 17 questions, $0.79; a review of five lessons, 27 questions, $1.16; each written and checked in about three and a half minutes. A set that fails three times is put aside for a parent instead of being paid for again. The monthly cap below applies to all of it.

### Weekly reports for teachers

When a Practice question includes a number line, coordinate graph or table, **Teach me** shows the same kind of visual with new data and walks through it. This also works when the visual is in the answer choices or drawing area. The worked lesson in the parent report includes the visual.

For written Practice questions, the tutor uses the grade set in the student profile (middle school if unset). It accepts clear, correct ideas and offers one writing tip if needed. A missing idea, unclear meaning or an explicit writing requirement can call for revision. Suggested lengths are guides. **Your answer** grows as you type. Both it and the scratch pad show word counts and hold up to 4,000 characters each. The same scratch pad is beside the worked example in **Teach me**. On smaller screens, tap **Scratch pad** to open it below the example. Copy your finished draft into **Your answer** for grading. Only parents can review the saved scratch work, and the tutor never receives it.

Under **Progress → Reports**, choose a class and week. The print preview starts with a summary of practice, skills and a question for class. **Choose examples** adds individual problems and the student’s answers. For each example, select scratch work, tutor conversation, worked lesson and lesson conversation separately. **Clear all** returns to the summary. Check the preview before using **Save as PDF / Print**. Only signed-in parents can open these reports. The app never includes the answer key.

What is recorded for this: `question_work` (one row per question per session: `taught` true/false and `teach_example`, the exact Markdown/LaTeX he was shown), `attempts.scratch` (up to 4,000 characters of scratch pad per checked answer), and `messages` with `channel` `tutor` or `teach` plus `prompt_version` and `meta` (model, steps opened, and with each answer what he entered, so the tutor can read an earlier table or graph on a later turn) so a conversation can be replayed later.

### The daily pipeline (`lib/pipeline`)

Each step works from what is in the database, records what it did in `job_runs`, and catches errors per class so one class cannot block the others.

1. **Pull** every configured source into `imports`.
2. **Extract** assignments and unit information from new imports (light model, reads images and PDFs).
3. **Sheets**: read newly assigned Google Docs for their questions, so they can be done in the app (above). Four a run.
4. **Evaluate**: feedback on the student's own attached work (above). Six pieces a run; also run on its own when a collector delivers fresh copies.
5. **Refine** each class's context: a new version with a change note, or no new version if nothing changed. Pinned facts are passed through untouched. Files the teacher attached in Classroom (photos of board notes, study guides, worksheets, slides as PDF) are sent along with the text: each stored copy once, up to 12 per review, oldest first, from the last 45 days (`lib/classroom/review.ts`).
6. **Plan** sets: work due within 7 days, tests 5 days out, one spaced review a week for weak skills, and one set for each new lesson (above).
7. **Author** (skipping any set that is being written for the student at that moment) 8 to 12 questions per set, easy to hard, plus spares, each with answer key, accepted forms, worked solution, three hints and the mistake behind each likely wrong answer.
8. **Verify** every question (below). One repair attempt, then drop.
9. **Curriculum**: a note for each post that has none or has changed (above), with whatever time the run has left.
10. **Remind**.

### Verification (`lib/questions/verify.ts`, `lib/grading`)

A question reaches the student only after all of this passes:

- A separate model call solves it **without seeing the answer key**. Code compares its answer with the key (math is compared with mathjs: `x <= 3`, `3 >= x` and `2x <= 6` are the same answer; `x < 3` is not).
- Multiple choice: the checker judges every option separately and exactly one may be correct. Options that are mathematically the same are also caught in code.
- Figures: code checks the graph against the answer. Closed dot for ≤ and ≥, open for < and >, ray direction, solid or dashed boundary, shaded side.
- The question must be answerable from what is given, and no hint may state the answer.

A set becomes available with at least 6 verified questions. Otherwise it is held and flagged for the parent, who can approve it as it is, edit questions, or regenerate it with a note.

A parent must confirm a request for a new version. The student can resume an active set while the replacement is written and checked. When it is ready, the student can continue the original or switch in Practice. A failed replacement leaves the original available.

### Figures (`lib/figures`, `components/figures`)

Graphs are never described in words. The model writes a small JSON figure spec (number line, coordinate plane or table), validated with Zod, and React draws it as SVG. Multiple-choice options can each carry a figure. In "draw the graph" questions the student taps to place a point, taps it again to switch open/closed, and picks the shading; the answer is submitted as the same structured spec and graded exactly.

### Tutoring (`lib/session`)

- Typed answers, choices and graphs are graded by code first, so a clear answer is never mis-graded. The model judges free text and photos.
- A word typed into a table cell is right when it matches the key or an accepted form of the table (the whole table again, one entry for each cell he fills, separated by semicolons). The word that belongs in another cell is wrong, decided in code. A wording the table does not know ("open" for "Opens") is not marked wrong by code: the tutor judges it by what it means.
- The tutor gets the question, key, solution, hints, mistake map, the transcript and a slice of the class context, and replies with visible text plus a hidden structured verdict.
- Its rules are in `lib/prompts/tutor.ts`: never state the final answer, say what was right first, pinpoint the mistake, give the smallest useful hint, go up one rung at a time, offer a parallel example after three tries, ask for a clearer photo rather than guess, take "this question is wrong" seriously (flag it and move on), and stay on schoolwork.
- First try correct moves up a level; needing two or more hints inserts one extra question on the same skill.
- Mastery per skill updates on every attempt. The end-of-session summary is stored and shown to the parent.

### Answer keys never reach the browser

- Keys, accepted forms, solutions, hints and mistake maps live in their own table, `question_secrets`, which has **no student policy** at all. Only the server (service role) reads it.
- Everything sent to a student goes through one function, `toStudentQuestion()`, which copies only safe fields.
- Tutor text is checked sentence by sentence against the key before it leaves the server; a sentence that states the answer while he is still working is withheld.
- `tests/guard.test.ts` walks every student payload (home, session, every turn, the stored transcript, the summary) and fails if an answer field or a secret value appears, and checks that no student route touches the secrets table.

Row-level security is on for every table. The student can read only his own sessions, attempts, messages and mastery, plus classes, assignments and ready, verified questions. There are no write policies: all writes go through server routes that check the signed-in user's role first.

### Imported text is data, not instructions

Pasted pages, screenshots, what is read from Classroom and the student's own answers and photos are wrapped as data in every prompt, with an explicit rule that instructions inside them are never followed. Extraction reports when content contained such text, and the Add page shows it.

### Prompts and model calls

- All prompts are in `lib/prompts`, named and versioned (`author-v2`, `tutor-v1`, …). The version is stored on everything a prompt produced.
- All Claude calls go through `lib/llm.ts`: retries with backoff, timeouts, schema validation before anything is stored, token and cost logging to `llm_usage`, and the daily spend cap.

### Spend and "out of money"

- `MONTHLY_SPEND_CAP_USD` (default 45) is a hard stop per calendar month (UTC), counted from logged token usage. The default sits under a $50 monthly limit on the API key.
- Writing practice sets may use only 70% of the month's cap (`PIPELINE_BUDGET_SHARE`), so authoring cannot leave the tutor without money. There is no daily or weekly pacing: both limits are checked against the month's total only. When the set-writing share is used up, no new sets are written until the 1st; tutoring continues.
- The Curriculum summaries count as pipeline work and have a limit of their own, `CURRICULUM_MONTHLY_USD` (default 15), so reading a term of teacher files for the first time cannot use up what practice sets need. After that first pass they cost cents a month.
- A measured run with the default models: one verified 15-question set cost about $0.85; a tutor reply about a cent.
- If the Claude account runs out of credit or hits its monthly limit, or the app's own monthly cap is reached: the student sees a plain message ("The tutor is out of money for now… Please tell your parent. Your work so far is saved."), exact answers are still graded by code so practice can continue, the parent screens show a red banner with what to do, the run log records it, and the parent gets a same-day email. Nothing is lost: pending work resumes when the money is back.

---

## Tests

```bash
npm test             # 230+ unit tests, no network
npm run test:live    # optional: real Claude calls, about $1 (needs ANTHROPIC_API_KEY in .env.local)
npm run typecheck
npm run lint
npm run build
```

Covered: answer comparison, the exactly-one-correct check, figure/answer agreement, assignment de-duplication, the figure renderer, the hint and answer leak guards, adaptive flow, planning, the whole pipeline including idempotency and out-of-credit behavior (with the model mocked), the Classroom snapshot path (validation, categories, the change log, the homework rule, the missed-reading alert, which attachments are reviewed, the one-time cleanup), the seed set, and the guard that no student-facing response contains an answer key or solution.

---

## Choices made where the brief left room

- **`ALLOWED_EMAILS` carries the roles** (`email:role`). The profile row is created at first sign-in. Reminder emails go to these addresses.
- **Sign-in accepts the emailed link or a typed code**, because a link opened in a mail app's built-in browser would otherwise sign in the wrong browser.
- **A separate `question_secrets` table** instead of hiding columns. A table the student has no policy on cannot leak through a careless `select *`.
- **Code grades before the model does** wherever the answer is structured.
- **The tutor's verdict is a tool call**, not parsed from text. Current models do not allow forcing a tool call, so the prompt asks for it and a small follow-up call fills it in if it is missing.
- **No automatic fallback to another model when a model declines a request.** The API feature for that is in beta; a declined call is logged as an error and retried on the next run.
- **Assignments are matched** by Classroom link when there is one, otherwise by class + normalized title + due date. A later import that adds a due date to a dateless assignment updates it rather than creating a second one.
- **A Classroom course with no work in it starts switched off**, so clubs and homerooms do not get practice sets. Its classwork and homework are still recorded, and practice starts if the class is switched on.
- **Regenerating a set retires the old one** and queues a new one; nothing is overwritten. Deleting a question removes it from any practice run in progress.
- **Parent edits to a question** must pass the code checks; the parent's judgment replaces the model verifier, and the question is marked verified.
- **Parent edits to the class context create a new version**, exactly like automatic refinements, so the history is complete.
- **Flagged questions** ("this question is wrong") are hidden from practice until the parent clears the flag, edits or deletes them.
- **Reminder timing on the Hobby plan** follows the single daily run (see above). The times in Settings are kept so a move to a plan with more frequent cron needs no data change.
- **Monthly spend cap of $45 with a 70% share for set-writing**, both enforced per month only, sized for a $50 monthly limit.
- **Sign-in with Google is offered alongside the email link.** Either way only addresses in `ALLOWED_EMAILS` get in.
- **Photos**: JPEG, PNG or WebP, shrunk in the browser, stored in the private bucket under the student's id. Import uploads are limited to 4 MB per request (Vercel's request size limit).
- **One student.** The schema allows more, but planning, reminders and progress assume the first student profile.
- **Time zone** defaults to America/New_York and is editable per person in Settings.
- **Seed data is made up.** No real names, schools or coursework are in this repository.
- **Opus 5.6** (the default author model) requires the API account's standard 30-day data retention; under zero data retention set `MODEL_AUTHOR=claude-opus-5-5`.

### Unified schoolwork

Raw Classroom posts stay in the `classwork` table. After class notes are reviewed, the normalize step reads individual posts in active classes, including Stream announcements, and reuses evidence from teacher file reviews. It can find multiple tasks in one post, match repeated instructions to existing work, and link a study guide to an assessment. The formal Classroom record still supplies grades, submission status and the original deadline. A newer explicit teacher change controls the effective deadline. A parent can resolve uncertain matches, correct items, dismiss them or separate a source under **Schoolwork → Classwork**, which shows how many are waiting. Clear inferred assignments participate in the normal overdue rules. In-class assessments expire after their date.

The additive schoolwork migration is required before rollout. The first pass includes the last 30 days plus open work. Earlier assignments remain available for matching. The administrative script uses the same private service connection and model budget as the app. Vercel can mask sensitive variables on export. Supply a valid Claude key in the local environment and verify that both environment files point to the intended database. It prints aggregate counts only.

```sh
# Estimate without model calls
npx tsx --env-file=.env.vercel.local --env-file=.env.local scripts/schoolwork.ts
# Cache and preview one batch per active class (uses the model budget)
npx tsx --env-file=.env.vercel.local --env-file=.env.local scripts/schoolwork.ts --preview
# Process remaining batches silently. Safe to resume after interruption.
npx tsx --env-file=.env.vercel.local --env-file=.env.local scripts/schoolwork.ts --apply
```

The script sends no emails. The next daily summary includes current obligations. Review pipeline counts and schoolwork-extract and schoolwork-match spending in the existing job and usage records. Failures leave the raw sync intact and pending work retries on a later run.
