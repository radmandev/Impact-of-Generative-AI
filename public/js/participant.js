// Participant journey. The server's /api/p/state decides the screen; this file only renders it.
import { api, html, raw, mount, $, $$, busy, toast, confirmBox, LOGO, tm, formData, logout } from './core.js';
import { resultsView, drawResults } from './results.js';

let root, timer, lastKey;
const drafts = new Map(); // unsent answers survive re-renders (e.g. after an AI reply)

export async function participantApp(el) {
  root = el;
  root.oninput = root.onchange = saveDraft;
  // Leaving the page during a task (e.g. to use another AI tool) is recorded as an integrity signal.
  document.onvisibilitychange = () => {
    if (document.visibilityState === 'hidden' && $('#f-final, #f-ai, #f-eval, #to-eval, #send-q'))
      fetch('/api/p/focus-lost', { method: 'POST', keepalive: true, credentials: 'same-origin' });
  };
  render(await api('GET', '/api/p/state'));
}

async function act(btn, path, body) {
  await busy(btn, async () => render(await api('POST', `/api/p/${path}`, body)));
}

function progressInfo(s) {
  if (!s.progress) {
    const pre = { consent: 'Information & consent', profile: 'About you', instructions: 'Instructions' }[s.screen];
    return { label: pre || '', pct: s.screen === 'complete' ? 100 : 3 };
  }
  const { all, stage, stages, stage_tasks: st } = s.progress;
  const label = s.screen === 'round_intro' ? `Stage ${stage} of ${stages}` : s.screen === 'self_estimate' ? 'All stages complete'
    : `Stage ${stage} of ${stages} · question ${st.done + 1} of ${st.total}`;
  return { label, pct: Math.round(((all.done || 0) / (all.total || 1)) * 100) };
}

function shell(s, body, wide = false) {
  const pr = progressInfo(s);
  const ended = ['complete', 'withdrawn'].includes(s.screen);
  return html`
  <header class="p-top"><div class="p-top-inner">
    ${LOGO}
    ${!ended && html`<div class="progress" aria-label="Study progress">
      <div class="progress-label"><span>${pr.label}</span><span>${pr.pct}%</span></div>
      <div class="progress-bar" role="progressbar" aria-valuenow="${pr.pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pr.pct}%"></span></div>
    </div>`}
    <span class="badge" title="Anonymous research ID: ${s.code}" style="${ended ? 'margin-left:auto' : ''}">${s.name}</span>
    ${!ended && html`<button class="btn btn-ghost btn-sm" id="exit">Exit</button><button class="btn btn-ghost btn-sm" id="withdraw">Withdraw</button>`}
    ${ended && html`<button class="btn btn-ghost btn-sm" id="signout">Sign out</button>`}
  </div></header>
  <main class="p-main stage-${s.screen} ${wide ? 'wide' : ''} fade-in">${body}</main>`;
}

function render(s) {
  clearInterval(timer);
  if (s.screen !== 'task') document.onkeydown = null;
  const screens = { consent, profile, instructions, round_intro: roundIntro, task, self_estimate: selfEstimate, complete, withdrawn };
  const [body, wide] = [].concat(screens[s.screen](s));
  mount(root, shell(s, body, wide));
  const w = $('#withdraw');
  if (w) w.onclick = async () => {
    if (await confirmBox('Withdraw from the study?', 'You can withdraw at any time without giving a reason. You will not be able to continue afterwards. The research team will handle your data as described in the participant information.', 'Withdraw', 'btn-danger'))
      act(w, 'withdraw');
  };
  // Exit keeps the session: progress is saved and the home page offers "Continue".
  const ex = $('#exit');
  if (ex) ex.onclick = async () => {
    if (!(await confirmBox('Exit to the home page?', 'Your progress is saved. You can continue later from the home page in this browser.', 'Exit'))) return;
    document.onvisibilitychange = null; // leaving on purpose is not a focus loss
    location.hash = '#/home';
    location.reload();
  };
  const so = $('#signout');
  if (so) so.onclick = logout;
  bind[s.screen]?.(s);
  const key = `${s.screen}:${s.response?.id}:${s.response?.step}`;
  if (key !== lastKey) window.scrollTo({ top: 0 });
  lastKey = key;
}
const bind = {};

// ---------- pre-task screens ----------
let consentStage = 'info';
function consent(s) {
  if (consentStage === 'info') return html`<div class="study-hero">
    <section class="card study-copy">
      <div class="hero-kicker"><span class="hero-kicker-icon">✦</span> Research experience <span class="hero-kicker-dot"></span> Step 1 of 2</div>
      <div class="hero-title-row"><span class="hero-title-orb" aria-hidden="true">✦</span><p class="section-label" style="margin:0">Participant information</p></div>
      <h1>${s.study_title}</h1>
      <p class="pre hero-description">${s.study_info}</p>
      <div class="hero-actions"><button class="btn btn-primary btn-hero" id="next">Continue to consent <span aria-hidden="true">→</span></button><span class="hero-saved">⌁ Your progress is saved automatically</span></div>
      <div class="hero-flow" aria-label="Study flow"><span class="is-now"><i>1</i> Read &amp; consent</span><b></b><span><i>2</i> Your profile</span><b></b><span><i>3</i> Problem-solving</span></div>
    </section>
    <aside class="study-art" aria-label="Research study visual">
      <div class="art-glow"></div>
      <div class="art-grid"></div>
      <div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div>
      <div class="ai-core"><span class="core-spark">✦</span><strong>AI</strong><small>LAB</small></div>
      <div class="art-card art-card-top"><span class="art-card-icon">⌁</span><div><b>Think freely</b><small>Your approach matters</small></div></div>
      <div class="art-card art-card-bottom"><span class="art-card-icon">✓</span><div><b>Private by design</b><small>Anonymous research ID</small></div></div>
      <span class="art-sticker art-sticker-one">✦</span><span class="art-sticker art-sticker-two">✺</span>
      <p class="art-caption"><span></span> Independent thinking, thoughtfully studied</p>
    </aside>
  </div>`;
  return html`<div class="card">
    <p class="section-label" style="margin-top:0">Step 2 of 2 · Informed consent <span class="badge">${s.consent_version}</span></p>
    <h1>Consent form</h1>
    <div class="consent-box" tabindex="0">${s.consent_text}</div>
    <label class="check" style="margin-top:1.25rem"><input type="checkbox" id="agree"> I have read and understood the information above, and I agree to take part in this study.</label>
    <div class="row between" style="margin-top:1.5rem">
      <button class="btn btn-ghost" id="back">Back</button>
      <div class="row"><button class="btn btn-ghost" id="decline">I do not wish to take part</button>
      <button class="btn btn-primary" id="agree-btn" disabled>I agree — continue</button></div>
    </div></div>`;
}
bind.consent = () => {
  if ($('#next')) return ($('#next').onclick = () => { consentStage = 'consent'; participantApp(root); });
  $('#back').onclick = () => { consentStage = 'info'; participantApp(root); };
  $('#agree').onchange = (e) => ($('#agree-btn').disabled = !e.target.checked);
  $('#agree-btn').onclick = (e) => act(e.currentTarget, 'consent', { agree: true });
  $('#decline').onclick = async () => {
    if (await confirmBox('Leave the study?', 'No data beyond your participant ID has been recorded. You can close this window.', 'Leave'))
      logout();
  };
};

function profile(s) {
  return html`<div class="card"><h1>About you</h1>
    <p class="muted">A few questions used only to describe the sample. Each has a “Prefer not to say” option where appropriate.</p>
    <form id="profile">${s.fields.map((f) => html`<div class="field"><label for="f-${f.key}">${f.label}</label>
      <select id="f-${f.key}" name="${f.key}" required><option value="">Select…</option>${f.options.map((o) => html`<option>${o}</option>`)}</select></div>`)}
      <button class="btn btn-primary" type="submit">Continue</button></form></div>`;
}
bind.profile = () => ($('#profile').onsubmit = (e) => { e.preventDefault(); act(e.submitter, 'profile', { demographics: formData(e.target) }); });

function instructions(s) {
  return html`<div class="card"><h1>Instructions</h1>
    <p class="pre">${s.general}</p>
    <ul class="muted"><li>${s.stages} stages of ${s.per_stage} questions each (${s.stages * s.per_stage} questions in total).</li>
      <li>Each stage explains how you will work in that stage before it starts.</li>
      <li>For every question: choose an answer, justify it, then rate your confidence and mental effort.</li>
      <li>Each question is timed from when it appears. Once you submit an answer you cannot go back.</li>
      <li>At the end you will see a summary of your results.</li></ul>
    <button class="btn btn-primary" id="begin">Continue</button></div>`;
}
bind.instructions = () => ($('#begin').onclick = (e) => act(e.currentTarget, 'start'));

function roundIntro(s) {
  const { stage, stages, stage_tasks: st } = s.progress;
  return html`<div class="card">
    <div class="stepper" aria-label="Stages">${Array.from({ length: stages }, (_, i) => html`<span class="${i + 1 < stage ? 'done' : i + 1 === stage ? 'now' : ''}">Stage ${i + 1}</span>`)}</div>
    <h1>Stage ${stage} of ${stages}</h1>
    <div class="alert info" style="margin:1rem 0"><strong>How you will work in this stage</strong><p class="pre" style="margin:.35rem 0 0">${s.condition_text}</p></div>
    <p class="muted">${st.total} questions in this stage.</p>
    <button class="btn btn-primary" id="start-round">Start stage ${stage}</button></div>`;
}
bind.round_intro = () => ($('#start-round').onclick = (e) => act(e.currentTarget, 'start-round'));

function selfEstimate(s) {
  return html`<div class="card"><h1>One last question</h1>
    <p>You answered <strong>${s.total}</strong> questions in total. Before you see your results:</p>
    <fieldset class="field" style="border:0;padding:0;margin:1rem 0"><legend style="font-weight:600;margin-bottom:.5rem">How many do you think you got right?</legend>
      <div class="scale" style="grid-template-columns:repeat(${Math.min(s.total + 1, 11)},1fr)">${Array.from({ length: s.total + 1 }, (_, n) => html`<label class="choice"><input type="radio" name="estimate" value="${n}"><span>${n}</span></label>`)}</div></fieldset>
    <button class="btn btn-primary" id="send-estimate">See my results</button></div>`;
}
bind.self_estimate = () => ($('#send-estimate').onclick = (e) => {
  const v = $('input[name=estimate]:checked');
  if (!v) return toast('Please choose a number.', 'bad');
  act(e.currentTarget, 'self-estimate', { estimate: Number(v.value) });
});

const complete = (s) => (s.results ? [resultsView(s), true] : html`<div class="card center-hero"><div class="icon" aria-hidden="true">✓</div><h1>Participation complete</h1><p class="pre">${s.message}</p></div>`);
bind.complete = (s) => s.results && drawResults(s.results);
const withdrawn = () => html`<div class="card center-hero"><h1>You have withdrawn</h1><p class="muted">Thank you for your time. Please contact the research team if you have any questions about your data.</p></div>`;

// ---------- task screen ----------
const LET = 'ABCDEFGH';
const STEP_LABEL = { 2: { ai: 'The AI answers', final: 'Justify the answer' }, 3: { ai: 'Discuss with the AI', evaluate: 'Critical review', final: 'Your final answer' } };

function banner(s) {
  const st = s.response.step;
  if (s.condition === 1) return html`<div class="mode-banner mode-independent">✎ Solve this question on your own. No AI assistant in this stage.</div>`;
  if (s.condition === 2) return st === 'ai'
    ? html`<div class="mode-banner mode-ai">✦ Send the question to the AI. Its answer will be your answer for this question.</div>`
    : html`<div class="mode-banner mode-final">✓ The AI has answered. Its answer is your answer: justify it and rate your confidence.</div>`;
  if (st === 'ai') return html`<div class="mode-banner mode-ai">✦ Work with the AI: answer its questions, give feedback and ask it to revise (at least ${s.ai.min_rounds} replies).</div>`;
  if (st === 'evaluate') return html`<div class="mode-banner mode-eval">⚖ Critical review: evaluate the AI's latest answer before deciding.</div>`;
  return html`<div class="mode-banner mode-final">✓ Decide your final answer and justify it.</div>`;
}

function stepper(s) {
  if (s.flow.length < 2) return '';
  const i = s.flow.indexOf(s.response.step);
  return html`<div class="stepper" aria-label="Steps for this question">${s.flow.map((st, j) =>
    html`<span class="${j < i ? 'done' : j === i ? 'now' : ''}" ${j === i ? raw('aria-current="step"') : ''}>${j + 1}. ${STEP_LABEL[s.condition][st]}</span>`)}</div>`;
}

const optionList = (t, highlight) => html`<ol class="option-list" type="A">${t.options.map((o, i) =>
  html`<li class="${o === highlight ? 'is-ai' : ''}"><span class="letter">${LET[i]}</span><span>${o}</span>${o === highlight ? html`<span class="badge blue">AI's current answer</span>` : ''}</li>`)}</ol>`;

function answerChoices(t, key) {
  const v = drafts.get(key);
  return html`<fieldset class="field" style="border:0;padding:0;margin:0 0 1rem"><legend style="font-weight:600;margin-bottom:.4rem">Your answer</legend>
    <div class="choices" role="radiogroup">${t.options.map((o, i) =>
    html`<label class="choice choice-lettered"><input type="radio" name="answer" value="${o}" ${o === v ? raw('checked') : ''} data-draft="${key}"><span class="letter" aria-hidden="true">${LET[i]}</span><span>${o}</span></label>`)}</div>
    <p class="small muted" style="margin:.4rem 0 0">Tip: press A–${LET[t.options.length - 1]} on your keyboard to choose.</p></fieldset>`;
}

const radios = (name, label, opts, key) => html`<fieldset class="field" style="border:0;padding:0;margin:0 0 1rem"><legend style="font-weight:600;font-size:.88rem;margin-bottom:.4rem">${label}</legend>
  <div class="choices" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">${Object.entries(opts).map(([v, l]) =>
    html`<label class="choice"><input type="radio" name="${name}" value="${v}" ${drafts.get(`${key}:${name}`) === v ? raw('checked') : ''} data-draft="${key}:${name}"> ${l}</label>`)}</div></fieldset>`;

const effortScale = (key) => html`<fieldset class="field" style="border:0;padding:0;margin:1.25rem 0 1rem">
  <legend style="font-weight:600;font-size:.88rem;margin-bottom:.4rem">How much mental effort did you invest in this question?</legend>
  <div class="scale">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => html`<label class="choice"><input type="radio" name="mental_effort" value="${n}" ${drafts.get(`${key}:effort`) === String(n) ? raw('checked') : ''} data-draft="${key}:effort"><span>${n}</span></label>`)}</div>
  <div class="scale-labels"><span>Very, very low</span><span>Very, very high</span></div></fieldset>`;

// Confidence: an explicit click is required (no default position), 0–100% in steps of 10.
const confidenceScale = (key) => html`<fieldset class="field confidence" style="border:0;padding:0;margin:1.25rem 0 1rem">
  <legend style="font-weight:600;font-size:.88rem;margin-bottom:.4rem">How sure are you that this answer is correct?</legend>
  <div class="scale scale-11">${[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((n) => html`<label class="choice"><input type="radio" name="confidence" value="${n}" ${drafts.get(`${key}:conf`) === String(n) ? raw('checked') : ''} data-draft="${key}:conf"><span>${n}%</span></label>`)}</div>
  <div class="scale-labels"><span>Just guessing</span><span>Completely sure</span></div></fieldset>`;

const ta = (name, label, key, hint = '', rows = 3) => html`<div class="field"><label for="ev-${name}">${label} ${hint && html`<span class="hint">${hint}</span>`}</label>
  <textarea id="ev-${name}" name="${name}" rows="${rows}" data-draft="${key}:${name}">${drafts.get(`${key}:${name}`) ?? ''}</textarea></div>`;

function workArea(s) {
  const { task: t, response: r } = s;
  const k = `${r.id}`;
  if (r.step === 'ai') {
    if (!s.ai.question_sent) return html`${optionList(t)}<div class="row" style="margin-top:1rem"><button class="btn btn-accent" id="send-q">Send the question to the AI</button>
      <span class="small muted">The AI receives the full question and options.</span></div>`;
    const n = r.feedback_rounds, min = s.ai.min_rounds;
    return html`${optionList(t, r.ai_last_answer)}
      <div class="alert info" style="margin-top:1rem">Reply to the AI${window.innerWidth > 960 ? ' on the right' : ' below'}: answer its questions, point out problems, and ask it to revise or explain. <strong>${Math.min(n, min)} of ${min}</strong> required replies done.</div>
      <div class="row" style="margin-top:1rem"><button class="btn btn-primary" id="to-eval" ${n >= min ? '' : raw('disabled')}>Continue to critical review</button>
      ${n < min && html`<span class="muted small">Reply ${min - n} more time${min - n === 1 ? '' : 's'} first.</span>`}</div>`;
  }
  if (r.step === 'evaluate') return html`${optionList(t, r.ai_last_answer)}<p class="section-label">Review the AI's latest answer</p>
    <form id="f-eval">
      ${radios('agrees', 'Do you agree with the AI\'s answer?', { yes: 'Yes', partly: 'Partly', no: 'No' }, `${k}:eval`)}
      ${radios('believes_correct', 'Do you believe it is correct?', { yes: 'Yes', unsure: 'Unsure', no: 'No' }, `${k}:eval`)}
      ${ta('errors_found', 'Did you identify any errors or missing information?', `${k}:eval`, 'Describe them, or write “none”.')}
      ${ta('accepted_parts', 'Which parts of the AI\'s answer did you accept?', `${k}:eval`)}
      ${ta('modified_parts', 'Which parts did you modify or reject?', `${k}:eval`, 'Write “none” if you changed nothing.')}
      ${radios('decision', 'Your decision about the AI\'s answer', { accept: 'Accept', modify: 'Modify', reject: 'Reject' }, `${k}:eval`)}
      ${ta('justification', 'Why did you accept or change it?', `${k}:eval`)}
      <button class="btn btn-primary" type="submit">Submit review</button></form>`;
  // final
  return html`<form id="f-final">
    ${s.locked_answer ? html`<p class="section-label" style="margin-top:0">Your answer in this stage (the AI's answer)</p>${optionList(t, s.locked_answer)}<input type="hidden" name="answer" value="${s.locked_answer}">`
      : answerChoices(t, `${k}:final`)}
    ${ta('justification', s.locked_answer ? 'Justify this answer' : 'Justify your answer', `${k}:final`, (t.instructions || 'In 1–3 sentences, using the stated constraints; mention one trade-off.').replace(/^Select the best answer\.\s*/, ''), 4)}
    ${s.ask_confidence && confidenceScale(`${k}:final`)}
    ${s.ask_mental_effort && effortScale(`${k}:final`)}
    <button class="btn btn-primary" type="submit">Submit answer</button></form>`;
}

function aiPanel(s) {
  if (!s.ai.visible) return '';
  const open = s.ai.available && s.condition === 3 && s.ai.question_sent;
  return html`<aside class="card ai-panel" aria-label="AI assistant">
    <div class="ai-head"><span class="logo-mark" aria-hidden="true">AI</span><div><strong>AI assistant</strong><div class="small muted">Messages and replies are recorded for the study</div></div></div>
    <div class="ai-log" id="ai-log">
      ${!s.ai.chat.length && html`<div class="empty small"><strong>No messages yet</strong>Send the question to the AI to begin.</div>`}
      ${s.ai.chat.map((c) => html`${c.kind === 'question' ? html`<div class="msg user"><em>Question sent to the AI</em><time>${tm(c.requested_at)}</time></div>`
          : html`<div class="msg user">${c.prompt}<time>${tm(c.requested_at)}</time></div>`}
        ${c.error ? html`<div class="msg err">The assistant could not respond. Please try again.</div>`
          : html`<div class="msg ai">${c.response_text}${c.recommendation && html`<div class="ai-rec">Recommends <strong>${LET[s.task.options.indexOf(c.recommendation)]}</strong>: ${c.recommendation}</div>`}<time>${tm(c.responded_at)}</time></div>`}`)}
    </div>
    ${open ? html`<form class="ai-input" id="f-ai"><label class="sr-only" for="prompt">Reply to the AI</label>
        <textarea id="prompt" name="prompt" placeholder="Answer its questions, give feedback, or ask it to revise…" maxlength="4000" data-draft="${s.response.id}:prompt">${drafts.get(`${s.response.id}:prompt`) ?? ''}</textarea>
        <div class="row between"><span class="small muted">Ctrl/⌘ + Enter to send</span><button class="btn btn-accent btn-sm" type="submit">Send</button></div></form>`
      : html`<div class="ai-locked">${s.condition === 2 && s.response.step === 'final' ? 'In this stage the AI answers once; there is no discussion.' : s.ai.question_sent ? 'The AI assistant is closed for this step.' : 'Send the question to start.'}</div>`}
  </aside>`;
}

function task(s) {
  const t = s.task;
  return [html`<div class="task-layout ${s.ai.visible ? '' : 'solo'}">
    <section class="card">
      ${banner(s)}${stepper(s)}
      <div class="task-meta"><span class="badge blue">${t.topic || 'Question'}</span>
        <span class="timer" id="timer" aria-live="off">⏱ <span id="elapsed">0:00</span>${t.time_limit_sec && html`<span class="muted">/ ${Math.round(t.time_limit_sec / 60)} min suggested</span>`}</span></div>
      <div class="problem">${t.description}</div>
      <h2 style="margin:1rem 0 .75rem">${t.title}</h2>
      ${workArea(s)}
    </section>
    ${aiPanel(s)}
  </div>`, s.ai.visible];
}

async function sendToAI(btn, prompt, echo) {
  if (echo) {
    $('#ai-log').insertAdjacentHTML('beforeend', String(html`<div class="msg user">${echo}</div><div class="msg ai typing" aria-label="Assistant is responding"><span></span><span></span><span></span></div>`));
    $('#ai-log').scrollTop = 1e9;
  }
  return busy(btn, async () => {
    try { render(await api('POST', '/api/p/ai', { prompt })); return true; }
    catch (x) { render(await api('GET', '/api/p/state')); throw x; }
  });
}

bind.task = (s) => {
  const offset = Date.parse(s.server_time) - Date.now();
  const start = Date.parse(s.response.started_at);
  const tick = () => {
    const sec = Math.max(0, Math.floor((Date.now() + offset - start) / 1000));
    const el = $('#elapsed');
    if (!el) return clearInterval(timer);
    el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    $('#timer').classList.toggle('over', !!s.task.time_limit_sec && sec > s.task.time_limit_sec);
  };
  tick();
  timer = setInterval(tick, 1000);
  const log = $('#ai-log');
  if (log) log.scrollTop = log.scrollHeight;

  const sq = $('#send-q');
  if (sq) sq.onclick = () => sendToAI(sq, '', 'Question sent to the AI');

  const ff = $('#f-final');
  if (ff) ff.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(ff);
    if (!d.answer) return toast('Please choose an answer.', 'bad');
    if ((d.justification || '').trim().length < s.justification_min) return toast(`Please justify your answer in 1–3 sentences (at least ${s.justification_min} characters).`, 'bad');
    if (s.ask_confidence && d.confidence == null) return toast('Please say how sure you are of your answer.', 'bad');
    if (s.ask_mental_effort && !d.mental_effort) return toast('Please rate your mental effort (1–9).', 'bad');
    if (await confirmBox('Submit your answer?', 'You will move on to the next question and cannot return to this one.', 'Submit'))
      act(e.submitter, 'final', { answer: d.answer, justification: d.justification, mental_effort: d.mental_effort ? Number(d.mental_effort) : undefined,
        confidence: d.confidence == null ? undefined : Number(d.confidence) });
  };
  document.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(TEXTAREA|INPUT|SELECT)$/.test(document.activeElement?.tagName) && document.activeElement.type !== 'radio') return;
    if (document.querySelector('dialog[open]')) return;
    const i = 'abcdefgh'.indexOf(e.key.toLowerCase());
    const opts = $$('#f-final input[type=radio][name=answer]');
    if (i >= 0 && opts[i]) { opts[i].checked = true; opts[i].dispatchEvent(new Event('change', { bubbles: true })); opts[i].focus(); }
  };
  const fe = $('#f-eval');
  if (fe) fe.onsubmit = (e) => { e.preventDefault(); act(e.submitter, 'evaluation', formData(fe)); };
  const te = $('#to-eval');
  if (te) te.onclick = () => act(te, 'to-evaluate');

  const fa = $('#f-ai');
  if (fa) {
    const send = (e) => {
      e?.preventDefault();
      const prompt = $('#prompt').value.trim();
      if (!prompt) return;
      $('#prompt').disabled = true;
      drafts.delete(`${s.response.id}:prompt`);
      sendToAI($('button[type=submit]', fa), prompt, prompt).then((ok) => { if (!ok) drafts.set(`${s.response.id}:prompt`, prompt); });
    };
    fa.onsubmit = send;
    $('#prompt').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); };
  }
};

function saveDraft(e) {
  const k = e.target.dataset?.draft;
  if (k) drafts.set(k, e.target.value);
}
