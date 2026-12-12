# 交接文档：Bluejay × DSH 内核（2026-12-12）

> 给接手这个仓库的 GPT / Agent。**请从第 1 节开始，按新项目理解**；旧实现只作为附录备查。
> 仓库 `D:\ai program\easywork` · 分支 `main` · 新内核基线 `b3334f0`；附录 C 为提交前快照。

---

## 0. 结论与发布状态

**Bluejay = DSH 内核 + 我们的插件**。产品跑在自定义 DSH profile 上（一用户一进程一 `DSH_HOME`），
企业能力（SSO / 策略与资产 / 审计 / 管理 API / 品牌）以插件与网关层实现。代码在 **`apps/bluejay-dsh/`**。

**发布状态（已核实）**
| 对象 | 状态 |
| --- | --- |
| DSH 新内核 `apps/bluejay-dsh/` | **尚未发布**：已纳入版本控制，正式员工端选用 DSH Web UI |
| 旧产品（Electron + control-plane） | 历史上发布过：`dist-release/Bluejay-Setup-1.1.0-x64.exe`（2026-12-08） |
| 旧产品标签 | `admin-v1.7.3` / `desktop-v1.7.3`（79571b1） |

即：**你接手的是一个尚未面世的新内核**，不需要为“兼容已发布版本”背负担。

---

## 1. 先认识新项目（从这里开始）

### 1.1 目录地图（`apps/bluejay-dsh/`）

```
apps/bluejay-dsh/
├─ bin/
│  ├─ bluejay.mjs        单用户启动器：材料化 profile → 生成补丁 → 拉起 dsh 进程
│  ├─ supervisor.mjs     多用户编排：每用户一进程/一端口/一 DSH_HOME，统一启停
│  └─ gateway.mjs        统一入口：反向代理 + 可选 SSO + 可选 /mgmt 管理 API
├─ src/
│  ├─ profile.mjs        ★核心：生成 DSH profile 补丁（零外链 / 内网模型 / 工具白名单 / 品牌 / 策略）
│  ├─ config.mjs         路径与参数解析（dsh 可执行、DSH_HOME、网关地址、品牌 env）
│  ├─ proxy.mjs          HTTP + WebSocket 反向代理（支持 resolveRoute/preHandler 钩子）
│  └─ supervisor.mjs     进程编排原语（spawnUser/waitForPort/stopUser）
├─ sso/                  企业登录：oidc.mjs(PKCE+RS256) / local.mjs(scrypt+锁定) / session.mjs(HMAC cookie) / auth.mjs(入口路由)
├─ policy/               策略与资产：store.mjs(三层合并) / assets.mjs(发布与可见性) / mgmtApi.mjs / adminCompat.mjs / push.mjs(下发)
├─ audit-plugin/         审计插件：订阅 session/event → PG，append-only + 篡改拒绝
├─ brand-plugin/         品牌插件：侧栏 Bluejay、标题强制、关首屏弹窗、自动开工作区会话
├─ scripts/              11 个自检脚本（见 §6.2）
└─ docs/                 首屏问题的根因记录
```

### 1.2 五分钟理解“它怎么跑起来”

1. 一个 **profile** 就是 `$DSH_HOME/profiles/<名字>/` 下的四个文件：`package.json`（声明 bundles）、`cordis.yml`（空数组）、`cordis.patch.yml`（用户补丁层）、`pnpm-workspace.yaml`；
2. bundles 固定为 `@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-web-app`，由 `@deepseek-ai/dsh` 自身依赖解析，**profile 不需要本地 node_modules**；
3. `src/profile.mjs` 生成一份补丁 YAML，叠加在 bundles 之上，负责：**零外链 + 内网模型 + 工具白名单 + 品牌插件插入**；
4. `bin/bluejay.mjs` 还会把 `brand-plugin` / 审计插件复制进该 profile 的 `node_modules`，并在启动时加载；
5. 想要多人：`supervisor`/`gateway` 为每个用户开一个独立进程与独立 home。

### 1.3 最小可用验证（镜像思维：先跑再说）

```bash
cd apps/bluejay-dsh
node scripts/verify.mjs                                  # 无需密钥：零外链 + 工具全禁 + 内网模型
INTRANET_LLM_API_KEY=<网关密钥> node bin/bluejay.mjs --user demo --port 8787
# 打开启动日志里的 http://127.0.0.1:8787/?token=... 即可直接输入对话
```

---

## 2. 要做到什么（验收标准）

### 2.1 产品目标

内网私有化、可全公司使用的“AI 员工”平台：员工用自然语言下任务，AI 员工按岗位 SOP 自主干活（读文件、改代码、跑命令、出交付物）；平台侧管人/策略/资产/审计；数据与模型调用不出内网；品牌是 Bluejay。

### 2.2 分阶段验收

**阶段 A：内核跑通（已完成）**
- [x] 单用户：DSH 实例 + 零外链 + 内网模型 + 只读对话
- [x] 真机对话：真实回复、零工具调用、`turnEnd=completed`
- [x] 多用户：一用户一进程一 home
- [x] 统一入口：按用户路由 + WebSocket 转发
- [x] 品牌：侧栏与标题 Bluejay，首屏可直接输入

**阶段 B：企业能力（已完成）**
- [x] SSO：本地口令 + OIDC（PKCE/RS256 真验签）
- [x] 审计：`session/event` 落 PG，append-only + 篡改拒绝
- [x] 策略：三层合并（员工 < 公司默认 < 部门默认，公司 `locked_fields` 最终强制）
- [x] 资产：发布/认证/可见性，唯一活跃版本
- [x] 管理端：`/api/admin/policies*` 契约兼容（前端零改动）
- [x] 策略下发：写 profile 补丁 + 启动加载

**阶段 C：切换（未完成）**
- [x] 客户端选型：DSH Web UI 正式化，不补齐旧端 REST
- [ ] 员工 Web 端试点、回退演练及 Electron 退役审批（§8.1）
- [ ] 旧控制面下线

---

## 3. 建议不做清单（不是硬性禁止）

> 以下是**当前阶段的建议**，目的是防止过度设计与踩红线；如业务确需，可提出理由再评估。

| 建议暂不做 | 理由 | 什么情况下再做 |
| --- | --- | --- |
| 长期记忆（如 mem0） | 强规则岗位易被记忆污染 | 有了明确的记忆治理方案（写入/召回/审计） |
| Temporal 等重型编排 | MVP 用 PG + Redis 足够 | 需要跨天长流程、复杂补偿时 |
| 多 Agent 自由群聊 | 与“受控 SOP”目标冲突 | 有明确协作范式与成本核算 |
| 公有云 / CDN / 外链遥测 | 内网私有化红线（**这条是硬线，不建议松动**） | — |
| LiteLLM 商业目录 | 许可证红线（**硬线**） | — |
| 自建 Dify 画布 | 企业已购 Dify 商用版，重复造轮子 | 确需内嵌编排且 Dify 不可用时 |
| 升级 DSH 0.3 alpha | 破坏性未确认，且新特性含云账号/远程连接 | 0.3 stable 发布后按 §8.3 选择性吸收 |

---

## 4. 架构

```
浏览器 / 桌面端
      │
┌─────▼──────┐
│ bin/gateway.mjs  统一入口（可选 SSO、可选 /mgmt）
└─────┬──────┘
   按会话用户路由
      │
┌─────┴──────────────┬──────────────────┐
▼                    ▼                  ▼
dsh --profile bluejay  …                …
DSH_HOME=/u/alice   /u/bob
      │
 profile 分层：
   dsh-base（模型/工具/会话/沙箱）
   dsh-web-app（浏览器界面）
   bluejay.generated.yml（零外链 + 内网模型 + 工具白名单）
   cordis.patch.yml（策略下发的工具面区块）
   + brand-plugin / audit-plugin（装入 profile node_modules）
```

三条设计约束：**不 fork DSH**（只写补丁与插件）、**零外链**（遥测/账号/远程/市场全禁，`web`+`plugin_manager` 永久禁）、**工具面由策略驱动**（`policyToolGroups()`）。

---

## 5. 已经具备的功能

| # | 能力 | 入口文件 | 关键点 | 自检脚本 | 最后结果 |
| --- | --- | --- | --- | --- | --- |
| 1 | 单用户只读闭环 | `bin/bluejay.mjs` | 零外链 + 内网模型 + 工具全禁 | `verify.mjs` | ok |
| 2 | 多用户编排 | `bin/supervisor.mjs` | 端口分配 + 健康检查 + 统一启停 | `verify-supervisor.mjs` | ok |
| 3 | 真机只读对话 | `scripts/e2e-readonly.mjs` | SDK 协议单轮 | 自带 | ok（约 2.7k tokens，零 tool） |
| 4 | 反向代理 | `src/proxy.mjs` | 路径/子域路由、WS 隧道 | `verify-proxy.mjs` | ok |
| 5 | 企业 SSO | `sso/*` | 本地口令 / OIDC 真验签 / HMAC 会话 | `verify-sso.mjs` | **18/18** |
| 6 | 持久化审计 | `audit-plugin/` | 订阅事件 → PG，append-only | `verify-audit.mjs` | ok（19 行 + UPDATE 被拒） |
| 7 | Bluejay 品牌前端 | `brand-plugin/` | 侧栏/标题/关首屏弹窗/自动开会话 | `verify-firstscreen.mjs` | **6/6 ×2** |
| 8 | 策略与资产 | `policy/store.mjs`、`assets.mjs` | 三层合并 + locked；资产可见性 | `verify-policy.mjs` | **18/18** |
| 9 | 管理端对接 + 注入 | `policy/adminCompat.mjs`、`mgmtApi.mjs` | 扁平↔嵌套、camelCase、sources | `verify-admin-bridge.mjs` | **21/21** |
| 10 | 策略自动下发 | `policy/push.mjs` | 写 `cordis.patch.yml` 受管区块 | `verify-policy-push.mjs` | **18/18** |
| 11 | 预设装配回归 | `src/profile.mjs` | 保 `plugin-manager` 本体，只禁其工具 | `verify-preset.mjs` | ok |
| 12 | 账号自动分配实例 | `bin/gateway.mjs` | 省略 `--users` → 读 `accounts` 启用账号，15s 对账增删 | `verify-auto-provision.mjs` | **15/15** |
| 13 | 统一初始密码 + 自助改密 | `bin/gateway.mjs` / `sso/auth.mjs` / 旧控制面 | 不再下发随机临时口令；入口 `/auth/local/password` | `verify-password-policy.mjs` | **17/17** |

品牌细节：侧栏显示 Bluejay、浏览器标题 Bluejay、首屏弹窗自动关闭、进入即自动开启工作区会话（可直接打字）。

### 5.1 账号与口令（2026-12-12 新增）

**一个人 = 一个实例，由账号表驱动。** 网关不再需要 `--users` 白名单：

```powershell
cd apps/bluejay-dsh
pwsh -File scripts/start-gateway.ps1                 # 自动模式：读 accounts 表，入口 18999，实例自 19000 起
pwsh -File scripts/start-gateway.ps1 -Users 'a@x'    # 调试用：显式白名单
```

- 启动时读一次账号表，运行期每 **5 秒** 对账（`BLUEJAY_RECONCILE_MS` 可调）：新账号自动起实例且**无需重启网关**；`status='disabled'` 的实例自动回收；
- 实例未就绪时入口回 **503「实例尚未就绪」**（不再用 403 误导排查）；
- 实例键 = `coalesce(nullif(sso_sub,''), id::text)`，与 SSO 会话主体同源；
- 子进程退出时把自身最后的输出打到网关日志，避免“实例静默退出”无从排查。

**口令策略：统一初始密码，不再用随机临时口令做限制。**

| 环节 | 行为 |
| --- | --- |
| 管理端新建账号（口令留空） | 使用 `INITIAL_ACCOUNT_PASSWORD`，缺省回退 `SEED_ADMIN_PASSWORD`；响应 `passwordSource:'unified'`，**不回显明文**、不弹一次性口令框 |
| 管理端重置密码 | 同上，回到统一初始密码 |
| 管理员显式填口令 | 仍生效（`passwordSource:'explicit'`）；长度下限由 12 放宽到 **8** |
| 部署未设统一口令 | 才随机生成（`passwordSource:'generated'`）并一次性展示，仅作兜底 |
| 存库 | 只存 scrypt 哈希（`scrypt$16384$8$1$salt$hash`），控制面与网关同一口径，可互相校验 |
| 用户自助改密 | 入口页 `/auth/local/password`（登录态 + 校验当前口令）；管理端右上角钥匙按钮走 `POST /api/auth/password` |

> 改密不会吊销已签发的 JWT（无状态令牌），旧令牌仍在 `JWT_TTL_SECONDS` 内有效。要立即踢下线，改 `JWT_SECRET` 或缩短 TTL。

### 5.2 审核/审批链路下线（2026-12-12）

**决定**：资产发布的人工审核 + 任务审批链一并下线，**管理端与控制面同时移除入口与接口**；账号、策略、
部门配额、通知、OTA、Bug 上报均不受影响。

| 层 | 移除内容 | 现在的行为 |
| --- | --- | --- |
| 管理端 | 导航「资产审核与配额」、`AssetsPage`（审核卡片 + 批准/驳回弹窗）、概览「待审资产」KPI、外壳待审徽标 | 导航改为「部门配额」（`QuotasPage`）；`/#/assets` 重定向到 `/#/quotas`；审核说明以只读提示呈现 |
| 管理端（配置面） | AI 员工「审批模式」、账号「审批人」 | 两处表单项与列已删除；后端字段保留只读，不再参与流程 |
| 控制面 | `GET /api/approvals`、`POST /api/approvals/:id/decide`、`GET /api/admin/assets/reviews`、`POST /api/admin/assets/reviews/:id/decide`、`approvalDecisionSchema`、`reviewDecisionSchema` | 四个接口一律 **410**，错误码 `APPROVALS_RETIRED` / `ASSET_REVIEWS_RETIRED`；配额与账号接口保持 200 |
| 宪章 | §2.2「高风险写操作必须挂起等审批 + `approvals.version` 乐观锁」；§3 交付清单「挂起/恢复审批机」 | 改为 **fail-closed**：高风险动作直接拒绝并写审计，严禁新增审批单或重开审批界面；历史记录只读保留 |

**存量处置（一次性，2026-12-12）**：`approvals` 6 条 `PENDING` → `EXPIRED`（备注“审批链路已下线”）；
`tasks` 6 条 `SUSPENDED_WAITING_APPROVAL` → `CANCELLED`。均未删除，审计可查。

**为什么之前一直没下线**：那次“审批全部取消”只存在于 §6.1 的**未提交改动清单**（`taskEngine.ts`），
随后决策转到 DSH，这批改动被判定丢弃；DSH 侧本来就没有审批，而旧控制面/管理端一直没动，于是“说了去掉但界面还在”。
另有一处结构性原因：`TaskEngine.requestApproval` 早已无调用点（审批挂起是死代码），只有 HTTP 入口和 UI 还活着。

**影响面**：`apps/desktop-client`（Electron，迁移过渡态）的高风险审批卡片将收到 410；由于审批已下线，
其高风险动作按 fail-closed 处理。

> **决策（2026-12-12，用户确认）**：**暂不改动 Electron 的审批界面**，只在本文档记录影响。
> 理由：Electron 已定为迁移过渡态（§8.1 已选方案①，DSH Web UI 为正式员工端），为它改审批 UI 的收益低于维护成本；
> 且审批下线后该动作本来就是“不允许执行”，旧端报错与真实语义一致。
> 重估触发条件：① 需要在旧端试点高风险写入；② 把 Electron 延后退役；③ 业务方要求旧端给出明确文案而非报错。
> 届时的最小改法：旧端隐藏“审批中心/审批卡片”，在提交高风险动作前直接提示“该动作需由管理员调整受管策略”。

**回滚**：还原对应提交即可（四个路由 + `AssetsPage`/`QuotasPage`）；DB 表结构未改，无需迁移；
已作废的审批单不会自动恢复，需重新建单。

**自检**：`node scripts/verify-retired-review.mjs` → 8/8（四个接口 410、配额与账号仍 200、无残留 PENDING/挂起任务）。

---



## 6. 运行、自检与部署

### 6.1 当前环境事实（2026-12-12）

| 组件 | 地址 | 说明 |
| --- | --- | --- |
| 模型网关 `magpie.exe` | `:3425`（全接口） | OpenAI 兼容 `/v1` |
| DSH 实例（Bluejay UI） | `http://127.0.0.1:8787/?token=…` | token 在启动日志 |
| 管理端 | `http://localhost/` | 容器 gateway `:80` |
| 用户统一入口（SSO） | `http://127.0.0.1:18999/login` | 网关自动模式，实例 19000+；改密页 `/auth/local/password` |
| 控制面 | 容器 `agentdesk-control-plane` | 旧 API（任务/策略/审计） |
| 应用库 PG | `127.0.0.1:5433` | agentdesk |
| 自检库 PG | `127.0.0.1:55432` | `bluejay-test-pg`，**勿写业务数据** |

### 6.2 自检命令（建议进 CI）

```bash
cd apps/bluejay-dsh
node scripts/verify.mjs                 # 零外链/工具禁用/内网模型
node scripts/verify-supervisor.mjs      # 多用户编排
node scripts/e2e-readonly.mjs           # 真机只读对话（需密钥）
node scripts/verify-proxy.mjs           # 反向代理 HTTP+WS
node scripts/verify-audit.mjs           # 审计落库（需测试库）
node scripts/verify-sso.mjs             # SSO 18 项（需测试库）
node scripts/verify-policy.mjs          # 策略/资产 18 项（需测试库）
node scripts/verify-admin-bridge.mjs    # 管理端契约 21 项（需测试库）
node scripts/verify-policy-push.mjs     # 策略下发 18 项（需测试库）
node scripts/verify-preset.mjs          # 预设装配回归
INTRANET_LLM_API_KEY=<密钥> node scripts/verify-firstscreen.mjs   # 首屏 6 项，无人值守（CDP 驱动 Edge）
node scripts/verify-password-policy.mjs  # 统一初始密码 + 自助改密 17 项（需控制面运行）
node scripts/verify-auto-provision.mjs  # 新建账号 → 自动起实例 → 直接登录 18999，15 项（需控制面 + 网关自动模式）
node scripts/verify-retired-review.mjs  # 审核/审批下线后 4 个接口应 410、配额与账号仍 200、无残留挂起，8 项
```

后两个脚本从仓库根 `.env` 取 `POSTGRES_PASSWORD` / `JWT_SECRET` / 统一初始密码，不打印任何口令；
`verify-auto-provision.mjs` 也可用 `BLUEJAY_ADMIN_BASE`、`BLUEJAY_ENTRY` 指向别的环境。

测试库密码从容器读取、不要写进仓库：`docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' bluejay-test-pg`。

### 6.3 部署注意

- 生产在 `apps/bluejay-dsh` 执行 `pnpm install`（本机 `C:\Program Files\nodejs\pnpm*` 是破损垫片，需删除或用 `D:\apps\npm-global` 前置 PATH）；
- 修改**旧控制面**源码后必须 `docker compose build control-plane && up -d --force-recreate`，`up` 不会重建镜像；
- dsh 可执行解析顺序：`BLUEJAY_DSH_BIN` → 本包 `node_modules` → `tmp/dsh-probe/node_modules`（开发回退）。

---

## 7. 关键实现注意点（踩过的坑，别重复）

1. **`plugin-manager` 不能整行禁用**：`agent-preset` 装配依赖它，否则 `agent-preset/invalid` → 会话建不起来、输入框不渲染。只禁 `tool-plugin-manager`。
2. **首屏不能打字不是 bug**：无工作区会话时 DSH 把输入框变成工作区选择器（`editor=null`）；真正挡住点击的是首屏「预览版说明」弹窗。
3. **`childNodes: 0` 不等于未挂载**：Lexical 空编辑器本来无子节点；判断可输入必须用真实键盘输入。
4. **验证要用独立页面**：Agent 的 `browser.page()` 会取到“用户正在看的那页”，结论会被污染（用 `browser.newPage(url)`）。
5. **`cordis.patch.yml` 模板是 `[]`**：写入受管区块前要去掉空文档标记，否则 YAML 变两个文档、`dsh` 解析失败。
6. **品牌是构建期固化的**：`DSH_CLIENT_TITLE` 等运行期 env 不生效，必须走客户端 slot 插件（`brand-plugin`）或构建。

---

## 8. 还缺什么

### 8.1 P1 客户端迁移（2026-12-12 已选方案①）

`apps/desktop-client` 依赖 18 类 REST（`/api/tasks`、`/api/market/*`、`/api/approvals`、`/api/plugins`、`/api/ota`…），而 DSH 是会话模型（`session/*`），语义不同。三个选项：
1. **采用：DSH Web UI 为正式客户端**，验收后分批退役桌面端；
2. 保留桌面端，网关补齐 18 类 API 并做语义映射（成本高，`/api/tasks` 与 DSH 会话天然冲突）；
3. 折中：只补登录 + 策略 + 资产 3–4 条，桌面端先做只读对接。

**迁移清单（按业务归组，不是接口一一映射）**。旧端依据：`apps/desktop-client/src`，任务调用集中在 `renderer/src/lib/backend.ts`。新路径相对 `apps/bluejay-dsh`。下表为切换要求，不代表已联调通过。

| 旧端职责（/api 下） | Web 路径或保留方式 | 切换前验证 |
| --- | --- | --- |
| auth/login、auth/me、auth/oidc/* | gateway + sso/auth.mjs，企业入口启用认证 | 登录、刷新、退出；两个账号分别验证 HTTP、WS 和会话归属 |
| client/policy | 启用管理 API 后由 /api/me/policy 提供个人策略 | 同一登录会话读取正确策略；锁定项不可改且显示托管提示；重启后工具与策略一致 |
| market/employees、market/skills | /api/me/assets 仅提供可见资产，不等于岗位已能执行 | 分部门核对可见版本，从选择岗位到启动 SF/DX 初审并交付结果 |
| tasks 创建、列表、详情、messages、stream | DSH 工作区和会话，不合成旧任务 ID | 新建、续聊、流式回复、刷新恢复；旧任务仍由旧端查询 |
| tasks 下的 cancel、elicitation、observe | 分别验收停止、补充输入与观察能力 | 停止后无后续写入；补充输入关联原会话；观察权限独立验证 |
| approvals、client/approver | **已下线（2026-12-12，§5.2）**，不再与 DSH 对齐，也不保留旧审批链 | 旧端审批卡片收到 410；高风险动作 fail-closed；旧端界面暂不改，见 §5.2 决策 |
| connectors、plugins、本机 MCP | 按策略开放内网工具；本机能力暂留旧端 | 核对 OBO、授权路径及输出边界；禁用 web 和 plugin_manager 工具 |
| usage/stats、client/bugs | 审计事件不能替代用量统计或脱敏故障上报 | 核对模型计量与网关记录；故障上报先脱敏，不传业务正文 |
| ota、通知 | 旧端保留 OTA；Web 采用内网服务版本发布，通知单独验收 | 试点验证版本回退、通知可达；管理操作仅在 admin-web |

**切换顺序**

1. 网关联调：隔离测试库中启用认证和管理 API，统一配置 SSO 签名密钥；通过独立浏览器上下文验证两个用户的会话、个人策略与资产。不得把管理凭据下发给员工浏览器。
2. 只读试点：指定员工组使用 Web 入口，保留原入口；未验收的写入和本机操作仍走旧端。记录版本、用例、审计证据及未覆盖项。
3. 回退演练：出现身份串用、策略不一致或审计缺失时停止试点，恢复旧入口。核对在途会话（历史待审单已于 §5.2 作废），不自动重放写操作，不改写审计历史。
4. 退役审批：上表逐项通过或由业务方明确接受差异，旧任务与审批已收尾且历史可查，才申请停发 Electron。另行核对 admin-web 等调用方依赖，再决定旧控制面下线时间。

### 8.2 P1 策略热生效未验证

`dsh-hmr` 在 web profile 启用且本应监听 `cordis.patch.yml`，但实测**未观察到重载**（日志无输出、`__DSH_BOOT__` 的 `rev` 未变）。
当前权威路径：**启动加载 + `/mgmt/push` 的 `restart:true` 兜底**。若要真热更新，建议做 DSH host 侧插件直接读 PG 策略并应用。

### 8.3 P2 0.3 升级（**已决策：暂不升级**）

> **决策（2026-12-12，用户确认）**：维持 `@deepseek-ai/dsh@0.2.2-rc.5`，不升级到 `0.3.0-alpha.1`。
> 复核依据：npm `latest/next` 均为 `0.2.2-rc.5`；`0.3.0-alpha.1` 仅存在于 `alpha` 标签与 GitHub prerelease；
> 官方明示破坏性未确认；其新特性（DeepSeek 账号导入、远程连接设备管理）与本项目零外链红线冲突。
> 当前 `apps/bluejay-dsh/package.json` 精确锁定 `0.2.2-rc.5`，仓库内无 0.3 引用。
> 若日后重启升级评估，先做非破坏性探针（tmp 目录装新版跑全部自检），再决定是否动 main。

| 0.3 变更 | 价值 | 结论 |
| --- | --- | --- |
| 设置表单可保存被 home patch 覆盖的项 | 高（我们靠 patch 下发） | 吸收 |
| 会话面板统一、首页/流式性能、表格溢出修复 | 中 | 吸收 |
| DeepSeek 账号导入 + 内置 Chat、远程连接设备管理 | 与零外链冲突 | 禁用 |

### 8.4 P2 其他

品牌文案本地化（空工作区仍是 DSH 原文）；统一 `verify:all`；一键部署脚本；实例主动拉取 `/api/me/policy`；管理端 UI 断言脚本。

---

## 9. 交接注意事项

### 9.1 红线（硬）

- **零外链**：新增依赖/URL 必须通过 `findExternalHosts()`（仅 RFC1918 / localhost / .internal）；
- **审计不可篡改**：`session_events` / `bluejay_session_events` 只允许 append；
- **密钥不入库**：模型 Key、SSO secret、账号口令不得写进代码或文档；
- **不 fork DSH**：定制只走 profile 补丁与插件；
- **Electron 安全边界**（若继续用桌面端）：`contextIsolation:true` / `nodeIntegration:false` / `sandbox:true` 不得放松。

### 9.2 演示账号

`agentdesk` 库有 `admin@ / dept@ / wangwu@agentdesk.local` 三个账号，口令已统一重置为同一值。
**口令不在本仓库**：向用户索取。注意 `.env` 的 `SEED_ADMIN_PASSWORD` 与库内实际值曾不一致，这是早期“登录总 401”的原因。

自 2026-12-12 起，**新建账号的初始口令 = `INITIAL_ACCOUNT_PASSWORD`（缺省回退 `SEED_ADMIN_PASSWORD`）**，
不再逐个下发随机临时口令；用户登录 `18999` 后在 `/auth/local/password` 自行改密，管理端只存 scrypt 哈希。
测试期产生的 `*@verify.local` 账号已全部置为 `disabled`（审计表外键在，故不物理删除）。

**2026-12-12 复核（已执行）**：三个演示账号已通过控制面 `POST /api/admin/accounts/:id/reset-password` 重置为统一初始密码
（审计动作 `account.reset_password`，`passwordSource:'unified'`），随后用该口令复核：控制面 `POST /api/auth/login` **3/3 200**、
入口 `18999` 登录 **3/3 200**（落地 `/`，页面含 `__DSH_BOOT__` 与 `bluejay/brand`）。

### 9.3 环境坑位

| 坑 | 现象 | 处理 |
| --- | --- | --- |
| pnpm 垫片破损 | 报 corepack 不存在 | 删 `C:\Program Files\nodejs\pnpm*`，或前置 PATH |
| 容器访问网关 | `ECONNREFUSED` | 用 `host.docker.internal`（`resolveLlmForEgress` 已自动归一） |
| 源码改了不生效 | 行为没变 | 必须重建镜像 |
| 验证结论被污染 | 抓到用户当前页 | 用独立新页 |
| 8787/8790 多实例 | 端口占用 | 过滤 `bluejay` 进程后 kill |

---

## 10. 证据索引

| 脚本 | 覆盖 | 最后结果 |
| --- | --- | --- |
| `verify.mjs` | 零外链、工具行全禁、内网模型、官方品牌禁 | ok |
| `verify-supervisor.mjs` | 独立进程与独立 home | ok |
| `e2e-readonly.mjs` | 真实模型单轮、零 tool、completed | ok |
| `verify-proxy.mjs` | 路由正确、404、WS 回显 | ok |
| `verify-audit.mjs` | 落库 + 篡改拒绝 | ok |
| `verify-sso.mjs` | 本地 9 + OIDC 3 + 负向 6 | 18/18 |
| `verify-policy.mjs` | 三层合并 + locked + 资产 | 18/18 |
| `verify-admin-bridge.mjs` | 契约兼容 + sources + 工具面 | 21/21 |
| `verify-policy-push.mjs` | 写入/幂等/受管块/下发/启动加载 | 18/18 |
| `verify-preset.mjs` | 预设装配不破 | ok |
| `verify-firstscreen.mjs` | 弹窗关闭/未遮挡/可输入/回复/无错 | 6/6 ×2 |
| `verify-password-policy.mjs` | 统一初始密码入库 / 不回显明文 / 8 位下限 / 自助改密 / 重置回统一 | 17/17 |
| `verify-auto-provision.mjs` | 新建账号→自动起实例→登录 18999→品牌页→入口改密→重置→禁用回收 | 15/15 |
| `verify-retired-review.mjs` | 审批/资产审核 4 接口 410、配额与账号仍 200、无残留 PENDING 与挂起任务 | 8/8 |

---

## 附录 A：为什么选 DSH（简版）

旧实现的三点不足以支撑“AI 员工”（细节可查 `docs/HANDOFF_2026-12-11_DSH_KERNEL_DECISION.md`）：
1. 引擎是单文件约 2200 行，职责失控；
2. 模型调用是“每轮一次 HTTP”，**不是 agent loop**，模型无法自主决定下一步、无法调工具；
3. 工具是写死字符串，记忆字段曾缺失导致“失忆”。

DSH（MIT，`@deepseek-ai/dsh@0.2.2-rc.5`）实测提供：真实 agent loop、29 个工具、沙箱/审批、append-only 会话、everything-is-a-plugin、内网模型路由。
因此 `AGENTS.md:25` 已按授权修改为“DSH 可作为运行时内核”。

## 附录 B：旧控制面（仅供需要时查）

仍有三处在用：Electron 桌面端、admin-web（管理端静态页）、control-plane 容器（旧任务/策略/审计 API）。
本轮修过 5 处真实缺陷（SQL 参数不匹配、容器访问网关、错误静默降级、测试连接失效、模型别名导致人设漂移），完整记录见 **`docs/P0_FIXES_2026-12-12.md`**。
若决定走 DSH 正式化，这批容器与桌面端应整体退役，不建议在新功能上继续投入。

## 附录 C：当前 git 状态（接手前建议先提交）

```
M  AGENTS.md                                     # 红线修订（已授权）
M  apps/control-plane/src/services/{llm,settingsService,taskEngine}.ts   # 错误透出 / egress 归一 / SQL 修复
M  apps/control-plane/src/services/dshRuntime.ts # 旧架构遗留，未处理
M  apps/desktop-client/...（3 个渲染层文件）      # 旧架构遗留，未处理
?? apps/bluejay-dsh/                            # 新内核（全部新增）
?? docs/HANDOFF_2026-12-11_DSH_KERNEL_DECISION.md
?? docs/HANDOFF_2026-12-12_DSH_CONTINUE.md      # 本文
?? docs/P0_FIXES_2026-12-12.md
```

以上快照已由 b3334f0 固化，仅供历史追溯，不再执行全量暂存或提交。
