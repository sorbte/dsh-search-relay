# dsh-search-relay · 渡口

[![CI](https://github.com/sorbte/dsh-search-relay/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sorbte/dsh-search-relay/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20.11-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

给 DeepSeek Harness 的 `web_fetch` 用的**按请求选路**后端：每次抓取自动决定走直连还是走代理。

- GitHub、Google、HuggingFace 等国外慢站/被墙站：优先走本地代理；
- 百度、B 站、DeepSeek 等国内站点：保持直连；
- 两边都没命中的站点：先直连，短暂等待后代理并行加入，谁先返回响应头用谁；
- 代理客户端没开、换了端口、进程挂了：自动回退直连，不会让 `web_fetch` 整体失败；
- 默认**不安装进程级全局代理**，模型 API、会话、其他请求不受影响；
- 在本机 loopback 起一个 HTTP 代理，并通过系统提示告诉模型，让 AI 自己写的
  `git clone`、`pip install`、`curl`、Python 下载也能走同一套选路。该代理只监听本机，不对外暴露。
- 在 DSH **设置 → 搜索中转** 里管理多个代理账号、默认账号和统一的域名规则清单；每条规则由
  **出口类型（直连 / 代理）** 与 **回退策略（优先 / 固定）** 组合，代理出口还可选默认账号或指定账号。
  清单支持搜索、编辑、导入和导出，Agent 工具也可按权限增删改规则。

[English](README.md) · [完整手册](docs/DETAIL.md) · [架构](docs/ARCHITECTURE.md) ·
[服务器端代理搭建](docs/PROXY-SERVER.md)

## 工作方式

```mermaid
flowchart LR
  WF["web_fetch"] --> RP["relay provider"]
  CMD["AI 写的命令"] --> LP["loopback 代理"]
  RP --> R{"按请求选路"}
  LP --> R
  R --> D["直连出口"]
  R --> P["上游 HTTP 代理"]
```

## 快速开始

兼容性：DeepSeek Harness 0.4.x（`engines.dsh` 为 `^0.4.0-rc.1`；已在
`0.4.0-rc.1` 验证）。

```powershell
# 1. 自检与下载（不需要 DSH，和插件同一套选路）
node scripts/relayctl.mjs status
node scripts/relayctl.mjs route https://github.com/owner/repo
node scripts/relayctl.mjs download "<文件地址>" ".\gost.tar.gz"

# 2. 安装到当前 DSH profile（二选一）
#    A. 侧栏「插件 → 添加插件」选择本仓库目录
#    B. plugin_manager install_bundle，target 指向本目录
```

安装后 `web_fetch` 默认由本插件的 `relay` provider 提供。想切回官方直连：
侧栏 **插件 → Official → 网页搜索与获取 → 网页获取提供方**，选择
**本机直接获取**（id `http`）。

> 要彻底关闭：切回 `http`，或移除整个 bundle。**不要只禁用 `search-relay` 这一行**：
> patch 仍把 `fetchProvider` 指向 `relay`，之后 `web_fetch` 会报
> `WEB_PROVIDER_CONFIGURED_MISSING`。

## 设置界面

不用手改 YAML：打开 DSH 侧栏 **设置 → 搜索中转**。

- **界面**：设置页左栏菜单与页面标题为「搜索中转」。顶部用 `账号`、`清单` 分段切换并显示
  实际数量；搜索默认是放大镜图标，点击后在同排展开，Esc、清除或点击外部可收起。每个清单项是独立
  卡片，右侧有编辑与删除图标；新增、编辑、导入、导出和确认操作都在设置页之上的嵌套弹窗中完成。
  账号页工具栏不显示「导出」，导出入口只在规则清单页。账号页与规则清单没有内容时使用同款单行弱化提示，
  例如 `还没有代理账号，点击上方「新增」添加第一个账号。` / `还没有域名规则，点击上方「新增」添加第一条规则。`；
  不再使用虚线框或重复按钮，搜索无匹配时也使用同一样式。清单及搜索结果每页 35 条，滚动到接近底部时自动载入下一批 35 条，
  不再显示底部「加载更多」按钮；改动搜索词会回到第一页 35 条；
  账号页直接显示每个账号承接的域名数。
- **统一域名规则清单**：只有一个可编辑的规则数组，每个域名一条规则；两个维度始终同时存在、互相独立：
  - **回退策略**：`优先` = 主出口失败或过慢时自动回退到另一类出口；`固定` = 只走主出口，失败也不回退。
  - **出口类型**：`直连` 或 `代理`，优先和固定都可以分别选择这两种出口。
  - **代理账号**：出口为代理时保留原表单选择框外观，仅展开菜单改用 DSH 同款悬浮菜单（白底圆角浮层、悬停填充与选中对勾，支持方向键/Esc/Enter），选择 `默认账号` 或某个 `指定账号`。指定账号不随默认账号变化；指定账号 +
    优先时先走该账号代理，失败或过慢会回退直连，但不会切换到其他代理账号。出口为直连时不显示代理账号。
  - 组合效果：代理优先 → 失败回退直连；代理固定 → 只走所选账号；直连优先 → 失败回退默认账号代理；
    直连固定 → 只走直连。父子域名按最长后缀优先；同一域名重复保存会被拒绝。
- **代理账号**：添加带 CONNECT 的 HTTP / HTTPS 代理，支持可选 Basic 认证、测试连通性、
  设为默认。第一个账号自动成为默认；最后一个账号可以删除，删除后回到原有的自动代理发现；但被任一代理规则指定为出口的账号，
  以及仍被「固定代理 + 默认账号」规则使用的当前默认账号（包括最后一个账号）不能删除，需先改规则或转移默认账号。
  账号密码只保存在本机 profile 配置里，设置页不再回显已保存的密码。
  协议必须与代理端口的实际传输一致：监听 TLS 的代理要选 `HTTPS`，否则测试会在建立 TCP 后
  被提前断开（显示的毫秒数只是这次失败尝试的耗时；失败提示会建议改为 HTTPS）。
  连通性探测只让代理建立到公共 IP 信息站点 `ipinfo.io:443` 的 CONNECT 隧道，不下载页面内容。
- **新增 / 导入 / 导出**：清单页的「新增」打开同一个弹窗，可在「单个添加」与「批量导入」两个页签
  之间切换。批量导入支持每行一个域名的 `.txt`、纯域名 JSON 字符串数组（也可直接粘贴或选择导出的文件），
  并为本次新增统一选择出口类型（直连 / 代理）、回退策略（优先 / 固定）和代理账号（仅代理时显示）。
  批量导入不显示导入预览；校验仍在后台区分新增、冲突、重复和无效，主按钮的数量只统计可新增域名，
  已有规则不会被覆盖；本机或私有域名不会创建代理规则，格式错误的 JSON 会显示一条明确错误并禁用导入。
  导出用相同风格的出口类型、回退策略、代理账号条件筛选，每项默认「全部」；结果**只含匹配规则的域名**，
  是简单的 JSON 字符串数组，不包含账号、密码、出口、策略、来源或旧版固定字段包装。复制或下载的文件
  （`search-relay-domains.json`）内容一致，之后导入时再选择统一条件。旧版 `proxyFirstHosts` / `directFirstHosts` / `fixedRoutes` / `ruleMeta`
  配置读取时会自动折算成统一的 `rules` 数组。
  仓库附带两份纯域名种子：`seeds/proxy-domains.txt`（130 条）与 `seeds/direct-domains.txt`（69 条），
  内容按插件内置分类整理；批量导入时分别选择「代理 · 优先」与「直连 · 优先」即可。
  导出弹窗的 JSON 预览框最高 216px（短窗口随 28vh 收紧），内容超出时只在框内纵向滚动（头部固定），
  不会把弹窗撑高；预览区域可用键盘聚焦和滚动。
- **Agent 编辑**：模型通过 `search_relay_manage` 工具增删改规则；Agent 不能修改账号或默认账号，
  写入的条目会带机器人来源标记。旧版清单页里的两个编辑开关已移除；配置字段
  `agentCanEditProxy` / `agentCanEditDirect` 仍保留，默认开启，分别约束出口类型为代理 / 直连的规则；
  将规则在代理与直连之间移动时需要两侧权限都开启。

## 代理配置

在「设置 → 搜索中转」保存过账号后，规则选择**默认账号**时使用当前 `defaultAccountId`；
选择**指定账号**时固定使用该账号，不随默认账号变化。有账号时不再探测其他来源。没有账号时，
代理优先规则使用默认账号选项仍可沿用自动探测顺序，但固定代理需要先添加账号：`proxies` 配置 →
标准代理环境变量 → Windows 系统代理（启用时）→ 常见本地端口（7890/7897/10809/…），
多数情况不用配置。旧配置里的 `proxies`、`overrides` 以及拆分的域名规则字段在升级后仍能读取，
保存后会以统一的 `rules` 数组落盘。

> **环境变量是进程级的。** DSH 启动时会读取 `HTTPS_PROXY` / `HTTP_PROXY` 并给整个进程安装代理策略，
> 模型 API、搜索、MCP 都会走它。只想让本插件走代理时，请用 `proxies` 配置，不要给 DSH 设这些环境变量。

服务器端怎么搭、账号密码、TLS、SSH 隧道：见 [docs/PROXY-SERVER.md](docs/PROXY-SERVER.md)。
支持任何带 CONNECT + Basic 认证的 HTTP 代理（推荐 gost 或 tinyproxy），**不支持 SOCKS**。

在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 里覆盖插件行即可固定代理
（整行 config 替换，未写字段用默认值，DSH 会热加载该文件）：

```yaml
- id: search-relay
  name: dsh-search-relay
  config:
    proxies: ['https://203.0.113.10:8443']
    proxyUsername: alice
    proxyPassword: '换成你的强密码'   # 不需要 URL 编码
    mode: auto            # auto | direct | proxy | proxy-preferred | direct-preferred
    overrides:
      'api.github.com': proxy
```

本地代理相关配置：`localProxy`（默认 `true`）、`localProxyHost`（默认 `127.0.0.1`）、
`localProxyPort`（默认 `0`，随机端口）、`localProxyPrompt`（默认 `true`，把地址写进系统提示）。
设 `localProxy: false` 可完全关闭监听。

全部字段、路由表和错误码见 [docs/DETAIL.md](docs/DETAIL.md)。

## 目录结构

```text
dsh-search-relay/
├── package.json            # dsh.bundle.patch
├── cordis.patch.yml        # 插入插件行 + 把 web.fetchProvider 指向 relay
├── index.js                # Host 入口：注册 ctx.web fetch provider、本地代理、提示词
├── src/
│   ├── config.js           # 默认值、内置站点列表、永不抛错的校验
│   ├── routes.js           # 站点分类、override/NO_PROXY/私有地址、执行计划
│   ├── proxy-detect.js     # 配置 / 环境变量 / 系统代理 / 端口探测
│   ├── transport.js        # 零依赖 HTTP(S)：直连、CONNECT、解码、大小上限
│   ├── egress.js           # 竞速、回退、代理健康、主机记忆
│   ├── accounts.js         # 命名代理账号与 CONNECT 连通性测试
│   ├── manager.js          # 账号/规则/导入导出/Agent 权限的状态与校验
│   ├── host-api.js         # 设置页使用的 Host HTTP API
│   ├── agent-tool.js       # search_relay_manage Agent 工具
│   ├── local-proxy.js      # 给 AI 命令用的 loopback HTTP 代理
│   └── errors.js           # WEB_* 错误码
├── src/ui/                 # 设置页 React 源码、基础/补充样式与图标
├── scripts/build-client.mjs # 把 src/ui 源文件打成 client.js
├── client.js               # 构建产物，DSH Web 客户端加载
├── scripts/relayctl.mjs    # status / probe / route / fetch / download / proxy
├── docs/
│   ├── DETAIL.md           # 完整手册
│   ├── ARCHITECTURE.md     # 设计与内部实现
│   └── PROXY-SERVER.md     # gost/tinyproxy/squid 服务器搭建
└── locale/                 # 中英文显示元数据
```

## 开发

```powershell
node --version          # >= 20.11（DSH Desktop 自带 Node 24）
npm run build:client    # 改过 src/ui 源文件后重建 client.js
npm run check           # 语法检查
```

运行时零第三方依赖，只用 Node 内置模块（`node:http`、`node:https`、`node:tls`、
`node:zlib`、`node:net`、`node:child_process`、`node:fs`）。

## 安全说明

- 代理账号密码只生成 `Proxy-Authorization` 发给代理，不转发给目标站；provider 标签、
  `relayctl status` 和正常错误信息都会掩码，非法代理 URL 报错前也会去掉 userinfo。
  设置页保存在 profile `cordis.patch.yml` 的账号密码是明文的本机配置，请按凭据保护该文件；
  设置页 API 只返回 `hasPassword`，不把密码回传给渲染进程。
- Agent 工具只接受规则改动，并受配置里的 `agentCanEditProxy` / `agentCanEditDirect`（默认开启）
  约束；账号和默认账号只能由设置页修改，这两个配置字段只能通过配置文件修改。
- 自动模式下私有/回环地址保持直连；`fetch` 与 `download` 都拒绝公网页面重定向到字面私有地址，
  并统一规范化尾点及单独后缀（`localhost`、`*.local`、`*.internal`、`*.lan` 等）。这是**基于主机名的
  尽力检查，不解析 DNS，也不构成完整 SSRF 边界**：解析到私有 IP 的公网域名可能绕过静态判断。
- 本地 loopback 代理**没有认证**：同机其他进程也能使用它，从而复用你的上游代理凭据。
  多人共用机器请设 `localProxy: false`。
- 和官方 `http` provider 一样：不执行 JavaScript、不登录，只解码 HTML/文本类型。
- 跨域重定向会跟随（最多 `maxRedirects` 跳），所以 `github.com` → `raw.githubusercontent.com`
  不需要模型再发一次请求。

## License

MIT，见 [LICENSE](LICENSE)。变更记录见 [CHANGELOG.md](CHANGELOG.md)；
安全问题按 [SECURITY.md](SECURITY.md) 私下报告；贡献流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。
