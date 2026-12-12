// 本机宿主能力 e2e：在同一台机器上验证「读本机文件」与「跑本机命令」是否真的走通。
//
//   A. 文件工具（tool-fs）能读到本机路径下的文件内容
//   B. shell 工具（tool-pwsh）能在本机执行命令
//   C. 全过程仍然零外链（web / plugin_manager 保持禁用）
//
// 用法：INTRANET_LLM_API_KEY=<内网网关密钥> node scripts/e2e-local-tools.mjs [--file <绝对路径>]
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { resolveDshBin, llmDefaults, APP_ROOT } from '../src/config.mjs';
import { ZERO_EGRESS_ROWS, DSH_TOOL_GROUPS, PERMANENTLY_DENIED_GROUPS } from '../src/profile.mjs';

const PROBE = resolve(APP_ROOT, '../../tmp/dsh-probe');
const BIN = resolveDshBin();
const HOME = process.env.BLUEJAY_E2E_HOME || resolve(PROBE, '.dsh-local-home');
mkdirSync(HOME, { recursive: true });
const key = process.env.INTRANET_LLM_API_KEY;
if (!key) { console.error('缺少 INTRANET_LLM_API_KEY'); process.exit(2); }

const argv = process.argv.slice(2);
const fileArgIdx = argv.indexOf('--file');
const TARGET = fileArgIdx >= 0 ? argv[fileArgIdx + 1] : resolve(APP_ROOT, '../../tmp/upload-sample.txt');
// 工作区（cwd）可覆盖：沙箱要为其授 ACL，路径带空格/权限不足时会失败（Win32 5）。
const WORKDIR = process.env.BLUEJAY_E2E_CWD || PROBE;
const llm = llmDefaults();

const env = { ...process.env, DSH_HOME: HOME, DSH_TELEMETRY_MODE: 'DISABLED' };
const dump = spawnSync(process.execPath, [BIN, '--profile', 'sdk', '--dump-default-config'], { cwd: PROBE, encoding: 'utf8', maxBuffer: 64 << 20, env });
if (dump.status !== 0) { console.error('dump 失败', (dump.stderr || '').slice(-400)); process.exit(1); }
const ids = [...dump.stdout.matchAll(/^- id: (.+)$/gm)].map((m) => m[1].trim());

// 本机宿主：只放开 fs / fs_search / pwsh，其余工具仍全禁，web 与 plugin_manager 永久禁。
const LOCAL_GROUPS = ['fs', 'fs_search', 'pwsh'];
const q = (v) => "'" + String(v).replace(/'/g, "''") + "'";
const L = ['# 本机宿主 e2e overlay（动态生成）'];
for (const row of ZERO_EGRESS_ROWS) {
  if (!ids.includes(row.id)) continue;
  L.push('- id: ' + row.id, "  name: '" + row.name + "'", '  disabled: true');
  if (row.config) L.push('  config:', row.config);
}
const allowedIds = new Set();
for (const g of LOCAL_GROUPS) for (const id of DSH_TOOL_GROUPS[g] ?? []) allowedIds.add(id);
for (const [group, rowIds] of Object.entries(DSH_TOOL_GROUPS)) {
  if (PERMANENTLY_DENIED_GROUPS.includes(group)) continue;
  for (const id of rowIds) {
    if (!ids.includes(id)) continue;
    L.push('- id: ' + id, '  disabled: ' + (allowedIds.has(id) ? 'false' : 'true'));
  }
}
L.push('- id: agent-default-model', "  name: '@deepseek-ai/dsh-agent-default-model'", '  config:', '    provider: intranet', '    model: ' + q(llm.model));
L.push('- id: llm-pi-ai', "  name: '@deepseek-ai/dsh-llm-pi-ai'", '  config:', '    providers:', '      intranet:', '        displayName: 内网模型网关', '        apiKeyEnv: ' + q('INTRANET_LLM_API_KEY'), '        api: openai-completions', '        baseURL: ' + q(llm.baseUrl), '        compat:', '          thinkingFormat: deepseek', '        models:', '          - id: ' + q(llm.model), '            name: ' + q(llm.model), '            contextWindow: 128000');
const overlay = resolve(PROBE, 'bluejay-local-tools.overlay.yml');
writeFileSync(overlay, L.join('\n'));

const child = spawn(process.execPath, [BIN, '--profile', 'sdk', '--patch', overlay], {
  cwd: WORKDIR,
  env: { ...env, INTRANET_LLM_API_KEY: key },
  stdio: ['pipe', 'pipe', 'pipe'],
});
const events = []; let resolveIdle; const waitP = new Promise((r) => (resolveIdle = r));
let nextId = 1; const pending = new Map(); const stderr = [];
child.stderr.on('data', (x) => stderr.push(x.toString()));
const rl = createInterface({ input: child.stdout });
rl.on('line', (l) => {
  const t = l.trim(); if (!t.startsWith('{')) return; let m;
  try { m = JSON.parse(t); } catch { return; }
  if (m.id !== undefined && m.method === undefined) { const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); } return; }
  if (m.method && m.id !== undefined) { send({ jsonrpc: '2.0', id: m.id, result: m.method === 'approval/request' ? { outcome: 'approved' } : { cancelled: true } }); return; }
  if (m.method) { events.push(m); if (m.method === 'session.status' && m.params?.status === 'idle') resolveIdle?.(); }
});
function send(o) { child.stdin.write(JSON.stringify(o) + '\n'); }
function request(m, p) { const id = nextId++; return new Promise((r) => { pending.set(id, r); send({ jsonrpc: '2.0', id, method: m, params: p }); }); }
const timer = setTimeout(() => { console.error(JSON.stringify({ ok: false, reason: 'TIMEOUT', stderr: stderr.join('').slice(-600) })); child.kill(); process.exit(1); }, 240000);

const prompt = [
  '# 任务',
  '1) 用文件读取工具读取这个本机文件：' + TARGET + '，把文件里的「标记串」原样抄下来；',
  '2) 用 shell 工具执行命令 echo LOCAL-SHELL-OK，把 stdout 原样抄下来；',
  '3) 最后一个代码块只输出一行 JSON：{"file":"<标记串>","shell":"<stdout>"}',
  '',
  '# 边界',
  '只使用我允许的工具；不要编造。读不到就写 null。',
].join('\n');

// approvalRequests: true → 允许宿主为“需要提权的工具动作”发起确认请求（DSH 自身的工具确认，
// 与被下线的旧控制面审批链无关）。harness 在这里统一回 approved。
const init = await request('initialize', { cwd: WORKDIR, provider: 'intranet', model: llm.model, approvalRequests: true, capabilities: { userQuestions: false } });
await request('session/query', { sessionId: 'local-' + Date.now(), contentBlocks: [{ type: 'text', text: prompt }] });
await Promise.race([waitP, new Promise((r) => setTimeout(r, 200000))]);

let reply = '', usage = null, turnEnd = null; const toolEvents = []; const toolErrors = [];
for (const e of events) {
  const ev = e.params?.event; const ty = String(ev?.type ?? e.method);
  if (ty === 'assistant/message') {
    for (const b of (ev?.data?.message?.content ?? [])) if (b?.type === 'text') reply = b.text;
    for (const part of (ev?.data?.stream ?? [])) { const c = part?.chunk ?? part; if (c?.type === 'usage') usage = c.usage; }
  }
  if (ty.indexOf('tool/') === 0) {
    toolEvents.push(ty + (ev?.data?.toolName ? ':' + ev.data.toolName : ''));
    if (ty === 'tool/result') {
      const detail = JSON.stringify(ev?.data?.result ?? ev?.data?.error ?? ev?.data ?? {}).slice(0, 300);
      if (/error|denied|failed|Win32|sandbox/i.test(detail)) toolErrors.push(detail);
    }
  }
  if (ty === 'turn/end') turnEnd = ev?.data?.reason;
}

// 只认模型最后那段 JSON 里的字段，避免把提示词里的字面量当成成功证据。
let parsed = null;
const fenced = /\`\`\`(?:json)?\s*([\s\S]*?)\`\`\`/g;
let m2; while ((m2 = fenced.exec(reply)) !== null) {
  try { const cand = JSON.parse(m2[1].trim()); if (cand && typeof cand === 'object') parsed = cand; } catch { /* 忽略非 JSON 代码块 */ }
}
if (!parsed) {
  const inline = reply.match(/\{[^{}]*"file"[^{}]*\}/);
  if (inline) { try { parsed = JSON.parse(inline[0]); } catch { /* 忽略 */ } }
}
const fileOk = parsed?.file === 'ML-1212-UPLOAD-OK';
const shellOk = parsed?.shell === 'LOCAL-SHELL-OK';
const ok = !init.error && turnEnd?.kind === 'completed' && fileOk && toolEvents.length > 0;
console.log(JSON.stringify({
  ok,
  target: TARGET,
  workdir: WORKDIR,
  initError: init.error || null,
  fileRead: fileOk,
  shellRan: shellOk,
  parsed,
  toolEvents: toolEvents.slice(0, 8),
  toolEventCount: toolEvents.length,
  toolErrors: toolErrors.slice(0, 3),
  replySnippet: reply.slice(-320),
  usage,
  turnEnd,
}, null, 2));
await request('shutdown', {}).catch(() => {});
clearTimeout(timer);
child.kill();
process.exit(ok ? 0 : 1);
