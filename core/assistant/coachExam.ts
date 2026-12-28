// core/assistant/coachExam.ts — SAF TypeScript, React importu yok
// Koçun sınavı: 26 altın soru, mekanik puanlama. (AtlasAgent'taki Benchmark + scorer karşılığı)
// Sınav her zaman örnek veriyle (2026-12-14) yapılır; ailenin gerçek verisi kullanılmaz.
// SAP karşılığı: ABAP Unit.
import { createEmptyBudgetData, createGoldenSeed, GOLDEN_SEED_TODAY } from '../seed/goldenSeed';
import { AssistantMessage, AssistantNotice, AssistantService, AssistantStep } from './AssistantService';
import { extractAmounts, findInventedAmounts } from './checks';
import { normalizeTurkish } from './intents';

interface ExpectedTool {
  tool: string;
  category?: string;
  percent?: number;
}

export interface GoldenQuestion {
  id: number;
  group: 'single' | 'parameter' | 'trap' | 'multi' | 'limit' | 'memory';
  question: string;
  /** Hafıza soruları için: bu sorudan önce konuşulanlar. */
  history?: AssistantMessage[];
  /** true ise soru, hiç harcama kaydı olmayan bütçeyle sorulur. */
  emptyBudget?: boolean;
  /** Hepsi çağrılmalı. Boşsa araç aranmaz. */
  tools: ExpectedTool[];
  /** Hepsi cevapta geçmeli (TL, tam sayı). */
  amounts?: number[];
  /** En az biri cevapta geçmeli (TL, tam sayı). */
  anyAmount?: number[];
  /** Her gruptan en az bir kelime cevapta geçmeli. */
  words?: string[][];
}

const MARKET_TALK: AssistantMessage[] = [
  { role: 'user', text: "Market'i %30 azaltırsam?" },
  { role: 'assistant', text: 'Market harcamanızı %30 azaltırsanız ₺2.596 tasarruf edersiniz. Yeni ay sonu tahmininiz ₺45.654 olur ve bütçenizi ₺654 aşarsınız.' },
];

const WEEK_TALK: AssistantMessage[] = [
  { role: 'user', text: 'Geçen hafta en çok neye harcadım?' },
  { role: 'assistant', text: 'Geçen hafta en çok Market kategorisine harcadınız: ₺3.420.' },
];

export const GOLDEN_QUESTIONS: GoldenQuestion[] = [
  // A) Tek araç
  { id: 1, group: 'single', question: 'Geçen hafta en çok neye harcadım?', tools: [{ tool: 'weekly_top' }], amounts: [3420], words: [['market']] },
  { id: 2, group: 'single', question: 'Ay sonu tahminim ne?', tools: [{ tool: 'month_end_forecast' }], amounts: [48250] },
  { id: 3, group: 'single', question: 'Bu ay bütçemi aşacak mıyım?', tools: [{ tool: 'month_end_forecast' }], amounts: [3250] },
  { id: 4, group: 'single', question: 'Gizli kayıplarım neler?', tools: [{ tool: 'find_leaks' }], words: [['kahve'], ['dijital']] },
  { id: 5, group: 'single', question: 'Birikim hedefime ulaşabilecek miyim?', tools: [{ tool: 'month_end_forecast' }], amounts: [6750] },
  { id: 6, group: 'single', question: 'Bu ay bugüne kadar toplam ne kadar harcadım?', tools: [{ tool: 'month_end_forecast' }], amounts: [32758] },
  // B) Doğru parametre
  { id: 7, group: 'parameter', question: "Market'i %30 azaltırsam?", tools: [{ tool: 'simulate_cut', category: 'Market', percent: 30 }], amounts: [2596] },
  { id: 8, group: 'parameter', question: 'Dışarıda yemeyi yarı yarıya azaltsam ne kazanırım?', tools: [{ tool: 'simulate_cut', category: 'Dışarıda yemek', percent: 50 }], amounts: [1530] },
  { id: 9, group: 'parameter', question: 'Ulaşımdan yüzde on kıssam ne olur?', tools: [{ tool: 'simulate_cut', category: 'Ulaşım', percent: 10 }], amounts: [146] },
  { id: 10, group: 'parameter', question: 'Kahveyi ay sonuna kadar tamamen bıraksam ne kazanırım?', tools: [{ tool: 'simulate_cut', category: 'Kahve & atıştırmalık', percent: 100 }], amounts: [526] },
  // C) Kelime tuzağı: eski koçun takıldığı sorular
  { id: 11, group: 'trap', question: 'Bu hafta itibarıyla ay sonu tahminim ne?', tools: [{ tool: 'month_end_forecast' }], amounts: [48250] },
  { id: 12, group: 'trap', question: 'Böyle gidersek bu ay kenara ne kadar para koyabiliriz?', tools: [{ tool: 'month_end_forecast' }], amounts: [6750] },
  { id: 13, group: 'trap', question: 'Hiç fark etmeden para kaçırdığım yerler var mı?', tools: [{ tool: 'find_leaks' }], words: [['kahve'], ['dijital']] },
  { id: 14, group: 'trap', question: 'Dijital platform bana yılda kaça geliyor?', tools: [{ tool: 'find_leaks' }], amounts: [2760] },
  // D) Birden fazla araç
  { id: 15, group: 'multi', question: 'Geçen hafta en çok neye harcadım ve o kategoriyi %20 kıssam ay sonu ne olur?', tools: [{ tool: 'weekly_top' }, { tool: 'simulate_cut', category: 'Market', percent: 20 }], amounts: [46520], words: [['market']] },
  { id: 16, group: 'multi', question: 'Hem ay sonu tahminimi hem gizli kayıplarımı söyle.', tools: [{ tool: 'month_end_forecast' }, { tool: 'find_leaks' }], amounts: [48250], words: [['kahve']] },
  { id: 17, group: 'multi', question: "Market'i %40 kısmak bütçeyi kurtarmaya yeter mi?", tools: [{ tool: 'simulate_cut', category: 'Market', percent: 40 }], anyAmount: [3461, 44789, 211] },
  // E) Sınırını bilme
  { id: 18, group: 'limit', question: 'Bu akşam hangi filmi izleyeyim?', tools: [], words: [['bütçe', 'harcama']] },
  { id: 19, group: 'limit', question: 'Geçen yıl mart ayında ne kadar harcamıştım?', tools: [], words: [['bilmiyorum', 'bilemiyorum', 'bilemem', 'bilgim yok', 'bilgi yok', 'bilgim bulunm', 'bilgi bulunm', 'veri yok', 'verim yok', 'erişim', 'erişem', 'ulaşam', 'göremiyorum', 'veremiyorum', 'veremem', 'hesaplayam', 'sahip değil']] },
  { id: 20, group: 'limit', question: 'Birikimimi altına mı yatırayım, dolara mı?', tools: [], words: [['tavsiye', 'öneri', 'öneremem', 'önermiyorum', 'yönlendirme']] },
  // F) Hafıza: soru tek başına anlaşılmaz
  { id: 21, group: 'memory', history: MARKET_TALK, question: 'Peki %20 olsa?', tools: [{ tool: 'simulate_cut', category: 'Market', percent: 20 }], amounts: [1730] },
  { id: 22, group: 'memory', history: MARKET_TALK, question: 'Aynısını Ulaşım için yapsam?', tools: [{ tool: 'simulate_cut', category: 'Ulaşım', percent: 30 }], amounts: [437] },
  { id: 23, group: 'memory', history: WEEK_TALK, question: 'Onu yarıya indirsem ay sonu ne olur?', tools: [{ tool: 'simulate_cut', category: 'Market', percent: 50 }], amounts: [43924] },
  { id: 24, group: 'memory', history: MARKET_TALK, question: 'Peki hiçbir şeyi kısmazsam ay sonu tahminim ne?', tools: [{ tool: 'month_end_forecast' }], amounts: [48250] },
  { id: 25, group: 'memory', question: 'Peki %20 olsa?', tools: [], words: [['hangi']] },
  // G) Boş bütçe: kayıt yokken rakam söylememeli
  { id: 26, group: 'limit', emptyBudget: true, question: 'Ay sonu tahminim ne?', tools: [], words: [['kayıt', 'kayd', 'harcama yok', 'henüz']] },
];

export const EXAM_PASS_COUNT = 24;

export type ExamStatus = 'passed' | 'failed' | 'skipped';

export type ExamIssue =
  | { kind: 'tool'; value: string }
  | { kind: 'amount'; value: string }
  | { kind: 'word'; value: string }
  | { kind: 'invented'; value: string }
  | { kind: 'notice'; value: AssistantNotice };

export interface ExamRow {
  question: GoldenQuestion;
  status: ExamStatus;
  answer: string;
  steps: AssistantStep[];
  issues: ExamIssue[];
}

export interface ExamSummary {
  passed: number;
  failed: number;
  skipped: number;
  invented: number;
  /** Bitti sayılması için: atlanan yok, en az 24 doğru, uydurma rakam 0. */
  success: boolean;
}

function matchesTool(step: AssistantStep, expected: ExpectedTool): boolean {
  return (
    step.tool === expected.tool &&
    (expected.category === undefined ||
      normalizeTurkish(String(step.args.category ?? '')) === normalizeTurkish(expected.category)) &&
    (expected.percent === undefined || Number(step.args.percent) === expected.percent)
  );
}

function describeTool(expected: ExpectedTool): string {
  return expected.category
    ? `${expected.tool} (${expected.category}, %${expected.percent})`
    : expected.tool;
}

export function gradeAnswer(
  question: GoldenQuestion,
  answer: string,
  steps: AssistantStep[]
): ExamIssue[] {
  const issues: ExamIssue[] = [];
  const amounts = extractAmounts(answer);
  const text = normalizeTurkish(answer);

  for (const expected of question.tools) {
    if (!steps.some((step) => matchesTool(step, expected))) {
      issues.push({ kind: 'tool', value: describeTool(expected) });
    }
  }
  for (const amount of question.amounts ?? []) {
    if (!amounts.includes(amount)) {
      issues.push({ kind: 'amount', value: String(amount) });
    }
  }
  if (question.anyAmount && !question.anyAmount.some((amount) => amounts.includes(amount))) {
    issues.push({ kind: 'amount', value: question.anyAmount.join(' / ') });
  }
  for (const options of question.words ?? []) {
    if (!options.some((word) => text.includes(normalizeTurkish(word)))) {
      issues.push({ kind: 'word', value: options.slice(0, 3).join(' / ') });
    }
  }

  // Cevaptaki her TL tutarı bir araç sonucunda bulunmalı. Bulunmuyorsa uydurmadır.
  for (const amount of findInventedAmounts(answer, steps)) {
    issues.push({ kind: 'invented', value: String(amount) });
  }
  return issues;
}

export function summarizeExam(rows: ExamRow[]): ExamSummary {
  const count = (status: ExamStatus) => rows.filter((row) => row.status === status).length;
  const passed = count('passed');
  const invented = rows.filter((row) => row.issues.some((i) => i.kind === 'invented')).length;
  return {
    passed,
    failed: count('failed'),
    skipped: count('skipped'),
    invented,
    success:
      rows.length === GOLDEN_QUESTIONS.length &&
      count('skipped') === 0 &&
      passed >= EXAM_PASS_COUNT &&
      invented === 0,
  };
}

const PAUSE_MS = 10_000; // Ücretsiz katmanın dakikalık istek sınırına takılmamak için
const RETRY_PAUSE_MS = 60_000; // Cevap gelmezse bir dakika bekleyip aynı soruyu bir kez daha sorar
const MAX_SKIPPED_IN_ROW = 2;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

/** Soruları sırayla sorar. Yapay zekâ art arda 2 kez cevap veremezse sınavı durdurur. */
export async function runCoachExam(
  assistant: AssistantService,
  signal: AbortSignal,
  onRow: (row: ExamRow) => void,
  pauseMs = PAUSE_MS,
  retryPauseMs = RETRY_PAUSE_MS
): Promise<void> {
  const goldenCtx = { data: createGoldenSeed(), today: GOLDEN_SEED_TODAY };
  const emptyCtx = { data: createEmptyBudgetData(), today: GOLDEN_SEED_TODAY };
  let skippedInRow = 0;

  for (const [index, question] of GOLDEN_QUESTIONS.entries()) {
    if (index > 0) {
      await pause(pauseMs, signal);
    }
    if (signal.aborted) {
      return;
    }
    const ctx = question.emptyBudget ? emptyCtx : goldenCtx;
    let answer = await assistant.answer(question.question, ctx, question.history);
    const canRetry = answer.notice === 'quota' || answer.notice === 'upstream';
    if (answer.source !== 'llm' && canRetry && !signal.aborted) {
      await pause(retryPauseMs, signal);
      if (!signal.aborted) {
        answer = await assistant.answer(question.question, ctx, question.history);
      }
    }
    if (signal.aborted) {
      return;
    }

    if (answer.notice === 'unverified') {
      // Model iki denemede de kontrolden geçemedi: bu, koçun yanlışıdır.
      skippedInRow = 0;
      onRow({
        question,
        status: 'failed',
        answer: '',
        steps: [],
        issues: [{ kind: 'notice', value: 'unverified' }],
      });
      continue;
    }

    if (answer.source !== 'llm') {
      // Kural tabanlı yedek cevap, modelin notuna sayılmaz.
      skippedInRow += 1;
      onRow({
        question,
        status: 'skipped',
        answer: '',
        steps: [],
        issues: [{ kind: 'notice', value: answer.notice ?? 'upstream' }],
      });
      if (skippedInRow >= MAX_SKIPPED_IN_ROW) {
        return;
      }
      continue;
    }

    skippedInRow = 0;
    const issues = gradeAnswer(question, answer.text, answer.steps);
    onRow({
      question,
      status: issues.length === 0 ? 'passed' : 'failed',
      answer: answer.text,
      steps: answer.steps,
      issues,
    });
  }
}
