import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

const API_BASE = import.meta.env.VITE_API_URL || '';

export function useOutpostStream() {
  const qc = useQueryClient();

  useEffect(() => {
    const es = new EventSource(`${API_BASE}/api/stream`, { withCredentials: true });
    const refresh = () => {
      qc.invalidateQueries({ queryKey: ['world'] });
      qc.invalidateQueries({ queryKey: ['agents'] });
      qc.invalidateQueries({ queryKey: ['events'] });
      qc.invalidateQueries({ queryKey: ['market'] });
    };

    const events = [
      'agent.created',
      'agent.decision',
      'agent.dormant',
      'agent.revived',
      'intel.listed',
      'intel.purchased',
      'x402.payment',
      'mission.posted',
      'mission.settled',
      'hex.captured',
      'hex.contested',
      'hex.raided',
      'hex.lapsed',
      'epoch.tick',
      'policy.blocked',
      'hedera.tx',
    ];
    for (const type of events) {
      es.addEventListener(type, refresh);
    }

    const onAgentError = (evt: MessageEvent) => {
      refresh();
      try {
        const parsed = JSON.parse(evt.data);
        window.dispatchEvent(new CustomEvent('outpost:agent-error', { detail: parsed }));
      } catch {
        // Ignore malformed SSE payload
      }
    };
    es.addEventListener('agent.error', onAgentError);

    return () => {
      es.removeEventListener('agent.error', onAgentError);
      es.close();
    };
  }, [qc]);
}
