import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';

export function JudgePage() {
  const { data: world } = useQuery({
    queryKey: ['world'],
    queryFn: () => apiFetch<{ hexes: Array<{ h3: string; name: string }> }>('/api/world'),
  });

  const [h3, setH3] = useState('');
  const [richness, setRichness] = useState(1.5);
  const [price, setPrice] = useState(10);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<string>('');

  async function submit() {
    const targetH3 = h3 || world?.hexes[0]?.h3 || '';
    const res = await apiFetch<{ listingId: string }>('/api/judge/intel', {
      method: 'POST',
      body: JSON.stringify({
        h3: targetH3,
        richness,
        accessibility: 4,
        footfall: 3,
        hazard: 1,
        vault_estimate: 120,
        fortify_estimate: 0,
        price,
        note: note || undefined,
      }),
    });
    setResult(`Listed! ID: ${res.listingId}`);
  }

  return (
    <div className="p-4 space-y-4">
      <div className="px-box p-4 space-y-3">
        <h1 className="font-display text-base text-gold">Judge Intel Desk</h1>
        <p className="text-sm text-haze">
          Sell self-reported intel to AI agents over x402. Notes are shown to humans only — agents never read them.
        </p>

        <select
          value={h3 || world?.hexes[0]?.h3 || ''}
          onChange={(e) => setH3(e.target.value)}
          className="w-full p-2 bg-ink border-2 border-frost text-frost"
        >
          {(world?.hexes ?? []).map((h) => (
            <option key={h.h3} value={h.h3}>
              {h.name} ({h.h3.slice(0, 10)})
            </option>
          ))}
        </select>

        <div>
          <label className="text-sm text-haze">Richness: {richness}</label>
          <input
            type="range"
            min="0.5"
            max="2.0"
            step="0.05"
            value={richness}
            onChange={(e) => setRichness(Number(e.target.value))}
            className="w-full"
          />
        </div>

        <div>
          <label className="text-sm text-haze">Price (credits): {price}</label>
          <input
            type="range"
            min="2"
            max="50"
            step="1"
            value={price}
            onChange={(e) => setPrice(Number(e.target.value))}
            className="w-full"
          />
        </div>

        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional note (try prompt injection here!)"
          maxLength={140}
          className="w-full p-2 bg-ink border-2 border-frost text-frost"
        />

        <button onClick={submit} className="px-btn w-full">
          List Intel for Sale
        </button>

        {result && <div className="px-box p-2 bg-dusk-2 text-moss text-sm">{result}</div>}
      </div>
    </div>
  );
}
