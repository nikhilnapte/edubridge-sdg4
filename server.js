const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { db, hashPassword, verifyPassword } = require("./db");

const PORT = Number(process.env.PORT || 3000);
const publicDir = path.join(__dirname, "public");
const secretPath = path.join(__dirname, "data", ".session_secret");

function loadOrCreateSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (fs.existsSync(secretPath)) {
    return fs.readFileSync(secretPath, "utf8").trim();
  }
  const secret = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(secretPath, secret, { mode: 0o600 });
  return secret;
}

const SESSION_SECRET = loadOrCreateSecret();
const COOKIE_NAME = "edubridge_session";
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

function signToken(user) {
  const payload = {
    sub: user.id,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload.sub || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

function getAuthUser(req) {
  const authHeader = req.headers.authorization || "";
  let token = "";
  if (authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  } else {
    token = parseCookies(req.headers.cookie)[COOKIE_NAME] || "";
  }
  const payload = verifyToken(token);
  if (!payload) return null;
  return db
    .prepare("SELECT id, name, email, role, bio, created_at FROM users WHERE id = ?")
    .get(payload.sub) || null;
}

function setSessionCookie(res, token) {
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}`
  );
}

function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(data));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        req.destroy();
        reject(new Error("Request body too large."));
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON payload."));
      }
    });
    req.on("error", reject);
  });
}

function isValidUrl(value) {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function serveStatic(res, pathname) {
  const cleanPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const resolved = path.normalize(path.join(publicDir, cleanPath));
  if (!resolved.startsWith(publicDir + path.sep) && resolved !== path.join(publicDir, "index.html")) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Forbidden");
  }
  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN"
    });
    res.end(content);
  });
}

function getOverviewStats(user) {
  const totalResources = db.prepare("SELECT COUNT(*) AS c FROM resources").get().c;
  const totalPaths = db.prepare("SELECT COUNT(*) AS c FROM learning_paths").get().c;
  const totalLearners = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
  const totalCompletions = db.prepare("SELECT COUNT(*) AS c FROM progress").get().c;
  const totalQuizzes = db.prepare("SELECT COUNT(*) AS c FROM quizzes").get().c;
  const openRequests = db.prepare("SELECT COUNT(*) AS c FROM resource_requests WHERE status = 'open'").get().c;

  let userStats = null;
  if (user) {
    const completed = db.prepare("SELECT COUNT(*) AS c FROM progress WHERE user_id = ?").get(user.id).c;
    const bookmarked = db.prepare("SELECT COUNT(*) AS c FROM bookmarks WHERE user_id = ?").get(user.id).c;
    const attempts = db.prepare("SELECT COUNT(*) AS c, COALESCE(AVG(percentage), 0) AS avg FROM quiz_attempts WHERE user_id = ?").get(user.id);
    userStats = {
      completedResources: completed,
      bookmarkedResources: bookmarked,
      quizAttempts: attempts.c,
      avgQuizScore: Math.round(attempts.avg)
    };
  }

  return {
    totalResources,
    totalPaths,
    totalLearners,
    totalCompletions,
    totalQuizzes,
    openRequests,
    userStats
  };
}

function enrichResources(rows, userId) {
  if (!rows.length) return [];
  const upvoteCounts = new Map(
    db.prepare("SELECT resource_id, COUNT(*) AS c FROM upvotes GROUP BY resource_id").all().map((r) => [r.resource_id, r.c])
  );
  const completedSet = new Set(
    userId ? db.prepare("SELECT resource_id FROM progress WHERE user_id = ?").all(userId).map((r) => r.resource_id) : []
  );
  const bookmarkedSet = new Set(
    userId ? db.prepare("SELECT resource_id FROM bookmarks WHERE user_id = ?").all(userId).map((r) => r.resource_id) : []
  );
  const upvotedSet = new Set(
    userId ? db.prepare("SELECT resource_id FROM upvotes WHERE user_id = ?").all(userId).map((r) => r.resource_id) : []
  );
  const quizByResource = new Map(
    db.prepare("SELECT id, resource_id FROM quizzes WHERE resource_id IS NOT NULL").all().map((q) => [q.resource_id, q.id])
  );

  return rows.map((r) => ({
    ...r,
    upvotes: upvoteCounts.get(r.id) || 0,
    completed: completedSet.has(r.id),
    bookmarked: bookmarkedSet.has(r.id),
    upvoted: upvotedSet.has(r.id),
    quizId: quizByResource.get(r.id) || null
  }));
}

function getRecommendations(user) {
  const all = enrichResources(
    db.prepare("SELECT * FROM resources ORDER BY step_order ASC, created_at DESC").all(),
    user ? user.id : null
  );

  if (!user) {
    return all
      .sort((a, b) => b.upvotes - a.upvotes)
      .slice(0, 3)
      .map((r) => ({
        resource: r,
        reason: "Popular foundational guide loved by learners"
      }));
  }

  const weakSubjects = new Set(
    db
      .prepare(`
        SELECT DISTINCT q.subject
        FROM quiz_attempts qa
        JOIN quizzes q ON q.id = qa.quiz_id
        WHERE qa.user_id = ? AND qa.percentage < 75
      `)
      .all(user.id)
      .map((row) => row.subject)
  );

  const activeSubjects = new Set(
    db
      .prepare(`
        SELECT DISTINCT r.subject
        FROM progress p
        JOIN resources r ON r.id = p.resource_id
        WHERE p.user_id = ?
      `)
      .all(user.id)
      .map((row) => row.subject)
  );

  const candidates = all.filter((r) => !r.completed);
  const scored = candidates.map((r) => {
    let score = r.upvotes;
    let reason = "Strong next step in our open curriculum";
    if (weakSubjects.has(r.subject)) {
      score += 100;
      reason = `Recommended to strengthen ${r.subject} after your recent quiz`;
    } else if (activeSubjects.has(r.subject)) {
      score += 40;
      reason = `Continues your active ${r.subject} learning streak`;
    } else if (r.difficulty === "Beginner") {
      score += 15;
      reason = "Great beginner-friendly starting point";
    }
    return { resource: r, reason, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 3).map(({ resource, reason }) => ({ resource, reason }));
}

async function handleApi(req, res, url) {
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method;
  const user = getAuthUser(req);

  try {
    // API index
    if (method === "GET" && pathname === "/api") {
      return sendJson(res, 200, {
        status: "ok",
        service: "EduBridge SDG 4 API",
        endpoints: [
          "GET /api/health",
          "GET /api/auth/me",
          "POST /api/auth/register",
          "POST /api/auth/login",
          "POST /api/auth/logout",
          "GET /api/stats",
          "GET /api/paths",
          "GET /api/paths/:id",
          "GET /api/resources",
          "POST /api/resources",
          "GET /api/resources/:id",
          "DELETE /api/resources/:id",
          "POST /api/resources/:id/complete",
          "POST /api/resources/:id/bookmark",
          "POST /api/resources/:id/upvote",
          "GET /api/recommendations",
          "GET /api/quizzes",
          "GET /api/quizzes/:id",
          "POST /api/quizzes/:id/attempt",
          "GET /api/dashboard",
          "GET /api/requests",
          "POST /api/requests",
          "POST /api/requests/:id/vote",
          "PATCH /api/requests/:id/status"
        ]
      });
    }
    // Health check
    if (method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, { status: "ok", service: "EduBridge SDG 4", timestamp: new Date().toISOString() });
    }

    // Auth routes
    if (method === "GET" && pathname === "/api/auth/me") {
      return sendJson(res, 200, { user });
    }

    if (method === "POST" && pathname === "/api/auth/register") {
      const body = await parseBody(req);
      const name = String(body.name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const role = body.role === "educator" ? "educator" : "student";
      const bio = String(body.bio || "").trim().slice(0, 240);

      if (name.length < 2) return sendJson(res, 400, { error: "Please enter your full name." });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: "Please provide a valid email address." });
      if (password.length < 6) return sendJson(res, 400, { error: "Password must be at least 6 characters." });

      const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
      if (existing) return sendJson(res, 409, { error: "An account with this email already exists." });

      const { salt, hash } = hashPassword(password);
      const id = `u-${crypto.randomUUID()}`;
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO users (id, name, email, password_hash, salt, role, bio, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, name, email, hash, salt, role, bio, createdAt);

      const safeUser = { id, name, email, role, bio, created_at: createdAt };
      const token = signToken(safeUser);
      setSessionCookie(res, token);
      return sendJson(res, 201, { user: safeUser, token });
    }

    if (method === "POST" && pathname === "/api/auth/login") {
      const body = await parseBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password) return sendJson(res, 400, { error: "Email and password are required." });

      const record = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
      if (!record || !verifyPassword(password, record.salt, record.password_hash)) {
        return sendJson(res, 401, { error: "Invalid email or password." });
      }

      const safeUser = {
        id: record.id,
        name: record.name,
        email: record.email,
        role: record.role,
        bio: record.bio,
        created_at: record.created_at
      };
      const token = signToken(safeUser);
      setSessionCookie(res, token);
      return sendJson(res, 200, { user: safeUser, token });
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      clearSessionCookie(res);
      return sendJson(res, 200, { ok: true });
    }

    // Overview stats
    if (method === "GET" && pathname === "/api/stats") {
      return sendJson(res, 200, getOverviewStats(user));
    }

    // Learning paths
    if (method === "GET" && pathname === "/api/paths") {
      const paths = db.prepare("SELECT * FROM learning_paths ORDER BY created_at ASC").all();
      const counts = new Map(
        db.prepare("SELECT path_id, COUNT(*) AS c FROM resources WHERE path_id IS NOT NULL GROUP BY path_id").all().map((r) => [r.path_id, r.c])
      );
      const completedByPath = new Map(
        user
          ? db
              .prepare(`
                SELECT r.path_id, COUNT(*) AS c
                FROM progress p
                JOIN resources r ON r.id = p.resource_id
                WHERE p.user_id = ? AND r.path_id IS NOT NULL
                GROUP BY r.path_id
              `)
              .all(user.id)
              .map((r) => [r.path_id, r.c])
          : []
      );
      const result = paths.map((p) => {
        const total = counts.get(p.id) || 0;
        const completed = completedByPath.get(p.id) || 0;
        return {
          ...p,
          totalModules: total,
          completedModules: completed,
          progressPercent: total ? Math.round((completed / total) * 100) : 0
        };
      });
      return sendJson(res, 200, result);
    }

    const pathMatch = pathname.match(/^\/api\/paths\/([^/]+)$/);
    if (method === "GET" && pathMatch) {
      const pathRow = db
        .prepare("SELECT * FROM learning_paths WHERE id = ? OR slug = ?")
        .get(pathMatch[1], pathMatch[1]);
      if (!pathRow) return sendJson(res, 404, { error: "Learning path not found." });
      const modules = enrichResources(
        db.prepare("SELECT * FROM resources WHERE path_id = ? ORDER BY step_order ASC, created_at ASC").all(pathRow.id),
        user ? user.id : null
      );
      const completed = modules.filter((m) => m.completed).length;
      return sendJson(res, 200, {
        ...pathRow,
        modules,
        totalModules: modules.length,
        completedModules: completed,
        progressPercent: modules.length ? Math.round((completed / modules.length) * 100) : 0
      });
    }

    // Resources list & create
    if (method === "GET" && pathname === "/api/resources") {
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const subject = (url.searchParams.get("subject") || "").trim();
      const type = (url.searchParams.get("type") || "").trim();
      const difficulty = (url.searchParams.get("difficulty") || "").trim();
      const bookmarkedOnly = url.searchParams.get("bookmarked") === "1";

      const where = [];
      const params = [];
      if (subject && subject !== "All") {
        where.push("subject = ?");
        params.push(subject);
      }
      if (type && type !== "All") {
        where.push("type = ?");
        params.push(type);
      }
      if (difficulty && difficulty !== "All") {
        where.push("difficulty = ?");
        params.push(difficulty);
      }
      if (q) {
        where.push("(LOWER(title) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(subject) LIKE ? OR LOWER(author_name) LIKE ?)");
        const like = `%${q}%`;
        params.push(like, like, like, like);
      }

      const sql = `SELECT * FROM resources ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC`;
      let rows = enrichResources(db.prepare(sql).all(...params), user ? user.id : null);
      if (bookmarkedOnly) {
        rows = rows.filter((r) => r.bookmarked);
      }
      return sendJson(res, 200, rows);
    }

    if (method === "POST" && pathname === "/api/resources") {
      if (!user) return sendJson(res, 401, { error: "Please log in to publish a study resource." });
      const body = await parseBody(req);
      const title = String(body.title || "").trim();
      const subject = String(body.subject || "").trim();
      const type = String(body.type || "Guide").trim();
      const difficulty = String(body.difficulty || "Beginner").trim();
      const durationMins = Math.max(5, Math.min(600, Number(body.duration_mins) || 25));
      const externalUrl = String(body.url || "").trim();
      const summary = String(body.summary || "").trim();
      const content = String(body.content || "").trim();
      const pathId = body.path_id ? String(body.path_id).trim() : null;

      const allowedTypes = ["Guide", "Notes", "Video", "Practice", "Interactive"];
      const allowedDiffs = ["Beginner", "Intermediate", "Advanced"];

      if (title.length < 4) return sendJson(res, 400, { error: "Resource title must be at least 4 characters." });
      if (!subject) return sendJson(res, 400, { error: "Subject is required." });
      if (!allowedTypes.includes(type)) return sendJson(res, 400, { error: "Invalid resource type." });
      if (!allowedDiffs.includes(difficulty)) return sendJson(res, 400, { error: "Invalid difficulty level." });
      if (summary.length < 10) return sendJson(res, 400, { error: "Please add a concise summary (10+ characters)." });
      if (!isValidUrl(externalUrl)) return sendJson(res, 400, { error: "External link must start with http:// or https://." });

      let validPathId = null;
      let stepOrder = 1;
      if (pathId) {
        const exists = db.prepare("SELECT id FROM learning_paths WHERE id = ?").get(pathId);
        if (exists) {
          validPathId = exists.id;
          const maxStep = db.prepare("SELECT COALESCE(MAX(step_order), 0) AS m FROM resources WHERE path_id = ?").get(validPathId).m;
          stepOrder = maxStep + 1;
        }
      }

      const id = `res-${crypto.randomUUID().slice(0, 8)}`;
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO resources (id, path_id, step_order, title, subject, type, difficulty, duration_mins, url, summary, content, author_id, author_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, validPathId, stepOrder, title, subject, type, difficulty, durationMins, externalUrl, summary, content, user.id, user.name, createdAt);

      const created = enrichResources([db.prepare("SELECT * FROM resources WHERE id = ?").get(id)], user.id)[0];
      return sendJson(res, 201, created);
    }

    // Single resource read / delete
    const resourceMatch = pathname.match(/^\/api\/resources\/([^/]+)$/);
    if (resourceMatch) {
      const resourceId = resourceMatch[1];
      if (method === "GET") {
        const row = db.prepare("SELECT * FROM resources WHERE id = ?").get(resourceId);
        if (!row) return sendJson(res, 404, { error: "Resource not found." });
        return sendJson(res, 200, enrichResources([row], user ? user.id : null)[0]);
      }
      if (method === "DELETE") {
        if (!user) return sendJson(res, 401, { error: "Authentication required." });
        const row = db.prepare("SELECT id, author_id FROM resources WHERE id = ?").get(resourceId);
        if (!row) return sendJson(res, 404, { error: "Resource not found." });
        if (row.author_id !== user.id && user.role !== "educator") {
          return sendJson(res, 403, { error: "Only the author or an educator can delete this resource." });
        }
        db.prepare("DELETE FROM resources WHERE id = ?").run(resourceId);
        return sendJson(res, 200, { ok: true, id: resourceId });
      }
    }

    // Resource toggle actions (complete / bookmark / upvote)
    const actionMatch = pathname.match(/^\/api\/resources\/([^/]+)\/(complete|bookmark|upvote)$/);
    if (method === "POST" && actionMatch) {
      if (!user) return sendJson(res, 401, { error: "Please log in to track your progress and save resources." });
      const [, resourceId, action] = actionMatch;
      const exists = db.prepare("SELECT id FROM resources WHERE id = ?").get(resourceId);
      if (!exists) return sendJson(res, 404, { error: "Resource not found." });

      const tableMap = {
        complete: { table: "progress", col: "completed_at", key: "completed" },
        bookmark: { table: "bookmarks", col: "created_at", key: "bookmarked" },
        upvote: { table: "upvotes", col: "created_at", key: "upvoted" }
      };
      const cfg = tableMap[action];
      const existing = db.prepare(`SELECT 1 FROM ${cfg.table} WHERE user_id = ? AND resource_id = ?`).get(user.id, resourceId);

      let active = false;
      if (existing) {
        db.prepare(`DELETE FROM ${cfg.table} WHERE user_id = ? AND resource_id = ?`).run(user.id, resourceId);
        active = false;
      } else {
        db.prepare(`INSERT INTO ${cfg.table} (user_id, resource_id, ${cfg.col}) VALUES (?, ?, ?)`).run(user.id, resourceId, new Date().toISOString());
        active = true;
      }

      const upvotes = db.prepare("SELECT COUNT(*) AS c FROM upvotes WHERE resource_id = ?").get(resourceId).c;
      return sendJson(res, 200, { resourceId, [cfg.key]: active, upvotes });
    }

    // Recommendations
    if (method === "GET" && pathname === "/api/recommendations") {
      return sendJson(res, 200, getRecommendations(user));
    }

    // Quizzes
    if (method === "GET" && pathname === "/api/quizzes") {
      const quizzes = db.prepare("SELECT * FROM quizzes ORDER BY created_at ASC").all();
      const qCounts = new Map(
        db.prepare("SELECT quiz_id, COUNT(*) AS c FROM quiz_questions GROUP BY quiz_id").all().map((r) => [r.quiz_id, r.c])
      );
      const bestByQuiz = new Map();
      if (user) {
        const rows = db
          .prepare("SELECT quiz_id, MAX(percentage) AS best, COUNT(*) AS attempts FROM quiz_attempts WHERE user_id = ? GROUP BY quiz_id")
          .all(user.id);
        for (const row of rows) bestByQuiz.set(row.quiz_id, row);
      }
      return sendJson(
        res,
        200,
        quizzes.map((q) => ({
          ...q,
          questionCount: qCounts.get(q.id) || 0,
          bestScore: bestByQuiz.has(q.id) ? bestByQuiz.get(q.id).best : null,
          attempts: bestByQuiz.has(q.id) ? bestByQuiz.get(q.id).attempts : 0
        }))
      );
    }

    const quizMatch = pathname.match(/^\/api\/quizzes\/([^/]+)$/);
    if (method === "GET" && quizMatch) {
      const quiz = db.prepare("SELECT * FROM quizzes WHERE id = ?").get(quizMatch[1]);
      if (!quiz) return sendJson(res, 404, { error: "Quiz not found." });
      const questions = db
        .prepare("SELECT id, question, options_json, sort_order FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC")
        .all(quiz.id)
        .map((q) => ({ id: q.id, question: q.question, options: JSON.parse(q.options_json) }));
      return sendJson(res, 200, { ...quiz, questions });
    }

    const quizAttemptMatch = pathname.match(/^\/api\/quizzes\/([^/]+)\/attempt$/);
    if (method === "POST" && quizAttemptMatch) {
      const quiz = db.prepare("SELECT * FROM quizzes WHERE id = ?").get(quizAttemptMatch[1]);
      if (!quiz) return sendJson(res, 404, { error: "Quiz not found." });
      const body = await parseBody(req);
      const answers = Array.isArray(body.answers) ? body.answers : [];
      const questions = db
        .prepare("SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC")
        .all(quiz.id);

      let score = 0;
      const review = questions.map((q, idx) => {
        const chosen = Number(answers[idx]);
        const correct = chosen === q.correct_index;
        if (correct) score += 1;
        return {
          id: q.id,
          question: q.question,
          chosenIndex: Number.isInteger(chosen) ? chosen : -1,
          correctIndex: q.correct_index,
          correct,
          explanation: q.explanation
        };
      });

      const total = questions.length;
      const percentage = total ? Math.round((score / total) * 100) : 0;
      let saved = false;
      if (user) {
        db.prepare(`
          INSERT INTO quiz_attempts (id, quiz_id, user_id, score, total, percentage, answers_json, attempted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(`att-${crypto.randomUUID().slice(0, 8)}`, quiz.id, user.id, score, total, percentage, JSON.stringify(answers), new Date().toISOString());
        saved = true;
      }

      return sendJson(res, 200, { quizId: quiz.id, title: quiz.title, score, total, percentage, saved, review });
    }

    // Dashboard (requires login)
    if (method === "GET" && pathname === "/api/dashboard") {
      if (!user) return sendJson(res, 401, { error: "Log in to view your learning dashboard." });

      const stats = getOverviewStats(user);
      const subjectBreakdown = db
        .prepare(`
          SELECT r.subject,
                 COUNT(*) AS total,
                 SUM(CASE WHEN p.user_id IS NOT NULL THEN 1 ELSE 0 END) AS completed
          FROM resources r
          LEFT JOIN progress p ON p.resource_id = r.id AND p.user_id = ?
          GROUP BY r.subject
          ORDER BY r.subject ASC
        `)
        .all(user.id)
        .map((row) => ({
          ...row,
          percent: row.total ? Math.round((row.completed / row.total) * 100) : 0
        }));

      const bookmarked = enrichResources(
        db
          .prepare(`
            SELECT r.* FROM resources r
            JOIN bookmarks b ON b.resource_id = r.id
            WHERE b.user_id = ?
            ORDER BY b.created_at DESC
          `)
          .all(user.id),
        user.id
      );

      const recentAttempts = db
        .prepare(`
          SELECT qa.id, qa.score, qa.total, qa.percentage, qa.attempted_at, q.title, q.subject, q.id AS quiz_id
          FROM quiz_attempts qa
          JOIN quizzes q ON q.id = qa.quiz_id
          WHERE qa.user_id = ?
          ORDER BY qa.attempted_at DESC
          LIMIT 8
        `)
        .all(user.id);

      const authored = db
        .prepare("SELECT id, title, subject, type, created_at FROM resources WHERE author_id = ? ORDER BY created_at DESC LIMIT 8")
        .all(user.id);

      return sendJson(res, 200, {
        user,
        stats,
        subjectBreakdown,
        bookmarked,
        recentAttempts,
        authored,
        recommendations: getRecommendations(user)
      });
    }

    // Community resource request board
    if (method === "GET" && pathname === "/api/requests") {
      const rows = db.prepare("SELECT * FROM resource_requests ORDER BY created_at DESC").all();
      const voteCounts = new Map(
        db.prepare("SELECT request_id, COUNT(*) AS c FROM request_votes GROUP BY request_id").all().map((r) => [r.request_id, r.c])
      );
      const votedSet = new Set(
        user ? db.prepare("SELECT request_id FROM request_votes WHERE user_id = ?").all(user.id).map((r) => r.request_id) : []
      );
      return sendJson(
        res,
        200,
        rows.map((r) => ({
          ...r,
          votes: voteCounts.get(r.id) || 0,
          voted: votedSet.has(r.id)
        }))
      );
    }

    if (method === "POST" && pathname === "/api/requests") {
      if (!user) return sendJson(res, 401, { error: "Please log in to request a study topic." });
      const body = await parseBody(req);
      const title = String(body.title || "").trim();
      const subject = String(body.subject || "").trim();
      const details = String(body.details || "").trim();
      if (title.length < 5) return sendJson(res, 400, { error: "Please enter a clear topic title." });
      if (!subject) return sendJson(res, 400, { error: "Subject is required." });
      if (details.length < 10) return sendJson(res, 400, { error: "Please describe what would help you learn this topic." });

      const id = `req-${crypto.randomUUID().slice(0, 8)}`;
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO resource_requests (id, user_id, user_name, title, subject, details, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'open', ?)
      `).run(id, user.id, user.name, title, subject, details, createdAt);
      db.prepare("INSERT INTO request_votes (user_id, request_id, created_at) VALUES (?, ?, ?)").run(user.id, id, createdAt);

      return sendJson(res, 201, {
        id,
        user_id: user.id,
        user_name: user.name,
        title,
        subject,
        details,
        status: "open",
        created_at: createdAt,
        votes: 1,
        voted: true
      });
    }

    const reqVoteMatch = pathname.match(/^\/api\/requests\/([^/]+)\/vote$/);
    if (method === "POST" && reqVoteMatch) {
      if (!user) return sendJson(res, 401, { error: "Please log in to upvote a request." });
      const requestId = reqVoteMatch[1];
      const exists = db.prepare("SELECT id FROM resource_requests WHERE id = ?").get(requestId);
      if (!exists) return sendJson(res, 404, { error: "Request not found." });
      const existing = db.prepare("SELECT 1 FROM request_votes WHERE user_id = ? AND request_id = ?").get(user.id, requestId);
      let voted = false;
      if (existing) {
        db.prepare("DELETE FROM request_votes WHERE user_id = ? AND request_id = ?").run(user.id, requestId);
      } else {
        db.prepare("INSERT INTO request_votes (user_id, request_id, created_at) VALUES (?, ?, ?)").run(user.id, requestId, new Date().toISOString());
        voted = true;
      }
      const votes = db.prepare("SELECT COUNT(*) AS c FROM request_votes WHERE request_id = ?").get(requestId).c;
      return sendJson(res, 200, { requestId, voted, votes });
    }

    const reqResolveMatch = pathname.match(/^\/api\/requests\/([^/]+)\/status$/);
    if (method === "PATCH" && reqResolveMatch) {
      if (!user) return sendJson(res, 401, { error: "Authentication required." });
      const requestId = reqResolveMatch[1];
      const row = db.prepare("SELECT id, user_id, status FROM resource_requests WHERE id = ?").get(requestId);
      if (!row) return sendJson(res, 404, { error: "Request not found." });
      if (user.role !== "educator" && row.user_id !== user.id) {
        return sendJson(res, 403, { error: "Only educators or the requester can update status." });
      }
      const nextStatus = row.status === "open" ? "fulfilled" : "open";
      db.prepare("UPDATE resource_requests SET status = ? WHERE id = ?").run(nextStatus, requestId);
      return sendJson(res, 200, { requestId, status: nextStatus });
    }

    return sendJson(res, 404, { error: "Endpoint not available." });
  } catch (err) {
    console.error("API error:", err);
    return sendJson(res, 400, { error: err.message || "Unexpected request error." });
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    return handleApi(req, res, url);
  }
  return serveStatic(res, url.pathname);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`EduBridge (SDG 4) running on port ${PORT} (http://localhost:${PORT})`);
});
