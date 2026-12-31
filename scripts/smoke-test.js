const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const port = 3457;
const baseUrl = `http://127.0.0.1:${port}`;
const tmpDb = path.join(os.tmpdir(), `edubridge-test-${Date.now()}.db`);

async function waitForServer(retries = 30) {
  for (let i = 0; i < retries; i++) {
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((res) => setTimeout(res, 150));
  }
  throw new Error("Server did not start in time.");
}

async function req(url, opts = {}) {
  const res = await fetch(`${baseUrl}${url}`, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) }
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, headers: res.headers };
}

async function main() {
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), EDUBRIDGE_DB: tmpDb },
    stdio: ["ignore", "pipe", "pipe"]
  });

  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d.toString()));

  try {
    await waitForServer();

    // 1. Public endpoints (including /api index and trailing-slash normalization)
    const apiIndex = await req("/api");
    assert.equal(apiIndex.status, 200);
    assert.ok(Array.isArray(apiIndex.body.endpoints));

    const apiIndexSlash = await req("/api/");
    assert.equal(apiIndexSlash.status, 200);

    const stats = await req("/api/stats");
    assert.equal(stats.status, 200);
    assert.equal(stats.body.totalPaths, 4);
    assert.equal(stats.body.totalResources, 12);

    const statsSlash = await req("/api/stats/");
    assert.equal(statsSlash.status, 200);

    const paths = await req("/api/paths");
    assert.equal(paths.status, 200);
    assert.equal(paths.body.length, 4);

    const pathDetail = await req("/api/paths/path-web");
    assert.equal(pathDetail.status, 200);
    assert.ok(pathDetail.body.modules.length >= 4);

    const search = await req("/api/resources?subject=Web%20Development&q=grid");
    assert.equal(search.status, 200);
    assert.equal(search.body.length, 1);

    // 2. Dashboard blocked when logged out
    const dashAnon = await req("/api/dashboard");
    assert.equal(dashAnon.status, 401);

    // 3. Quiz does not leak correct_index
    const quiz = await req("/api/quizzes/quiz-web");
    assert.equal(quiz.status, 200);
    assert.equal(quiz.body.questions.length, 4);
    assert.equal(quiz.body.questions[0].correct_index, undefined);

    // 4. Register new student
    const reg = await req("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name: "Test Learner",
        email: "test.learner@edubridge.org",
        password: "Password@123",
        role: "student"
      })
    });
    assert.equal(reg.status, 201);
    const token = reg.body.token;
    assert.ok(token);
    const authHeaders = { Authorization: `Bearer ${token}` };

    // 5. Login with seeded demo student
    const login = await req("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "ananya@edubridge.org", password: "Student@123" })
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.role, "student");

    // 6. Invalid login fails cleanly
    const badLogin = await req("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "ananya@edubridge.org", password: "wrong" })
    });
    assert.equal(badLogin.status, 401);

    // 7. Create resource, toggle bookmark/complete/upvote, then delete
    const created = await req("/api/resources", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "HTML Forms Quick Reference",
        subject: "Web Development",
        type: "Notes",
        difficulty: "Beginner",
        duration_mins: 20,
        url: "https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Forms",
        summary: "Compact cheat sheet covering form inputs, labels, and HTML5 validation attributes.",
        content: "Use <label for='id'> for accessibility."
      })
    });
    assert.equal(created.status, 201);
    const resId = created.body.id;

    const bm = await req(`/api/resources/${resId}/bookmark`, { method: "POST", headers: authHeaders });
    assert.equal(bm.body.bookmarked, true);

    const comp = await req(`/api/resources/${resId}/complete`, { method: "POST", headers: authHeaders });
    assert.equal(comp.body.completed, true);

    const up = await req(`/api/resources/${resId}/upvote`, { method: "POST", headers: authHeaders });
    assert.equal(up.body.upvoted, true);
    assert.equal(up.body.upvotes, 1);

    // 8. Attempt quiz and confirm grading & dashboard update
    const attempt = await req("/api/quizzes/quiz-web/attempt", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ answers: [1, 1, 1, 0] })
    });
    assert.equal(attempt.status, 200);
    assert.equal(attempt.body.score, 3);
    assert.equal(attempt.body.total, 4);
    assert.equal(attempt.body.percentage, 75);
    assert.equal(attempt.body.saved, true);

    const dash = await req("/api/dashboard", { headers: authHeaders });
    assert.equal(dash.status, 200);
    assert.equal(dash.body.stats.userStats.completedResources, 1);
    assert.equal(dash.body.stats.userStats.bookmarkedResources, 1);
    assert.equal(dash.body.stats.userStats.avgQuizScore, 75);

    // 9. Topic request flow
    const topicReq = await req("/api/requests", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Guide to deploying Node apps for free",
        subject: "Web Development",
        details: "Step-by-step free-tier hosting options for student projects."
      })
    });
    assert.equal(topicReq.status, 201);
    assert.equal(topicReq.body.votes, 1);

    const statusPatch = await req(`/api/requests/${topicReq.body.id}/status`, {
      method: "PATCH",
      headers: authHeaders
    });
    assert.equal(statusPatch.status, 200);
    assert.equal(statusPatch.body.status, "fulfilled");

    // 10. Delete created resource
    const del = await req(`/api/resources/${resId}`, { method: "DELETE", headers: authHeaders });
    assert.equal(del.status, 200);

    // 11. Static HTML served properly
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes("EduBridge"));
    assert.ok(html.includes("SDG 4"));

    // 12. Path traversal blocked
    const trav = await fetch(`${baseUrl}/../server.js`);
    assert.ok(trav.status === 403 || trav.status === 404);

    console.log("ALL 12 EDUBRIDGE SMOKE TESTS PASSED!");
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 200));
    for (const suffix of ["", "-wal", "-shm"]) {
      try { fs.unlinkSync(tmpDb + suffix); } catch {}
    }
    if (stderr.trim()) console.error("Server stderr:", stderr);
  }
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
