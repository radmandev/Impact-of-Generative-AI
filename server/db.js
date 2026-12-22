import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const file = process.env.DB_FILE || path.resolve('data/study.db');
if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });

export const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin','evaluator','participant')),
  username TEXT NOT NULL UNIQUE,          -- staff login name, or participant code
  password_hash TEXT NOT NULL,            -- scrypt; participants: hashed access key
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- Anonymous research identity. No names, emails or contact details are stored.
CREATE TABLE IF NOT EXISTS participants (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,              -- anonymous research ID used in all analysis/exports
  display_name TEXT,                      -- name typed at entry; identifiable: admin view only, never exported
  condition_order TEXT,                   -- JSON, e.g. [2,3,1,4] (balanced Latin square row)
  round INTEGER NOT NULL DEFAULT 0,       -- 0-based index into condition_order
  round_ack INTEGER NOT NULL DEFAULT -1,  -- last round whose intro screen was acknowledged
  condition INTEGER CHECK (condition BETWEEN 1 AND 4), -- condition of the current round
  status TEXT NOT NULL DEFAULT 'registered'
    CHECK (status IN ('registered','consented','profiled','main','final','completed','withdrawn')),
  demographics TEXT,                      -- JSON, fields defined in settings.demographic_fields
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  started_at TEXT,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY,
  participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  consent_version TEXT NOT NULL,
  consent_text_sha256 TEXT NOT NULL,
  agreed_at TEXT NOT NULL,
  withdrawn_at TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  phase TEXT NOT NULL CHECK (phase IN ('main','final')),
  category TEXT NOT NULL CHECK (category IN ('logical','analytical','critical','general','scenario')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  task_set INTEGER CHECK (task_set BETWEEN 1 AND 4), -- main tasks: which round's set; null for final
  answer_type TEXT NOT NULL CHECK (answer_type IN ('open','choice','numeric','exact')),
  options TEXT,                           -- JSON array for 'choice'
  correct_answer TEXT,                    -- null for open-ended
  tolerance REAL,                         -- numeric only
  time_limit_sec INTEGER,                 -- soft limit, null = none
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- One row per participant per task. "step" is the server-side state machine.
CREATE TABLE IF NOT EXISTS responses (
  id INTEGER PRIMARY KEY,
  participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  phase TEXT NOT NULL,
  round INTEGER,                          -- 1..4 for main tasks, null for final assessment
  condition INTEGER,                      -- condition of that round; null for final assessment
  step TEXT NOT NULL CHECK (step IN ('initial','ai','evaluate','final','done')),
  started_at TEXT NOT NULL,
  initial_answer TEXT,
  initial_submitted_at TEXT,
  ai_unlocked_at TEXT,
  eval_opened_at TEXT,                    -- condition 4: critical-evaluation form opened
  final_answer TEXT,
  final_submitted_at TEXT,
  time_initial_ms INTEGER,
  time_total_ms INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  answer_changed INTEGER,                 -- 1 if final differs from initial
  edit_distance INTEGER,                  -- Levenshtein(initial, final)
  ai_decision TEXT CHECK (ai_decision IN ('accept','modify','reject')),
  mental_effort INTEGER CHECK (mental_effort BETWEEN 1 AND 9),
  auto_score_initial REAL,
  auto_score_final REAL,
  UNIQUE (participant_id, task_id)
);

CREATE TABLE IF NOT EXISTS ai_interactions (
  id INTEGER PRIMARY KEY,
  response_id INTEGER NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  step TEXT NOT NULL,
  prompt TEXT NOT NULL,
  response_text TEXT,
  provider TEXT NOT NULL,
  model TEXT,
  requested_at TEXT NOT NULL,
  responded_at TEXT,
  latency_ms INTEGER,
  input_tokens INTEGER,
  output_tokens INTEGER,
  stop_reason TEXT,
  error TEXT
);

CREATE TABLE IF NOT EXISTS critical_evaluations (
  id INTEGER PRIMARY KEY,
  response_id INTEGER NOT NULL UNIQUE REFERENCES responses(id) ON DELETE CASCADE,
  agrees TEXT NOT NULL CHECK (agrees IN ('yes','partly','no')),
  believes_correct TEXT NOT NULL CHECK (believes_correct IN ('yes','unsure','no')),
  errors_found TEXT NOT NULL,
  accepted_parts TEXT NOT NULL,
  modified_parts TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('accept','modify','reject')),
  justification TEXT NOT NULL,
  started_at TEXT,
  submitted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rubric_criteria (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  max_score INTEGER NOT NULL DEFAULT 4,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- Evaluators score a specific answer (initial or final) blind to participant and condition.
CREATE TABLE IF NOT EXISTS eval_assignments (
  id INTEGER PRIMARY KEY,
  evaluator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  response_id INTEGER NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  answer_kind TEXT NOT NULL CHECK (answer_kind IN ('initial','final')),
  assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT,
  comment TEXT,
  UNIQUE (evaluator_id, response_id, answer_kind)
);

CREATE TABLE IF NOT EXISTS human_scores (
  assignment_id INTEGER NOT NULL REFERENCES eval_assignments(id) ON DELETE CASCADE,
  criterion_id INTEGER NOT NULL REFERENCES rubric_criteria(id),
  score INTEGER NOT NULL,
  PRIMARY KEY (assignment_id, criterion_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL                     -- JSON
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  action TEXT NOT NULL,
  details TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`);

// Additive migrations: new columns are added in place, so existing study data is kept.
function addColumn(table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('responses', 'confidence_initial', 'INTEGER');      // 0–100, self-rated before AI (C3/C4)
addColumn('responses', 'confidence_final', 'INTEGER');        // 0–100, self-rated with the submitted answer
addColumn('responses', 'focus_losses', 'INTEGER NOT NULL DEFAULT 0'); // times the participant left the page during the task
addColumn('tasks', 'ai_misleading', 'INTEGER NOT NULL DEFAULT 0');    // AI deliberately argues for a wrong answer (deception: needs ethics approval + debrief)
addColumn('tasks', 'ai_planted_answer', 'TEXT');               // the wrong answer the AI argues for
addColumn('participants', 'self_estimate', 'INTEGER');         // end of study: "how many do you think you got right?" (count)
addColumn('participants', 'self_estimate_total', 'INTEGER');
addColumn('participants', 'performance_interpretation', 'TEXT'); // immutable, evidence-bound completion narrative (JSON)
addColumn('participants', 'performance_interpreted_at', 'TEXT');
// Human-in-the-loop protocol (3 conditions × forms M1–M4).
addColumn('participants', 'form_order', 'TEXT');               // JSON, forms used in stages 1..3, e.g. [2,3,4]
addColumn('tasks', 'item_code', 'TEXT');                       // bank item id, e.g. M1-02
addColumn('tasks', 'topic', 'TEXT');                           // one of the five Software Architecture topics
addColumn('tasks', 'rationale', 'TEXT');                       // bank reference rationale (server-side only; shown to evaluators)
addColumn('responses', 'form', 'INTEGER');                     // question form (1–4) the item came from
addColumn('responses', 'justification', 'TEXT');               // participant's final justification (scored blind by evaluators)
addColumn('responses', 'ai_first_answer', 'TEXT');             // first option the AI recommended (C2, C3)
addColumn('responses', 'ai_last_answer', 'TEXT');              // last option the AI recommended, after negotiation (C3)
addColumn('responses', 'ai_first_correct', 'INTEGER');
addColumn('responses', 'ai_last_correct', 'INTEGER');
addColumn('responses', 'feedback_rounds', 'INTEGER NOT NULL DEFAULT 0'); // C3: participant feedback turns the AI answered
addColumn('responses', 'review_outcome', 'TEXT');              // C3: fixed | broke | kept_right | kept_wrong (AI after negotiation → final)
addColumn('ai_interactions', 'kind', 'TEXT');                  // question (the item sent to the AI) | feedback (participant turn, C3)
addColumn('ai_interactions', 'recommendation', 'TEXT');        // option the AI recommended in this reply

export const now = () => new Date().toISOString();
export const one = (sql, ...p) => db.prepare(sql).get(...p);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);

export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function getSetting(key) {
  const row = one('SELECT value FROM settings WHERE key = ?', key);
  return row ? JSON.parse(row.value) : DEFAULT_SETTINGS[key];
}
export function setSetting(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key, JSON.stringify(value));
}
export function allSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of all('SELECT key, value FROM settings')) out[r.key] = JSON.parse(r.value);
  return out;
}

export function audit(userId, action, details) {
  run('INSERT INTO audit_log (user_id, action, details) VALUES (?, ?, ?)', userId ?? null, action,
    details ? JSON.stringify(details) : null);
}

// Every research-protocol decision the brief leaves open lives here and is editable in Admin → Settings.
export const DEFAULT_SETTINGS = {
  study_title: 'The Importance of the Human in the Loop when Solving Software Engineering Problems with AI Assistance',
  study_info: 'This study looks at how people solve software architecture problems with different levels of involvement with an AI assistant. You will complete three stages of five multiple-choice questions. For each question you choose an answer, briefly justify it, and rate your confidence and mental effort. Participation takes approximately 45–60 minutes. [Replace with the ethics-approved participant information sheet.]',
  consent_version: 'v1-DRAFT',
  consent_text: 'DRAFT — replace with the ethics-approved consent form before collecting real data.\n\n1. I have read and understood the participant information.\n2. I understand participation is voluntary and I can withdraw at any time without giving a reason.\n3. I understand my data will be stored under an anonymous participant code and used for research analysis.\n4. I agree that my messages to the AI assistant and its responses will be recorded.\n5. I agree to take part in this study.',
  instructions_general: 'The study has three stages of five software architecture questions. Each stage uses a different way of working with (or without) an AI assistant, explained at the start of the stage. For every question, choose the best answer, justify it in 1–3 sentences (mention one relevant trade-off or limitation), then rate how sure you are and how much mental effort you invested. Please work alone and do not use other websites, tools or AI services.',
  condition_instructions: {
    1: 'In this stage, solve each question entirely on your own. No AI assistant is available.',
    2: 'In this stage, the AI assistant receives each question and answers it. Its answer becomes your answer: you cannot discuss or change it. You then justify the answer and rate your confidence and effort.',
    3: 'In this stage, you work with the AI assistant. It gives a first answer and asks you questions to understand the context. Answer its questions, give feedback and ask it to revise (at least twice per question). Then review its answer critically and decide your own final answer.',
  },
  hitl_min_rounds: 2,                     // C3: minimum participant feedback turns before the critical review
  justification_min_chars: 20,
  completion_message: 'Thank you. Your participation is complete and your responses have been saved. Below is a summary of how you did in each stage.',
  demographic_fields: [
    { key: 'age_band', label: 'Age range', options: ['18–24', '25–34', '35–44', '45–54', '55+', 'Prefer not to say'] },
    { key: 'education', label: 'Highest education level', options: ['Secondary', 'Undergraduate', 'Postgraduate (Masters)', 'Doctorate', 'Other', 'Prefer not to say'] },
    { key: 'background', label: 'Field of study / specialisation', options: ['Software engineering', 'Computer science', 'Information systems / IT', 'Other engineering', 'Other', 'Prefer not to say'] },
    { key: 'ai_usage', label: 'How often do you use generative AI tools?', options: ['Never', 'Less than monthly', 'Monthly', 'Weekly', 'Daily'] },
  ],
  cognitive_load_enabled: true,           // Paas 9-point mental-effort item after each question
  confidence_enabled: true,               // 0–100% confidence after each question
  self_estimate_enabled: true,            // end-of-study estimate of own score (calibration)
  debrief_text: 'Debrief: in each stage where the AI answered, one question was deliberately set up so that the AI gave a wrong answer confidently and with a convincing justification. This was done to study whether people detect and correct AI errors. It does not reflect on you. Please do not tell future participants. If you have questions, contact the research team.',
  participant_access: 'name',             // 'name': join by typing a name | 'code': admin-issued anonymous ID + access key (no names stored)
  ai_provider: 'mock',                    // 'anthropic' | 'mock' (development only)
  ai_model: 'claude-opus-5-5',
  ai_effort: 'medium',
  ai_max_tokens: 4000,
  ai_system_prompt: 'You are an AI assistant answering multiple-choice software architecture questions. Be clear and concise, and reason from the constraints in the scenario.',
  ai_max_prompts_per_task: 12,
  evaluators_per_answer: 2,
  retention_note: 'Research data is retained for the period stated in the ethics approval, then deleted. [Set this to your approved retention period.]',
};
