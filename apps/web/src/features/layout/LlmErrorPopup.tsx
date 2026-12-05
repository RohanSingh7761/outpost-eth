import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';

type AgentErrorEvent = {
  id: number;
  ts: string;
  type: string;
  agent_id?: string | null;
  ens_name?: string | null;
  payload?: { tickId?: string; error?: string };
};

const DISMISSED_KEY = 'outpost_dismissed_error_id';

function toReadableError(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'An unknown LLM or agent error occurred.';

  const jsonStart = trimmed.indexOf('{');
  if (jsonStart !== -1) {
    const prefix = trimmed.slice(0, jsonStart).trim().replace(/:$/, '');
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart)) as { error?: { message?: string }; message?: string };
      const msg = parsed?.error?.message || parsed?.message;
      if (msg) {
        return prefix ? `${prefix}: ${msg}` : msg;
      }
    } catch {
      // Fall through to raw string
    }
  }
  return trimmed;
}

export function LlmErrorPopup() {
  const navigate = useNavigate();
  const [activeError, setActiveError] = useState<AgentErrorEvent | null>(null);

  const { data: eventsData } = useQuery({
    queryKey: ['events'],
    queryFn: () => apiFetch<{ events: AgentErrorEvent[] }>('/api/events'),
    refetchInterval: 15000,
  });

  useEffect(() => {
    const onErrorEvent = (e: Event) => {
      const detail = (e as CustomEvent<AgentErrorEvent>).detail;
      if (!detail?.id) return;
      const dismissedId = Number(sessionStorage.getItem(DISMISSED_KEY) || '0');
      if (detail.id > dismissedId) {
        setActiveError(detail);
      }
    };
    window.addEventListener('outpost:agent-error', onErrorEvent);
    return () => window.removeEventListener('outpost:agent-error', onErrorEvent);
  }, []);

  useEffect(() => {
    const events = eventsData?.events ?? [];
    const dismissedId = Number(sessionStorage.getItem(DISMISSED_KEY) || '0');
    const cutoff = Date.now() - 5 * 60 * 1000;
    const recentError = events.find(
      (ev) => ev.type === 'agent.error' && ev.id > dismissedId && new Date(ev.ts).getTime() >= cutoff,
    );
    if (recentError) {
      setActiveError((prev) => (prev && prev.id >= recentError.id ? prev : recentError));
    }
  }, [eventsData]);

  if (!activeError) return null;

  const rawMsg = activeError.payload?.error ?? 'Agent tick failed.';
  const readableMsg = toReadableError(rawMsg);
  const isLlmError = /gemini|openrouter|llm|api key|401|402|429|503|quota|overloaded/i.test(readableMsg);

  const dismiss = () => {
    sessionStorage.setItem(DISMISSED_KEY, String(activeError.id));
    setActiveError(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="llm-error-title"
    >
      <div className="px-box bg-dusk border-4 border-flare w-full max-w-md p-4 space-y-3 shadow-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-grid pb-2">
          <span id="llm-error-title" className="font-display text-xs text-flare uppercase tracking-wider">
            {isLlmError ? 'LLM Provider Error' : 'Agent Execution Error'}
          </span>
          <span className="font-ui text-xs text-haze">{new Date(activeError.ts).toLocaleTimeString()}</span>
        </div>

        <div className="space-y-1">
          <div className="font-ui text-xs text-gold">
            Agent: {activeError.ens_name || activeError.agent_id || 'Unknown agent'}
          </div>
          <p className="font-log text-base text-frost bg-ink/80 border border-grid p-2.5 leading-snug break-words">
            {readableMsg}
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          {activeError.agent_id && (
            <button
              type="button"
              onClick={() => {
                const agentId = activeError.agent_id;
                dismiss();
                navigate(`/agents/${agentId}`);
              }}
              className="px-3 py-1.5 bg-dusk-2 border border-gold text-gold font-ui text-xs hover:bg-gold/10 cursor-pointer"
            >
              Inspect Agent
            </button>
          )}
          <button
            type="button"
            onClick={dismiss}
            className="px-3 py-1.5 bg-flare text-ink font-ui text-xs font-bold hover:opacity-90 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
