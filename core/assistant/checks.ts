// core/assistant/checks.ts — SAF TypeScript, React importu yok
// Mekanik kontroller (Reflection): kural modele rica edilmez, kodla uygulanır.
// SAP karşılığı: ekran akışındaki FIELD ... MODULE kontrolleri (PAI).
import { t } from '../../i18n/t';
import { AssistantMessage, AssistantStep } from './AssistantService';
import { normalizeTurkish } from './intents';

/** "Nasıl buldum?" listesinde kontrolün geri çevirdiği cevapları gösteren adım adı. */
export const CHECK_STEP = 'cevap_kontrolu';

/** "₺3.420", "3.420 TL", "3.420 Türk Lirası", "7 bin 956 lira" → TL tutarları */
export function extractAmounts(text: string): number[] {
  const plain = text.replace(/(\d+)\s+bin(?:\s+(\d{1,3})(?!\d))?/gi, (_, thousands, rest) =>
    String(Number(thousands) * 1000 + Number(rest ?? 0))
  );
  const matches = plain.matchAll(
    /₺\s*(\d[\d.]*)(?:,\d+)?|(\d[\d.]*)(?:,\d+)?\s*(?:₺|TL\b|(?:Türk\s+)?lira)/gi
  );
  return [...matches].map((m) => Number((m[1] ?? m[2]).replace(/\./g, '')));
}

/** Cevapta olup hiçbir araç sonucunda (veya kullanıcının sorusunda) olmayan tutarlar. */
export function findInventedAmounts(
  answer: string,
  steps: AssistantStep[],
  question = ''
): number[] {
  const known = new Set([
    ...extractAmounts(question),
    ...steps
      .filter((step) => step.tool !== CHECK_STEP)
      .flatMap((step) => extractAmounts(step.observation)),
  ]);
  return [...new Set(extractAmounts(answer))].filter((amount) => !known.has(amount));
}

// Tek başına "neyi kısacağız?" sorusunu cevaplamayan kelimeler.
const EMPTY_WORDS = new Set(
  (
    'peki ya olsa olursa olur ne kaç yüzde kıssam kıssak kısarsam kısarsak azaltsam azaltsak ' +
    'azaltırsam azaltırsak düşürsem düşürürsem indirsem indirirsem yapsam yapsak yarıya yarı yarıyarıya ' +
    'kadar ay sonu sonunda sonra bu şu o onu bunu şunu daha biraz az ben biz acaba ve de da zaman nasıl ' +
    'bütçe bütçem bütçemiz tahmin tahminim tasarruf ederim ederiz kazanırım kazanırız harcamayı harcamamı ' +
    'harcamaları harcamalarımı mı mi'
  ).split(' ')
);

/** "Peki %20 olsa?" gibi, neyin kısılacağı anlaşılmayan ilk soru mu? */
export function isUnclearCut(question: string, history: AssistantMessage[]): boolean {
  if (history.length > 0) {
    return false;
  }
  const words = normalizeTurkish(question)
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return words.every((word) => EMPTY_WORDS.has(word));
}

/**
 * Araç çalışmadan ÖNCEKİ kapı. Metin dönerse araç çalıştırılmaz, metin modele gider.
 * turnTools: modelin aynı anda istediği bütün araçlar.
 */
export function blockToolCall(
  tool: string,
  category: string,
  question: string,
  history: AssistantMessage[],
  turnTools: string[]
): string | null {
  if (tool !== 'simulate_cut') {
    return null;
  }
  if (isUnclearCut(question, history)) {
    return t('assistant.checks.askCategory');
  }
  const firstWord = normalizeTurkish(category).split(' ')[0];
  const saidByUser = firstWord.length > 0 && normalizeTurkish(question).includes(firstWord);
  if (turnTools.includes('weekly_top') && !saidByUser) {
    return t('assistant.checks.waitForResult');
  }
  return null;
}

export interface AnswerProblem {
  /** true ise ikinci denemede de düzelmezse cevap kullanıcıya gösterilmez. */
  blocking: boolean;
  message: string;
}

/** Cevap kullanıcıya gösterilmeden ÖNCEKİ kapı. */
export function checkAnswer(
  answer: string,
  steps: AssistantStep[],
  question: string
): AnswerProblem | null {
  const invented = findInventedAmounts(answer, steps, question);
  if (invented.length > 0) {
    return {
      blocking: true,
      message: t('assistant.checks.invented', { amounts: invented.join(', ') }),
    };
  }

  // Gizli kayıplar yalnız toplamla değil, en az bir adla anılmalı.
  const text = normalizeTurkish(answer);
  const leakNames = steps
    .filter((step) => step.tool === 'find_leaks')
    .flatMap((step) => step.observation.split('\n').slice(0, -1))
    .map((line) => line.split(':')[0]);
  if (
    leakNames.length > 0 &&
    !leakNames.some((name) => text.includes(normalizeTurkish(name).split(' ')[0]))
  ) {
    return {
      blocking: false,
      message: t('assistant.checks.nameLeaks', { names: leakNames.join(', ') }),
    };
  }
  return null;
}
