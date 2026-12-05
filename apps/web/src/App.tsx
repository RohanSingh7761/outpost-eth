import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createConfig, http, WagmiProvider } from 'wagmi';
import { sepolia } from 'wagmi/chains';
import { injected } from 'wagmi/connectors';
import { AppShell } from './features/layout/AppShell';
import { apiFetch } from './lib/api';
import { useOutpostStream } from './lib/sse';
import { MapPage } from './pages/MapPage';
import { AgentsPage } from './pages/AgentsPage';
import { AgentDetailPage } from './pages/AgentDetailPage';
import { MarketPage } from './pages/MarketPage';
import { FeedPage } from './pages/FeedPage';
import { WalletPage } from './pages/WalletPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { CourierPage } from './pages/CourierPage';
import { WatchPage } from './pages/WatchPage';
import { JudgePage } from './pages/JudgePage';
import { AdminPage } from './pages/AdminPage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5000 } },
});

const wagmiConfig = createConfig({
  chains: [sepolia],
  connectors: [injected()],
  transports: {
    [sepolia.id]: http(),
  },
});

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { data: me, isLoading } = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<{ player: { id: string } | null }>('/api/me'),
  });

  if (isLoading) {
    return <div className="p-4 text-haze font-ui">Checking session...</div>;
  }
  if (!me?.player) {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

function OutpostRoutes() {
  useOutpostStream();
  return (
    <AppShell>
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/" element={<ProtectedRoute><MapPage /></ProtectedRoute>} />
        <Route path="/agents" element={<ProtectedRoute><AgentsPage /></ProtectedRoute>} />
        <Route path="/agents/:id" element={<ProtectedRoute><AgentDetailPage /></ProtectedRoute>} />
        <Route path="/market" element={<ProtectedRoute><MarketPage /></ProtectedRoute>} />
        <Route path="/feed" element={<ProtectedRoute><FeedPage /></ProtectedRoute>} />
        <Route path="/wallet" element={<ProtectedRoute><WalletPage /></ProtectedRoute>} />
        <Route path="/courier" element={<ProtectedRoute><CourierPage /></ProtectedRoute>} />
        <Route path="/watch" element={<ProtectedRoute><WatchPage /></ProtectedRoute>} />
        <Route path="/judge" element={<ProtectedRoute><JudgePage /></ProtectedRoute>} />
        <Route path="/admin" element={<ProtectedRoute><AdminPage /></ProtectedRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export function App() {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <OutpostRoutes />
        </BrowserRouter>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
