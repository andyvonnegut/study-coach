/**
 * Study Coach: reads Google Classroom for the signed-in student and hands it to the app.
 *
 * Runs inside the student's own Google account, on Google's servers, on a timer.
 * It only reads Classroom and Drive; the one thing it sends anywhere is the
 * snapshot (and copies of attached files) to the family's own Study Coach app.
 *
 * Set up, once:
 *   1. script.google.com (signed in as the student) > New project. Paste this file as Code.gs.
 *   2. Project Settings > tick "Show appsscript.json", then paste appsscript.json from this folder.
 *   3. Run `probe`. Google asks for permission: allow. The log lists the courses.
 *      If it says the school does not allow this, use the browser collector instead.
 *   4. Project Settings > Script properties: APP_URL (https://your-app…), INGEST_TOKEN.
 *   5. Run `install`: from then on `run` fires three times a day (see TIMES).
 *      Run `install` again whenever TIMES changes.
 */

const PAGE = 100;
/** Apps Script stops a run at six minutes: leave room to finish cleanly. */
const BUDGET_MS = 4.5 * 60 * 1000;
const TZ = Session.getScriptTimeZone();

function all_(fetchPage, field) {
  const out = [];
  let token = null;
  do {
    const page = fetchPage(token) || {};
    (page[field] || []).forEach(function (x) { out.push(x); });
    token = page.nextPageToken || null;
  } while (token);
  return out;
}

const day_ = (iso) => (iso ? Utilities.formatDate(new Date(iso), TZ, 'yyyy-MM-dd') : null);
const two_ = (n) => String(n).padStart(2, '0');

/** A due date is stored in UTC: 11:59 PM here is the next morning there. */
function due_(work, timeOnly) {
  const d = work.dueDate;
  if (!d || !d.year) return null;
  const t = work.dueTime;
  if (!t) return timeOnly ? null : d.year + '-' + two_(d.month) + '-' + two_(d.day);
  return Utilities.formatDate(new Date(Date.UTC(d.year, d.month - 1, d.day, t.hours || 0, t.minutes || 0)), TZ, timeOnly ? 'HH:mm' : 'yyyy-MM-dd');
}

function driveKind_(title, link) {
  if (/docs\.google\.com\/document\//.test(link)) return 'Google Docs';
  if (/docs\.google\.com\/presentation\//.test(link)) return 'Google Slides';
  if (/docs\.google\.com\/spreadsheets\//.test(link)) return 'Google Sheets';
  if (/docs\.google\.com\/forms\//.test(link)) return 'Google Forms';
  if (/\/folders\//.test(link)) return 'Google Drive Folder';
  const ext = (String(title).match(/\.([A-Za-z0-9]{2,5})$/) || [])[1];
  switch ((ext || '').toLowerCase()) {
    case 'pdf': return 'PDF';
    case 'jpg': case 'jpeg': case 'png': case 'gif': case 'heic': case 'webp': return 'Image';
    case 'doc': case 'docx': return 'Microsoft Word';
    case 'ppt': case 'pptx': return 'Microsoft PowerPoint';
    case 'xls': case 'xlsx': return 'Microsoft Excel';
    case 'mp4': case 'mov': case 'm4v': case 'webm': return 'Video';
    default: return null;
  }
}

/** Classroom's attachment as { title, kind, url }, with Drive links in the form the app can fetch. */
function file_(m) {
  if (m.driveFile) {
    const f = m.driveFile.driveFile || m.driveFile;
    let url = f.alternateLink || '';
    if (!/\/d\/[^/]+/.test(url) && !/\/folders\//.test(url) && f.id) url = 'https://drive.google.com/file/d/' + f.id + '/view';
    return { title: f.title || 'File', kind: driveKind_(f.title, url), url: url };
  }
  if (m.youtubeVideo) return { title: m.youtubeVideo.title || 'Video', kind: 'YouTube video', url: m.youtubeVideo.alternateLink };
  if (m.form) return { title: m.form.title || 'Form', kind: 'Google Forms', url: m.form.formUrl };
  if (m.link) return { title: m.link.title || m.link.url, kind: 'Link', url: m.link.url };
  return null;
}
/**
 * A file handed out as "make a copy for each student" is left out: the student
 * never sees the teacher's original, only their own copy, which is under `submitted`.
 */
const isTemplate_ = (m) => Boolean(m.driveFile && m.driveFile.shareMode === 'STUDENT_COPY');
const files_ = (list) => (list || []).filter(function (m) { return !isTemplate_(m); }).map(file_).filter(function (f) { return f && f.url; });

/** The words Classroom itself shows a student for a piece of work. */
function status_(sub) {
  if (!sub) return 'Assigned';
  // a mark shows as "Graded" whatever happened after it (handed in again, or marked without being handed in)
  if (sub.assignedGrade != null) return 'Graded';
  if (sub.state === 'RETURNED') return 'Returned';
  if (sub.state === 'TURNED_IN') return sub.late ? 'Turned in late' : 'Turned in';
  return sub.late ? 'Missing' : 'Assigned';
}

/** Work that is graded or returned is still watched for this long after its last change, in case it is handed in again. */
const WATCH_MS = 60 * 24 * 60 * 60 * 1000;

/**
 * When each of the student's own Drive files was last changed, by Drive file id.
 * The app takes a fresh copy of a document that has changed, so the copy a
 * parent opens is the work as it stands. Work that was graded or returned long
 * ago is left out: asking Drive about every old file would outlast the run.
 */
function modified_(sub, mine) {
  const out = {};
  if (!sub) return out;
  const settled = sub.assignedGrade != null || sub.state === 'RETURNED';
  if (settled && !(sub.updateTime && Date.now() - new Date(sub.updateTime).getTime() < WATCH_MS)) return out;
  mine.forEach(function (f) {
    const id = (f.url.match(/\/d\/([^/]+)/) || [])[1];
    if (!id) return;
    try { out[id] = DriveApp.getFileById(id).getLastUpdated().toISOString(); } catch (e) { /* not a file this account can open */ }
  });
  return out;
}

/**
 * When the work was handed in. Classroom keeps a submission's history from the student, so this is
 * the submission's last change while it sits handed in. Once the teacher returns or marks it, that
 * change is the teacher's: null then, and the app keeps the time it already has.
 */
function turnedIn_(sub) {
  if (!sub || (sub.state !== 'TURNED_IN' && sub.state !== 'RETURNED' && sub.assignedGrade == null)) return null;
  let at = null;
  (sub.submissionHistory || []).forEach(function (h) {
    const s = h.stateHistory;
    if (s && s.state === 'TURNED_IN' && s.stateTimestamp && (!at || s.stateTimestamp > at)) at = s.stateTimestamp;
  });
  if (at) return at;
  return sub.state === 'TURNED_IN' && sub.assignedGrade == null ? sub.updateTime || null : null;
}

/** What the student answered, when the teacher asked a question on the Classwork page. */
function answer_(sub) {
  const given = sub && ((sub.shortAnswerSubmission && sub.shortAnswerSubmission.answer) || (sub.multipleChoiceSubmission && sub.multipleChoiceSubmission.answer));
  return given ? String(given).slice(0, 5000) : null;
}

function course_(course) {
  const id = course.id;
  const problems = [];
  const safe = function (what, fn, fallback) {
    try { return fn(); } catch (e) { problems.push(what + ': ' + e.message); return fallback; }
  };
  const topics = {};
  safe('topics', function () {
    all_(function (t) { return Classroom.Courses.Topics.list(id, { pageSize: PAGE, pageToken: t }); }, 'topic').forEach(function (t) { topics[t.topicId] = t.name; });
  });
  const work = safe('coursework', function () { return all_(function (t) { return Classroom.Courses.CourseWork.list(id, { pageSize: PAGE, pageToken: t }); }, 'courseWork'); }, null);
  const materials = safe('materials', function () { return all_(function (t) { return Classroom.Courses.CourseWorkMaterials.list(id, { pageSize: PAGE, pageToken: t }); }, 'courseWorkMaterial'); }, null);
  const subs = {};
  safe('submissions', function () {
    all_(function (t) { return Classroom.Courses.CourseWork.StudentSubmissions.list(id, '-', { userId: 'me', pageSize: PAGE, pageToken: t }); }, 'studentSubmissions').forEach(function (s) { subs[s.courseWorkId] = s; });
  });
  const announcements = safe('announcements', function () { return all_(function (t) { return Classroom.Courses.Announcements.list(id, { pageSize: 30, pageToken: t }); }, 'announcements'); }, []);

  const items = [];
  (work || []).forEach(function (w) {
    const sub = subs[w.id];
    const mine = sub && sub.assignmentSubmission ? files_(sub.assignmentSubmission.attachments) : [];
    const edited = day_(w.updateTime) !== day_(w.creationTime) ? day_(w.updateTime) : null;
    items.push({
      id: w.id,
      kind: w.workType === 'ASSIGNMENT' ? 'assignment' : 'question',
      topic: topics[w.topicId] || null,
      title: w.title,
      description: w.description || '',
      posted_date: day_(w.creationTime),
      edited_date: edited,
      due_date: due_(w),
      due_time: due_(w, true),
      status: status_(sub),
      grade: sub && sub.assignedGrade != null && w.maxPoints ? sub.assignedGrade + '/' + w.maxPoints : null,
      points: w.maxPoints ? String(w.maxPoints) : null,
      url: w.alternateLink || null,
      materials: files_(w.materials),
      submitted: mine,
      submitted_modified: modified_(sub, mine),
      turned_in_at: turnedIn_(sub),
      answer: answer_(sub),
      updated_at: w.updateTime || null,
      _at: w.creationTime,
    });
  });
  (materials || []).forEach(function (m) {
    items.push({
      id: m.id,
      kind: 'material',
      topic: topics[m.topicId] || null,
      title: m.title,
      description: m.description || '',
      posted_date: day_(m.creationTime),
      edited_date: day_(m.updateTime) !== day_(m.creationTime) ? day_(m.updateTime) : null,
      due_date: null,
      status: null,
      grade: null,
      points: null,
      url: m.alternateLink || null,
      materials: files_(m.materials),
      submitted: [],
      updated_at: m.updateTime || null,
      _at: m.creationTime,
    });
  });
  // The teacher's announcements (the Stream tab) go in as items of their own.
  announcements.forEach(function (a) {
    const said = a.text || '';
    const attached = files_(a.materials);
    items.push({
      id: a.id,
      kind: 'announcement',
      topic: null,
      title: postTitle_(said) || (attached[0] ? attached[0].title : 'Announcement'),
      description: said,
      posted_date: day_(a.creationTime),
      edited_date: day_(a.updateTime) !== day_(a.creationTime) ? day_(a.updateTime) : null,
      due_date: null,
      status: null,
      grade: null,
      points: null,
      url: a.alternateLink || null,
      materials: attached,
      submitted: [],
      updated_at: a.updateTime || null,
      _at: a.creationTime,
    });
  });
  items.sort(function (a, b) { return a._at < b._at ? 1 : -1; });
  items.forEach(function (it, i) { it.position = i; delete it._at; });
  if (problems.length) console.warn(course.name + ': ' + problems.join('; '));
  return {
    // the id as Classroom's links write it, which is how the app already knows the class
    id: ((course.alternateLink || '').match(/\/c\/([^/?#]+)/) || [])[1] || course.id,
    name: course.name,
    // "complete" lets the app treat an item that has gone as taken down: only when both lists were read
    complete: work !== null && materials !== null,
    items: items,
    // not part of the snapshot: only shown by dryRun
    templates: (work || []).reduce(function (n, w) { return n + (w.materials || []).filter(isTemplate_).length; }, 0),
  };
}

/** An announcement has no title: its opening words stand in. The same rule as postTitle in lib/classroom/snapshot.ts. */
function postTitle_(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= 90) return t;
  const cut = t.slice(0, 90);
  const space = cut.lastIndexOf(' ');
  return (space > 40 ? cut.slice(0, space) : cut) + '…';
}

function snapshot_() {
  const courses = all_(function (t) { return Classroom.Courses.list({ studentId: 'me', courseStates: ['ACTIVE'], pageSize: PAGE, pageToken: t }); }, 'courses');
  return { collector: 'apps_script', taken_at: new Date().toISOString(), courses: courses.map(course_) };
}

function config_() {
  const p = PropertiesService.getScriptProperties();
  const url = (p.getProperty('APP_URL') || '').replace(/\/$/, '');
  const token = p.getProperty('INGEST_TOKEN');
  if (!url || !token) throw new Error('Set APP_URL and INGEST_TOKEN under Project Settings > Script properties.');
  return { url: url, token: token };
}

function post_(cfg, path, body) {
  const res = UrlFetchApp.fetch(cfg.url + path, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + cfg.token },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  const text = res.getContentText();
  if (res.getResponseCode() >= 300) throw new Error('The app answered ' + res.getResponseCode() + ': ' + text.slice(0, 300));
  return JSON.parse(text);
}

/** Copy one attached file into the app's storage. Google documents go as PDF. */
function upload_(want) {
  const id = (want.url.match(/\/d\/([^/]+)/) || [])[1];
  if (!id) return null;
  const file = DriveApp.getFileById(id);
  const native = file.getMimeType().indexOf('application/vnd.google-apps') === 0;
  const blob = native ? file.getAs('application/pdf') : file.getBlob();
  const name = native ? file.getName() + '.pdf' : file.getName();
  const res = UrlFetchApp.fetch(want.upload_url, { method: 'put', contentType: blob.getContentType(), payload: blob.getBytes(), headers: { 'x-upsert': 'true' }, muteHttpExceptions: true });
  if (res.getResponseCode() >= 300) throw new Error('upload answered ' + res.getResponseCode());
  return { classwork_id: want.classwork_id, url: want.url, name: name, content_type: blob.getContentType(), bytes: blob.getBytes().length, modified_at: file.getLastUpdated().toISOString() };
}

/** The scheduled job. */
function run() {
  const started = Date.now();
  const cfg = config_();
  let result;
  try {
    result = post_(cfg, '/api/ingest/classroom', snapshot_());
  } catch (e) {
    // say so, so the family is told instead of quietly working from old data
    try { post_(cfg, '/api/ingest/classroom', { collector: 'apps_script', taken_at: new Date().toISOString(), ok: false, error: String(e.message || e).slice(0, 400) }); } catch (ignored) { /* the app is unreachable too */ }
    throw e;
  }
  console.log('Sent: ' + result.created + ' new, ' + result.updated + ' updated' + (result.problems.length ? '; ' + result.problems.join('; ') : ''));
  const uploaded = [];
  (result.wanted || []).some(function (want) {
    if (Date.now() - started > BUDGET_MS) return true;
    try {
      const done = upload_(want);
      if (done) uploaded.push(done);
    } catch (e) {
      console.warn(want.title + ': ' + e.message);
    }
    return false;
  });
  if (uploaded.length) {
    const stored = post_(cfg, '/api/ingest/classroom/files', { uploaded: uploaded });
    console.log('Files stored: ' + stored.stored + (stored.rejected.length ? '; ' + stored.rejected.join('; ') : ''));
  }
}

/** Run this first: asks for permission and shows whether the school lets the script read Classroom. */
function probe() {
  const courses = all_(function (t) { return Classroom.Courses.list({ studentId: 'me', courseStates: ['ACTIVE'], pageSize: PAGE, pageToken: t }); }, 'courses');
  console.log(courses.length + ' courses');
  courses.forEach(function (c) {
    let n = '?';
    try { n = all_(function (t) { return Classroom.Courses.CourseWork.list(c.id, { pageSize: PAGE, pageToken: t }); }, 'courseWork').length; } catch (e) { n = 'blocked (' + e.message + ')'; }
    console.log(c.name + ': ' + n + ' pieces of work');
  });
}

/** Read everything and show the totals without sending anything. */
function dryRun() {
  const snap = snapshot_();
  snap.courses.forEach(function (c) {
    const tally = {};
    c.items.forEach(function (i) { const k = i.status || i.kind; tally[k] = (tally[k] || 0) + 1; });
    const graded = c.items.filter(function (i) { return i.grade; }).length;
    const files = c.items.reduce(function (n, i) { return n + i.materials.length; }, 0);
    // "ids" is a fingerprint of the item ids: `npm run classwork -- ids` prints the same for what the app has on record
    console.log(c.name + ': ' + c.items.length + ' items, complete=' + c.complete + ', ' + graded + ' graded, ' + files + ' files (and ' + c.templates + ' handed out as a copy each), ' + JSON.stringify(tally) + ', ids ' + digest_(c.items.map(function (i) { return i.id; }).sort().join(',')));
  });
  console.log(JSON.stringify(snap).length + ' characters');
}

function digest_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text).map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('').slice(0, 12);
}

/** When `run` fires each day, as [hour, minute] in the script's time zone (appsscript.json). Google starts it within 15 minutes of the time. */
const TIMES = [[6, 0], [14, 30], [20, 0]];

/** Set the daily timers. Safe to run again: it replaces its own timers. */
function install() {
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'run'; }).forEach(function (t) { ScriptApp.deleteTrigger(t); });
  TIMES.forEach(function (t) {
    ScriptApp.newTrigger('run').timeBased().everyDays(1).atHour(t[0]).nearMinute(t[1]).inTimezone(Session.getScriptTimeZone()).create();
  });
  console.log('Installed: run() every day at ' + TIMES.map(function (t) { return t[0] + ':' + ('0' + t[1]).slice(-2); }).join(', ') + ' (' + Session.getScriptTimeZone() + ').');
}

/** Fire `run` once, a minute from now, to see that it works with nobody at the keyboard. `install` clears it. */
function testTimer() {
  ScriptApp.newTrigger('run').timeBased().after(60 * 1000).create();
  console.log('run() will fire once in about a minute.');
}

function uninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}
