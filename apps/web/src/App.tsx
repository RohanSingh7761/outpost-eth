import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createConfig, http, WagmiProvider } from 'wagmi';
import { sepolia } from 'wagmi/chains';
import { injected } from 'wagmi/connectors';
import { AppShell } from './features/layout/AppShell';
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

function OutpostRoutes() {
  useOutpostStream();
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<MapPage />} />
        <Route path="/agents" element={<AgentsPage />} />
        <Route path="/agents/:id" element={<AgentDetailPage />} />
        <Route path="/market" element={<MarketPage />} />
        <Route path="/feed" element={<FeedPage />} />
        <Route path="/wallet" element={<WalletPage />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/courier" element={<CourierPage />} />
        <Route path="/watch" element={<WatchPage />} />
        <Route path="/judge" element={<JudgePage />} />
        <Route path="/admin" element={<AdminPage />} />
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
