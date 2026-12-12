# Bluejay 现状与入口速览（2026-12-12 23:15 实测）

> 这份文档回答三件事：**现在有什么在跑**、**三个入口分别怎么打开**、**接下来该做什么**。
> 所有地址与状态都在本机实测过（docker ps / 端口监听 / HTTP 200 / 18999 登录落地页）。

---

## 0. 一句话说清

这个仓库现在**两代产品并存**：

| | 旧产品（2026-12-08 发布过） | 新内核（尚未发布） |
| --- | --- | --- |
| 员工端 | **Electron 桌面端**（要装 exe） | **DSH Web 端**（浏览器开网址，零安装） |
| 管理端 | admin-web（同一套 Nginx 站点） | 暂无（沿用旧管理端开号/看审计） |
| 后端 | 旧控制面 `control-plane` + `/api/tasks` | DSH 内核 + 网关 `:18999`（一账号一实例） |
| 代码 | `apps/admin-web`、`apps/desktop-client`、`apps/control-plane` | `apps/bluejay-dsh` |

所以“用户端在哪里”会有两个答案：**旧端在 `apps/desktop-client/dist-installer/` 里能装**，
**新端是一个网址 `http://127.0.0.1:18999/login`，不安装**。

---

## 1. 现在正在跑的（2026-12-12 23:15 实测）

| 组件 | 地址 | 状态 |
| --- | --- | --- |
| 管理端（Nginx，托管 admin-web + 反代 API/WS） | **http://localhost/** | 200 |
| 旧控制面 API（容器 `agentdesk-control-plane`） | 经 `http://localhost/api/...` | healthy |
| 应用库 PostgreSQL | `127.0.0.1:5433`（容器 `agentdesk-postgres`） | healthy |
| Redis | 容器 `agentdesk-redis` | 运行中 |
| 隔离测试库 | `127.0.0.1:55432`（容器 `bluejay-test-pg`） | 运行中（勿写业务数据） |
| **新内核网关（员工统一入口）** | **http://127.0.0.1:18999** | 运行中，4 个实例 `:19000–19003` |
| 模型网关 magpie | `192.168.31.143:3425` | 监听中 |
| 单人演示实例 8787 | — | **未运行**（浏览器里那个 8787 标签是旧的，打不开属正常） |

当前启用账号（`accounts.status='active'`，自动模式按此分配实例）：
`admin@agentdesk.local`（平台管理员）、`dept@agentdesk.local`（部门管理员）、
`wangwu@agentdesk.local`（员工）、`wenkai.yin@murata.com`（平台管理员，你自己建的）。

---

## 2. 三个入口怎么打开

### A. 管理端 → `http://localhost/`

- 账号：`admin@agentdesk.local`
- 口令：仓库根 `.env` 里的 `SEED_ADMIN_PASSWORD`（现在也是“统一初始密码”，三个演示账号都是它）
- 能看到：总览、策略下发、OTA、通知、Bug、**部门配额**、AI 员工运行配置/质量、用户与权限、模型网关、审计、连接器、插件
- 注意：**资产审核与任务审批已于 2026-12-12 下线**，导航里没有审核项，`/#/assets` 会跳到 `/#/quotas`，相关接口返回 410
- 80 端口被占（例如 Kiri）：在 `.env` 设 `GATEWAY_PORT=8080`，然后 `docker compose up -d gateway`，改访问 `http://localhost:8080/`

### B. 新内核员工端（DSH Web）→ `http://127.0.0.1:18999/login`

- 用上面任意账号 + 同一个口令登录（和旧端共用 `accounts` 表）
- 首次登录若显示 503「实例尚未就绪」，等 5~20 秒刷新即可（网关每 5 秒按账号表对账）
- 登录后直接落到 Bluejay 工作台，可以立即打字对话；每账号独立 `DSH_HOME` 与独立进程
- 改密：登录后访问 `http://127.0.0.1:18999/auth/local/password`
- 新增账号：在管理端「新增用户」留空口令 → 初始口令就是统一初始密码 → 员工登录 18999 后自行改密

### C. 旧 Electron 桌面端（可选，安装包已在仓库里）

安装包位置：`apps/desktop-client/dist-installer/`（实测存在）

| 文件 | 说明 |
| --- | --- |
| `Bluejay-Setup-1.6.0-x64.exe`（95.3MB） | 最新的旧桌面端 |
| `Bluejay-Setup-1.1.0-x64.exe`、`AgentDesk-Setup-1.0.1/1.0.0-x64.exe` | 历史版本 |
| `*.blockmap`、`latest.yml` | OTA 差分与清单 |

装完在登录页填**控制面地址** `http://localhost`（同机）或 `http://<本机内网 IP>`（跨机），
用 `wangwu@agentdesk.local` 登录即可走「SF/DX 课题初审员」。

**三个必须知道的限制**：
1. 它连的是**旧控制面** `/api/tasks`，**不连 DSH 新内核**——所以旧端与新端是两套数据；
2. 审批已下线：旧端遇到“高风险回写”会**报错（410）而不是弹审批卡片**，这是预期行为；
3. 它已被定为**迁移过渡态**（交接文档 §8.1 方案①：DSH Web 为正式员工端），不建议再投入改造。

不安装、直接从源码起（调试用）：

```powershell
cd apps/desktop-client
npm start          # 依赖 out/ 与 node_modules，二者已存在
```

---

## 3. “用户端安装到项目目录”——两种做法

| 你的诉求 | 做法 | 是否需要安装 |
| --- | --- | --- |
| 想在项目目录里跑起来看效果，不污染系统 | `cd apps/desktop-client; npm start`（Electron dev 模式） | 不安装 |
| 想模拟真实员工装机 | 双击 `dist-installer/Bluejay-Setup-1.6.0-x64.exe`（装到 Program Files） | 安装 |
| 想测“新员工端” | 浏览器开 `http://127.0.0.1:18999/login` | 零安装 |

补一句：Electron 的安装目录**不能**选项目目录（NSIS 装机路径与代码目录混在一起会污染 git 与 OTA 产物），
要“目录内运行”请用上面的 `npm start`。

---

## 4. 接下来建议走的三条路（选一条，别同时开）

### 路线 1（推荐，验证新内核能不能当员工端）

1. 浏览器开 `http://127.0.0.1:18999/login`，用 `admin@agentdesk.local` + 统一初始密码登录；
2. 在 Bluejay 工作台直接对话，确认首屏可输入、回复正常、底部模型别名是显式的 `hub-qiniu/deepseek-v4.1-flash-1017`；
3. 再开一个隐身窗口用 `wangwu@agentdesk.local` 登录，确认两人各自独立实例、互不串会话；
4. 管理端只负责：开号、改配额/策略、看审计。

这条路的判断标准：**员工不装任何东西就能用**。这也是仓库当前的设计目标。

### 路线 2（要盘旧产品能力）

1. 装 `Bluejay-Setup-1.6.0-x64.exe`；
2. 控制面地址填 `http://localhost`，用 `wangwu@agentdesk.local` 登录；
3. 走 SF/DX 全链路——**预期会在“高风险回写”处报 410**（审批已下线，fail-closed）；
4. 结论用来决定旧端是“补文案继续用”还是“直接退役”。

### 路线 3（把 DSH 定为唯一员工端，然后退役旧端）

需要先拍板交接文档 §8.1 的三个选项（客户端形态），再按清单逐项验收、回退演练、退役审批。

---

## 5. 常见坑对照

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 管理端登录 401 | 用的不是统一初始密码 | 口令在 `.env` 的 `SEED_ADMIN_PASSWORD`；管理端右上角钥匙按钮可改密 |
| 18999 打开 503 | 实例正在启动（新账号/网关刚重启） | 等 5~20 秒刷新；实在不行看网关日志 |
| 18999 打开 404/空白 | 网关没起或已退出 | `cd apps/bluejay-dsh; pwsh -File scripts/start-gateway.ps1` |
| `http://localhost/` 打不开 | 80 被占（Kiri 等） | `.env` 设 `GATEWAY_PORT=8080` 后只重启 gateway 容器 |
| 8787 那个标签 | 单人演示实例没在跑 | 忽略；需要时单独起 `bin/bluejay.mjs` |
| `pnpm` 报 corepack 缺模块 | 全局垫片损坏 | 直接用 `node_modules/.bin/*`；或前置 PATH 到 `D:\apps\npm-global` |
| 改了源码不生效 | 镜像未重建 | `docker compose build <service> && docker compose up -d --force-recreate <service>` |

---

## 6. 启动 / 停止速查

```powershell
# 旧三件套（管理端 + 控制面 + 库）
cd 'D:/ai program/easywork'
docker compose up -d                     # 起
docker compose ps                        # 看状态
docker compose down                      # 停（保留数据）

# 新内核员工入口（自动按账号表分配实例）
cd 'D:/ai program/easywork/apps/bluejay-dsh'
pwsh -File scripts/start-gateway.ps1     # 入口 18999，实例自 19000 起，Ctrl+C 停
```

自检（用输出说话，不靠猜）：

```powershell
cd 'D:/ai program/easywork/apps/bluejay-dsh'
node scripts/verify-retired-review.mjs   # 审核/审批已下线：4 接口 410、配额与账号 200（8 项）
node scripts/verify-password-policy.mjs  # 统一初始密码 + 自助改密（17 项）
node scripts/verify-auto-provision.mjs   # 新建账号→自动起实例→登录 18999（15 项）
```

---

## 7. 关于 Kiri

仓库里唯一提到 Kiri 的地方是 `README.md`：它可能占用 80 端口，导致 `http://localhost/` 打不开。
另有容器 `buildx_buildkit_kiri-build0`（paused）说明 Kiri 用的是自己的 docker buildx builder。
除此之外**仓库中没有与 Kiri 的集成或配置**，管理端也不依赖它——
管理端就是一个 Nginx 静态站点 + 反代，任何浏览器都能开。
Kiri 实际扮演的是“docker compose 的图形面板”，见附录 A。

---

## 附录 A：Kiri 里那 4 个容器分别是什么

`docker-compose.yml` 默认只有 4 个服务（`litellm` / `minio` 属于可选 profile，没启用所以不显示），
Kiri 只是这 4 个容器的图形界面：

| 容器 | 镜像 | 端口 | 作用 |
| --- | --- | --- | --- |
| `agentdesk-gateway` | `agentdesk-admin:local` | `80→80`（对外，你的 `http://localhost/`） | Nginx：托管 admin-web 静态包，并反代 `/api`、`/ws`、`/ota` 到控制面 |
| `agentdesk-control-plane` | `agentdesk-server:local` | 无对外端口（只在 compose 内网 `3001`） | 旧控制面 API：登录、账号、策略、配额、通知、OTA、Bug、审计、模型网关配置 |
| `agentdesk-postgres` | `postgres:16-alpine` | `5433→5432` | 应用库（账号/策略/审计/任务）；**新内核网关也读这张表**分配实例 |
| `agentdesk-redis` | `redis:7-alpine` | 无对外端口 | 限流/会话缓存 |

两个不在这个列表里的运行物：

- `bluejay-test-pg`（`127.0.0.1:55432`）：隔离自检库，单独 `docker run` 的，不属于 compose；
- `buildx_buildkit_kiri-build0`（paused）：**Kiri 自己的构建器**，与本项目无关。

---

## 附录 B：路线 1 的成果物边界（重要）

**路线 1 不会产出“安装包”。** 它的成果物是三件东西：

1. **网关 + 实例编排**（`apps/bluejay-dsh`）：`:18999` 统一入口，一账号一进程一 `DSH_HOME`；
2. **企业插件层**：SSO（本地口令）、策略与资产、审计落库、Bluejay 品牌；
3. **管理端沿用**：开号、改配额/策略、看审计（即现有 admin-web）。

员工那侧的“客户端”= **一个内网网址**，刷新即最新版本，没有安装与 OTA。

### 与旧 Electron 端的能力对照

| 能力 | 旧 Electron 端 | 路线 1（DSH Web） |
| --- | --- | --- |
| 对话 / agent loop | 有（旧控制面 `/api/tasks`） | 有（DSH 内核真实 agent loop） |
| 读员工**本机**文件、拖入本地路径 | 有 | **没有**（只能上传到服务端会话工作区） |
| 本机命令 / CLI 沙箱 | 有（白名单 + `spawn({shell:false})`） | **没有**（工具面已收敛，`web`/`plugin_manager` 永久禁用） |
| 本机 MCP（Playwright 等） | 有（Local MCP Host） | **没有**（交接文档 §8.1：本机能力暂留旧端） |
| 差分热更新（OTA） | 有（electron-updater + blockmap） | 不需要（Web 刷新即最新） |
| 托盘 / 系统级通知 | 有 | 浏览器通知（受限） |
| 审批卡片 | 有（现已 410） | 无（审批已下线） |
| 多用户与会话隔离 | 单机单用户 | **强**（一账号一实例，服务端隔离） |
| 策略与审计 | 客户端自守 | **强**（网关/插件统一，append-only） |
| 部署 | 装机 + OTA | 零安装 |

**结论**：缺的是**“本机能力”这一类**（本地文件、本机命令、本地 MCP、系统托盘、OTA），
不是对话/多用户/治理能力——后者 Web 端更强。

因此（与 `AGENTS.md` §2 和交接文档 §8.1 一致）：

- **需要读员工本机文件的岗位，短期内不能只靠 Web 端**，旧端路径要么保留，要么补一个“本地 companion”；
- 若硬要“打包成客户端”，那只是给网址套一层 Electron/Tauri 薄壳，**本机能力并不会因此回来**；
- 路线 1 适合的岗位类型：材料由用户上传、产出在服务端、需要统一策略与审计的场景（首发 `SF/DX 课题初审员` 即属此类，但注意它是“拖入文件”，Web 端要改成“上传”）。

---

## 附录 C：员工「读本机文件」的三种实现（2026-12-12 实测）

先分清两件事，它们的技术路径完全不同：

| 形态 | 场景 | 浏览器能直接做到吗 |
| --- | --- | --- |
| **① 用户选文件** | 员工在输入框点「添加文件/选择文件」或把文件拖进来，交给 AI 分析 | **能**（浏览器 File API，副本上传到服务端工作区） |
| **② 程序自动读路径** | 让它去读 `D:\资料\某目录`、扫描文件夹、监听新增文件 | **不能**（浏览器拿不到本机路径，也不能列目录） |
| **③ 本机命令/本地工具** | 跑本机脚本、连本机 MCP（Playwright/数据库客户端等） | **不能**（服务端实例看不到员工 PC） |

### 实测证据（18999，临时 employee 账号）

- 输入框区域存在 `input[type="file"]`，页面可见「选择文件 / 未选择任何文件」；
- 工具条有按钮「**添加文件或调用指令**」（aria-label）；
- 内核自带相关插件：`dsh-client-file-upload`、`dsh-client-ui-attachment`、`dsh-attachment`、`dsh-attachment-local`、`dsh-client-ui-file-drag`。

结论：**形态①开箱可用**，不需要改架构；形态②③在“服务端宿主”部署下无法实现。

### 内核其实支持“本机宿主”形态

DSH 插件清单里存在原生本机能力组件（当前部署没用上）：

- `dsh-host-directory-picker-native`、`dsh-host-directory-picker-browse`、`dsh-client-ui-directory-picker-native`
- `dsh-fs-local`、`dsh-subprocess-local`、`dsh-bash-local`、`dsh-pwsh-local`、`dsh-terminal`、`dsh-sandbox-windows-acl`
- `dsh-api-remote-access`、`dsh-api-remotes`、`dsh-host-open-in-app`、`dsh-client-ui-open-in-app`

也就是说：把 DSH 宿主从“服务端”下沉到“员工 PC”，**是内核原生支持的形态**，不需要自研文件代理。

### 三条路（按代价从小到大）

| 方案 | 做法 | 能满足 | 代价 |
| --- | --- | --- | --- |
| **A. 纯 Web + 上传**（当前） | 员工用「选择文件/拖拽」，副本进服务端工作区 | ① | 零改造；但拿不到本机路径、不能自动扫目录 |
| **B. 本机宿主 + 网关治理** | 每台员工 PC 装一个宿主（壳 + node 宿主），DSH 实例在本地跑；`:18999` 只做 SSO/策略/审计入口 | ①②③ | 要重新做安装包与升级、下发 profile 补丁、本机审计上报；账号与策略仍在中心 |
| **C. 保留旧 Electron** | 需要本机能力的岗位继续用旧端 | 部分②③ | 两套产品并存、审批已下线、旧端不再演进 |

**建议**：先按 A 验证业务价值（今天就能测）；确认岗位确实需要②③后，按 B 做“本机宿主”，
而不是继续给 Electron 打补丁——因为 B 能复用 DSH 已有的本地 fs/subprocess/picker 组件，
且策略与审计仍由网关统一，不会退回“客户端自守”的老问题。


