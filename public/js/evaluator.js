// Human evaluator: blind rubric scoring of assigned answers.
import { api, html, raw, mount, $, busy, toast, LOGO, dt, logout } from './core.js';

let root, me;

export function evaluatorApp(el, user) {
  root = el; me = user;
  window.onhashchange = route;
  route();
}

function shell(body) {
  return html`<div class="shell">
    <aside class="sidebar">${LOGO}
      <nav class="nav"><a href="#/" aria-current="page">Scoring queue</a></nav>
      <div class="sidebar-foot"><div class="who">Signed in as <strong>${me.username}</strong><br><span class="small">Evaluator</span></div><button class="btn btn-ghost btn-sm" id="signout">Sign out</button></div>
    </aside><main class="content fade-in">${body}</main></div>`;
}
function show(body) { mount(root, shell(body)); $('#signout').onclick = logout; }

async function route() {
  const m = location.hash.match(/^#\/a\/(\d+)/);
  show(html`<div class="skeleton" style="height:300px"></div>`);
  try { m ? await scoring(Number(m[1])) : await queue(); }
  catch (e) { show(html`<div class="alert bad">${e.message}</div>`); }
}

async function queue() {
  const q = await api('GET', '/api/eval/queue');
  const open = q.filter((a) => !a.completed_at);
  show(html`<div class="page-h"><div><h1>Scoring queue</h1><p>${open.length} to score · ${q.length - open.length} completed</p></div>
    ${open.length > 0 && html`<a class="btn btn-primary" href="#/a/${open[0].id}">Start next</a>`}</div>
    <div class="alert info" style="margin-bottom:1rem">Answers are shown without participant identity, experimental condition or AI transcripts, so that scoring stays blind. Score each answer only against the rubric.</div>
    <div class="card" style="padding:0">${q.length ? html`<div class="table-wrap" style="border:0"><table><thead><tr><th>#</th><th>Question</th><th>Topic</th><th>Status</th><th></th></tr></thead><tbody>
      ${q.map((a) => html`<tr><td class="mono">${a.id}</td><td>${a.title}</td><td><span class="badge blue">${a.topic || ''}</span></td>
        <td>${a.completed_at ? html`<span class="badge good">Scored ${dt(a.completed_at)}</span>` : html`<span class="badge warn">To score</span>`}</td>
        <td class="num"><a class="btn btn-ghost btn-sm" href="#/a/${a.id}">${a.completed_at ? 'Review' : 'Score'}</a></td></tr>`)}
      </tbody></table></div>` : html`<div class="empty"><strong>Nothing assigned yet</strong>The research administrator will assign answers to you.</div>`}</div>`);
}

async function scoring(id) {
  const a = await api('GET', `/api/eval/assignments/${id}`);
  const t = a.task;
  show(html`<div class="page-h"><div><a href="#/" class="small">← Back to queue</a><h1 style="margin-top:.25rem">Score answer #${a.id}</h1></div>
      ${a.completed_at && html`<span class="badge good">Previously scored · you can revise</span>`}</div>
    <div class="grid grid-2" style="align-items:start">
      <section class="card stack">
        <div><span class="badge blue">${t.topic || ''}</span> <span class="badge mono">${t.item_code || ''}</span></div>
        <div class="problem">${t.description}</div><h2>${t.title}</h2>
        ${t.options && html`<ol class="option-list">${t.options.map((o, i) => html`<li class="${o === a.answer ? 'is-ai' : ''}"><span class="letter">${'ABCDEFGH'[i]}</span><span>${o}</span>${o === a.answer ? html`<span class="badge blue">Chosen</span>` : ''}</li>`)}</ol>`}
        ${t.correct_answer && html`<p class="small"><strong>Keyed answer:</strong> ${t.correct_answer}</p>`}
        ${t.rationale && html`<p class="small muted"><strong>Reference rationale:</strong> ${t.rationale}</p>`}
        <p class="section-label">Justification to score</p><div class="readonly-answer">${a.justification || '(empty)'}</div>
        <p class="small muted">Score the reasoning in the justification, separately from whether the chosen option is the keyed one.</p>
      </section>
      <section class="card"><form id="f-score">
        <h2>Rubric</h2><p class="muted small">Five criteria, each 0–4 (total 0–20).</p>
        ${a.rubric.map((c) => html`<fieldset class="rubric-row" style="border:0;border-bottom:1px solid var(--border);margin:0;padding:.9rem 0">
          <legend style="font-weight:650">${c.label}</legend><p class="small muted" style="margin:.2rem 0 .5rem">${c.description}</p>
          <div class="scale" style="grid-template-columns:repeat(${c.max_score + 1},1fr)">${Array.from({ length: c.max_score + 1 }, (_, n) =>
            html`<label class="choice"><input type="radio" name="c${c.id}" value="${n}" ${a.scores[c.id] === n ? raw('checked') : ''} required><span>${n}</span></label>`)}</div></fieldset>`)}
        <div class="field" style="margin-top:1rem"><label for="comment">Comments and assessment notes <span class="hint">optional</span></label>
          <textarea id="comment" name="comment" rows="4">${a.comment || ''}</textarea></div>
        <button class="btn btn-primary" type="submit">Save scores</button>
      </form></section></div>`);
  $('#f-score').onsubmit = (e) => {
    e.preventDefault();
    const scores = {};
    for (const c of a.rubric) {
      const v = $(`input[name=c${c.id}]:checked`);
      if (!v) return toast(`Please score “${c.label}”.`, 'bad');
      scores[c.id] = Number(v.value);
    }
    busy(e.submitter, async () => {
      await api('POST', `/api/eval/assignments/${id}`, { scores, comment: $('#comment').value });
      toast('Scores saved.');
      const next = (await api('GET', '/api/eval/queue')).find((x) => !x.completed_at);
      location.hash = next ? `#/a/${next.id}` : '#/';
    });
  };
}
