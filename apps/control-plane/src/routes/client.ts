import type { FastifyInstance } from 'fastify';
import type {
  BugReportInput,
  StreamEvent,
  Visibility,
} from '@agentdesk/shared-types';
import { badRequest, notFound } from '../lib/errors.js';
import { isOriginAllowed } from '../lib/cors.js';
import { writeAudit } from '../db/audit.js';
import { makeAuthGuard } from '../http/authGuard.js';
import {
  approverSettingSchema,
  bugReportSchema,
  elicitationAnswerSchema,
  employeeSaveSchema,
  observeSchema,
  parseWith,
  taskCreateSchema,
  taskMessageSchema,
} from '../http/validation.js';
import type { AppContext } from '../context.js';

const VISIBILITIES: Visibility[] = ['private', 'department', 'company'];

/** 审批人设置：当前值 + 可选候选人（同部门同事 + 平台管理员，排除自己）。 */
async function approverPayload(ctx: AppContext, userId: string, departmentId: string) {
  const self = await ctx.pool.query<{ approver_id: string | null; approver_name: string | null }>(
    `SELECT a.approver_id, b.name AS approver_name
       FROM accounts a LEFT JOIN accounts b ON b.id = a.approver_id
      WHERE a.id=$1`,
    [userId],
  );
  const candidates = await ctx.pool.query<{
    id: string;
    name: string;
    email: string;
    role: string;
    department_name: string;
  }>(
    `SELECT a.id, a.name, a.email, a.role, d.name AS department_name
       FROM accounts a JOIN departments d ON d.id = a.department_id
      WHERE a.status='active' AND a.id <> $1
        AND (a.department_id = $2 OR a.role = 'platform_admin')
      ORDER BY CASE a.role WHEN 'dept_admin' THEN 0 WHEN 'platform_admin' THEN 1 ELSE 2 END, a.name
      LIMIT 100`,
    [userId, departmentId],
  );
  return {
    approverId: self.rows[0]?.approver_id ?? null,
    approverName: self.rows[0]?.approver_name ?? null,
    candidates: candidates.rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      departmentName: r.department_name,
    })),
  };
}

function parseScope(value: string | undefined): Visibility | undefined {
  if (!value) return undefined;
  if (!VISIBILITIES.includes(value as Visibility)) {
    throw badRequest('SCOPE_INVALID', 'scope 只能是 private/department/company');
  }
  return value as Visibility;
}

export async function registerClientRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const auth = makeAuthGuard(ctx);

  app.get('/api/client/policy', { preHandler: [auth] }, async (request, reply) => {
    const q = request.query as { prefs?: string };
    let prefs: Record<string, unknown> | undefined;
    if (q.prefs) {
      try {
        const parsed = JSON.parse(q.prefs) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('not an object');
        }
        prefs = parsed as Record<string, unknown>;
      } catch {
        throw badRequest('PREFS_INVALID', 'prefs 必须是 JSON 对象');
      }
    }
    return reply.send(await ctx.policies.getEffective(request.user!.departmentId, prefs));
  });

  app.get('/api/client/update/check', { preHandler: [auth] }, async (request, reply) => {
    const q = request.query as { version?: string; deviceId?: string; channel?: string };
    if (q.channel && !['stable', 'beta'].includes(q.channel)) {
      throw badRequest('CHANNEL_INVALID', 'channel 只能是 stable 或 beta');
    }
    return reply.send(
      await ctx.ota.checkForDevice({
        version: q.version,
        deviceId: q.deviceId,
        departmentId: request.user!.departmentId,
        channel: q.channel === 'beta' ? 'beta' : 'stable',
      }),
    );
  });

  // ---- 审批人：选择权归员工自己（管理端可代设） ----
  app.get('/api/client/approver', { preHandler: [auth] }, async (request, reply) => {
    return reply.send(await approverPayload(ctx, request.user!.id, request.user!.departmentId));
  });

  app.put('/api/client/approver', { preHandler: [auth] }, async (request, reply) => {
    const body = parseWith(approverSettingSchema, request.body);
    if (body.approverId) {
      const candidate = await ctx.pool.query("SELECT 1 FROM accounts WHERE id=$1 AND status='active'", [
        body.approverId,
      ]);
      if (!candidate.rows[0]) throw notFound('审批人不存在或已停用');
    }
    await ctx.pool.query('UPDATE accounts SET approver_id=$2 WHERE id=$1', [
      request.user!.id,
      body.approverId,
    ]);
    await writeAudit(ctx.pool, {
      actorId: request.user!.id,
      actorName: request.user!.name,
      action: 'account.approver.self',
      targetType: 'account',
      targetId: request.user!.id,
      riskLevel: 'low',
      detail: { approverId: body.approverId },
      ipAddress: request.ip,
    });
    return reply.send(await approverPayload(ctx, request.user!.id, request.user!.departmentId));
  });

  app.get('/api/client/notices/pending', { preHandler: [auth] }, async (request, reply) => {
    return reply.send(
      await ctx.notices.pendingFor(request.user!.id, request.user!.departmentId),
    );
  });

  app.post('/api/client/notices/:id/read', { preHandler: [auth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    return reply.send(
      await ctx.notices.markRead(id, request.user!.id, request.user!.departmentId),
    );
  });

  app.post('/api/client/bugs', { preHandler: [auth] }, async (request, reply) => {
    const body = parseWith(bugReportSchema, request.body) as BugReportInput;
    const result = await ctx.bugs.report(body, {
      id: request.user!.id,
      departmentId: request.user!.departmentId,
    });
    return reply.status(201).send(result);
  });

  app.get('/api/market/employees', { preHandler: [auth] }, async (request, reply) => {
    const q = request.query as { scope?: string };
    return reply.send(await ctx.assets.marketEmployees(request.user!, parseScope(q.scope)));
  });

  app.get('/api/market/employees/:key', { preHandler: [auth] }, async (request, reply) => {
    const { key } = request.params as { key: string };
    return reply.send(await ctx.assets.employeeDetail(request.user!, key));
  });

  app.get('/api/market/skills', { preHandler: [auth] }, async (request, reply) => {
    const q = request.query as { scope?: string };
    return reply.send(await ctx.assets.marketSkills(request.user!, parseScope(q.scope)));
  });

  app.post('/api/employees', { preHandler: [auth] }, async (request, reply) => {
    const body = parseWith(employeeSaveSchema, request.body);
    const detail = await ctx.assets.saveEmployee(
      request.user!,
      { manifest: body.manifest, manifestYaml: body.manifestYaml },
      request.ip,
    );
    return reply.status(201).send(detail);
  });

  app.put('/api/employees/:id', { preHandler: [auth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseWith(employeeSaveSchema, request.body);
    return reply.send(
      await ctx.assets.updateEmployee(
        request.user!,
        id,
        { manifest: body.manifest, manifestYaml: body.manifestYaml },
        request.ip,
      ),
    );
  });

  app.post('/api/employees/:id/submit', { preHandler: [auth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    return reply.status(201).send(await ctx.assets.submitEmployee(request.user!, id, request.ip));
  });

  app.post('/api/tasks', { preHandler: [auth] }, async (request, reply) => {
    const body = parseWith(taskCreateSchema, request.body);
    const task = await ctx.tasks.createTask(request.user!, body, request.ip);
    return reply.status(201).send(task);
  });

  app.get('/api/tasks', { preHandler: [auth] }, async (request, reply) => {
    return reply.send(await ctx.tasks.listTasks(request.user!));
  });

  app.get('/api/tasks/:id/stream', { preHandler: [auth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const task = await ctx.tasks.assertTaskAccess(request.user!, id);
    const headerLast = request.headers['last-event-id'];
    const queryLast = (request.query as { lastEventId?: string }).lastEventId;
    const lastRaw = Array.isArray(headerLast) ? headerLast[0] : headerLast ?? queryLast ?? '0';
    const last = Math.max(0, Number(lastRaw) || 0);

    // reply.hijack() 之后 Fastify 的响应管线（含 @fastify/cors 注入的响应头）被绕过，
    // 渲染层跨域订阅 SSE 时会拿到没有 Access-Control-Allow-Origin 的响应，
    // 浏览器直接报 TypeError: Failed to fetch。这里按同一份策略自己补头。
    const origin = request.headers.origin;
    const allowOrigin = origin && isOriginAllowed(origin, ctx.config) ? origin : null;
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      ...(allowOrigin ? { 'access-control-allow-origin': allowOrigin, vary: 'Origin' } : {}),
    });
    let lastSent = last;
    const writeEvent = (event: StreamEvent) => {
      // token 是易失增量（不落 session_events、不参与 Last-Event-ID 续传）：
      // 直接下发 data，不写 SSE id，也不推进 lastSent。
      if (event.type === 'token') {
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
        return;
      }
      if (event.seqNo <= lastSent) return;
      lastSent = event.seqNo;
      reply.raw.write(`id: ${event.seqNo}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    for (const event of await ctx.tasks.streamReplay(task.id, last)) writeEvent(event);
    const unsubscribe = ctx.tasks.bus.subscribe(task.id, writeEvent);
    const keepalive = setInterval(() => {
      reply.raw.write(': keepalive\n\n');
    }, 15_000);
    keepalive.unref?.();
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(keepalive);
      unsubscribe();
    };
    reply.raw.on('close', cleanup);
    request.raw.on('aborted', cleanup);
    return reply;
  });

  app.get('/api/tasks/:id', { preHandler: [auth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    return reply.send(await ctx.tasks.getTask(request.user!, id));
  });

  // 任务内多轮：追加追问 / 编辑上一条 / 重新生成，复用同一 Mandate 与 SOP。
  app.post('/api/tasks/:id/messages', { preHandler: [auth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseWith(taskMessageSchema, request.body);
    return reply.status(201).send(await ctx.tasks.appendMessage(request.user!, id, body, request.ip));
  });

  /**
   * 回答澄清追问：与 /messages 不同，这里不新增轮次，
   * 只把口径写回本轮并从同一轮继续执行。
   */
  app.post(
    '/api/tasks/:id/elicitation/:elicitationId/answer',
    { preHandler: [auth] },
    async (request, reply) => {
      const { id, elicitationId } = request.params as { id: string; elicitationId: string };
      const body = parseWith(elicitationAnswerSchema, request.body);
      return reply.send(
        await ctx.tasks.answerElicitation(request.user!, id, elicitationId, body, request.ip),
      );
    },
  );

  app.post('/api/tasks/:id/cancel', { preHandler: [auth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    return reply.send(await ctx.tasks.cancelTask(request.user!, id, request.ip));
  });

  app.post('/api/tasks/:id/observe', { preHandler: [auth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseWith(observeSchema, request.body);
    return reply.send(
      await ctx.tasks.observe(request.user!, id, {
        verdict: body.verdict,
        correction: body.correction,
        deliverableId: body.deliverableId,
        stepRef: body.stepRef,
      }),
    );
  });

  // 审批链路已下线（2026-12-12）：高风险动作改为 fail-closed（不执行），不再挂起等人批。
  // 保留路径并回 410，让旧桌面端拿到明确语义而不是 404 或静默失败。
  const APPROVALS_RETIRED = {
    error: {
      code: 'APPROVALS_RETIRED',
      message: '审批链路已下线：高风险动作不再挂起等待人工审批；如需该动作请改由受管策略直接放行或拒绝',
    },
  };

  app.get('/api/approvals', async (_request, reply) => {
    return reply.code(410).send(APPROVALS_RETIRED);
  });

  app.post('/api/approvals/:id/decide', async (_request, reply) => {
    return reply.code(410).send(APPROVALS_RETIRED);
  });

  app.get('/api/usage/stats', { preHandler: [auth] }, async (request, reply) => {
    return reply.send(await ctx.stats.usageStats(request.user!));
  });

  app.get('/api/connectors', { preHandler: [auth] }, async (_request, reply) => {
    // 只暴露管理员对全员开放的连接器；关闭后客户端 + 菜单不再出现。
    const [list, disabled] = await Promise.all([
      ctx.stats.connectors(),
      ctx.plugins.disabledConnectors(),
    ]);
    return reply.send(list.filter((c) => !disabled.has(c.toolKey)));
  });

  // 插件目录：仅返回管理员已对全员开放的插件（默认全开）。
  app.get('/api/plugins', { preHandler: [auth] }, async (_request, reply) => {
    return reply.send(await ctx.plugins.list());
  });
}
