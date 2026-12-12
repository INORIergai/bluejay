import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Gauge, Lock, Pencil } from 'lucide-react';
import { adminApi } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { useAuthStore } from '../store/auth';
import { toast } from '../store/ui';
import { ApiError } from '../lib/api/client';
import { validateQuotaBudget } from '../lib/validation';
import { formatCny } from '../lib/format';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill } from '../components/ui/Pill';
import { Overlay } from '../components/ui/Overlay';
import { ProgressBar } from '../components/ui/Progress';
import { EmptyState, ErrorState, InlineError, LoadingBlock } from '../components/ui/States';

/**
 * 部门配额（月度 LiteLLM 预算）。
 *
 * 资产发布的人工审核已于 2026-12-12 下线（详见 docs/HANDOFF_2026-12-12_DSH_CONTINUE.md），
 * 原「资产审核与配额」页只保留配额管理；资产可见性改由评测门槛与部门归属决定。
 */
function QuotaDialog({
  target,
  onClose,
}: {
  target: { id: string; name: string; budget: number } | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    setValue(target ? String(target.budget) : '');
    setError(null);
    setApiError(null);
  }, [target?.id, target?.budget]);

  const mutation = useMutation({
    mutationFn: () => adminApi.updateQuota(target?.id as string, Number(value)),
    onSuccess: (quota) => {
      toast(`${quota.name} 月度预算已更新为 ${formatCny(quota.monthlyBudgetCny, 0)}`, 'success');
      void queryClient.invalidateQueries({ queryKey: qk.quotas });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
      onClose();
    },
    onError: (err) => setApiError(err instanceof ApiError ? err.message : '预算更新失败'),
  });

  function submit() {
    const validation = validateQuotaBudget(value);
    setError(validation);
    if (validation) return;
    setApiError(null);
    mutation.mutate();
  }

  return (
    <Overlay
      open={Boolean(target)}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      title="调整部门月度预算"
      subtitle={target?.name}
      maxWidth={400}
      footer={
        <div className="flex justify-end gap-2 ml-auto">
          <Button variant="surface" onClick={onClose} disabled={mutation.isPending}>
            取消
          </Button>
          <Button variant="primary" onClick={submit} loading={mutation.isPending}>
            保存预算
          </Button>
        </div>
      }
    >
      {apiError ? <InlineError message={apiError} /> : null}
      <div>
        <label className="field-label" htmlFor="quota-budget">
          月度预算（CNY）
        </label>
        <input
          id="quota-budget"
          className="input mono"
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={error ? true : undefined}
          placeholder={target ? String(target.budget) : ''}
        />
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : (
          <p className="field-hint">用于 LiteLLM 网关配额控制；超限部门将被标记为降级。</p>
        )}
      </div>
    </Overlay>
  );
}

export function QuotasPage() {
  const user = useAuthStore((s) => s.user);
  const isPlatformAdmin = user?.role === 'platform_admin';
  const [quotaTarget, setQuotaTarget] = useState<{
    id: string;
    name: string;
    budget: number;
  } | null>(null);

  const quotasQuery = useQuery({ queryKey: qk.quotas, queryFn: adminApi.quotas });
  const quotas = quotasQuery.data ?? [];

  return (
    <>
      <div
        className="rounded-[10px] px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
        style={{
          background: 'var(--bg-subtle)',
          border: '1px solid var(--border)',
          color: 'var(--text-secondary)',
        }}
        role="note"
      >
        <Gauge size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          资产发布的人工审核已下线：不再提供「批准/驳回」，资产可见性由评测门槛与部门归属决定。
          本页只保留部门月度预算配额；超限部门会被网关降级为受限模型，调整会写入审计。
        </div>
      </div>

      <Card>
        <CardHeader
          title="部门 LiteLLM 月度预算配额"
          description="超限部门将被网关降级为受限模型；预算调整写入审计日志"
          actions={<Pill tone="muted">共 {quotas.length} 个部门</Pill>}
        />
        <CardBody className="flex flex-col gap-3.5">
          {quotasQuery.isLoading ? (
            <LoadingBlock rows={4} label="正在加载部门配额" />
          ) : quotasQuery.isError ? (
            <ErrorState
              message={
                quotasQuery.error instanceof Error ? quotasQuery.error.message : '无法读取部门配额'
              }
              onRetry={() => void quotasQuery.refetch()}
            />
          ) : quotas.length === 0 ? (
            <EmptyState title="暂无部门配额" compact />
          ) : (
            quotas.map((quota) => {
              const pct =
                quota.monthlyBudgetCny > 0 ? (quota.usedCny / quota.monthlyBudgetCny) * 100 : 0;
              return (
                <div key={quota.id}>
                  <div className="flex justify-between items-center text-[12px] mb-1.5 gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <strong>{quota.name}</strong>
                      <span className="mono text-[10px] text-faint">{quota.code}</span>
                      <Pill tone="muted">{quota.memberCount} 人</Pill>
                      {quota.degraded ? (
                        <Pill tone="danger" title="已超出月度预算，模型调用被降级">
                          <AlertTriangle size={10} aria-hidden="true" />
                          已降级
                        </Pill>
                      ) : pct >= 90 ? (
                        <Pill tone="warning">接近上限</Pill>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="mono text-[11.5px]">
                        {formatCny(quota.usedCny, 0)} / {formatCny(quota.monthlyBudgetCny, 0)}（
                        {Math.round(pct)}%）
                      </span>
                      {isPlatformAdmin ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Pencil size={11} />}
                          onClick={() =>
                            setQuotaTarget({
                              id: quota.id,
                              name: quota.name,
                              budget: quota.monthlyBudgetCny,
                            })
                          }
                          aria-label={`调整 ${quota.name} 月度预算`}
                        >
                          调整
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled
                          icon={<Lock size={11} />}
                          title="仅平台管理员可调整部门预算"
                        >
                          仅平台管理员
                        </Button>
                      )}
                    </div>
                  </div>
                  <ProgressBar
                    value={pct}
                    label={`${quota.name} 月度预算使用率`}
                    tone={quota.degraded ? 'danger' : pct >= 80 ? 'warning' : 'accent'}
                  />
                </div>
              );
            })
          )}
        </CardBody>
      </Card>

      <QuotaDialog target={quotaTarget} onClose={() => setQuotaTarget(null)} />
    </>
  );
}
