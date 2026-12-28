import React, { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, CircleSlash, Copy, GraduationCap, XCircle } from 'lucide-react';
import {
  EXAM_PASS_COUNT,
  ExamIssue,
  ExamRow,
  GOLDEN_QUESTIONS,
  runCoachExam,
  summarizeExam,
} from '../../core/assistant/coachExam';
import { t } from '../../i18n/t';
import { Button } from '../../shared/ui/Button';
import { Card } from '../../shared/ui/Card';
import { useBudget } from '../../state/BudgetProvider';

const TOTAL = GOLDEN_QUESTIONS.length;

function issueText(issue: ExamIssue): string {
  return issue.kind === 'notice'
    ? t(`assistant.notice.${issue.value}`)
    : t(`settings.exam.issue.${issue.kind}`, { value: issue.value });
}

function stepText(row: ExamRow): string {
  return row.steps
    .map((step) => {
      const args = Object.values(step.args).join(', ');
      return args ? `${step.tool}(${args})` : step.tool;
    })
    .join(' → ');
}

function previousText(row: ExamRow): string {
  const previous = row.question.history?.[0];
  return previous ? t('settings.exam.previous', { question: previous.text }) : '';
}

function scoreText(rows: ExamRow[]): string {
  const { passed, failed, skipped, invented } = summarizeExam(rows);
  return t('settings.exam.score', { passed, failed, skipped, invented, total: TOTAL });
}

function buildReport(rows: ExamRow[]): string {
  const marks = { passed: '✅', failed: '❌', skipped: '⏸' };
  return [
    scoreText(rows),
    ...rows.map((row) =>
      [
        `${marks[row.status]} ${row.question.id}. ${row.question.question}`,
        previousText(row),
        row.answer,
        stepText(row),
        ...row.issues.map(issueText),
      ]
        .filter(Boolean)
        .join('\n   ')
    ),
  ].join('\n\n');
}

export const CoachExamCard: React.FC = () => {
  const { assistantService } = useBudget();
  const [rows, setRows] = useState<ExamRow[]>([]);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const start = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setRows([]);
    setCopied(false);
    setRunning(true);
    await runCoachExam(assistantService, controller.signal, (row) =>
      setRows((prev) => [...prev, row])
    );
    if (abortRef.current === controller) {
      setRunning(false);
    }
  };

  const stop = () => {
    abortRef.current?.abort();
    setRunning(false);
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(buildReport(rows));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const summary = summarizeExam(rows);
  const finished = !running && rows.length > 0;

  return (
    <Card padding="lg" className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">{t('settings.exam.title')}</h2>
          <p className="text-sm text-slate-700">
            {t('settings.exam.description', { total: TOTAL, pass: EXAM_PASS_COUNT })}
          </p>
        </div>
        {running ? (
          <Button variant="secondary" onClick={stop}>
            {t('settings.exam.stop')}
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => void start()}>
            <GraduationCap className="w-4 h-4" />
            {t('settings.exam.start')}
          </Button>
        )}
      </div>

      {running ? (
        <p role="status" className="text-base font-semibold text-teal-900">
          {t('settings.exam.progress', { current: Math.min(rows.length + 1, TOTAL), total: TOTAL })}
        </p>
      ) : null}

      {finished ? (
        <div
          className={`p-3.5 rounded-xl border space-y-1 ${
            summary.success
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          <p className="text-base font-bold">
            {t(
              summary.success
                ? 'settings.exam.success'
                : rows.length < TOTAL || summary.skipped > 0
                ? 'settings.exam.incomplete'
                : 'settings.exam.fail'
            )}
          </p>
          <p className="text-sm tabular-nums">{scoreText(rows)}</p>
        </div>
      ) : null}

      {rows.length > 0 ? (
        <ol className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
          {rows.map((row) => (
            <li key={row.question.id} className="p-3.5 flex items-start gap-3">
              {row.status === 'passed' ? (
                <CheckCircle2 aria-hidden className="w-5 h-5 text-emerald-800 shrink-0 mt-0.5" />
              ) : row.status === 'failed' ? (
                <XCircle aria-hidden className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              ) : (
                <CircleSlash aria-hidden className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1 space-y-1 break-words text-sm text-slate-700">
                <p className="text-base font-semibold text-slate-900">
                  {row.question.id}. {row.question.question}{' '}
                  <span className="text-sm font-semibold text-slate-700">
                    ({t(`settings.exam.status.${row.status}`)})
                  </span>
                </p>
                {row.question.history ? <p>{previousText(row)}</p> : null}
                {row.answer ? <p className="tabular-nums text-slate-900">{row.answer}</p> : null}
                {row.steps.length > 0 ? <p>🔍 {stepText(row)}</p> : null}
                {row.issues.map((issue, index) => (
                  <p key={index} className="font-semibold text-red-800">
                    {issueText(issue)}
                  </p>
                ))}
              </div>
            </li>
          ))}
        </ol>
      ) : null}

      {finished ? (
        <Button variant="secondary" onClick={() => void copyReport()}>
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          {t(copied ? 'settings.exam.copied' : 'settings.exam.copy')}
        </Button>
      ) : null}
    </Card>
  );
};
