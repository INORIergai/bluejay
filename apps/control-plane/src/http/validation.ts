import { z, type ZodTypeAny } from 'zod';
import { badRequest } from '../lib/errors.js';

export function parseWith<T extends ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    throw badRequest('VALIDATION_ERROR', '请求参数校验失败', result.error.issues);
  }
  return result.data;
}

export const uuid = z.string().uuid();
export const optionalUuid = z.string().uuid().optional().nullable();
export const isoDate = z.string().datetime({ offset: true }).optional();

export const policyPayloadSchema = z.record(z.unknown());

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(512),
});

export const publishPolicySchema = z.object({
  scopeType: z.enum(['company', 'department']),
  departmentId: z.string().uuid().optional().nullable(),
  policy: z.record(z.unknown()),
  lockedFields: z.array(z.string()).default([]),
});

export const rolloutSchema = z.object({
  rolloutPercentage: z.number().int().min(0).max(100),
  rolloutDeptIds: z.array(z.string().uuid()).default([]),
  isForceUpdate: z.boolean().default(false),
});

export const otaGithubSyncSchema = z.object({
  repo: z
    .string()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
    .optional()
    .nullable(),
  tag: z.string().max(200).optional().nullable(),
  channel: z.enum(['stable', 'beta']).default('stable'),
  autoPublish: z.boolean().default(false),
});

export const noticeSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1),
  displayType: z.enum(['banner', 'modal', 'tray']),
  severity: z.enum(['info', 'warning', 'critical']),
  targetScope: z.enum(['all', 'departments']),
  targetDeptIds: z.array(z.string().uuid()).default([]),
  expiresAt: z.string().datetime({ offset: true }).optional().nullable(),
});

export const bugReportSchema = z.object({
  errorCode: z.string().min(1).max(64),
  errorMessage: z.string().min(1),
  stackTrace: z.string().optional(),
  sourceProcess: z.enum(['main', 'renderer', 'local_mcp']),
  severity: z.enum(['P0', 'P1', 'P2', 'P3']).optional(),
  appVersion: z.string().min(1).max(32),
  osVersion: z.string().max(64).optional(),
  taskId: z.string().optional(),
  breadcrumbs: z
    .array(z.object({ ts: z.string(), type: z.string(), message: z.string() }))
    .default([]),
});

export const bugStatusSchema = z.object({
  status: z.enum(['open', 'triaging', 'resolved', 'ignored']),
});

export const quotaSchema = z.object({
  monthlyBudgetCny: z.number().nonnegative(),
});

export const accountCreateSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(128),
  role: z.enum(['employee', 'dept_admin', 'platform_admin']),
  departmentId: z.string().uuid(),
  password: z.string().min(8).max(512).optional(),
  employeeNo: z.string().max(64).optional(),
});

export const accountUpdateSchema = z
  .object({
    name: z.string().min(1).max(128).optional(),
    role: z.enum(['employee', 'dept_admin', 'platform_admin']).optional(),
    departmentId: z.string().uuid().optional(),
    status: z.enum(['active', 'disabled']).optional(),
    employeeNo: z.string().max(64).nullable().optional(),
    /** 审批人：管理员可为员工代设（null 表示清空，回退部门管理员） */
    approverId: z.string().uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: '至少提供一个待更新字段' });

export const passwordResetSchema = z.object({
  // 放宽到 8 位：内网统一初始密码由部署维护，用户登录后自行修改。
  password: z.string().min(8).max(512).optional(),
});

/** 用户自助改密（需登录态 + 校验当前密码）。 */
export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(512),
  newPassword: z.string().min(8).max(512),
});

export const llmSettingsSchema = z.object({
  // 允许空串表示清空，使用环境变量兜底
  baseUrl: z.string().max(500).optional().nullable(),
  model: z.string().min(1).max(128).optional(),
  apiKey: z.string().max(4096).optional().nullable(),
});

export const agentRuntimeSchema = z
  .object({
    enabled: z.boolean().optional(),
    approvalMode: z.enum(['off', 'enterprise', 'all']).optional(),
    maxLoops: z.number().int().min(1).max(50).nullable().optional(),
    budgetCny: z.number().min(0).max(500).nullable().optional(),
    toolsAllow: z.array(z.string().max(160)).nullable().optional(),
    toolsDeny: z.array(z.string().max(160)).nullable().optional(),
    promptAppend: z.string().max(4000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: '至少提供一个待更新字段' });

export const approverSettingSchema = z.object({
  approverId: z.string().uuid().nullable(),
});

export const employeeSaveSchema = z
  .object({
    manifest: z.unknown().optional(),
    manifestYaml: z.string().optional(),
  })
  .refine((v) => v.manifest !== undefined || (v.manifestYaml ?? '').trim().length > 0, {
    message: '必须提供 manifest 或 manifestYaml',
  });

export const taskCreateSchema = z.object({
  employeeKey: z.string().min(1),
  inputFiles: z
    .array(
      z.object({
        name: z.string().min(1),
        path: z.string().min(1),
        text: z.string().optional(),
      }),
    )
    .default([]),
  prompt: z.string().default(''),
  context: z.string().max(20000).optional(),
  mode: z.enum(['ask', 'auto', 'full']).default('auto'),
  workspace: z.string().max(1024).optional(),
  /** 客户端已加载的托管策略版本（可选；开启 POLICY_HANDSHAKE_REQUIRED 后为必填口径） */
  policyVersion: z.number().int().min(0).optional(),
});

export const elicitationAnswerSchema = z
  .object({
    value: z.string().max(200).optional(),
    text: z.string().max(4000).optional(),
  })
  .refine((v) => Boolean((v.value ?? '').trim() || (v.text ?? '').trim()), {
    message: '至少提供 value 或 text',
  });

export const taskMessageSchema = z.object({
  content: z.string().max(20000).default(''),
  inputFiles: z
    .array(
      z.object({
        name: z.string().min(1).max(255),
        path: z.string().min(1).max(2048),
        text: z.string().optional(),
      }),
    )
    .max(20)
    .default([]),
  mode: z.enum(['followup', 'regenerate', 'edit']).default('followup'),
});

export const observeSchema = z.object({
  verdict: z.enum(['accepted', 'corrected', 'rejected']),
  correction: z.string().max(20000).optional(),
  /** 反馈定位到具体交付物 / SOP 步骤（Issue #4），缺省表示整任务级反馈 */
  deliverableId: z.string().max(64).optional(),
  stepRef: z.string().max(160).optional(),
});


export const oidcCallbackSchema = z.object({
  code: z.string().min(1),
  codeVerifier: z.string().min(1),
  redirectUri: z.string().url().optional(),
});
