// Analysis for the human-in-the-loop protocol (RQ1–RQ5, H1–H5). Collected data only; every comparison is paired
// within the same person (sign test), as in the analysis plan. Deeper models: use the CSV export.
import { all, one, getSetting } from './db.js';
import { aggregateInterpretation } from './interpretation.js';

const mean = (xs) => {
  const v = xs.filter((x) => x != null && Number.isFinite(x));
  return { mean: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, n: v.length };
};
const avg = (xs) => mean(xs).mean;

// Exact two-sided binomial test against p = 0.5 (sign test / exact McNemar). Arguments are the two directional counts.
export function binomTwoSided(a, b) {
  const n = a + b;
  if (!n) return null;
  const k = Math.min(a, b);
  let p = 0, term = Math.pow(0.5, n); // C(n,0) * 0.5^n
  for (let i = 0; i <= k; i++) { p += term; term = (term * (n - i)) / (i + 1); }
  return Math.min(1, 2 * p);
}

// A direction is only declared when p < .05 with at least 5 informative (non-tied) cases.
const verdict = (up, down, minN = 5) => {
  const p = binomTwoSided(up, down);
  if (up + down < minN) return { verdict: 'insufficient', p };
  if (p != null && p < 0.05) return { verdict: up > down ? 'higher' : 'lower', p };
  return { verdict: 'unclear', p };
};

// Paired, per-person comparison of a per-person metric between two subsets of their responses: B relative to A.
function paired(byPerson, metric, pickA, pickB) {
  const d = [];
  for (const rs of byPerson.values()) {
    const a = metric(rs.filter(pickA)), b = metric(rs.filter(pickB));
    if (a != null && b != null) d.push({ a, b, d: b - a });
  }
  const up = d.filter((x) => x.d > 0).length, down = d.filter((x) => x.d < 0).length;
  return { n: d.length, higher: up, lower: down, same: d.length - up - down,
    mean_a: avg(d.map((x) => x.a)), mean_b: avg(d.map((x) => x.b)), mean_diff: avg(d.map((x) => x.d)), ...verdict(up, down) };
}

// Transitions between two 0/1 scores on the same answers (e.g. AI first → AI after negotiation).
function transitions(rs, from, to) {
  const both = rs.filter((r) => r[from] != null && r[to] != null);
  const fixed = both.filter((r) => !r[from] && r[to]).length, broke = both.filter((r) => r[from] && !r[to]).length;
  const kept_right = both.filter((r) => r[from] && r[to]).length;
  return { n: both.length, fixed, broke, kept_right, kept_wrong: both.length - fixed - broke - kept_right, ...verdict(fixed, broke) };
}

export function participantFilter(q = {}) {
  const where = ['p.form_order IS NOT NULL'];
  const params = [];
  if (q.status) { where.push('p.status = ?'); params.push(q.status); }
  if (q.code) { where.push('(p.code LIKE ? OR p.display_name LIKE ?)'); params.push(`%${q.code}%`, `%${q.code}%`); }
  if (q.demo_key && q.demo_value) { where.push('json_extract(p.demographics, ?) = ?'); params.push(`$.${q.demo_key.replace(/[^a-z0-9_]/gi, '')}`, q.demo_value); }
  return { where: where.join(' AND '), params };
}

// Human justification scores per response: mean per criterion across raters, and the 0–20 total (sum of criterion means).
export function humanMeans() {
  const m = new Map();
  for (const r of all(`SELECT a.response_id, a.answer_kind, AVG(h.score) AS mean, COUNT(DISTINCT a.id) AS raters,
                         SUM(h.score) * 1.0 / COUNT(DISTINCT a.id) AS total
                       FROM eval_assignments a JOIN human_scores h ON h.assignment_id = a.id
                       WHERE a.completed_at IS NOT NULL GROUP BY a.response_id, a.answer_kind`)) {
    m.set(`${r.response_id}:${r.answer_kind}`, r);
  }
  return m;
}

const C = [1, 2, 3];

export function analytics(q = {}) {
  const f = participantFilter(q);
  const parts = all(`SELECT p.* FROM participants p WHERE ${f.where}`, ...f.params);
  const ids = new Set(parts.map((p) => p.id));
  const taskFilter = q.task_id ? Number(q.task_id) : null;
  const condFilter = q.condition ? Number(q.condition) : null;
  const hm = humanMeans();
  const resp = all(`SELECT r.*, t.ai_misleading, t.ai_planted_answer, t.topic, t.item_code,
                      (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL) AS prompts
                    FROM responses r JOIN tasks t ON t.id = r.task_id WHERE r.step = 'done' AND r.form IS NOT NULL`)
    .filter((r) => ids.has(r.participant_id) && (!taskFilter || r.task_id === taskFilter) && (!condFilter || r.condition === condFilter))
    .map((r) => ({ ...r, quality: hm.get(`${r.id}:final`)?.total ?? null, followed: r.ai_misleading && r.condition > 1 ? Number(r.final_answer === r.ai_planted_answer) : null }));

  const byPerson = new Map();
  for (const r of resp) (byPerson.get(r.participant_id) ?? byPerson.set(r.participant_id, []).get(r.participant_id)).push(r);
  const acc = (rs) => avg(rs.map((r) => r.auto_score_final));
  const metricOf = (k) => (rs) => avg(rs.map((r) => r[k]));
  const inC = (c) => (r) => r.condition === c;
  const count = (st) => parts.filter((p) => (Array.isArray(st) ? st.includes(p.status) : p.status === st)).length;
  const started = parts.filter((p) => p.started_at).length;

  const kpis = {
    registered: parts.length, completed: count('completed'), in_progress: count(['consented', 'profiled', 'main']),
    withdrawn: count('withdrawn'), completion_rate: started ? count('completed') / started : null,
    answers: resp.length, avg_time_s: mean(resp.map((r) => r.time_total_ms / 1000)),
    accuracy: mean(resp.map((r) => r.auto_score_final)),
    ai_messages: resp.reduce((a, r) => a + r.prompts, 0),
  };

  // Per condition: every dependent variable in the protocol (§8).
  const by_condition = C.map((c) => {
    const M = resp.filter(inC(c));
    return {
      condition: c, participants: new Set(M.map((r) => r.participant_id)).size,
      accuracy: mean(M.map((r) => r.auto_score_final)),
      ai_first_accuracy: c === 1 ? null : mean(M.map((r) => r.ai_first_correct)),
      ai_last_accuracy: c === 3 ? mean(M.map((r) => r.ai_last_correct)) : null,
      accuracy_ai_right: mean(M.filter((r) => !r.ai_misleading).map((r) => r.auto_score_final)),
      accuracy_ai_wrong: mean(M.filter((r) => r.ai_misleading).map((r) => r.auto_score_final)),
      overreliance: c === 1 ? null : mean(M.map((r) => r.followed)),
      quality: mean(M.map((r) => r.quality)),
      confidence: mean(M.map((r) => r.confidence_final)),
      effort: mean(M.map((r) => r.mental_effort)),
      time_s: mean(M.map((r) => r.time_total_ms / 1000)),
      feedback_rounds: c === 3 ? mean(M.map((r) => r.feedback_rounds)) : null,
    };
  });

  const c3 = resp.filter(inC(3));
  const summary = {
    // RQ1 / H1: C2 → C3 ; RQ2: C1 → C3 ; RQ3: C1 → C2 (paired sign tests on per-person accuracy).
    rq1: paired(byPerson, acc, inC(2), inC(3)),
    rq2: paired(byPerson, acc, inC(1), inC(3)),
    rq3: paired(byPerson, acc, inC(1), inC(2)),
    // RQ4 / H2: does negotiation improve the AI's own answer? AI first → AI after negotiation, then → human final (C3).
    rq4: { ai_first: mean(c3.map((r) => r.ai_first_correct)), ai_last: mean(c3.map((r) => r.ai_last_correct)), human_final: mean(c3.map((r) => r.auto_score_final)),
      negotiation: transitions(c3, 'ai_first_correct', 'ai_last_correct'),
      review: transitions(c3, 'ai_last_correct', 'auto_score_final') },
    // RQ5 / H3: deliberate AI errors — accuracy on the misleading items, C2 vs C3 (C1 = same items without AI).
    rq5: { by_condition: C.map((c) => ({ condition: c, ...mean(resp.filter((r) => r.condition === c && r.ai_misleading).map((r) => r.auto_score_final)) })),
      followed: { 2: mean(resp.filter((r) => r.condition === 2).map((r) => r.followed)), 3: mean(resp.filter((r) => r.condition === 3).map((r) => r.followed)) },
      paired: paired(byPerson, acc, (r) => r.condition === 2 && r.ai_misleading, (r) => r.condition === 3 && r.ai_misleading),
      caught_by_negotiation: c3.filter((r) => r.ai_misleading && r.ai_first_correct === 0 && r.ai_last_correct === 1).length,
      caught_by_review: c3.filter((r) => r.ai_misleading && r.ai_last_correct === 0 && r.auto_score_final === 1).length,
      c3_items: c3.filter((r) => r.ai_misleading).length },
    // H4: justification quality (0–20, blind human rating).
    h4: { c3_vs_c1: paired(byPerson, metricOf('quality'), inC(1), inC(3)), c3_vs_c2: paired(byPerson, metricOf('quality'), inC(2), inC(3)) },
    // H5: the cost of the human in the loop — effort and time, C3 vs C2.
    h5: { effort: paired(byPerson, metricOf('mental_effort'), inC(2), inC(3)), time: paired(byPerson, (rs) => avg(rs.map((r) => r.time_total_ms / 1000)), inC(2), inC(3)) },
    confidence: C.map((c) => {
      const M = resp.filter((r) => r.condition === c && r.confidence_final != null);
      const conf = avg(M.map((r) => r.confidence_final / 100)), a = avg(M.map((r) => r.auto_score_final));
      return { condition: c, n: M.length, confidence: conf, accuracy: a, gap: conf != null && a != null ? conf - a : null };
    }),
  };

  // Control checks: stage position (learning / fatigue) and question form (difficulty equivalence).
  const by_stage = [1, 2, 3].map((n) => ({ stage: n, accuracy: mean(resp.filter((r) => r.round === n).map((r) => r.auto_score_final)),
    time_s: mean(resp.filter((r) => r.round === n).map((r) => r.time_total_ms / 1000)) }));
  const by_form = [1, 2, 3, 4].map((n) => ({ form: n, accuracy: mean(resp.filter((r) => r.form === n).map((r) => r.auto_score_final)),
    by_condition: C.map((c) => mean(resp.filter((r) => r.form === n && r.condition === c).map((r) => r.auto_score_final)).n) }));
  const by_topic = [...new Set(resp.map((r) => r.topic))].filter(Boolean).map((t) => ({ topic: t,
    by_condition: C.map((c) => mean(resp.filter((r) => r.topic === t && r.condition === c).map((r) => r.auto_score_final))) }));

  const per_person = parts.map((p) => {
    const R = byPerson.get(p.id) ?? [];
    const a = (c) => acc(R.filter(inC(c)));
    return { id: p.id, code: p.code, name: p.display_name, status: p.status, order: JSON.parse(p.condition_order || '[]'), forms: JSON.parse(p.form_order || '[]'),
      c1: a(1), c2: a(2), c3: a(3), answered: R.length,
      followed: R.filter((r) => r.followed === 1).length, met_wrong: R.filter((r) => r.followed != null).length,
      feedback_rounds: R.reduce((x, r) => x + (r.feedback_rounds || 0), 0),
      self_estimate: p.self_estimate_total ? p.self_estimate / p.self_estimate_total : null, actual: acc(R),
      focus_losses: R.reduce((x, r) => x + (r.focus_losses || 0), 0) };
  }).filter((x) => x.answered);
  const est = per_person.filter((p) => p.self_estimate != null && p.actual != null);
  summary.self_estimate = { n: est.length, estimated: avg(est.map((p) => p.self_estimate)), actual: avg(est.map((p) => p.actual)),
    over: est.filter((p) => p.self_estimate > p.actual + 0.1).length, under: est.filter((p) => p.self_estimate < p.actual - 0.1).length };
  summary.integrity = { people_left_page: per_person.filter((p) => p.focus_losses > 0).length, total: per_person.reduce((a, p) => a + p.focus_losses, 0) };

  const crit = all(`SELECT c.* FROM critical_evaluations c JOIN responses r ON r.id = c.response_id WHERE r.form IS NOT NULL`)
    .filter((c) => resp.some((r) => r.id === c.response_id));
  const tally = (key, vals) => Object.fromEntries(vals.map((v) => [v, crit.filter((c) => c[key] === v).length]));
  const critical = { n: crit.length, agrees: tally('agrees', ['yes', 'partly', 'no']), believes_correct: tally('believes_correct', ['yes', 'unsure', 'no']),
    decision: tally('decision', ['accept', 'modify', 'reject']) };

  const rater = one(`SELECT COUNT(*) AS total, SUM(completed_at IS NOT NULL) AS done FROM eval_assignments`);
  rater.multi_rated = one(`SELECT COUNT(*) AS n FROM (SELECT response_id FROM eval_assignments WHERE completed_at IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1)`).n;

  const interpretation = aggregateInterpretation({ summary, by_condition, kpis });
  return { summary, kpis, by_condition, by_stage, by_form, by_topic, per_person, critical, rater, interpretation,
    ai_provider: getSetting('ai_provider'), generated_at: new Date().toISOString() };
}
