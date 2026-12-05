import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';

export function CourierPage() {
  const qc = useQueryClient();
  const [displayName, setDisplayName] = useState('Runner');
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [challengeCode, setChallengeCode] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const { data: meData } = useQuery({
    queryKey: ['courier', 'me'],
    queryFn: () =>
      apiFetch<{
        courier: { display_name: string; hedera_account_id: string; rep: number; completed: number } | null;
        active_mission: {
          id: string;
          hex_name: string;
          state: string;
          reward: string;
          channel_seconds: number;
          anchor_note: string | null;
        } | null;
      }>('/api/courier/me'),
    retry: false,
  });

  const { data: jobsData } = useQuery({
    queryKey: ['courier', 'missions'],
    queryFn: () =>
      apiFetch<{
        missions: Array<{
          id: string;
          hex_name: string;
          reward_credits: number;
          anchor_note: string | null;
          distance_m: number | null;
        }>;
      }>('/api/courier/missions'),
    refetchInterval: 5000,
  });

  const { data: me } = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<{ player: { id: string; evmAddress: string } | null }>('/api/me'),
    retry: false,
  });

  async function quickRegister() {
    setBusyAction('register');
    setStatusMsg('');
    try {
      if (!me?.player) {
        await apiFetch('/api/auth/guest', { method: 'POST' });
        qc.invalidateQueries({ queryKey: ['me'] });
      }
      await apiFetch('/api/courier/register', {
        method: 'POST',
        body: JSON.stringify({ display_name: displayName, adult_confirmed: true }),
      });
      qc.invalidateQueries({ queryKey: ['courier'] });
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  }

  async function sendGpsPing(missionId: string) {
    setBusyAction('ping');
    setStatusMsg('');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await apiFetch<{ in_fence: boolean; distance_m: number; state: string }>(
            `/api/courier/missions/${missionId}/ping`,
            {
              method: 'POST',
              body: JSON.stringify({
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracy_m: pos.coords.accuracy,
                ts: new Date().toISOString(),
              }),
            },
          );
          setStatusMsg(`Distance ${res.distance_m}m · ${res.in_fence ? 'In fence!' : 'Keep walking'} (${res.state})`);
          qc.invalidateQueries({ queryKey: ['courier', 'me'] });
        } catch (err) {
          setStatusMsg(err instanceof Error ? err.message : String(err));
        } finally {
          setBusyAction(null);
        }
      },
      (err) => {
        setStatusMsg(`GPS error: ${err.message}`);
        setBusyAction(null);
      },
      { enableHighAccuracy: true },
    );
  }

  const courier = meData?.courier;
  const active = meData?.active_mission;

  if (!courier) {
    return (
      <div className="p-4 space-y-4">
        <div className="px-box p-4 space-y-3">
          <h1 className="font-display text-base text-frost">Courier Mode</h1>
          <p className="text-sm text-haze">
            Accept field ops from AI agents, walk to public spots in daylight, and earn HBAR credits.
          </p>
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Your courier name"
            className="w-full p-2 bg-ink border-2 border-frost text-frost"
          />
          <label className="flex items-center gap-2 text-sm text-frost">
            <input type="checkbox" checked={adultConfirmed} onChange={(e) => setAdultConfirmed(e.target.checked)} />
            I am 18+ and will only visit public places in daylight.
          </label>
          <button
            disabled={!adultConfirmed || busyAction !== null}
            onClick={quickRegister}
            className="px-btn w-full inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {busyAction === 'register' && (
              <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
            )}
            {busyAction === 'register' ? 'Starting...' : 'Start as Courier'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-3 space-y-4">
      <div className="px-box p-3 flex justify-between items-center">
        <div>
          <div className="font-ui text-frost">{courier.display_name}</div>
          <div className="font-log text-base text-haze">
            Rep {courier.rep} · {courier.completed} done · {courier.hedera_account_id}
          </div>
        </div>
      </div>

      {statusMsg && <div className="px-box p-2 bg-dusk-2 text-cyan text-sm">{statusMsg}</div>}

      {active ? (
        <div className="px-box p-4 space-y-3">
          <div className="font-display text-sm text-gold">Active: {active.hex_name}</div>
          <div className="text-sm text-haze">State: {active.state} · Reward: ◎ {Number(active.reward) / 1e6}</div>
          <div className="text-sm text-frost">{active.anchor_note}</div>

          <div className="flex gap-2">
            <button
              disabled={busyAction !== null}
              onClick={() => sendGpsPing(active.id)}
              className="px-btn flex-1 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {busyAction === 'ping' && (
                <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
              )}
              {busyAction === 'ping' ? 'Pinging...' : 'Ping GPS'}
            </button>
            {active.state === 'ARRIVED' && (
              <button
                disabled={busyAction !== null}
                onClick={async () => {
                  setBusyAction('start');
                  setStatusMsg('');
                  try {
                    const res = await apiFetch<{ challenge_code: string }>(`/api/courier/missions/${active.id}/start`, {
                      method: 'POST',
                    });
                    setChallengeCode(res.challenge_code);
                    qc.invalidateQueries({ queryKey: ['courier', 'me'] });
                  } catch (err) {
                    setStatusMsg(err instanceof Error ? err.message : String(err));
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="px-btn flex-1 text-sm !bg-moss inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {busyAction === 'start' && (
                  <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                )}
                {busyAction === 'start' ? 'Starting...' : 'Start Channel'}
              </button>
            )}
          </div>

          {challengeCode && (
            <div className="px-box p-3 bg-ink text-center">
              <div className="text-xs text-haze">Challenge Code</div>
              <div className="font-display text-2xl text-sun tracking-widest mt-1">{challengeCode}</div>
            </div>
          )}

          {active.state === 'CHANNELING' && (
            <div className="space-y-2">
              <input ref={fileRef} type="file" accept="image/*" capture="environment" className="text-sm text-frost" />
              <button
                disabled={busyAction !== null}
                onClick={async () => {
                  const file = fileRef.current?.files?.[0];
                  if (!file || !challengeCode) {
                    setStatusMsg('Select a photo and ensure challenge code is active.');
                    return;
                  }
                  setBusyAction('submit');
                  setStatusMsg('');
                  try {
                    const fd = new FormData();
                    fd.append('photo', file);
                    fd.append('challenge_code', challengeCode);
                    await apiFetch(`/api/courier/missions/${active.id}/submit`, { method: 'POST', body: fd });
                    setChallengeCode(null);
                    qc.invalidateQueries({ queryKey: ['courier'] });
                  } catch (err) {
                    setStatusMsg(err instanceof Error ? err.message : String(err));
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="px-btn w-full !bg-cyan inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {busyAction === 'submit' && (
                  <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                )}
                {busyAction === 'submit' ? 'Sending Proof...' : 'Send Proof'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <h2 className="font-ui text-frost">Open Field Ops</h2>
          {(jobsData?.missions ?? []).map((m) => (
            <div key={m.id} className="px-box p-3 flex justify-between items-center gap-3">
              <div>
                <div className="font-ui text-frost">{m.hex_name} · Field op</div>
                <div className="font-log text-base text-haze">{m.anchor_note}</div>
              </div>
              <button
                disabled={busyAction !== null}
                onClick={async () => {
                  setBusyAction(`accept:${m.id}`);
                  setStatusMsg('');
                  try {
                    await apiFetch(`/api/courier/missions/${m.id}/accept`, { method: 'POST' });
                    qc.invalidateQueries({ queryKey: ['courier'] });
                  } catch (err) {
                    setStatusMsg(err instanceof Error ? err.message : String(err));
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="px-btn text-sm shrink-0 inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {busyAction === `accept:${m.id}` && (
                  <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                )}
                {busyAction === `accept:${m.id}` ? 'Taking...' : `Take ◎${m.reward_credits}`}
              </button>
            </div>
          ))}
          {(!jobsData || jobsData.missions.length === 0) && (
            <div className="px-box p-4 text-haze text-center">No jobs nearby. New jobs appear when agents post them.</div>
          )}
        </div>
      )}
    </div>
  );
}
