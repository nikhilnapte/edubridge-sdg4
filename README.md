# EduBridge — UN SDG 4: Quality Education

**Live Demo:** https://edubridge-sdg4.onrender.com  
**GitHub Repository:** https://github.com/nikhilnapte/edubridge-sdg4

**EduBridge** is a full-stack web application built to advance **United Nations Sustainable Development Goal 4 (Quality Education)**. It transforms scattered free learning materials into structured learning paths, concise study guides, server-graded practice quizzes, personalized progress tracking, and a community topic request board.

---

## Key Features

- **Role-Based Authentication:** Secure registration and login for **Students** and **Educators**, using per-user salted `scrypt` password hashes and HMAC-SHA256 signed `HttpOnly` cookie sessions.
- **Structured Learning Paths:** Curated multi-module roadmaps (*Full-Stack Web Foundations*, *Data Structures & Algorithms*, *Applied Mathematics & Logic*, *Digital Literacy & Open Tech*) with live progress tracking.
- **Searchable Resource Library:** Browse free guides, notes, interactive tutorials, videos, and practice sets with live keyword search and filters (subject, format, difficulty, and bookmarked items).
- **Interactive Practice Quizzes:** Server-graded multiple-choice quizzes that never leak correct answers before submission, complete with instant feedback, detailed explanations, and persisted score history.
- **Personalized Dashboard & Recommendations:** Track completed resources, subject-wise progress bars, saved study lists, quiz history, and smart recommendations targeting weak quiz subjects.
- **Community Topic Request Board:** Students request missing study guides, upvote community priorities, and educators mark fulfilled requests.
- **Contribution Workflow:** Signed-in contributors can publish new free study resources (optionally attached to a learning path) and delete their own entries.

---

## Technology Stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML5, CSS3 (Grid, Flexbox, CSS Variables), Vanilla JavaScript (ES6+) |
| Backend | Node.js Built-in HTTP Server (`node:http`), `node:crypto` (`scrypt`, HMAC-SHA256) |
| Database | SQLite via Node.js Built-in `node:sqlite` (`DatabaseSync`, WAL mode, foreign keys) |
| Tooling | Zero external npm dependencies; native automated smoke tests & PDF report builder |

---

## Project Structure

```text
EduBridge/
├── server.js                  # REST API router, auth/session cookies, static file server
├── db.js                      # SQLite schema, indexes, password hashing, seed data
├── package.json               # Scripts (start, dev, test, seed:reset)
├── public/
│   ├── index.html             # Semantic multi-view SPA shell & accessible modals
│   ├── styles.css             # Responsive UN SDG 4 editorial design system
│   └── app.js                 # Client state, API client, XSS-safe DOM rendering
├── scripts/
│   └── smoke-test.js          # 13 end-to-end automated API & security tests
└── README.md
```

---

## Run Locally

**Requirements:** Node.js `>= 22.5.0` (tested on Node.js `v26.15.1`). Zero `npm install` required!

```bash
npm start
```

Run the command from the project root (the folder containing `package.json`) or open the live hosted app directly at **https://edubridge-sdg4.onrender.com/**. On Windows PowerShell, use `npm.cmd start` if script execution is disabled.

### Demo Accounts

| Role | Email | Password |
| --- | --- | --- |
| Student | `ananya@edubridge.org` | `Student@123` |
| Educator | `prof.mehta@edubridge.org` | `Educator@123` |

*(You can also click the **Student Demo** or **Educator Demo** buttons inside the Log In modal.)*

### Run Automated Tests

```bash
npm test
```

---

## REST API Overview

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service health check |
| `POST` | `/api/auth/register` | Register student or educator account |
| `POST` | `/api/auth/login` | Authenticate and set `HttpOnly` session cookie |
| `POST` | `/api/auth/logout` | Clear session cookie |
| `GET` | `/api/auth/me` | Return current authenticated user |
| `GET` | `/api/stats` | Global and personal overview statistics |
| `GET` | `/api/paths` & `/api/paths/:id` | List learning paths and detailed ordered modules |
| `GET` | `/api/resources` | Search and filter free study resources |
| `POST` | `/api/resources` | Publish a new resource *(auth required)* |
| `DELETE` | `/api/resources/:id` | Delete own resource *(or educator)* |
| `POST` | `/api/resources/:id/complete` | Toggle completion status *(auth required)* |
| `POST` | `/api/resources/:id/bookmark` | Toggle bookmark status *(auth required)* |
| `POST` | `/api/resources/:id/upvote` | Toggle helpful vote *(auth required)* |
| `GET` | `/api/quizzes` & `/api/quizzes/:id` | List quizzes and fetch questions (answers hidden) |
| `POST` | `/api/quizzes/:id/attempt` | Server-grade quiz submission and return review |
| `GET` | `/api/recommendations` | Smart next-step suggestions |
| `GET` | `/api/dashboard` | Personalized KPIs, subject progress, bookmarks & quiz log |
| `GET`/`POST` | `/api/requests` | Community topic request board |
| `POST` | `/api/requests/:id/vote` | Upvote/unvote a topic request |
| `PATCH` | `/api/requests/:id/status` | Toggle `open` / `fulfilled` status |

---

## Deployment

See [Render deployment instructions](DEPLOYMENT.md). The included [Blueprint](render.yaml) configures a Node web service. A public demo URL will be available after deployment.

## Project Submission

- Source repository: https://github.com/nikhilnapte/edubridge-sdg4
- Submission document: [SDG Quality Education report](SDG_QualityEducation_NikhilNapte.pdf)

## Future Scope

- Multilingual interface and localized regional-language study notes
- Offline-first Progressive Web App (PWA) caching for low-connectivity students
- Interactive code sandboxes and peer discussion threads
- PDF/slide upload support with educator review queue
- AI-powered adaptive study schedules and prerequisite diagnostics
- Native Android/iOS companion app with gentle revision reminders

---

## License

MIT License — free to learn, fork, and expand for educational impact.
