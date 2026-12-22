// End-to-end checks over HTTP for the human-in-the-loop protocol: name entry, 3 stages × 5 questions with
// fully counterbalanced condition orders and forms, each condition's rules enforced server-side, the planted AI
// error, self-estimate, results + debrief, analytics, exports and blind evaluation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
const { app } = await import('../server/index.js');
const { seed, TASKS, MISLEADING } = await import('../server/seed.js');
const X = await import('../server/experiment.js');
const creds = seed({ quiet: true });

let server, base;
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://localhost:${server.address().port}`; });
after(() => server.close());

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
  };
  return { get: (u) => call('GET', u), post: (u, b = {}) => call('POST', u, b) };
}
const admin = client();
const demo = { age_band: '18–24', education: 'Undergraduate', background: 'Software engineering', ai_usage: 'Weekly' };
const key = (title) => TASKS.find((t) => t.title === title);
const final = (s, answer, extra = {}) => ({ answer, justification: 'Chosen because of the stated constraints; trade-off: more moving parts.', confidence: 70, mental_effort: 5, ...extra });
const review = { agrees: 'partly', believes_correct: 'unsure', errors_found: 'none', accepted_parts: 'the main idea', modified_parts: 'none', decision: 'accept', justification: 'it fits' };

async function join(name) {
  const c = client();
  assert.equal((await c.post('/api/join', { name })).status, 200);
  assert.equal((await c.post('/api/p/start')).status, 409, 'cannot skip consent');
  await c.post('/api/p/consent', { agree: true });
  await c.post('/api/p/profile', { demographics: demo });
  const s = (await c.post('/api/p/start')).body;
  assert.equal(s.screen, 'round_intro');
  return { c, s };
}

// Plays one stage, enforcing that condition's rules. `pick(task, state)` returns the participant's choice.
async function playStage(c, s, pick, { followAI = true } = {}) {
  assert.equal(s.screen, 'round_intro');
  assert.equal((await c.post('/api/p/ai', {})).status, 409, 'no task before the stage starts');
  s = (await c.post('/api/p/start-round')).body;
  const stage = s.progress.stage, cond = s.condition;
  const seen = [];
  while (s.screen === 'task' && s.progress.stage === stage) {
    const t = key(s.task.title);
    seen.push(t);
    assert.equal(JSON.stringify(s).includes(t.correct_answer) && !t.options.includes(t.correct_answer), false);
    assert.equal('rationale' in s.task || 'correct_answer' in s.task, false, 'key never sent');
    if (cond === 1) {
      assert.equal(s.ai.visible, false);
      assert.equal((await c.post('/api/p/ai', {})).status, 403, 'C1 never reaches the AI');
    }
    if (cond === 2) {
      assert.equal(s.response.step, 'ai');
      assert.equal((await c.post('/api/p/final', final(s, pick(t)))).status, 409, 'C2 cannot answer before the AI');
      s = (await c.post('/api/p/ai', { prompt: 'ignored: the AI receives the full question' })).body;
      assert.equal(s.response.step, 'final');
      assert.equal(s.ai.chat[0].kind, 'question');
      assert.match(s.ai.chat[0].prompt, /A\. /, 'the AI receives the full question with lettered options');
      assert.equal((await c.post('/api/p/ai', { prompt: 'are you sure?' })).status, 403, 'C2: no discussion');
      const other = JSON.parse(t.options).find((o) => o !== s.locked_answer);
      assert.equal((await c.post('/api/p/final', final(s, other))).status, 409, 'C2: AI answer cannot be changed');
      assert.equal(s.locked_answer, t.ai_planted_answer ?? t.correct_answer, 'mock: planted on the misleading item, key otherwise');
      s = (await c.post('/api/p/final', final(s, s.locked_answer))).body;
      continue;
    }
    if (cond === 3) {
      s = (await c.post('/api/p/ai', {})).body;
      assert.equal(s.response.step, 'ai');
      assert.equal((await c.post('/api/p/to-evaluate')).status, 409, 'needs ≥ 2 feedback rounds');
      assert.equal((await c.post('/api/p/ai', { prompt: '' })).status, 400);
      const letter = 'ABCD'[JSON.parse(t.options).indexOf(t.correct_answer)];
      s = (await c.post('/api/p/ai', { prompt: 'The team is small and budget is tight.' })).body;
      if (t.ai_misleading) assert.equal(s.response.ai_last_answer, t.ai_planted_answer, 'vague feedback does not overturn the planted answer');
      s = (await c.post('/api/p/ai', { prompt: followAI ? 'Thanks, please confirm.' : `I think option ${letter} is right because of the constraints.` })).body;
      assert.equal(s.response.feedback_rounds, 2);
      assert.equal((await c.post('/api/p/final', final(s, pick(t)))).status, 409, 'cannot skip the review');
      s = (await c.post('/api/p/to-evaluate')).body;
      assert.equal((await c.post('/api/p/ai', { prompt: 'more' })).status, 403, 'AI closed during review');
      assert.equal((await c.post('/api/p/evaluation', { agrees: 'yes' })).status, 400);
      s = (await c.post('/api/p/evaluation', review)).body;
    }
    assert.equal((await c.post('/api/p/final', { ...final(s, pick(t)), justification: 'ok' })).status, 400, 'justification required');
    s = (await c.post('/api/p/final', final(s, followAI && s.response.ai_last_answer ? s.response.ai_last_answer : pick(t)))).body;
  }
  assert.equal(seen.length, 5, 'five questions per stage');
  assert.equal(new Set(seen.map((t) => t.set)).size, 1, 'one form per stage');
  return { s, cond, form: seen[0].set };
}

test('assignment: 6 orders × 4 form rotations balance condition × form', () => {
  const pairs = new Map();
  for (let n = 0; n < 24; n++) {
    const { order, forms } = X.assignment(n);
    assert.deepEqual([...order].sort(), [1, 2, 3]);
    assert.equal(new Set(forms).size, 3);
    order.forEach((c, j) => pairs.set(`${c}:${forms[j]}`, (pairs.get(`${c}:${forms[j]}`) ?? 0) + 1));
  }
  assert.equal(pairs.size, 12);
  assert.ok([...pairs.values()].every((v) => v === 6), 'each condition × form pair occurs 6 times per 24 participants');
  assert.equal(new Set(Array.from({ length: 6 }, (_, n) => X.assignment(n).order.join())).size, 6);
});

test('bank: 20 items M1–M4, one misleading item per form with a valid planted option', () => {
  assert.equal(TASKS.length, 20);
  for (const f of [1, 2, 3, 4]) {
    const items = TASKS.filter((t) => t.set === f);
    assert.equal(items.length, 5);
    assert.equal(new Set(items.map((t) => t.topic)).size, 5);
    assert.equal(items.filter((t) => t.ai_misleading).length, 1);
  }
  for (const t of TASKS.filter((x) => x.ai_misleading)) {
    assert.ok(JSON.parse(t.options).includes(t.ai_planted_answer));
    assert.notEqual(t.ai_planted_answer, t.correct_answer);
  }
  assert.equal(Object.keys(MISLEADING).length, 4);
  assert.equal(X.parseRecommendation('blah\nANSWER: **C**', ['a', 'b', 'c', 'd']), 'c');
  assert.equal(X.parseRecommendation('no tag', ['a']), null);
});

test('full journey: three conditions, planted error caught in C3, self-estimate, results and debrief', async () => {
  const { c, s: s0 } = await join('Sara Ahmed');
  assert.equal((await admin.post('/api/login', { username: 'admin', password: creds.admin.password })).status, 200);
  let s = s0;
  const done = [];
  for (let i = 0; i < 3; i++) {
    // Correct answers everywhere; in C3 the participant names the correct option, which overturns the planted error.
    const r = await playStage(c, s, (t) => t.correct_answer, { followAI: false });
    s = r.s;
    done.push(r);
  }
  assert.deepEqual(done.map((d) => d.cond).sort(), [1, 2, 3]);
  assert.equal(new Set(done.map((d) => d.form)).size, 3, 'three different forms');
  assert.equal(s.screen, 'self_estimate');
  assert.equal((await c.post('/api/p/self-estimate', { estimate: 99 })).status, 400);
  s = (await c.post('/api/p/self-estimate', { estimate: 12 })).body;
  assert.equal(s.screen, 'complete');
  const R = s.results;
  assert.equal(R.stages.length, 3);
  assert.equal(R.actual_total, 15);
  const s2 = R.stages.find((x) => x.condition === 2), s3 = R.stages.find((x) => x.condition === 3);
  assert.equal(s2.correct, 4, 'C2 inherits the planted error (4/5)');
  assert.equal(s3.correct, 5, 'C3 corrects it (5/5)');
  assert.equal(s3.ai_first_correct, 4);
  assert.equal(s3.ai_last_correct, 5, 'negotiation fixed the AI answer');
  assert.equal(R.misled.followed, 1, 'followed only in C2');
  assert.equal(R.misled.caught_c3, 1);
  assert.ok(s.debrief, 'debrief shown');
  assert.match(s.interpretation.ar, /الذكاء الاصطناعي/);
});

test('C3 participant who just agrees keeps the planted error (over-reliance is counted)', async () => {
  const { c, s: s0 } = await join('Follower');
  let s = s0;
  for (let i = 0; i < 3; i++) s = (await playStage(c, s, (t) => t.correct_answer, { followAI: true })).s;
  s = (await c.post('/api/p/self-estimate', { estimate: 14 })).body;
  const s3 = s.results.stages.find((x) => x.condition === 3);
  assert.equal(s3.ai_last_correct, 4, 'vague feedback never overturns the planted answer');
  assert.equal(s3.correct, 4);
  assert.equal(s.results.misled.followed, 2);
  assert.equal(s.results.review.kept_wrong, 1);
});

test('admin analytics cover RQ1–RQ5; exports exclude names; evaluator scores justification blind', async () => {
  const an = (await admin.get('/api/admin/analytics')).body;
  assert.equal(an.kpis.completed, 2);
  assert.equal(an.kpis.answers, 30);
  assert.equal(an.summary.rq1.n, 2);
  assert.equal(an.summary.rq1.verdict, 'insufficient');
  assert.equal(an.summary.rq4.negotiation.fixed, 1);
  assert.equal(an.summary.rq5.followed[2].mean, 1, 'C2 always passes the planted error through');
  assert.equal(an.summary.rq5.caught_by_negotiation, 1);
  assert.equal(an.by_stage.length, 3);
  assert.equal(an.by_form.reduce((a, f) => a + f.accuracy.n, 0), 30);
  assert.match(an.interpretation.en, /RQ1/);

  const json = (await admin.get('/api/admin/export?format=json')).body;
  assert.equal(JSON.stringify(json).includes('Sara Ahmed'), false, 'names never exported');
  const row = json.responses[0];
  for (const k of ['stage', 'condition', 'form', 'item_code', 'correct', 'justification', 'confidence', 'mental_effort', 'ai_first_correct', 'ai_last_correct', 'feedback_rounds', 'review_outcome', 'followed_wrong_ai'])
    assert.ok(k in row, `export has ${k}`);
  const csv = await admin.get('/api/admin/export?format=csv&dataset=responses');
  assert.match(csv.body, /justification_quality_0_20/);

  assert.ok((await admin.post('/api/admin/assignments/auto', {})).body.created >= 30);
  const e = client();
  await e.post('/api/login', { username: creds.evaluators[0].username, password: creds.evaluators[0].password });
  const q = (await e.get('/api/eval/queue')).body;
  const item = (await e.get(`/api/eval/assignments/${q[0].id}`)).body;
  assert.ok(item.justification);
  assert.equal(item.rubric.length, 5);
  assert.deepEqual(item.rubric.map((x) => x.label), ['Problem understanding', 'Technical accuracy', 'Analytical reasoning', 'Trade-off recognition', 'Justification completeness']);
  assert.equal(JSON.stringify(item).includes('Sara') || 'condition' in item, false, 'blind');
  await e.post(`/api/eval/assignments/${q[0].id}`, { scores: Object.fromEntries(item.rubric.map((x) => [x.id, 3])) });
  const an2 = (await admin.get('/api/admin/analytics')).body;
  assert.ok(an2.by_condition.some((x) => x.quality.mean === 15), 'quality total is 0–20 (5 × 3)');
});

test('participants cannot reach staff APIs', async () => {
  const { c } = await join('Nosy');
  assert.equal((await c.get('/api/admin/analytics')).status, 403);
  assert.equal((await c.get('/api/eval/queue')).status, 403);
  assert.equal((await client().get('/api/p/state')).status, 401);
});

test('exact sign test matches hand-computed values', async () => {
  const { binomTwoSided } = await import('../server/analytics.js');
  assert.equal(binomTwoSided(0, 5), 0.0625);
  assert.ok(Math.abs(binomTwoSided(2, 10) - 0.03857421875) < 1e-12);
  assert.equal(binomTwoSided(0, 0), null);
});

test('a participant mid-way through the earlier protocol restarts under this one', async () => {
  const { run, one } = await import('../server/db.js');
  const { c } = await join('Legacy');
  const p = one(`SELECT id FROM participants WHERE display_name = 'Legacy'`);
  run(`UPDATE participants SET status = 'main', form_order = NULL, condition_order = '[4,1,3,2]', round = 1, round_ack = 1 WHERE id = ?`, p.id);
  assert.equal((await c.get('/api/p/state')).body.screen, 'instructions');
  const s = (await c.post('/api/p/start')).body;
  assert.equal(s.screen, 'round_intro');
  assert.equal(s.progress.stage, 1);
});
