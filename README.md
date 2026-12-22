# Human-in-the-Loop in AI-Assisted Software Engineering Problem Solving: Study Platform

Research platform for a within-subjects experiment: does solving problems become more accurate and better justified when the human works *with* the AI (clarifies context, gives feedback, asks for revisions, reviews critically), compared with taking the AI's answer directly or solving alone?

**Protocol**
- **Entry and setup:** name entry, then consent, then demographics.
- **Three stages × 5 multiple-choice questions** (Software Architecture). For every question the participant gives an answer, a justification, a confidence rating and a mental-effort rating.
  - **C1 Human only:** no AI.
  - **C2 AI only:** the AI receives the full question and answers once; its answer *is* the participant's answer, and they only justify it.
  - **C3 Human-in-the-loop:**
    1. The AI gives a first answer and asks clarifying questions.
    2. The participant replies at least `hitl_min_rounds` (2) times, and the AI revises or defends its answer.
    3. The participant completes a structured critical review.
    4. The participant gives their own final answer and justification.
- **Counterbalancing:** the condition order uses all 6 permutations. The forms M1–M4 rotate: each participant gets 3 of the 4, and every block of 24 participants balances each condition × form pair (6 times each).
- **Deliberately wrong AI answer:** one question per form (`M1-02`, `M2-03`, `M3-04`, `M4-05`). In C2 the error passes straight through. In C3 the AI keeps it unless the participant names a specific, correct problem. A debrief is shown at the end.
- **End of study:** self-estimate of the score, then the results page and the debrief.

**Measures** (exported per answer in `responses.csv`):
- Accuracy.
- The AI's first and post-negotiation recommendation, with their correctness.
- Feedback rounds.
- Review outcome: fixed, broke, kept right or kept wrong.
- Whether the participant copied the planted wrong answer.
- Justification quality: 5 criteria × 0–4 = 0–20, scored by blind evaluators.
- Confidence, mental effort and time.
- Stage, form, topic, condition order and form order.

**Analysis (Admin → Overview):** paired sign tests for RQ1 (C3 vs C2), RQ2 (C3 vs C1) and RQ3 (C2 vs C1); the negotiation effect in C3 (RQ4); AI-right vs AI-wrong accuracy and over-reliance (RQ5); H4 justification quality; H5 effort and time; control checks by stage position and by form.

**Question bank:** `bank/software-architecture-bank.json` (SA-DRAFT-0.1). Only the experimental forms M1–M4 are imported; the bank's T1–T4 forms belong to a different design. It is a draft, not yet expert-reviewed or piloted. The planted wrong answers and the AI's protocol instructions are only acceptable with ethics approval.

## Run

```bash
npm install
npm start            # http://localhost:3000 — first run prints admin/evaluator credentials
npm test             # end-to-end checks that condition rules cannot be bypassed
```

To use a real model, set `ANTHROPIC_API_KEY` in the server environment, then in **Admin → Settings → AI assistant** switch the provider from `mock` to `anthropic` (default model `claude-opus-5-5`; server-side refusal fallback enabled). Keys are never stored in the database or sent to browsers. For production: `NODE_ENV=production` (secure cookies), behind HTTPS, with `TRUST_PROXY=1` if you use a reverse proxy, and `ADMIN_PASSWORD` set before the first run.

## Architecture

| Layer | Choice | Why |
|---|---|---|
| Server | Node 22 + Express 5 | Small, boring, one process |
| Database | SQLite via built-in `node:sqlite` (`data/study.db`) | ~120 participants; one file to back up; no extra service |
| Frontend | Vanilla ES modules, no build step; Chart.js served locally | No third-party requests from participants' browsers |
| AI | `@anthropic-ai/sdk` behind a provider map (`server/ai.js`) | Add a provider = add one function |
| Export | CSV / XLSX (ExcelJS) / JSON | Python, R, SPSS |

```
server/db.js          schema + configurable settings (defaults = every open protocol decision)
server/experiment.js  participant state machine — the single place condition rules live
server/ai.js          LLM providers (anthropic, mock)
server/analytics.js   descriptive stats from collected data only
server/export.js      flat analysis tables
server/index.js       HTTP API, role checks, admin/evaluator/participant routes
public/js/*.js        participant flow, admin console, evaluator console
test/workflow.test.js end-to-end protocol tests (counterbalancing, C1–C3 rules, planted error, analytics, export)
```

### How condition restrictions are enforced
The browser never decides what is allowed. Each participant × question row in `responses` has a server-side `step`:

| Condition | Steps | AI |
|---|---|---|
| C1 Human only | `final` | never |
| C2 AI only | `ai` → `final` | one call that sends the full question; the answer is locked to the AI's recommendation |
| C3 Human-in-the-loop | `ai` → `evaluate` → `final` | question, then ≥ `hitl_min_rounds` feedback turns; closed during review |

Every action (`/api/p/ai`, `/to-evaluate`, `/evaluation`, `/final`) applies only to the current question in the current stage, re-checks the step, and is rejected with 403/409 otherwise. The key, the planted wrong answer and the reference rationale are never sent to participants.

### How the AI's recommendation is recorded
The AI ends every reply with `ANSWER: <letter>`. The server parses it into `ai_interactions.recommendation`, keeps `ai_first_answer` and `ai_last_answer` on the response, and treats a reply without a recommendation as an error that the participant can retry. On deliberately wrong items the system prompt tells the model which option to defend, and in C3 what counts as a valid objection.

## Privacy & ethics
Participants give only a name (no email or password). The name is stored in `participants.display_name`, shown only in the admin console, and excluded from exports and evaluator views. Treat it as personal data under UK GDPR, or switch to pseudonyms if the ethics approval requires it. Resuming works through a 30-day browser session on the same device. Consent is versioned and stored with a hash of the exact text. Evaluators score blind (no ID, condition or AI transcript). Admin actions are audit-logged. Per-participant withdrawal and permanent erasure are supported. Login is throttled, sessions use HttpOnly SameSite=Strict cookies, and CSP is enabled.

## Configurable decisions (not fixed by this software)
In **Admin → Settings / Tasks / Evaluation**:
- **Texts:** consent and information text (drafts must be replaced with ethics-approved wording), per-condition instructions, the debrief.
- **Participants:** demographic questions; the participant access mode (name, or ID + key).
- **Protocol:** the minimum number of C3 feedback rounds, the minimum justification length, and the confidence, effort and self-estimate items.
- **AI:** model, effort level, base system prompt, message limit per question.
- **Questions:** which question per form the AI is deliberately wrong on, and the planted option.
- **Scoring:** the rubric criteria and the number of evaluators per answer.

## Known limits / next steps
- The question bank is a draft. Form equivalence must be confirmed in a pilot (Overview → "accuracy by question form").
- Meaningful AI behaviour needs a real provider (`ANTHROPIC_API_KEY`). The mock only simulates the protocol shape: it overturns a planted error when the participant names the correct option letter.
- Participants from the earlier 4-condition design keep their data, excluded from the new analysis (`responses.form IS NULL`). Anyone mid-way restarts under the new protocol.
- Entering the same name on another device starts a new participant.
- Retention: per-participant erasure and a bulk purge by date. There is no automatic schedule.
