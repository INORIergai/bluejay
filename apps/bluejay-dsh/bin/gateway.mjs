#!/usr/bin/env node
/**
 * 对内统一入口网关（§4.1 A + 反向代理）。
 *
 * 两种用户来源：
 *   1) 显式：--users alice,bob
 *   2) 自动：省略 --users（或 --users auto）+ --auth local → 从 accounts 表读取启用账号，
 *      每 5 秒对账一次（可设 BLUEJAY_RECONCILE_MS）：新账号自动起实例、停用账号自动收实例。
 *
 * 每个用户一实例（独立 DSH_HOME/端口），入口按会话用户路由，含 WebSocket 转发。
 */
import { spawnUser, waitForPort, stopUser } from '../src/supervisor.mjs';
import { resolveDshHome } from '../src/config.mjs';
import { createGateway } from '../src/proxy.mjs';
import { createSsoGateway } from '../sso/auth.mjs';
import { createPolicyStore } from '../policy/store.mjs';
import { createAssetStore } from '../policy/assets.mjs';
import { createMgmtApi } from '../policy/mgmtApi.mjs';
import { createAdminCompatApi } from '../policy/adminCompat.mjs';
import { writePolicyFile } from '../policy/push.mjs';
import { randomBytes } from 'node:crypto';

function parseArgs(argv) {
  const o = { users: [], entryPort: 8899, basePort: 18000, entryHost: '127.0.0.1', auth: 'none' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--users') o.users = String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean);
    else if (argv[i] === '--entry-port') o.entryPort = Number(argv[++i]);
    else if (argv[i] === '--base-port') o.basePort = Number(argv[++i]);
    else if (argv[i] === '--entry-host') o.entryHost = argv[++i];
    else if (argv[i] === '--auth') o.auth = argv[++i];
    else if (argv[i] === '--oidc-issuer') o.oidcIssuer = argv[++i];
    else if (argv[i] === '--oidc-client-id') o.oidcClientId = argv[++i];
    else if (argv[i] === '--mgmt') o.mgmt = true;
  }
  return o;
}
const { users: userArg, entryPort, basePort, entryHost, auth, oidcIssuer, oidcClientId, mgmt } = parseArgs(process.argv.slice(2));
const autoUsers = userArg.length === 0 || (userArg.length === 1 && userArg[0] === 'auto');
if (auth === 'none' && autoUsers) {
  console.error('[gateway] --auth none 需要显式 --users（自动模式依赖账号表，只适用于 SSO）');
  process.exit(2);
}

const secret = process.env.BLUEJAY_SSO_SECRET || randomBytes(32).toString('base64url');

// ---- 实例管理（按 key 动态增删） ----
const instances = new Map(); // key -> { port, rec }
let nextPort = basePort;
const usedPorts = () => new Set([...instances.values()].map((it) => it.port));
function allocatePort() {
  let port = nextPort;
  const used = usedPorts();
  while (used.has(port)) port += 1;
  nextPort = port + 1;
  return port;
}
function assertKey(key) {
  if (!key || /[\\/]/.test(key) || key === '.' || key === '..') throw new Error('实例名非法：' + key);
}
const startInstance = (user, port) => spawnUser(user, port, {}, [
  '--public-url', 'http://' + entryHost + ':' + entryPort + (auth === 'none' ? '/u/' + user + '/' : '/'),
  '--trusted-host', entryHost + ':' + entryPort,
]);
function startInstanceFor(key) {
  assertKey(key);
  const port = allocatePort();
  const rec = startInstance(key, port);
  // ready=false：实例已 spawn 但端口还没起来，此时登录会撞 502，统一回 503 提示。
  instances.set(key, { port, rec, ready: false });
  rec.child.on('exit', (code, signal) => {
    if (!stopping && instances.get(key)?.rec === rec) {
      console.error('[gateway] 实例退出：' + key + '（code=' + code + (signal ? ' signal=' + signal : '') + '）');
      // 子进程的 stdout/stderr 默认不落盘；退出时把最后的输出打出来，避免“静默失败”。
      const tail = (rec.logs || []).join('').trim();
      if (tail) console.error('[gateway] ' + key + ' 最后输出：\n' + tail.split(/\r?\n/).slice(-8).join('\n'));
    }
  });
  return rec;
}
async function stopInstanceFor(key) {
  const it = instances.get(key);
  if (!it) return;
  instances.delete(key);
  const exited = new Promise((resolve) => it.rec.child.once('exit', resolve));
  stopUser(it.rec);
  await exited;
}

let gw = null; let stopping = false;
async function shutdown() {
  if (stopping) return; stopping = true;
  console.log('\n[gateway] 停止全部实例…');
  for (const it of instances.values()) stopUser(it.rec);
  if (gw) try { await gw.close(); } catch {}
  setTimeout(() => process.exit(process.exitCode ?? 0), 500);
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);

try {
  const useOidc = auth === 'oidc' || auth === 'sso-oidc';
  const pgConn = process.env.BLUEJAY_AUTH_PG_URL;
  let query = null;
  if (auth !== 'none') {
    if (!useOidc && !pgConn) { console.error('[gateway] --auth local 需要 BLUEJAY_AUTH_PG_URL'); process.exit(2); }
    const { createRequire } = await import('node:module');
    const rq = createRequire(import.meta.url);
    let pg; try { pg = rq('pg'); } catch { pg = rq('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }
    if (pgConn) {
      const pool = new pg.Pool({ connectionString: pgConn, max: 4 });
      query = (sql, params) => pool.query(sql, params);
    }
  }

  // 初始 key 列表
  let keys;
  if (autoUsers) {
    if (!query) { console.error('[gateway] 自动模式需要 BLUEJAY_AUTH_PG_URL'); process.exit(2); }
    const res = await query("select coalesce(nullif(sso_sub,''), id::text) as key from accounts where status='active' order by created_at");
    keys = res.rows.map((r) => r.key);
    console.log('[gateway] 自动模式：账号表启用账号 ' + keys.length + ' 个');
  } else {
    keys = userArg;
  }
  const seenHomes = new Map();
  for (const key of keys) {
    const home = resolveDshHome(key).toLowerCase();
    if (seenHomes.has(home)) { console.error('[gateway] 跳过重复 DSH_HOME 的账号：' + key); continue; }
    seenHomes.set(home, key);
    startInstanceFor(key);
  }
  await Promise.all([...instances.values()].map((it) => waitForPort(it.port)));
  for (const it of instances.values()) it.ready = true;

  const routes = new Map([...instances.entries()].map(([key, it]) => [key, { host: '127.0.0.1', port: it.port }]));
  let preHandler;
  if (mgmt) {
    const mgmtUrl = process.env.BLUEJAY_MGMT_PG_URL || pgConn;
    const mgmtToken = process.env.BLUEJAY_MGMT_TOKEN;
    if (!mgmtUrl || !mgmtToken) { console.error('[gateway] --mgmt 需要 BLUEJAY_MGMT_PG_URL 与 BLUEJAY_MGMT_TOKEN'); process.exit(2); }
    const { createRequire: cr } = await import('node:module');
    const rr = cr(import.meta.url);
    let pg2; try { pg2 = rr('pg'); } catch { pg2 = rr('D:/ai program/easywork/apps/control-plane/node_modules/pg'); }
    const mgmtPool = new pg2.Pool({ connectionString: mgmtUrl, max: 4 });
    const mquery = (sql, params) => mgmtPool.query(sql, params);
    const store = createPolicyStore({ query: mquery });
    const assets = createAssetStore({ query: mquery });
    const { open: openSess, parseCookies } = await import('../sso/session.mjs');
    const resolveAccount = async (req) => {
      const session = openSess(parseCookies(req.headers.cookie).bluejay_sid, secret);
      if (auth === 'none' || !session?.sub || !instances.has(session.sub)) return null;
      const result = await mquery("select id from accounts where coalesce(nullif(sso_sub,''),id::text)=$1 and status='active'", [session.sub]);
      return result.rows.length === 1 ? result.rows[0].id : null;
    };
    const pushForAccount = async (accountId, shouldRestart) => {
      const a = await mquery('select id, sso_sub from accounts where id::text=$1', [accountId]);
      const row = a.rows[0];
      if (!row) return { accountId, pushed: false, reason: 'account not found' };
      const key = String(row.sso_sub || row.id);
      if (!instances.has(key)) return { accountId, user: key, pushed: false, reason: 'no instance for user' };
      const home = resolveDshHome(key);
      const eff = await store.resolveEffective(row.id);
      const w = writePolicyFile(home, eff.policy);
      console.log('[policy] push ' + key + ' changed=' + w.changed + ' groups=' + JSON.stringify(w.groups));
      let restart = { restarted: false, skipped: true };
      if (shouldRestart && w.changed) {
        await stopInstanceFor(key);
        if (!stopping) { startInstanceFor(key); await waitForPort(instances.get(key).port); instances.get(key).ready = true; restart = { restarted: true }; }
      }
      return { accountId, user: key, home, ...w, ...restart };
    };
    const pushPolicy = async (req2) => {
      const ids = Array.isArray(req2?.accountIds) && req2.accountIds.length
        ? req2.accountIds
        : (await mquery('select id from accounts order by id')).rows.map((r) => r.id);
      const out = [];
      for (const id of ids) { try { out.push(await pushForAccount(id, req2?.restart === true)); } catch (e) { out.push({ accountId: id, pushed: false, reason: e.message }); } }
      return out;
    };
    const mgmtHandler = createMgmtApi({ store, assets, adminToken: mgmtToken, resolveAccount, pushPolicy });
    const compat = createAdminCompatApi({ store, assets, query: mquery });
    preHandler = async (req, res) => {
      const url = new URL(req.url, 'http://gw');
      if (url.pathname.startsWith('/api/admin/policies')) {
        const authHeader = String(req.headers.authorization || '');
        const m = /^Bearer\s+(.+)$/.exec(authHeader);
        if (!mgmtToken || !m || m[1] !== mgmtToken) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"unauthorized"}'); return true; }
        return compat(req, res, url);
      }
      return mgmtHandler(req, res, url);
    };
  }

  if (auth === 'none') {
    gw = createGateway({ routes, mode: 'path', preHandler });
  } else {
    if (useOidc && (!oidcIssuer || !oidcClientId)) { console.error('[gateway] --auth oidc 需要 --oidc-issuer 与 --oidc-client-id'); process.exit(2); }
    gw = createSsoGateway({
      mode: useOidc ? 'oidc' : 'local',
      secret,
      workspaceEntry: '/workspace-entry',
      brand: 'Bluejay',
      routing: 'path',
      preHandler,
      local: useOidc ? undefined : { query },
      oidc: useOidc ? { issuer: oidcIssuer, clientId: oidcClientId, clientSecret: process.env.BLUEJAY_OIDC_CLIENT_SECRET, redirectUri: 'http://' + entryHost + ':' + entryPort + '/auth/oidc/callback', scope: 'openid profile email' } : undefined,
      resolveInstance: (sub) => {
        const it = instances.get(sub);
        if (!it) {
          // 自动模式下“查不到实例”几乎都是刚建号/刚重启的过渡态，别用 403 误导排查。
          return {
            kind: 'error',
            status: 503,
            message: '账号实例尚未就绪：新账号约 5~20 秒自动开通；若账号已停用，请联系平台管理员',
          };
        }
        if (!it.ready) {
          return { kind: 'error', status: 503, message: '账号实例正在准备中，请 10~30 秒后刷新重试' };
        }
        return { host: '127.0.0.1', port: it.port, authority: entryHost + ':' + entryPort, launchPath: it.rec.launchPath };
      },
      onAudit: (e) => console.log('[audit] ' + JSON.stringify(e)),
    });
  }

  await gw.listen(entryPort, entryHost);
  console.log('[gateway] 统一入口：http://' + entryHost + ':' + entryPort + '/' + (auth === 'none' ? '' : '（需登录）'));
  console.log('[gateway] 已启动实例 ' + instances.size + ' 个：' + [...instances.keys()].join(', '));
  if (auth === 'none') for (const key of instances.keys()) console.log('  - /u/' + key + '/');

  if (autoUsers) {
    const reconcile = async () => {
      if (stopping || !query) return;
      try {
        const res = await query("select coalesce(nullif(sso_sub,''), id::text) as key from accounts where status='active' order by created_at");
        const active = new Set(res.rows.map((r) => r.key));
        for (const key of active) {
          if (instances.has(key)) continue;
          try {
            startInstanceFor(key);
            await waitForPort(instances.get(key).port);
            instances.get(key).ready = true;
            console.log('[gateway] 新账号已就绪：' + key);
          } catch (e) {
            console.error('[gateway] 启动实例失败 ' + key + '：' + e.message);
          }
        }
        for (const key of [...instances.keys()]) {
          if (active.has(key)) continue;
          await stopInstanceFor(key);
          console.log('[gateway] 账号停用，实例已收：' + key);
        }
      } catch (e) {
        console.error('[gateway] 对账失败：' + e.message);
      }
    };
    const reconcileMs = Number(process.env.BLUEJAY_RECONCILE_MS || 5000);
    setInterval(() => { void reconcile(); }, reconcileMs);
    console.log('[gateway] 自动模式：每 ' + Math.round(reconcileMs / 1000) + ' 秒按账号表对账。');
  }
  console.log('[gateway] Ctrl+C 停止。');
} catch (e) {
  console.error('[gateway] 启动失败：' + e.message);
  process.exitCode = 1;
  shutdown();
}
setInterval(() => {}, 1 << 30);
