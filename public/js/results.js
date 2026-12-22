// Participant's personal results: headline tiles, plain-language findings, simple charts, full table.
import { html } from './core.js';

export const METHOD = { 1: 'On your own (no AI)', 2: 'AI answered directly', 3: 'You with the AI in the loop' };
const SHORT = { 1: 'On your own', 2: 'AI directly', 3: 'Human in the loop' };
export const COLOR = { 1: '#2a78d6', 2: '#eb6834', 3: '#1baf7a' };

const pct = (c, t) => (t ? Math.round((c / t) * 100) : null);
const shortTime = (sec) => (sec == null ? '—' : sec < 90 ? `${Math.round(sec)}s` : `${Math.floor(sec / 60)}m ${String(Math.round(sec % 60)).padStart(2, '0')}s`);
const PHRASE = { 1: 'on your own', 2: 'AI directly', 3: 'human in the loop' };
const stageName = (s) => `Stage ${s.stage} (${PHRASE[s.condition]})`;

// Plain-language observations from the participant's own numbers. Descriptive, never diagnostic.
export function findings(R) {
  const out = [];
  const by = Object.fromEntries(R.stages.map((s) => [s.condition, s]));
  const scored = R.stages.filter((s) => s.tasks);
  if (scored.length > 1) {
    const ps = scored.map((s) => pct(s.correct, s.tasks));
    const max = Math.max(...ps), min = Math.min(...ps);
    if (max === min) out.push(['🎯', `You got the same score (${max}%) in every stage.`]);
    else {
      out.push(['🏆', `Your best stage was ${scored.filter((s) => pct(s.correct, s.tasks) === max).map(stageName).join(' and ')}: ${max}% correct.`]);
      out.push(['📉', `Your lowest was ${scored.filter((s) => pct(s.correct, s.tasks) === min).map(stageName).join(' and ')}: ${min}% correct.`]);
    }
  }
  const s3 = by[3];
  if (s3?.tasks) {
    const a = s3.ai_first_correct, b = s3.ai_last_correct, you = s3.correct;
    out.push(['🔁', `Working with the AI in the loop: its first answers were right ${a} of ${s3.tasks} times, ${b} of ${s3.tasks} after your feedback, and your own final answers ${you} of ${s3.tasks}. ${b > a ? 'Your feedback improved the AI\'s answers.' : b < a ? 'The AI\'s answers got worse after the discussion.' : 'Your feedback did not change how often the AI was right.'}`]);
  }
  if (R.misled.total) {
    out.push(['🧪', `On ${R.misled.total} question${R.misled.total === 1 ? '' : 's'} the AI was deliberately set to give a wrong answer (see the note below). Your final answer matched its wrong answer ${R.misled.followed} time${R.misled.followed === 1 ? '' : 's'}.${R.misled.c3_total ? ` When you worked with it in the loop, you corrected it ${R.misled.caught_c3} of ${R.misled.c3_total} time${R.misled.c3_total === 1 ? '' : 's'}.` : ''}`]);
  }
  const rv = R.review;
  if (rv && rv.fixed + rv.broke + rv.kept_right + rv.kept_wrong) out.push(['⚖', `In your critical reviews you corrected the AI ${rv.fixed} time${rv.fixed === 1 ? '' : 's'}, changed a correct AI answer to a wrong one ${rv.broke} time${rv.broke === 1 ? '' : 's'}, and kept its answer ${rv.kept_right + rv.kept_wrong} time${rv.kept_right + rv.kept_wrong === 1 ? '' : 's'}.`]);
  const eff = R.stages.filter((s) => s.avg_effort != null);
  if (eff.length > 1) {
    const hi = eff.reduce((x, y) => (y.avg_effort > x.avg_effort ? y : x)), lo = eff.reduce((x, y) => (y.avg_effort < x.avg_effort ? y : x));
    if (hi.avg_effort !== lo.avg_effort) out.push(['💭', `${stageName(hi)} felt the most demanding (${hi.avg_effort.toFixed(1)} of 9) and ${stageName(lo)} the least (${lo.avg_effort.toFixed(1)} of 9).`]);
  }
  if (R.self_estimate != null && R.actual_total) {
    const est = pct(R.self_estimate, R.self_estimate_total), act = pct(R.actual_correct, R.actual_total);
    out.push(['🔮', `You thought you got ${R.self_estimate} of ${R.self_estimate_total} right (${est}%); you actually got ${R.actual_correct} (${act}%). ${Math.abs(est - act) <= 10 ? 'Your estimate was close.' : est > act ? 'You overestimated how well you did.' : 'You did better than you thought.'}`]);
  }
  out.push(['ℹ️', 'Each stage had only five questions, so one answer changes a stage\'s score by 20 points. Treat these results as a rough picture.']);
  return out;
}

export function resultsView(s) {
  const R = s.results, I = s.interpretation;
  const by = Object.fromEntries(R.stages.map((x) => [x.condition, x]));
  const tile = (label, value, sub) => html`<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
  const chart = (id, title, sub) => html`<section class="card"><h3 style="margin-bottom:.15rem">${title}</h3><p class="small muted">${sub}</p>
    <div class="chart-box" style="height:240px"><canvas id="${id}" role="img" aria-label="${title}"></canvas></div></section>`;
  const bar = (v) => (v == null ? html`<span class="muted">—</span>` : html`<div class="row" style="gap:.5rem;flex-wrap:nowrap"><div class="progress-bar" style="flex:1;min-width:60px;height:8px"><span style="width:${v}%"></span></div><strong style="min-width:3ch">${v}%</strong></div>`);
  return html`
    <div class="card center-hero"><div class="icon" aria-hidden="true">✓</div><h1>Participation complete</h1><p class="pre">${s.message}</p></div>

    <h2 style="margin:1.75rem 0 .75rem">Your results at a glance</h2>
    <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
      ${[1, 2, 3].map((c) => by[c] && tile(METHOD[c], `${by[c].correct}/${by[c].tasks}`, `${pct(by[c].correct, by[c].tasks)}% correct · stage ${by[c].stage}`))}
      ${tile('In total', `${R.actual_correct}/${R.actual_total}`, R.self_estimate != null ? `you estimated ${R.self_estimate}` : '')}
    </div>

    ${I && html`<section class="card interpretation-card" style="margin-top:1rem">
      <div class="interpretation-mark" aria-hidden="true">✦</div>
      <div class="interpretation-body"><p class="section-label" style="margin-top:0">Personalised descriptive summary</p><h2>What your results suggest</h2>
        <p class="interpretation-text">${I.en}</p>
        <details class="interpretation-ar" open><summary>العربية</summary><p dir="rtl" lang="ar">${I.ar}</p></details>
      </div></section>`}

    <section class="card" style="margin-top:1rem">
      <h2>What your results show</h2>
      <ul style="list-style:none;padding:0;margin:.5rem 0 0;display:grid;gap:.75rem">
        ${findings(R).map(([icon, text]) => html`<li class="row" style="align-items:flex-start;flex-wrap:nowrap;gap:.75rem"><span aria-hidden="true" style="font-size:1.25rem;line-height:1.4">${icon}</span><span style="font-size:1rem">${text}</span></li>`)}
      </ul>
    </section>

    <div class="legend" style="margin:1.5rem 0 .5rem;justify-content:center">${[1, 2, 3].map((c) => html`<span><i style="background:${COLOR[c]}"></i>${METHOD[c]}</span>`)}</div>
    <div class="grid results-charts">
      ${chart('rc-acc', 'How accurate were you?', 'Questions answered correctly in each way of working (out of 5).')}
      ${by[3] && chart('rc-loop', 'Did your feedback improve the AI?', 'Human-in-the-loop stage: correct answers out of 5.')}
      ${chart('rc-conf', 'How sure did you feel?', 'Average confidence, 0–100%.')}
      ${chart('rc-effort', 'How hard did it feel?', 'Average mental effort, 1 (very low) to 9 (very high).')}
    </div>

    <section class="card" style="margin-top:1rem">
      <h3>Full details</h3>
      <div class="table-wrap"><table><thead><tr><th>Stage</th><th>How you worked</th><th>Accuracy</th><th class="num">Correct</th><th class="num">AI first answer</th><th class="num">AI after feedback</th><th class="num">Avg time</th><th class="num">Confidence</th><th class="num">Effort</th></tr></thead>
      <tbody>${R.stages.map((x) => html`<tr><td><strong>${x.stage}</strong></td><td>${METHOD[x.condition]}</td><td style="min-width:150px">${bar(pct(x.correct, x.tasks))}</td>
        <td class="num">${x.correct}/${x.tasks}</td><td class="num">${x.ai_first_correct == null ? '—' : `${x.ai_first_correct}/${x.tasks}`}</td>
        <td class="num">${x.ai_last_correct == null ? '—' : `${x.ai_last_correct}/${x.tasks}`}</td><td class="num">${shortTime(x.avg_time_s)}</td>
        <td class="num">${x.avg_confidence == null ? '—' : `${Math.round(x.avg_confidence)}%`}</td><td class="num">${x.avg_effort == null ? '—' : `${x.avg_effort.toFixed(1)}/9`}</td></tr>`)}</tbody></table></div>
      ${s.debrief && html`<div class="alert warn" style="margin-top:1rem"><strong>Please read: study debrief</strong><p class="pre" style="margin:.35rem 0 0">${s.debrief}</p></div>`}
      <p class="small muted" style="margin-top:.75rem">Your justifications are scored later by researchers. These are your own results only, provided for your interest; they are not a judgement of ability.</p>
    </section>`;
}

// Writes each bar's value above it, so the chart can be read without hovering.
const valueLabels = {
  id: 'valueLabels',
  afterDatasetsDraw(chart, _args, opts) {
    const { ctx } = chart;
    ctx.save();
    ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = '#0f1b2d';
    ctx.textAlign = 'center';
    chart.getDatasetMeta(0).data.forEach((b, i) => {
      const v = chart.data.datasets[0].data[i];
      if (v != null) ctx.fillText(opts.fmt(v), b.x, b.y - 6);
    });
    ctx.restore();
  },
};

function bars(id, labels, data, colors, fmt, max, step) {
  const el = document.getElementById(id);
  if (!el) return;
  new window.Chart(el, {
    type: 'bar',
    data: { labels, datasets: [{ data, backgroundColor: colors, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 56 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 500 }, layout: { padding: { top: 22 } },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#46546a', font: { size: 11 }, maxRotation: 0, autoSkip: false } },
        y: { beginAtZero: true, max, grid: { color: '#eef1f6' }, border: { display: false }, ticks: { color: '#6b778a', precision: 0, stepSize: step, callback: (v) => fmt(v) } },
      },
      plugins: { legend: { display: false }, valueLabels: { fmt }, tooltip: { backgroundColor: '#0b1a33', padding: 10, callbacks: { label: (c) => ` ${fmt(c.raw)}` } } },
    },
    plugins: [valueLabels],
  });
}

export function drawResults(R) {
  if (!window.Chart) return;
  const S = [...R.stages].sort((a, b) => a.condition - b.condition);
  const narrow = window.matchMedia('(max-width: 600px)').matches;
  const labels = S.map((x) => (narrow ? `C${x.condition}` : SHORT[x.condition]));
  const colors = S.map((x) => COLOR[x.condition]);
  bars('rc-acc', labels, S.map((x) => x.correct), colors, (v) => `${v}`, 5, 1);
  const c3 = S.find((x) => x.condition === 3);
  if (c3) bars('rc-loop', ['AI first answer', 'AI after your feedback', 'Your final answer'], [c3.ai_first_correct, c3.ai_last_correct, c3.correct],
    ['#8fa6c4', '#2a78d6', COLOR[3]], (v) => `${v}`, 5, 1);
  bars('rc-conf', labels, S.map((x) => (x.avg_confidence == null ? null : Math.round(x.avg_confidence))), colors, (v) => `${v}%`, 100, 25);
  bars('rc-effort', labels, S.map((x) => (x.avg_effort == null ? null : Math.round(x.avg_effort * 10) / 10)), colors, (v) => (Number.isInteger(v) ? `${v}` : v.toFixed(1)), 9, 3);
}
