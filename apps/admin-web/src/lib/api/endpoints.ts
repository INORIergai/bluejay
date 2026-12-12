import type {
  PluginSummary,
  ConnectorSummary,
  AuditLogEntry,
  BroadcastNotice,
  BugDetail,
  BugGroup,
  BugStatus,
  DepartmentQuota,
  EffectivePolicy,
  EvalQualityReport,
  LoginResponse,
  ManagedPolicyRecord,
  NoticeDisplay,
  OverviewStats,
  OtaRelease,
  Page,
  PolicyPayload,
  UserProfile,
} from '@agentdesk/shared-types';
import { apiRequest } from './index';

export interface PublishPolicyInput {
  scopeType: 'company' | 'department';
  departmentId?: string | null;
  policy: PolicyPayload;
  lockedFields: string[];
}

export interface UpdateRolloutInput {
  rolloutPercentage: number;
  rolloutDeptIds: string[];
  isForceUpdate: boolean;
}

export interface CreateReleaseInput {
  version: string;
  channel: 'stable' | 'beta';
  releaseNotes: string;
  installer: File;
  blockmap?: File | null;
  latestYml?: File | null;
}

export interface GithubSyncInput {
  repo?: string;
  tag?: string;
  channel: 'stable' | 'beta';
  autoPublish: boolean;
}

export interface GithubSyncResult {
  created: boolean;
  release: OtaRelease;
  reason?: string;
}

export interface CreateNoticeInput {
  title: string;
  content: string;
  displayType: NoticeDisplay;
  severity: 'info' | 'warning' | 'critical';
  targetScope: 'all' | 'departments';
  targetDeptIds: string[];
  expiresAt?: string | null;
}

export interface AuditQuery {
  source?: 'admin' | 'session' | '';
  action?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export type AccountRole = 'employee' | 'dept_admin' | 'platform_admin';

export interface AccountRecord {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
  status: 'active' | 'disabled';
  employeeNo: string | null;
  departmentId: string;
  departmentName: string;
  /** 历史字段：审批链路已下线（2026-12-12），仅保留只读展示，不再参与任何流程 */
  approverId?: string | null;
  createdAt: string;
}

export interface DepartmentRecord {
  id: string;
  code: string;
  name: string;
}

export interface UpdateAccountInput {
  name?: string;
  role?: AccountRole;
  departmentId?: string;
  status?: 'active' | 'disabled';
  employeeNo?: string | null;
  approverId?: string | null;
}

export interface CreateAccountInput {
  email: string;
  name: string;
  role: AccountRole;
  departmentId: string;
  password?: string;
  employeeNo?: string;
}

/** 口令来源：统一初始密码（部署配置）/ 管理员显式填写 / 无统一口令时的随机兜底。 */
export type PasswordSource = 'explicit' | 'unified' | 'generated';

export interface CreateAccountResult {
  account: AccountRecord;
  initialPassword?: string;
  passwordSource?: PasswordSource;
}

export type ApprovalMode = 'off' | 'enterprise' | 'all';

export interface AgentRuntimeSettings {
  employeeKey: string;
  name: string;
  version: string;
  enabled: boolean;
  approvalMode: ApprovalMode;
  maxLoops: number | null;
  budgetCny: number | null;
  toolsAllow: string[] | null;
  toolsDeny: string[] | null;
  promptAppend: string;
  manifestDefaults: {
    maxLoops: number;
    budgetCny: number;
    toolsAllow: string[];
    toolsDeny: string[];
    highRisk: string[];
    writePolicy: string;
  };
  updatedAt: string | null;
}

export interface UpdateAgentRuntimeInput {
  enabled?: boolean;
  approvalMode?: ApprovalMode;
  maxLoops?: number | null;
  budgetCny?: number | null;
  toolsAllow?: string[] | null;
  toolsDeny?: string[] | null;
  promptAppend?: string;
}

export interface LlmSettingsView {
  baseUrl: string | null;
  model: string;
  apiKeyConfigured: boolean;
  apiKeyHint: string | null;
  source: 'database' | 'env' | 'none';
}

export interface UpdateLlmSettingsInput {
  baseUrl?: string | null;
  model?: string;
  apiKey?: string | null;
}

export interface LlmTestResult {
  ok: boolean;
  status: number | null;
  message: string;
  latencyMs: number;
}

export const adminApi = {
  login(email: string, password: string): Promise<LoginResponse> {
    return apiRequest<LoginResponse>({
      method: 'POST',
      path: '/api/auth/login',
      body: { email, password },
      anonymous: true,
    });
  },

  me(): Promise<UserProfile> {
    return apiRequest<UserProfile>({ method: 'GET', path: '/api/auth/me' });
  },

  /** 自助改密：统一初始密码只用于建号，登录后在此改成自己的口令。 */
  changePassword(currentPassword: string, newPassword: string): Promise<{ ok: true }> {
    return apiRequest<{ ok: true }>({
      method: 'POST',
      path: '/api/auth/password',
      body: { currentPassword, newPassword },
    });
  },

  overview(): Promise<OverviewStats> {
    return apiRequest<OverviewStats>({ method: 'GET', path: '/api/admin/overview' });
  },

  policies(): Promise<ManagedPolicyRecord[]> {
    return apiRequest<ManagedPolicyRecord[]>({ method: 'GET', path: '/api/admin/policies' });
  },

  publishPolicy(input: PublishPolicyInput): Promise<ManagedPolicyRecord> {
    return apiRequest<ManagedPolicyRecord>({
      method: 'POST',
      path: '/api/admin/policies/publish',
      body: input,
    });
  },

  effectivePolicy(departmentId?: string | null): Promise<EffectivePolicy> {
    return apiRequest<EffectivePolicy>({
      method: 'GET',
      path: '/api/admin/policies/effective',
      query: { departmentId: departmentId ?? undefined },
    });
  },

  releases(): Promise<OtaRelease[]> {
    return apiRequest<OtaRelease[]>({ method: 'GET', path: '/api/admin/releases' });
  },

  createRelease(
    input: CreateReleaseInput,
    onProgress?: (percent: number) => void,
  ): Promise<OtaRelease> {
    const form = new FormData();
    form.append('version', input.version);
    form.append('channel', input.channel);
    form.append('releaseNotes', input.releaseNotes);
    form.append('installer', input.installer);
    if (input.blockmap) form.append('blockmap', input.blockmap);
    if (input.latestYml) form.append('latestYml', input.latestYml);
    return apiRequest<OtaRelease>({
      method: 'POST',
      path: '/api/admin/releases',
      formData: form,
      onProgress,
    });
  },

  syncReleaseFromGithub(input: GithubSyncInput): Promise<GithubSyncResult> {
    return apiRequest<GithubSyncResult>({
      method: 'POST',
      path: '/api/admin/releases/sync-github',
      body: input,
    });
  },

  updateRollout(id: string, input: UpdateRolloutInput): Promise<OtaRelease> {
    return apiRequest<OtaRelease>({
      method: 'PATCH',
      path: `/api/admin/releases/${encodeURIComponent(id)}/rollout`,
      body: input,
    });
  },

  rollbackRelease(id: string): Promise<OtaRelease> {
    return apiRequest<OtaRelease>({
      method: 'POST',
      path: `/api/admin/releases/${encodeURIComponent(id)}/rollback`,
    });
  },

  notices(): Promise<BroadcastNotice[]> {
    return apiRequest<BroadcastNotice[]>({ method: 'GET', path: '/api/admin/notices' });
  },

  createNotice(input: CreateNoticeInput): Promise<BroadcastNotice> {
    return apiRequest<BroadcastNotice>({
      method: 'POST',
      path: '/api/admin/notices',
      body: input,
    });
  },

  recallNotice(id: string): Promise<BroadcastNotice> {
    return apiRequest<BroadcastNotice>({
      method: 'POST',
      path: `/api/admin/notices/${encodeURIComponent(id)}/recall`,
    });
  },

  bugs(status?: BugStatus): Promise<BugGroup[]> {
    return apiRequest<BugGroup[]>({
      method: 'GET',
      path: '/api/admin/bugs',
      query: { status },
    });
  },

  bug(fingerprint: string): Promise<BugDetail> {
    return apiRequest<BugDetail>({
      method: 'GET',
      path: `/api/admin/bugs/${encodeURIComponent(fingerprint)}`,
    });
  },

  updateBugStatus(fingerprint: string, status: BugStatus): Promise<BugGroup> {
    return apiRequest<BugGroup>({
      method: 'PATCH',
      path: `/api/admin/bugs/${encodeURIComponent(fingerprint)}`,
      body: { status },
    });
  },

  exportBug(fingerprint: string): Promise<Blob> {
    return apiRequest<Blob>({
      method: 'GET',
      path: `/api/admin/bugs/${encodeURIComponent(fingerprint)}/export`,
      responseType: 'blob',
    });
  },

  quotas(): Promise<DepartmentQuota[]> {
    return apiRequest<DepartmentQuota[]>({ method: 'GET', path: '/api/admin/quotas' });
  },

  updateQuota(deptId: string, monthlyBudgetCny: number): Promise<DepartmentQuota> {
    return apiRequest<DepartmentQuota>({
      method: 'PATCH',
      path: `/api/admin/quotas/${encodeURIComponent(deptId)}`,
      body: { monthlyBudgetCny },
    });
  },

  audit(query: AuditQuery): Promise<Page<AuditLogEntry>> {
    return apiRequest<Page<AuditLogEntry>>({
      method: 'GET',
      path: '/api/admin/audit',
      query: {
        source: query.source || undefined,
        action: query.action?.trim() || undefined,
        from: query.from || undefined,
        to: query.to || undefined,
        limit: query.limit,
        offset: query.offset,
      },
    });
  },


  // ---- 插件授权（默认全开） ----
  plugins(): Promise<PluginSummary[]> {
    return apiRequest<PluginSummary[]>({ method: 'GET', path: '/api/admin/plugins' });
  },
  setPlugin(key: string, enabled: boolean): Promise<PluginSummary[]> {
    return apiRequest<PluginSummary[]>({
      method: 'PUT',
      path: `/api/admin/plugins/${encodeURIComponent(key)}`,
      body: { enabled },
    });
  },

  // ---- 连接器授权（默认全开） ----
  connectors(): Promise<ConnectorSummary[]> {
    return apiRequest<ConnectorSummary[]>({ method: 'GET', path: '/api/admin/connectors' });
  },
  setConnector(key: string, enabled: boolean): Promise<ConnectorSummary[]> {
    return apiRequest<ConnectorSummary[]>({
      method: 'PUT',
      path: `/api/admin/connectors/${encodeURIComponent(key)}`,
      body: { enabled },
    });
  },

  // ---- AI 员工输出质量（Issue #4） ----
  evalQuality(query: { days?: number; employeeKey?: string } = {}): Promise<EvalQualityReport> {
    return apiRequest<EvalQualityReport>({
      method: 'GET',
      path: '/api/admin/eval/quality',
      query: {
        days: query.days,
        employeeKey: query.employeeKey?.trim() || undefined,
      },
    });
  },

  // ---- 逐 AI 员工运行配置 ----
  agents(): Promise<AgentRuntimeSettings[]> {
    return apiRequest<AgentRuntimeSettings[]>({ method: 'GET', path: '/api/admin/agents' });
  },

  updateAgent(key: string, input: UpdateAgentRuntimeInput): Promise<AgentRuntimeSettings> {
    return apiRequest<AgentRuntimeSettings>({
      method: 'PUT',
      path: `/api/admin/agents/${encodeURIComponent(key)}`,
      body: input,
    });
  },

  // ---- 用户与权限管理 ----
  accounts(): Promise<AccountRecord[]> {
    return apiRequest<AccountRecord[]>({ method: 'GET', path: '/api/admin/accounts' });
  },

  departments(): Promise<DepartmentRecord[]> {
    return apiRequest<DepartmentRecord[]>({ method: 'GET', path: '/api/admin/departments' });
  },

  createAccount(input: CreateAccountInput): Promise<CreateAccountResult> {
    return apiRequest<CreateAccountResult>({
      method: 'POST',
      path: '/api/admin/accounts',
      body: input,
    });
  },

  updateAccount(id: string, input: UpdateAccountInput): Promise<AccountRecord> {
    return apiRequest<AccountRecord>({
      method: 'PATCH',
      path: `/api/admin/accounts/${encodeURIComponent(id)}`,
      body: input,
    });
  },

  resetAccountPassword(
    id: string,
    password?: string,
  ): Promise<{ id: string; initialPassword?: string; passwordSource?: PasswordSource }> {
    return apiRequest<{ id: string; initialPassword?: string; passwordSource?: PasswordSource }>({
      method: 'POST',
      path: `/api/admin/accounts/${encodeURIComponent(id)}/reset-password`,
      body: password ? { password } : {},
    });
  },

  deleteAccount(id: string): Promise<{ id: string; status: 'disabled' }> {
    return apiRequest<{ id: string; status: 'disabled' }>({
      method: 'DELETE',
      path: `/api/admin/accounts/${encodeURIComponent(id)}`,
    });
  },

  // ---- 模型网关配置 ----
  llmSettings(): Promise<LlmSettingsView> {
    return apiRequest<LlmSettingsView>({ method: 'GET', path: '/api/admin/settings/llm' });
  },

  updateLlmSettings(input: UpdateLlmSettingsInput): Promise<LlmSettingsView> {
    return apiRequest<LlmSettingsView>({
      method: 'PUT',
      path: '/api/admin/settings/llm',
      body: input,
    });
  },

  testLlm(): Promise<LlmTestResult> {
    return apiRequest<LlmTestResult>({ method: 'POST', path: '/api/admin/settings/llm/test' });
  },
};
