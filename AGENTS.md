# AGENTS.md — AgentDesk Enterprise 研发行为边界与工程宪法

> **给所有 Coding Agent（Claude Code / Cursor / Codex / Windsurf / DeepSeek Harness）的强制指令**：
> 在编写任何代码、修改任何配置或新增任何依赖前，必须严格遵守本文件定义的架构红线、安全边界与 MVP 范围约束。违反红线的代码将被直接拒绝。

---

## 1. 系统定位与不可妥协的架构红线

1. **全内网私有化部署（严禁上云）**
   - 所有控制面服务、数据库、对象存储、模型网关及客户端更新源必须运行在企业内网。
   - 严禁在前端或后端代码中硬编码任何外部公有云 API、第三方 CDN（如 Google Fonts、unpkg、jsdelivr）或外部遥测上报地址。
2. **管理端与用户端物理分离**
   - `apps/admin-web`：纯 Web 静态应用，部署于内网 Docker (Nginx) 或 Tomcat，面向平台治理员、IT 运维和部门管理员。
   - `apps/bluejay-dsh`：DSH Web UI 为正式员工客户端，通过内网网关访问，不承载管理界面。
   - `apps/desktop-client`：Windows x64 Electron 仅作迁移过渡，退役前仍须遵守 §2.1 和独立发布规范。
   - 严禁将管理端策略配置、OTA 发包、全员通知等后台管理界面塞回 Electron 客户端。
3. **Dify 商用版仅作为 MCP 工具，严禁复刻画布**
   - 复杂条件分支、循环工作流与企业 RAG 知识库一律下沉至企业采购的 **Dify 商用版**，通过 `mcp:dify-workflow:*` 挂载。
   - 构建中心（Studio）的可视化视图只能做**结构化表单 + 线性步骤流（Step List）**，严禁引入 ReactFlow 等库重新造一个自由连线 DAG 画布。
4. **一份 Manifest、多视图共用**
   - AI 员工的 `role manifest` 必须以 `specs/schemas/role-manifest.schema.json` 为唯一强类型契约。
   - 表单视图与 Monaco YAML 代码视图共用内存中的 `ManifestAST`；存在语法错误时禁止切回表单视图。
5. **合规许可证红线**
   - 使用 LiteLLM 时**严禁引入或启用 `litellm/enterprise/` 商业目录**，仅允许使用 MIT 开源部分。
   - DSH / dsh-superagent 可作为**运行时内核**（MIT，锁定版本、内网私有化部署）；其 Mandate、Guard、only-append 日志等仍作为设计参照。引入前须核验许可证与零外链，不得引入商业载荷。
   - 社区引入的 `SKILL.md` 必须先经过静态安全扫描与许可证核验，不得跳过审核直接上线。

---

## 2. 安全红线（代码级强制，严禁仅靠 Prompt 约束）

### 2.1 Electron 桌面端安全边界 (`apps/desktop-client`)
- **进程隔离**：所有 `BrowserWindow` 必须强制开启：
  - `contextIsolation: true`
  - `nodeIntegration: false`
  - `sandbox: true`
- **IPC 最小暴露**：Preload 脚本只能通过 `contextBridge.exposeInMainWorld('agentAPI', ...)` 暴露严格类型的白名单方法，**严禁暴露原生 `ipcRenderer`、`fs`、`child_process`**。
- **凭证加密存储**：OIDC SSO 的 Access/Refresh Token 必须通过 Electron `safeStorage`（底层调用 Windows DPAPI）加密存储，**严禁明文写入 `localStorage`、`sessionStorage` 或本地配置文件**。
- **本地文件沙箱**：所有本地文件 MCP 操作必须先经过 `path.resolve()` 与 `fs.realpathSync()` 归一化校验，确保路径严格位于用户通过原生对话框授权的目录前缀内，拦截 `../` 路径穿越与 Symlink 逃逸；写操作默认仅限 `_agent_output/` 子目录。
- **本地浏览器隔离**：Playwright MCP 启动时必须指定独立 `userDataDir`（`%APPDATA%/AgentDesk/browser_profiles/{task_id}`），**严禁读取或复用员工本机 Chrome/Edge 的 Profile 与 Cookie**；通过 `page.route` 强制执行内网域名白名单。
- **本地 CLI 隔离**：默认禁用任意 Shell；允许的白名单命令必须通过 `child_process.spawn(cmd, args, { shell: false })` 数组传参执行，严禁拼接命令字符串。

### 2.2 控制面与数据层安全边界 (`apps/control-plane` & `db/`)
- **身份穿透（OBO）**：员工主动发起的任务必须透传受限 OBO Token 给内网 MCP Server，防止越权读取数据；定时/事件任务使用独立 Service Account，受限于 `data_scope`。
- **审批链路已下线（2026-12-12）**：高风险写操作**不再挂起等待人工审批**（`/api/approvals`、`/api/admin/assets/reviews*` 一律返回 410）；此类动作必须 **fail-closed 直接拒绝**并把拒绝原因写进审计，严禁新增审批单或重开审批界面。历史 `approvals` / `asset_reviews` 只读保留，不得物理删除。
- **审计日志不可篡改**：`session_events` 为 `only-append` 真相源（数据库已挂载不可变触发器），严禁编写任何修改或删除 `session_events` 的代码。
- **脱敏 Bug 上报**：客户端自动上报故障前，必须在主进程执行正则脱敏，彻底剥离 Bearer Token、Cookie、身份证/手机号及本地业务文件内容，仅上报堆栈与脱敏操作轨迹。

---

## 3. 托管策略优先级（严禁破坏覆盖顺序）

客户端本地配置合并必须严格遵守以下优先级：
`公司强制策略（locked_fields 不可覆盖）` > `部门默认策略` > `员工本地偏好（主题/快捷键/授权目录）`

凡在 `managed_policies.locked_fields` 中声明的字段，桌面端设置页必须置灰禁用并展示 `由企业管理员托管` 标识。

---

## 4. MVP 阶段一范围约束（防止过度设计）

- **必须交付**：
  1. 内网控制面核心 API（SSO 登录、资产 CRUD、三层策略下发、部门配额、OTA 清单、全员通知、Bug 上报、`session_events` 审计）。
  2. Web 管理端（`apps/admin-web`）：五大核心模块（概览、策略下发、OTA 灰度、全员通知、Bug 上报与审计）。
  3. Bluejay 员工 Web 端（`apps/bluejay-dsh`）：SSO、隔离会话、设置与能力中心、受管工具和审计。员工本机能力在替代方案验收前保留旧端路径；不得把服务端工作区视为员工授权目录。切换条件见 `docs/HANDOFF_2026-12-12_DSH_CONTINUE.md` §8.1。
  4. 首发认证岗位：`SF/DX 课题初审员` 全链路跑通（`specs/ai-employees/sfdx-project-reviewer.manifest.yaml`）。
- **MVP 阶段明确不做（严禁擅自引入）**：
  - 暂不集成 `mem0` 长期记忆（避免强规则岗位产生记忆污染）。
  - 暂不引入 Temporal 集群（MVP 基于 PostgreSQL + Redis 实现最小挂起/恢复状态机）。
  - 暂不做多 Agent 自由群聊协作（保持单岗位受控 SOP 执行）。

---

## 5. GitHub 双套 Release 发布规范

本仓库采用 Monorepo 管理，但通过独立 Git Tag 触发双套发布流水线（见 `.github/workflows/release-dual.yml`）：
- `admin-v*`（如 `admin-v1.0.0`）：构建 Web 管理端静态包（适配 Nginx/Tomcat）与控制面 Docker 镜像。
- `desktop-v*`（如 `desktop-v1.0.0`）：在 `windows-latest` 构建 Windows x64 `.exe` + `.blockmap` + `latest.yml`，发布至 Release 供内网 MinIO OTA 同步。

---

## 6. 交付与自检清单（Agent 每次提交前必查）

1. 是否修改了数据库结构？若修改，是否同步更新 `db/init/01_agentdesk_mvp_schema.sql`？
2. 是否新增了 Manifest 字段？若新增，是否同步更新 `specs/schemas/role-manifest.schema.json`？
3. Electron 相关改动是否触碰了 `preload` 安全边界或绕过了 `Local Guard`？
4. 是否引入了任何公有云外链、非 MIT/Apache 商业许可依赖或硬编码密钥？
