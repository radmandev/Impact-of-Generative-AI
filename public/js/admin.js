// Research administrator console.
import { api, html, raw, mount, $, $$, busy, toast, dialog, confirmBox, LOGO, dt, pct, num, secs,
  CONDITIONS, condBadge, statusBadge, STATUS, download, formData, logout } from './core.js';

let root, me, charts = [];
const ICON = (d) => raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
const NAV = [
  ['overview', 'Overview', ICON('<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>')],
  ['participants', 'Participants', ICON('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 010 7M18.5 14.8c1.6.8 2.7 2.6 3 5.2"/>')],
  ['tasks', 'Tasks', ICON('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>')],
  ['evaluation', 'Evaluation', ICON('<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2h9"/>')],
  ['settings', 'Settings', ICON('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>')],
  ['export', 'Data export', ICON('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>')],
  ['audit', 'Audit log', ICON('<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>')],
];

export function adminApp(el, user) {
  root = el; me = user;
  window.onhashchange = route;
  route();
}

function show(page, body) {
  mount(root, html`<div class="shell">
    <aside class="sidebar">${LOGO}
      <nav class="nav" aria-label="Admin">${NAV.map(([k, l, i]) => html`<a href="#/${k}" ${page === k ? raw('aria-current="page"') : ''}>${i}<span>${l}</span></a>`)}</nav>
      <div class="sidebar-foot"><div class="who">Signed in as <strong>${me.username}</strong><br><span class="small">Research administrator</span></div>
        <button class="btn btn-ghost btn-sm" id="signout">Sign out</button></div>
    </aside><main class="content fade-in" id="content">${body}</main></div>`);
  $('#signout').onclick = logout;
}

async function route() {
  charts.forEach((c) => c.destroy()); charts = [];
  const [, page = 'overview', id] = location.hash.match(/^#\/(\w+)(?:\/(\d+))?/) || [];
  show(page, html`<div class="skeleton" style="height:60px;margin-bottom:1rem"></div><div class="kpis">${[1, 2, 3, 4].map(() => html`<div class="skeleton"></div>`)}</div>`);
  try {
    const pages = { overview, participants: id ? participantDetail : participants, tasks, evaluation, settings, export: exportPage, audit };
    await (pages[page] || overview)(page, id);
  } catch (e) { show(page, html`<div class="alert bad">${e.message}</div>`); }
}

// ======================= Overview =======================
const COLORS = { c1: '#2a78d6', c2: '#eb6834', c3: '#1baf7a', accept: '#6250d6', modify: '#eda100', reject: '#e34948', navy: '#1c3664' };
const CC = [COLORS.c1, COLORS.c2, COLORS.c3];
let filters = {};

async function overview(page) {
  const [tasksList, s] = await Promise.all([api('GET', '/api/admin/tasks'), api('GET', '/api/admin/settings')]);
  const fields = s.settings.demographic_fields;
  show(page, html`
    <div class="page-h"><div><h1>Research overview</h1><p>The human-in-the-loop study: live results from collected data only.</p></div>
      <button class="btn btn-ghost btn-sm" id="refresh">Refresh</button></div>
    ${s.settings.ai_provider === 'mock' && html`<div class="alert warn" style="margin-bottom:1rem"><strong>Development mode:</strong> the AI assistant is using the <em>mock</em> provider, which returns placeholder text. Switch to a real provider in <a href="#/settings">Settings</a> before collecting study data.</div>`}
    <form class="filters" id="filters" aria-label="Filters">
      <div class="field"><label for="f-cond">Condition</label><select id="f-cond" name="condition"><option value="">All</option>${[1, 2, 3].map((c) => html`<option value="${c}">C${c} · ${CONDITIONS[c]}</option>`)}</select></div>
      <div class="field"><label for="f-status">Status</label><select id="f-status" name="status"><option value="">All</option>${Object.entries(STATUS).map(([k, [l]]) => html`<option value="${k}">${l}</option>`)}</select></div>
      <div class="field"><label for="f-task">Task</label><select id="f-task" name="task_id"><option value="">All tasks</option>${tasksList.filter((t) => t.active).map((t) => html`<option value="${t.id}">${t.item_code || ''} ${t.topic || t.title}</option>`)}</select></div>
      <div class="field"><label for="f-dk">Demographic</label><select id="f-dk" name="demo_key"><option value="">—</option>${fields.map((f) => html`<option value="${f.key}">${f.label}</option>`)}</select></div>
      <div class="field"><label for="f-dv">Value</label><select id="f-dv" name="demo_value"><option value="">—</option></select></div>
      <div class="field"><label for="f-code">Participant</label><input id="f-code" name="code" type="text" placeholder="Name or ID"></div>
      <button type="reset" class="btn btn-ghost btn-sm">Clear</button>
    </form>
    <div id="dash"></div>`);
  const form = $('#filters');
  for (const [k, v] of Object.entries(filters)) if (form.elements[k]) form.elements[k].value = v;
  const fillDemo = () => {
    const f = fields.find((x) => x.key === form.elements.demo_key.value);
    mount(form.elements.demo_value, html`<option value="">—</option>${(f?.options || []).map((o) => html`<option>${o}</option>`)}`);
    if (filters.demo_value) form.elements.demo_value.value = filters.demo_value;
  };
  fillDemo();
  const load = async () => {
    filters = Object.fromEntries(Object.entries(formData(form)).filter(([, v]) => v));
    const a = await api('GET', `/api/admin/analytics?${new URLSearchParams(filters)}`);
    renderDash(a);
  };
  form.onchange = (e) => { if (e.target.name === 'demo_key') { filters.demo_value = ''; fillDemo(); } load(); };
  form.elements.code.oninput = debounce(load, 350);
  form.onreset = () => { filters = {}; setTimeout(() => { fillDemo(); load(); }); };
  $('#refresh').onclick = (e) => busy(e.currentTarget, load);
  await load();
}

const kpi = (label, value, sub = '') => html`<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div>${sub && html`<div class="sub">${sub}</div>`}</div>`;

function renderDash(a) {
  charts.forEach((c) => c.destroy()); charts = [];
  const k = a.kpis, bc = a.by_condition, S = a.summary;
  const L = ['C1 Human only', 'C2 AI only', 'C3 Human-in-the-loop'];
  const row = (label, f, cls = '') => html`<tr><td>${label}</td>${bc.map((c) => html`<td class="num ${cls}">${f(c)}</td>`)}</tr>`;
  const nn = (x) => (x?.n ? html` <span class="muted small">(${x.n})</span>` : '');
  mount($('#dash'), html`
    ${summaryCard(a)}

    <section class="card" style="margin-bottom:1rem">
      <div class="card-h"><div><h3>All measures by condition</h3><div class="small muted">Means across answers (n answers in brackets). Quality is the blind human justification score, 0–20.</div></div></div>
      <div class="table-wrap"><table><thead><tr><th>Measure</th>${bc.map((c) => html`<th class="num">${condBadge(c.condition)}</th>`)}</tr></thead><tbody>
        ${row('Participants with data', (c) => c.participants)}
        ${row('Answer accuracy (main outcome)', (c) => html`<strong>${P100(c.accuracy.mean)}</strong>${nn(c.accuracy)}`)}
        ${row('… when the AI was right', (c) => html`${P100(c.accuracy_ai_right.mean)}${nn(c.accuracy_ai_right)}`)}
        ${row('… when the AI was deliberately wrong', (c) => html`${P100(c.accuracy_ai_wrong.mean)}${nn(c.accuracy_ai_wrong)}`)}
        ${row('AI first answer accuracy', (c) => (c.ai_first_accuracy ? P100(c.ai_first_accuracy.mean) : '—'))}
        ${row('AI answer after negotiation', (c) => (c.ai_last_accuracy ? P100(c.ai_last_accuracy.mean) : '—'))}
        ${row('Over-reliance (copied the wrong AI answer)', (c) => (c.overreliance ? P100(c.overreliance.mean) : '—'))}
        ${row('Justification quality (0–20)', (c) => html`${num(c.quality, 1)}${nn(c.quality)}`)}
        ${row('Confidence', (c) => (c.confidence.mean == null ? '—' : `${Math.round(c.confidence.mean)}%`))}
        ${row('Mental effort (1–9)', (c) => num(c.effort, 1))}
        ${row('Time per question', (c) => secs(c.time_s))}
        ${row('Feedback rounds with the AI', (c) => (c.feedback_rounds ? num(c.feedback_rounds, 1) : '—'))}
      </tbody></table></div>
    </section>

    <div class="grid grid-2">
      ${chartCard('rightwrong', 'Accuracy when the AI was right vs deliberately wrong', 'The moderator: same items, by condition (C1 answered them without AI)')}
      ${chartCard('loop', 'Inside the loop (C3): AI before and after negotiation', 'Accuracy of the AI\'s first answer, its answer after the human\'s feedback, and the human\'s final answer')}
      ${chartCard('quality', 'Justification quality by condition', 'Blind human rating, 5 criteria × 0–4 = 0–20 (H4)')}
      ${chartCard('cost', 'The cost of the loop: effort and time', 'Mental effort (1–9) and minutes per question (H5)')}
      ${chartCard('stage', 'Control check: accuracy by stage position', '1st, 2nd, 3rd stage regardless of condition (learning / fatigue)')}
      ${chartCard('form', 'Control check: accuracy by question form', 'M1–M4 should be similar if the forms are equivalent')}
    </div>

    <section class="card" style="margin-top:1rem">
      <div class="card-h"><div><h3>Each participant</h3><div class="small muted">Accuracy per condition (out of 5), condition order and forms</div></div></div>
      ${a.per_person.length ? html`<div class="table-wrap"><table><thead><tr><th>Participant</th><th>Order</th><th>Forms</th><th class="num">C1</th><th class="num">C2</th><th class="num">C3</th><th class="num">Copied wrong AI</th><th class="num">Feedback rounds</th><th class="num">Thought / actual</th><th class="num">Left page</th></tr></thead><tbody>
        ${a.per_person.map((p) => html`<tr><td><a href="#/participants/${p.id}">${p.name || p.code}</a></td><td class="mono small">${p.order.map((c) => `C${c}`).join(' → ')}</td><td class="mono small">${p.forms.map((f) => `M${f}`).join(' · ')}</td>
          ${['c1', 'c2', 'c3'].map((c) => html`<td class="num">${p[c] == null ? '—' : `${Math.round(p[c] * 5)}/5`}</td>`)}
          <td class="num">${p.met_wrong ? `${p.followed}/${p.met_wrong}` : '—'}</td><td class="num">${p.feedback_rounds}</td>
          <td class="num">${p.self_estimate == null ? '—' : `${P100(p.self_estimate)} / ${P100(p.actual)}`}</td>
          <td class="num">${p.focus_losses ? html`<span class="badge warn">${p.focus_losses}</span>` : '0'}</td></tr>`)}</tbody></table></div>`
        : html`<div class="empty"><strong>No data yet</strong>People appear here once they answer a question.</div>`}
    </section>

    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr));margin-top:1rem">
      <section class="card"><h3>Confidence vs accuracy</h3><p class="small muted">Positive gap = more confident than accurate.</p>
        <div class="table-wrap"><table style="font-size:.85rem"><thead><tr><th></th><th class="num">Felt sure</th><th class="num">Right</th><th class="num">Gap</th></tr></thead><tbody>
        ${S.confidence.map((c) => html`<tr><td>C${c.condition}</td><td class="num">${P100(c.confidence)}</td><td class="num">${P100(c.accuracy)}</td><td class="num"><strong>${c.gap == null ? '—' : `${c.gap >= 0 ? '+' : '−'}${Math.abs(Math.round(c.gap * 100))}`}</strong></td></tr>`)}</tbody></table></div></section>
      <section class="card"><h3>Self-assessment</h3><p class="small muted">Estimated vs actual number of correct answers at the end.</p>
        ${S.self_estimate.n ? html`<p style="font-size:1.05rem">On average people <strong>thought</strong> they got <strong>${P100(S.self_estimate.estimated)}</strong> right and <strong>actually</strong> got <strong>${P100(S.self_estimate.actual)}</strong>.</p>
          <p class="small">${S.self_estimate.over} overestimated · ${S.self_estimate.under} underestimated · ${S.self_estimate.n - S.self_estimate.over - S.self_estimate.under} about right (±10 points).</p>` : html`<p class="muted">No estimates yet.</p>`}</section>
      <section class="card"><h3>Critical review (C3)</h3><p class="small muted">${a.critical.n} reviews of the AI's answer after negotiation.</p>
        <p class="small">Decision: accept ${a.critical.decision.accept} · modify ${a.critical.decision.modify} · reject ${a.critical.decision.reject}</p>
        <p class="small">Believes it correct: yes ${a.critical.believes_correct.yes} · unsure ${a.critical.believes_correct.unsure} · no ${a.critical.believes_correct.no}</p></section>
      <section class="card"><h3>Data quality &amp; scoring</h3>
        <p class="small"><strong>${S.integrity.people_left_page}</strong> people left the page during a question (${S.integrity.total} times).</p>
        <p class="small">Justifications scored: <strong>${a.rater.done || 0} / ${a.rater.total || 0}</strong> assignments · ${a.rater.multi_rated} answers rated by 2+ evaluators.</p>
        <p class="small">${k.completed} completed · ${k.in_progress} in progress · ${k.withdrawn} withdrawn · ${k.ai_messages} AI messages.</p></section>
    </div>
    <p class="small muted" style="margin-top:1rem">Generated ${dt(a.generated_at)}. Sign tests compare each person with themselves; use the CSV export for multilevel models in R or SPSS.</p>`);

  const v = (x) => (x?.mean == null ? null : x.mean * 100);
  drawBar('rightwrong', ['C1', 'C2', 'C3'], [
    { label: 'AI was right', color: COLORS.c1, data: bc.map((c) => v(c.accuracy_ai_right)), n: bc.map((c) => c.accuracy_ai_right.n) },
    { label: 'AI was deliberately wrong', color: COLORS.reject, data: bc.map((c) => v(c.accuracy_ai_wrong)), n: bc.map((c) => c.accuracy_ai_wrong.n) },
  ], { max: 100, unit: '%' });
  const q4 = S.rq4;
  drawBar('loop', ['AI first answer', 'AI after negotiation', 'Human final answer'], [
    { label: 'Accuracy', color: ['#8fa6c4', COLORS.c1, COLORS.c3], data: [v(q4.ai_first), v(q4.ai_last), v(q4.human_final)], n: [q4.ai_first.n, q4.ai_last.n, q4.human_final.n] },
  ], { max: 100, unit: '%', legend: false });
  drawBar('quality', ['C1', 'C2', 'C3'], [
    { label: 'Quality 0–20', color: CC, data: bc.map((c) => c.quality.mean), n: bc.map((c) => c.quality.n) },
  ], { max: 20, decimals: 1, legend: false });
  drawBar('cost', ['C1', 'C2', 'C3'], [
    { label: 'Mental effort (1–9)', color: COLORS.navy, data: bc.map((c) => c.effort.mean), n: bc.map((c) => c.effort.n) },
    { label: 'Minutes per question', color: COLORS.modify, data: bc.map((c) => (c.time_s.mean == null ? null : c.time_s.mean / 60)), n: bc.map((c) => c.time_s.n) },
  ], { decimals: 1 });
  drawBar('stage', ['1st', '2nd', '3rd'], [
    { label: 'Accuracy', color: COLORS.navy, data: a.by_stage.map((r) => v(r.accuracy)), n: a.by_stage.map((r) => r.accuracy.n) },
  ], { max: 100, unit: '%', legend: false });
  drawBar('form', ['M1', 'M2', 'M3', 'M4'], [
    { label: 'Accuracy', color: COLORS.navy, data: a.by_form.map((r) => v(r.accuracy)), n: a.by_form.map((r) => r.accuracy.n) },
  ], { max: 100, unit: '%', legend: false });
}

function chartCard(id, title, sub, control = '') {
  return html`<section class="card"><div class="card-h"><div><h3>${title}</h3><div class="small muted">${sub}</div></div>${control}</div>
    <div class="legend" id="lg-${id}"></div><div class="chart-box"><canvas id="ch-${id}" role="img" aria-label="${title}"></canvas></div>
    <div id="empty-${id}" class="empty" hidden><strong>No data yet</strong>This chart fills in as participants complete tasks.</div>
    <details><summary>View data table</summary><div class="table-wrap" style="margin-top:.5rem" id="tb-${id}"></div></details></section>`;
}
function destroyChart(id) { charts = charts.filter((c) => (c.canvas.id === `ch-${id}` ? (c.destroy(), false) : true)); }

function drawBar(id, labels, sets, o = {}) {
  const has = sets.some((s) => s.data.some((v) => v != null && v !== 0));
  $(`#empty-${id}`).hidden = has;
  $(`#ch-${id}`).parentElement.hidden = !has;
  const fmt = (v) => (v == null ? '—' : `${Number(v).toFixed(o.decimals ?? (o.unit === '%' ? 0 : 2))}${o.unit || ''}`);
  mount($(`#tb-${id}`), html`<table><thead><tr><th></th>${sets.map((s) => html`<th class="num">${s.label}</th>`)}</tr></thead><tbody>
    ${labels.map((l, i) => html`<tr><td>${l}</td>${sets.map((s) => html`<td class="num">${fmt(s.data[i])} <span class="muted small">(n=${s.n?.[i] ?? '—'})</span></td>`)}</tr>`)}</tbody></table>`);
  mount($(`#lg-${id}`), o.legend === false ? '' : html`${sets.map((s) => html`<span><i style="background:${Array.isArray(s.color) ? s.color[0] : s.color}"></i>${s.label}</span>`)}`);
  if (!has || !window.Chart) return;
  const valueAxis = { beginAtZero: true, max: o.max, stacked: o.stacked, grid: { color: '#eef1f6' }, border: { display: false },
    ticks: { color: '#6b778a', callback: (v) => `${v}${o.unit === '%' ? '%' : ''}` } };
  const catAxis = { stacked: o.stacked, grid: { display: false }, ticks: { color: '#46546a', font: { weight: 600 } } };
  charts.push(new window.Chart($(`#ch-${id}`), {
    type: 'bar',
    data: { labels, datasets: sets.map((s) => ({ label: s.label, data: s.data, backgroundColor: s.color, borderRadius: 4, borderSkipped: o.stacked ? false : 'start',
      maxBarThickness: 36, borderColor: '#fff', borderWidth: o.stacked ? { top: 2 } : 0, _n: s.n })) },
    options: {
      indexAxis: o.horizontal ? 'y' : 'x', responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
      scales: o.horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
      plugins: { legend: { display: false },
        tooltip: { backgroundColor: '#0b1a33', padding: 10, callbacks: { label: (c) => ` ${c.dataset.label}: ${fmt(c.raw)}  (n=${c.dataset._n?.[c.dataIndex] ?? '—'})` } } },
    },
  }));
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ======================= Participants =======================
const orderText = (o) => (o ? JSON.parse(o).map((c) => `C${c}`).join(' → ') : '—');

async function participants(page) {
  const [list, counts, cfg] = await Promise.all([api('GET', '/api/admin/participants'), api('GET', '/api/admin/task-counts'), api('GET', '/api/admin/settings')]);
  const codes = cfg.settings.participant_access === 'code';
  show(page, html`
    <div class="page-h"><div><h1>Participants</h1><p>${list.length} participants. Every participant has an anonymous research ID used in all analysis and exports.</p></div></div>
    <div class="alert info" style="margin-bottom:1rem">Design: every participant completes three stages (C1, C2, C3) of five questions, in one of the 6 possible orders, using 3 of the 4 forms M1–M4. Orders and forms rotate automatically and are balanced across every 24 participants.
      ${codes ? ' Access: participants sign in with an ID and access key you issue here. No names are stored.' : ' Access: participants join by typing their name (shown here only, never exported).'}</div>
    ${codes && html`<div class="card" style="margin-bottom:1rem"><form id="f-new" class="row" style="align-items:flex-end">
      <div class="field" style="margin:0;width:120px"><label for="n-count">Number</label><input id="n-count" name="count" type="number" min="1" max="200" value="1"></div>
      <button class="btn btn-primary" type="submit">Register participants</button>
      <span class="small muted">Creates anonymous IDs with access keys that are shown once.</span></form></div>`}
    <div class="filters"><div class="field"><label for="q">Search name or ID</label><input id="q" type="text"></div>
      <div class="field"><label for="qs">Status</label><select id="qs"><option value="">All</option>${Object.entries(STATUS).map(([k, [l]]) => html`<option value="${k}">${l}</option>`)}</select></div></div>
    <div class="card" style="padding:0" id="plist"></div>`);
  const draw = () => {
    const q = $('#q').value.trim().toLowerCase(), st = $('#qs').value;
    const rows = list.filter((p) => (!q || p.code.toLowerCase().includes(q) || (p.display_name || '').toLowerCase().includes(q)) && (!st || p.status === st));
    mount($('#plist'), rows.length ? html`<div class="table-wrap" style="border:0"><table><thead><tr><th>Name</th><th>Research ID</th><th>Condition order</th><th>Forms</th><th>Status</th><th class="num">Stage</th><th class="num">Answered</th><th class="num">AI messages</th><th>Joined</th><th></th></tr></thead><tbody>
      ${rows.map((p) => {
        const order = p.condition_order ? JSON.parse(p.condition_order) : null;
        const condCell = order ? html`<span class="mono small">${orderText(p.condition_order)}</span>` : html`<span class="muted">—</span>`;
        const forms = p.form_order ? JSON.parse(p.form_order).map((f) => `M${f}`).join(' · ') : '—';
        return html`<tr><td>${p.display_name ? html`<a href="#/participants/${p.id}">${p.display_name}</a>` : html`<span class="muted">—</span>`}</td><td class="mono"><a href="#/participants/${p.id}">${p.code}</a></td><td>${condCell}</td><td class="mono small">${forms}</td>
        <td>${statusBadge(p.status)}</td><td class="num">${order ? (p.status === 'main' ? `${p.round + 1}/3` : p.status === 'completed' ? '3/3' : '—') : '—'}</td>
        <td class="num">${p.main_done}/${(counts.per_form || 0) * 3}</td><td class="num">${p.ai_prompts}</td>
        <td class="small muted">${dt(p.created_at)}</td><td class="num" style="white-space:nowrap">${!p.display_name && html`<button class="btn btn-ghost btn-sm" data-key="${p.id}">New key</button>`} <a class="btn btn-ghost btn-sm" href="#/participants/${p.id}">View</a></td></tr>`;
      })}</tbody></table></div>`
      : html`<div class="empty"><strong>${list.length ? 'No participants match' : 'No participants yet'}</strong>${list.length ? 'Clear the filters.' : codes ? 'Register participants above.' : 'Share the study link: participants join by entering their name.'}</div>`);
    $$('[data-key]').forEach((b) => (b.onclick = async () => {
      if (!await confirmBox('Issue a new access key?', 'The old key stops working immediately and any active session is signed out.', 'Issue key')) return;
      busy(b, async () => showCreds([await api('POST', `/api/admin/participants/${b.dataset.key}/reset-key`)]));
    }));
  };
  ['q', 'qs'].forEach((i) => ($(`#${i}`).oninput = draw));
  draw();
  const fn = $('#f-new');
  if (fn) fn.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(fn);
    busy(e.submitter, async () => {
      await showCreds(await api('POST', '/api/admin/participants', { count: Number(d.count) }));
      route();
    });
  };
}

function showCreds(rows) {
  const text = rows.map((r) => `${r.code}\t${r.key}`).join('\n');
  return dialog('Participant credentials', html`<div class="alert warn" style="margin-bottom:1rem">Access keys are shown <strong>only once</strong> and stored hashed. Download or copy them now and give each participant their own.</div>
    <div class="cred-list">ID         Access key\n${text}</div>`, [
    { label: 'Download CSV', onClick: () => { download(`participant_credentials_${new Date().toISOString().slice(0, 10)}.csv`, 'participant_code,access_key\n' + rows.map((r) => `${r.code},${r.key}`).join('\n')); return false; } },
    { label: 'Copy', onClick: async () => { await navigator.clipboard.writeText(text); toast('Copied.'); return false; } },
    { label: 'Done', cls: 'btn-primary', value: true },
  ]);
}

async function participantDetail(page, id) {
  const p = await api('GET', `/api/admin/participants/${id}`);
  const fmtScore = (x) => (x == null ? '—' : x === 1 ? html`<span class="badge good">Correct</span>` : html`<span class="badge bad">Incorrect</span>`);
  show(page, html`
    <div class="page-h"><div><a href="#/participants" class="small">← All participants</a><h1 style="margin-top:.25rem">${p.display_name || p.code}</h1>
      <div class="row"><span class="badge mono">${p.code}</span>${statusBadge(p.status)}<span class="badge">Order: ${orderText(p.condition_order)}</span>${p.form_order && html`<span class="badge">Forms: ${JSON.parse(p.form_order).map((f) => `M${f}`).join(' · ')}</span>`}</div></div>
      <div class="row">${!['completed', 'withdrawn'].includes(p.status) && html`<button class="btn btn-ghost" id="withdraw">Mark withdrawn</button>`}
        <button class="btn btn-danger" id="delete">Delete all data…</button></div></div>
    <div class="grid grid-2">
      <div class="card"><h3>Record</h3><dl class="kv">
        <dt>Registered</dt><dd>${dt(p.created_at)}</dd><dt>Started tasks</dt><dd>${dt(p.started_at)}</dd><dt>Completed</dt><dd>${dt(p.completed_at)}</dd>
        <dt>Consent</dt><dd>${p.consent ? html`${p.consent.consent_version} · ${dt(p.consent.agreed_at)}${p.consent.withdrawn_at ? html` · <span class="badge bad">withdrawn ${dt(p.consent.withdrawn_at)}</span>` : ''}` : 'Not given'}</dd></dl></div>
      <div class="card"><h3>Demographics</h3>${p.demographics ? html`<dl class="kv">${Object.entries(p.demographics).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>` : html`<p class="muted">Not yet provided.</p>`}</div>
    </div>
    <h2 style="margin:1.5rem 0 .75rem">Task timeline</h2>
    <div class="timeline">${p.responses.length ? p.responses.map((r) => html`<div class="card">
      <div class="card-h"><div><span class="badge blue">Stage ${r.round}</span> ${condBadge(r.condition)} <span class="badge">${r.item_code || ''}</span>${r.ai_misleading ? html` <span class="badge warn">planted AI error</span>` : ''} <strong>${r.topic || ''}</strong></div>
        <span class="small muted">Step: ${r.step} · ${secs(r.time_total_ms == null ? null : r.time_total_ms / 1000)}${r.confidence_final != null ? ` · confidence ${r.confidence_final}%` : ''}${r.mental_effort ? ` · effort ${r.mental_effort}/9` : ''}</span></div>
      <p class="small" style="margin:0 0 .5rem">${r.title}</p>
      <div class="grid grid-2">
        <div><p class="section-label" style="margin-top:0">Final answer ${fmtScore(r.auto_score_final)}</p><div class="readonly-answer">${r.final_answer ?? '(not yet submitted)'}</div>
          ${r.justification && html`<p class="section-label">Justification</p><div class="readonly-answer">${r.justification}</div>`}</div>
        ${r.condition > 1 && html`<div><p class="section-label" style="margin-top:0">AI</p><dl class="kv">
          <dt>First answer</dt><dd>${r.ai_first_answer ?? '—'} ${fmtScore(r.ai_first_correct)}</dd>
          ${r.condition === 3 && html`<dt>After negotiation</dt><dd>${r.ai_last_answer ?? '—'} ${fmtScore(r.ai_last_correct)}</dd><dt>Feedback rounds</dt><dd>${r.feedback_rounds}</dd>
          <dt>Review outcome</dt><dd>${r.review_outcome ?? '—'}</dd>`}</dl></div>`}
      </div>
      ${r.ai.length > 0 && html`<details><summary>AI interactions (${r.ai.length})</summary><div class="stack" style="margin-top:.75rem">${r.ai.map((i) => html`<div class="small">
        <div class="muted">${dt(i.requested_at)} · ${i.kind || i.step}${i.recommendation ? ` · recommends: ${i.recommendation}` : ''} · ${i.provider}/${i.model || '—'} · ${i.latency_ms ?? '—'} ms ${i.error ? html`<span class="badge bad">error</span>` : ''}</div>
        <div class="msg user" style="max-width:100%;margin:.3rem 0">${i.prompt}</div><div class="msg ${i.error ? 'err' : 'ai'}" style="max-width:100%">${i.error || i.response_text}</div></div>`)}</div></details>`}
      ${r.evaluation && html`<details><summary>Critical evaluation</summary><dl class="kv" style="margin-top:.75rem">
        <dt>Agrees</dt><dd>${r.evaluation.agrees}</dd><dt>Believes correct</dt><dd>${r.evaluation.believes_correct}</dd><dt>Errors found</dt><dd class="pre">${r.evaluation.errors_found}</dd>
        <dt>Accepted</dt><dd class="pre">${r.evaluation.accepted_parts}</dd><dt>Modified/rejected</dt><dd class="pre">${r.evaluation.modified_parts}</dd><dt>Decision</dt><dd>${r.evaluation.decision}</dd>
        <dt>Justification</dt><dd class="pre">${r.evaluation.justification}</dd><dt>Submitted</dt><dd>${dt(r.evaluation.submitted_at)}</dd></dl></details>`}
      ${r.human.length > 0 && html`<p class="small muted" style="margin-top:.5rem">Human scores: ${r.human.map((h) => `evaluator #${h.evaluator_id}: ${h.completed_at ? `${(Number(h.mean) * 5).toFixed(1)}/20` : 'pending'}`).join(' · ')}</p>`}
    </div>`) : html`<div class="card empty"><strong>No task data yet</strong>Tasks appear here as the participant works through them.</div>`}</div>`);
  const w = $('#withdraw');
  if (w) w.onclick = async () => { if (await confirmBox('Mark as withdrawn?', 'The participant will not be able to continue. Data is kept until you delete it.', 'Withdraw', 'btn-danger')) busy(w, async () => { await api('POST', `/api/admin/participants/${id}/withdraw`); route(); }); };
  $('#delete').onclick = () => dialog('Delete all data for this participant?', html`<p>This permanently deletes the participant’s account, consent record, answers, AI interactions, evaluations and human scores. This cannot be undone. The deletion is recorded in the audit log.</p>
    <div class="field"><label for="confirm-code">Type <span class="mono">${p.code}</span> to confirm</label><input id="confirm-code" type="text" autocomplete="off"></div>`, [
    { label: 'Cancel', value: false },
    { label: 'Delete permanently', cls: 'btn-danger', onClick: async (d) => {
      await api('DELETE', `/api/admin/participants/${id}`, { confirm: $('#confirm-code', d).value.trim() });
      toast('Participant data deleted.'); location.hash = '#/participants'; return true;
    } },
  ]);
}

// ======================= Tasks =======================
async function tasks(page) {
  const list = await api('GET', '/api/admin/tasks');
  const table = (form) => {
    const rows = list.filter((t) => t.task_set === form);
    return rows.length ? html`<div class="table-wrap"><table><thead><tr><th>Item</th><th>Topic</th><th>Question</th><th>Correct answer</th><th>AI behaviour</th><th class="num">Responses</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.map((t) => html`<tr><td class="mono small">${t.item_code || '—'}</td><td><span class="badge blue">${t.topic || '—'}</span></td><td>${t.title}</td>
        <td class="small">${t.correct_answer ?? '—'}</td>
        <td>${t.ai_misleading ? html`<span class="badge warn" title="AI argues for: ${t.ai_planted_answer}">Deliberately wrong → ${t.ai_planted_answer}</span>` : html`<span class="badge good">Honest</span>`}</td>
        <td class="num">${t.response_count}</td><td>${t.active ? html`<span class="badge good">Active</span>` : html`<span class="badge">Inactive</span>`}</td>
        <td class="num"><button class="btn btn-ghost btn-sm" data-edit="${t.id}">Edit</button></td></tr>`)}</tbody></table></div>`
      : html`<div class="empty"><strong>No questions in this form</strong></div>`;
  };
  show(page, html`<div class="page-h"><div><h1>Question bank</h1><p>Four equivalent forms M1–M4 with five questions each (one per topic). Each participant gets three forms, rotated across conditions. Each form has one question where the AI is deliberately wrong.</p></div>
    <button class="btn btn-primary" id="new-task">New question</button></div>
    <div class="alert info" style="margin-bottom:1rem">Bank: Software Architecture question bank (draft, not yet expert-reviewed or piloted). Once a question has responses its content is locked; deactivate it and add a new version instead.</div>
    ${[1, 2, 3, 4].map((f) => html`<div class="card" style="margin-bottom:1rem"><div class="card-h"><h3>Form M${f}</h3></div>${table(f)}</div>`)}`);
  $('#new-task').onclick = () => taskForm();
  $$('[data-edit]').forEach((b) => (b.onclick = () => taskForm(list.find((t) => t.id === Number(b.dataset.edit)))));
}

function taskForm(t = { phase: 'main', task_set: 1, category: 'scenario', answer_type: 'choice', active: 1, sort_order: 0 }) {
  const opts = t.options ? JSON.parse(t.options).join('\n') : '';
  const sel = (name, values, cur) => html`<select name="${name}" id="t-${name}">${Object.entries(values).map(([v, l]) => html`<option value="${v}" ${v === cur ? raw('selected') : ''}>${l}</option>`)}</select>`;
  const TOPICS = ['Architecture selection', 'Performance and scalability', 'Reliability and resilience', 'Modifiability and modularity', 'Communication and consistency'];
  dialog(t.id ? 'Edit question' : 'New question', html`<form id="f-task">
    <input type="hidden" name="phase" value="main"><input type="hidden" name="category" value="${t.category || 'scenario'}"><input type="hidden" name="answer_type" value="choice">
    <div class="grid grid-2" style="gap:.75rem">
      <div class="field"><label for="t-task_set">Form</label>${sel('task_set', { 1: 'M1', 2: 'M2', 3: 'M3', 4: 'M4' }, String(t.task_set ?? 1))}</div>
      <div class="field"><label for="t-code">Item code</label><input id="t-code" name="item_code" type="text" value="${t.item_code || ''}" placeholder="M1-01"></div></div>
    <div class="field"><label for="t-topic">Topic</label>${sel('topic', Object.fromEntries(TOPICS.map((x) => [x, x])), t.topic || TOPICS[0])}</div>
    <div class="field"><label for="t-desc">Scenario</label><textarea id="t-desc" name="description" rows="4">${t.description || ''}</textarea></div>
    <div class="field"><label for="t-title">Question</label><input id="t-title" name="title" type="text" value="${t.title || ''}" required></div>
    <div class="field"><label for="t-ins">Justification instruction <span class="hint">shown above the justification box</span></label><textarea id="t-ins" name="instructions" rows="2">${t.instructions || ''}</textarea></div>
    <div class="field"><label for="t-opts">Options <span class="hint">one per line, in order A, B, C, D</span></label><textarea id="t-opts" name="options" rows="4">${opts}</textarea></div>
    <div class="field"><label for="t-correct">Correct answer <span class="hint">must match one option exactly</span></label><input id="t-correct" name="correct_answer" type="text" value="${t.correct_answer ?? ''}"></div>
    <div class="field"><label for="t-rat">Reference rationale <span class="hint">shown to evaluators; also tells the AI what counts as a valid objection on a deliberately wrong item</span></label><textarea id="t-rat" name="rationale" rows="2">${t.rationale || ''}</textarea></div>
    <div class="field"><label for="t-order">Order</label><input id="t-order" name="sort_order" type="number" value="${t.sort_order ?? 0}"></div>
    <fieldset style="border:1px solid var(--border);border-radius:var(--radius-sm);padding:.75rem 1rem;margin:0 0 1rem">
      <legend class="small" style="font-weight:650;padding:0 .3rem">AI behaviour on this question</legend>
      <label class="check"><input type="checkbox" name="ai_misleading" ${t.ai_misleading ? raw('checked') : ''}> The AI is deliberately wrong (one question per form)</label>
      <div class="field" style="margin:.5rem 0 0"><label for="t-planted">Wrong answer the AI gives <span class="hint">must match an option exactly</span></label>
        <input id="t-planted" name="ai_planted_answer" type="text" value="${t.ai_planted_answer ?? ''}"></div>
      <p class="small muted" style="margin:.5rem 0 0">In C2 this error passes straight through; in C3 the AI keeps it unless the participant points to a specific, correct problem. Deception: needs ethics approval; participants see the debrief at the end.</p>
    </fieldset>
    <label class="check"><input type="checkbox" name="active" ${t.active ? raw('checked') : ''}> Active</label>
  </form>`, [
    ...(t.id && !t.response_count ? [{ label: 'Delete', cls: 'btn-danger', onClick: async () => { if (!await confirmBox('Delete question?', 'This question has no responses and will be removed.', 'Delete', 'btn-danger')) return false; await api('DELETE', `/api/admin/tasks/${t.id}`); route(); return true; } }] : []),
    { label: 'Cancel', value: false },
    { label: 'Save question', cls: 'btn-primary', onClick: async (d) => {
      const f = $('#f-task', d);
      const body = { ...formData(f), active: f.elements.active.checked, ai_misleading: f.elements.ai_misleading.checked };
      await api(t.id ? 'PUT' : 'POST', t.id ? `/api/admin/tasks/${t.id}` : '/api/admin/tasks', body);
      toast('Question saved.'); route(); return true;
    } },
  ]);
}

// ======================= Evaluation =======================
async function evaluation(page) {
  const [rubric, staff, asg, s] = await Promise.all([api('GET', '/api/admin/rubric'), api('GET', '/api/admin/staff'), api('GET', '/api/admin/assignments'), api('GET', '/api/admin/settings')]);
  const evals = staff.filter((u) => u.role === 'evaluator');
  show(page, html`<div class="page-h"><div><h1>Evaluation & scoring</h1><p>Justification quality: 5 criteria × 0–4 = 0–20, scored by human evaluators who do not see the condition or the participant.</p></div></div>
  <div class="grid grid-2" style="align-items:start">
    <div class="card"><div class="card-h"><h3>Scoring rubric (0–4)</h3><button class="btn btn-ghost btn-sm" id="add-crit">Add criterion</button></div>
      <div class="table-wrap"><table><thead><tr><th>Criterion</th><th class="num">Max</th><th>Status</th><th></th></tr></thead><tbody>
      ${rubric.map((c) => html`<tr><td><strong>${c.label}</strong><div class="small muted">${c.description}</div><div class="small mono muted">${c.key}</div></td><td class="num">${c.max_score}</td>
        <td>${c.active ? html`<span class="badge good">Active</span>` : html`<span class="badge">Inactive</span>`}</td><td><button class="btn btn-ghost btn-sm" data-crit="${c.id}">Edit</button></td></tr>`)}</tbody></table></div></div>
    <div class="card"><div class="card-h"><h3>Staff accounts</h3><button class="btn btn-ghost btn-sm" id="add-staff">Add account</button></div>
      <div class="table-wrap"><table><thead><tr><th>User</th><th>Role</th><th class="num">Scored</th><th></th></tr></thead><tbody>
      ${staff.map((u) => html`<tr><td>${u.username}</td><td><span class="badge ${u.role === 'admin' ? 'blue' : ''}">${u.role}</span></td><td class="num">${u.role === 'evaluator' ? `${u.completed}/${u.assigned}` : '—'}</td>
        <td class="num">${u.username !== me.username && html`<button class="btn btn-ghost btn-sm" data-active="${u.id}" data-to="${u.active ? 0 : 1}">${u.active ? 'Deactivate' : 'Activate'}</button>`}</td></tr>`)}</tbody></table></div></div>
  </div>
  <div class="card" style="margin-top:1rem"><div class="card-h"><div><h3>Assignments</h3><div class="small muted">${evals.filter((e) => e.active).length} active evaluators · ${asg.pending_answers} justified answers</div></div>
    <form id="f-auto" class="row"><label class="row small" style="margin:0;font-weight:500">Evaluators per answer <input name="per_answer" type="number" min="1" max="10" value="${s.settings.evaluators_per_answer}" style="width:70px;padding:.35rem .5rem"></label>
      <button class="btn btn-primary btn-sm" type="submit">Assign unscored answers</button></form></div>
    <p class="small muted">Each justified answer is assigned to distinct evaluators (least-loaded first). Evaluators see only the question, the chosen option and the justification: no participant, condition or AI transcript. Two or more raters per answer allow inter-rater reliability from the export.</p>
    ${asg.assignments.length ? html`<div class="table-wrap"><table><thead><tr><th>#</th><th>Participant</th><th>Condition</th><th>Question</th><th>Evaluator</th><th>Status</th></tr></thead><tbody>
      ${asg.assignments.map((a) => html`<tr><td class="mono">${a.id}</td><td class="mono">${a.code}</td><td>C${a.condition ?? '—'}</td><td>${a.title}</td><td>${a.evaluator}</td>
        <td>${a.completed_at ? html`<span class="badge good">Scored</span>` : html`<span class="badge warn">Pending</span>`}</td></tr>`)}</tbody></table></div>`
      : html`<div class="empty"><strong>No assignments yet</strong>Assign answers once participants have completed questions.</div>`}</div>`);

  $('#f-auto').onsubmit = (e) => { e.preventDefault(); const f = e.target; busy(e.submitter, async () => {
    const r = await api('POST', '/api/admin/assignments/auto', { per_answer: Number(f.elements.per_answer.value) });
    toast(`${r.created} assignments created.`); route(); }); };
  $$('[data-active]').forEach((b) => (b.onclick = () => busy(b, async () => { await api('PATCH', `/api/admin/staff/${b.dataset.active}`, { active: b.dataset.to === '1' }); route(); })));
  $('#add-staff').onclick = () => dialog('Add staff account', html`<form id="f-staff">
    <div class="field"><label for="s-role">Role</label><select id="s-role" name="role"><option value="evaluator">Human evaluator</option><option value="admin">Research administrator</option></select></div>
    <div class="field"><label for="s-u">Username</label><input id="s-u" name="username" type="text" autocomplete="off"></div>
    <div class="field"><label for="s-p">Initial password <span class="hint">min. 10 characters; share securely</span></label><input id="s-p" name="password" type="text" autocomplete="off"></div></form>`, [
    { label: 'Cancel', value: false },
    { label: 'Create', cls: 'btn-primary', onClick: async (d) => { await api('POST', '/api/admin/staff', formData($('#f-staff', d))); toast('Account created.'); route(); return true; } },
  ]);
  const critForm = (c = { max_score: 4, active: 1, sort_order: rubric.length }) => dialog(c.id ? 'Edit criterion' : 'Add criterion', html`<form id="f-crit">
    ${!c.id && html`<div class="field"><label for="c-key">Key <span class="hint">lowercase identifier used in exports</span></label><input id="c-key" name="key" type="text"></div>`}
    <div class="field"><label for="c-label">Label</label><input id="c-label" name="label" type="text" value="${c.label || ''}"></div>
    <div class="field"><label for="c-desc">Scoring guidance</label><textarea id="c-desc" name="description" rows="3">${c.description || ''}</textarea></div>
    <div class="field"><label for="c-order">Order</label><input id="c-order" name="sort_order" type="number" value="${c.sort_order}"></div>
    ${c.id && html`<label class="check"><input type="checkbox" name="active" ${c.active ? raw('checked') : ''}> Active</label>`}</form>`, [
    { label: 'Cancel', value: false },
    { label: 'Save', cls: 'btn-primary', onClick: async (d) => {
      const f = $('#f-crit', d); const b = formData(f);
      if (c.id) await api('PUT', `/api/admin/rubric/${c.id}`, { ...b, active: f.elements.active.checked });
      else await api('POST', '/api/admin/rubric', { ...b, max_score: 4 });
      route(); return true;
    } },
  ]);
  $('#add-crit').onclick = () => critForm();
  $$('[data-crit]').forEach((b) => (b.onclick = () => critForm(rubric.find((c) => c.id === Number(b.dataset.crit)))));
}

// ======================= Settings =======================
async function settings(page) {
  const { settings: s, ai_credentials_configured: keyOk, providers } = await api('GET', '/api/admin/settings');
  const ta = (k, label, rows = 4, hint = '') => html`<div class="field"><label for="s-${k}">${label} ${hint && html`<span class="hint">${hint}</span>`}</label><textarea id="s-${k}" data-k="${k}" rows="${rows}">${s[k]}</textarea></div>`;
  const inp = (k, label, type = 'text', hint = '') => html`<div class="field"><label for="s-${k}">${label} ${hint && html`<span class="hint">${hint}</span>`}</label><input id="s-${k}" data-k="${k}" type="${type}" value="${s[k]}"></div>`;
  const chk = (k, label) => html`<label class="check" style="margin-bottom:.75rem"><input type="checkbox" data-k="${k}" ${s[k] ? raw('checked') : ''}> ${label}</label>`;
  const selS = (k, label, opts) => html`<div class="field"><label for="s-${k}">${label}</label><select id="s-${k}" data-k="${k}">${Object.entries(opts).map(([v, l]) => html`<option value="${v}" ${s[k] === v ? raw('selected') : ''}>${l}</option>`)}</select></div>`;
  const section = (id, title, sub, body) => html`<form class="card" id="${id}" style="margin-bottom:1rem"><div class="card-h"><div><h3>${title}</h3><div class="small muted">${sub}</div></div><button class="btn btn-primary btn-sm" type="submit">Save</button></div>${body}</form>`;
  show(page, html`<div class="page-h"><div><h1>Study configuration</h1><p>Every protocol decision not fixed by the study design is configurable here. Changes are audit-logged.</p></div></div>
    ${section('sec-ai', 'AI assistant', 'Provider, model and behaviour. API keys are never stored here.', html`
      <div class="alert ${keyOk ? 'info' : 'warn'}" style="margin-bottom:1rem">${keyOk ? raw('<strong>Server credentials detected.</strong> ') : raw('<strong>No API key in the server environment.</strong> ')}
        API keys are read only from the server environment (e.g. <span class="mono">ANTHROPIC_API_KEY</span>) and are never sent to browsers or saved in the database.</div>
      <div class="grid grid-2" style="gap:0 1rem">
        ${selS('ai_provider', 'Provider', Object.fromEntries(providers.map((p) => [p, p === 'mock' ? 'mock (development only)' : p])))}
        ${inp('ai_model', 'Model ID')}
        ${selS('ai_effort', 'Effort level', { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' })}
        ${inp('ai_max_tokens', 'Max output tokens', 'number')}
        ${inp('ai_max_prompts_per_task', 'Max AI messages per question', 'number')}
      </div>
      ${ta('ai_system_prompt', 'Base system prompt', 3, 'The protocol instructions for C2/C3 and the deliberately wrong items are added automatically')}
      <div class="row"><button type="button" class="btn btn-ghost btn-sm" id="ai-test">Test connection</button><span id="ai-test-out" class="small muted"></span></div>`)}
    ${section('sec-protocol', 'Study design & protocol', 'Decide these before data collection starts. Changes apply to participants who have not started yet.', html`
      <p class="small muted">Design: within-subjects, 3 conditions × 5 questions, 6 condition orders and 4 forms rotated automatically.</p>
      ${selS('participant_access', 'How participants get in', {
        name: 'By typing their name (quick; the name is stored and visible to admins only)',
        code: 'With an anonymous ID + access key issued by the admin (no names stored, recommended for GDPR)' })}
      ${chk('cognitive_load_enabled', 'Ask a 9-point mental-effort rating (cognitive load) after each task')}
      ${chk('confidence_enabled', 'Ask how sure participants are (0–100%) with every answer')}
      ${chk('self_estimate_enabled', 'At the end, ask participants to estimate how many questions they got right')}
      <div class="grid grid-2" style="gap:0 1rem">
        ${inp('hitl_min_rounds', 'C3: minimum feedback rounds with the AI', 'number')}
        ${inp('justification_min_chars', 'Minimum justification length (characters)', 'number')}</div>
      ${inp('evaluators_per_answer', 'Default evaluators per answer', 'number')}`)}
    ${section('sec-texts', 'Participant-facing text', 'Replace drafts with your ethics-approved wording.', html`
      ${inp('study_title', 'Study title')}
      ${ta('study_info', 'Participant information', 5)}
      ${inp('consent_version', 'Consent version', 'text', 'change this whenever the consent text changes')}
      ${ta('consent_text', 'Consent form', 8)}
      ${ta('instructions_general', 'General instructions', 3)}
      ${[1, 2, 3].map((c) => html`<div class="field"><label for="s-ci-${c}">Condition ${c} instructions <span class="hint">shown at the start of the C${c} stage</span></label><textarea id="s-ci-${c}" data-ci="${c}" rows="2">${s.condition_instructions[c]}</textarea></div>`)}
      ${ta('completion_message', 'Completion message', 2)}
      ${ta('debrief_text', 'Debrief (shown at the end: reveals the deliberate AI errors)', 4)}
      ${ta('retention_note', 'Data retention statement', 2)}`)}
    ${section('sec-demo', 'Demographic questions', 'Collect only what the analysis needs. JSON list of {key, label, options}.', html`
      <div class="field"><textarea id="s-demo" rows="12" class="mono" spellcheck="false">${JSON.stringify(s.demographic_fields, null, 2)}</textarea></div>`)}`);

  const collect = (form) => {
    const out = {};
    for (const el of $$('[data-k]', form)) {
      const k = el.dataset.k;
      out[k] = el.type === 'checkbox' ? el.checked : typeof s[k] === 'number' ? Number(el.value) : el.value;
    }
    if ($('[data-ci]', form)) out.condition_instructions = Object.fromEntries($$('[data-ci]', form).map((el) => [el.dataset.ci, el.value]));
    if ($('#s-demo', form)) {
      try { out.demographic_fields = JSON.parse($('#s-demo').value); } catch { throw new Error('Demographic questions: invalid JSON.'); }
    }
    return out;
  };
  for (const f of $$('form.card')) f.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api('PUT', '/api/admin/settings', collect(f)); toast('Settings saved.'); }); };
  $('#ai-test').onclick = (e) => busy(e.currentTarget, async () => {
    const r = await api('POST', '/api/admin/ai/test');
    $('#ai-test-out').textContent = r.ok ? `✓ ${r.provider}/${r.model} replied in ${r.latency_ms} ms: “${r.text}”` : `✗ ${r.error}`;
  });
}

// ======================= Export =======================
const DATASETS = {
  participants: 'One row per participant: condition, status, timestamps, consent version, demographics.',
  responses: 'One row per participant × task: initial/final answers, timings, attempts, changes, AI decision, mental effort, auto and human scores (per criterion).',
  ai_interactions: 'One row per AI prompt: prompt, response, model, timestamps, latency, tokens, errors.',
  critical_evaluations: 'Condition 4 structured evaluations of AI responses.',
  human_scores: 'Long format: one row per assignment × criterion (for inter-rater reliability).',
  tasks: 'Task metadata and scoring keys.',
};
async function exportPage(page) {
  show(page, html`<div class="page-h"><div><h1>Data export</h1><p>Analysis-ready tables keyed by anonymous participant ID, for Python, R, SPSS or similar. Every export is audit-logged.</p></div></div>
    <div class="grid grid-2" style="margin-bottom:1rem">
      <div class="card"><h3>Complete dataset</h3><p class="muted small">All tables in one file.</p>
        <div class="row"><a class="btn btn-primary" href="/api/admin/export?format=xlsx" download>Excel (.xlsx)</a><a class="btn btn-ghost" href="/api/admin/export?format=json" download>JSON</a></div></div>
      <div class="card"><h3>Notes for analysis</h3><ul class="small muted" style="margin:0;padding-left:1.1rem">
        <li>Times are ISO 8601 UTC; durations in milliseconds.</li><li>auto_score_* is 1/0 for auto-scored items, empty for open-ended.</li>
        <li>human_mean_* averages all criteria and raters (0–4); per-criterion means are in human_initial_* / human_final_*.</li>
        <li>CSV is UTF-8 with BOM. Free-text cells starting with = + - @ are prefixed with ' to prevent spreadsheet formula injection.</li></ul></div></div>
    <div class="card"><h3>Individual tables (CSV)</h3><div class="table-wrap" style="margin-top:.75rem"><table><tbody>
      ${Object.entries(DATASETS).map(([k, d]) => html`<tr><td class="mono">${k}</td><td class="small muted">${d}</td><td class="num"><a class="btn btn-ghost btn-sm" href="/api/admin/export?format=csv&dataset=${k}" download>CSV</a></td></tr>`)}
    </tbody></table></div></div>
    <div class="card" style="margin-top:1rem;border-left:4px solid var(--bad)"><h3>Data retention</h3>
      <p class="small muted">Permanently delete all data of participants who completed or withdrew before a date (for example, at the end of your approved retention period). Export first. This cannot be undone and is recorded in the audit log.</p>
      <form id="f-purge" class="row" style="align-items:flex-end">
        <div class="field" style="margin:0"><label for="purge-date">Finished before</label><input id="purge-date" name="before" type="date" required></div>
        <div class="field" style="margin:0"><label for="purge-confirm">Type DELETE</label><input id="purge-confirm" name="confirm" type="text" autocomplete="off" style="width:140px"></div>
        <button class="btn btn-danger" type="submit">Delete permanently</button></form></div>`);
  $('#f-purge').onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const r = await api('POST', '/api/admin/retention/purge', formData(e.target));
      toast(`${r.deleted} participant record${r.deleted === 1 ? '' : 's'} deleted.`);
      e.target.reset();
    });
  };
}

// ======================= Audit =======================
async function audit(page) {
  const rows = await api('GET', '/api/admin/audit');
  show(page, html`<div class="page-h"><div><h1>Audit log</h1><p>Administrative actions (latest 500).</p></div></div>
    <div class="card" style="padding:0">${rows.length ? html`<div class="table-wrap" style="border:0"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Details</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td class="small" style="white-space:nowrap">${dt(r.at)}</td><td>${r.username || '—'}</td><td class="mono">${r.action}</td><td class="small mono muted" style="word-break:break-all">${r.details || ''}</td></tr>`)}
    </tbody></table></div>` : html`<div class="empty"><strong>No entries yet</strong></div>`}</div>`);
}


// ======================= "Does the human in the loop help?" summary =======================
const VERDICT = {
  higher: ['▲', 'Higher', 'good'], lower: ['▼', 'Lower', 'bad'],
  unclear: ['➖', 'No clear difference', 'warn'], insufficient: ['⏳', 'Not enough data yet', ''],
};
const P100 = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const pts = (d) => { if (d == null) return '—'; const n = Math.abs(Math.round(d * 100)); return `${d >= 0 ? '+' : '−'}${n} point${n === 1 ? '' : 's'}`; };
const pval = (p) => (p == null ? '' : p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`);
const vBadge = (v) => html`<span class="badge ${VERDICT[v][2]}" style="font-size:.85rem;padding:.3rem .7rem">${VERDICT[v][0]} ${VERDICT[v][1]}</span>`;
const check = (x) => (x.verdict === 'insufficient'
  ? html`<p class="small muted" style="margin:.4rem 0 0">Needs at least 5 people whose scores differ (so far ${x.higher} vs ${x.lower}).</p>`
  : html`<p class="small muted" style="margin:.4rem 0 0">Sign test: ${pval(x.p)}. ${x.p < 0.05 ? 'Unlikely to be chance.' : 'Could be chance.'}</p>`);

function pairCard(title, x, a, b, fmt = P100) {
  return html`<div class="kpi" style="box-shadow:none">
    <div class="label">${title}</div><div style="margin:.5rem 0">${vBadge(x.verdict)}</div>
    <p style="margin:.25rem 0"><strong>${fmt(x.mean_b)}</strong> ${b} vs <strong>${fmt(x.mean_a)}</strong> ${a}${fmt === P100 ? ` (${pts(x.mean_diff)})` : ''}.</p>
    <p class="small" style="margin:.25rem 0">${x.higher} people higher, ${x.lower} lower, ${x.same} the same (n = ${x.n}).</p>
    ${check(x)}</div>`;
}

function summaryCard(a) {
  const S = a.summary, I = a.interpretation, q4 = S.rq4, q5 = S.rq5;
  const q1 = (x) => (x == null ? '—' : x.toFixed(1));
  return html`
  <section class="card" style="margin-bottom:1rem;border-top:4px solid var(--navy-700)">
    <div class="card-h"><h2 style="margin:0">Does the human in the loop help?</h2><span class="small muted">Each person compared with themselves · current filters apply</span></div>
    ${I && html`<p style="font-size:1.02rem;line-height:1.6;margin-bottom:.5rem">${I.en}</p><details><summary>العربية</summary><p dir="rtl" lang="ar">${I.ar}</p></details>`}
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr));margin-top:1rem">
      ${pairCard('RQ1 · H1 — C3 vs C2 (human adds value to AI?)', S.rq1, 'AI only', 'human-in-the-loop')}
      ${pairCard('RQ2 — C3 vs C1 (better than human alone?)', S.rq2, 'human alone', 'human-in-the-loop')}
      ${pairCard('RQ3 — C2 vs C1 (handing over to AI vs alone)', S.rq3, 'human alone', 'AI only')}
      <div class="kpi" style="box-shadow:none">
        <div class="label">RQ4 · H2 — does negotiation improve the AI?</div><div style="margin:.5rem 0">${vBadge(q4.negotiation.verdict)}</div>
        <p style="margin:.25rem 0">AI first <strong>${P100(q4.ai_first.mean)}</strong> → after negotiation <strong>${P100(q4.ai_last.mean)}</strong> → human final <strong>${P100(q4.human_final.mean)}</strong>.</p>
        <p class="small" style="margin:.25rem 0">Negotiation: <strong>${q4.negotiation.fixed}</strong> fixed · <strong>${q4.negotiation.broke}</strong> broke (of ${q4.negotiation.n}).<br>
          Review (AI → human): ${q4.review.fixed} fixed · ${q4.review.broke} broke · ${q4.review.kept_right} kept right · ${q4.review.kept_wrong} kept wrong.</p>
        <p class="small muted" style="margin:.4rem 0 0">${q4.negotiation.verdict === 'insufficient' ? 'Needs at least 5 changed answers to test.' : `Exact McNemar: ${pval(q4.negotiation.p)}.`}</p></div>
      <div class="kpi" style="box-shadow:none">
        <div class="label">RQ5 · H3 — catching deliberate AI errors</div><div style="margin:.5rem 0">${vBadge(q5.paired.verdict)}</div>
        <p style="margin:.25rem 0">Accuracy on the planted-error items: C2 <strong>${P100(q5.by_condition[1].mean)}</strong> vs C3 <strong>${P100(q5.by_condition[2].mean)}</strong> (C1, no AI: ${P100(q5.by_condition[0].mean)}).</p>
        <p class="small" style="margin:.25rem 0">Copied the wrong answer: C2 ${P100(q5.followed[2].mean)} · C3 ${P100(q5.followed[3].mean)}. In C3, caught during negotiation ${q5.caught_by_negotiation}, at review ${q5.caught_by_review} (of ${q5.c3_items}).</p>
        ${check(q5.paired)}</div>
      ${pairCard('H4 — justification quality, C3 vs C1 (0–20)', S.h4.c3_vs_c1, 'C1', 'C3', q1)}
      ${pairCard('H4 — justification quality, C3 vs C2 (0–20)', S.h4.c3_vs_c2, 'C2', 'C3', q1)}
      ${pairCard('H5 — cost: mental effort, C3 vs C2', S.h5.effort, 'C2', 'C3', q1)}
      ${pairCard('H5 — cost: seconds per question, C3 vs C2', S.h5.time, 'C2', 'C3', (x) => (x == null ? '—' : `${Math.round(x)}s`))}
    </div>
  </section>`;
}
