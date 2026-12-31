const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const dataDir = path.join(__dirname, "data");
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = process.env.EDUBRIDGE_DB || path.join(dataDir, "edubridge.db");
const db = new DatabaseSync(dbPath);

db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, salt, storedHash) {
  const candidate = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(storedHash, "hex");
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('student', 'educator')),
      bio TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS learning_paths (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      subject TEXT NOT NULL,
      difficulty TEXT NOT NULL CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced')),
      estimated_hours INTEGER NOT NULL,
      description TEXT NOT NULL,
      color TEXT NOT NULL,
      icon TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS resources (
      id TEXT PRIMARY KEY,
      path_id TEXT REFERENCES learning_paths(id) ON DELETE SET NULL,
      step_order INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      subject TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('Guide', 'Notes', 'Video', 'Practice', 'Interactive')),
      difficulty TEXT NOT NULL CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced')),
      duration_mins INTEGER NOT NULL DEFAULT 25,
      url TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_resources_subject ON resources(subject);
    CREATE INDEX IF NOT EXISTS idx_resources_path ON resources(path_id, step_order);

    CREATE TABLE IF NOT EXISTS progress (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      completed_at TEXT NOT NULL,
      PRIMARY KEY (user_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS upvotes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS quizzes (
      id TEXT PRIMARY KEY,
      resource_id TEXT REFERENCES resources(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      subject TEXT NOT NULL,
      difficulty TEXT NOT NULL CHECK (difficulty IN ('Beginner', 'Intermediate', 'Advanced')),
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quiz_questions (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct_index INTEGER NOT NULL,
      explanation TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      score INTEGER NOT NULL,
      total INTEGER NOT NULL,
      percentage INTEGER NOT NULL,
      answers_json TEXT NOT NULL,
      attempted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS resource_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      user_name TEXT NOT NULL,
      title TEXT NOT NULL,
      subject TEXT NOT NULL,
      details TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fulfilled')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS request_votes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL REFERENCES resource_requests(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, request_id)
    );
  `);
}

function seedDatabase() {
  const count = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  if (count > 0) return;

  const now = new Date().toISOString();
  const studentCreds = hashPassword("Student@123");
  const educatorCreds = hashPassword("Educator@123");
  const learner2Creds = hashPassword("Learner@123");

  const insertUser = db.prepare(`
    INSERT INTO users (id, name, email, password_hash, salt, role, bio, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertUser.run(
    "u-educator-1",
    "Prof. Arjun Mehta",
    "prof.mehta@edubridge.org",
    educatorCreds.hash,
    educatorCreds.salt,
    "educator",
    "Computer Science educator curating open-access fundamentals for first-generation learners.",
    "2026-11-10T08:00:00.000Z"
  );
  insertUser.run(
    "u-student-1",
    "Ananya Verma",
    "ananya@edubridge.org",
    studentCreds.hash,
    studentCreds.salt,
    "student",
    "Second-year undergraduate building full-stack engineering skills.",
    "2026-11-18T10:30:00.000Z"
  );
  insertUser.run(
    "u-student-2",
    "Rohan Kulkarni",
    "rohan@edubridge.org",
    learner2Creds.hash,
    learner2Creds.salt,
    "student",
    "Self-taught learner preparing for software internships from a tier-3 town.",
    "2026-12-01T14:15:00.000Z"
  );

  const insertPath = db.prepare(`
    INSERT INTO learning_paths (id, slug, title, subject, difficulty, estimated_hours, description, color, icon, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const paths = [
    [
      "path-web",
      "full-stack-web",
      "Full-Stack Web Foundations",
      "Web Development",
      "Beginner",
      14,
      "Go from semantic HTML and responsive CSS to REST APIs, databases, and deploying accessible web applications.",
      "#c5192d",
      "W",
      "2026-11-12T09:00:00.000Z"
    ],
    [
      "path-dsa",
      "dsa-essentials",
      "Data Structures & Algorithms",
      "Computer Science",
      "Intermediate",
      18,
      "Master arrays, hash maps, trees, graphs, and complexity analysis with clear worked examples.",
      "#0f766e",
      "D",
      "2026-11-15T09:00:00.000Z"
    ],
    [
      "path-math",
      "applied-math",
      "Applied Mathematics & Logic",
      "Mathematics",
      "Beginner",
      10,
      "Build rock-solid intuition in discrete math, probability, and linear algebra for science and computing.",
      "#b45309",
      "M",
      "2026-11-20T09:00:00.000Z"
    ],
    [
      "path-digital",
      "digital-literacy",
      "Digital Literacy & Open Tech",
      "Digital Skills",
      "Beginner",
      8,
      "Practical guides on Git, online research, cybersecurity hygiene, and collaborative open-source learning.",
      "#1d4ed8",
      "O",
      "2026-11-25T09:00:00.000Z"
    ]
  ];
  for (const p of paths) insertPath.run(...p);

  const insertResource = db.prepare(`
    INSERT INTO resources (id, path_id, step_order, title, subject, type, difficulty, duration_mins, url, summary, content, author_id, author_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const resources = [
    [
      "res-html-1", "path-web", 1,
      "Semantic HTML5 & Accessibility Guide",
      "Web Development", "Guide", "Beginner", 30,
      "https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Structuring_content",
      "Structure pages with landmarks, headings, forms, and ARIA so every learner — including screen-reader users — can navigate clearly.",
      "Key Concepts:\n1. Use semantic landmarks: <header>, <nav>, <main>, <article>, and <footer> instead of generic <div> wrappers.\n2. Maintain a single logical <h1> per page and never skip heading levels.\n3. Always pair form inputs with explicit <label> elements using matching for/id attributes.\n4. Provide concise, meaningful alt text for informative images and empty alt=\"\" for decorative visuals.\n\nMini Exercise:\nAudit one webpage with keyboard navigation (Tab/Shift+Tab) and confirm every button and link shows a visible focus ring.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-12T10:00:00.000Z"
    ],
    [
      "res-css-2", "path-web", 2,
      "Responsive Layouts with Flexbox & Grid",
      "Web Development", "Interactive", "Beginner", 45,
      "https://web.dev/learn/css/grid",
      "Design clean mobile-first interfaces using CSS Grid for two-dimensional page frames and Flexbox for component alignment.",
      "Key Concepts:\n1. Start with single-column mobile styles, then layer @media (min-width: ...) breakpoints.\n2. Use CSS custom properties (:root) for consistent spacing, color tokens, and typography.\n3. Apply repeat(auto-fit, minmax(260px, 1fr)) for fluid card grids without brittle media queries.\n4. Respect user motion preferences with @media (prefers-reduced-motion: reduce).\n\nPractice Task:\nBuild a 3-column resource card grid that gracefully collapses to 2 columns on tablets and 1 column on phones.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-13T10:00:00.000Z"
    ],
    [
      "res-js-3", "path-web", 3,
      "Modern JavaScript & Async Fetch",
      "Web Development", "Notes", "Intermediate", 50,
      "https://javascript.info/async-await",
      "Understand promises, async/await, DOM event delegation, and graceful error handling when consuming REST APIs.",
      "Key Concepts:\n1. Prefer const by default and let only when reassigning.\n2. Always check response.ok after fetch() because HTTP 4xx/5xx responses do not automatically reject.\n3. Escape dynamic HTML text before injecting into the DOM to prevent Cross-Site Scripting (XSS).\n4. Use event delegation on parent containers for lists that re-render frequently.\n\nChecklist:\nHandle loading, empty, success, and error states on every API-driven screen.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-14T10:00:00.000Z"
    ],
    [
      "res-api-4", "path-web", 4,
      "Building Secure REST APIs with Node.js",
      "Web Development", "Guide", "Intermediate", 60,
      "https://nodejs.org/en/learn",
      "Design predictable REST endpoints with input validation, salted password hashing, and parameterized SQL queries.",
      "Key Concepts:\n1. Return accurate HTTP status codes: 200 OK, 201 Created, 400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found, 409 Conflict.\n2. Hash passwords with scrypt/argon2 and a unique per-user random salt.\n3. Never concatenate user input into SQL strings — always use prepared statements with ? placeholders.\n4. Keep session tokens in HttpOnly cookies with SameSite=Lax to defend against XSS token theft.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-15T10:00:00.000Z"
    ],
    [
      "res-dsa-1", "path-dsa", 1,
      "Big-O Notation & Complexity Analysis",
      "Computer Science", "Notes", "Beginner", 25,
      "https://www.bigocheatsheet.com/",
      "Measure how algorithm runtime and memory grow with input size using practical comparisons from O(1) to O(n^2).",
      "Common Growth Rates:\n- O(1): Constant time — hash map lookup, array indexing.\n- O(log n): Logarithmic — binary search on a sorted array.\n- O(n): Linear — single pass over an array.\n- O(n log n): Linearithmic — merge sort, efficient sorting.\n- O(n^2): Quadratic — nested loops comparing every pair.\n\nRule of Thumb:\nFor n = 100,000, an O(n^2) loop performs 10 billion steps, while O(n log n) takes ~1.6 million steps.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-16T10:00:00.000Z"
    ],
    [
      "res-dsa-2", "path-dsa", 2,
      "Hash Maps & Two-Pointer Patterns",
      "Computer Science", "Practice", "Intermediate", 45,
      "https://leetcode.com/explore/",
      "Turn slow O(n^2) array problems into crisp O(n) solutions using frequency maps, sliding windows, and converging pointers.",
      "Pattern Summary:\n1. Frequency Map: Count occurrences in one pass (anagrams, duplicates, majority element).\n2. Two-Sum Lookup: Store seen values -> index; check if (target - num) already exists.\n3. Sliding Window: Expand right pointer to include elements; shrink left pointer when constraint breaks.\n4. Opposite Pointers: Ideal on sorted arrays (pair sum, container area, palindrome checks).",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-17T10:00:00.000Z"
    ],
    [
      "res-dsa-3", "path-dsa", 3,
      "Trees, BFS & DFS Traversal Workbook",
      "Computer Science", "Video", "Intermediate", 55,
      "https://visualgo.net/en/bst",
      "Visualize Breadth-First Search with queues and Depth-First Search with recursion or stacks across binary trees and graphs.",
      "When to Use Which:\n- BFS (Queue): Finding shortest path in unweighted graphs or level-order tree traversal.\n- DFS (Stack/Recursion): Exploring full paths, cycle detection, topological sorting, and connected components.\n- Remember to track a visited set on graphs so cycles never cause infinite loops.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-18T10:00:00.000Z"
    ],
    [
      "res-math-1", "path-math", 1,
      "Discrete Math: Sets, Logic & Proofs",
      "Mathematics", "Guide", "Beginner", 35,
      "https://www.khanacademy.org/computing/computer-science",
      "Strengthen analytical reasoning with truth tables, De Morgan's laws, set operations, and mathematical induction.",
      "Essential Laws:\n- De Morgan's Laws: !(A && B) === (!A || !B) and !(A || B) === (!A && !B).\n- Implication: A -> B is logically equivalent to !A || B.\n- Proof by Induction: (1) Prove the base case n=0 or n=1, (2) Assume it holds for k, (3) Prove it holds for k+1.\n\nDirect CS Tie-In:\nSimplifying boolean logic reduces branching bugs in conditionals and database WHERE clauses.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-21T10:00:00.000Z"
    ],
    [
      "res-math-2", "path-math", 2,
      "Probability Essentials for Data & AI",
      "Mathematics", "Interactive", "Intermediate", 40,
      "https://seeing-theory.brown.edu/",
      "Understand conditional probability, Bayes' theorem, expected value, and distributions using intuitive real-world examples.",
      "Core Formulas:\n- Conditional Probability: P(A | B) = P(A and B) / P(B).\n- Bayes' Theorem: P(A | B) = [P(B | A) * P(A)] / P(B).\n- Expected Value: E[X] = sum of x * P(x).\n\nReal-World Check:\nAlways compare false positive rates against the base rate before trusting a rare-event test result.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-22T10:00:00.000Z"
    ],
    [
      "res-git-1", "path-digital", 1,
      "Git & GitHub Collaboration Handbook",
      "Digital Skills", "Guide", "Beginner", 30,
      "https://git-scm.com/book/en/v2",
      "Learn commits, branches, pull requests, and clean README writing to publish open-source projects with confidence.",
      "Daily Workflow:\n1. git status — inspect working tree changes.\n2. git checkout -b feature/name — isolate each change on its own branch.\n3. git add -p & git commit -m \"Add bookmark API\" — write clear, atomic commits.\n4. Never commit secrets, passwords, API keys, or local database files (use .gitignore).\n5. Open a Pull Request describing why the change matters and how you tested it.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-26T10:00:00.000Z"
    ],
    [
      "res-sec-2", "path-digital", 2,
      "Online Safety & Cybersecurity Hygiene",
      "Digital Skills", "Notes", "Beginner", 20,
      "https://www.cisa.gov/secure-our-world",
      "Protect student accounts and community platforms with password managers, multi-factor authentication, and phishing awareness.",
      "Five Quick Habits:\n1. Use unique, long passphrases for every account via a password manager.\n2. Enable authenticator-based MFA on email and GitHub.\n3. Inspect sender domains and URLs before signing in or downloading attachments.\n4. Keep browsers, Node.js, and operating systems patched.\n5. Back up coursework using both local copies and version control.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-11-27T10:00:00.000Z"
    ],
    [
      "res-sql-bonus", "path-dsa", 4,
      "SQL Joins, Indexing & Query Practice",
      "Computer Science", "Practice", "Intermediate", 40,
      "https://sqlbolt.com/",
      "Write confident SELECT, JOIN, GROUP BY, and indexing queries to power reliable full-stack applications.",
      "Key Concepts:\n- INNER JOIN returns rows matching in both tables; LEFT JOIN preserves unmatched rows from the left table.\n- Always index foreign keys and frequently filtered columns (e.g., subject, email).\n- Use EXPLAIN QUERY PLAN to confirm SQLite uses an index instead of a full table scan.",
      "u-educator-1", "Prof. Arjun Mehta", "2026-12-03T10:00:00.000Z"
    ]
  ];
  for (const r of resources) insertResource.run(...r);

  // Seed starter progress, bookmarks, upvotes for demo student
  const insertProgress = db.prepare("INSERT INTO progress (user_id, resource_id, completed_at) VALUES (?, ?, ?)");
  insertProgress.run("u-student-1", "res-html-1", "2026-12-20T11:00:00.000Z");
  insertProgress.run("u-student-1", "res-css-2", "2026-12-24T15:30:00.000Z");
  insertProgress.run("u-student-1", "res-dsa-1", "2026-12-27T18:10:00.000Z");
  insertProgress.run("u-student-1", "res-git-1", "2026-12-28T09:40:00.000Z");
  insertProgress.run("u-student-2", "res-html-1", "2026-12-25T10:00:00.000Z");
  insertProgress.run("u-student-2", "res-math-1", "2026-12-26T16:20:00.000Z");

  const insertBookmark = db.prepare("INSERT INTO bookmarks (user_id, resource_id, created_at) VALUES (?, ?, ?)");
  insertBookmark.run("u-student-1", "res-js-3", "2026-12-28T12:00:00.000Z");
  insertBookmark.run("u-student-1", "res-dsa-2", "2026-12-29T08:00:00.000Z");

  const insertUpvote = db.prepare("INSERT INTO upvotes (user_id, resource_id, created_at) VALUES (?, ?, ?)");
  insertUpvote.run("u-student-1", "res-html-1", now);
  insertUpvote.run("u-student-1", "res-dsa-1", now);
  insertUpvote.run("u-student-2", "res-html-1", now);
  insertUpvote.run("u-student-2", "res-css-2", now);
  insertUpvote.run("u-educator-1", "res-api-4", now);

  // Seed quizzes
  const insertQuiz = db.prepare(`
    INSERT INTO quizzes (id, resource_id, title, subject, difficulty, description, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  insertQuiz.run(
    "quiz-web", "res-html-1",
    "Web Foundations Check-In",
    "Web Development", "Beginner",
    "Test your understanding of semantic HTML, responsive CSS Grid, Fetch error handling, and REST status codes.",
    "2026-11-15T10:00:00.000Z"
  );
  insertQuiz.run(
    "quiz-dsa", "res-dsa-1",
    "Complexity & Problem-Solving Quiz",
    "Computer Science", "Intermediate",
    "Assess your grasp of Big-O complexity, hash maps, queues vs stacks, and graph traversal patterns.",
    "2026-11-18T10:00:00.000Z"
  );
  insertQuiz.run(
    "quiz-math", "res-math-1",
    "Logic & Probability Quick Quiz",
    "Mathematics", "Beginner",
    "Practice De Morgan's laws, conditional probability, and foundational proof reasoning.",
    "2026-11-23T10:00:00.000Z"
  );

  const insertQuestion = db.prepare(`
    INSERT INTO quiz_questions (id, quiz_id, question, options_json, correct_index, explanation, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const questions = [
    ["q-w1", "quiz-web", "Which HTML element best wraps the primary unique content of a webpage?", JSON.stringify(["<div class='main'>", "<main>", "<section>", "<aside>"]), 1, "<main> gives screen readers and assistive technologies a direct landmark to the page's core content.", 1],
    ["q-w2", "quiz-web", "Which CSS declaration creates a responsive grid that adapts columns automatically?", JSON.stringify(["display: flex; flex-wrap: nowrap;", "grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));", "position: sticky; top: 0;", "float: left; width: 33%;"]), 1, "repeat(auto-fit, minmax(...)) fits as many flexible columns as space allows without brittle breakpoints.", 2],
    ["q-w3", "quiz-web", "What happens when fetch() receives an HTTP 404 Not Found response?", JSON.stringify(["It throws a network error automatically", "It resolves with response.ok === false", "It retries the request 3 times", "It returns null"]), 1, "fetch() only rejects on network failures; HTTP 4xx/5xx responses resolve with response.ok set to false.", 3],
    ["q-w4", "quiz-web", "Which HTTP status code indicates a brand-new resource was successfully created?", JSON.stringify(["200 OK", "201 Created", "302 Found", "409 Conflict"]), 1, "201 Created signals that a POST request succeeded and created a new server resource.", 4],

    ["q-d1", "quiz-dsa", "What is the average time complexity of looking up a key in a hash map?", JSON.stringify(["O(1)", "O(log n)", "O(n)", "O(n log n)"]), 0, "Hash maps compute a bucket index directly from the key, giving constant O(1) average lookup.", 1],
    ["q-d2", "quiz-dsa", "Which data structure drives Breadth-First Search (BFS)?", JSON.stringify(["Stack", "Queue", "Binary Heap", "Linked List tail"]), 1, "BFS explores nodes level by level, which requires a First-In First-Out (FIFO) queue.", 2],
    ["q-d3", "quiz-dsa", "Which algorithm finds a target in a sorted array in O(log n) time?", JSON.stringify(["Linear search", "Binary search", "Bubble sort", "DFS"]), 1, "Binary search halves the remaining search space on every step.", 3],
    ["q-d4", "quiz-dsa", "Why do we maintain a visited set during graph traversal?", JSON.stringify(["To sort the output alphabetically", "To prevent infinite loops on cycles", "To reduce memory to O(1)", "To avoid recursion"]), 1, "Graphs can contain cycles; tracking visited nodes guarantees each node is processed once.", 4],

    ["q-m1", "quiz-math", "By De Morgan's Law, !(A && B) is logically equivalent to:", JSON.stringify(["!A && !B", "!A || !B", "A || !B", "!(A || B)"]), 1, "Negating an AND flips it to an OR of the negated statements: !A || !B.", 1],
    ["q-m2", "quiz-math", "If you flip two fair coins, what is the probability of getting at least one head?", JSON.stringify(["1/4", "1/2", "3/4", "1"]), 2, "The outcomes are HH, HT, TH, TT — three of the four contain at least one head.", 2],
    ["q-m3", "quiz-math", "In mathematical induction, after proving the base case, what is the next step?", JSON.stringify(["Test three random numbers", "Assume true for k and prove for k+1", "Negate the statement", "Check the limit as n approaches 0"]), 1, "The inductive step assumes P(k) holds and derives P(k+1), covering all subsequent integers.", 3]
  ];
  for (const q of questions) insertQuestion.run(...q);

  const insertAttempt = db.prepare(`
    INSERT INTO quiz_attempts (id, quiz_id, user_id, score, total, percentage, answers_json, attempted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertAttempt.run("att-seed-1", "quiz-web", "u-student-1", 4, 4, 100, JSON.stringify([1, 1, 1, 1]), "2026-12-26T14:20:00.000Z");
  insertAttempt.run("att-seed-2", "quiz-dsa", "u-student-1", 2, 4, 50, JSON.stringify([0, 0, 1, 2]), "2026-12-29T17:05:00.000Z");

  // Seed community resource requests
  const insertRequest = db.prepare(`
    INSERT INTO resource_requests (id, user_id, user_name, title, subject, details, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertRequest.run(
    "req-1", "u-student-2", "Rohan Kulkarni",
    "Beginner guide to Python for data analysis",
    "Computer Science",
    "Looking for structured notes covering pandas DataFrames, CSV cleaning, and plotting charts on low-spec laptops.",
    "open",
    "2026-12-27T09:15:00.000Z"
  );
  insertRequest.run(
    "req-2", "u-student-1", "Ananya Verma",
    "Practice worksheet on SQL window functions",
    "Computer Science",
    "Short worked examples for ROW_NUMBER, RANK, and running totals would help prepare for college lab exams.",
    "open",
    "2026-12-28T13:40:00.000Z"
  );
  insertRequest.run(
    "req-3", "u-student-2", "Rohan Kulkarni",
    "Resume & GitHub portfolio checklist for freshers",
    "Digital Skills",
    "A concise template showing how first-year students can showcase academic projects clearly.",
    "fulfilled",
    "2026-12-19T11:00:00.000Z"
  );

  const insertReqVote = db.prepare("INSERT INTO request_votes (user_id, request_id, created_at) VALUES (?, ?, ?)");
  insertReqVote.run("u-student-1", "req-1", now);
  insertReqVote.run("u-student-2", "req-1", now);
  insertReqVote.run("u-student-1", "req-2", now);
}

initSchema();
seedDatabase();

module.exports = { db, hashPassword, verifyPassword };
