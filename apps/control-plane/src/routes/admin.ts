import type { FastifyInstance } from 'fastify';
import type { BugStatus } from '@agentdesk/shared-types';
import { badRequest, notFound } from '../lib/errors.js';
import { makeAuthGuard, requireRole } from '../http/authGuard.js';
import {
  accountCreateSchema,
  accountUpdateSchema,
  agentRuntimeSchema,
  bugStatusSchema,
  llmSettingsSchema,
  noticeSchema,
  otaGithubSyncSchema,
  parseWith,
  passwordResetSchema,
  publishPolicySchema,
  quotaSchema,
  rolloutSchema,
} from '../http/validation.js';
import type { AppContext } from '../context.js';
import { writeAudit } from '../db/audit.js';

const STATUS_VALUES: BugStatus[] = ['open', 'triaging', 'resolved', 'ignored'];

function numberParam(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export async function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const auth = makeAuthGuard(ctx);
  const admin = [auth, requireRole('dept_admin')];
  const pa = [auth, requireRole('platform_admin')];

  app.get('/api/admin/overview', { preHandler: admin }, async (_request, reply) => {
    return reply.send(await ctx.stats.overview({ onlineClients: ctx.ws.onlineClientCount() }));
  });

  app.get('/api/admin/policies', { preHandler: admin }, async (_request, reply) => {
    return reply.send(await ctx.policies.list());
  });

  app.post('/api/admin/policies/publish', { preHandler: pa }, async (request, reply) => {
    const body = parseWith(publishPolicySchema, request.body);
    const record = await ctx.policies.publish({
      scopeType: body.scopeType,
      departmentId: body.departmentId ?? null,
      policy: body.policy,
      lockedFields: body.lockedFields,
      actorId: request.user!.id,
      actorName: request.user!.name,
      ip: request.ip,
    });
    await ctx.ws.broadcastPolicyUpdate();
    return reply.send(record);
  });

  app.get('/api/admin/policies/effective', { preHandler: admin }, async (request, reply) => {
    const q = request.query as { departmentId?: string };
    let departmentId = q.departmentId ?? request.user!.departmentId;
    if (q.departmentId && !/^[0-9a-f-]{36}$/i.test(q.departmentId)) {
      throw badRequest('DEPARTMENT_ID_INVALID', 'departmentId 非法');
    }
    if (request.user!.role === 'dept_admin' && departmentId !== request.user!.departmentId) {
      departmentId = request.user!.departmentId;
    }
    return reply.send(await ctx.policies.getEffective(departmentId));
  });

  app.get('/api/admin/releases', { preHandler: admin }, async (_request, reply) => {
    return reply.send(await ctx.ota.list());
  });

  app.post('/api/admin/releases', { preHandler: pa }, async (request, reply) => {
    const fields: Record<string, string> = {};
    let installer: { filename: string; buffer: Buffer } | null = null;
    let blockmap: { filename: string; buffer: Buffer } | undefined;
    let latestYml: { filename: string; buffer: Buffer } | undefined;
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        const buffer = await part.toBuffer();
        const file = { filename: part.filename ?? '', buffer };
        if (part.fieldname === 'installer') installer = file;
        else if (part.fieldname === 'blockmap') blockmap = file;
        else if (part.fieldname === 'latestYml') latestYml = file;
      } else {
        fields[part.fieldname] = String(part.value ?? '');
      }
    }
    if (!installer) throw badRequest('INSTALLER_REQUIRED', '必须上传 installer 安装包');
    const version = (fields.version ?? '').trim();
    if (!version) throw badRequest('VERSION_REQUIRED', '必须提供 version 字段');
    const channel = fields.channel === 'beta' ? 'beta' : 'stable';
    const release = await ctx.ota.create(
      {
        version,
        channel,
        releaseNotes: fields.releaseNotes ?? '',
        installer,
        blockmap,
        latestYml,
      },
      { id: request.user!.id, name: request.user!.name },
      request.ip,
    );
    return reply.status(201).send(release);
  });

  app.post('/api/admin/releases/sync-github', { preHandler: pa }, async (request, reply) => {
    const body = parseWith(otaGithubSyncSchema, request.body ?? {});
    const result = await ctx.ota.syncFromGitHub(
      body,
      { id: request.user!.id, name: request.user!.name },
      request.ip,
    );
    return reply.status(result.created ? 201 : 200).send(result);
  });

  app.patch('/api/admin/releases/:id/rollout', { preHandler: pa }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseWith(rolloutSchema, request.body);
    const release = await ctx.ota.updateRollout(
      id,
      {
        rolloutPercentage: body.rolloutPercentage,
        rolloutDeptIds: body.rolloutDeptIds,
        isForceUpdate: body.isForceUpdate,
      },
      { id: request.user!.id, name: request.user!.name },
      request.ip,
    );
    return reply.send(release);
  });

  app.post('/api/admin/releases/:id/rollback', { preHandler: pa }, async (request, reply) => {
    const { id } = request.params as { id: string };
    return reply.send(
      await ctx.ota.rollback(id, { id: request.user!.id, name: request.user!.name }, request.ip),
    );
  });

  app.get('/api/admin/notices', { preHandler: admin }, async (_request, reply) => {
    return reply.send(await ctx.notices.list());
  });

  app.post('/api/admin/notices', { preHandler: admin }, async (request, reply) => {
    const body = parseWith(noticeSchema, request.body);
    const { notice, accountIds } = await ctx.notices.create(
      {
        title: body.title,
        content: body.content,
        displayType: body.displayType,
        severity: body.severity,
        targetScope: body.targetScope,
        targetDeptIds: body.targetDeptIds,
        expiresAt: body.expiresAt ?? null,
      },
      { id: request.user!.id, name: request.user!.name },
      request.ip,
    );
    ctx.ws.pushNotice(notice, accountIds);
    return reply.status(201).send(notice);
  });

  app.post('/api/admin/notices/:id/recall', { preHandler: admin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { notice, accountIds } = await ctx.notices.recall(
      id,
      { id: request.user!.id, name: request.user!.name },
      request.ip,
    );
    ctx.ws.pushNoticeRecall(id, accountIds);
    return reply.send(notice);
  });

  app.get('/api/admin/bugs', { preHandler: admin }, async (request, reply) => {
    const q = request.query as { status?: string };
    if (q.status && !STATUS_VALUES.includes(q.status as BugStatus)) {
      throw badRequest('STATUS_INVALID', 'status 非法');
    }
    return reply.send(await ctx.bugs.list(q.status as BugStatus | undefined));
  });

  app.get('/api/admin/bugs/:fingerprint', { preHandler: admin }, async (request, reply) => {
    const { fingerprint } = request.params as { fingerprint: string };
    return reply.send(await ctx.bugs.detail(fingerprint));
  });

  app.patch('/api/admin/bugs/:fingerprint', { preHandler: admin }, async (request, reply) => {
    const { fingerprint } = request.params as { fingerprint: string };
    const body = parseWith(bugStatusSchema, request.body);
    return reply.send(
      await ctx.bugs.updateStatus(
        fingerprint,
        body.status,
        { id: request.user!.id, name: request.user!.name },
        request.ip,
      ),
    );
  });

  app.get('/api/admin/bugs/:fingerprint/export', { preHandler: admin }, async (request, reply) => {
    const { fingerprint } = request.params as { fingerprint: string };
    const { filename, bundle } = await ctx.bugs.exportBundle(fingerprint);
    reply.header('content-type', 'application/json; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="${filename}"`);
    return reply.send(JSON.stringify(bundle, null, 2));
  });

  // 资产发布审核已下线（2026-12-12）：资产不再走人工批准/驳回，改为按评测门槛直接可见性收敛。
  const ASSET_REVIEWS_RETIRED = {
    error: {
      code: 'ASSET_REVIEWS_RETIRED',
      message: '资产审核已下线：不再提供人工批准/驳回；资产可见性由评测门槛与部门归属决定',
    },
  };

  app.get('/api/admin/assets/reviews', async (_request, reply) => {
    return reply.code(410).send(ASSET_REVIEWS_RETIRED);
  });

  app.post('/api/admin/assets/reviews/:id/decide', async (_request, reply) => {
    return reply.code(410).send(ASSET_REVIEWS_RETIRED);
  });

  app.get('/api/admin/quotas', { preHandler: admin }, async (_request, reply) => {
    return reply.send(await ctx.stats.quotas());
  });

  app.patch('/api/admin/quotas/:deptId', { preHandler: pa }, async (request, reply) => {
    const { deptId } = request.params as { deptId: string };
    const body = parseWith(quotaSchema, request.body);
    return reply.send(await ctx.stats.updateQuota(deptId, body.monthlyBudgetCny, request.user!, request.ip));
  });

  app.get('/api/admin/audit', { preHandler: admin }, async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    if (q.source && !['admin', 'session'].includes(q.source)) {
      throw badRequest('SOURCE_INVALID', 'source 只能是 admin 或 session');
    }
    return reply.send(
      await ctx.stats.audit({
        source: q.source as 'admin' | 'session' | undefined,
        action: q.action,
        from: q.from,
        to: q.to,
        limit: numberParam(q.limit, 50),
        offset: numberParam(q.offset, 0),
      }),
    );
  });

  // 连接器对全员开放的开关；默认全开，只记录被关闭的项。
  app.get('/api/admin/connectors', { preHandler: admin }, async (_request, reply) => {
    const [list, disabled] = await Promise.all([
      ctx.stats.connectors(),
      ctx.plugins.disabledConnectors(),
    ]);
    return reply.send(list.map((c) => ({ ...c, enabledForAll: !disabled.has(c.toolKey) })));
  });

  app.put('/api/admin/connectors/:key', { preHandler: admin }, async (request, reply) => {
    const { key } = request.params as { key: string };
    const body = (request.body ?? {}) as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean') {
      throw badRequest('ENABLED_REQUIRED', 'enabled 必须是布尔值');
    }
    const list = await ctx.stats.connectors();
    if (!list.some((c) => c.toolKey === key)) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '连接器不存在' } });
    }
    await ctx.plugins.setConnectorEnabled(key, body.enabled);
    const disabled = await ctx.plugins.disabledConnectors();
    await writeAudit(ctx.pool, {
      actorId: request.user!.id,
      actorName: request.user!.name,
      action: 'connector.toggle',
      targetType: 'mcp_tool',
      targetId: key,
      riskLevel: 'medium',
      detail: { enabled: body.enabled },
      ipAddress: request.ip,
    });
    return reply.send(list.map((c) => ({ ...c, enabledForAll: !disabled.has(c.toolKey) })));
  });

  // 插件对全员开放的开关；默认全开，管理台只需关闭不该用的能力包。
  app.get('/api/admin/plugins', { preHandler: admin }, async (_request, reply) => {
    return reply.send(await ctx.plugins.list());
  });

  app.put('/api/admin/plugins/:key', { preHandler: admin }, async (request, reply) => {
    const { key } = request.params as { key: string };
    const body = (request.body ?? {}) as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean') {
      throw badRequest('ENABLED_REQUIRED', 'enabled 必须是布尔值');
    }
    const current = await ctx.plugins.list();
    if (!current.some((p) => p.pluginKey === key)) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '插件不存在' } });
    }
    const list = await ctx.plugins.setEnabled(key, body.enabled);
    await writeAudit(ctx.pool, {
      actorId: request.user!.id,
      actorName: request.user!.name,
      action: 'plugin.toggle',
      targetType: 'plugin',
      targetId: key,
      riskLevel: 'medium',
      detail: { enabled: body.enabled },
      ipAddress: request.ip,
    });
    return reply.send(list);
  });

  // AI 员工输出质量聚合（Issue #4）：按员工 / 版本 / SOP 步骤统计采纳、修正与点踩。
  app.get('/api/admin/eval/quality', { preHandler: admin }, async (request, reply) => {
    const q = request.query as { days?: string; employeeKey?: string };
    const days = q.days === undefined || q.days === '' ? 30 : Number(q.days);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw badRequest('DAYS_INVALID', 'days 必须是 1-365 的整数');
    }
    if (q.employeeKey && q.employeeKey.length > 128) {
      throw badRequest('EMPLOYEE_KEY_INVALID', 'employeeKey 过长');
    }
    return reply.send(
      await ctx.evals.quality({ days, employeeKey: q.employeeKey?.trim() || undefined }),
    );
  });

  app.get('/api/admin/accounts', { preHandler: admin }, async (request, reply) => {
    return reply.send(await ctx.stats.listAccounts(request.user!));
  });

  app.post('/api/admin/accounts', { preHandler: pa }, async (request, reply) => {
    const body = parseWith(accountCreateSchema, request.body);
    const result = await ctx.stats.createAccount(
      request.user!,
      {
        email: body.email,
        name: body.name,
        role: body.role,
        departmentId: body.departmentId,
        password: body.password,
        employeeNo: body.employeeNo,
      },
      request.ip,
    );
    return reply.status(201).send(result);
  });

  app.get('/api/admin/accounts/:id', { preHandler: admin }, async (request) => {
    const { id } = request.params as { id: string };
    const accounts = await ctx.stats.listAccounts(request.user!);
    const found = accounts.find((a) => a.id === id);
    if (!found) throw notFound('账号不存在');
    return found;
  });

  app.get('/api/admin/departments', { preHandler: admin }, async (request, reply) => {
    return reply.send(await ctx.stats.listDepartments(request.user!));
  });

  app.patch('/api/admin/accounts/:id', { preHandler: pa }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseWith(accountUpdateSchema, request.body);
    const account = await ctx.stats.updateAccount(request.user!, id, body, request.ip);
    return reply.send(account);
  });

  app.post('/api/admin/accounts/:id/reset-password', { preHandler: pa }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseWith(passwordResetSchema, request.body);
    const result = await ctx.stats.resetAccountPassword(request.user!, id, body.password, request.ip);
    return reply.send(result);
  });

  app.delete('/api/admin/accounts/:id', { preHandler: pa }, async (request, reply) => {
    const { id } = request.params as { id: string };
    return reply.send(await ctx.stats.deleteAccount(request.user!, id, request.ip));
  });

  // ---- 逐 AI 员工运行配置：审批模式 / 循环 / 预算 / 工具白名单 / 提示词追加 ----
  app.get('/api/admin/agents', { preHandler: admin }, async (_request, reply) => {
    return reply.send(await ctx.agentRuntime.list());
  });

  app.put('/api/admin/agents/:key', { preHandler: pa }, async (request, reply) => {
    const { key } = request.params as { key: string };
    const body = parseWith(agentRuntimeSchema, request.body);
    return reply.send(await ctx.agentRuntime.save(request.user!, key, body, request.ip));
  });

  // ---- 模型网关运行期配置（地址 / 模型 / API Key）----
  app.get('/api/admin/settings/llm', { preHandler: admin }, async (_request, reply) => {
    return reply.send(await ctx.settings.publicLlm());
  });

  app.put('/api/admin/settings/llm', { preHandler: pa }, async (request, reply) => {
    const body = parseWith(llmSettingsSchema, request.body);
    const result = await ctx.settings.updateLlm(request.user!, body, request.ip);
    // 网关配置变更立即生效：广播新的有效策略，客户端热重载。
    await ctx.ws.broadcastPolicyUpdate();
    return reply.send(result);
  });

  app.post('/api/admin/settings/llm/test', { preHandler: pa }, async (_request, reply) => {
    return reply.send(await ctx.settings.testLlm());
  });
}
