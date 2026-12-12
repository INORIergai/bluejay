/**
 * Bluejay on DSH — profile patch generator (step-1, read-only conversation).
 *
 * 目标（对应 AGENTS.md 红线与本次迁移决策）：
 *   1. 零外链：遥测 / 账号 / 远程访问 / 插件市场 / 推荐 全部 disabled；
 *   2. 工具面收敛：只读阶段所有工具 disabled，模型只能对话，不产生任何副作用；
 *   3. 模型走内网网关：apiKeyEnv 引用凭证，明文不进配置文件；
 *   4. 品牌：禁用 DSH 官方品牌行（ui-brand-official），由 Bluejay 品牌插件占位
 *      （brand-plugin/，需构建安装；未装时侧栏回退到通用占位）。
 *
 * patch 语义为「整行替换 config」：带 config 的行必须写全 name 与 config。
 * 行 id 取自 dsh 0.2.2-rc.5 真实 dump 输出。
 */

/** 能力分组 → DSH patch 行 id（取 dsh 0.2.2-rc.5 web profile 真实 dump）。 */
export const DSH_TOOL_GROUPS = {
  fs: ['tool-fs'],
  fs_search: ['tool-fs-search'],
  pwsh: ['tool-pwsh'],
  bash: ['tool-bash'],
  web: ['tool-web'],
  todo: ['tool-todo'],
  ask_user: ['tool-ask-user'],
  present: ['present', 'tool-present'],
  skill: ['tool-skill'],
  subagent: ['tool-subagent', 'tool-subagent-control', 'tool-subagent-fork', 'tool-agent-team'],
  workflow: ['tool-workflow'],
  schedule: ['schedule', 'tool-schedule'],
  goal: ['tool-goal'],
  jobs: ['tool-jobs'],
  working_directory: ['tool-working-directory'],
  office: ['office-kit', 'workspace-dependencies', 'skill-office'],
  // 注意：plugin-manager 本体必须保留（agent-preset 装配依赖它），只禁用其模型可见工具。
  plugin_manager: ['tool-plugin-manager'],
};

/** 无论白名单如何都永久禁用（出站网络 / 插件安装 / 遥测会破坏内网红线）。 */
export const PERMANENTLY_DENIED_GROUPS = ['web', 'plugin_manager'];

/** step-1 只读阶段：空 = 全部禁用。 */
export const STEP1_ALLOWED_GROUPS = [];

/**
 * 由托管策略推导放行的工具分组（运行时下发用）。
 * 默认只读；策略显式允许才放开，且 web / plugin_manager 永久禁止。
 *   cli.allowShell=false        → 不放行 pwsh/bash
 *   workspace.requireOutputDir  → 不影响分组（由沙箱层执行）
 *   tools.* 自定义           → 若含数组 allowedGroups，按白名单直接采用
 */
export function policyToolGroups(policy) {
  if (!policy || typeof policy !== 'object') return STEP1_ALLOWED_GROUPS;
  if (Array.isArray(policy.tools?.allowedGroups)) return policy.tools.allowedGroups.filter((g) => !PERMANENTLY_DENIED_GROUPS.includes(g));
  const groups = [];
  const allowShell = policy.cli?.allowShell;
  if (allowShell === true) groups.push('pwsh');
  if (policy.workspace?.allowFileTools === true) groups.push('fs', 'fs_search');
  return groups.filter((g) => !PERMANENTLY_DENIED_GROUPS.includes(g));
}

/**
 * 零外链：必须显式关闭的非工具行。
 * config 为整行替换，故带 config 的行写全。
 */
export const ZERO_EGRESS_ROWS = [
  // 注意：remote-access(dsh-api-remote-access) 是 Gateway 依赖的本地访问控制服务，
  // 非出站外链，禁用会导致 session/workspace controller 不激活，故不在此列。
  { id: 'otel', name: '@deepseek-ai/dsh-otel' },
  { id: 'session-telemetry-otel', name: '@deepseek-ai/dsh-session-telemetry-otel', config: '    mode: DISABLED' },
  { id: 'deepseek-account', name: '@deepseek-ai/dsh-deepseek-account' },
  { id: 'llm-deepseek-account', name: '@deepseek-ai/dsh-llm-deepseek-account' },
  { id: 'desktop-product-telemetry', name: '@deepseek-ai/dsh-host-product-telemetry-otel' },
  { id: 'product-analytics', name: '@deepseek-ai/dsh-client-product-analytics' },
  // 品牌：交给 Bluejay 品牌插件占位，禁用 DSH 官方品牌（含深海鱼回退）
  { id: 'ui-brand-official', name: '@deepseek-ai/dsh-client-ui-brand-official' },
  // 插件市场 / 推荐（潜在外链）
  { id: 'plugin-market', name: '@deepseek-ai/dsh-plugin-market' },
  { id: 'plugin-market-index', name: '@deepseek-ai/dsh-plugin-market-index' },
  { id: 'plugin-recommendations', name: '@deepseek-ai/dsh-plugin-recommendations' },
  { id: 'creation-recommendations', name: '@deepseek-ai/dsh-creation-recommendations' },
  { id: 'personalized-recommendations', name: '@deepseek-ai/dsh-personalized-recommendations' },
];

function q(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

/**
 * 生成 profile patch YAML 文本。
 * @param {{baseUrl:string, model:string, apiKeyEnv:string, allowedGroups?:string[], contextWindow?:number,
 *          sandboxRoots?:string[], sandboxMode?:string, workspaceRoot?:string}} input
 *
 * sandboxRoots / workspaceRoot 只在「本机宿主」形态使用：把员工授权的目录写进
 * sandbox-policy 的 additionalWritableRoots（可写根），并把 workspaceRoot 固定为授权目录，
 * 从而让沙箱拒绝写到授权目录之外。
 */
export function buildBluejayPatch(input) {
  const allowed = new Set((input.allowedGroups ?? STEP1_ALLOWED_GROUPS).filter((g) => !PERMANENTLY_DENIED_GROUPS.includes(g)));
  const L = [];
  L.push('# 由 apps/bluejay-dsh/src/profile.mjs 生成，请勿手改。');
  L.push('# patch 语义为整行替换：带 config 的行必须写全 name 与 config。');
  L.push('');
  L.push('# ---- 零外链 ----');
  for (const row of ZERO_EGRESS_ROWS) {
    L.push('- id: ' + row.id);
    L.push("  name: '" + row.name + "'");
    L.push('  disabled: true');
    if (row.config) { L.push('  config:'); L.push(row.config); }
  }
  L.push('');
  L.push('# ---- 工具面：白名单外一律禁用 ----');
  for (const [group, ids] of Object.entries(DSH_TOOL_GROUPS)) {
    const on = allowed.has(group);
    for (const id of ids) { L.push('- id: ' + id); L.push('  disabled: ' + (on ? 'false' : 'true')); }
  }
  if (input.sandboxRoots && input.sandboxRoots.length) {
    L.push('');
    L.push('# ---- 本机宿主：授权目录 = 可写根（sandbox-policy 整行替换）----');
    L.push('- id: sandbox-policy');
    L.push("  name: '@deepseek-ai/dsh-sandbox-policy'");
    L.push('  config:');
    L.push('    mode: ' + (input.sandboxMode ?? 'workspace-write'));
    if (input.workspaceRoot) L.push('    workspaceRoot: ' + q(input.workspaceRoot));
    L.push('    additionalWritableRoots:');
    for (const r of input.sandboxRoots) L.push('      - ' + q(r));
  }

  L.push('');
  L.push('# ---- 模型路由：内网网关，凭证走环境变量 ----');
  L.push('- id: agent-default-model');
  L.push("  name: '@deepseek-ai/dsh-agent-default-model'");
  L.push('  config:');
  L.push('    provider: intranet');
  L.push('    model: ' + q(input.model));
  L.push('- id: llm-pi-ai');
  L.push("  name: '@deepseek-ai/dsh-llm-pi-ai'");
  L.push('  config:');
  L.push('    providers:');
  L.push('      intranet:');
  L.push('        displayName: 内网模型网关');
  L.push('        apiKeyEnv: ' + q(input.apiKeyEnv));
  L.push('        api: openai-completions');
  L.push('        baseURL: ' + q(input.baseUrl));
  L.push('        compat:');
  L.push('          thinkingFormat: deepseek');
  L.push('        models:');
  L.push('          - id: ' + q(input.model));
  L.push('            name: ' + q(input.model));
  L.push('            contextWindow: ' + (input.contextWindow ?? 128000));
  if (input.insertBrand) {
    L.push('');
    L.push('# ---- Bluejay 品牌插件（已构建并装进 profile node_modules）----');
    L.push('- insert:');
    L.push('    - id: ui-brand-bluejay');
    L.push("      name: '@bluejay/brand'");
  }
  L.push('');
  return L.join('\n');
}

/** 内网地址判定：RFC1918 / localhost / .internal 之外一律视为越界。 */
export function findExternalHosts(text) {
  const hosts = new Set();
  const re = /https?:\/\/([a-zA-Z0-9.-]+)(?::\d+)?/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const host = m[1];
    const internal =
      host === 'localhost' || host === '127.0.0.1' ||
      /^10\.\d+\.\d+\.\d+$/.test(host) ||
      /^192\.168\.\d+\.\d+$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host) ||
      host.endsWith('.internal');
    if (!internal) hosts.add(host);
  }
  return [...hosts];
}
