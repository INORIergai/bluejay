import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Pencil } from 'lucide-react';
import { adminApi, type AgentRuntimeSettings } from '../lib/api/endpoints';
import { toast } from '../store/ui';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill } from '../components/ui/Pill';
import { Overlay } from '../components/ui/Overlay';
import { TextField, SelectField } from '../components/ui/Field';
import { EmptyState, ErrorState, LoadingBlock } from '../components/ui/States';

interface FormState {
  enabled: 'true' | 'false';
  maxLoops: string;
  budgetCny: string;
  toolsAllow: string;
  toolsDeny: string;
  promptAppend: string;
}

function toForm(a: AgentRuntimeSettings): FormState {
  return {
    enabled: a.enabled ? 'true' : 'false',
    maxLoops: a.maxLoops == null ? '' : String(a.maxLoops),
    budgetCny: a.budgetCny == null ? '' : String(a.budgetCny),
    toolsAllow: (a.toolsAllow ?? []).join('\n'),
    toolsDeny: (a.toolsDeny ?? []).join('\n'),
    promptAppend: a.promptAppend,
  };
}

function lines(text: string): string[] | null {
  const list = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : null;
}

/**
 * 逐 AI 员工运行配置：循环与预算、工具白名单、提示词追加。
 * 人工审批链路已于 2026-12-12 下线（见 docs/HANDOFF_2026-12-12_DSH_CONTINUE.md §5.2），此处不再暴露审批模式。
 */
export function AgentsPage() {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['admin-agents'], queryFn: adminApi.agents });
  const [editing, setEditing] = useState<AgentRuntimeSettings | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState('');

  const saveMutation = useMutation({
    mutationFn: (input: { key: string; body: Parameters<typeof adminApi.updateAgent>[1] }) =>
      adminApi.updateAgent(input.key, input.body),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['admin-agents'] });
      toast(`已保存 ${saved.name} 的运行配置`, 'success');
      setEditing(null);
      setForm(null);
    },
    onError: (err: Error) => setError(err.message),
  });

  const agents = q.data ?? [];
  const summary = useMemo(() => {
    return { total: agents.length, disabled: agents.filter((a) => !a.enabled).length };
  }, [agents]);

  function openEdit(a: AgentRuntimeSettings) {
    setEditing(a);
    setForm(toForm(a));
    setError('');
  }

  function submit() {
    if (!editing || !form) return;
    const loops = form.maxLoops.trim() === '' ? null : Number(form.maxLoops);
    const budget = form.budgetCny.trim() === '' ? null : Number(form.budgetCny);
    if (loops != null && (!Number.isInteger(loops) || loops < 1 || loops > 50)) {
      setError('循环上限需为 1-50 的整数');
      return;
    }
    if (budget != null && (!Number.isFinite(budget) || budget < 0 || budget > 500)) {
      setError('单任务预算需为 0-500');
      return;
    }
    saveMutation.mutate({
      key: editing.employeeKey,
      body: {
        enabled: form.enabled === 'true',
        maxLoops: loops,
        budgetCny: budget,
        toolsAllow: lines(form.toolsAllow),
        toolsDeny: lines(form.toolsDeny),
        promptAppend: form.promptAppend,
      },
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          title="AI 员工运行配置"
          description="循环与预算、工具白名单、提示词追加。人工审批链路已于 2026-12-12 下线，运行配置不再包含审批模式。"
        />
        <div className="px-4 pb-4 flex flex-wrap gap-2 text-[12.5px]">
          <Pill tone="accent">{summary.total} 个在架员工</Pill>
          {summary.disabled ? <Pill tone="danger">已停用 {summary.disabled}</Pill> : null}
        </div>
      </Card>

      <Card>
        {q.isLoading ? (
          <LoadingBlock />
        ) : q.isError ? (
          <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />
        ) : agents.length === 0 ? (
          <EmptyState title="还没有上架的 AI 员工" description="在 specs/ai-employees 放入 Manifest 后重启控制面即可。" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left muted">
                  <th className="px-4 py-2">员工</th>
                  <th className="px-3 py-2">状态</th>
                  <th className="px-3 py-2">循环 / 预算</th>
                  <th className="px-3 py-2">工具（允许 / 禁止）</th>
                  <th className="px-3 py-2">更新于</th>
                  <th className="px-4 py-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {agents.map((a) => (
                  <tr key={a.employeeKey} className="border-t" style={{ borderColor: 'var(--border)' }}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium flex items-center gap-1.5">
                        <Bot size={13} /> {a.name}
                      </div>
                      <div className="mono text-[11px] muted mt-0.5">
                        {a.employeeKey} · v{a.version}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <Pill tone={a.enabled ? 'success' : 'danger'}>{a.enabled ? '启用' : '停用'}</Pill>
                    </td>
                    <td className="px-3 py-2.5 mono text-[12px]">
                      {a.maxLoops ?? a.manifestDefaults.maxLoops} 次 / ¥{a.budgetCny ?? a.manifestDefaults.budgetCny}
                    </td>
                    <td className="px-3 py-2.5 mono text-[11.5px] muted">
                      {a.toolsAllow?.length ?? a.manifestDefaults.toolsAllow.length} / {a.toolsDeny?.length ?? a.manifestDefaults.toolsDeny.length}
                    </td>
                    <td className="px-3 py-2.5 muted text-[12px]">
                      {a.updatedAt ? new Date(a.updatedAt).toLocaleString() : '未配置（默认）'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button size="sm" variant="surface" icon={<Pencil size={12} />} onClick={() => openEdit(a)}>
                        配置
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Overlay
        open={Boolean(editing && form)}
        onClose={() => {
          setEditing(null);
          setForm(null);
        }}
        title={editing ? `运行配置 · ${editing.name}` : ''}
        subtitle="保存后对新任务生效（任务创建时会冻结配置快照）"
        maxWidth={620}
        footer={
          <div className="flex justify-end gap-2 ml-auto">
            <Button variant="surface" onClick={() => { setEditing(null); setForm(null); }} disabled={saveMutation.isPending}>
              取消
            </Button>
            <Button variant="primary" onClick={submit} loading={saveMutation.isPending}>
              保存配置
            </Button>
          </div>
        }
      >
        {form ? (
          <div className="grid grid-cols-2 gap-3">
            <SelectField
              label="启用状态"
              options={[{ value: 'true', label: '启用' }, { value: 'false', label: '停用（禁止派发任务）' }]}
              value={form.enabled}
              onChange={(e) => setForm((f) => (f ? { ...f, enabled: e.target.value as 'true' | 'false' } : f))}
            />
            <TextField
              label={`循环上限（默认 ${editing?.manifestDefaults.maxLoops ?? 8}）`}
              value={form.maxLoops}
              placeholder="留空沿用 Manifest"
              onChange={(e) => setForm((f) => (f ? { ...f, maxLoops: e.target.value } : f))}
            />
            <TextField
              label={`单任务预算 ¥（默认 ${editing?.manifestDefaults.budgetCny ?? 3}）`}
              value={form.budgetCny}
              placeholder="留空沿用 Manifest"
              onChange={(e) => setForm((f) => (f ? { ...f, budgetCny: e.target.value } : f))}
            />
            <div className="col-span-2">
              <label className="text-[13px] font-medium secondary block mb-1">工具白名单（每行一个，留空沿用 Manifest）</label>
              <textarea
                className="input w-full h-20 mono text-[12px]"
                value={form.toolsAllow}
                placeholder={editing?.manifestDefaults.toolsAllow.join('\n')}
                onChange={(e) => setForm((f) => (f ? { ...f, toolsAllow: e.target.value } : f))}
              />
            </div>
            <div className="col-span-2">
              <label className="text-[13px] font-medium secondary block mb-1">工具黑名单（每行一个，留空沿用 Manifest）</label>
              <textarea
                className="input w-full h-20 mono text-[12px]"
                value={form.toolsDeny}
                placeholder={editing?.manifestDefaults.toolsDeny.join('\n')}
                onChange={(e) => setForm((f) => (f ? { ...f, toolsDeny: e.target.value } : f))}
              />
            </div>
            <div className="col-span-2">
              <label className="text-[13px] font-medium secondary block mb-1">提示词追加（追加到每次任务上下文）</label>
              <textarea
                className="input w-full h-24 text-[12.5px]"
                value={form.promptAppend}
                placeholder="例如：先用结论开头，再列依据；不确定处标注需人工复核。"
                onChange={(e) => setForm((f) => (f ? { ...f, promptAppend: e.target.value } : f))}
              />
            </div>
            {error ? (
              <div className="col-span-2 text-[12.5px]" style={{ color: 'var(--danger)' }}>
                {error}
              </div>
            ) : null}
          </div>
        ) : null}
      </Overlay>
    </div>
  );
}
