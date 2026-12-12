// 网关自动分配实例自检（真实 18999 入口）：
//   A. 管理端新建账号（不带口令 → 统一初始密码）
//   B. 不重启网关、不改白名单，直接登录 18999 → 自动起实例 → 落到 DSH 页面
//   C. 账号禁用后，会话路由被回收（403 该账号未分配实例），且登录被拒
//
// 依赖：控制面（http://localhost）+ 网关自动模式（--auth local，入口 18999）+ 仓库根 .env。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createHmac } from 'node:crypto';

const require = createRequire(import.meta.url);
let pg;
try { pg = require('pg'); } catch { pg = require('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }

const repoRoot = resolve(import.meta.dirname, '../../..');
const env = (() => {
  const out = {};
  let raw = '';
  try { raw = readFileSync(resolve(repoRoot, '.env'), 'utf8'); } catch { return out; }
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const eq = s.indexOf('=');
    if (eq <= 0) continue;
    out[s.slice(0, eq).trim()] = s.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
  }
  return out;
})();

const unified = (process.env.INITIAL_ACCOUNT_PASSWORD || env.INITIAL_ACCOUNT_PASSWORD || '').trim()
  || (process.env.SEED_ADMIN_PASSWORD || env.SEED_ADMIN_PASSWORD || '').trim();
const jwtSecret = process.env.JWT_SECRET || env.JWT_SECRET || '';
const pgPassword = process.env.POSTGRES_PASSWORD || env.POSTGRES_PASSWORD || '';
if (!unified || jwtSecret.length < 16) {
  console.error('缺少统一初始密码或 JWT_SECRET（仓库根 .env）');
  process.exit(2);
}
const adminBase = (process.env.BLUEJAY_ADMIN_BASE || 'http://localhost').replace(/\/$/, '');
const entry = (process.env.BLUEJAY_ENTRY || 'http://127.0.0.1:18999').replace(/\/$/, '');

const client = new pg.Client({ host: '127.0.0.1', port: 5433, user: 'agentdesk', password: pgPassword, database: 'agentdesk' });
await client.connect();
const query = (sql, params) => client.query(sql, params);

function sign(payload) {
  const now = Math.floor(Date.now() / 1000);
  const head = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, iat: now, exp: now + 3600 })).toString('base64url');
  const data = head + '.' + body;
  return data + '.' + createHmac('sha256', jwtSecret).update(data).digest('base64url');
}

async function call(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = 'Bearer ' + token;
  let payload;
  if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  const res = await fetch(adminBase + path, { method, headers, body: payload, redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, body: json, text };
}

/** 手工会话导航：跟随 303 并带上 cookie。 */
async function nav(url, { method = 'GET', form = null, jar = {}, maxHops = 6 } = {}) {
  let target = url;
  let m = method;
  let body = form ? new URLSearchParams(form).toString() : null;
  for (let hop = 0; hop <= maxHops; hop++) {
    const headers = {};
    const cookieHeader = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookieHeader) headers.cookie = cookieHeader;
    if (body) headers['content-type'] = 'application/x-www-form-urlencoded';
    const res = await fetch(target, { method: m, headers, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const pair = c.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) jar[pair.slice(0, eq)] = pair.slice(eq + 1);
    }
    const status = res.status;
    const loc = res.headers.get('location');
    if (status >= 300 && status < 400 && loc) {
      target = new URL(loc, target).toString();
      m = 'GET';
      body = null;
      continue;
    }
    return { status, url: target, text: await res.text(), jar };
  }
  return { status: 0, url: target, text: 'too many redirects', jar };
}

async function waitFor(fn, timeoutMs, intervalMs = 2000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    last = await fn();
    if (last?.ok) return { ok: true, waitedMs: Date.now() - started, last };
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { ok: false, waitedMs: Date.now() - started, last };
}

const stamp = Date.now().toString(36);
const email = 'auto-provision-' + stamp + '@verify.local';
const R = {};
let createdId = null;

try {
  const admin = (await query("select id, email, name, department_id, role from accounts where role='platform_admin' and status='active' order by created_at limit 1")).rows[0];
  if (!admin) throw new Error('库内没有启用的平台管理员账号');
  const adminToken = sign({ sub: admin.id, email: admin.email, name: admin.name, role: admin.role, departmentId: admin.department_id });

  R.create = await call('/api/admin/accounts', {
    method: 'POST',
    token: adminToken,
    body: { email, name: '自动分配校验', role: 'employee', departmentId: admin.department_id },
  });
  createdId = R.create.body?.account?.id ?? null;

  // 不重启网关：直接登录入口，等它按账号表对账后拉起实例
  const loginAttempt = await waitFor(async () => {
    const r = await nav(entry + '/auth/local/login', { method: 'POST', form: { email, password: unified } });
    return { ok: r.status === 200 && String(r.text).includes('__DSH_BOOT__'), status: r.status, url: r.url, jar: r.jar };
  }, 90000, 3000);
  R.provision = loginAttempt;
  R.landedUrl = loginAttempt.last?.url ?? null;
  const jar = loginAttempt.last?.jar ?? {};

  // 已登录会话：直接取工作台页面
  R.workspace = await nav(entry + '/', { jar });
  R.brandPresent = String(R.workspace.text).includes('bluejay/brand');

  // 入口自助改密（用户拿统一初始密码登录后改成自己的口令）
  const newPassword = 'Entry#Change2024';
  R.passwordPage = await nav(entry + '/auth/local/password', { jar });
  R.passwordWrongCurrent = await nav(entry + '/auth/local/password', {
    jar,
    method: 'POST',
    form: { current: 'definitely-wrong', password: newPassword, confirm: newPassword },
  });
  R.passwordChange = await nav(entry + '/auth/local/password', {
    jar,
    method: 'POST',
    form: { current: unified, password: newPassword, confirm: newPassword },
  });
  R.passwordMismatch = await nav(entry + '/auth/local/password', {
    jar,
    method: 'POST',
    form: { current: newPassword, password: 'Other#Change2024', confirm: 'Mismatch#2' },
  });
  R.loginWithNewPassword = await nav(entry + '/auth/local/login', { method: 'POST', form: { email, password: newPassword } });
  R.loginWithOldPassword = await nav(entry + '/auth/local/login', { method: 'POST', form: { email, password: unified } });

  // 管理员重置 → 回到统一初始密码
  R.reset = await call('/api/admin/accounts/' + (createdId ?? '') + '/reset-password', { method: 'POST', token: adminToken, body: {} });
  R.loginAfterReset = await nav(entry + '/auth/local/login', { method: 'POST', form: { email, password: unified } });

  // 禁用账号 → 实例应被回收（会话不再解析到实例）
  R.disable = await call('/api/admin/accounts/' + (createdId ?? ''), { method: 'DELETE', token: adminToken });
  // 实例回收后，旧会话不再解析到实例 → 网关回 503「账号实例尚未就绪」（停用也会走这条）
  const reclaim = await waitFor(async () => {
    const r = await nav(entry + '/', { jar });
    return { ok: r.status === 503 && String(r.text).includes('实例'), status: r.status, text: r.text.slice(0, 120) };
  }, 90000, 3000);
  R.reclaim = reclaim;
  R.loginAfterDisable = await nav(entry + '/auth/local/login', { method: 'POST', form: { email, password: unified } });
} catch (e) {
  R.error = e.message;
} finally {
  try {
    await query("update accounts set status='disabled' where email like '%@verify.local' and status='active'");
  } catch (e) {
    R.cleanupError = e.message;
  }
  await client.end();
}

const checks = [
  ['accountCreatedWithUnifiedPassword', (R.create?.status === 201 || R.create?.status === 200) && R.create?.body?.passwordSource === 'unified'],
  ['loginReachesDshWithoutRestart', R.provision?.ok === true],
  ['provisionedWithin60s', (R.provision?.waitedMs ?? 1e9) <= 60000],
  ['landedOnEntryOrigin', String(R.landedUrl ?? '').startsWith(entry)],
  ['workspaceServesBrandPlugin', R.workspace?.status === 200 && R.brandPresent === true],
  ['passwordPageServed', R.passwordPage?.status === 200 && String(R.passwordPage.text).includes('当前密码')],
  ['passwordWrongCurrentRejected', R.passwordWrongCurrent?.status === 400 && String(R.passwordWrongCurrent.text).includes('当前密码不正确')],
  ['passwordChangedAtEntry', R.passwordChange?.status === 200 && String(R.passwordChange.text).includes('密码已更新')],
  ['passwordMismatchRejected', R.passwordMismatch?.status === 400 && String(R.passwordMismatch.text).includes('不一致')],
  ['loginWithNewPasswordWorks', R.loginWithNewPassword?.status === 200 && String(R.loginWithNewPassword.text).includes('__DSH_BOOT__')],
  ['oldPasswordRejectedAtEntry', R.loginWithOldPassword?.status === 401],
  ['resetRestoresUnifiedPassword', R.reset?.body?.passwordSource === 'unified' && R.loginAfterReset?.status === 200],
  ['accountDisabled', R.disable?.status === 200],
  ['instanceReclaimed', R.reclaim?.ok === true],
  ['loginRejectedWhenDisabled', R.loginAfterDisable?.status === 403],
];
const failed = checks.filter(([, v]) => !v).map(([k]) => k);
const ok = failed.length === 0 && !R.error;
console.log(JSON.stringify({
  ok,
  passed: checks.filter(([, v]) => v).length,
  total: checks.length,
  failed,
  summary: {
    createStatus: R.create?.status,
    passwordSource: R.create?.body?.passwordSource,
    provisionWaitedMs: R.provision?.waitedMs ?? null,
    provisionAttemptStatus: R.provision?.last?.status ?? null,
    landedUrl: R.landedUrl,
    workspaceStatus: R.workspace?.status,
    reclaimWaitedMs: R.reclaim?.waitedMs ?? null,
    reclaimStatus: R.reclaim?.last?.status ?? null,
    loginAfterDisableStatus: R.loginAfterDisable?.status ?? null,
    passwordPageStatus: R.passwordPage?.status ?? null,
    passwordChangeStatus: R.passwordChange?.status ?? null,
    loginWithNewPasswordStatus: R.loginWithNewPassword?.status ?? null,
    loginWithOldPasswordStatus: R.loginWithOldPassword?.status ?? null,
  },
  error: R.error ?? null,
  cleanupError: R.cleanupError ?? null,
}, null, 2));
process.exit(ok ? 0 : 1);
