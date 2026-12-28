import { useMemo, useRef, useState } from 'react';
import {
  AssistantNotice,
  AssistantSource,
  AssistantStep,
} from '../../core/assistant/AssistantService';
import { t } from '../../i18n/t';
import { BUILD_INFO, formatBuildTime } from '../../shared/buildInfo';
import { useBudget } from '../../state/BudgetProvider';

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  showQuickChips?: boolean;
  steps?: AssistantStep[];
  source?: AssistantSource;
  notice?: AssistantNotice;
}

export function useAssistantController() {
  const { data, effectiveToday, assistantService } = useBudget();

  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [busy, setBusy] = useState(false);
  // Sohbet temizlenince artar; geç gelen eski cevap ekrana yazılmaz.
  const runRef = useRef(0);

  const ctx = useMemo(
    () => ({ data, today: effectiveToday }),
    [data, effectiveToday]
  );

  const alerts = useMemo(() => assistantService.alerts(ctx), [assistantService, ctx]);

  const quickQuestions = useMemo(
    () => [
      t('assistant.qWeeklyTop'),
      t('assistant.qForecast'),
      t('assistant.qLeaks'),
      t('assistant.qSavings'),
      t('assistant.qSimulate'),
    ],
    []
  );

  const ask = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || busy) {
      return;
    }
    const history = messages.map(({ role, text }) => ({ role, text }));
    const run = ++runRef.current;
    setBusy(true);
    setInput('');
    setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: 'user', text: trimmed }]);

    const response = await assistantService.answer(trimmed, ctx, history);
    if (run !== runRef.current) {
      return;
    }
    setBusy(false);
    setMessages((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: response.text,
        showQuickChips: response.showQuickChips,
        steps: response.steps,
        source: response.source,
        notice: response.notice,
      },
    ]);
  };

  const clearChat = () => {
    runRef.current += 1;
    setBusy(false);
    setMessages([]);
  };

  const buildFooterLine = useMemo(
    () =>
      t('buildInfo.footerLine', {
        version: BUILD_INFO.version,
        time: formatBuildTime(BUILD_INFO.buildTimeIso),
        commit: BUILD_INFO.commitSha,
      }),
    []
  );

  return {
    alerts,
    quickQuestions,
    messages,
    busy,
    input,
    setInput,
    ask,
    clearChat,
    buildFooterLine,
  };
}
