// core/assistant/AssistantService.ts — SAF TypeScript, React importu yok
import { StatusLevel } from '../engine/summary';
import { BudgetData } from '../types';

export type AssistantIntent =
  | 'weeklyTop'
  | 'forecast'
  | 'leaks'
  | 'savings'
  | 'simulate'
  | 'help';

export interface AssistantContext {
  data: BudgetData;
  today: string;
}

export interface AssistantGreeting {
  headline: string;
  weeklyLine: string;
  forecastLine: string;
}

export interface AssistantAlert {
  id: string;
  level: StatusLevel;
  title: string;
  body: string;
}

/** Koçun attığı tek adım: hangi araç, hangi parametre, ne döndü (trajectory). */
export interface AssistantStep {
  tool: string;
  args: Record<string, string | number>;
  observation: string;
}

/** Cevabı kim verdi: yapay zekâ modeli mi, kurallar mı? */
export type AssistantSource = 'llm' | 'rules';

/** Yapay zekâ neden cevap veremedi? */
export type AssistantNotice =
  | 'not_configured'
  | 'unauthorized'
  | 'quota'
  | 'upstream'
  | 'unverified'; // cevap mekanik kontrolden geçemedi

export interface AssistantAnswer {
  text: string;
  intent: AssistantIntent | null; // model cevabında null
  source: AssistantSource;
  notice?: AssistantNotice;
  showQuickChips: boolean;
  steps: AssistantStep[];
}

/** Önceki bir sohbet mesajı (hafıza). */
export interface AssistantMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantService {
  greet(ctx: AssistantContext): AssistantGreeting;
  alerts(ctx: AssistantContext): AssistantAlert[];
  /** history: yeni sorudan ÖNCEKİ mesajlar, eskiden yeniye. */
  answer(
    question: string,
    ctx: AssistantContext,
    history?: AssistantMessage[]
  ): Promise<AssistantAnswer>;
}
