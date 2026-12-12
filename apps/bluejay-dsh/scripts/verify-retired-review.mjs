// 审核/审批下线自检（控制面 HTTP）：
//   A. /api/approvals 与 /api/admin/assets/reviews* 一律 410，且错误码可识别
//   B. 未被误伤的接口仍 200：/api/admin/quotas、/api/admin/accounts
//   C. 历史挂起数据已处置：approvals 无 PENDING、tasks 无 SUSPENDED_WAITING_APPROVAL
//
// 依赖控制面已运行（默认 http://localhost），以及仓库根 .env 的
// POSTGRES_PASSWORD / JWT_SECRET / 统一初始密码。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let pg;
try { pg = require('pg'); } catch { pg = require('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }

const repoRoot = resolve(import.meta.dirname, '../../..');
const env = {};
try {
  for (const line of readFileSync(resolve(repoRoot, '.env'), 'utf8').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const eq = s.indexOf('=');
    if (eq <= 0) continue;
    env[s.slice(0, eq).trim()] = s.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
  }
} catch { /* 允许只跑接口断言 */ }

const unified = (process.env.INITIAL_ACCOUNT_PASSWORD || env.INITIAL_ACCOUNT_PASSWORD || '').trim()
  || (process.env.SEED_ADMIN_PASSWORD || env.SEED_ADMIN_PASSWORD || '').trim();
const base = (process.env.BLUEJAY_ADMIN_BASE || 'http://localhost').replace(/\/$/, '');

let token = null;
if (unified) {
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: process.env.BLUEJAY_ADMIN_EMAIL || 'admin@agentdesk.local', password: unified }),
  });
  token = (await res.json().catch(() => null))?.accessToken ?? null;
}

async function call(path, opts = {}) {
  const res = await fetch(base + path, {
    ...opts,
    headers: { ...(opts.headers ?? {}), ...(token ? { authorization: 'Bearer ' + token } : {}) },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  return { status: res.status, code: body?.error?.code ?? null };
}

const R = {};
R.approvalsGet = await call('/api/approvals');
R.approvalsDecide = await call('/api/approvals/00000000-0000-0000-0000-000000000000/decide', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"decision":"approved","version":1}',
});
R.assetGet = await call('/api/admin/assets/reviews');
R.assetDecide = await call('/api/admin/assets/reviews/00000000-0000-0000-0000-000000000000/decide', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"decision":"approved"}',
});
R.quotas = await call('/api/admin/quotas');
R.accounts = await call('/api/admin/accounts');

if (env.POSTGRES_PASSWORD) {
  try {
    const client = new pg.Client({ host: '127.0.0.1', port: 5433, user: 'agentdesk', password: env.POSTGRES_PASSWORD, database: 'agentdesk' });
    await client.connect();
    R.pendingApprovals = (await client.query("select count(*)::int as c from approvals where status='PENDING'")).rows[0].c;
    R.suspendedTasks = (await client.query("select count(*)::int as c from tasks where status in ('SUSPENDED_WAITING_APPROVAL','RESUMING')")).rows[0].c;
    await client.end();
  } catch (e) {
    R.dbError = e.message;
  }
}

const checks = [
  ['approvalsGetRetired', R.approvalsGet.status === 410 && R.approvalsGet.code === 'APPROVALS_RETIRED'],
  ['approvalsDecideRetired', R.approvalsDecide.status === 410 && R.approvalsDecide.code === 'APPROVALS_RETIRED'],
  ['assetReviewsGetRetired', R.assetGet.status === 410 && R.assetGet.code === 'ASSET_REVIEWS_RETIRED'],
  ['assetReviewsDecideRetired', R.assetDecide.status === 410 && R.assetDecide.code === 'ASSET_REVIEWS_RETIRED'],
  ['quotasStillServed', R.quotas.status === 200],
  ['accountsStillServed', R.accounts.status === 200],
  ['noPendingApprovalsLeft', R.pendingApprovals === undefined ? true : R.pendingApprovals === 0],
  ['noSuspendedTasksLeft', R.suspendedTasks === undefined ? true : R.suspendedTasks === 0],
];
const failed = checks.filter(([, v]) => !v).map(([k]) => k);
const ok = failed.length === 0 && !R.dbError;
console.log(JSON.stringify({
  ok,
  passed: checks.filter(([, v]) => v).length,
  total: checks.length,
  failed,
  summary: {
    approvalsGet: [R.approvalsGet.status, R.approvalsGet.code],
    approvalsDecide: [R.approvalsDecide.status, R.approvalsDecide.code],
    assetReviewsGet: [R.assetGet.status, R.assetGet.code],
    assetReviewsDecide: [R.assetDecide.status, R.assetDecide.code],
    quotas: R.quotas.status,
    accounts: R.accounts.status,
    pendingApprovals: R.pendingApprovals ?? null,
    suspendedTasks: R.suspendedTasks ?? null,
  },
  error: R.dbError ?? null,
}, null, 2));
process.exit(ok ? 0 : 1);
