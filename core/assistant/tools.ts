// core/assistant/tools.ts — SAF TypeScript, React importu yok
// Koçun araç listesi. Hesap yapmaz, core/engine fonksiyonlarını çağırır.
// SAP karşılığı: BAPI kataloğu (ad + açıklama + parametre + çağrı).
// Sonraki adımda LLM bu listeden araç seçecek; name/description/parameters bu yüzden var.
import { t } from '../../i18n/t';
import { detectLeaks } from '../engine/leaks';
import { simulateCut } from '../engine/simulate';
import { computeMonthSummary, computeProjectedSavingsMinor } from '../engine/summary';
import { weeklyTop } from '../engine/weekly';
import { formatMoney } from '../money';
import { AssistantContext, AssistantStep } from './AssistantService';
import { normalizeTurkish } from './intents';

export type ToolArgs = Record<string, string | number>;

export interface AssistantTool {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: 'string' | 'number'; description: string }>;
    required: string[];
  };
  run(args: ToolArgs, ctx: AssistantContext): string;
}

const NO_PARAMETERS: AssistantTool['parameters'] = {
  type: 'object',
  properties: {},
  required: [],
};

/** Bu ay hiç gider kaydı yoksa tahmin anlamsızdır; rakam yerine durumu söyle. */
function hasExpenses(ctx: AssistantContext): boolean {
  return ctx.data.transactions.some(
    (tx) =>
      tx.direction === 'expense' &&
      tx.date.startsWith(ctx.today.slice(0, 7)) &&
      tx.date <= ctx.today
  );
}

function overrunText(overrunMinor: number): string {
  return overrunMinor > 0
    ? t('assistant.tools.over', { amount: formatMoney(overrunMinor) })
    : t('assistant.tools.under', { amount: formatMoney(Math.abs(overrunMinor)) });
}

export const ASSISTANT_TOOLS: AssistantTool[] = [
  {
    name: 'month_end_forecast',
    description:
      'Bugüne kadarki harcamayı, ay sonu tahminini, bütçeyi, aşımı ve öngörülen birikimi verir.',
    parameters: NO_PARAMETERS,
    run: (_args, ctx) => {
      if (!hasExpenses(ctx)) {
        return t('assistant.tools.noExpenses');
      }
      const s = computeMonthSummary(ctx.data, ctx.today);
      return t('assistant.tools.forecastResult', {
        spent: formatMoney(s.forecast.spentMinor),
        projected: formatMoney(s.forecast.projectedMinor),
        budget: formatMoney(s.forecast.budgetMinor),
        difference: overrunText(s.forecast.overrunMinor),
        goal: formatMoney(s.savingsGoalMinor),
        projectedSavings: formatMoney(s.projectedSavingsMinor),
      });
    },
  },
  {
    name: 'weekly_top',
    description: 'Son 7 günde en çok harcama yapılan değişken gider kategorisini verir.',
    parameters: NO_PARAMETERS,
    run: (_args, ctx) => {
      const w = weeklyTop(ctx.data, ctx.today);
      if (!w) {
        return t('assistant.tools.weeklyTopEmpty');
      }
      return t('assistant.tools.weeklyTopResult', {
        category: w.categoryName,
        amount: formatMoney(w.amountMinor),
        previous: formatMoney(w.prevAmountMinor),
      });
    },
  },
  {
    name: 'find_leaks',
    description: 'Son 30 gündeki gizli kayıpları (küçük ama sık harcama, abonelik) listeler.',
    parameters: NO_PARAMETERS,
    run: (_args, ctx) => {
      const leaks = detectLeaks(ctx.data, ctx.today);
      if (leaks.length === 0) {
        return t('assistant.tools.leaksEmpty');
      }
      const lines = leaks.map((l) =>
        t('assistant.tools.leaksItem', {
          label: l.label,
          count: l.count,
          monthly: formatMoney(l.total30DaysMinor),
          yearly: formatMoney(l.yearlyMinor),
        })
      );
      // Toplamı da araç verir; model kendisi toplama yapmak zorunda kalmaz.
      lines.push(
        t('assistant.tools.leaksTotal', {
          monthly: formatMoney(leaks.reduce((sum, l) => sum + l.total30DaysMinor, 0)),
          yearly: formatMoney(leaks.reduce((sum, l) => sum + l.yearlyMinor, 0)),
        })
      );
      return lines.join('\n');
    },
  },
  {
    name: 'simulate_cut',
    description:
      'Bir değişken gider kategorisi kalan günlerde yüzde kaç kısılırsa ay sonunun nasıl değişeceğini hesaplar.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Kategori adı. Örnek: Market' },
        percent: { type: 'number', description: 'Kısıntı yüzdesi, 0 ile 100 arası. Örnek: 30' },
      },
      required: ['category', 'percent'],
    },
    run: (args, ctx) => {
      if (!hasExpenses(ctx)) {
        return t('assistant.tools.noExpenses');
      }
      const candidates = ctx.data.categories.filter(
        (c) => c.direction === 'expense' && c.kind === 'variable'
      );
      const wanted = normalizeTurkish(String(args.category ?? ''));
      const category = candidates.find((c) => normalizeTurkish(c.name) === wanted);
      if (!category) {
        // Hata fırlatmak yerine geçerli adları söyle: LLM kendini düzeltebilsin.
        return t('assistant.tools.categoryNotFound', {
          names: candidates.map((c) => c.name).join(', '),
        });
      }
      const rawPercent = String(args.percent ?? '').trim();
      const percent = Number(rawPercent);
      if (!rawPercent || !Number.isFinite(percent) || percent < 0 || percent > 100) {
        return t('assistant.tools.percentInvalid');
      }
      const s = simulateCut(ctx.data, ctx.today, category.id, percent);
      return t('assistant.tools.simulateResult', {
        category: category.name,
        pct: s.cutPct,
        saving: formatMoney(s.savingMinor),
        projected: formatMoney(s.newTotalProjectedMinor),
        difference: overrunText(s.newOverrunMinor),
        projectedSavings: formatMoney(
          computeProjectedSavingsMinor(
            ctx.data.household.monthlySavingsGoalMinor,
            s.newOverrunMinor
          )
        ),
      });
    },
  },
];

/** Aracı adıyla çalıştırır ve adımı kaydeder. Bilinmeyen araçta hata fırlatmaz, durumu yazar. */
export function runTool(name: string, args: ToolArgs, ctx: AssistantContext): AssistantStep {
  const tool = ASSISTANT_TOOLS.find((item) => item.name === name);
  const observation = tool
    ? tool.run(args, ctx)
    : t('assistant.tools.toolNotFound', {
        names: ASSISTANT_TOOLS.map((item) => item.name).join(', '),
      });
  return { tool: name, args, observation };
}
