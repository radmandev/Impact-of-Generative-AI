// Evidence-bound, bilingual result narratives (deterministic templates, not LLM output): every claim is traceable
// to stored metrics, and no participant answer leaves the server.
const pct = (c, t) => (t ? Math.round((c / t) * 100) : null);
const P = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const NAME = { 1: 'working alone', 2: 'taking the AI\'s answer directly', 3: 'working with the AI in the loop' };
const NAME_AR = { 1: 'الحل وحدك', 2: 'أخذ إجابة الذكاء الاصطناعي مباشرة', 3: 'العمل مع الذكاء الاصطناعي ضمن الحلقة' };

export function participantInterpretation(R) {
  const en = [], ar = [];
  const st = Object.fromEntries(R.stages.map((s) => [s.condition, s]));
  const acc = (c) => (st[c] ? pct(st[c].correct, st[c].tasks) : null);
  const line = [1, 2, 3].filter((c) => acc(c) != null);
  if (line.length) {
    en.push(`You answered correctly ${line.map((c) => `${st[c].correct}/${st[c].tasks} when ${NAME[c]}`).join(', ')}.`);
    ar.push(`أجبت إجابة صحيحة عن ${line.map((c) => `${st[c].correct} من ${st[c].tasks} عند ${NAME_AR[c]}`).join('، و')}.`);
  }
  const s3 = st[3];
  if (s3?.tasks && s3.ai_first_correct != null) {
    en.push(`In the human-in-the-loop stage, the AI's first answers were right ${s3.ai_first_correct}/${s3.tasks} times, ${s3.ai_last_correct}/${s3.tasks} after your feedback, and your own final answers ${s3.correct}/${s3.tasks}.`);
    ar.push(`في مرحلة الإنسان ضمن الحلقة، كانت إجابات الذكاء الاصطناعي الأولى صحيحة ${s3.ai_first_correct} من ${s3.tasks}، وأصبحت ${s3.ai_last_correct} من ${s3.tasks} بعد ملاحظاتك، وإجاباتك النهائية ${s3.correct} من ${s3.tasks}.`);
  }
  if (R.misled.total) {
    en.push(`The AI was deliberately wrong on ${R.misled.total} question${R.misled.total === 1 ? '' : 's'} you met with it; your final answer matched its wrong answer ${R.misled.followed} time${R.misled.followed === 1 ? '' : 's'}${R.misled.c3_total ? `, and you corrected it ${R.misled.caught_c3}/${R.misled.c3_total} time${R.misled.c3_total === 1 ? '' : 's'} when working with it in the loop` : ''}.`);
    ar.push(`أخطأ الذكاء الاصطناعي عمدًا في ${R.misled.total} سؤال واجهته معه؛ وطابقت إجابتك النهائية إجابته الخاطئة ${R.misled.followed} مرة${R.misled.c3_total ? `، وصحّحت الخطأ ${R.misled.caught_c3} من ${R.misled.c3_total} عند العمل معه ضمن الحلقة` : ''}.`);
  }
  if (R.self_estimate != null && R.actual_total) {
    en.push(`You estimated ${R.self_estimate}/${R.self_estimate_total} correct; the actual number was ${R.actual_correct}/${R.actual_total}.`);
    ar.push(`قدّرت أنك أجبت ${R.self_estimate} من ${R.self_estimate_total} إجابة صحيحة؛ والعدد الفعلي ${R.actual_correct} من ${R.actual_total}.`);
  }
  en.push('Each stage had only five questions, so these are descriptive results, not a measure of ability.');
  ar.push('كل مرحلة فيها خمسة أسئلة فقط، لذلك هذه نتائج وصفية وليست قياسًا لقدرتك.');
  return { version: 'hitl-v1', en: en.join(' '), ar: ar.join(' ') };
}

const VERB = { higher: ['higher', 'أعلى'], lower: ['lower', 'أقل'], unclear: ['not clearly different', 'غير مختلفة بوضوح'], insufficient: ['not yet testable', 'غير قابلة للاختبار بعد'] };

export function aggregateInterpretation({ summary: S, kpis }) {
  const en = [`This summary covers ${kpis.completed} completed participant${kpis.completed === 1 ? '' : 's'} and ${kpis.answers} answers; paired sign tests, p < .05.`];
  const ar = [`يشمل هذا الملخص ${kpis.completed} مشاركًا مكتملًا و${kpis.answers} إجابة؛ باستخدام اختبار الإشارة المزدوج عند p < .05.`];
  const rq = (x, label, labelAr) => {
    const p = x.p == null ? '' : `, p = ${x.p.toFixed(3)}`;
    en.push(`${label}: accuracy was ${VERB[x.verdict][0]} (${P(x.mean_b)} vs ${P(x.mean_a)}, n = ${x.n}${p}).`);
    ar.push(`${labelAr}: كانت الدقة ${VERB[x.verdict][1]} (${P(x.mean_b)} مقابل ${P(x.mean_a)}، n = ${x.n}${p}).`);
  };
  rq(S.rq1, 'RQ1 human-in-the-loop vs AI directly', 'RQ1 الإنسان ضمن الحلقة مقابل الذكاء الاصطناعي مباشرة');
  rq(S.rq2, 'RQ2 human-in-the-loop vs human alone', 'RQ2 الإنسان ضمن الحلقة مقابل الإنسان وحده');
  const n = S.rq4.negotiation;
  if (n.n) {
    en.push(`RQ4: negotiation changed the AI's answer from wrong to right ${n.fixed} times and from right to wrong ${n.broke} times (AI accuracy ${P(S.rq4.ai_first.mean)} → ${P(S.rq4.ai_last.mean)}; human final ${P(S.rq4.human_final.mean)}).`);
    ar.push(`RQ4: غيّر التفاوض إجابة الذكاء الاصطناعي من خاطئة إلى صحيحة ${n.fixed} مرة ومن صحيحة إلى خاطئة ${n.broke} مرة (دقة الذكاء الاصطناعي ${P(S.rq4.ai_first.mean)} ← ${P(S.rq4.ai_last.mean)}؛ إجابة الإنسان النهائية ${P(S.rq4.human_final.mean)}).`);
  }
  const w = S.rq5.by_condition;
  if (w[1].n || w[2].n) {
    en.push(`RQ5: on deliberately wrong AI answers, accuracy was ${P(w[1].mean)} with the AI used directly and ${P(w[2].mean)} with the human in the loop (${P(w[0].mean)} on the same items without AI).`);
    ar.push(`RQ5: في الإجابات الخاطئة عمدًا كانت الدقة ${P(w[1].mean)} عند استخدام الذكاء الاصطناعي مباشرة و${P(w[2].mean)} مع الإنسان ضمن الحلقة (${P(w[0].mean)} على الأسئلة نفسها بدون ذكاء اصطناعي).`);
  }
  return { en: en.join(' '), ar: ar.join(' '), generated_at: new Date().toISOString() };
}
