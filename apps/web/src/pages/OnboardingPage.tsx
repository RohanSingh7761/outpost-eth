import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAccount, useConnect, useSignMessage } from 'wagmi';
import { SiweMessage } from 'siwe';
import { apiFetch } from '../lib/api';
import { PlaceholderSprite } from '../ui/PixelUI';

export function OnboardingPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { address, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { signMessageAsync } = useSignMessage();

  const [step, setStep] = useState(1);
  const [archetype, setArchetype] = useState<'SCOUT' | 'COMMANDER' | 'MERCHANT'>('SCOUT');
  const [username, setUsername] = useState('');
  const [objective, setObjective] = useState('Maximize profit and survive.');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSiwe() {
    setError('');
    setBusy(true);
    try {
      const { nonce } = await apiFetch<{ nonce: string }>('/api/auth/nonce');
      const msg = new SiweMessage({
        domain: window.location.host,
        address: address!,
        statement: 'Sign in to OUTPOST',
        uri: window.location.origin,
        version: '1',
        chainId: 11155111,
        nonce,
      }).prepareMessage();
      const signature = await signMessageAsync({ message: msg });
      await apiFetch('/api/auth/verify', { method: 'POST', body: JSON.stringify({ message: msg, signature }) });
      await qc.invalidateQueries({ queryKey: ['me'] });
      setStep(2);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'SIWE failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleLaunch() {
    setError('');
    setBusy(true);
    try {
      const defaults = {
        SCOUT: { max_spend_per_action: 40, epoch_spend_cap: 80, survival_reserve: 40, approval_threshold: 150, max_open_missions: 3, max_vault_exposure_pct: 0, allowed_actions: ['post_mission:OBSERVE', 'buy_intel', 'publish_intel_listing'] },
        COMMANDER: { max_spend_per_action: 150, epoch_spend_cap: 250, survival_reserve: 80, approval_threshold: 250, max_open_missions: 2, max_vault_exposure_pct: 60, allowed_actions: ['post_mission:OBSERVE', 'post_mission:CAPTURE', 'post_mission:RAID', 'buy_intel', 'topup_vault'] },
        MERCHANT: { max_spend_per_action: 60, epoch_spend_cap: 100, survival_reserve: 50, approval_threshold: 150, max_open_missions: 2, max_vault_exposure_pct: 30, allowed_actions: ['post_mission:OBSERVE', 'buy_intel', 'publish_intel_listing'] },
      }[archetype];

      const res = await apiFetch<{ agentId: string }>('/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          label: username.toLowerCase().trim(),
          archetype,
          strategy: {
            risk_tolerance: 0.5,
            time_horizon_epochs: 8,
            intel_budget_pct: 0.2,
            expansion_bias: archetype === 'COMMANDER' ? 0.7 : 0.1,
            raid_bias: archetype === 'COMMANDER' ? 0.4 : 0,
            objective,
          },
          mandate: defaults,
        }),
      });
      nav(`/agents/${res.agentId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Launch failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-4 space-y-4">
      <div className="flex justify-between items-center text-sm text-haze">
        <span>Step {step} of 4</span>
        {step > 1 && (
          <button onClick={() => setStep(step - 1)} className="text-cyan">
            Back
          </button>
        )}
      </div>

      {error && <div className="px-box p-3 bg-flare text-ink text-sm">{error}</div>}

      {step === 1 && (
        <div className="px-box p-4 space-y-4">
          <h1 className="font-display text-base text-frost">Connect wallet</h1>
          {!isConnected ? (
            <button
              onClick={() => connect({ connector: connectors[0] })}
              className="px-btn w-full"
            >
              Connect MetaMask
            </button>
          ) : (
            <div className="space-y-3">
              <div className="font-log text-lg text-cyan">{address}</div>
              <button disabled={busy} onClick={handleSiwe} className="px-btn w-full">
                {busy ? 'Signing...' : 'Sign in with Ethereum'}
              </button>
            </div>
          )}
          <button
            onClick={async () => {
              await apiFetch('/api/auth/guest', { method: 'POST' });
              await qc.invalidateQueries({ queryKey: ['me'] });
              setStep(2);
            }}
            className="text-sm text-haze underline block mx-auto"
          >
            Quick start without MetaMask
          </button>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <h1 className="font-display text-base text-frost">Pick archetype</h1>
          {(['SCOUT', 'COMMANDER', 'MERCHANT'] as const).map((arch) => (
            <div
              key={arch}
              onClick={() => setArchetype(arch)}
              className={`px-box p-3 flex items-center gap-3 cursor-pointer ${
                archetype === arch ? 'outline outline-4 outline-white' : ''
              }`}
            >
              <PlaceholderSprite archetype={arch} size={48} />
              <div>
                <div className="font-ui text-lg text-frost">{arch}</div>
                <div className="text-sm text-haze">
                  {arch === 'SCOUT' ? 'Sells hex surveys (300cr)' : arch === 'COMMANDER' ? 'Captures & raids (700cr)' : 'Trades intel (400cr)'}
                </div>
              </div>
            </div>
          ))}
          <button onClick={() => setStep(3)} className="px-btn w-full">
            Continue
          </button>
        </div>
      )}

      {step === 3 && (
        <div className="px-box p-4 space-y-3">
          <h1 className="font-display text-base text-frost">Choose your username</h1>
          <p className="text-sm text-haze">
            Your username becomes your agent&apos;s on-chain ENS subname on Sepolia.
          </p>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
            placeholder="e.g. rohan01"
            maxLength={20}
            className="w-full p-3 bg-ink border-2 border-frost text-frost font-log text-xl"
          />
          <div className="text-sm text-cyan">ENS Subname: {username || 'username'}.outpost.eth</div>
          <button disabled={username.length < 3} onClick={() => setStep(4)} className="px-btn w-full">
            Continue
          </button>
        </div>
      )}

      {step === 4 && (
        <div className="px-box p-4 space-y-3">
          <h1 className="font-display text-base text-frost">Objective & launch</h1>
          <textarea
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            rows={3}
            className="w-full p-2 bg-ink border-2 border-frost text-frost font-ui"
          />
          <button disabled={busy} onClick={handleLaunch} className="px-btn w-full">
            {busy ? 'Creating Hedera wallet & ENS...' : 'Launch Agent'}
          </button>
        </div>
      )}
    </div>
  );
}
