import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';

export function WalletPage() {
  const { data: agentsData } = useQuery({
    queryKey: ['agents'],
    queryFn: () =>
      apiFetch<{
        agents: Array<{ id: string; ens_name: string; archetype: string; hedera_account_id: string }>;
      }>('/api/agents'),
  });

  return (
    <div className="p-3 space-y-3">
      <h1 className="font-display text-base text-frost">Wallets</h1>
      <div className="space-y-2">
        {(agentsData?.agents ?? []).map((a) => (
          <div key={a.id} className="px-box p-3 flex justify-between items-center">
            <div>
              <div className="font-ui text-frost">{a.ens_name}</div>
              <div className="font-log text-lg text-haze">{a.hedera_account_id}</div>
            </div>
            <a
              href={`https://hashscan.io/testnet/account/${a.hedera_account_id}`}
              target="_blank"
              rel="noreferrer"
              className="px-2 py-1 bg-dusk-2 text-cyan text-sm font-ui"
            >
              HashScan
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}
