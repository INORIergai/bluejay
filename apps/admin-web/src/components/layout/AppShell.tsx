import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Blocks,
  Bot,
  Bug,
  Cpu,
  Gauge,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Moon,
  PackageOpen,
  PlugZap,
  Radio,
  ScrollText,
  ShieldCheck,
  Sun,
  Users,
} from 'lucide-react';
import { adminApi } from '../../lib/api/endpoints';
import { isMockEnabled } from '../../lib/runtime';
import { useAdminWs } from '../../hooks/useAdminWs';
import { qk } from '../../hooks/queries';
import { useAuthStore } from '../../store/auth';
import { usePresenceStore } from '../../store/presence';
import { useUiStore } from '../../store/ui';
import { cn } from '../../lib/cn';
import { BluejayMark } from '../brand/BluejayMark';
import { Button } from '../ui/Button';
import { TextField } from '../ui/Field';
import { Overlay } from '../ui/Overlay';
import { toast } from '../../store/ui';

const NAV_ITEMS = [
  { id: 'overview', path: '/overview', label: '总览大盘', icon: LayoutDashboard },
  { id: 'policy', path: '/policy', label: '客户端策略下发', icon: ShieldCheck },
  { id: 'ota', path: '/ota', label: '客户端发包与 OTA', icon: PackageOpen },
  { id: 'notices', path: '/notices', label: '全员通知中心', icon: Megaphone },
  { id: 'bugs', path: '/bugs', label: '故障与 Bug 上报', icon: Bug },
  { id: 'quotas', path: '/quotas', label: '部门配额', icon: Gauge },
  { id: 'agents', path: '/agents', label: 'AI 员工运行配置', icon: Bot },
  { id: 'quality', path: '/quality', label: 'AI 员工质量', icon: BarChart3 },
  { id: 'users', path: '/users', label: '用户与权限管理', icon: Users },
  { id: 'model', path: '/model', label: '模型网关配置', icon: Cpu },
  { id: 'audit', path: '/audit', label: '全局审计日志', icon: ScrollText },
  { id: 'connectors', path: '/connectors', label: '连接器状态', icon: PlugZap },
  { id: 'plugins', path: '/plugins', label: '插件授权', icon: Blocks },
] as const;

const ROLE_LABEL: Record<string, string> = {
  employee: '员工',
  dept_admin: '部门管理员',
  platform_admin: '平台管理员',
};

export function AppShell() {
  useAdminWs();
  const location = useLocation();
  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const presence = usePresenceStore();
  const mock = isMockEnabled();

  // 自助改密：统一初始密码只用于建号 / 重置，员工登录后在此换成自己的口令。
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdForm, setPwdForm] = useState({ current: '', next: '', confirm: '' });
  const [pwdError, setPwdError] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);

  function openPassword() {
    setPwdForm({ current: '', next: '', confirm: '' });
    setPwdError('');
    setPwdOpen(true);
  }

  async function submitPassword() {
    setPwdError('');
    if (!pwdForm.current) return setPwdError('请填写当前密码');
    if (pwdForm.next.length < 8) return setPwdError('新密码至少 8 位');
    if (pwdForm.next !== pwdForm.confirm) return setPwdError('两次输入的新密码不一致');
    if (pwdForm.next === pwdForm.current) return setPwdError('新密码不能与当前密码相同');
    setPwdSaving(true);
    try {
      await adminApi.changePassword(pwdForm.current, pwdForm.next);
      toast('密码已修改，下次登录请使用新密码', 'success');
      setPwdOpen(false);
      setPwdForm({ current: '', next: '', confirm: '' });
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : '修改密码失败');
    } finally {
      setPwdSaving(false);
    }
  }

  const overviewQuery = useQuery({ queryKey: qk.overview, queryFn: adminApi.overview });
  const bugsQuery = useQuery({
    queryKey: qk.bugs(),
    queryFn: () => adminApi.bugs(),
    staleTime: 30_000,
  });
  const noticesQuery = useQuery({
    queryKey: qk.notices,
    queryFn: adminApi.notices,
    staleTime: 30_000,
  });

  const current = NAV_ITEMS.find((n) => location.pathname.startsWith(n.path)) ?? NAV_ITEMS[0];
  useEffect(() => {
    document.title = `${current.label} · Bluejay Admin`;
  }, [current.label]);

  const openBugs = (bugsQuery.data ?? []).filter((b) => b.status !== 'resolved' && b.status !== 'ignored').length;
  const activeNotices = (noticesQuery.data ?? []).filter((n) => n.status === 'active').length;

  const badges: Record<string, number> = {
    bugs: openBugs,
    notices: activeNotices,
  };

  const onlineClients = presence.onlineClients ?? overviewQuery.data?.onlineClients ?? null;
  const wsConnected = presence.connected;

  return (
    <div className="app-layout">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-3 focus:py-2 focus:bg-surface focus:border focus:border-line-strong focus:rounded-lg"
      >
        跳到主内容
      </a>

      <aside className="sidebar">
        <div>
          <div className="h-14 px-4 border-b border-line flex items-center gap-2.5">
            <BluejayMark size={30} className="shrink-0" />
            <div className="brand-text min-w-0">
              <div className="font-bold text-[14px] leading-tight">Bluejay Admin</div>
              <div className="mono text-[10.5px] text-faint">内网托管版 v1.3</div>
            </div>
          </div>

          <nav className="flex-1 overflow-y-auto px-2.5 py-3 flex flex-col gap-[3px]" aria-label="主导航">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const badge = badges[item.id] ?? 0;
              return (
                <NavLink
                  key={item.id}
                  to={item.path}
                  className={({ isActive }) => cn('nav-item', isActive && 'active')}
                  aria-current={location.pathname.startsWith(item.path) ? 'page' : undefined}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon size={16} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
                    <span className="nav-text truncate">{item.label}</span>
                  </span>
                  {badge > 0 ? (
                    <span
                      className={cn('nav-badge', item.id === 'notices' && 'nav-badge-blue')}
                      aria-label={`${badge} 项待处理`}
                    >
                      {badge}
                    </span>
                  ) : null}
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="px-3.5 py-3 border-t border-line bg-subtle text-[11.5px]">
          <div className="flex items-center gap-2">
            <span
              className="dot-pulse w-2 h-2 rounded-full shrink-0"
              style={{ background: wsConnected ? 'var(--success)' : 'var(--warning)' }}
              aria-hidden="true"
            />
            <div className="footer-text min-w-0">
              <div className="font-semibold text-ink truncate">
                {wsConnected ? 'Docker 内网节点' : 'WebSocket 重连中'}
              </div>
              <div className="text-faint text-[11px]">
                {onlineClients ?? '—'} 台在线 · {presence.source === 'mock' ? 'WS 模拟' : wsConnected ? 'WS 正常' : 'WS 断开'}
              </div>
            </div>
          </div>
          {mock ? (
            <div className="footer-text mt-2 text-[10.5px] text-warning">演示模式 · 数据为本地模拟</div>
          ) : null}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="top-bar">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-[15.5px] font-bold whitespace-nowrap">{current.label}</h1>
            <span className="pill pill-accent mono font-semibold">
              Policy v{overviewQuery.data?.policyVersion ?? '—'}
            </span>
            {mock ? <span className="pill pill-warning font-semibold">MOCK</span> : null}
          </div>

          <div className="flex items-center gap-2">
            <span
              className="pill pill-success mono"
              title={wsConnected ? '管理端 WebSocket 已连接，在线终端数实时更新' : 'WebSocket 未连接，显示最近一次数据'}
            >
              <Radio size={12} aria-hidden="true" />
              <span className="hide-sm">在线终端</span>
              <strong>{onlineClients ?? '—'}</strong>
            </span>

            <button
              type="button"
              onClick={toggleTheme}
              className="btn btn-surface"
              style={{ width: 32, height: 32, padding: 0, borderRadius: 8 }}
              aria-label={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
              title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
            >
              {theme === 'dark' ? (
                <Sun size={15} aria-hidden="true" />
              ) : (
                <Moon size={15} aria-hidden="true" />
              )}
            </button>

            <div className="hidden sm:flex flex-col items-end leading-tight pr-1">
              <span className="text-[12px] font-semibold">{user?.name}</span>
              <span className="text-[10.5px] text-faint">{ROLE_LABEL[user?.role ?? ''] ?? user?.role}</span>
            </div>

            <button
              type="button"
              onClick={openPassword}
              className="btn btn-ghost"
              style={{ width: 32, height: 32, padding: 0 }}
              aria-label="修改密码"
              title="修改密码"
            >
              <KeyRound size={15} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={logout}
              className="btn btn-ghost"
              style={{ width: 32, height: 32, padding: 0 }}
              aria-label="退出登录"
              title="退出登录"
            >
              <LogOut size={15} aria-hidden="true" />
            </button>
          </div>
        </header>

        <main id="main-content" className="page-scroll" tabIndex={-1}>
          <div className="page-container anim-enter" key={location.pathname}>
            <Outlet />
          </div>
        </main>

        <Overlay
          open={pwdOpen}
          onClose={() => setPwdOpen(false)}
          title="修改密码"
          subtitle="统一初始密码仅用于开通账号；首次登录后请改成自己的口令"
          footer={
            <>
              <span className="text-[11px] text-faint">新密码至少 8 位</span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" onClick={() => setPwdOpen(false)}>
                  取消
                </Button>
                <Button variant="primary" loading={pwdSaving} onClick={() => void submitPassword()}>
                  保存新密码
                </Button>
              </div>
            </>
          }
        >
          <TextField
            label="当前密码"
            type="password"
            autoComplete="current-password"
            value={pwdForm.current}
            onChange={(e) => setPwdForm((prev) => ({ ...prev, current: e.target.value }))}
          />
          <TextField
            label="新密码"
            type="password"
            autoComplete="new-password"
            value={pwdForm.next}
            onChange={(e) => setPwdForm((prev) => ({ ...prev, next: e.target.value }))}
            hint="至少 8 位；建议包含大小写字母与数字"
          />
          <TextField
            label="确认新密码"
            type="password"
            autoComplete="new-password"
            value={pwdForm.confirm}
            onChange={(e) => setPwdForm((prev) => ({ ...prev, confirm: e.target.value }))}
          />
          {pwdError ? (
            <p className="field-error" role="alert">
              {pwdError}
            </p>
          ) : null}
        </Overlay>
      </div>
    </div>
  );
}
