# 本机宿主（Local Host）MVP 方案 · 2026-12-12

> 背景：目标岗位需要**程序自动读本机文件**与**跑本机命令/本地工具**（形态②③），
> 服务端宿主做不到。决策：**把 DSH 宿主下沉到员工 PC**，治理仍留在中心。
> 本文记录已验证事实、两个真实阻塞点、目录授权模型与分阶段落地计划。

---

## 1. 边界（不变的红线）

- **零外链不变**：宿主只连内网模型网关与中心网关，出站白名单沿用现有判定（RFC1918 / localhost / .internal）。
- **web / plugin_manager 永久禁用**：即使宿主在本机，也不放开浏览器与插件市场。
- **审计 append-only 不变**：本机动作要能回传中心（或写入中心可查的库），不得只留在员工机器上。
- **不引入“客户端自守”**：策略由中心下发，宿主只执行；不接受“员工自己改配置”作为常态。

---

## 2. 架构

```
员工 PC（内网）                         中心（内网）
┌─────────────────────────┐            ┌──────────────────────────┐
│ 宿主进程（node + DSH）   │  策略下发   │ 网关 :18999              │
│  - DSH 实例（本机 127.0.0.1）│◄────────│  - SSO / 会话 / 入口     │
│  - tool-fs（本机路径）    │  审计上报   │  - policy/push           │
│  - tool-pwsh（沙箱）      │───────────►│  - audit（PG，append-only）│
│  - sandbox（ACL/白名单）  │            │ 管理端（admin-web）       │
│ 浏览器 / 壳（可选托盘）    │            └──────────────────────────┘
└─────────────────────────┘
```

- 员工侧“客户端” = **本机宿主 + 浏览器**（可选套一层 Electron/Tauri 壳获得托盘/自启/原生目录选择器）。
- 中心不再托管员工 DSH 实例（或只托管“无本机能力”的岗位，两种形态并存）。

---

## 3. 已验证 / 未验证（2026-12-12 实测）

**已通过**：本机文件读取。
`scripts/e2e-local-tools.mjs` → `ok:true`，`fileRead:true`：
真实读取 `D:\ai program\easywork\tmp\upload-sample.txt`，模型在末段 JSON 里回出 `{"file":"ML-1212-UPLOAD-OK"}`，
全程 6 个 tool 事件，web/plugin_manager 仍禁用。

**已通过（Web 宿主形态，2026-12-12 决定性验证）**：本机命令执行。
在 `http://127.0.0.1:19099` 的真实宿主界面里提交任务，12 秒完成，模型输出：

```
文件标记串：ML-1212-UPLOAD-OK
Shell stdout：LOCAL-SHELL-OK
{"file":"ML-1212-UPLOAD-OK","shell":"LOCAL-SHELL-OK"}
```

即 **② 读本机文件 + ③ 跑本机命令在“本机宿主 + 浏览器 UI”形态下都成立**，且全程未出现审批弹窗。

**SDK 形态的限制（验收脚本要注意）**：同一任务用 `scripts/e2e-local-tools.mjs`（无头 SDK 通道）跑时，
`tool-pwsh` 返回 `SANDBOX_PREPARATION_FAILED`（Windows ACL 授权 Win32 5）与
`SANDBOX_ESCALATION_UNAVAILABLE`（无审批通道）。也就是说：SDK 通道没有 UI 的确认链路，
**本机能力验收必须走 Web 宿主，或给 SDK 通道补一个确认实现**。

**验证手法（可复用）**：宿主启动时把 stdout 重定向到日志文件，再用一个本地跳转服务读取日志里的
`?token=` URL 并 302 过去，浏览器即可进入界面，token 不出现在任何命令或文档里。

---

## 4. 目录授权模型（替代旧审批，不是恢复审批）

目标：员工第一次使用时，“允许 AI 读/写哪些本机目录”由员工本人明确授予，之后不再逐步打断。

> 实现状态：**已完成**（`bin/local-host.mjs`，见 §6 P0）。以下为落地后的实际语义。

| 项 | 设计 |
| --- | --- |
| 授权时机 | 宿主首次启动弹 **Windows 原生目录选择器**（PowerShell FolderBrowserDialog）；也可 `--grant` 静默授权 |
| 授权粒度 | **目录白名单**（可多选），默认空 = 只能读会话临时目录 |
| 存储 | 本机 `DSH_HOME/bluejay/grants.json`（只存路径与时间，不存内容），同时上报中心审计 |
| 生效 | 宿主把白名单写进 profile（`fs`/sandbox 允许根），非白名单路径直接拒绝并写审计 |
| 变更 | 员工可在宿主托盘菜单里查看/撤销；撤销即时生效 |
| 中心可见 | 管理端审计里能看到“某员工授权了哪些目录、读过哪些文件”（路径级，不含内容） |

**为什么不用弹窗审批**：审批链已下线，且“每次读文件都弹一次”会把体验打回石器时代；
目录级一次性授权 + 路径审计，是内网场景下更实际的折中。

---

## 5. 策略与审计流（复用现有实现）

- 策略：沿用 `policy/store.mjs` + `writePolicyFile`，宿主启动时加载 `cordis.patch.yml`；
  下发走 `/mgmt/push`（`restart:true` 兜底）。
- 审计：复用 `audit-plugin/`，宿主把事件写中心 PG（`BLUEJAY_AUDIT_PG_*` 指向中心库）或经网关上报。
- 工具面：`policyToolGroups()` 已支持 `tools.allowedGroups`/`cli.allowShell`/`workspace.allowFileTools`，
  宿主只需注入“本机版策略”：`fs`+`fs_search`+`pwsh` 放开，`web`/`plugin_manager` 永远禁。

---

## 6. 分阶段落地

### P0（1~2 天，可验收）

**已完成（2026-12-12）**：

1. ✅ `bin/local-host.mjs`：本机宿主启动器，只绑 `127.0.0.1`；
   - 首次运行弹 **Windows 原生目录选择器**（PowerShell FolderBrowserDialog，不需要 Electron）；
   - 授权写入 `<DSH_HOME>/bluejay/grants.json`（只存路径与时间）；
   - 支持 `--grant <目录>`（安装器/静默）、`--grants`（查看）、`--revoke <目录>`（撤销）；
   - 授权目录注入 `sandbox-policy.additionalWritableRoots`，`workspaceRoot` = 第一个授权目录。
2. ✅ `scripts/start-local-host.ps1`：一键启动（从仓库根 `.env` 取模型密钥，支持 `-Grant`/`-ListGrants`/`-Revoke`/`-Port`/`-SandboxMode`）。
3. ✅ **白名单生效已实测**（`127.0.0.1:19090` 真实宿主）：
   授权目录内写 `grant-ok.txt` → 成功（文件落盘、内容一致）；
   越界写 `C:/grant-bad.txt` → **被沙箱拒绝，文件根本不存在**；模型自报 `{"inside":"写入成功","outside":"写入失败"}`。

**尚未完成**：
3. `scripts/e2e-local-tools.mjs` 的 `shellRan` 变 true —— **已手动验证成立**，脚本侧还需补确认通道（见 §3）；
4. 审计：本机 20 次动作能在中心 PG 查到。

### P1（3~5 天）
0. （可选）**读权限收窄**：写 guard 插件把 `tool-fs` 的读取也限制在授权目录（见 §6.1）；
1. 壳/托盘（Electron 或 Tauri）加载本机地址；开机自启、单实例锁、退出确认、休眠唤醒；
2. 目录授权 UI（首次运行 + 托盘撤销）；
3. 安装包与内网分发（复用 control-plane OTA 的产物/清单机制，或自建内网分发目录）。

### P2（后续）
1. 策略热更新（宿主侧不重启生效）；
2. 版本升级与回滚；宿主自检上报（心跳、版本、授权目录）；
3. 与网关的“双形态”路由：有本机能力的岗位走本机宿主，其余走服务端实例。

---

## 6.1 已知限制（2026-12-12 实测）

1. **白名单只管“写”，不管“读”**：`dsh-sandbox-local` 的 `readOnly` 是 `["/"]`，即**全盘可读**；
   授权的 `additionalWritableRoots` 只约束写入。若要“读也只能读授权目录”，需要额外写一个 guard 插件
   （拦截 `tool-fs` 的 path 参数），内核没有现成开关。
2. **无头 SDK 通道没有确认链路**：`tool-pwsh` 在 SDK 形态会报
   `SANDBOX_PREPARATION_FAILED` / `SANDBOX_ESCALATION_UNAVAILABLE`；本机能力验收必须走 Web 宿主形态。
3. **进程常驻**：宿主是常驻进程，用临时终端开（如本次验证的后台任务）会在 1 小时后被回收；
   生产必须做成系统服务/托盘常驻，并处理休眠唤醒、单实例锁、退出确认。

## 7. 风险清单

| 风险 | 说明 | 处置 |
| --- | --- | --- |
| 本机命令 = RCE 面 | 放开 `tool-pwsh` 等于给模型命令执行 | 沙箱 + 目录白名单 + 命令审计；**禁止默认 danger-full-access** |
| 目录授权被员工滥用 | 员工把整个盘授权出去 | 上限：只允许用户目录与映射盘；系统目录与 `C:\Windows` 拒绝 |
| 审计断链 | 宿主离线时事件丢 | 本地 spool + 重连补传；断链超阈值中心告警 |
| 双形态不一致 | 服务端实例与宿主行为不同 | 用同一份策略与同一版 profile patch；管理端按“形态”打标 |
| 升级不可控 | 员工机器版本漂移 | 宿主启动自检版本，低于基线提示升级（不强制热更） |

---

## 8. 与现有代码的映射

| 现有 | 复用方式 |
| --- | --- |
| `bin/bluejay.mjs` | 本机宿主直接复用（`--user`/`--port`/`--no-open` + `BLUEJAY_POLICY_JSON`） |
| `src/profile.mjs` | `buildBluejayPatch` 支持 `allowedGroups`；新增“本机宿主默认组”常量 |
| `policy/push.mjs`、`policy/store.mjs` | 策略下发不变 |
| `audit-plugin/` | 宿主审计落中心库 |
| `scripts/e2e-local-tools.mjs` | 本机能力回归（②③ 的验收脚本） |
