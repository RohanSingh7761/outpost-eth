const API_BASE = import.meta.env.VITE_API_URL || '';

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `HTTP ${res.status}`);
  }
  return data as T;
}

export const HASHSCAN_TX = (txId: string) => {
  const [account, ts] = txId.split('@');
  const formatted = ts ? `${account}-${ts.replace('.', '-')}` : txId;
  return `https://hashscan.io/testnet/transaction/${formatted}`;
};
