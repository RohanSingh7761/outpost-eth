import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { playAlert, playCoin, playNotify, playSuccess } from './sfx';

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
    const onEvent = (type: string) => () => {
      refresh();
      if (type === 'hex.captured' || type === 'mission.settled' || type === 'agent.created') {
        playSuccess();
      } else if (type === 'x402.payment' || type === 'intel.purchased' || type === 'hedera.tx') {
        playCoin();
      } else if (type === 'hex.contested' || type === 'hex.raided' || type === 'policy.blocked') {
        playAlert();
      } else {
        playNotify();
      }
    };

    const listeners: Array<[string, EventListener]> = [];
    for (const type of events) {
      const handler = onEvent(type);
      listeners.push([type, handler]);
      es.addEventListener(type, handler);
    }

    const onAgentError = (evt: MessageEvent) => {
      refresh();
      playAlert();
      try {
        const parsed = JSON.parse(evt.data);
        window.dispatchEvent(new CustomEvent('outpost:agent-error', { detail: parsed }));
      } catch {
        // Ignore malformed SSE payload
      }
    };
    es.addEventListener('agent.error', onAgentError);

    return () => {
      for (const [type, handler] of listeners) {
        es.removeEventListener(type, handler);
      }
      es.removeEventListener('agent.error', onAgentError);
      es.close();
    };
  }, [qc]);
}
