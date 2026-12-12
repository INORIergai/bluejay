import { useEffect } from 'react';
import {
  createHashRouter,
  Navigate,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from './lib/api/client';
import { useAuthStore } from './store/auth';
import { toast } from './store/ui';
import { ToastViewport } from './components/ui/ToastViewport';
import { AppShell } from './components/layout/AppShell';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { PolicyPage } from './pages/PolicyPage';
import { OtaPage } from './pages/OtaPage';
import { NoticesPage } from './pages/NoticesPage';
import { BugsPage } from './pages/BugsPage';
import { QuotasPage } from './pages/QuotasPage';
import { AuditPage } from './pages/AuditPage';
import { ConnectorsPage } from './pages/ConnectorsPage';
import { PluginsPage } from './pages/PluginsPage';
import { UsersPage } from './pages/UsersPage';
import { ModelSettingsPage } from './pages/ModelSettingsPage';
import { QualityPage } from './pages/QualityPage';
import { AgentsPage } from './pages/AgentsPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        if (error instanceof ApiError && [400, 401, 403, 404, 409].includes(error.status)) {
          return false;
        }
        return failureCount < 1;
      },
    },
  },
});

function RequireAuth() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const location = useLocation();
  if (!token || !user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <AppShell />;
}

function Root() {
  const navigate = useNavigate();
  const logout = useAuthStore((s) => s.logout);

  useEffect(() => {
    const onUnauthorized = () => {
      logout();
      toast('登录状态已失效，请重新登录', 'warning');
      navigate('/login', { replace: true });
    };
    window.addEventListener('agentdesk:unauthorized', onUnauthorized);
    return () => window.removeEventListener('agentdesk:unauthorized', onUnauthorized);
  }, [logout, navigate]);

  return <Outlet />;
}

const router = createHashRouter([
  {
    element: <Root />,
    children: [
      { path: '/login', element: <LoginPage /> },
      {
        path: '/',
        element: <RequireAuth />,
        children: [
          { index: true, element: <Navigate to="/overview" replace /> },
          { path: 'overview', element: <OverviewPage /> },
          { path: 'policy', element: <PolicyPage /> },
          { path: 'ota', element: <OtaPage /> },
          { path: 'notices', element: <NoticesPage /> },
          { path: 'bugs', element: <BugsPage /> },
          { path: 'quotas', element: <QuotasPage /> },
          // 资产审核已下线（2026-12-12）：旧链接重定向到配额页
          { path: 'assets', element: <Navigate to="/quotas" replace /> },
          { path: 'quality', element: <QualityPage /> },
          { path: 'agents', element: <AgentsPage /> },
          { path: 'users', element: <UsersPage /> },
          { path: 'model', element: <ModelSettingsPage /> },
          { path: 'audit', element: <AuditPage /> },
          { path: 'connectors', element: <ConnectorsPage /> },
          { path: 'plugins', element: <PluginsPage /> },
        ],
      },
      { path: '*', element: <Navigate to="/overview" replace /> },
    ],
  },
]);

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <ToastViewport />
    </QueryClientProvider>
  );
}
