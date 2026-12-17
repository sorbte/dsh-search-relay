# 服务器端代理怎么搭（HTTP 代理 + Basic 认证）

搜索中转不替你做线路判断：选直连还是走代理由插件侧决定，上游只需要一个**标准 HTTP 正向代理**。
所以服务器端**不需要**装 VPN/梯子协议服务端，只要一个支持 `CONNECT` + `Basic` 认证的 HTTP 代理。
一个人用的话，一个账号、一个强密码就够了。

## 一、它到底用什么协议

| 环节 | 协议 |
|---|---|
| DSH → 代理 | HTTP/1.1 正向代理（forward proxy） |
| 抓 `https://` 网页 | `CONNECT host:443` 建隧道，再在隧道里做正常的 TLS |
| 抓 `http://` 网页 | absolute-form 请求行（`GET http://host/path HTTP/1.1`）发给代理 |
| 代理本身 | `http://`（明文）或 `https://`（TLS 到代理，推荐公网使用） |
| 认证 | `Proxy-Authorization: Basic base64("用户名:密码")` |

**只支持 HTTP Basic**，不支持 Digest / NTLM / Bearer / 客户端证书。
**不支持 SOCKS4/5、Shadowsocks、WireGuard、PAC、HTTP/2 代理、UDP**。
代理凭据只发给代理，绝不转发给目标网站；provider 标签、`relayctl status` 和正常错误输出都会掩码，
非法代理 URL 的报错也会先去掉 userinfo。

> 如果你现在的服务器跑的是 Xray/VLESS/Shadowsocks 这类协议，搜索中转不能直连它们；
> 要么在同一台服务器上加一个 HTTP 代理（下面 A/B/C），要么在本机用 Clash 之类客户端
> 暴露 HTTP/混合端口，再把插件指向 `127.0.0.1:7890`（见第四节）。

## 二、推荐：gost（单文件，自带 TLS 和认证）

gost 一个二进制就同时提供 HTTP 代理、Basic 认证、TLS。官方文档：
<https://gost.run/en/tutorials/protocols/http/>、<https://gost.run/en/tutorials/tls/>。

### 选型建议（轻便 / 安全 / 快）

| 方案 | 轻便 | 安全 | 速度 | 适合谁 |
|---|---|---|---|---|
| **gost + TLS** | ★★★★★ 单静态二进制 | ★★★★☆ TLS + Basic | ★★★★★ 单跳、Go、几乎零排队 | 首选，绝大多数人 |
| **tinyproxy + SSH 隧道** | ★★★★★ C 程序、内存几 MB | ★★★★★ 公网零端口暴露 | ★★★★☆ SSH 多路复用 | 有 SSH 就行、没有域名/证书 |
| squid | ★★☆☆☆ 较重、配置多 | ★★★★☆ 可配 TLS | ★★★★☆ | 已有 squid 运维经验或多人共用 |
| 3proxy | ★★★★★ 极小 | ★★★☆☆ 无原生 TLS | ★★★★☆ | Windows 服务器、极简需求 |

结论：**一个人用，优先 gost（TLS + Basic）**；如果你不想在公网暴露代理端口，
**tinyproxy 只监听 127.0.0.1 + SSH 本地转发**是最安全、也最省心的组合。squid 功能全但对
"轻便"不友好，3proxy 没有原生成 TLS 支持。

### 1. 安装

从 <https://github.com/go-gost/gost/releases> 下载对应系统的压缩包（Linux 一般是
`gost_3.x.x_linux_amd64.tar.gz`），解压后把 `gost` 放到 `/usr/local/bin/`：

```bash
sudo install -m 0755 gost /usr/local/bin/gost
gost -V
```

> 服务器访问 GitHub 慢的话，先在本机下载，再 `scp` 上去即可。

### 2. 证书（TLS 代理才需要）

公网使用时强烈建议启用 TLS，否则 Basic 密码在网络上是可被嗅探的（只是 base64，不是加密）。
最省事是用域名 + Let's Encrypt：

```bash
sudo apt install certbot
sudo certbot certonly --standalone -d proxy.example.com
# 得到 /etc/letsencrypt/live/proxy.example.com/fullchain.pem 和 privkey.pem
```

没有域名也可以先自签（客户端要额外信任，见本节第 6 小节路线 B）。**必须把服务器 IP 写进 SAN**：
插件按 IP 连接时 Node 只匹配 `IP Address` SAN，只写 CN 会报 `ERR_TLS_CERT_ALTNAME_INVALID`。

```bash
sudo mkdir -p /etc/gost
SERVER_IP=203.0.113.10   # 换成你的公网 IP
sudo openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -keyout /etc/gost/key.pem -out /etc/gost/cert.pem \
  -subj "/CN=$SERVER_IP" \
  -addext "subjectAltName=IP:$SERVER_IP"
```

之后 DSH 侧把这张证书作为受信任 CA（`NODE_EXTRA_CA_CERTS`），见本节第 6 小节路线 B。

### 3. 启动（带认证的 HTTPS 代理）

```bash
gost -L "http+tls://alice:换成你的强密码@:8443?certFile=/etc/letsencrypt/live/proxy.example.com/fullchain.pem&keyFile=/etc/letsencrypt/live/proxy.example.com/privkey.pem"
```

- `http+tls` = HTTP 代理 + TLS 监听，插件里写 `https://alice:密码@服务器IP:8443`；
- 只要明文代理就用 `gost -L http://alice:密码@:18443`，插件写 `http://...`（公网不建议明文）；
- URL 里的密码含 `@ : / ? &` 等字符时，改用 `auth` 参数（base64）：
  `echo -n user:pass | base64` 后写 `http://:18443?auth=dXNlcjpwYXNz`。

systemd（`/etc/systemd/system/gost-proxy.service`）：

```ini
[Unit]
Description=gost HTTP proxy
After=network-online.target

[Service]
ExecStart=/usr/local/bin/gost -L "http+tls://alice:换成你的强密码@:8443?certFile=/etc/letsencrypt/live/proxy.example.com/fullchain.pem&keyFile=/etc/letsencrypt/live/proxy.example.com/privkey.pem"
Restart=always
RestartSec=3
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now gost-proxy
sudo ufw allow 8443/tcp        # 或只允许你家宽 IP：sudo ufw allow from 1.2.3.4 to any port 8443
```

### 4. 先在服务器外验证

```bash
# 明文代理（公网不建议，仅内网/隧道用）
curl -x "http://alice:密码@服务器IP:18443" https://api.ipify.org
# TLS 代理（自签证书加 --proxy-insecure）
curl -x "https://alice:密码@服务器IP:8443" https://api.ipify.org
```

返回的 IP 应该是服务器 IP。

### 5. 提速：开 BBR（长肥线路效果明显）

"快不快"主要取决于 VPS 线路和出口带宽，其次才是代理软件。服务器上开 BBR 能显著改善
中国到海外高延迟/有丢包链路的吞吐：

```bash
echo 'net.core.default_qdisc=fq' | sudo tee -a /etc/sysctl.conf
echo 'net.ipv4.tcp_congestion_control=bbr' | sudo tee -a /etc/sysctl.conf
sudo sysctl -p
sysctl net.ipv4.tcp_congestion_control   # 应输出 bbr
```

另外：保持**单级代理**（别在 gost 后面再套一层），选离你近、回程线路好的机房；
用 `mtr`/`nexttrace` 看回程丢包，比换软件更有用。

### 6. 没有域名和证书怎么办

两条实用路线，都不需要买域名：

#### 路线 A：SSH 隧道（零证书，最安全，推荐）

代理只监听服务器 `127.0.0.1`，本机用 SSH 做本地端口转发。公网只暴露 SSH（本来就有），
代理端口完全不对外。详见第三节 tinyproxy 部分，最短版本：

```bash
# 服务器 /etc/tinyproxy/tinyproxy.conf
Port 18443
Listen 127.0.0.1
Allow 127.0.0.1
```

```powershell
# 本机（Windows 自带 OpenSSH），保持这个窗口，或用任务计划开机运行
ssh -N -L 18888:127.0.0.1:18443 -o ServerAliveInterval=30 user@服务器IP
```

插件里写 `proxies: ['http://127.0.0.1:18888']`，不需要账号密码（SSH 已负责认证和加密）。
代价：要维护一条 SSH 连接；休眠/换网断线后重新连上即可（断线期间中转会自动回退直连）。

#### 路线 B：自签证书 + NODE_EXTRA_CA_CERTS（不需要域名，直连）

**不要用 gost 自动生成的自签证书**——它每次启动都会变。自己签一张长期固定的证书，
把公钥证书装进本机 Node 的信任列表即可。

服务器上生成证书（把 IP 换成你的服务器公网 IP；以后换 IP 要重签）：

```bash
sudo mkdir -p /etc/gost
sudo openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -keyout /etc/gost/key.pem -out /etc/gost/cert.pem \
  -subj "/CN=dsh-relay" \
  -addext "subjectAltName=IP:203.0.113.10"
```

启动 gost（TLS + Basic 认证）：

```bash
gost -L "http+tls://alice:换成强密码@:8443?certFile=/etc/gost/cert.pem&keyFile=/etc/gost/key.pem"
```

本机 Windows：把**公钥证书**拷回来，并设为 DSH 进程启动时的额外信任证书：

```powershell
scp root@203.0.113.10:/etc/gost/cert.pem C:\dsh\relay-cert.pem
setx NODE_EXTRA_CA_CERTS "C:\dsh\relay-cert.pem"
# 然后完全退出 DeepSeek Harness（托盘退出），重新打开
```

插件配置：

```yaml
- id: search-relay
  name: dsh-search-relay
  config:
    proxies: ['https://203.0.113.10:8443']
    proxyUsername: alice
    proxyPassword: '换成强密码'
```

验证（新开一个 PowerShell，让 `setx` 生效）：

```powershell
node scripts/relayctl.mjs fetch https://api.ipify.org --proxy "https://alice:密码@203.0.113.10:8443"
# route 应为 proxy，返回的 IP 应为服务器 IP
```

说明：`NODE_EXTRA_CA_CERTS` 只是**额外多信任这一张证书**，不是关闭校验。相当于把这张自签
证书钉在本机：被动嗅探被 TLS 挡住，主动冒充需要拿到服务器的私钥。代价是证书/服务器 IP
变更后要重新拷贝一次；该环境变量会让同机其他 Node/Electron 程序也信任这张证书（只多信任
你自己的证书，风险很小）。DSH 桌面版和系统 Node 都实测支持这个变量。

**换客户端电脑**：把同一张 `cert.pem`（公钥证书）复制过去即可，**不需要重新签名**；
每台机器各设一次 `NODE_EXTRA_CA_CERTS` 指向该文件，然后重启 DSH。私钥 `key.pem`
只留在服务器上，永远不要拷到客户端（也不需要，客户端不提供客户端证书）。

**"换 IP"要分清是哪一端**：

- **服务器公网 IP 变了**：证书校验的是服务器身份。如果证书里写的是 `IP:203.0.113.10`
  这种 IP SAN，新 IP 与证书不匹配，必须重签一张并把新的 `cert.pem` 覆盖到每台客户端
  （环境变量路径不变，不用改配置；如果插件里填的也是 IP，还要改 `proxies`）。
  **强烈建议把自签证书签给域名而不是 IP**（例如 DuckDNS 名）：
  ```bash
  -addext "subjectAltName=DNS:yourname.duckdns.org"
  ```
  这样服务器换 IP 只要更新 DuckDNS/DDNS 记录，证书完全不用动，客户端零操作。
- **客户端 IP 变了**（家里宽带换 IP、笔记本出门）：**不影响证书**，因为客户端 IP 不参与
  服务器证书校验。只有你在服务器防火墙上做了“只允许某个客户端 IP”的白名单时，才需要改
  防火墙规则，和证书无关。

#### 路线 C：白嫖一个域名再签 Let's Encrypt（可选）

`sslip.io` / `nip.io` 这类服务把 IP 编进域名，例如服务器 IP `203.0.113.10` 可以用
`203.0.113.10.sslip.io` 访问。于是可以：

```bash
sudo certbot certonly --standalone -d 203.0.113.10.sslip.io
```

拿到公网信任的证书后按第二节配 gost，插件写 `https://203.0.113.10.sslip.io:8443`。
缺点：依赖第三方 DNS、需要 80 端口、续期要重跑；追求稳定还是 A/B。

#### 不要这样做

- **公网裸跑明文 HTTP 代理 + Basic 密码**：链路上的中间人可以直接读到密码，也更容易被
  探测/干扰；
- 用 gost 的自动自签证书：指纹每次变，客户端没法固定信任。

## 三、备选：tinyproxy / squid / 3proxy

### tinyproxy（配置最少，纯 HTTP，适合配 SSH 隧道）

```bash
sudo apt install tinyproxy
```

`/etc/tinyproxy/tinyproxy.conf` 关键几行：

```conf
Port 18443
# 只监听本机，配合 SSH 隧道最安全；要公网改成 0.0.0.0
Listen 127.0.0.1
BasicAuth alice 换成你的强密码
# 公网监听时改成自己的来源 IP，或 0.0.0.0/0
Allow 127.0.0.1
```

```bash
sudo systemctl restart tinyproxy
```

tinyproxy 1.10.0+ 已支持 `BasicAuth`（Ubuntu 22.04/24.04 自带版本都满足）。它不支持 TLS 到客户端，
所以更适合“只监听 127.0.0.1 + SSH 隧道”的用法：

```bash
# 本机执行：把服务器的 18443 映射到本机 18888
ssh -N -L 18888:127.0.0.1:18443 user@服务器
```

插件里写 `http://127.0.0.1:18888`（SSH 已经负责加密和登录，代理本身可以不要密码）。

### squid（最成熟，配置略重）

```bash
sudo apt install squid apache2-utils
sudo htpasswd -c /etc/squid/passwd alice     # 按提示输入密码
```

`/etc/squid/squid.conf` 增加（放在文件前部即可）：

```conf
http_port 18443
auth_param basic program /usr/lib/squid/basic_ncsa_auth /etc/squid/passwd
auth_param basic realm dsh-search-relay
acl authenticated proxy_auth REQUIRED
http_access allow authenticated
http_access deny all
```

```bash
sudo systemctl restart squid
sudo ufw allow 18443/tcp
```

插件写 `http://alice:密码@服务器IP:18443`。squid 也支持 `https_port` 做 TLS 代理，
但需要额外配置证书，个人用不如 gost 省事。

### 3proxy（轻量，Windows/Linux 都能跑）

```conf
# /etc/3proxy/3proxy.cfg
daemon
maxconn 64
nserver 1.1.1.1
nserver 8.8.8.8
nscache 65536
timeouts 1 5 30 60 180 1800 15 60
users alice:CL:换成你的强密码
auth strong
allow alice
deny *
proxy -p18443
```

`CL` 表示明文密码。`sudo systemctl enable --now 3proxy`。插件写 `http://alice:密码@服务器IP:18443`。
（3proxy 认证走的也是 Basic；不要同时开 SOCKS 端口的匿名访问。）

## 四、已有梯子协议的情况

如果你的服务器只跑 VLESS / Trojan / Shadowsocks / SSH 这类协议：

1. **本机客户端方案（推荐，改动最小）**：让本机的 Clash/mihomo/v2rayN 以**规则模式**运行
   （不要全局/TUN），它会在 `127.0.0.1` 上暴露 HTTP 或 mixed 端口（常见 7890/7897/10809）。
   插件指向这个端口即可：
   ```yaml
   proxies: ['http://127.0.0.1:7890']
   ```
   搜索中转只把"该走代理的网页请求"送进去，国内站点和模型请求仍然直连 —— 这正好替代
   "开全局导致会话中断"的做法。
2. **服务器加一层 HTTP 代理**：在同一台服务器上按第二节装 gost（和现有协议互不冲突，
   各占一个端口），插件直接连服务器的 HTTP/TLS 代理，本机不用开客户端。

## 五、插件里怎么填（账号密码）

行配置在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml`（Windows 是
`C:\Users\<你>\.dsh\profiles\desktop\cordis.patch.yml`），DSH 会热加载：

```yaml
- id: search-relay
  name: dsh-search-relay
  config:
    # 服务器 TLS 代理（gost http+tls）
    proxies: ['https://203.0.113.10:8443']
    # 账号密码分开写：不用给密码做 URL 编码，含 @ : / # 等字符也没问题
    proxyUsername: alice
    proxyPassword: '换成你的强密码'
    # 远程代理建议把未知站点也优先走代理；内置国内列表仍然直连
    strategy: proxy-first
    mode: auto
```

也可以把账号密码直接写进 URL（密码要做百分号编码）：

```yaml
proxies: ['https://alice:换成你的强密码@203.0.113.10:8443']
```

- 密码含 `@ : / # ? %` 等字符要 URL 编码，例如 `p@ss:word` → `p%40ss%3Aword`；
- **不要**为了方便把代理写进 `HTTPS_PROXY` / `HTTP_PROXY` 环境变量：DSH 启动时会读取它们并安装
  **进程级**代理策略，模型 API、搜索、MCP 都会走这个代理，正好违背“只让网页走代理”的初衷。
  只给本插件用就写 `proxies` 配置。
- 先用 CLI 验证，不进 DSH 也能测：
  ```powershell
  node scripts/relayctl.mjs fetch https://api.ipify.org --proxy "https://alice:密码@203.0.113.10:8443"
  node scripts/relayctl.mjs status
  ```
  输出应显示 `route=proxy`，且响应正文里的 IP 是服务器出口 IP
  （`fetch --json` 不含正文；要看出口 IP 就不加 `--json`，它会在正文预览里显示。）
- 改 profile 配置通常几秒内生效；**替换/升级插件源码**后才需要重启一次 DSH。

## 六、安全清单

- **公网必须 TLS 或 SSH 隧道**：Basic 密码在明文 HTTP 代理里可被中间人抓到；
- 强随机密码，只建一个账号；能限制来源 IP 就限制（防火墙 / tinyproxy `Allow` / 3proxy ACL）；
- 代理端口别用 3128/8080 这种被扫描最多的默认值（下面的 tinyproxy/squid 示例端口只是示意，实际请换掉）；
- 不要把它做成开放代理（无认证 + 0.0.0.0）；
- 如果代理做了 TLS 中间人（一般不会），需要在启动 DSH 前设置 `NODE_EXTRA_CA_CERTS` 指向其根证书；
  普通 CONNECT 隧道代理不涉及；
- 插件不会把 `Proxy-Authorization` 发给目标网站；`relayctl status` 里代理地址的账号密码也会掩码。

## 七、排错

| 现象 | 原因 |
|---|---|
| `proxy authentication required (HTTP 407)` | 账号密码不对，或服务器用的是 Digest/NTLM（不支持，改 Basic） |
| `UNABLE_TO_VERIFY_LEAF_SIGNATURE` / 证书错误 | 用了自签 TLS 代理，需 `NODE_EXTRA_CA_CERTS`，或换公网证书 |
| `TLS handshake ... through the proxy failed` | 代理隧道通了但目标 TLS 失败；多半是目标被服务器所在网络重置 |
| 代理连不上后仍然能抓页面 | 正常：自动回退了直连，日志会显示 `switched to direct` |
| 网站返回 403 / 人机验证 | 服务器 IP 被网站风控（数据中心 IP 常见），换 IP 或对该站加 `overrides` 走别的线路 |
| SOCKS 地址被跳过 | 只支持 `http://` / `https://` 代理，用客户端提供的 HTTP/mixed 端口 |

## 八、常见问题

### Q1：AI 下载文件、拉代码可以走这个中转吗？

**可以，但 AI 写的代码需要主动带上代理。** 插件会在本机 loopback 上起一个普通 HTTP 代理
（类似 `127.0.0.1:随机端口`），并把地址和用法写进系统提示。AI 在写
`git clone` / `pip install` / `npm install` / `curl` / `wget` / Python `requests` 时，
会按提示给命令设置 `HTTPS_PROXY` / `HTTP_PROXY`，或传工具自己的代理参数。

- 上游代理的账号密码只保存在插件里，AI 的代码和输出里不需要出现；
- 这不是强制拦截：DSH 不允许改写工具参数，也没有给 shell 注入 `HTTP_PROXY` 的入口，
  所以靠的是"系统提示 + 本地代理地址"，AI 偶尔忘了就提醒它一句"走中转代理"；
- 需要一次性下载二进制时，也可以直接：

  ```powershell
  node scripts/relayctl.mjs download "<下载地址>" ".\gost.tar.gz"
  ```

  它会像 `web_fetch` 一样选直连/代理；
- 本地代理默认随插件启动，只监听 `127.0.0.1`、无认证；不想让 AI 用可设
  `localProxy: false`，只想手动用可运行 `node scripts/relayctl.mjs proxy`。

> 本地代理随插件启动，只监听 `127.0.0.1`、无认证；改配置通常几秒内生效，
> 只有替换/升级插件源码后才需要重启一次 DSH。

### Q2：走代理访问 HTTPS 会受影响吗？

**不会。** HTTPS 走的是 `CONNECT` 隧道，TLS 是端到端加密的：代理只转发加密字节，
看不到、也改不了网页内容和证书；证书校验仍然发生在 DSH 与目标网站之间。

只有两种情况需要额外处理：

- 代理做了 **TLS 中间人**（一般家用代理不会）：启动 DSH 前设 `NODE_EXTRA_CA_CERTS` 指向其根证书；
- 用的是 **自签证书的 HTTPS 代理端点**（`https://` 代理）：同样需要 `NODE_EXTRA_CA_CERTS`，
  所以公网建议用 Let's Encrypt 证书，或者干脆用明文代理 + SSH 隧道。

抓取本身只支持 HTTP/1.1，不执行 JavaScript；这部分和官方 `http` provider 的限制一致。
HTTPS 代理端点会多一层 TLS，对文本网页的耗时影响可以忽略。

### Q3：多台机器使用，自签证书要每台装一遍吗？

对，自签证书在多机场景确实麻烦：每台机器都要放证书 + 设 `NODE_EXTRA_CA_CERTS`，
服务器换 IP 还要重来一遍。多机时按优先级选：

1. **上公网信任的证书（最省心，一次解决所有设备）**
   不用买域名也能做：用免费 DuckDNS 子域名 + acme.sh 的 DNS-01 验证（不需要 80 端口），
   或 `sslip.io` 这类把 IP 编进域名的服务 + certbot HTTP-01。之后所有机器、浏览器、curl、
   Python 默认就信任，DSH 上只需要填同一个 `https://域名:8443`，证书续期也自动。
   有预算的话买个几美元/年的域名最稳（DuckDNS/sslip 的 DNS 在国内偶尔不稳）。

   DuckDNS + acme.sh 示例（服务器上执行）：

   ```bash
   # 1) 在 duckdns.org 注册 yourname.duckdns.org 并拿到 token，把域名指向服务器 IP
   curl "https://www.duckdns.org/update?domains=yourname&token=TOKEN&ip=203.0.113.10"

   # 2) 用 acme.sh 申请证书（DNS-01，不需要开 80 端口）
   curl https://get.acme.sh | sh -s email=you@example.com
   export DuckDNS_Token="TOKEN"
   ~/.acme.sh/acme.sh --set-default-ca --server letsencrypt
   ~/.acme.sh/acme.sh --issue --dns dns_duckdns -d yourname.duckdns.org

   # 3) 安装证书并让 gost 在续期后自动重载
   ~/.acme.sh/acme.sh --install-cert -d yourname.duckdns.org \
     --key-file /etc/gost/key.pem --fullchain-file /etc/gost/fullchain.pem \
     --reloadcmd "systemctl restart gost-proxy"
   ```

   gost 用 `http+tls://alice:强密码@:8443?certFile=/etc/gost/fullchain.pem&keyFile=/etc/gost/key.pem`，
   各台机器的插件配置完全相同：`proxies: ['https://yourname.duckdns.org:8443']`。

2. **完全不用证书：每台机器走 SSH 隧道**
   服务器代理只监听 `127.0.0.1`，每台机器配一次 SSH 密钥和一条本地转发
   （`ssh -N -L 18888:127.0.0.1:18443 user@服务器`，可用任务计划开机运行）。
   每台仍然要一次性配置，但没有证书、没有公网代理端口，安全性最高。
   机器多、经常换网络时，维护 SSH 连接会比证书更烦。

3. **用私有网络（Tailscale / ZeroTier / 自建 WireGuard）**
   server 和所有机器加入同一个私有网，代理绑定私网 IP、不开公网端口、不用证书。
   适合设备多且都愿意装客户端的情况；国内连通性取决于具体网络和 DERP 中转，需实测。

4. **坚持自签 + 脚本化**
   写个一次性脚本：拷贝 `cert.pem` → `setx NODE_EXTRA_CA_CERTS` → 重启 DSH。
   能减轻重复劳动，但服务器换 IP / 证书变更仍要重新分发。


### Q4：本地需要安装什么？

**什么都不用装。**

- 插件是 DSH 内的零依赖 Node 模块，已经装好并生效；
- 本地中转代理也是插件进程内的一个 loopback 监听，不需要额外装服务；
- 不需要 Go / Python / Docker / 额外的本地代理客户端；
- 直连服务器代理时，本地不需要代理客户端；
- 用 SSH 隧道方案时，Windows 自带 OpenSSH（`ssh` / `scp`），也不需要装东西；
- 只想跑 CLI 的话，本机已有 `node` / `curl` 就够了。

唯一需要做的是：在 profile 的 `cordis.patch.yml` 里填好服务器代理地址和账号密码。
改配置通常几秒内生效；只有替换/升级插件源码后才需要重启一次 DSH。

