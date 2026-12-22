// Exam API. Static pages in /public are served by Cloudflare directly.
const GRACE = 10_000; // ms accepted after the deadline, for slow networks
const VIOLATIONS = new Set(["tab", "focus", "fullscreen", "away", "reload"]);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });
const body = async (req) => {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") fail(400, "Bad request");
  return b;
};
const cleanRoll = (r) => String(r ?? "").trim().toUpperCase();

function rand(n) { // unbiased random integer below n
  const limit = Math.floor(2 ** 32 / n) * n;
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] >= limit);
  return a[0] % n;
}
function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const newCode = () =>
  Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[rand(31)]).join("");

async function sameSecret(a, b) {
  const h = (s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = (await Promise.all([h(a), h(b)])).map((d) => new Uint8Array(d));
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

const getSettings = (db) => db.prepare("SELECT * FROM settings WHERE id=1").first();
const isOver = (a, now) => a.finished_at !== null || now > a.deadline + GRACE;

/* ---------------- student ---------------- */

async function auth(req, db) {
  const [roll, token] = (req.headers.get("authorization") || "").replace("Bearer ", "").split("~");
  if (!roll || !token) fail(401, "Please log in");
  const s = await db.prepare("SELECT * FROM students WHERE roll=?").bind(decodeURIComponent(roll)).first();
  if (!s || s.token !== token) fail(401, "This login has ended. Please log in again.");
  return s;
}

const getAttempt = (db, roll) => db.prepare("SELECT * FROM attempts WHERE roll=?").bind(roll).first();

function publicState(cfg, student, a, now) {
  const mayStart = !!cfg.is_open && (!cfg.open_batch || cfg.open_batch === student.batch);
  return {
    title: cfg.title, roll: student.roll, name: student.name,
    durationMin: cfg.duration_min, maxViolations: cfg.max_violations, negative: cfg.negative,
    status: a ? (isOver(a, now) ? "finished" : "active") : mayStart ? "ready" : "waiting",
    reason: a ? a.reason || (isOver(a, now) ? "time" : null) : null,
    violations: a ? a.violations : 0,
    remaining: a ? Math.max(0, a.deadline - now) : null,
  };
}

async function paperFor(db, a) {
  const { results } = await db.prepare("SELECT id, question, options, marks FROM questions").all();
  const byId = new Map(results.map((q) => [q.id, q]));
  return JSON.parse(a.paper).filter(([id]) => byId.has(id)).map(([id, order]) => {
    const q = byId.get(id), opts = JSON.parse(q.options);
    return { id, question: q.question, marks: q.marks, options: order.map((i) => opts[i]) };
  });
}

// Apply {questionId: position|null} in one row update.
async function saveAnswers(db, roll, changes, now) {
  const set = {};
  for (const [k, v] of Object.entries(changes || {})) {
    if (!/^\d{1,9}$/.test(k)) continue;
    if (v === null || (Number.isInteger(v) && v >= 0 && v < 4)) set[k] = v;
  }
  if (!Object.keys(set).length) return;
  await db.prepare(
    `UPDATE attempts SET answers=json_patch(answers, ?), last_seen=?
     WHERE roll=? AND finished_at IS NULL AND deadline+? >= ?`
  ).bind(JSON.stringify(set), now, roll, GRACE, now).run();
}

async function student(path, req, db) {
  const now = Date.now();
  const cfg = await getSettings(db);
  if (!cfg) fail(500, "Database is not set up. Run schema.sql.");
  if (cfg.seb_only && !/\bSEB\b/.test(req.headers.get("user-agent") || ""))
    fail(403, "Open this exam in Safe Exam Browser.");

  if (path === "login") {
    const b = await body(req);
    const roll = cleanRoll(b.roll), device = String(b.device || "").slice(0, 64);
    const s = await db.prepare("SELECT * FROM students WHERE roll=?").bind(roll).first();
    if (!s || !device || s.code !== String(b.code || "").trim().toUpperCase())
      fail(401, "Roll number or exam code is wrong.");
    const token = crypto.randomUUID();
    // Only the first machine can claim the login; the admin can release it.
    const r = await db.prepare(
      "UPDATE students SET device=?1, token=?2 WHERE roll=?3 AND (device IS NULL OR device=?1)"
    ).bind(device, token, roll).run();
    if (!r.meta.changes) fail(409, "Already logged in on another computer. Call the invigilator.");
    const a = await getAttempt(db, roll);
    return { token, ...publicState(cfg, s, a, now) };
  }

  const s = await auth(req, db);

  if (path === "state") return publicState(cfg, s, await getAttempt(db, s.roll), now);

  if (path === "start") {
    let a = await getAttempt(db, s.roll);
    if (!a) {
      if (publicState(cfg, s, null, now).status !== "ready") fail(403, "The exam is not open yet.");
      const { results } = await db.prepare("SELECT id, options FROM questions").all();
      if (!results.length) fail(403, "No questions have been added yet.");
      const n = cfg.per_student > 0 ? Math.min(cfg.per_student, results.length) : results.length;
      const paper = shuffle(results).slice(0, n)
        .map((q) => [q.id, shuffle(JSON.parse(q.options).map((_, i) => i))]);
      await db.prepare(
        "INSERT OR IGNORE INTO attempts (roll,paper,started_at,deadline,last_seen) VALUES (?,?,?,?,?)"
      ).bind(s.roll, JSON.stringify(paper), now, now + cfg.duration_min * 60_000, now).run();
      a = await getAttempt(db, s.roll);
    }
    const state = publicState(cfg, s, a, now);
    if (state.status === "finished") return state;
    return { ...state, questions: await paperFor(db, a), answers: JSON.parse(a.answers) };
  }

  if (path === "save") {
    await saveAnswers(db, s.roll, (await body(req)).answers, now);
    return publicState(cfg, s, await getAttempt(db, s.roll), now);
  }

  if (path === "violation") {
    const b = await body(req);
    const type = VIOLATIONS.has(b.type) ? b.type : "focus";
    const id = String(b.id || "").slice(0, 40);
    if (!id) fail(400, "Bad request");
    // The id makes a retried request count once.
    await db.batch([
      db.prepare(
        `INSERT OR IGNORE INTO violations (roll,id,type,at)
         SELECT roll,?,?,? FROM attempts WHERE roll=? AND finished_at IS NULL AND deadline >= ?`
      ).bind(id, type, now, s.roll, now),
      db.prepare(
        `UPDATE attempts SET last_seen=?1,
           violations=(SELECT COUNT(*) FROM violations v WHERE v.roll=?2 AND cleared=0)
         WHERE roll=?2 AND finished_at IS NULL`
      ).bind(now, s.roll),
      db.prepare(
        `UPDATE attempts SET finished_at=?, reason='violations'
         WHERE roll=? AND finished_at IS NULL AND deadline >= ? AND violations >= ?`
      ).bind(now, s.roll, now, cfg.max_violations),
    ]);
    return publicState(cfg, s, await getAttempt(db, s.roll), now);
  }

  if (path === "submit") {
    const b = await body(req);
    await saveAnswers(db, s.roll, b.answers, now);
    await db.prepare(
      "UPDATE attempts SET finished_at=MIN(?1,deadline), reason=CASE WHEN ?1>=deadline THEN 'time' ELSE 'submitted' END WHERE roll=?2 AND finished_at IS NULL"
    ).bind(now, s.roll).run();
    return publicState(cfg, s, await getAttempt(db, s.roll), now);
  }
  fail(404, "Not found");
}

/* ---------------- admin ---------------- */

// Scores are worked out from saved answers each time, so correcting
// an answer key re-grades everyone.
function grade(a, key, negative) {
  const answers = JSON.parse(a.answers);
  let score = 0, total = 0, correct = 0, wrong = 0, count = 0;
  for (const [id, order] of JSON.parse(a.paper)) {
    const q = key.get(id);
    if (!q) continue;
    count++; total += q.marks;
    const pos = answers[id];
    if (pos === undefined || pos === null) continue;
    if (order[pos] === q.answer) { score += q.marks; correct++; }
    else { score -= negative; wrong++; }
  }
  return { score: Math.round(score * 100) / 100, total, correct, wrong, count };
}

const num = (v, lo, hi, name) => {
  const n = Number(v);
  if (v === "" || v === null || !Number.isFinite(n) || n < lo || n > hi) fail(400, `${name} must be between ${lo} and ${hi}.`);
  return n;
};

async function admin(path, req, env) {
  const db = env.DB, now = Date.now();
  if (!env.ADMIN_PASSWORD) fail(500, "ADMIN_PASSWORD is not set on the server.");
  const given = decodeURIComponent((req.headers.get("authorization") || "").replace("Bearer ", ""));
  if (!(await sameSecret(given, env.ADMIN_PASSWORD))) fail(401, "Wrong admin password.");

  if (path === "overview") {
    const [cfg, qs, st, at] = await db.batch([
      db.prepare("SELECT * FROM settings WHERE id=1"),
      db.prepare("SELECT id, answer, marks FROM questions"),
      db.prepare("SELECT roll,name,batch,device IS NOT NULL AS logged_in FROM students ORDER BY roll"),
      db.prepare("SELECT * FROM attempts"),
    ]);
    const settings = cfg.results[0];
    if (!settings) fail(500, "Database is not set up. Run schema.sql.");
    const key = new Map(qs.results.map((q) => [q.id, q]));
    const attempts = new Map(at.results.map((a) => [a.roll, a]));
    return {
      settings, questionCount: qs.results.length,
      students: st.results.map((s) => {
        const a = attempts.get(s.roll);
        if (!a) return { ...s, status: s.logged_in ? "waiting" : "absent" };
        const over = isOver(a, now);
        return {
          ...s, status: over ? "finished" : "active",
          reason: a.reason || (over ? "time" : null), violations: a.violations,
          remaining: over ? 0 : Math.max(0, a.deadline - now), lastSeen: a.last_seen,
          takenSec: Math.round(((over ? a.finished_at ?? a.deadline : now) - a.started_at) / 1000),
          ...grade(a, key, settings.negative),
        };
      }),
    };
  }

  if (path === "questions" && req.method === "GET")
    return (await db.prepare("SELECT * FROM questions ORDER BY id").all()).results
      .map((q) => ({ ...q, options: JSON.parse(q.options) }));

  if (path === "codes")
    return (await db.prepare("SELECT roll,name,batch,code FROM students ORDER BY batch,roll").all()).results;

  if (path === "violations")
    return (await db.prepare("SELECT roll,type,at,cleared FROM violations ORDER BY at").all()).results;

  if (req.method !== "POST") fail(404, "Not found");
  const b = await body(req);
  const started = async () => !!(await db.prepare("SELECT 1 FROM attempts LIMIT 1").first());

  if (path === "settings") {
    const title = String(b.title || "").trim().slice(0, 120);
    if (!title) fail(400, "Enter an exam title.");
    await db.prepare(
      "UPDATE settings SET title=?,duration_min=?,per_student=?,max_violations=?,negative=?,seb_only=? WHERE id=1"
    ).bind(title, Math.round(num(b.duration_min, 1, 600, "Duration")),
      Math.round(num(b.per_student, 0, 1000, "Questions per student")),
      Math.round(num(b.max_violations, 1, 50, "Violation limit")),
      num(b.negative, 0, 100, "Negative marks"), b.seb_only ? 1 : 0).run();
    return { ok: true };
  }

  if (path === "open") {
    await db.prepare("UPDATE settings SET is_open=?, open_batch=? WHERE id=1")
      .bind(b.open ? 1 : 0, String(b.batch || "")).run();
    return { ok: true };
  }

  if (path === "questions") {
    if (await started()) fail(409, "Students have already started. Clear attempts before replacing questions.");
    const list = b.questions;
    if (!Array.isArray(list) || !list.length || list.length > 1000) fail(400, "Upload 1 to 1000 questions.");
    const rows = list.map((q, i) => {
      const options = Array.isArray(q.options) ? q.options.map((o) => String(o)) : [];
      const marks = Number(q.marks);
      if (!q.question || options.length < 2 || options.length > 4 || options.some((o) => !o) ||
        !Number.isInteger(q.answer) || q.answer < 0 || q.answer >= options.length || !(marks > 0))
        fail(400, `Question ${i + 1} is not valid.`);
      return { id: i + 1, question: String(q.question), options: JSON.stringify(options), answer: q.answer, marks };
    });
    await db.batch([
      db.prepare("DELETE FROM questions"),
      db.prepare(
        `INSERT INTO questions (id,question,options,answer,marks)
         SELECT value->>'id', value->>'question', value->>'options', value->>'answer', value->>'marks' FROM json_each(?)`
      ).bind(JSON.stringify(rows)),
    ]);
    return { count: rows.length };
  }

  if (path === "answer-key") {
    const q = await db.prepare("SELECT options FROM questions WHERE id=?").bind(Number(b.id)).first();
    if (!q || !Number.isInteger(b.answer) || b.answer < 0 || b.answer >= JSON.parse(q.options).length) fail(400, "Bad answer.");
    await db.prepare("UPDATE questions SET answer=? WHERE id=?").bind(b.answer, Number(b.id)).run();
    return { ok: true };
  }

  if (path === "students") {
    const list = b.students;
    if (!Array.isArray(list) || !list.length || list.length > 5000) fail(400, "Upload 1 to 5000 students.");
    const seen = new Set();
    const rows = list.map((s, i) => {
      const roll = cleanRoll(s.roll), name = String(s.name || "").trim();
      if (!/^[A-Z0-9_\/.-]{1,40}$/.test(roll)) fail(400, `Row ${i + 1}: roll number "${roll}" is not valid.`);
      if (!name) fail(400, `Row ${i + 1}: name is missing.`);
      if (seen.has(roll)) fail(400, `Roll number ${roll} appears twice.`);
      seen.add(roll);
      return { roll, name, batch: String(s.batch || "").trim(), code: newCode() };
    });
    // Existing students keep their code and login; only name and batch change.
    await db.prepare(
      `INSERT INTO students (roll,name,batch,code)
       SELECT value->>'roll', value->>'name', value->>'batch', value->>'code' FROM json_each(?) WHERE true
       ON CONFLICT(roll) DO UPDATE SET name=excluded.name, batch=excluded.batch`
    ).bind(JSON.stringify(rows)).run();
    return { count: rows.length };
  }

  if (path === "action") {
    const roll = cleanRoll(b.roll);
    const a = await getAttempt(db, roll);
    if (b.action === "release")
      await db.prepare("UPDATE students SET device=NULL, token=NULL WHERE roll=?").bind(roll).run();
    else if (!a) fail(400, "This student has not started.");
    else if (b.action === "resume") {
      // Give back the time that was left when the exam ended, at least 1 minute.
      const left = isOver(a, now) ? Math.max(60_000, a.deadline - (a.finished_at ?? a.deadline)) : a.deadline - now;
      await db.batch([
        db.prepare("UPDATE violations SET cleared=1 WHERE roll=?").bind(roll),
        db.prepare("UPDATE attempts SET finished_at=NULL,reason=NULL,violations=0,deadline=? WHERE roll=?").bind(now + left, roll),
      ]);
    } else if (b.action === "extend") {
      if (isOver(a, now)) fail(400, "Use Resume first.");
      await db.prepare("UPDATE attempts SET deadline=deadline+300000 WHERE roll=?").bind(roll).run();
    } else if (b.action === "end")
      await db.prepare("UPDATE attempts SET finished_at=MIN(?,deadline),reason='admin' WHERE roll=? AND finished_at IS NULL").bind(now, roll).run();
    else fail(400, "Unknown action");
    return { ok: true };
  }

  if (path === "end-all") {
    await db.batch([
      db.prepare("UPDATE settings SET is_open=0 WHERE id=1"),
      db.prepare("UPDATE attempts SET finished_at=?1,reason='admin' WHERE finished_at IS NULL AND deadline > ?1").bind(now),
    ]);
    return { ok: true };
  }

  if (path === "clear") {
    if (b.confirm !== "DELETE") fail(400, "Type DELETE to confirm.");
    const q = [
      db.prepare("DELETE FROM attempts"), db.prepare("DELETE FROM violations"),
      db.prepare("UPDATE students SET device=NULL, token=NULL"),
      db.prepare("UPDATE settings SET is_open=0 WHERE id=1"),
    ];
    if (b.students) q.push(db.prepare("DELETE FROM students"));
    await db.batch(q);
    return { ok: true };
  }
  fail(404, "Not found");
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    try {
      if (path.startsWith("/api/admin/")) return json(await admin(path.slice(11), req, env));
      if (path.startsWith("/api/")) {
        if (req.method !== "POST") fail(405, "Use POST");
        return json(await student(path.slice(5), req, env.DB));
      }
      return new Response("Not found", { status: 404 });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Server problem. Trying again may fix it." }, 500);
    }
  },
};
