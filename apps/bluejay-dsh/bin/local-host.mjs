#!/usr/bin/env node
/**
 * Bluejay 本机宿主（Local Host）：把 DSH 实例跑在员工自己的机器上，
 * 以获得「读本机文件」与「跑本机命令」能力（形态②③），治理仍在中心。
 *
 * 目录授权模型（2026-12-12 决策）：**员工首次使用选目录，白名单生效**
 *   - 授权目录写入 <DSH_HOME>/bluejay/grants.json（只存路径与时间）；
 *   - 授权目录 = 沙箱可写根（sandbox additionalWritableRoots），工作区根 = 第一个授权目录；
 *   - 授权目录之外写入由沙箱拒绝；撤销即时生效（重启宿主）。
 *
 * 用法：
 *   node bin/local-host.mjs                         # 首次运行会弹出原生目录选择器
 *   node bin/local-host.mjs --grant "D:\资料"       # 非交互授权（安装器/脚本用）
 *   node bin/local-host.mjs --grants                # 查看已授权目录
 *   node bin/local-host.mjs --revoke "D:\资料"      # 撤销授权
 *   node bin/local-host.mjs --port 19090 --no-open
 *
 * 只绑 127.0.0.1（不出网）；模型密钥与控制面密钥仍从环境变量注入。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(HERE, '..');
const LAUNCHER = resolve(HERE, 'bluejay.mjs');

function parseArgs(argv) {
  const out = { grants: [], port: 19090, host: '127.0.0.1', user: 'local-host', open: true, list: false, revoke: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--grant') out.grants.push(String(argv[++i] ?? ''));
    else if (a === '--revoke') out.revoke.push(String(argv[++i] ?? ''));
    else if (a === '--grants' || a === '--list-grants') out.list = true;
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--host') out.host = argv[++i];
    else if (a === '--user') out.user = argv[++i];
    else if (a === '--no-open') out.open = false;
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));

const DSH_HOME = process.env.BLUEJAY_DSH_HOME
  || join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Bluejay', 'dsh-home', args.user);
const GRANTS_DIR = join(DSH_HOME, 'bluejay');
const GRANTS_FILE = join(GRANTS_DIR, 'grants.json');

function readGrants() {
  if (!existsSync(GRANTS_FILE)) return { version: 1, directories: [] };
  try {
    const g = JSON.parse(readFileSync(GRANTS_FILE, 'utf8'));
    return { version: 1, directories: Array.isArray(g.directories) ? g.directories : [] };
  } catch {
    return { version: 1, directories: [] };
  }
}
function writeGrants(g) {
  mkdirSync(GRANTS_DIR, { recursive: true });
  writeFileSync(GRANTS_FILE, JSON.stringify(g, null, 2));
}
function addGrant(dir) {
  const abs = resolve(dir);
  const g = readGrants();
  if (g.directories.some((d) => d.path.toLowerCase() === abs.toLowerCase())) return { added: false, abs };
  g.directories.push({ path: abs, grantedAt: new Date().toISOString() });
  writeGrants(g);
  return { added: true, abs };
}
function removeGrant(dir) {
  const abs = resolve(dir);
  const g = readGrants();
  const before = g.directories.length;
  g.directories = g.directories.filter((d) => d.path.toLowerCase() !== abs.toLowerCase());
  writeGrants(g);
  return { removed: before !== g.directories.length, abs };
}

/** 原生目录选择器（Windows，无需 Electron）；取消返回 null。 */
function pickDirectoryNative() {
  if (process.platform !== 'win32') return null;
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$d.Description = '选择允许 Bluejay 读写的本机目录（可反复运行以追加多个）'",
    '$d.ShowNewFolderButton = $true',
    'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $d.SelectedPath } else { "" }',
  ].join('; ');
  const r = spawnSync('pwsh', ['-NoProfile', '-STA', '-Command', script], { encoding: 'utf8', windowsHide: false });
  const picked = (r.stdout || '').trim();
  return picked && existsSync(picked) ? picked : null;
}

if (args.list) {
  const g = readGrants();
  console.log(JSON.stringify({ grantsFile: GRANTS_FILE, directories: g.directories }, null, 2));
  process.exit(0);
}
for (const dir of args.revoke) {
  const r = removeGrant(dir);
  console.log('[local-host] 已撤销：' + r.abs + (r.removed ? '' : '（原本未授权）'));
}
for (const dir of args.grants) {
  if (!dir) continue;
  if (!existsSync(dir)) { console.error('[local-host] 目录不存在，跳过：' + dir); continue; }
  const r = addGrant(dir);
  console.log('[local-host] ' + (r.added ? '已授权' : '已存在授权') + '：' + r.abs);
}

let grants = readGrants();
if (grants.directories.length === 0) {
  console.log('[local-host] 尚未授权任何目录，正在打开本机目录选择器…');
  const picked = pickDirectoryNative();
  if (picked) {
    addGrant(picked);
    grants = readGrants();
    console.log('[local-host] 已授权：' + resolve(picked));
  } else {
    console.error('[local-host] 未选择目录。可稍后运行： node bin/local-host.mjs --grant "<目录>"');
    process.exit(2);
  }
}

const roots = grants.directories.map((d) => d.path);
const workspaceRoot = roots[0];

const policy = {
  tools: { allowedGroups: ['fs', 'fs_search', 'pwsh'] },
  workspace: { allowFileTools: true },
  cli: { allowShell: true },
};

const env = {
  ...process.env,
  BLUEJAY_POLICY_JSON: JSON.stringify(policy),
  BLUEJAY_SANDBOX_ROOTS: JSON.stringify(roots),
  BLUEJAY_WORKSPACE_ROOT: workspaceRoot,
  BLUEJAY_SANDBOX_MODE: process.env.BLUEJAY_SANDBOX_MODE || 'workspace-write',
};

const child = spawn(process.execPath, [
  LAUNCHER,
  '--user', args.user,
  '--port', String(args.port),
  '--host', args.host,
  '--no-open',
], { cwd: workspaceRoot, env, stdio: 'inherit' });

console.log('[local-host] 授权目录（可写根）：' + roots.join(' , '));
console.log('[local-host] 工作区根：' + workspaceRoot + '；仅监听 ' + args.host + ':' + args.port);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
