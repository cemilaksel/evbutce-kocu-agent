// core/assistant/LlmAssistant.ts — SAF TypeScript, React importu yok
// Gemini ile çalışan koç. Döngü: sor → model araç ister → aracı çalıştır → sonucu modele ver → cevap.
// (AtlasAgent'taki ReAct döngüsünün karşılığı.) Hata olursa kural tabanlı koç cevap verir.
// SAP karşılığı: aynı BAdI'nin ikinci implementasyonu.
import {
  AssistantAlert,
  AssistantAnswer,
  AssistantContext,
  AssistantGreeting,
  AssistantMessage,
  AssistantNotice,
  AssistantService,
  AssistantStep,
} from './AssistantService';
import { blockToolCall, checkAnswer, CHECK_STEP } from './checks';
import { runTool, ToolArgs } from './tools';

interface FunctionCall {
  id?: string;
  name: string;
  args?: Record<string, unknown>;
}

interface ModelPart {
  text?: string;
  thought?: boolean;
  functionCall?: FunctionCall;
  [key: string]: unknown; // thoughtSignature gibi alanlar AYNEN geri gönderilir
}

interface ModelContent {
  role?: string;
  parts: ModelPart[];
}

const MAX_TURNS = 7;
const TIMEOUT_MS = 40_000;
const MEMORY_MESSAGES = 6; // Son 3 soru + 3 cevap
const MEMORY_TEXT_CHARS = 600;
const KNOWN_NOTICES: AssistantNotice[] = ['not_configured', 'unauthorized', 'quota', 'upstream'];

class CoachError extends Error {
  constructor(readonly notice: AssistantNotice) {
    super(notice);
  }
}

function toToolArgs(args: Record<string, unknown> | undefined): ToolArgs {
  const result: ToolArgs = {};
  for (const [name, value] of Object.entries(args ?? {})) {
    result[name] = typeof value === 'number' ? value : String(value);
  }
  return result;
}

/** Kısa süreli hafıza: son mesajları Gemini'nin beklediği biçime çevirir. */
function toMemory(history: AssistantMessage[]): unknown[] {
  return history.slice(-MEMORY_MESSAGES).map((message) => ({
    role: message.role === 'user' ? 'user' : 'model',
    parts: [{ text: message.text.slice(0, MEMORY_TEXT_CHARS) }],
  }));
}

export class LlmAssistant implements AssistantService {
  constructor(
    private readonly fallback: AssistantService,
    private readonly getAccessToken: () => Promise<string | null>
  ) {}

  greet(ctx: AssistantContext): AssistantGreeting {
    return this.fallback.greet(ctx);
  }

  alerts(ctx: AssistantContext): AssistantAlert[] {
    return this.fallback.alerts(ctx);
  }

  async answer(
    question: string,
    ctx: AssistantContext,
    history: AssistantMessage[] = []
  ): Promise<AssistantAnswer> {
    try {
      return await this.askModel(question, ctx, history);
    } catch (error) {
      const notice: AssistantNotice = error instanceof CoachError ? error.notice : 'upstream';
      return { ...(await this.fallback.answer(question, ctx)), notice };
    }
  }

  private async askModel(
    question: string,
    ctx: AssistantContext,
    history: AssistantMessage[]
  ): Promise<AssistantAnswer> {
    const steps: AssistantStep[] = [];
    let model: string | undefined;
    let checkedOnce = false;
    const contents: unknown[] = [
      ...toMemory(history),
      { role: 'user', parts: [{ text: `Bugünün tarihi: ${ctx.today}\nSoru: ${question}` }] },
    ];

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const reply = await this.callServer(contents, model);
      const content = reply.content;
      model = reply.model;
      const calls = content.parts.flatMap((part) => (part.functionCall ? [part.functionCall] : []));

      if (calls.length === 0) {
        const text = content.parts
          .filter((part) => part.text && !part.thought)
          .map((part) => part.text)
          .join('')
          .trim();
        if (!text) {
          throw new CoachError('upstream');
        }
        const problem = checkAnswer(text, steps, question);
        if (problem && !checkedOnce) {
          // Reflection: sorunu modele söyle, bir kez daha yazdır.
          checkedOnce = true;
          steps.push({ tool: CHECK_STEP, args: {}, observation: problem.message });
          contents.push(content, { role: 'user', parts: [{ text: problem.message }] });
          continue;
        }
        if (problem?.blocking) {
          throw new CoachError('unverified');
        }
        return { text, intent: null, source: 'llm', showQuickChips: false, steps };
      }

      contents.push(content);
      contents.push({
        role: 'user',
        parts: calls.map((call) => {
          const args = toToolArgs(call.args);
          const blocked = blockToolCall(
            call.name,
            String(args.category ?? ''),
            question,
            history,
            calls.map((item) => item.name)
          );
          const step = blocked
            ? { tool: call.name, args, observation: blocked }
            : runTool(call.name, args, ctx);
          steps.push(step);
          return {
            functionResponse: {
              ...(call.id ? { id: call.id } : {}),
              name: call.name,
              response: { result: step.observation },
            },
          };
        }),
      });
    }
    throw new CoachError('upstream');
  }

  private async callServer(
    contents: unknown[],
    model: string | undefined
  ): Promise<{ content: ModelContent; model?: string }> {
    const token = await this.getAccessToken();
    const response = await fetch('/api/coach', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ contents, model }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.json()) as {
      content?: ModelContent;
      model?: string;
      error?: AssistantNotice;
    };
    if (!response.ok || !Array.isArray(body.content?.parts)) {
      throw new CoachError(
        body.error && KNOWN_NOTICES.includes(body.error) ? body.error : 'upstream'
      );
    }
    return { content: body.content, model: body.model };
  }
}
