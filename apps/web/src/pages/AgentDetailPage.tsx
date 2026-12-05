import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, HASHSCAN_TX } from '../lib/api';
import { PlaceholderSprite, PxBar, PxDialogue, PxIcon, StatePill } from '../ui/PixelUI';

export function AgentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useState<'why' | 'ledger'>('why');
  const [playerPrompt, setPlayerPrompt] = useState('');
  const [promptSaved, setPromptSaved] = useState(false);
  const qc = useQueryClient();

  const { data: detail } = useQuery({
    queryKey: ['agent', id],
    queryFn: () =>
      apiFetch<{
        agent: {
          id: string;
          ens_name: string;
          archetype: string;
          state: string;
          hedera_account_id: string;
          strategy?: {
            risk_tolerance: number;
            time_horizon_epochs: number;
            intel_budget_pct: number;
            expansion_bias: number;
            raid_bias: number;
            objective: string;
          };
        };
        treasury: { liquid_credits: number; vault_credits: number; escrow_credits: number; runway_ticks: number };
      }>(`/api/agents/${id}`),
    enabled: Boolean(id),
  });

  useEffect(() => {
    if (detail?.agent?.strategy?.objective !== undefined) {
      setPlayerPrompt(detail.agent.strategy.objective);
    }
  }, [detail?.agent?.strategy?.objective]);

  const { data: decisions } = useQuery({
    queryKey: ['agent', id, 'decisions'],
    queryFn: () =>
      apiFetch<{
        ticks: Array<{
          id: string;
          seq: number;
          status: string;
          inference_cost: string;
          plan?: {
            situation: string;
            opportunities: Array<{ id: string; description: string; est_cost: number; est_return: number; confidence: number }>;
            decision: { rationale: string; actions: Array<{ tool: string; args: Record<string, unknown> }>; wait_reason?: string };
          };
          results?: {
            executed: Array<{ tool: string; ok: boolean; summary: string; spendCredits: number }>;
            blocked: Array<{ tool: string; reasons: string[] }>;
          };
        }>;
      }>(`/api/agents/${id}/decisions`),
    enabled: Boolean(id),
  });

  const { data: ledger } = useQuery({
    queryKey: ['agent', id, 'ledger'],
    queryFn: () =>
      apiFetch<{
        entries: Array<{ id: number; ts: string; delta: string; reason: string; hedera_tx_id?: string | null }>;
      }>(`/api/agents/${id}/ledger`),
    enabled: Boolean(id) && tab === 'ledger',
  });

  const ag = detail?.agent;
  if (!ag) return <div className="p-4 text-haze">Loading agent...</div>;

  return (
    <div className="p-3 space-y-4">
      <div className="px-box p-3 flex items-center gap-3">
        <PlaceholderSprite archetype={ag.archetype} size={64} dormant={ag.state === 'DORMANT'} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-ui text-xl text-frost truncate">{ag.ens_name}</h1>
            <StatePill state={ag.state} />
          </div>
          <div className="font-display text-lg text-gold mt-1">
            ◎ {detail.treasury.liquid_credits.toFixed(1)}
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-haze">
            <span>Runway {detail.treasury.runway_ticks}</span>
            <div className="flex-1">
              <PxBar value={detail.treasury.runway_ticks} max={20} color="var(--moss)" />
            </div>
          </div>
        </div>
      </div>

      <div className="flex gap-2">
        <button
          onClick={async () => {
            await apiFetch(`/api/agents/${ag.id}/fund`, { method: 'POST', body: JSON.stringify({ amount_credits: 50 }) });
            qc.invalidateQueries({ queryKey: ['agent', id] });
          }}
          className="px-btn flex-1 text-sm"
        >
          Fund +50cr
        </button>
        <button
          onClick={() => setTab(tab === 'why' ? 'ledger' : 'why')}
          className="px-btn flex-1 text-sm !bg-dusk-2 !text-frost"
        >
          {tab === 'why' ? 'View Ledger' : 'View Why'}
        </button>
      </div>

      <div className="px-box p-3 space-y-2">
        <div className="flex justify-between items-center">
          <span className="font-ui text-sm text-frost">Additional Player Prompt</span>
          <span className="text-xs text-haze">Runs with global {ag.archetype} prompt</span>
        </div>
        <div className="flex gap-2">
          <input
            value={playerPrompt}
            onChange={(e) => {
              setPlayerPrompt(e.target.value);
              setPromptSaved(false);
            }}
            placeholder="e.g. Focus on capturing Hub first, avoid raids"
            maxLength={500}
            className="flex-1 p-2 bg-ink border-2 border-grid text-frost font-ui text-sm"
          />
          <button
            onClick={async () => {
              const s = detail.agent.strategy ?? {
                risk_tolerance: 0.5,
                time_horizon_epochs: 8,
                intel_budget_pct: 0.2,
                expansion_bias: 0.5,
                raid_bias: 0.2,
                objective: '',
              };
              await apiFetch(`/api/agents/${ag.id}/strategy`, {
                method: 'PATCH',
                body: JSON.stringify({ ...s, objective: playerPrompt }),
              });
              setPromptSaved(true);
              qc.invalidateQueries({ queryKey: ['agent', id] });
            }}
            className="px-btn !min-h-[40px] !py-1 !px-3 text-xs"
          >
            {promptSaved ? 'Saved' : 'Save'}
          </button>
        </div>
      </div>

      {tab === 'why' && (
        <div className="space-y-4">
          {(decisions?.ticks ?? []).map((t) => (
            <div key={t.id} className="px-box p-3 space-y-3">
              <div className="flex justify-between text-xs text-haze font-log">
                <span>Tick #{t.seq} · {t.status}</span>
                <span>Thinking {(Number(t.inference_cost) / 1e6).toFixed(2)}cr</span>
              </div>

              {t.plan && <PxDialogue archetype={ag.archetype} text={t.plan.situation} dormant={ag.state === 'DORMANT'} />}

              {t.plan && t.plan.opportunities.length > 0 && (
                <div className="text-sm space-y-1">
                  <div className="text-haze">Considered</div>
                  {t.plan.opportunities.map((op) => (
                    <div key={op.id} className="text-frost font-log text-lg">
                      • {op.description} (cost {op.est_cost}cr, ret {op.est_return}cr)
                    </div>
                  ))}
                </div>
              )}

              <div className="text-sm space-y-1">
                <div className="text-haze">Chose</div>
                {(t.results?.executed ?? []).map((ex, i) => (
                  <div key={i} className={`font-log text-lg ${ex.ok ? 'text-moss' : 'text-flare'}`}>
                    {ex.ok ? '✓' : '✗'} {ex.summary}
                  </div>
                ))}
                {(t.results?.blocked ?? []).map((bl, i) => (
                  <div key={i} className="font-log text-lg text-ember flex items-center gap-1.5">
                    <PxIcon name="shield" scale={2} /> Blocked {bl.tool}: {bl.reasons.join(', ')}
                  </div>
                ))}
                {t.results?.executed.length === 0 && t.results?.blocked.length === 0 && (
                  <div className="font-log text-lg text-haze">Waited: {t.plan?.decision.wait_reason ?? 'no high-EV action'}</div>
                )}
              </div>
            </div>
          ))}
          {(!decisions || decisions.ticks.length === 0) && (
            <div className="px-box p-4 text-haze text-center">No ticks recorded yet.</div>
          )}
        </div>
      )}

      {tab === 'ledger' && (
        <div className="px-box p-3 space-y-2 font-log text-lg">
          {(ledger?.entries ?? []).map((e) => {
            const amt = Number(e.delta) / 1e6;
            return (
              <div key={e.id} className="flex justify-between items-center border-b border-grid pb-1">
                <div>
                  <span className="text-frost">{e.reason}</span>
                  <div className="text-xs text-haze">{e.ts.slice(11, 19)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={amt >= 0 ? 'text-moss' : 'text-flare'}>
                    {amt >= 0 ? `+${amt.toFixed(2)}` : amt.toFixed(2)}cr
                  </span>
                  {e.hedera_tx_id && (
                    <a href={HASHSCAN_TX(e.hedera_tx_id)} target="_blank" rel="noreferrer" className="text-cyan underline text-sm">
                      tx
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
