import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  KeyRound,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { adminApi, type AccountRecord, type AccountRole } from '../lib/api/endpoints';
import { qk } from '../hooks/queries';
import { toast } from '../store/ui';
import { useAuthStore, useIsPlatformAdmin } from '../store/auth';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Pill } from '../components/ui/Pill';
import { Overlay } from '../components/ui/Overlay';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { TextField, SelectField } from '../components/ui/Field';
import { EmptyState, ErrorState, LoadingBlock } from '../components/ui/States';

const ROLE_LABEL: Record<AccountRole, string> = {
  employee: '员工',
  dept_admin: '部门管理员',
  platform_admin: '平台管理员',
};

const ROLE_OPTIONS: Array<{ value: AccountRole; label: string }> = [
  { value: 'employee', label: '员工' },
  { value: 'dept_admin', label: '部门管理员' },
  { value: 'platform_admin', label: '平台管理员' },
];

interface FormState {
  email: string;
  name: string;
  role: AccountRole;
  departmentId: string;
  employeeNo: string;
  status: 'active' | 'disabled';
  password: string;
}

const EMPTY_FORM: FormState = {
  email: '',
  name: '',
  role: 'employee',
  departmentId: '',
  employeeNo: '',
  status: 'active',
  password: '',
};

export function UsersPage() {
  const queryClient = useQueryClient();
  const canManage = useIsPlatformAdmin();
  const currentUser = useAuthStore((s) => s.user);

  const accountsQuery = useQuery({ queryKey: qk.accounts, queryFn: adminApi.accounts });
  const departmentsQuery = useQuery({ queryKey: qk.departments, queryFn: adminApi.departments });

  const departments = departmentsQuery.data ?? [];

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<AccountRecord | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [reveal, setReveal] = useState<{ name: string; password: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AccountRecord | null>(null);

  const deptOptions = useMemo(
    () => departments.map((d) => ({ value: d.id, label: `${d.name}（${d.code}）` })),
    [departments],
  );

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: qk.accounts });

  const createMutation = useMutation({
    mutationFn: adminApi.createAccount,
    onSuccess: (res) => {
      invalidate();
      setEditorOpen(false);
      toast(
        res.passwordSource === 'unified'
          ? `账号 ${res.account.email} 已开通，初始密码为部署统一口令（用户登录后自行修改）`
          : `账号 ${res.account.email} 已创建`,
        'success',
      );
      // 只有“无统一口令时的随机兜底”才需要一次性展示；统一初始密码由部署掌握。
      if (res.passwordSource === 'generated' && res.initialPassword) {
        setReveal({ name: res.account.email, password: res.initialPassword });
      }
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Parameters<typeof adminApi.updateAccount>[1] }) =>
      adminApi.updateAccount(id, body),
    onSuccess: () => {
      invalidate();
      setEditorOpen(false);
      toast('账号信息已更新', 'success');
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const resetMutation = useMutation({
    mutationFn: (account: AccountRecord) => adminApi.resetAccountPassword(account.id),
    onSuccess: (res, account) => {
      invalidate();
      toast(
        res.passwordSource === 'unified'
          ? `${account.email} 的密码已重置为部署统一口令`
          : `已重置 ${account.email} 的密码`,
        'success',
      );
      if (res.passwordSource === 'generated' && res.initialPassword) {
        setReveal({ name: account.email, password: res.initialPassword });
      }
    },
    onError: (err: Error) => toast(err.message, 'danger'),
  });

  const deleteMutation = useMutation({
    mutationFn: (account: AccountRecord) => adminApi.deleteAccount(account.id),
    onSuccess: (_res, account) => {
      invalidate();
      setDeleteTarget(null);
      toast(`账号 ${account.email} 已删除（禁用）`, 'success');
    },
    onError: (err: Error) => toast(err.message, 'danger'),
  });

  function openCreate() {
    setEditing(null);
    setForm({ ...EMPTY_FORM, departmentId: departments[0]?.id ?? '' });
    setFormError('');
    setEditorOpen(true);
  }

  function openEdit(account: AccountRecord) {
    setEditing(account);
    setForm({
      email: account.email,
      name: account.name,
      role: account.role,
      departmentId: account.departmentId,
      employeeNo: account.employeeNo ?? '',
      status: account.status,
      password: '',
    });
    setFormError('');
    setEditorOpen(true);
  }

  function submit() {
    setFormError('');
    if (!form.name.trim()) return setFormError('请填写姓名');
    if (!form.departmentId) return setFormError('请选择部门');
    if (editing) {
      updateMutation.mutate({
        id: editing.id,
        body: {
          name: form.name.trim(),
          role: form.role,
          departmentId: form.departmentId,
          employeeNo: form.employeeNo.trim() || null,
          status: form.status,
        },
      });
    } else {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) {
        return setFormError('邮箱格式不正确');
      }
      if (form.password && form.password.length < 8) {
        return setFormError('密码至少 8 位（留空则使用统一初始密码）');
      }
      createMutation.mutate({
        email: form.email.trim(),
        name: form.name.trim(),
        role: form.role,
        departmentId: form.departmentId,
        employeeNo: form.employeeNo.trim() || undefined,
        password: form.password.trim() || undefined,
      });
    }
  }

  const saving = createMutation.isPending || updateMutation.isPending;
  const accounts = accountsQuery.data ?? [];
  const activeCount = accounts.filter((a) => a.status === 'active').length;
  const adminCount = accounts.filter((a) => a.role === 'platform_admin' && a.status === 'active').length;

  return (
    <>
      {!canManage ? (
        <div
          className="rounded-[10px] px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
          style={{
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border)',
            color: 'var(--text-secondary)',
          }}
          role="note"
        >
          <ShieldCheck size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            当前账号为<strong>部门管理员</strong>，仅可查看本部门账号。新增、修改角色、重置密码与删除用户需由
            <strong>平台管理员</strong>操作。
          </div>
        </div>
      ) : null}

      {canManage ? (
        <div
          className="rounded-[10px] px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
          style={{
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border)',
            color: 'var(--text-secondary)',
          }}
          role="note"
        >
          <KeyRound size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            口令策略：新建账号与重置密码统一使用部署配置的<strong>统一初始密码</strong>（
            <span className="mono">INITIAL_ACCOUNT_PASSWORD</span>，缺省回退
            <span className="mono">SEED_ADMIN_PASSWORD</span>
            ），管理端只保存 scrypt 哈希；用户首次登录后自行修改（工作台入口或本页右上角改密）。
          </div>
        </div>
      ) : null}

      <div className="kpi-grid">
        <Card>
          <div className="card-body">
            <div className="text-[11.5px] text-secondary">账号总数</div>
            <div className="mono text-[24px] font-bold mt-1">{accounts.length}</div>
          </div>
        </Card>
        <Card>
          <div className="card-body">
            <div className="text-[11.5px] text-secondary">启用中</div>
            <div className="mono text-[24px] font-bold mt-1" style={{ color: 'var(--success)' }}>
              {activeCount}
            </div>
          </div>
        </Card>
        <Card>
          <div className="card-body">
            <div className="text-[11.5px] text-secondary">平台管理员</div>
            <div className="mono text-[24px] font-bold mt-1" style={{ color: 'var(--accent)' }}>
              {adminCount}
            </div>
          </div>
        </Card>
        <Card>
          <div className="card-body">
            <div className="text-[11.5px] text-secondary">部门数</div>
            <div className="mono text-[24px] font-bold mt-1">{departments.length}</div>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="用户与权限管理"
          description="基于角色的权限分离（RBAC）：员工 / 部门管理员 / 平台管理员；账号按部门归属隔离"
          actions={
            canManage ? (
              <Button variant="primary" icon={<UserPlus size={14} />} onClick={openCreate}>
                新增用户
              </Button>
            ) : null
          }
        />
        {accountsQuery.isLoading ? (
          <LoadingBlock rows={6} label="正在加载账号列表" />
        ) : accountsQuery.isError ? (
          <ErrorState
            message={accountsQuery.error instanceof Error ? accountsQuery.error.message : '无法读取账号列表'}
            onRetry={() => void accountsQuery.refetch()}
          />
        ) : accounts.length === 0 ? (
          <EmptyState
            icon={<Users size={18} />}
            title="暂无账号"
            description="点击右上角「新增用户」创建第一个账号。"
            compact
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>姓名 / 邮箱</th>
                  <th>角色</th>
                  <th>部门</th>
                  <th>状态</th>
                  <th>创建时间</th>
                  <th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => {
                  const isSelf = account.id === currentUser?.id;
                  return (
                    <tr key={account.id}>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <strong className="text-[12.5px]">{account.name}</strong>
                          {isSelf ? <Pill tone="accent">我</Pill> : null}
                        </div>
                        <div className="mono text-[10.5px] text-faint mt-0.5">{account.email}</div>
                        {account.employeeNo ? (
                          <div className="text-[10.5px] text-faint">工号 {account.employeeNo}</div>
                        ) : null}
                      </td>
                      <td>
                        <Pill tone={account.role === 'platform_admin' ? 'accent' : account.role === 'dept_admin' ? 'success' : 'muted'}>
                          {ROLE_LABEL[account.role]}
                        </Pill>
                      </td>
                      <td className="text-[12px] text-secondary">{account.departmentName}</td>
                      <td>
                        <Pill tone={account.status === 'active' ? 'success' : 'danger'}>
                          {account.status === 'active' ? '启用' : '已禁用'}
                        </Pill>
                      </td>
                      <td className="text-[11px] text-faint">
                        {new Date(account.createdAt).toLocaleDateString('zh-CN')}
                      </td>
                      <td>
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="surface"
                            icon={<Pencil size={12} />}
                            disabled={!canManage}
                            onClick={() => openEdit(account)}
                          >
                            编辑
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<KeyRound size={12} />}
                            disabled={!canManage || resetMutation.isPending}
                            onClick={() => resetMutation.mutate(account)}
                            title="重置为部署统一初始密码（用户登录后自行修改）"
                          >
                            重置密码
                          </Button>
                          <Button
                            size="sm"
                            variant="danger-soft"
                            icon={<Trash2 size={12} />}
                            disabled={!canManage || isSelf}
                            onClick={() => setDeleteTarget(account)}
                            title={isSelf ? '不能删除自己' : '删除（禁用）账号'}
                          >
                            删除
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Overlay
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editing ? `编辑账号 · ${editing.email}` : '新增用户'}
        subtitle={
          editing
            ? '调整角色、部门或启用状态'
            : '留空则使用部署统一初始密码（用户登录后自行修改）；仅当部署未设统一口令时才生成随机口令并一次性展示'
        }
        maxWidth={520}
        footer={
          <div className="flex justify-end gap-2 ml-auto">
            <Button variant="surface" onClick={() => setEditorOpen(false)} disabled={saving}>
              取消
            </Button>
            <Button variant="primary" onClick={submit} loading={saving} icon={<Plus size={13} />}>
              {editing ? '保存变更' : '创建账号'}
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <TextField
              label="邮箱"
              type="email"
              value={form.email}
              disabled={Boolean(editing)}
              placeholder="name@corp.local"
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            />
          </div>
          <TextField
            label="姓名"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
          <TextField
            label="工号（可选）"
            value={form.employeeNo}
            onChange={(e) => setForm((f) => ({ ...f, employeeNo: e.target.value }))}
          />
          <SelectField
            label="角色"
            options={ROLE_OPTIONS}
            value={form.role}
            onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as AccountRole }))}
          />
          <SelectField
            label="部门"
            options={deptOptions}
            placeholder="请选择部门"
            value={form.departmentId}
            onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value }))}
          />
          {editing ? (
            <SelectField
              label="状态"
              options={[
                { value: 'active', label: '启用' },
                { value: 'disabled', label: '禁用' },
              ]}
              value={form.status}
              disabled={editing.id === currentUser?.id}
              onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as 'active' | 'disabled' }))}
            />
          ) : (
            <TextField
              label="初始密码（可选，≥8 位；留空使用部署统一初始密码）"
              type="text"
              value={form.password}
              placeholder="留空则使用统一初始密码"
              hint="建议留空：所有新账号先用统一初始密码开通，用户首次登录后自行修改。"
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
            />
          )}
        </div>
        {formError ? (
          <p className="field-error" role="alert">
            {formError}
          </p>
        ) : null}
      </Overlay>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除账号"
        description={
          <span>
            确认删除账号 <strong>{deleteTarget?.email}</strong>？该操作为软删除（置为禁用），
            账号将无法登录，但历史审计与任务记录保留。
          </span>
        }
        confirmLabel="删除（禁用）"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
      />

      <Overlay
        open={Boolean(reveal)}
        onClose={() => setReveal(null)}
        title="随机初始口令（仅显示一次）"
        subtitle="请立即复制并通过安全渠道告知该用户，关闭后无法再次查看"
        maxWidth={460}
        footer={
          <div className="flex justify-end ml-auto">
            <Button variant="primary" onClick={() => setReveal(null)}>
              我已保存
            </Button>
          </div>
        }
      >
        <div className="text-[12.5px] text-secondary">
          账号 <strong>{reveal?.name}</strong> 的临时密码：
        </div>
        <div
          className="mono text-[15px] px-3 py-2.5 rounded-[8px] break-all select-all"
          style={{ background: 'var(--bg-muted)', border: '1px solid var(--border)' }}
        >
          {reveal?.password}
        </div>
      </Overlay>
    </>
  );
}
