import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Bug,
  CheckCircle2,
  CircleDollarSign,
  Cpu,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import type { OverviewStats } from '@agentdesk/shared-types';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { usePresenceStore } from '../store/presence';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Pill } from '../components/ui/Pill';
import { Button } from '../components/ui/Button';
import { ErrorState, LoadingBlock } from '../components/ui/States';
import { ProgressBar } from '../components/ui/Progress';
import { formatCny, formatDateTime, formatInt } from '../lib/format';

function KpiCard({
  label,
  children,
  footer,
  to,
  linkLabel,
}: {
  label: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  to?: string;
  linkLabel?: string;
}) {
  const inner = (
    <CardBody className="flex flex-col gap-1.5">
      <div className="text-[11.5px] text-secondary">{label}</div>
      {children}
      {footer}
    </CardBody>
  );
  if (to) {
    return (
      <Link
        to={to}
        className="card block transition-colors hover:border-[var(--accent-border)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        aria-label={linkLabel}
      >
        {inner}
      </Link>
    );
  }
  return <Card>{inner}</Card>;
}

function TrendChart({ stats }: { stats: OverviewStats }) {
  const data = stats.activeTerminals7d;
  const maxActive = Math.max(1, ...data.map((d) => d.active), stats.totalClients);
  const rates = data.map((d) => (d.active > 0 ? (d.errors / d.active) * 100 : 0));
  const maxRate = Math.max(0.5, ...rates);
  const chartW = 560;
  const chartH = 190;
  const baseY = 150;
  const usableH = 115;
  const step = data.length > 1 ? (chartW - 50) / data.length : 72;

  const points = data.map((_, i) => {
    const x = 40 + i * step + step / 2;
    const y = baseY - (rates[i] / maxRate) * 88;
    return `${x},${Math.round(y)}`;
  });

  const summary = data
    .map((d) => `${d.day}：活跃 ${d.active} 台，异常 ${d.errors} 次`)
    .join('；');

  return (
    <div>
      <svg
        viewBox={`0 0 ${chartW} ${chartH}`}
        className="w-full overflow-visible"
        style={{ height: 190 }}
        role="img"
        aria-label={`近 7 日活跃终端与异常率趋势。${summary}`}
      >
        {[30, 90].map((y) => (
          <line
            key={y}
            x1="20"
            y1={y}
            x2={chartW - 20}
            y2={y}
            stroke="var(--border)"
            strokeDasharray="4 4"
          />
        ))}
        <line x1="20" y1={baseY} x2={chartW - 20} y2={baseY} stroke="var(--border-strong)" />

        {data.map((d, i) => {
          const h = Math.round((d.active / maxActive) * usableH);
          const x = 40 + i * step + step / 2 - 14;
          return (
            <g key={d.day}>
              <rect
                x={x}
                y={baseY - h}
                width="28"
                height={h}
                rx="5"
                fill="var(--accent)"
                opacity="0.82"
              />
              <text
                x={x + 14}
                y={170}
                textAnchor="middle"
                fontSize="10.5"
                fill="var(--text-muted)"
              >
                {d.day}
              </text>
              <title>{`${d.day} 活跃 ${d.active} 台`}</title>
            </g>
          );
        })}

        <polyline
          fill="none"
          stroke="var(--danger)"
          strokeWidth="2.2"
          points={points.join(' ')}
          aria-hidden="true"
        />
        {points.map((p, i) => {
          const [x, y] = p.split(',');
          return (
            <circle
              key={data[i]?.day ?? i}
              cx={x}
              cy={y}
              r="3.5"
              fill="var(--bg-surface)"
              stroke="var(--danger)"
              strokeWidth="2"
            >
              <title>{`${data[i]?.day} 异常率 ${rates[i].toFixed(2)}%`}</title>
            </circle>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 mt-1 text-[11px] text-secondary">
        <div className="flex items-center gap-3.5">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-sm"
              style={{ background: 'var(--accent)' }}
              aria-hidden="true"
            />
            活跃终端数
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: 'var(--danger)' }}
              aria-hidden="true"
            />
            异常率（{rates[rates.length - 1]?.toFixed(2) ?? '0.00'}%，最新）
          </span>
        </div>
        <span className="text-faint">峰值 {formatInt(maxActive)} 台</span>
      </div>
    </div>
  );
}

export function OverviewPage() {
  const overviewQuery = useQuery({ queryKey: qk.overview, queryFn: adminApi.overview });
  const bugsQuery = useQuery({ queryKey: qk.bugs(), queryFn: () => adminApi.bugs() });
  const noticesQuery = useQuery({ queryKey: qk.notices, queryFn: adminApi.notices });
  const releasesQuery = useQuery({ queryKey: qk.releases, queryFn: adminApi.releases });
  const presence = usePresenceStore();

  if (overviewQuery.isLoading) {
    return (
      <Card>
        <LoadingBlock rows={6} label="正在加载总览数据" />
      </Card>
    );
  }

  if (overviewQuery.isError || !overviewQuery.data) {
    return (
      <Card>
        <ErrorState
          message={
            overviewQuery.error instanceof Error
              ? overviewQuery.error.message
              : '无法读取总览数据'
          }
          onRetry={() => void overviewQuery.refetch()}
        />
      </Card>
    );
  }

  const stats = overviewQuery.data;
  const online = presence.onlineClients ?? stats.onlineClients;
  const onlineRate = stats.totalClients > 0 ? online / stats.totalClients : 0;
  const bugs = bugsQuery.data ?? [];
  const activeNotices = (noticesQuery.data ?? []).filter((n) => n.status === 'active');
  const currentRelease = (releasesQuery.data ?? []).find((r) => r.version === stats.currentRelease);

  return (
    <>
      <div className="kpi-grid">
        <KpiCard
          label="在线 Windows 客户端"
          footer={
            <div className="flex items-center gap-2 flex-wrap">
              <Pill tone="success">在线率 {(onlineRate * 100).toFixed(1)}%</Pill>
              <span className="text-[10.5px] text-faint inline-flex items-center gap-1">
                <Radio size={10} aria-hidden="true" />
                {presence.connected ? 'WS 实时' : '最近快照'}
              </span>
            </div>
          }
        >
          <div className="mono text-[24px] font-bold leading-none">
            {formatInt(online)}{' '}
            <span className="text-[13px] text-faint font-medium">/ {formatInt(stats.totalClients)}</span>
          </div>
        </KpiCard>

        <KpiCard
          label="客户端健康度 / 无崩溃率"
          footer={
            <Pill tone="muted">
              脱敏上报率 100% · 崩溃 {((1 - stats.crashFreeRate) * 100).toFixed(2)}%
            </Pill>
          }
        >
          <div className="mono text-[24px] font-bold leading-none" style={{ color: 'var(--success)' }}>
            {(stats.crashFreeRate * 100).toFixed(2)}%
          </div>
        </KpiCard>

        <KpiCard
          label="待处理 P0–P1 Bug"
          to="/bugs"
          linkLabel="前往处理故障"
          footer={
            <span className="text-[11px] inline-flex items-center gap-1" style={{ color: 'var(--accent)' }}>
              前往故障与 Bug 上报
              <ArrowRight size={11} aria-hidden="true" />
            </span>
          }
        >
          <div className="mono text-[24px] font-bold leading-none" style={{ color: 'var(--danger)' }}>
            {formatInt(stats.openP0P1Bugs)}
          </div>
        </KpiCard>

        <KpiCard
          label="24h 任务量与 LiteLLM 成本"
          footer={
            <div className="flex items-center justify-between text-[10.5px] text-faint mt-1">
              <span>{formatInt(stats.tasks24h)} 个任务</span>
              <span className="inline-flex items-center gap-1">
                <Cpu size={10} aria-hidden="true" />
                网关统一计量
              </span>
            </div>
          }
        >
          <div className="mono text-[24px] font-bold leading-none flex items-baseline gap-2">
            {formatCny(stats.cost24hCny)}
            <span className="text-[11px] text-faint font-normal">/ 24h</span>
          </div>
          <ProgressBar value={Math.min(100, (stats.cost24hCny / 300) * 100)} label="24 小时成本占参考预算比例" height={5} className="mt-2" />
        </KpiCard>
      </div>

      <div className="two-col">
        <Card>
          <CardHeader
            title="近 7 日活跃 Windows 客户端 & 异常率趋势"
            description="数据来源：客户端心跳与脱敏遥测聚合"
          />
          <CardBody>
            <TrendChart stats={stats} />
          </CardBody>
        </Card>

        <Card className="flex flex-col">
          <CardHeader
            title="当前版本、最新故障与生效通知"
            actions={
              <Link to="/notices" className="btn btn-surface btn-sm">
                发布通知
              </Link>
            }
          />
          <CardBody className="flex flex-col gap-3">
            <div
              className="rounded-lg px-3 py-2.5 flex items-center justify-between gap-2"
              style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}
            >
              <div>
                <div className="text-[10.5px] text-faint">当前内网版本 · 更新源 latest.yml</div>
                <div className="mono text-[13px] font-bold mt-0.5">
                  {stats.currentRelease ?? '无可用版本'}
                </div>
              </div>
              <div className="text-right">
                {currentRelease ? (
                  <Pill tone={currentRelease.status === 'published' ? 'success' : 'accent'}>
                    {currentRelease.status === 'published' ? '全量' : '灰度'} {currentRelease.rolloutPercentage}%
                  </Pill>
                ) : (
                  <Pill tone="muted">未发布</Pill>
                )}
                <div className="text-[10.5px] text-faint mt-1">
                  Policy v{stats.policyVersion}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-secondary inline-flex items-center gap-1.5">
                  <Bug size={12} aria-hidden="true" />
                  最新客户端故障
                </span>
                <Link to="/bugs" className="text-[11px] hover:underline">
                  全部
                </Link>
              </div>
              {bugs.slice(0, 2).map((bug) => (
                <Link
                  key={bug.fingerprint}
                  to="/bugs"
                  className="rounded-lg px-3 py-2.5 flex justify-between items-center gap-2 transition-colors hover:border-[var(--border-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                  style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <Pill tone={bug.severity === 'P0' ? 'danger' : bug.severity === 'P1' ? 'warning' : 'muted'} className="mono text-[10px]">
                        {bug.severity}
                      </Pill>
                      <span className="mono font-semibold text-[12px] truncate">
                        {bug.fingerprint}
                      </span>
                    </span>
                    <span className="block text-[11px] text-secondary truncate mt-0.5">
                      {bug.errorMessage}
                    </span>
                  </span>
                  <Pill tone="muted">{bug.occurrences} 次</Pill>
                </Link>
              ))}
              {bugs.length === 0 ? (
                <div className="text-[11.5px] text-faint flex items-center gap-1.5">
                  <CheckCircle2 size={13} style={{ color: 'var(--success)' }} aria-hidden="true" />
                  暂无未处理故障
                </div>
              ) : null}
            </div>

            <div
              className="flex flex-col gap-2 pt-2.5"
              style={{ borderTop: '1px solid var(--border)' }}
            >
              <span className="text-[11.5px] font-semibold text-secondary inline-flex items-center gap-1.5">
                <ShieldCheck size={12} aria-hidden="true" />
                生效中的全员通知
              </span>
              {activeNotices.slice(0, 2).map((notice) => (
                <Link
                  key={notice.id}
                  to="/notices"
                  className="flex justify-between items-center gap-2 text-[12px] hover:underline"
                >
                  <span className="truncate">{notice.title}</span>
                  <Pill tone="success">生效中</Pill>
                </Link>
              ))}
              {activeNotices.length === 0 ? (
                <span className="text-[11.5px] text-faint">暂无生效中的通知</span>
              ) : null}
            </div>

            <div className="text-[10.5px] text-faint flex items-center gap-1.5 mt-auto pt-1">
              <CircleDollarSign size={11} aria-hidden="true" />
              最近刷新 {formatDateTime(new Date().toISOString())}
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                onClick={() => {
                  void overviewQuery.refetch();
                  void bugsQuery.refetch();
                  void noticesQuery.refetch();
                }}
              >
                刷新
              </Button>
            </div>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
