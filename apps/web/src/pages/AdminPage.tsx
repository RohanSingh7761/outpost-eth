import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';

export function AdminPage() {
  const qc = useQueryClient();
  const [token, setToken] = useState('dev-admin-token');
  const [msg, setMsg] = useState('');

  async function adminPost(path: string, body?: unknown) {
    setMsg('');
    try {
      const res = await apiFetch(path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: body ? JSON.stringify(body) : undefined,
      });
      setMsg(JSON.stringify(res));
      qc.invalidateQueries({ queryKey: ['world'] });
      qc.invalidateQueries({ queryKey: ['events'] });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Admin error');
    }
  }

  function recenterToMyLocation() {
    navigator.geolocation.getCurrentPosition(
      (pos) => adminPost('/api/admin/world/recenter', { lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => setMsg(`GPS error: ${err.message}`),
      { enableHighAccuracy: true },
    );
  }

  return (
    <div className="p-4 space-y-4">
      <div className="px-box p-4 space-y-3">
        <h1 className="font-display text-base text-flare">Admin Console</h1>
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="ADMIN_TOKEN"
          className="w-full p-2 bg-ink border-2 border-frost text-frost"
        />

        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => adminPost('/api/admin/world/pause')} className="px-btn text-sm">
            Pause World
          </button>
          <button onClick={() => adminPost('/api/admin/world/resume')} className="px-btn text-sm !bg-moss">
            Resume World
          </button>
          <button onClick={() => adminPost('/api/admin/world/resolve-epoch')} className="px-btn text-sm !bg-cyan">
            Resolve Epoch
          </button>
          <button onClick={() => adminPost('/api/admin/demo/rogue-offer')} className="px-btn text-sm !bg-rogue">
            Trigger Rogue
          </button>
        </div>

        <button onClick={recenterToMyLocation} className="px-btn w-full text-sm !bg-ember">
          Center 7-Hex Map on My Real GPS Location
        </button>

        {msg && <pre className="px-box p-2 bg-ink text-xs font-log overflow-x-auto">{msg}</pre>}
      </div>
    </div>
  );
}
