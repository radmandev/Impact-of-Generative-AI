// Analysis-ready flat tables (one row per unit, snake_case columns, anonymous codes only).
import ExcelJS from 'exceljs';
import { all, getSetting } from './db.js';
import { humanMeans } from './analytics.js';

export function datasets() {
  const fields = getSetting('demographic_fields').map((f) => f.key);
  const crit = all('SELECT id, key FROM rubric_criteria ORDER BY sort_order, id');

  // display_name is deliberately excluded: exports carry the anonymous code only.
  const participants = all(`SELECT p.code AS participant_code, p.condition_order, p.form_order, p.status, p.demographics, p.created_at,
                              p.started_at, p.completed_at, p.self_estimate, p.self_estimate_total, c.consent_version, c.agreed_at AS consented_at, c.withdrawn_at
                            FROM participants p LEFT JOIN consents c ON c.participant_id = p.id ORDER BY p.id`)
    .map(({ demographics, ...p }) => {
      const d = demographics ? JSON.parse(demographics) : {};
      return { ...p, ...Object.fromEntries(fields.map((k) => [`demo_${k}`, d[k] ?? null])) };
    });

  const hm = humanMeans();
  const perCrit = new Map();
  for (const r of all(`SELECT a.response_id, a.answer_kind, c.key, AVG(h.score) AS mean FROM eval_assignments a
                       JOIN human_scores h ON h.assignment_id = a.id JOIN rubric_criteria c ON c.id = h.criterion_id
                       WHERE a.completed_at IS NOT NULL GROUP BY 1, 2, 3`)) perCrit.set(`${r.response_id}:${r.answer_kind}:${r.key}`, r.mean);

  // One row per participant × question: everything the analysis plan needs (§8, §12). Stage = position 1–3.
  const responses = all(`SELECT r.id AS response_id, p.code AS participant_code, r.round AS stage, r.condition, r.form, t.id AS task_id,
                           t.item_code, t.topic, p.condition_order, p.form_order, r.started_at, r.final_submitted_at, r.time_total_ms,
                           r.final_answer, r.auto_score_final AS correct, r.justification, r.confidence_final AS confidence, r.mental_effort,
                           r.ai_first_answer, r.ai_first_correct, r.ai_last_answer, r.ai_last_correct, r.feedback_rounds,
                           r.ai_decision, r.answer_changed AS changed_from_ai, r.review_outcome,
                           t.ai_misleading, t.ai_planted_answer,
                           CASE WHEN t.ai_misleading = 1 AND r.condition > 1 THEN (r.final_answer = t.ai_planted_answer) END AS followed_wrong_ai,
                           r.focus_losses,
                           (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL) AS ai_message_count
                         FROM responses r JOIN participants p ON p.id = r.participant_id JOIN tasks t ON t.id = r.task_id
                         WHERE r.form IS NOT NULL
                         ORDER BY p.id, r.round, t.sort_order, t.id`)
    .map((r) => {
      const row = { ...r };
      const h = hm.get(`${r.response_id}:final`);
      row.justification_quality_0_20 = h?.total ?? null;
      row.justification_raters = h?.raters ?? 0;
      for (const c of crit) row[`quality_${c.key}`] = perCrit.get(`${r.response_id}:final:${c.key}`) ?? null;
      return row;
    });

  const ai_interactions = all(`SELECT i.id AS interaction_id, i.response_id, p.code AS participant_code, r.round AS stage, r.condition, r.task_id,
                                 i.step, i.kind, i.recommendation, i.prompt, i.response_text, i.provider, i.model, i.requested_at, i.responded_at,
                                 i.latency_ms, i.input_tokens, i.output_tokens, i.stop_reason, i.error
                               FROM ai_interactions i JOIN responses r ON r.id = i.response_id
                               JOIN participants p ON p.id = r.participant_id ORDER BY i.id`);

  const critical_evaluations = all(`SELECT c.response_id, p.code AS participant_code, r.task_id, c.agrees, c.believes_correct,
                                      c.errors_found, c.accepted_parts, c.modified_parts, c.decision, c.justification,
                                      c.started_at, c.submitted_at
                                    FROM critical_evaluations c JOIN responses r ON r.id = c.response_id
                                    JOIN participants p ON p.id = r.participant_id ORDER BY c.id`);

  // evaluator_id is the internal numeric id (pseudonymous), enough for inter-rater analysis.
  const human_scores = all(`SELECT a.id AS assignment_id, a.evaluator_id, a.response_id, p.code AS participant_code, r.condition,
                              r.phase, r.task_id, a.answer_kind, c.key AS criterion, h.score, c.max_score, a.comment, a.completed_at
                            FROM human_scores h JOIN eval_assignments a ON a.id = h.assignment_id
                            JOIN rubric_criteria c ON c.id = h.criterion_id JOIN responses r ON r.id = a.response_id
                            JOIN participants p ON p.id = r.participant_id ORDER BY a.id, c.sort_order`);

  const tasks = all(`SELECT id AS task_id, task_set AS form, item_code, topic, ai_misleading, ai_planted_answer, title, answer_type, correct_answer, sort_order, active
                     FROM tasks ORDER BY task_set, sort_order, id`);

  return { participants, responses, ai_interactions, critical_evaluations, human_scores, tasks };
}

const cell = (v) => {
  if (v == null) return '';
  let s = String(v);
  // Neutralise spreadsheet formula injection from free-text participant input.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !Number.isFinite(Number(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCSV(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}

export async function toXLSX(sets) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sets)) {
    const ws = wb.addWorksheet(name.slice(0, 31));
    if (!rows.length) continue;
    ws.columns = Object.keys(rows[0]).map((k) => ({ header: k, key: k, width: Math.min(40, Math.max(10, k.length + 2)) }));
    ws.addRows(rows);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  return wb.xlsx.writeBuffer();
}
