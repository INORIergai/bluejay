#!/usr/bin/env node
/**
 * Bluejay on DSH — 每用户启动器（多用户形态 A：每用户独立进程 + 独立 DSH_HOME）。
 *
 * 用法:
 *   node bin/bluejay.mjs [--user <id>] [--port <n>] [--host <h>] [--no-open] [--dump-config]
 *
 * - 材料化 profiles/bluejay（bundles = dsh-base + dsh-web-app）
 * - 由 src/profile.mjs 生成零外链/只读/内网模型 overlay
 * - 以 DSH_CLIENT_BUILD_PROFILE=bluejay / DSH_CLIENT_TITLE=Bluejay 启动
 * - 凭证经 INTRANET_LLM_API_KEY 注入子进程环境，不落配置文件
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveDshBin, resolveDshHome, llmDefaults, brandEnv, APP_ROOT } from '../src/config.mjs';
import { buildBluejayPatch, policyToolGroups } from '../src/profile.mjs';

function parseArgs(argv) {
  const out = { passthrough: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--user') out.user = argv[++i];
    else if (a === '--dump-config') out.dump = true;
    else out.passthrough.push(a);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

// 运行时策略：由网关/调度器通过 BLUEJAY_POLICY_JSON 注入（有效策略 JSON），
// 实例据此收敛工具面（例如 cli.allowShell=false → PowerShell/Bash 工具禁用）。
const injectedPolicy = (() => {
  const raw = process.env.BLUEJAY_POLICY_JSON;
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { console.error('[bluejay] BLUEJAY_POLICY_JSON 解析失败，忽略'); return null; }
})();
const DSH_HOME = resolveDshHome(args.user);

// 1) 材料化 profile
const profileDir = join(DSH_HOME, 'profiles', 'bluejay');
mkdirSync(profileDir, { recursive: true });
writeFileSync(join(profileDir, 'package.json'), JSON.stringify({
  name: 'dsh-profile-bluejay', private: true, dependencies: {},
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
}, null, 2));
writeFileSync(join(profileDir, 'cordis.yml'), '# dsh profile root — empty; tree composed from bundles + patches.\n[]\n');
writeFileSync(join(profileDir, 'pnpm-workspace.yaml'), 'packages:\n  - .\nnodeLinker: hoisted\n');
// HMR 监听的用户补丁层：不存在则创建空数组，避免策略下发目标缺失
if (!existsSync(join(profileDir, 'cordis.patch.yml'))) writeFileSync(join(profileDir, 'cordis.patch.yml'), '[]\n');

// 1b) 若 brand 插件已构建，自动装入 profile 并声明插入
let insertBrand = false;
const repoBrand = join(APP_ROOT, 'brand-plugin');
const repoBrandClient = join(repoBrand, 'lib', 'client.js');
if (existsSync(repoBrandClient)) {
  const dest = join(profileDir, 'node_modules', '@bluejay', 'brand');
  mkdirSync(join(dest, 'lib'), { recursive: true });
  cpSync(join(repoBrand, 'package.json'), join(dest, 'package.json'));
  cpSync(join(repoBrand, 'lib', 'index.js'), join(dest, 'lib', 'index.js'));
  cpSync(repoBrandClient, join(dest, 'lib', 'client.js'));
  insertBrand = true;
}

// 2) 生成 overlay
const llm = llmDefaults();
const overlay = join(profileDir, 'bluejay.generated.yml');
const allowedGroups = policyToolGroups(injectedPolicy);
// 本机宿主形态：BLUEJAY_SANDBOX_ROOTS / BLUEJAY_WORKSPACE_ROOT 由 bin/local-host.mjs 注入，
// 用于把员工授权的目录变成沙箱可写根，授权目录之外写入会被拒绝。
const sandboxRoots = (() => {
  const raw = process.env.BLUEJAY_SANDBOX_ROOTS;
  if (!raw) return undefined;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.length > 0) : undefined;
  } catch {
    console.error('[bluejay] BLUEJAY_SANDBOX_ROOTS 解析失败，忽略');
    return undefined;
  }
})();
const workspaceRoot = process.env.BLUEJAY_WORKSPACE_ROOT || undefined;
const sandboxMode = process.env.BLUEJAY_SANDBOX_MODE || undefined;
writeFileSync(overlay, buildBluejayPatch({ ...llm, allowedGroups, insertBrand, sandboxRoots, sandboxMode, workspaceRoot }));

// 3) 环境：品牌 + 零遥测 + 凭证
const env = { ...process.env, DSH_HOME, DSH_TELEMETRY_MODE: 'DISABLED', ...brandEnv() };
if (!args.dump && !env.INTRANET_LLM_API_KEY) {
  console.error('[bluejay] 缺少 INTRANET_LLM_API_KEY：请通过环境变量注入内网网关密钥（不要写进配置文件）。');
  process.exit(2);
}

// 4) 启动
const dshArgs = ['--profile', 'bluejay', '--patch', overlay];
// 运行时策略由网关写入 profiles/<name>/cordis.patch.yml（HMR 监听该文件，无需额外 --patch）
if (args.dump) dshArgs.push('--dump-config');
else dshArgs.push(...args.passthrough);
const child = spawn(process.execPath, [resolveDshBin(), ...dshArgs], { env, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
