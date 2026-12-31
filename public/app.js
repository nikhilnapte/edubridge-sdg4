const state = {
  view: "home",
  user: null,
  paths: [],
  resources: [],
  quizzes: [],
  requests: [],
  bookmarkedOnly: false,
  authMode: "login",
  activePathId: null,
  activeQuiz: null
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

function showToast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => el.classList.remove("show"), 3000);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeModal(el) {
  if (!el) return;
  el.hidden = true;
  if ($$(".modal-backdrop:not([hidden])").length === 0) {
    document.body.style.overflow = "";
  }
}

function difficultyChip(diff) {
  if (diff === "Beginner") return "chip-teal";
  if (diff === "Intermediate") return "chip-amber";
  return "chip-crimson";
}

function formatDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function renderNavAuth() {
  const box = $("#navActions");
  if (!state.user) {
    box.innerHTML = `
      <button class="btn btn-ghost btn-sm" id="loginBtn" type="button">Log in</button>
      <button class="btn btn-primary btn-sm" id="registerBtn" type="button">Join free</button>
    `;
    $("#loginBtn").addEventListener("click", () => openAuthModal("login"));
    $("#registerBtn").addEventListener("click", () => openAuthModal("register"));
    return;
  }

  const initial = escapeHtml(state.user.name.trim()[0]?.toUpperCase() || "U");
  const roleTag = state.user.role === "educator" ? "Educator" : "Student";
  box.innerHTML = `
    <span class="user-pill" title="${escapeHtml(state.user.email)}">
      <span class="user-avatar">${initial}</span>
      <span class="name-text">${escapeHtml(state.user.name.split(" ")[0])} · ${roleTag}</span>
    </span>
    <button class="btn btn-outline btn-sm" id="logoutBtn" type="button">Log out</button>
  `;
  $("#logoutBtn").addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST" });
    state.user = null;
    renderNavAuth();
    showToast("Logged out successfully.");
    await refreshCurrentView();
  });
}

function openAuthModal(mode = "login") {
  state.authMode = mode;
  const isRegister = mode === "register";
  $("#authModalTitle").textContent = isRegister ? "Create your free account" : "Log in to EduBridge";
  $("#authEyebrow").textContent = isRegister ? "Join the community" : "Welcome back";
  $("#authNameWrap").hidden = !isRegister;
  $("#authRoleWrap").hidden = !isRegister;
  $("#demoCredsBox").hidden = isRegister;
  $("#authSubmitBtn").textContent = isRegister ? "Create account" : "Log in";
  $("#authToggleBtn").textContent = isRegister
    ? "Already have an account? Log in"
    : "New to EduBridge? Create a free account";
  $("#authError").textContent = "";
  const form = $("#authForm");
  form.name.required = isRegister;
  form.password.autocomplete = isRegister ? "new-password" : "current-password";
  openModal("authModal");
}

function requireAuth(prompt) {
  if (state.user) return true;
  showToast(prompt || "Please log in to continue.");
  openAuthModal("login");
  return false;
}

function switchView(name, pushHash = true) {
  const valid = ["home", "paths", "library", "quizzes", "requests", "dashboard"];
  const target = valid.includes(name) ? name : "home";
  state.view = target;

  $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${target}`));
  $$(".nav-links a").forEach((a) => a.classList.toggle("active", a.dataset.nav === target));
  $("#navLinks").classList.remove("open");
  $("#menuToggle").setAttribute("aria-expanded", "false");

  if (pushHash && location.hash !== `#${target}`) {
    history.replaceState(null, "", `#${target}`);
  }
  window.scrollTo({ top: 0, behavior: "instant" });
  refreshCurrentView();
}

async function refreshCurrentView() {
  if (state.view === "home") await loadHome();
  else if (state.view === "paths") await loadPaths();
  else if (state.view === "library") await loadLibrary();
  else if (state.view === "quizzes") await loadQuizzes();
  else if (state.view === "requests") await loadRequests();
  else if (state.view === "dashboard") await loadDashboard();
}

function resourceCardHtml(r, reason = "") {
  return `
    <article class="resource-card" data-resource-id="${escapeHtml(r.id)}">
      <div class="chip-row">
        <span class="chip chip-crimson">${escapeHtml(r.subject)}</span>
        <span class="chip">${escapeHtml(r.type)}</span>
        <span class="chip ${difficultyChip(r.difficulty)}">${escapeHtml(r.difficulty)}</span>
      </div>
      ${reason ? `<div class="reason-banner">${escapeHtml(reason)}</div>` : ""}
      <h3>${escapeHtml(r.title)}</h3>
      <p>${escapeHtml(r.summary)}</p>
      <div class="card-footer">
        <span>${Number(r.duration_mins)} min · ${escapeHtml(r.author_name)}</span>
        <div class="card-actions">
          <button class="icon-btn ${r.upvoted ? "active" : ""}" type="button" data-action="upvote" data-id="${escapeHtml(r.id)}" title="Helpful">▲ ${Number(r.upvotes || 0)}</button>
          <button class="icon-btn ${r.bookmarked ? "active" : ""}" type="button" data-action="bookmark" data-id="${escapeHtml(r.id)}" title="Save bookmark">${r.bookmarked ? "Saved" : "Save"}</button>
          <button class="icon-btn ${r.completed ? "done" : ""}" type="button" data-action="open" data-id="${escapeHtml(r.id)}">${r.completed ? "✓ Done" : "Open"}</button>
        </div>
      </div>
    </article>
  `;
}

async function loadHome() {
  try {
    const [stats, recs] = await Promise.all([api("/api/stats"), api("/api/recommendations")]);
    $("#statResources").textContent = stats.totalResources;
    $("#statPaths").textContent = stats.totalPaths;
    $("#statQuizzes").textContent = stats.totalQuizzes;
    $("#statLearners").textContent = stats.totalLearners;

    $("#homeRecommendations").innerHTML = recs.length
      ? recs.map(({ resource, reason }) => resourceCardHtml(resource, reason)).join("")
      : `<div class="empty-state"><h3>All caught up!</h3><p>You completed every resource in the catalog.</p></div>`;
  } catch (err) {
    $("#homeRecommendations").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function loadPaths() {
  try {
    const paths = await api("/api/paths");
    state.paths = paths;
    const select = $("#publishPathSelect");
    select.innerHTML = `<option value="">Standalone resource</option>` +
      paths.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title)}</option>`).join("");

    $("#pathsGrid").innerHTML = paths.map((p) => `
      <article class="path-card">
        <div class="path-top">
          <span class="path-icon" style="background:${escapeHtml(p.color)}">${escapeHtml(p.icon)}</span>
          <div class="chip-row">
            <span class="chip ${difficultyChip(p.difficulty)}">${escapeHtml(p.difficulty)}</span>
            <span class="chip">${escapeHtml(p.subject)}</span>
          </div>
        </div>
        <h3>${escapeHtml(p.title)}</h3>
        <p>${escapeHtml(p.description)}</p>
        <div class="path-meta">
          <span>${p.totalModules} modules</span>
          <span>${p.estimated_hours} hrs estimated</span>
          <span>${p.completedModules}/${p.totalModules} done</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill ${p.progressPercent === 100 ? "teal" : ""}" style="width:${p.progressPercent}%"></div>
        </div>
        <div>
          <button class="btn ${state.activePathId === p.id ? "btn-dark" : "btn-outline"} btn-sm" type="button" data-open-path="${escapeHtml(p.id)}">
            ${state.activePathId === p.id ? "Viewing roadmap" : "View modules →"}
          </button>
        </div>
      </article>
    `).join("");

    if (state.activePathId) {
      await openPathDetail(state.activePathId);
    }
  } catch (err) {
    $("#pathsGrid").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function openPathDetail(pathId) {
  state.activePathId = pathId;
  const panel = $("#pathDetailPanel");
  panel.hidden = false;
  panel.innerHTML = `<div class="skeleton-card">Loading modules…</div>`;
  try {
    const p = await api(`/api/paths/${encodeURIComponent(pathId)}`);
    panel.innerHTML = `
      <div class="path-detail-head">
        <div>
          <span class="eyebrow">${escapeHtml(p.subject)} · ${p.estimated_hours} hrs</span>
          <h2 style="margin:0 0 6px;">${escapeHtml(p.title)}</h2>
          <p style="margin:0;color:var(--muted);">${escapeHtml(p.description)}</p>
        </div>
        <button class="btn btn-outline btn-sm" type="button" id="closePathPanel">Close</button>
      </div>
      <div class="module-list">
        ${p.modules.map((m, idx) => `
          <div class="module-row ${m.completed ? "completed" : ""}">
            <span class="module-step">${m.completed ? "✓" : idx + 1}</span>
            <div class="module-info">
              <h4>${escapeHtml(m.title)}</h4>
              <p>${escapeHtml(m.type)} · ${m.duration_mins} min · ${escapeHtml(m.difficulty)}</p>
            </div>
            <div class="card-actions">
              <button class="btn btn-outline btn-sm" type="button" data-action="open" data-id="${escapeHtml(m.id)}">Study notes</button>
              <button class="btn ${m.completed ? "btn-teal" : "btn-primary"} btn-sm" type="button" data-action="complete" data-id="${escapeHtml(m.id)}">
                ${m.completed ? "Completed" : "Mark done"}
              </button>
            </div>
          </div>
        `).join("")}
      </div>
    `;
    $("#closePathPanel").addEventListener("click", () => {
      state.activePathId = null;
      panel.hidden = true;
    });
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    panel.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function loadLibrary() {
  const params = new URLSearchParams();
  const q = $("#searchInput").value.trim();
  const subject = $("#subjectFilter").value;
  const type = $("#typeFilter").value;
  const difficulty = $("#difficultyFilter").value;
  if (q) params.set("q", q);
  if (subject !== "All") params.set("subject", subject);
  if (type !== "All") params.set("type", type);
  if (difficulty !== "All") params.set("difficulty", difficulty);
  if (state.bookmarkedOnly) params.set("bookmarked", "1");

  try {
    const items = await api(`/api/resources?${params.toString()}`);
    state.resources = items;
    $("#libraryCount").textContent = `Showing ${items.length} free study resource${items.length === 1 ? "" : "s"}`;
    $("#resourcesGrid").innerHTML = items.length
      ? items.map((r) => resourceCardHtml(r)).join("")
      : `<div class="empty-state" style="grid-column:1/-1;"><h3>No resources match your filters</h3><p>Try clearing a filter or contribute a free guide for the community.</p></div>`;
  } catch (err) {
    $("#resourcesGrid").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function openResourceModal(resourceId) {
  try {
    const r = await api(`/api/resources/${encodeURIComponent(resourceId)}`);
    const canDelete = state.user && (state.user.id === r.author_id || state.user.role === "educator");
    $("#resourceModalBody").innerHTML = `
      <div class="chip-row" style="margin-bottom:12px;">
        <span class="chip chip-crimson">${escapeHtml(r.subject)}</span>
        <span class="chip">${escapeHtml(r.type)}</span>
        <span class="chip ${difficultyChip(r.difficulty)}">${escapeHtml(r.difficulty)}</span>
        <span class="chip">${r.duration_mins} min</span>
      </div>
      <h2 id="resourceModalTitle">${escapeHtml(r.title)}</h2>
      <p style="margin:0 0 8px;color:var(--muted);">${escapeHtml(r.summary)}</p>
      <p style="margin:0;font-size:12.5px;color:var(--muted);">Contributed by <strong>${escapeHtml(r.author_name)}</strong> · ${formatDate(r.created_at)}</p>
      ${r.content ? `<div class="notes-box">${escapeHtml(r.content)}</div>` : ""}
      <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:18px;">
        <button class="btn ${r.completed ? "btn-teal" : "btn-primary"} btn-sm" type="button" id="modalCompleteBtn">
          ${r.completed ? "✓ Completed" : "Mark as completed"}
        </button>
        <button class="btn btn-outline btn-sm" type="button" id="modalBookmarkBtn">
          ${r.bookmarked ? "★ Saved" : "☆ Bookmark"}
        </button>
        ${r.url ? `<a class="btn btn-dark btn-sm" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Open external guide ↗</a>` : ""}
        ${r.quizId ? `<button class="btn btn-outline btn-sm" type="button" id="modalQuizBtn">Take related quiz</button>` : ""}
        ${canDelete ? `<button class="btn btn-danger btn-sm" type="button" id="modalDeleteBtn">Delete</button>` : ""}
      </div>
    `;
    openModal("resourceModal");

    $("#modalCompleteBtn").addEventListener("click", async () => {
      await toggleResourceAction(r.id, "complete");
      await openResourceModal(r.id);
    });
    $("#modalBookmarkBtn").addEventListener("click", async () => {
      await toggleResourceAction(r.id, "bookmark");
      await openResourceModal(r.id);
    });
    if ($("#modalQuizBtn")) {
      $("#modalQuizBtn").addEventListener("click", () => {
        closeModal($("#resourceModal"));
        startQuiz(r.quizId);
      });
    }
    if ($("#modalDeleteBtn")) {
      $("#modalDeleteBtn").addEventListener("click", async () => {
        if (!confirm("Delete this study resource?")) return;
        await api(`/api/resources/${encodeURIComponent(r.id)}`, { method: "DELETE" });
        closeModal($("#resourceModal"));
        showToast("Resource deleted.");
        await refreshCurrentView();
      });
    }
  } catch (err) {
    showToast(err.message);
  }
}

async function toggleResourceAction(id, action) {
  if (!requireAuth(`Log in to ${action === "complete" ? "track progress" : action === "bookmark" ? "save bookmarks" : "upvote resources"}.`)) return;
  try {
    const result = await api(`/api/resources/${encodeURIComponent(id)}/${action}`, { method: "POST" });
    if (action === "complete") showToast(result.completed ? "Marked complete! Great progress." : "Removed from completed.");
    if (action === "bookmark") showToast(result.bookmarked ? "Saved to your study list." : "Removed from saved.");
    if (action === "upvote") showToast(result.upvoted ? "Marked helpful!" : "Upvote removed.");
    await refreshCurrentView();
  } catch (err) {
    showToast(err.message);
  }
}

async function loadQuizzes() {
  try {
    const quizzes = await api("/api/quizzes");
    state.quizzes = quizzes;
    $("#quizzesGrid").innerHTML = quizzes.map((q) => `
      <article class="quiz-card">
        <div class="chip-row">
          <span class="chip chip-crimson">${escapeHtml(q.subject)}</span>
          <span class="chip ${difficultyChip(q.difficulty)}">${escapeHtml(q.difficulty)}</span>
          <span class="chip">${q.questionCount} questions</span>
        </div>
        <h3>${escapeHtml(q.title)}</h3>
        <p>${escapeHtml(q.description)}</p>
        <div class="card-footer">
          <span>${q.bestScore !== null ? `Best score: <strong>${q.bestScore}%</strong> (${q.attempts}x)` : "Not attempted yet"}</span>
          <button class="btn btn-primary btn-sm" type="button" data-start-quiz="${escapeHtml(q.id)}">Start quiz</button>
        </div>
      </article>
    `).join("");
  } catch (err) {
    $("#quizzesGrid").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function startQuiz(quizId) {
  try {
    const quiz = await api(`/api/quizzes/${encodeURIComponent(quizId)}`);
    state.activeQuiz = quiz;
    $("#quizModalBody").innerHTML = `
      <span class="eyebrow">${escapeHtml(quiz.subject)} · ${escapeHtml(quiz.difficulty)}</span>
      <h2 id="quizModalTitle">${escapeHtml(quiz.title)}</h2>
      <p style="margin:0 0 18px;color:var(--muted);">${escapeHtml(quiz.description)}</p>
      <form id="quizRunnerForm">
        ${quiz.questions.map((q, idx) => `
          <div class="quiz-question">
            <h4>${idx + 1}. ${escapeHtml(q.question)}</h4>
            ${q.options.map((opt, optIdx) => `
              <label class="quiz-option">
                <input type="radio" name="q-${idx}" value="${optIdx}" required>
                <span>${escapeHtml(opt)}</span>
              </label>
            `).join("")}
          </div>
        `).join("")}
        <button class="btn btn-primary btn-full" type="submit">Submit answers</button>
      </form>
    `;
    openModal("quizModal");

    $("#quizRunnerForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const answers = quiz.questions.map((_, idx) => Number(fd.get(`q-${idx}`)));
      const result = await api(`/api/quizzes/${encodeURIComponent(quiz.id)}/attempt`, {
        method: "POST",
        body: JSON.stringify({ answers })
      });
      const good = result.percentage >= 75;
      $("#quizModalBody").innerHTML = `
        <span class="eyebrow">Quiz results</span>
        <h2 id="quizModalTitle">${escapeHtml(result.title)}</h2>
        <div class="quiz-result-banner ${good ? "" : "needs-review"}">
          <div>
            <strong style="font-size:22px;">${result.score} / ${result.total} (${result.percentage}%)</strong>
            <div style="font-size:13px;color:var(--muted);">
              ${good ? "Strong mastery! Keep up the momentum." : "Review the explanations below to strengthen this topic."}
              ${result.saved ? " · Saved to your dashboard." : " · Log in to save future attempts."}
            </div>
          </div>
          <button class="btn btn-outline btn-sm" type="button" id="retakeQuizBtn">Retake</button>
        </div>
        ${result.review.map((item, idx) => `
          <div class="review-item ${item.correct ? "ok" : "bad"}">
            <strong>${idx + 1}. ${escapeHtml(item.question)} — ${item.correct ? "Correct" : "Needs review"}</strong>
            <p>${escapeHtml(item.explanation)}</p>
          </div>
        `).join("")}
      `;
      $("#retakeQuizBtn").addEventListener("click", () => startQuiz(quiz.id));
      if (state.view === "quizzes" || state.view === "dashboard") await refreshCurrentView();
    });
  } catch (err) {
    showToast(err.message);
  }
}

async function loadRequests() {
  try {
    const list = await api("/api/requests");
    state.requests = list;
    $("#requestsList").innerHTML = list.length
      ? list.map((req) => {
          const canToggle = state.user && (state.user.role === "educator" || state.user.id === req.user_id);
          return `
            <article class="request-card">
              <button class="vote-box ${req.voted ? "voted" : ""}" type="button" data-vote-req="${escapeHtml(req.id)}" aria-label="Upvote topic">
                ▲ ${Number(req.votes)}
                <small>votes</small>
              </button>
              <div class="request-body">
                <h3>${escapeHtml(req.title)}</h3>
                <p>${escapeHtml(req.details)}</p>
                <div class="request-meta">
                  <span class="chip chip-crimson">${escapeHtml(req.subject)}</span>
                  <span class="chip ${req.status === "fulfilled" ? "chip-teal" : "chip-amber"}">${req.status === "fulfilled" ? "Fulfilled" : "Open"}</span>
                  <span>Requested by ${escapeHtml(req.user_name)} · ${formatDate(req.created_at)}</span>
                </div>
              </div>
              <div>
                ${canToggle ? `<button class="btn btn-outline btn-sm" type="button" data-status-req="${escapeHtml(req.id)}">${req.status === "open" ? "Mark fulfilled" : "Reopen"}</button>` : ""}
              </div>
            </article>
          `;
        }).join("")
      : `<div class="empty-state"><h3>No topic requests yet</h3><p>Be the first learner to ask for a missing study guide.</p></div>`;
  } catch (err) {
    $("#requestsList").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function loadDashboard() {
  const container = $("#dashboardContent");
  if (!state.user) {
    container.innerHTML = `
      <div class="page-head">
        <span class="eyebrow">Personal learning hub</span>
        <h1>Your Progress Dashboard</h1>
      </div>
      <div class="empty-state">
        <h3>Sign in to unlock progress tracking</h3>
        <p>Track completed modules, bookmarked study guides, quiz scores, and smart recommendations tailored to your weak areas.</p>
        <div style="margin-top:18px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <button class="btn btn-primary" type="button" id="dashLoginBtn">Log in (or try Demo)</button>
          <button class="btn btn-outline" type="button" id="dashRegisterBtn">Create free account</button>
        </div>
      </div>
    `;
    $("#dashLoginBtn").addEventListener("click", () => openAuthModal("login"));
    $("#dashRegisterBtn").addEventListener("click", () => openAuthModal("register"));
    return;
  }

  try {
    const data = await api("/api/dashboard");
    const u = data.stats.userStats;
    container.innerHTML = `
      <div class="page-head split-head">
        <div>
          <span class="eyebrow">${escapeHtml(data.user.role === "educator" ? "Educator Workspace" : "Student Workspace")}</span>
          <h1>Welcome back, ${escapeHtml(data.user.name.split(" ")[0])}</h1>
          <p>${escapeHtml(data.user.bio || "Keep building steady, structured progress across open-access subjects.")}</p>
        </div>
        <button class="btn btn-primary btn-sm" type="button" id="dashPublishBtn">+ Contribute resource</button>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><small>Completed</small><strong>${u.completedResources}</strong><span>of ${data.stats.totalResources} resources</span></div>
        <div class="kpi-card"><small>Saved List</small><strong>${u.bookmarkedResources}</strong><span>bookmarked guides</span></div>
        <div class="kpi-card"><small>Avg Quiz Score</small><strong>${u.quizAttempts ? `${u.avgQuizScore}%` : "—"}</strong><span>${u.quizAttempts} attempt${u.quizAttempts === 1 ? "" : "s"}</span></div>
        <div class="kpi-card"><small>Community</small><strong>${data.stats.totalCompletions}</strong><span>total modules completed</span></div>
      </div>

      <div class="dash-grid">
        <div class="panel">
          <h3>Progress by Subject</h3>
          ${data.subjectBreakdown.map((row) => `
            <div class="subject-row">
              <div class="progress-head"><span><strong>${escapeHtml(row.subject)}</strong></span><span>${row.completed}/${row.total} (${row.percent}%)</span></div>
              <div class="progress-track"><div class="progress-fill ${row.percent === 100 ? "teal" : ""}" style="width:${row.percent}%"></div></div>
            </div>
          `).join("")}
        </div>

        <div class="panel">
          <h3>Recent Quiz Attempts</h3>
          ${data.recentAttempts.length ? `
            <table class="simple-table">
              <thead><tr><th>Quiz</th><th>Score</th><th>Date</th></tr></thead>
              <tbody>
                ${data.recentAttempts.map((a) => `
                  <tr>
                    <td><strong>${escapeHtml(a.title)}</strong></td>
                    <td><span class="chip ${a.percentage >= 75 ? "chip-teal" : "chip-amber"}">${a.score}/${a.total} (${a.percentage}%)</span></td>
                    <td>${formatDate(a.attempted_at)}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          ` : `<p style="color:var(--muted);font-size:14px;">No quiz attempts yet. Try a quick check-in from the Quizzes tab!</p>`}
        </div>
      </div>

      <div class="panel" style="margin-bottom:20px;">
        <h3>Recommended For You</h3>
        <div class="cards-grid cols-3">
          ${data.recommendations.map(({ resource, reason }) => resourceCardHtml(resource, reason)).join("")}
        </div>
      </div>

      <div class="panel">
        <h3>Bookmarked Study Guides (${data.bookmarked.length})</h3>
        ${data.bookmarked.length ? `
          <div class="cards-grid cols-3">
            ${data.bookmarked.map((r) => resourceCardHtml(r)).join("")}
          </div>
        ` : `<p style="color:var(--muted);font-size:14px;">Bookmark any resource in the Library to build your personal revision list.</p>`}
      </div>
    `;
    $("#dashPublishBtn").addEventListener("click", openPublishFlow);
  } catch (err) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function openPublishFlow() {
  if (!requireAuth("Log in to contribute a free study resource.")) return;
  if (!state.paths.length) {
    state.paths = await api("/api/paths").catch(() => []);
  }
  $("#publishPathSelect").innerHTML = `<option value="">Standalone resource</option>` +
    state.paths.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title)}</option>`).join("");
  $("#publishError").textContent = "";
  openModal("publishModal");
}

function wireEvents() {
  // Navigation
  document.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-nav]");
    if (nav) {
      e.preventDefault();
      switchView(nav.dataset.nav);
      return;
    }

    const closeBtn = e.target.closest("[data-close]");
    if (closeBtn) {
      closeModal(closeBtn.closest(".modal-backdrop"));
      return;
    }

    const pathBtn = e.target.closest("[data-open-path]");
    if (pathBtn) {
      openPathDetail(pathBtn.dataset.openPath);
      return;
    }

    const actionBtn = e.target.closest("[data-action]");
    if (actionBtn) {
      const { action, id } = actionBtn.dataset;
      if (action === "open") openResourceModal(id);
      else toggleResourceAction(id, action);
      return;
    }

    const quizBtn = e.target.closest("[data-start-quiz]");
    if (quizBtn) {
      startQuiz(quizBtn.dataset.startQuiz);
      return;
    }

    const voteReq = e.target.closest("[data-vote-req]");
    if (voteReq) {
      if (!requireAuth("Log in to upvote topic requests.")) return;
      api(`/api/requests/${encodeURIComponent(voteReq.dataset.voteReq)}/vote`, { method: "POST" })
        .then(() => loadRequests())
        .catch((err) => showToast(err.message));
      return;
    }

    const statusReq = e.target.closest("[data-status-req]");
    if (statusReq) {
      api(`/api/requests/${encodeURIComponent(statusReq.dataset.statusReq)}/status`, { method: "PATCH" })
        .then((res) => {
          showToast(`Request marked ${res.status}.`);
          loadRequests();
        })
        .catch((err) => showToast(err.message));
    }
  });

  // Backdrop click & Escape key
  $$(".modal-backdrop").forEach((b) => {
    b.addEventListener("click", (e) => { if (e.target === b) closeModal(b); });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") $$(".modal-backdrop:not([hidden])").forEach(closeModal);
  });

  // Mobile menu
  $("#menuToggle").addEventListener("click", () => {
    const open = $("#navLinks").classList.toggle("open");
    $("#menuToggle").setAttribute("aria-expanded", String(open));
  });

  // Auth modal controls
  $("#authToggleBtn").addEventListener("click", () => {
    openAuthModal(state.authMode === "login" ? "register" : "login");
  });
  $("#fillStudentBtn").addEventListener("click", () => {
    $("#authForm").email.value = "ananya@edubridge.org";
    $("#authForm").password.value = "Student@123";
  });
  $("#fillEducatorBtn").addEventListener("click", () => {
    $("#authForm").email.value = "prof.mehta@edubridge.org";
    $("#authForm").password.value = "Educator@123";
  });
  $("#authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    $("#authError").textContent = "";
    try {
      const endpoint = state.authMode === "login" ? "/api/auth/login" : "/api/auth/register";
      const data = await api(endpoint, { method: "POST", body: JSON.stringify(values) });
      state.user = data.user;
      renderNavAuth();
      closeModal($("#authModal"));
      e.currentTarget.reset();
      showToast(`Welcome, ${data.user.name}!`);
      await refreshCurrentView();
    } catch (err) {
      $("#authError").textContent = err.message;
    }
  });

  // Library filters
  let searchTimer;
  $("#searchInput").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadLibrary, 180);
  });
  ["#subjectFilter", "#typeFilter", "#difficultyFilter"].forEach((sel) => {
    $(sel).addEventListener("change", loadLibrary);
  });
  $("#bookmarkFilterBtn").addEventListener("click", () => {
    if (!state.bookmarkedOnly && !requireAuth("Log in to filter your bookmarked guides.")) return;
    state.bookmarkedOnly = !state.bookmarkedOnly;
    $("#bookmarkFilterBtn").setAttribute("aria-pressed", String(state.bookmarkedOnly));
    loadLibrary();
  });

  // Publish modal
  $("#openPublishBtn").addEventListener("click", openPublishFlow);
  $("#publishForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    values.duration_mins = Number(values.duration_mins);
    $("#publishError").textContent = "";
    try {
      await api("/api/resources", { method: "POST", body: JSON.stringify(values) });
      closeModal($("#publishModal"));
      e.currentTarget.reset();
      showToast("Study resource published!");
      await refreshCurrentView();
    } catch (err) {
      $("#publishError").textContent = err.message;
    }
  });

  // Request modal
  $("#openRequestBtn").addEventListener("click", () => {
    if (!requireAuth("Log in to submit a topic request.")) return;
    $("#requestError").textContent = "";
    openModal("requestModal");
  });
  $("#requestForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    $("#requestError").textContent = "";
    try {
      await api("/api/requests", { method: "POST", body: JSON.stringify(values) });
      closeModal($("#requestModal"));
      e.currentTarget.reset();
      showToast("Topic request posted!");
      await loadRequests();
    } catch (err) {
      $("#requestError").textContent = err.message;
    }
  });
}

async function init() {
  wireEvents();
  try {
    const me = await api("/api/auth/me");
    state.user = me.user || null;
  } catch {
    state.user = null;
  }
  renderNavAuth();
  const initialHash = location.hash.replace("#", "").trim() || "home";
  switchView(initialHash, false);
}

init();
