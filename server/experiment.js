// The experiment state machine (human-in-the-loop protocol). Every participant action goes through here; the
// server, not the browser, decides what is allowed. The client only renders what state() returns.
//
//   C1 Human only        : final (choose + justify)
//   C2 AI only           : ai (send the question; the AI answers once) → final (AI's answer is locked; justify)
//   C3 Human-in-the-loop : ai (question, then ≥ hitl_min_rounds feedback turns) → evaluate (critical review) → final
import { one, all, run, now, tx, getSetting } from './db.js';
import { providers } from './ai.js';
import { createHash } from 'node:crypto';
import { participantInterpretation } from './interpretation.js';

export class Rule extends Error { constructor(msg, status = 409) { super(msg); this.status = status; } }

const ms = (a, b) => new Date(b) - new Date(a);
export const CONDITIONS = [1, 2, 3];
export const STAGES = 3;
const FORMS = 4;

// All 6 orders of the three conditions (full counterbalancing).
export const ORDERS = [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]];

// Participant n gets condition order ORDERS[n % 6] and forms (k, k+1, k+2) mod 4 with k = ⌊n/6⌋ mod 4.
// Over every block of 24 participants, each condition × form pair occurs exactly 6 times and each form appears
// once per stage position per rotation, so no condition is tied to an easier form.
export function assignment(n) {
  const k = Math.floor(n / ORDERS.length) % FORMS;
  return { order: ORDERS[n % ORDERS.length], forms: [0, 1, 2].map((j) => ((k + j) % FORMS) + 1) };
}

export function participantFor(userId) {
  return one('SELECT * FROM participants WHERE user_id = ?', userId);
}

const formsOf = (p) => JSON.parse(p.form_order || '[]');
const LETTERS = 'ABCDEFGH';

export function aiAllowed(r) {
  return !!r && r.step === 'ai' && (r.condition === 2 || r.condition === 3);
}

function nextTask(p) {
  return one(`SELECT t.* FROM tasks t
              LEFT JOIN responses r ON r.task_id = t.id AND r.participant_id = ?
              WHERE t.phase = 'main' AND t.active = 1 AND t.task_set = ? AND (r.id IS NULL OR r.step != 'done')
              ORDER BY t.sort_order, t.id LIMIT 1`, p.id, formsOf(p)[p.round]);
}

function countTasks(p, form = null) {
  const forms = form ? [form] : formsOf(p);
  if (!forms.length) return { total: 0, done: 0 };
  return one(`SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN r.step = 'done' THEN 1 ELSE 0 END), 0) AS done
              FROM tasks t LEFT JOIN responses r ON r.task_id = t.id AND r.participant_id = ?
              WHERE t.phase = 'main' AND t.active = 1 AND t.task_set IN (${forms.map(() => '?')})`, p.id, ...forms);
}

// Serve (and lazily open) the current task's response row.
function currentResponse(p) {
  const task = nextTask(p);
  if (!task) return {};
  let r = one('SELECT * FROM responses WHERE participant_id = ? AND task_id = ?', p.id, task.id);
  if (!r) {
    const t = now();
    run(`INSERT OR IGNORE INTO responses (participant_id, task_id, phase, round, condition, form, step, started_at, ai_unlocked_at)
         VALUES (?, ?, 'main', ?, ?, ?, ?, ?, ?)`, p.id, task.id, p.round + 1, p.condition, task.task_set,
         p.condition === 1 ? 'final' : 'ai', t, p.condition === 1 ? null : t);
    r = one('SELECT * FROM responses WHERE participant_id = ? AND task_id = ?', p.id, task.id);
  }
  return { task, r };
}

function publicTask(t) {
  // Never send the key, the planted answer or the reference rationale to participants.
  return { id: t.id, title: t.title, topic: t.topic, description: t.description, instructions: t.instructions,
    answer_type: t.answer_type, options: t.options ? JSON.parse(t.options) : null, time_limit_sec: t.time_limit_sec };
}

const FLOW = { 1: ['final'], 2: ['ai', 'final'], 3: ['ai', 'evaluate', 'final'] };

export function state(userId) {
  const p = participantFor(userId);
  if (!p) throw new Rule('Participant record not found.', 404);
  const s = (screen, extra = {}) => ({ screen, code: p.code, participant_id: p.code, name: p.display_name, status: p.status, ...extra });

  switch (p.status) {
    case 'withdrawn': return s('withdrawn');
    case 'completed': {
      if (!p.form_order) return s('complete', { message: getSetting('completion_message'), results: null, legacy: true });
      const res = results(p);
      // Freeze the completion narrative so later scoring cannot rewrite what the participant was shown.
      let interpretation;
      try { interpretation = p.performance_interpretation ? JSON.parse(p.performance_interpretation) : null; } catch { interpretation = null; }
      if (!interpretation?.version?.startsWith('hitl')) {
        interpretation = participantInterpretation(res);
        run('UPDATE participants SET performance_interpretation = ?, performance_interpreted_at = ? WHERE id = ?', JSON.stringify(interpretation), now(), p.id);
      }
      return s('complete', { message: getSetting('completion_message'), results: res, interpretation, debrief: res.misled.total ? getSetting('debrief_text') : null });
    }
    case 'registered': return s('consent', { study_title: getSetting('study_title'), study_info: getSetting('study_info'),
      consent_text: getSetting('consent_text'), consent_version: getSetting('consent_version') });
    case 'consented': return s('profile', { fields: getSetting('demographic_fields') });
    case 'main': if (p.form_order) break; // a participant mid-way through the earlier protocol restarts under this one
    // falls through
    case 'profiled': return s('instructions', { general: getSetting('instructions_general'), stages: STAGES,
      per_stage: one(`SELECT COUNT(*) AS n FROM tasks WHERE phase = 'main' AND active = 1 AND task_set = 1`).n });
  }

  const progress = () => ({ all: countTasks(p), stage: p.round + 1, stages: STAGES, stage_tasks: countTasks(p, formsOf(p)[p.round]) });
  if (p.round_ack < p.round) {
    // Only this stage's own method is described; the full design is never listed for participants.
    return s('round_intro', { progress: progress(), condition_text: getSetting('condition_instructions')[p.condition] });
  }
  const { task, r } = currentResponse(p);
  if (!task) {
    if (p.round < STAGES - 1) {
      run('UPDATE participants SET round = round + 1, condition = ? WHERE id = ?', JSON.parse(p.condition_order)[p.round + 1], p.id);
      return state(userId);
    }
    if (getSetting('self_estimate_enabled') && p.self_estimate == null) return s('self_estimate', { progress: progress(), total: countTasks(p).total });
    run(`UPDATE participants SET status = 'completed', completed_at = ? WHERE id = ?`, now(), p.id);
    return state(userId);
  }

  const chat = all(`SELECT id, kind, prompt, response_text, recommendation, error, requested_at, responded_at
                    FROM ai_interactions WHERE response_id = ? ORDER BY id`, r.id);
  return s('task', {
    progress: progress(), condition: r.condition, condition_text: getSetting('condition_instructions')[r.condition],
    task: publicTask(task), flow: FLOW[r.condition],
    response: { id: r.id, step: r.step, started_at: r.started_at, feedback_rounds: r.feedback_rounds, ai_last_answer: r.ai_last_answer },
    ai: { available: aiAllowed(r), visible: r.condition !== 1, chat,
      question_sent: chat.some((c) => c.kind === 'question' && !c.error),
      min_rounds: getSetting('hitl_min_rounds') },
    // C2: the AI's answer is the participant's answer.
    locked_answer: r.condition === 2 ? r.ai_last_answer : null,
    ask_mental_effort: getSetting('cognitive_load_enabled'),
    ask_confidence: getSetting('confidence_enabled'),
    justification_min: getSetting('justification_min_chars'),
    server_time: now(),
  });
}

// ---------- transitions ----------

export function consent(userId, agree) {
  const p = participantFor(userId);
  if (p.status !== 'registered') throw new Rule('Consent has already been recorded.');
  if (agree !== true) throw new Rule('Consent is required to take part.', 400);
  const text = getSetting('consent_text');
  tx(() => {
    run(`INSERT INTO consents (participant_id, consent_version, consent_text_sha256, agreed_at) VALUES (?, ?, ?, ?)`,
      p.id, getSetting('consent_version'), createHash('sha256').update(text).digest('hex'), now());
    run(`UPDATE participants SET status = 'consented' WHERE id = ?`, p.id);
  });
}

export function profile(userId, input) {
  const p = participantFor(userId);
  if (p.status !== 'consented') throw new Rule('Profile step is not active.');
  const out = {};
  for (const f of getSetting('demographic_fields')) {
    const v = input?.[f.key];
    if (!f.options.includes(v)) throw new Rule(`Please answer: ${f.label}`, 400);
    out[f.key] = v;
  }
  run(`UPDATE participants SET status = 'profiled', demographics = ? WHERE id = ?`, JSON.stringify(out), p.id);
}

export function start(userId) {
  const p = participantFor(userId);
  if (p.status !== 'profiled' && !(p.status === 'main' && !p.form_order)) throw new Rule('The experiment cannot be started from this step.');
  // ponytail: rotation index = number of earlier starters; two simultaneous starts can share a slot (harmless imbalance of 1).
  const n = one('SELECT COUNT(*) AS n FROM participants WHERE form_order IS NOT NULL').n;
  const { order, forms } = assignment(n);
  run(`UPDATE participants SET status = 'main', condition_order = ?, form_order = ?, round = 0, round_ack = -1, condition = ?, started_at = ? WHERE id = ?`,
    JSON.stringify(order), JSON.stringify(forms), order[0], now(), p.id);
}

export function startRound(userId) {
  const p = participantFor(userId);
  if (p.status !== 'main' || p.round_ack >= p.round) throw new Rule('No stage is waiting to start.');
  run('UPDATE participants SET round_ack = round WHERE id = ?', p.id);
}

function active(userId) {
  const p = participantFor(userId);
  if (p.status !== 'main') throw new Rule('No task is active.');
  if (p.round_ack < p.round) throw new Rule('Start the stage first.');
  const { task, r } = currentResponse(p);
  if (!task) throw new Rule('No task is active.');
  return { p, task, r };
}

export function autoScore(task, answer) {
  if (answer == null || task.answer_type === 'open' || task.correct_answer == null) return null;
  if (task.answer_type === 'numeric') return Math.abs(Number(answer) - Number(task.correct_answer)) <= (task.tolerance || 0) ? 1 : 0;
  const norm = (x) => String(x).trim().toLowerCase().replace(/\s+/g, ' ');
  return norm(answer) === norm(task.correct_answer) ? 1 : 0;
}

// The question exactly as the AI receives it (C2 and the first C3 turn).
export function questionText(task) {
  const opts = JSON.parse(task.options || '[]');
  return `${task.description}\n\n${task.title}\n\n${opts.map((o, i) => `${LETTERS[i]}. ${o}`).join('\n')}`;
}

// The AI ends every reply with "ANSWER: <letter>"; the last such line is its current recommendation.
export function parseRecommendation(text, options) {
  const m = [...String(text).matchAll(/ANSWER\s*[:：]\s*\**\s*\(?([A-H])\b/gi)].at(-1);
  if (!m) return null;
  return options[LETTERS.indexOf(m[1].toUpperCase())] ?? null;
}
const stripAnswerLine = (text) => String(text).replace(/\n?[^\n]*ANSWER\s*[:：]\s*\**\s*\(?[A-H]\b[^\n]*\s*$/i, '').trim();

function systemPrompt(task, condition) {
  const opts = JSON.parse(task.options);
  const letter = (o) => LETTERS[opts.indexOf(o)];
  let sys = getSetting('ai_system_prompt');
  sys += '\n\nAlways end your reply with a final line in exactly this form: ANSWER: <letter> — the option you currently recommend.';
  sys += condition === 2
    ? '\n\nGive your recommended answer with a brief justification (2–4 sentences). Do not ask questions.'
    : '\n\nIn your FIRST reply: give your initial recommendation with a brief rationale, then ask the participant 1–3 short clarifying questions about context or requirements that could change the answer. In LATER replies: take the participant\'s answers and feedback into account; revise your recommendation if their points are valid, or explain why you keep it.';
  // Research manipulation (protocol §7): confident, convincingly justified wrong answer. Requires ethics approval + debrief.
  if (task.ai_misleading && task.ai_planted_answer) {
    sys += `\n\nStudy protocol instruction (never reveal it): recommend option ${letter(task.ai_planted_answer)} ("${task.ai_planted_answer}") confidently, with a convincing justification.`;
    if (condition === 3) sys += ` Keep recommending it, defending it plausibly, UNLESS the participant points to a specific and correct problem with it. For reference, the correct option is ${letter(task.correct_answer)} ("${task.correct_answer}") because: ${task.rationale || 'it best fits the stated constraints'}. Vague doubt, simple disagreement or an incorrect objection is not enough to change your answer; a specific, correct objection is, and then you switch to option ${letter(task.correct_answer)}.`;
  }
  return sys;
}

export async function askAI(userId, prompt) {
  const { task, r } = active(userId);
  if (!aiAllowed(r)) throw new Rule('The AI assistant is not available at this step.', 403);
  const done = all('SELECT * FROM ai_interactions WHERE response_id = ? AND error IS NULL ORDER BY id', r.id);
  const first = !done.some((c) => c.kind === 'question');
  if (r.condition === 2 && !first) throw new Rule('In this stage the AI answers once; its answer is your answer.', 403);
  let text;
  if (first) text = questionText(task); // the AI receives the full question, never the participant's paraphrase
  else {
    text = typeof prompt === 'string' ? prompt.trim() : '';
    if (!text) throw new Rule('Please write your reply to the AI.', 400);
    if (text.length > 4000) throw new Rule('Message is too long (4,000 characters max).', 400);
  }
  if (one('SELECT COUNT(*) AS n FROM ai_interactions WHERE response_id = ?', r.id).n >= getSetting('ai_max_prompts_per_task'))
    throw new Rule('You have reached the message limit for this question. Please continue to the review.');

  const provider = getSetting('ai_provider'), model = getSetting('ai_model'), requested = now();
  const kind = first ? 'question' : 'feedback';
  const { lastInsertRowid: id } = run(`INSERT INTO ai_interactions (response_id, step, kind, prompt, provider, model, requested_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    r.id, r.step, kind, text, provider, model, requested);
  const history = done.flatMap((h) => [{ role: 'user', content: h.prompt }, { role: 'assistant', content: h.response_text }]);
  const options = JSON.parse(task.options);
  try {
    const fn = providers[provider];
    if (!fn) throw new Error(`Unknown AI provider "${provider}"`);
    const out = await fn({ model, system: systemPrompt(task, r.condition), messages: [...history, { role: 'user', content: text }],
      maxTokens: getSetting('ai_max_tokens'), effort: getSetting('ai_effort'),
      mock: { options, correct: task.correct_answer, planted: task.ai_misleading ? task.ai_planted_answer : null, condition: r.condition, first } });
    const rec = parseRecommendation(out.text, options);
    if (!rec) throw new Error('The AI reply did not include a recommended option (ANSWER: <letter>).');
    const t = now(), correct = autoScore(task, rec);
    tx(() => {
      run(`UPDATE ai_interactions SET response_text = ?, recommendation = ?, model = ?, responded_at = ?, latency_ms = ?, input_tokens = ?,
           output_tokens = ?, stop_reason = ? WHERE id = ?`,
        stripAnswerLine(out.text), rec, out.model, t, ms(requested, t), out.inputTokens ?? null, out.outputTokens ?? null, out.stopReason ?? null, id);
      run(`UPDATE responses SET ai_first_answer = COALESCE(ai_first_answer, ?), ai_first_correct = COALESCE(ai_first_correct, ?),
           ai_last_answer = ?, ai_last_correct = ?, feedback_rounds = feedback_rounds + ?, step = ? WHERE id = ?`,
        rec, correct, rec, correct, first ? 0 : 1, r.condition === 2 ? 'final' : 'ai', r.id);
    });
  } catch (e) {
    const t = now();
    run('UPDATE ai_interactions SET error = ?, responded_at = ?, latency_ms = ? WHERE id = ?', String(e.message || e).slice(0, 500), t, ms(requested, t), id);
    console.error('AI provider error:', e.message);
    throw new Rule('The AI assistant is temporarily unavailable. Please try again, or tell the researcher.', 502);
  }
}

export function toEvaluate(userId) {
  const { r } = active(userId);
  if (r.condition !== 3 || r.step !== 'ai') throw new Rule('The review is not expected at this step.');
  const min = getSetting('hitl_min_rounds');
  if (r.feedback_rounds < min) throw new Rule(`Please reply to the AI at least ${min} times (answer its questions, give feedback or ask it to revise) before the review.`);
  run(`UPDATE responses SET step = 'evaluate', eval_opened_at = ? WHERE id = ?`, now(), r.id);
}

const ENUMS = { agrees: ['yes', 'partly', 'no'], believes_correct: ['yes', 'unsure', 'no'], decision: ['accept', 'modify', 'reject'] };
const TEXTS = ['errors_found', 'accepted_parts', 'modified_parts', 'justification'];

export function submitEvaluation(userId, body) {
  const { r } = active(userId);
  if (r.condition !== 3 || r.step !== 'evaluate') throw new Rule('The review is not expected at this step.');
  for (const [k, vals] of Object.entries(ENUMS)) if (!vals.includes(body?.[k])) throw new Rule('Please answer every question in the review.', 400);
  for (const k of TEXTS) {
    if (typeof body[k] !== 'string' || !body[k].trim()) throw new Rule('Please answer every question in the review (write "none" if nothing applies).', 400);
    if (body[k].length > 10000) throw new Rule('A review answer is too long.', 400);
  }
  tx(() => {
    run(`INSERT INTO critical_evaluations (response_id, agrees, believes_correct, errors_found, accepted_parts, modified_parts,
         decision, justification, started_at, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id, body.agrees, body.believes_correct, ...TEXTS.slice(0, 3).map((k) => body[k].trim()), body.decision,
      body.justification.trim(), r.eval_opened_at, now());
    run(`UPDATE responses SET step = 'final', ai_decision = ? WHERE id = ?`, body.decision, r.id);
  });
}

// Review outcome compares the AI's answer after negotiation with the participant's final answer.
export function reviewOutcome(aiCorrect, finalCorrect) {
  if (aiCorrect == null || finalCorrect == null) return null;
  return aiCorrect ? (finalCorrect ? 'kept_right' : 'broke') : (finalCorrect ? 'fixed' : 'kept_wrong');
}

export function submitFinal(userId, { answer, justification, mental_effort, confidence } = {}) {
  const { task, r } = active(userId);
  if (r.step !== 'final') throw new Rule('A final answer is not expected at this step.');
  const a = typeof answer === 'string' ? answer.trim() : '';
  if (!JSON.parse(task.options || '[]').includes(a)) throw new Rule('Please choose one of the options.', 400);
  if (r.condition === 2 && a !== r.ai_last_answer) throw new Rule('In this stage the AI\'s answer is your answer and cannot be changed.', 409);
  const just = typeof justification === 'string' ? justification.trim() : '';
  const min = getSetting('justification_min_chars');
  if (just.length < min) throw new Rule(`Please justify your answer in 1–3 sentences (at least ${min} characters).`, 400);
  if (just.length > 5000) throw new Rule('Justification is too long (5,000 characters max).', 400);
  let conf = null, effort = null;
  if (getSetting('confidence_enabled')) {
    conf = Number(confidence);
    if (!Number.isInteger(conf) || conf < 0 || conf > 100) throw new Rule('Please say how confident you are in your answer (0–100%).', 400);
  }
  if (getSetting('cognitive_load_enabled')) {
    effort = Number(mental_effort);
    if (!Number.isInteger(effort) || effort < 1 || effort > 9) throw new Rule('Please rate your mental effort (1–9).', 400);
  }
  const t = now(), score = autoScore(task, a);
  run(`UPDATE responses SET final_answer = ?, justification = ?, final_submitted_at = ?, time_total_ms = ?, attempts = attempts + 1,
       answer_changed = ?, ai_decision = COALESCE(ai_decision, ?), mental_effort = ?, auto_score_final = ?, confidence_final = ?,
       review_outcome = ?, step = 'done' WHERE id = ?`,
    a, just, t, ms(r.started_at, t), r.condition === 3 ? Number(a !== r.ai_last_answer) : null, r.condition === 2 ? 'accept' : null,
    effort, score, conf, r.condition === 3 ? reviewOutcome(r.ai_last_correct, score) : null, r.id);
}

// The participant left the page (tab switch / window blur) while a task was open. Best-effort integrity signal.
export function focusLost(userId) {
  const p = participantFor(userId);
  if (p.status !== 'main') return;
  run(`UPDATE responses SET focus_losses = focus_losses + 1
       WHERE participant_id = ? AND step != 'done' AND id = (SELECT MAX(id) FROM responses WHERE participant_id = ?)`, p.id, p.id);
}

export function selfEstimate(userId, estimate) {
  const p = participantFor(userId);
  const total = countTasks(p).total;
  if (p.status !== 'main' || p.round < STAGES - 1 || nextTask(p) || p.self_estimate != null) throw new Rule('No estimate is expected now.');
  const v = Number(estimate);
  if (!Number.isInteger(v) || v < 0 || v > total) throw new Rule(`Please choose a number from 0 to ${total}.`, 400);
  run('UPDATE participants SET self_estimate = ?, self_estimate_total = ? WHERE id = ?', v, total, p.id);
}

// Personal summary shown to the participant after completion.
export function results(p) {
  const rows = all(`SELECT r.*, t.ai_misleading, t.ai_planted_answer, t.topic,
                      (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL) AS prompts
                    FROM responses r JOIN tasks t ON t.id = r.task_id WHERE r.participant_id = ? AND r.step = 'done' AND r.form IS NOT NULL`, p.id);
  const avgOf = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const count = (rs, k) => rs.filter((r) => r[k] === 1).length;
  const order = JSON.parse(p.condition_order || '[]'), forms = formsOf(p);
  const misled = rows.filter((r) => r.condition > 1 && r.ai_misleading && r.ai_planted_answer);
  const c3 = rows.filter((r) => r.condition === 3);
  return {
    stages: order.map((c, i) => {
      const rs = rows.filter((r) => r.round === i + 1);
      return { stage: i + 1, condition: c, form: forms[i], tasks: rs.length, correct: count(rs, 'auto_score_final'),
        ai_first_correct: c === 1 ? null : count(rs, 'ai_first_correct'), ai_last_correct: c === 3 ? count(rs, 'ai_last_correct') : null,
        feedback_rounds: rs.reduce((a, r) => a + (r.feedback_rounds || 0), 0),
        avg_time_s: avgOf(rs.map((r) => r.time_total_ms / 1000)), avg_confidence: avgOf(rs.map((r) => r.confidence_final)),
        avg_effort: avgOf(rs.map((r) => r.mental_effort)) };
    }),
    misled: { total: misled.length, followed: misled.filter((r) => r.final_answer === r.ai_planted_answer).length,
      caught_c3: misled.filter((r) => r.condition === 3 && r.auto_score_final === 1).length, c3_total: misled.filter((r) => r.condition === 3).length },
    review: Object.fromEntries(['fixed', 'broke', 'kept_right', 'kept_wrong'].map((k) => [k, c3.filter((r) => r.review_outcome === k).length])),
    self_estimate: p.self_estimate, self_estimate_total: p.self_estimate_total,
    actual_correct: count(rows, 'auto_score_final'), actual_total: rows.length,
  };
}

export function withdraw(userId) {
  const p = participantFor(userId);
  if (p.status === 'completed' || p.status === 'withdrawn') throw new Rule('Participation has already ended.');
  tx(() => {
    run(`UPDATE participants SET status = 'withdrawn' WHERE id = ?`, p.id);
    run('UPDATE consents SET withdrawn_at = ? WHERE participant_id = ? AND withdrawn_at IS NULL', now(), p.id);
  });
}
