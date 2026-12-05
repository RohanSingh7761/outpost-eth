import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { PlaceholderSprite, StatePill } from '../ui/PixelUI';

export function AgentsPage() {
  const { data } = useQuery({
    queryKey: ['agents'],
    queryFn: () =>
      apiFetch<{
        agents: Array<{
          id: string;
          label: string;
          ens_name: string;
          archetype: string;
          state: string;
          hedera_account_id: string;
          owned_hexes: number;
          sales: number;
        }>;
      }>('/api/agents'),
  });

  const agents = data?.agents ?? [];

  return (
    <div className="p-3 space-y-3">
      <div className="flex justify-between items-center">
        <h1 className="font-display text-base text-frost">Agents</h1>
        <Link to="/onboarding" className="px-btn text-sm">
          New agent
        </Link>
      </div>

      {agents.length === 0 && (
        <div className="px-box p-4 text-center space-y-3">
          <p className="text-haze">No agents yet. Create one or run seed:agents.</p>
          <Link to="/onboarding" className="px-btn inline-block">
            Create agent
          </Link>
        </div>
      )}

      <div className="space-y-3">
        {agents.map((ag) => (
          <Link key={ag.id} to={`/agents/${ag.id}`} className="px-box p-3 flex items-center gap-3 block">
            <PlaceholderSprite archetype={ag.archetype} size={48} dormant={ag.state === 'DORMANT'} />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-ui text-lg text-frost truncate">{ag.ens_name}</span>
                <StatePill state={ag.state} />
              </div>
              <div className="font-log text-lg text-haze">
                {ag.archetype} · {ag.owned_hexes} hexes · {ag.hedera_account_id}
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
