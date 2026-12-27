# 搜索中转（dsh-search-relay · 渡口）

让 DeepSeek Harness 的 `web_fetch` 在**每一次请求**上自动决定走直连还是走本地代理。
它不设置进程级全局代理，也不是新的对外端口：只是一个 `ctx.web` 的 fetch provider，随 DSH 进程加载，
对模型调用 `web_fetch` 时的网页抓取生效；另外在本机 loopback 起一个只有本机能连的 HTTP 代理，
供 AI 自己写的命令使用（`localProxy: false` 可关闭）。模型请求、会话连接、其他工具都不受影响。
0.2.0 起还提供一个 DSH 设置页（**设置 → 搜索中转**）和 Agent 工具 `search_relay_manage`，用于管理多个代理账号、
默认账号和一个可导入导出的统一域名规则清单。

当前版本面向 DeepSeek Harness 0.4.x：`package.json` 的 `engines.dsh` 为
`^0.4.0-rc.1`，已在 `0.4.0-rc.1` 验证；更早的 DSH 版本会被版本兼容检查拒绝。

## 解决什么问题

不开代理时，`raw.githubusercontent.com` 直接连接被重置，`github.com` 能打开但经常很慢；
开代理客户端并切「全局」或 TUN 模式，又会把模型 API 的请求也带进代理，导致会话中断。
常见做法只有「全直连」或「全代理」两个极端。

搜索中转把选择权放到单个请求上：

- GitHub、Google、HuggingFace 等国外慢站/被墙站：优先走本地代理；
- 百度、B 站、DeepSeek 等国内站点：保持直连；
- 两边列表都没命中的站点：先直连，短暂等待后同时启动代理，谁先返回响应头用谁；
- 代理客户端没开、端口变了、进程挂了：自动回退直连，并在 30 秒内不再空等它；
- 某个站点上次哪条路成功：记住 10 分钟，下次直接走那条，不再重复试探。

## 安装后发生什么

1. 插件向 `ctx.web` 注册一个 id 为 `relay` 的 fetch provider；
2. 随包提供的 patch 把 `web` 这一行的 `fetchProvider` 设为 `relay`，于是 `web_fetch` 默认走中转；
3. 插件在本机 loopback 上启动一个 HTTP 代理，并通过系统提示告诉 AI 地址与用法，
   让 AI 自己写的 `git clone`、`pip install`、`curl`、Python 下载也能走同一套选路；
4. `web_search` 不变：搜索仍由 DeepSeek 的搜索 provider 提供，本来走国内接口，速度不受影响；
5. 想切回官方直连：侧栏 **插件 → Official → 网页搜索与获取 → 网页获取提供方** 里选择
   **本机直接获取**（id `http`），或在 profile 的 `cordis.patch.yml` 里覆盖 `web` 行；
   本插件不会覆盖用户自己的 patch 层。

## 路由规则

按以下顺序得出每个请求的「静态偏好」：

1. **统一的用户规则** `rules`：每条规则同时带出口类型 `exit`（`direct` / `proxy`）与回退策略
   `mode`（`priority` / `fixed`），代理出口另带 `accountId`（`null` 表示默认账号）。`mode: fixed`
   的规则按最长域名后缀匹配并严格只走该出口：直连固定只走直连；代理固定只走所选默认或指定账号，
   不回退、不使用其他账号。固定规则优于 `mode`、`overrides`、`NO_PROXY` 和私有地址判断；
2. **逐站点覆盖** `overrides`：显式 `direct` / `proxy` / `hedge`；
3. **`NO_PROXY` 绕过名单**：命中则直连；自动模式下不会再回退代理；
4. **本机与内网地址**：`localhost`、`127.0.0.0/8`、`10/8`、`172.16/12`、`192.168/16`、
   `169.254/16`、`100.64/10`、IPv6 回环/链路本地/ULA（含 IPv4-mapped 私有地址）、
   `.local` / `.internal` / `.lan`：直连（`mode: proxy*` 显式强制时代理优先）；
5. **用户优先规则与内置分类**：`mode: priority` 的用户规则与内置 proxy-first（130 条）/
   direct-first（69 条）列表按最长后缀一起竞争；同长度时用户规则胜出，因此代理优先或直连优先
   都可以覆盖任一方向的内置默认；
6. **内置分类**：proxy-first（130 条）优先代理，direct-first（69 条）优先直连；
7. 都没有命中：按 `strategy`（默认 `hedge`）。

然后合成执行计划：

| 模式 | 行为 |
|---|---|
| `auto`（默认） | 按上面的静态偏好；代理优先的站点失败或 5 秒仍无响应时回退直连；直连优先的站点失败或 2.5 秒无响应时回退代理；未知站点直连先跑、1.5 秒后代理并行竞速 |
| `direct` | 永远直连 |
| `proxy` | 永远走代理，检测不到代理则报错（不会静默直连） |
| `proxy-preferred` | 全部优先进代理，失败回退直连 |
| `direct-preferred` | 全部优先直连，失败回退代理 |

注意：`auto` 模式下私有地址强制直连；显式 `overrides` 可以覆盖这一条（测试与特殊隧道场景用）。
`mode: proxy` / `proxy-preferred` 是显式强制模式，会让私有地址也优先走代理。
用户规则的实际回退语义：

- 代理 + 优先：默认账号或指定账号作为主代理；失败或到 `proxyFallbackDelayMs` 时回退直连。
  指定账号失败时直接回退直连，不会先切到默认账号或其他账号；
- 代理 + 固定：只走所选默认账号或指定账号；失败不回退，也不随默认账号变化而改走其他账号；
- 直连 + 优先：先直连；失败或到 `directFallbackDelayMs` 时回退到代理，使用默认账号（无账号时用自动发现的代理）；
- 直连 + 固定：只走直连，不回退，探明的代理为 `null`。

`mode: fixed` 的用户规则不适用上面的 `mode` 表：它严格按规则的主出口执行，不使用任何回退或竞速。

### 竞速与回退

对每个计划，中转先发起首选线路；如果它快速失败，立刻启动另一条；如果它迟迟没有响应头，
到计划里的延时后并行启动另一条。**先拿到响应头的那条获胜**，另一条的连接立即取消，
响应体只从获胜线路读取一次。若响应体在收到任何字节之前被重置，会用另一条线路重试一次。

### 代理健康与主机记忆

- 连续 2 次「连不上代理」后，代理被标记为不健康 30 秒：期间自动模式只走直连，不再重复等它；
  407（账号/ACL 问题）和用户取消不算代理不可用；
- 回退成功的那条线路会被记为这个主机的首选，有效期 `learnMs`（默认 10 分钟）；
- 探测到的代理地址发生变化（换端口、客户端重开）会清空全部主机记忆，并重置健康计数。

## 代理从哪里来

**保存过命名账号后**，代理规则选择默认账号时使用 `defaultAccountId`，选择指定账号时只使用该账号，
不随默认账号变化。此时不再读取 `proxies`、环境变量、Windows 系统代理或本地端口探测。
所有代理都只用于本插件自己的请求。

**没有账号时**（升级前的配置，或删除了最后一个账号后），代理优先规则若选择默认账号，仍按顺序尝试并取第一个可用结果；
直连优先规则回退代理时也使用它。固定代理规则在保存时要求已有账号：

1. `proxies` 配置（`http://127.0.0.1:7890` 或简写 `127.0.0.1:7890`）；
2. 环境变量 `https_proxy` / `HTTPS_PROXY` / `http_proxy` / `HTTP_PROXY` / `all_proxy` / `ALL_PROXY`
   （注意：DSH 启动时也会读取这些变量并安装**进程级**代理策略，模型 API、搜索、MCP 都会受影响；
   只想让本插件走代理时，优先用 `proxies` 配置）；
3. Windows「系统代理」注册表项（仅当客户端确实勾选了系统代理，即 `ProxyEnable=1`）；
4. 常见本地端口探测：7890、7897、7891、10809、8080、3128、8888、8889、20171、2080。

服务器端怎么搭（gost / tinyproxy / squid / 3proxy、Basic 账号密码、TLS、SSH 隧道、
公网安全清单）见 [PROXY-SERVER.md](PROXY-SERVER.md)。

只有 `http://` 和 `https://` 代理可用；`socks5://` 会被跳过并记录原因（和 DSH 自带代理策略一致，
请填代理客户端提供的 HTTP/混合端口）。代理 URL 里的账号密码会转成 `Proxy-Authorization`，
只发给代理、不发给目标站；provider 标签、`relayctl status` 和正常错误路径都会掩码。
非法代理 URL 的解析错误也会先去掉 userinfo 再显示。

## 设置页、管理 API 与 Agent 工具

客户端在 DSH 的 `settings.section` 注册「搜索中转」分区（品牌名「渡口」，`client.js`，源码在 `src/ui/`），
通过 owner-only 的 Host 路由 `POST /api/dsh-search-relay/api` 读写状态。所有修改都经过
`RelayManager` 的同一套校验后，用 DSH 的 `configEditor` 写入当前 profile 的插件行配置；
热重载会重建路由。`buildState()` 绝不返回账号密码，只返回 `hasPassword`、默认标记和内存中的
最近一次测试结果。

账号与规则：

- `accounts` 条目为 `{ id, name, protocol, host, port, username, password }`，协议只接受
  HTTP / HTTPS（CONNECT），密码可留空。新增或编辑时留空密码保留已存值，`password: null` 清空。
  编辑不会把默认账号取消；有多个账号时不能删除默认账号；被任一代理规则指定为出口的账号不能删除
  （不论该规则是优先还是固定）。使用「默认账号」的**固定代理规则**（`mode: fixed`、`accountId: null`）
  也锁定当前默认账号，即使它是最后一个账号；把其他账号设为默认后规则随之改绑，旧账号才可删除。
  只剩一个账号时可以删除，随后 `accounts: []`、`defaultAccountId: null`，恢复自动代理发现。
- 第一个账号自动成为默认。`defaultAccountId` 在账号列表非空时必填，缺失或无效时归一化会回退到首个账号。
- 设置页只有一份规则清单，视图来自规范化后的 `rules` 数组。每条写入：
  `{ domain, exit: 'direct' | 'proxy', mode: 'priority' | 'fixed', accountId, source, createdAt, updatedAt, updatedBy }`。
  账号选择只对代理出口有意义（`accountId: null` = 默认账号）；直连出口总是存 `null`。
  新增追加到数组末尾，修改保留位置。修改或删除以原域名 `original.domain` 定位。
- 规则以精确域名唯一，重复保存会被拒绝；父子域名可以共存，按最长后缀优先。内置分类和 `overrides`
  不属于用户规则清单，仍在上述顺序中生效。
- 指定账号必须引用存在的账号；固定的代理规则在尚无任何代理账号时拒绝保存。出口为代理的规则不能
  用于本机/私有域名。`source`（`legacy` / `user` / `agent` / `import`）与创建/更新时间、更新者
  直接存于规则条目；导入的规则来源记为 `import`。旧版 `proxyFirstHosts` / `directFirstHosts` /
  `fixedRoutes` / `ruleMeta` 仍可读取并折算为 `rules`，之后写回规范格式时移除旧字段。
- 账号测试对目标 `ipinfo.io:443` 发一次 CONNECT；结果只保留在进程内存（重载后清空），不会改线路。
  编辑页支持对尚未保存的草稿测试，草稿结果不写入配置。
- 导入先经 `previewImport`：文本每行一个域名（空行与 `#` 注释忽略），JSON 必须是**域名字符串数组**
  （例如导出得到的 `["github.com", "api.github.com"]`）；旧版 `proxy` / `direct` 对象和规则对象数组
  不再接受。`previewImport` 校验与 `applyImport` 必须带同一组条件：`exit`（`proxy` / `direct`）、`mode`
  （`priority` / `fixed`）、`accountId`（代理规则传 `null`/`"default"` 表示默认账号，或已有账号 id；
  直连忽略该项并存为 `null`）。固定代理没有任何账号时拒绝；代理优先无账号仍可用自动发现。代理出口
  遇到本机或私有域名标为无效。每一项标记为 `new` / `conflict` / `duplicate` / `invalid`；应用时只
  添加 `new` 项，使用所选出口、策略与账号，来源 `import`、`updatedBy: user`。导入界面不展示预览列表、
  状态计数或说明框，只在无法解析时显示一条校验错误；主按钮数量/可用状态由后台校验结果决定。冲突、重复与无效跳过，
  不覆盖已有出口类型、回退策略、代理账号或来源。
- 导出 `exportDomains` 只返回匹配规则的**纯域名字符串数组**（不分组、不带 `version` / `proxy` /
  `direct` 包装，也不含出口、策略、账号、凭据或来源）。筛选条件：`exit` 为 `all` / `proxy` /
  `direct`，`mode` 为 `all` / `priority` / `fixed`，`account` 为 `all` / `default` / 具体账号 id。
  多项取交集；`exit: direct` 时忽略账号条件；指定账号只匹配明确引用该账号的代理规则（`default` 只
  匹配 `accountId: null`，不含直连或显式指定账号）。界面只导出域名 JSON，下载文件固定为
  `search-relay-domains.json`；之后导入时再统一选择出口、回退策略与代理账号。
- `agentCanEditProxy` / `agentCanEditDirect` 两个配置字段分别控制 Agent 对代理出口 / 直连出口规则的
  增删改（默认开启）；把规则改成另一出口时原出口和新出口都需要开启；
  设置页只保留顶部的视图切换、图标搜索、新增与导出，不再显示这两个旧版清单页开关。
  Agent 工具参数使用 `exit` / `mode` / `accountId` / `originalDomain`，只能
  `list` / `add_rule` / `update_rule` / `remove_rule`；不能改账号、默认账号或配置字段。

管理 API 的 `action` 白名单：`state`、`saveAccount`、`deleteAccount`、`setDefaultAccount`、
`saveRule`、`deleteRule`、`setAgentEdit`、`previewImport`、`applyImport`、`exportDomains`、
`testAccount`、`testAccountDraft`。成功返回 `{ ok: true, value }`；已知校验错误返回
`{ ok: false, error: { code, message } }`（HTTP 400），未知错误只记日志、不泄露堆栈或凭据。

## 本地中转代理（给 AI 自己写的命令/脚本用）

`web_fetch` 只覆盖模型抓网页；AI 写代码拉资源（`git clone`、`pip install`、`npm install`、
`curl`、`wget`、Python `requests`）走的是 shell，插件无法直接接管。为此插件会在本机
loopback 上再起一个**普通 HTTP 代理**，并把这个地址写进系统提示，让模型自己知道：

- 地址形如 `http://127.0.0.1:<随机端口>`，只监听 `127.0.0.1`；
- AI 在执行下载类命令时会按提示给该命令设置 `HTTPS_PROXY` / `HTTP_PROXY`，或给工具传
  `--proxy` / `git -c http.proxy=...` / `requests proxies=...`；
- 这个本地代理与 `web_fetch` 使用同一套选路（国内直连、国外走上游代理、失败回退）；
  普通 `http://` 的 GET/HEAD 也会在配置的延时后并行启动后备线路，并受整体请求超时约束，
  上游代理的账号密码只保存在插件里，AI 的代码里不需要、也拿不到；
- 提示词片段示例（实际会填入真实端口）：
  > A local egress proxy runs at http://127.0.0.1:PORT. … When a command or script you run must
  > download from a slow or blocked site (git clone, pip install, npm install, curl, wget,
  > Python requests), route it through this proxy: set HTTPS_PROXY and HTTP_PROXY …

配置：`localProxy`（默认 `true`）、`localProxyPort`（默认 `0` 随机）、
`localProxyPrompt`（默认 `true`，关掉后 AI 不会从提示里得知地址）。
不想让 AI 用本地代理就设 `localProxy: false`；只想手动用可以运行
`node scripts/relayctl.mjs proxy`（不需要 DSH）。
注意：本地代理无认证，同机其他程序也能使用；个人机器可接受，多人共用机器请自行评估。

## 配置

行配置写在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml` 里（也可以用本包自己的 patch 默认值）。
改配置通常几秒内生效，不需要重启；**替换/升级插件源码**后需要重启一次 DSH 加载新模块
（或触发一次 profile 重新组合，DSH 会对比 `link:` 包的文件并热替换）。

```yaml
# C:\Users\<你>\.dsh\profiles\desktop\cordis.patch.yml
# 覆盖插件行配置（整行 config 替换，未写的字段用默认值）
- id: search-relay
  name: dsh-search-relay
  config:
    mode: auto
    proxies: ['http://127.0.0.1:7890']
    accounts:
      - id: office
        name: 办公网
        protocol: http
        host: 203.0.113.10
        port: 8443
        username: alice
        password: '换成你的强密码'
    defaultAccountId: office
    rules:
      - domain: example.com
        exit: direct
        mode: fixed
        accountId: null
      - domain: api.example.com
        exit: proxy
        mode: priority
        accountId: office
```

全部字段：

| 字段 | 默认 | 说明 |
|---|---|---|
| `mode` | `auto` | 见上表 |
| `accounts` | `[]` | 命名代理账号 `{ id, name, protocol, host, port, username, password }`；非空时替代自动代理发现 |
| `defaultAccountId` | `null` | 默认账号 id；账号非空时必选，缺失/无效回退首个账号；无账号时为 `null` |
| `rules` | `[]` | 统一域名规则 `{ domain, exit: 'direct' \| 'proxy', mode: 'priority' \| 'fixed', accountId, source?, createdAt?, updatedAt?, updatedBy? }`；账号/来源/时间元数据由设置页与工具自动写入 |
| `agentCanEditProxy` | `true` | 是否允许 Agent 增删改出口为代理的规则 |
| `agentCanEditDirect` | `true` | 是否允许 Agent 增删改出口为直连的规则 |
| `proxies` | `[]` | 显式代理地址列表，按顺序 |
| `proxyUsername` | `''` | 给 `proxies` 中没写账号的地址补用户名 |
| `proxyPassword` | `''` | 配合 `proxyUsername` 的密码（免 URL 编码，可含任意字符） |
| `proxyEnv` | `true` | 读取标准代理环境变量 |
| `useEnvNoProxy` | `true` | 读取 `NO_PROXY` 作为直连名单 |
| `systemProxy` | `true` | 读取 Windows 系统代理设置 |
| `probePorts` | 10 个常见端口 | 无代理配置时探测的本地端口 |
| `probeTimeoutMs` | `350` | 单端口探测超时 |
| `detectCacheMs` | `60000` | 探测结果缓存时长 |
| `proxyFirstHosts`（旧） | `[]` | 升级兼容输入；缺失 `rules` 时折算为代理优先规则；保存后写回 `rules` |
| `directFirstHosts`（旧） | `[]` | 升级兼容输入；缺失 `rules` 时折算为直连优先规则 |
| `fixedRoutes` / `ruleMeta`（旧） | `[]` / `{}` | 升级兼容输入；固定规则折算为 `mode: fixed`，元数据并入对应规则 |
| `overrides` | `{}` | 逐站点覆盖：`{ "example.com": "proxy" }` |
| `strategy` | `hedge` | 未知站点策略：`hedge` / `direct-first` / `proxy-first` |
| `hedgeDelayMs` | `1500` | 未知站点启动第二条线路的延时 |
| `proxyFallbackDelayMs` | `5000` | 代理优先时回退直连的延时 |
| `directFallbackDelayMs` | `2500` | 直连优先时回退代理的延时 |
| `requestTimeoutMs` | `25000` | 整次抓取总预算（含重定向/重试） |
| `maxRedirects` | `5` | 最多跟随的重定向跳数；允许跨域，但拒绝从公网跳到私有地址 |
| `maxResponseBytes` | `5000000` | 解压后响应体字节上限 |
| `maxBodyChars` | `100000` | 解码后文本字符上限 |
| `userAgent` | `deepseek-harness/dsh-search-relay 0.2.0` | 请求 UA |
| `learnMs` | `600000` | 主机记忆有效期；`0` 关闭 |
| `logDecisions` | `true` | 成功页记录最终线路（fallback 另记一条）；重定向各跳不逐条记，reason 用 `relayctl route` 看 |
| `localProxy` | `true` | 在本机 loopback 启动 HTTP 代理，供 AI 写的命令/脚本使用 |
| `localProxyHost` | `127.0.0.1` | 只接受 loopback 地址；`localhost` 会归一化为 `127.0.0.1` |
| `localProxyPort` | `0` | 本地代理端口；`0` 为随机空闲端口，必须是整数 |
| `localProxyPrompt` | `true` | 通过系统提示告诉模型本地代理地址与用法 |

非法值不会让插件失败：类型错误会退回默认值并在日志里给出 warning；`proxies` 条目在使用时校验，
非法 URL 只会让该次抓取失败，不会拖垮整个插件。

## 命令行自检

项目自带一个无需 DSH 的 CLI，方便排查网络：

```powershell
node scripts/relayctl.mjs status
node scripts/relayctl.mjs route https://github.com/owner/repo
node scripts/relayctl.mjs fetch https://api.github.com/zen --json
node scripts/relayctl.mjs fetch https://raw.githubusercontent.com/... --proxy http://127.0.0.1:7890
node scripts/relayctl.mjs download "<文件地址>" ".\gost.tar.gz"   # 二进制下载，走同一套选路
node scripts/relayctl.mjs proxy                                  # 单独启动本地中转代理
```

`route` 会打印静态判断、执行计划、探测到的代理及来源；`fetch` 会打印实际走的线路、
耗时、状态码与截断情况；`download` 会保存文件并报告实际线路；`proxy` 会留在前台运行，
输出形如 `http://127.0.0.1:PORT` 的地址，供 `HTTPS_PROXY=... git clone` 直接使用。
加 `--json` 便于脚本处理。

## 错误码

`WEB_INVALID_URL`、`WEB_BLOCKED_URL`、`WEB_FETCH_TOO_LARGE`、`WEB_FETCH_TIMEOUT`、
`WEB_ABORTED`、`WEB_REDIRECT_BLOCKED`、`WEB_UNSUPPORTED_CONTENT_TYPE`、`WEB_PROVIDER_ERROR`。
两条线路都失败时，错误信息会同时列出 `direct:` 与 `proxy(地址):` 的原因，方便直接定位。

## 限制

- **工具层只覆盖 `web_fetch`**。`web_search` 走 DeepSeek 的搜索接口，本来就是国内直连；
  模型 API、MCP、插件市场等请求完全不受本插件影响，也不会因为开代理而中断会话。
  模型自己写的命令通过本地 loopback 代理覆盖，但插件不会强制拦截或改写命令参数。
  如果 `web_search` 本身报鉴权错误（例如 `HTTP 401`），那是 DeepSeek 搜索凭据的问题，
  与本插件无关，需要到「模型」页检查对应的 API Key 或改用能正常鉴权的搜索 provider。
- **`web_fetch` 只能读文本网页**，不能下载二进制；需要下载文件时用
  `node scripts/relayctl.mjs download <url> <文件>`，它和 `web_fetch` 走同一套选路逻辑。
- **不支持 SOCKS / PAC / 系统 PAC 脚本**；请填代理客户端的 HTTP 或混合端口。
- **不执行 JavaScript**，不支持需要登录或强 JS 渲染的页面，不支持 PDF（与官方 `http` provider 一致）。
- **私有地址默认直连**（`auto`/`direct`；`mode: proxy*` 或显式 override 可改变），因为代理通常无法访问本机/内网服务。
- **重定向不允许从公网跳到字面私有地址**，`fetch` 与 `download` 使用同一检查；主机名先统一小写、
  去尾点，私有后缀包含裸 `local` / `internal` / `lan`。这是不解析 DNS 的静态尽力检查，不是完整
  SSRF 边界：解析到回环/内网 IP 的公网域名可能绕过。私有到私有的跳转仍然允许。
- **HTTPS 代理拦截证书**：如果代理做了 TLS 中间人，需在启动 DSH 前设置
  `NODE_EXTRA_CA_CERTS` 指向它的根证书。
- **竞速会产生少量重复请求**（未知站点、代理与直连都在跑时），只到响应头为止，不重复下载正文。

## 验证与回退

安装或升级插件后**重启一次 DSH**（只改配置不需要），然后：

1. 新开一个会话，让模型抓取 `https://github.com/...` 或
   `https://raw.githubusercontent.com/...`，再抓一个国内页面；
2. 直接问模型「搜索中转的本地代理地址是多少」——它应该能从系统提示里答出
   形如 `http://127.0.0.1:PORT` 的地址；
3. 让模型「用中转代理把一个 GitHub 仓库 clone 下来」，它应该给命令设置
   `HTTPS_PROXY` / `HTTP_PROXY` 后执行；
4. 手工排查：`node scripts/relayctl.mjs status`、`route <url>`、`fetch <url> --json`，
   或 `node scripts/relayctl.mjs proxy` 单独起本地代理用 `curl -x` 验证。
5. 打开 **设置 → 搜索中转**：添加账号并测试连通性；新增代理/直连、优先/固定组合及「默认账号 /
    指定账号」选择，确认同一清单显示正确；导入带冲突的种子应只新增未冲突项；导出 JSON 不应包含账号或密码。

回退二选一（**不要只禁用 `search-relay` 这一个插件行**）：

1. 侧栏 **插件 → Official → 网页搜索与获取 → 网页获取提供方** 里选回
   **本机直接获取**（id `http`）；
2. 或者在插件管理里移除整个 `dsh-search-relay` bundle。

原因：本 bundle 的 patch 同时把 `web` 行的 `fetchProvider` 指向 `relay`。只禁用插件行而
不切回 provider，配置会指向一个未加载的 provider，之后所有 `web_fetch` 都会报
`WEB_PROVIDER_CONFIGURED_MISSING`。移除整个 bundle 或切回 `http` 都能回到原状。
不想让 AI 用本地代理但仍保留网页中转时，把 `localProxy` 设为 `false` 即可。
