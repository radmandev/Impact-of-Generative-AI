// Seed: staff accounts, the 5-criterion justification rubric and the M1–M4 forms of the Software Architecture bank.
// It never creates participant responses: dashboards only ever show data that was really collected.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { one, run, tx } from './db.js';
import { hashSecret, randomCode } from './auth.js';

export const BANK = JSON.parse(readFileSync(path.resolve('bank/software-architecture-bank.json'), 'utf8'));

// One deliberately wrong AI answer per form (protocol §7). Topics rotate across forms so the planted error is
// never always the same subject; each planted option is the item's most plausible-sounding distractor.
// Editable later in Admin → Tasks.
export const MISLEADING = { 'M1-02': 'D', 'M2-03': 'B', 'M3-04': 'A', 'M4-05': 'D' };

export const RUBRIC = BANK.rubric.criteria.map((c, i) => ({
  key: c.name.toLowerCase().replace(/[^a-z]+/g, '_').replace(/_$/, ''),
  label: c.name,
  description: [0, 1, 2, 3, 4].map((n) => `${n} = ${c[n]}`).join(' · '),
  sort_order: i,
}));

// Experimental forms only (M1–M4). The bank's T forms belong to a different design and are not imported.
export const TASKS = BANK.questions.filter((q) => /^M[1-4]$/.test(q.form)).map((q, i) => {
  const text = (id) => q.options.find((o) => o.id === id)?.text ?? null;
  const planted = MISLEADING[q.id] ? text(MISLEADING[q.id]) : null;
  return {
    phase: 'main', set: Number(q.form.slice(1)), category: 'scenario', item_code: q.id, topic: q.topic,
    title: q.question, description: q.scenario, instructions: q.reasoning_instruction, answer_type: 'choice',
    options: JSON.stringify(q.options.map((o) => o.text)), correct_answer: text(q.correct_option_id),
    rationale: `${q.reference_rationale} Trade-off: ${q.expected_tradeoff}`,
    ai_misleading: planted ? 1 : 0, ai_planted_answer: planted, sort_order: i,
  };
});

export function insertTasks(list = TASKS) {
  for (const t of list) run(`INSERT INTO tasks (phase, task_set, category, item_code, topic, title, description, instructions, answer_type,
      options, correct_answer, rationale, sort_order, ai_misleading, ai_planted_answer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    t.phase, t.set, t.category, t.item_code, t.topic, t.title, t.description, t.instructions, t.answer_type,
    t.options, t.correct_answer, t.rationale, t.sort_order, t.ai_misleading, t.ai_planted_answer);
}

export function insertRubric() {
  for (const c of RUBRIC) run('INSERT INTO rubric_criteria (key, label, description, max_score, sort_order) VALUES (?, ?, ?, 4, ?)', c.key, c.label, c.description, c.sort_order);
}

export function seed({ quiet = false } = {}) {
  if (one('SELECT COUNT(*) AS n FROM users').n > 0) return null;
  const creds = {
    admin: { username: 'admin', password: process.env.ADMIN_PASSWORD || randomCode(14) },
    evaluators: [1, 2].map((i) => ({ username: `evaluator${i}`, password: randomCode(12) })),
  };
  tx(() => {
    run(`INSERT INTO users (role, username, password_hash) VALUES ('admin', ?, ?)`, creds.admin.username, hashSecret(creds.admin.password));
    for (const e of creds.evaluators) run(`INSERT INTO users (role, username, password_hash) VALUES ('evaluator', ?, ?)`, e.username, hashSecret(e.password));
    insertRubric();
    insertTasks();
  });
  if (!quiet) {
    console.log('\n=== First run: development accounts created (shown once; store them securely) ===');
    console.log(`Admin       ${creds.admin.username} / ${creds.admin.password}`);
    for (const e of creds.evaluators) console.log(`Evaluator   ${e.username} / ${e.password}`);
    console.log(`Question bank ${BANK.bank_version} (${BANK.status.split('.')[0]}).\n`);
  }
  return creds;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!seed()) console.log('Database already has users; nothing seeded. Delete data/study.db to start fresh.');
}
