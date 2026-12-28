# IP Page

一个纯前端为主的网络环境测试工具，部署在 Cloudflare Pages（静态页面 + 少量 Pages Functions）。

| 页面 | 路径 | 原理 |
| --- | --- | --- |
| 本机 IP 查询 | `/` | ip.sb 单协议接口分别测 IPv4/IPv6；国内视角 ip138、ip.cn、IPIP.net；国际视角 Cloudflare（自有 `/api/geo`）、IPinfo、ipwho.is；8 个站点 HTTPS 连通性计时 |
| 网站分流测试 | `/split-tunnel` | 访问各网站的 `/cdn-cgi/trace` 拿到"访问该站时的出口 IP"；国内用阿里/腾讯 JSONP、网易/字节响应头；页面底部列出两个在终端里检测流媒体解锁的开源脚本（网页自身读不到 Netflix 等站点的响应） |
| 多出口 IP 查询 | `/multi` | 通过 WebSocket 向全球 Ookla Speedtest 服务器发送 `GETIP`，汇总各地看到的出口 IP |
| CDN 命中节点 | `/cdn-node-lookup` | 请求各 CDN 的测试资源，从响应头解析边缘节点 |
| DNS 出口查询 | `/dns-exit-lookup` | 网易 nstool、阿里、ip-api EDNS、Fastly、Surfshark、BrowserLeaks、ipleak.net 的 DNS 泄漏检测 |
| WebRTC UDP | `/stun` | RTCPeerConnection + 22 个 STUN 服务器，取 srflx 候选地址；另检查隐私加固（内网地址是否被 mDNS 隐藏、WebRTC 公网地址与网页出口是否一致）和 NAT 类型（同一本地端口查询多个 STUN 服务器，比较各自看到的公网地址和端口；浏览器内无法区分三种锥型 NAT） |
| 全球延迟 | `/latency` | 浏览器直连 Globalping 公开接口，由其志愿者探针网络从各大洲 / 国家发起测量，四种模式：Ping（ICMP 或 TCP）、MTR、HTTP、DNS；MTR 结果可把路由画在地图上，各跳的位置依次取已加载的离线库、ipwho.is、GeoJS |
| IP 洞察 | `/query?ip=` | 11 个在线数据源 + 浏览器内加载 DB-IP / GeoLite2 离线库（mmdb）；另逐家列出 6 个数据源对机房 / VPN / 代理 / Tor 的判定，以及 StopForumSpam、OTX、Shodan 的滥用与暴露记录，均不做合并。除 IP-API、ipapi.is 经本站 `/api/lookup` 转发外，都由访问者浏览器直连；把各数据源给出的坐标画在同一张地图上，标出偏离多数的数据源；对照 9 家云厂商自己公布的 IP 段（`public/cloud/`），标出地址属于哪家云、哪个区域和服务；对比地址的注册国（RIPEstat 的 RIR 分配记录，浏览器直连）与各数据源的定位国，标出一致 / 不一致；显示地址的反向解析（PTR）并正向验证；ASN 与路由信息（RIPEstat，含上游拓扑和前缀宣告历史）；也可以输入域名，由浏览器经 DoH 解析后选择地址查询 |
| Whois | `/whois?q=` | 本站 `/api/whois`：按 IANA 引导注册表找到权威 RDAP 服务器查询域名、IP / 网段、AS 号；没有 RDAP 的域名后缀（.cn、.de、.io 等）回退到 43 端口 WHOIS（先问 `whois.iana.org` 得到该后缀的服务器）；结果边缘缓存 1 小时 |
| 证书与子域名查询 | `/certs?domain=` | 从证书透明度日志读取一个域名签发过的证书，汇总其中出现过的子域名、签发机构和到期时间，并逐个解析子域名（浏览器直连 DoH）。默认用 Cert Spotter（只含未过期证书，每次最多读 4 页），可手动切到 crt.sh 查含过期证书的完整历史。全部由访问者浏览器直连，不经过本站 Functions |
| 网速测试 | `/speed-test` | Cloudflare 开源测速库 `@cloudflare/speedtest`，在浏览器内对 `speed.cloudflare.com` 测下载、上传、延迟；连不上时回退到本站的 `/api/speed/down`、`/api/speed/up`；已关闭向 Cloudflare 上报结果 |
| 云区域延迟 | `/cloud-latency` | 浏览器直接请求 AWS、Google Cloud、Azure、阿里云、腾讯云部署在各区域内的接口（DynamoDB、Cloud Storage 区域端点、认知服务、OSS、COS），首次请求建立连接后取随后 4 次中最快的一次；区域列表在 `src/lib/cloudLatency.ts` |
| 连接安全 | `/connection-security` | 6 项检查，全部是浏览器实际发出的请求：TLS 1.3、ECH、抗量子密钥交换（读 `crypto.cloudflare.com` 的 trace）；HTTP/3（请求几个支持 HTTP/3 的站点）；DNSSEC 校验（成对加载签名正确与故意签错的域名）；RPKI 路由过滤（`valid` / `invalid.rpki.isbgpsafeyet.com`） |
| 广告拦截测试 | `/adblock-test` | 逐个请求 59 个常见的广告、统计分析、社交追踪、错误监控、设备厂商遥测地址（`src/lib/adblock.ts`），统计被拦下的比例；请求不带 Cookie，另请求两个正常站点作对照，避免把断网误判成拦截 |
| 浏览器指纹 | `/fingerprint` | 在浏览器内采集绘图、音频、字体、屏幕、语言、时区等特征并计算指纹 ID（`src/lib/fingerprint.ts`），每项采集两次以标出浏览器加了随机噪声的特征；另显示服务器收到的请求头（本站 `/api/request` 回显，去掉了边缘节点添加的头）；可把当前结果存为基准（仅存浏览器 `localStorage`，`src/lib/fpBaseline.ts`），之后逐项标出与基准的差异 |
| 身份画像检测 | `/persona` | 选一个目标国家，把出口 IP、IP 类型、WebRTC、DNS 出口、时区、语言、字体、区域格式与该国典型本地用户对照，按「泄露 / 自洽 / 匹配」三个维度给出 A–D 评级；规则全部在浏览器内执行（`src/lib/persona.ts`） |
| 泄漏体检 | `/leak-check` | 复用身份画像检测的采集结果，不需要选目标国家：比对网页出口、IPv4 / IPv6 出口、WebRTC 公网与内网地址、海外站点看到的 DNS 解析器、设备时区，给出「泄漏 / 注意 / 正常」。解析器归属优先用检测服务自带的描述，同网段只查一次 |
| DNS 解析对比 | `/dns-compare` | 用 13 个国内外公共 DNS（阿里、DNSPod、360、Cloudflare、Google、Quad9 等）经 DoH 解析同一域名，对比结果、耗时和 DNSSEC 校验；支持 A、AAAA、CNAME、MX、NS、TXT、HTTPS、CAA、SOA。其中 8 个由浏览器直连，不发 CORS 头的 5 个（360、OpenDNS、AdGuard、NextDNS、TWNIC）经本站 `/api/doh` 转发，并带上访问者的 /24（或 /56）网段作为 EDNS Client Subnet |
| ASN 档案 | `/asn?asn=` | 自有 `/api/asn` 汇总 Cloudflare Radar（网络信息、流量构成、连接质量、全部前缀及 RPKI 状态）和 CAIDA AS Rank（全球排名、客户锥）；浏览器直接查询 RIPEstat（上下游邻居）和 PeeringDB（交换中心、数据中心） |
| IP 计算器 | `/ip-calc` | 输入 IPv4 / IPv6 地址、CIDR、地址范围、网段列表或纯数字，自动识别类型，给出网络 / 广播地址、各种写法、子网划分、范围转 CIDR、地址类型等；全部在浏览器本地计算（`src/lib/ipcalc.ts`） |
| IP 段导出 | `/ip-ranges?q=` | 输入 AS 号或两位国家代码（可多个），由浏览器直连 RIPEstat 取该网络当前宣告的前缀，或注册在该国的地址空间；合并重叠和相邻网段后，输出为 CIDR、Clash、Surge / Loon、sing-box、ipset、nftables、nginx geo、MikroTik 格式，可复制或下载。按国家导出的是注册地，不是实际使用地 |
| MAC 查询 | `/mac-lookup` | 查 MAC 地址的厂商和地址类型，支持各种写法、OUI 前缀、EUI-64、带 EUI-64 接口标识的 IPv6 地址，也可粘贴整段 arp / ip neigh / 交换机表；数据是 IEEE 官方注册库（`public/oui/`），在浏览器本地查询 |
| 邮件域名体检 | `/mail-check?domain=` | 输入域名或邮箱地址，由浏览器经 DNS-over-HTTPS（Cloudflare → Google → DNSPod 依次回退）查 MX、SPF、DKIM、DMARC，以及 MTA-STS、TLS 报告、BIMI 三项可选记录，逐项给出「正常 / 注意 / 有问题」。SPF 会跟进 include / redirect 并统计查询次数是否超过 10 次；DMARC 没有自己的记录时逐级向上找父域；DKIM 选择器无法枚举，所以探测约 60 个常用选择器名，也可手动填写，RSA 公钥会算出位数。只读 DNS，不连接邮件服务器 |
| 邮件头分析 | `/mail-headers` | 粘贴一封邮件的原始头部，在浏览器本地解析：按经过顺序列出每一跳 Received（来源主机与 IP、接收方、协议、是否加密、时间、与上一跳的间隔），收信服务器记录的 SPF / DKIM / DMARC 结论（Authentication-Results，没有时退到 ARC-Authentication-Results 或 Received-SPF），以及发件域与 DKIM 签名域、退信地址域是否一致。头部内容不上传，只有其中的公网 IP 会发给 ip.sb 查归属地 |
| 全球断网事件 | `/outages` | 本站 `/api/outages` 合并 Cloudflare Radar 的「已核实中断」与「流量异常」两个接口（最近 30 天），按主体和开始时间去重，边缘缓存 15 分钟；需要配置 `CLOUDFLARE_RADAR_TOKEN`，数据按 CC BY-NC 4.0 授权 |
| 网站封锁检测 | `/censorship?q=` | 本站 `/api/censorship` 代查 OONI 公开聚合接口（web_connectivity，按国家 × 封锁方式分组），前端依次查询 `www.` 与裸域名两个主机名后合并，按异常占比把各国分为「确认被封锁 / 很可能被封锁 / 部分干扰」；OONI 数据库约 10 秒超时，热门域名查不动 30 天时自动回退到 14 天、7 天；成功结果边缘缓存 12 小时，失败缓存 10 分钟 |
| 网站响应头检查 | `/headers?url=` | 浏览器直接请 Globalping 的探测节点发起 HTTP 请求（不经过本站），展示响应头；3xx 跳转由同一个节点逐跳跟踪，最多 8 跳。对最后一个响应检查 HSTS、CSP、X-Frame-Options、X-Content-Type-Options、Referrer-Policy 等安全响应头和 Cookie 标记，并按响应头特征识别 CDN、服务器、缓存状态、压缩和 HTTP/3 |

## 命令行

在终端里用 curl 查询出口 IP（首页底部也有同样的命令，可一键复制）：

```bash
curl https://<你的域名>/api/ip       # 默认出口，纯文本一行
curl -4 https://<你的域名>/api/ip    # 仅 IPv4
curl -6 https://<你的域名>/api/ip    # 仅 IPv6
curl https://<你的域名>/api/geo      # 带地理位置的 JSON
```

## 多语言（i18n）

自带轻量 i18n（`src/i18n/`），不依赖第三方库：

- 支持 English、简体中文、繁體中文、日本語、한국어、Español、Français、Deutsch、Português、Русский
- 首次访问按浏览器 `navigator.languages` 自动匹配，匹配不到时用英文；导航栏右侧可手动切换，选择保存在 `localStorage`
- 词典在 `src/i18n/locales/`，以 `en.ts` 为基准；其他语言的类型是 `Messages`，缺 key 或多 key 都会编译失败
- 新增语言：复制 `en.ts` 翻译 → 在 `src/i18n/index.ts` 的 `LOCALES` 和 `LOADERS` 中登记
- 国家/地区名称由浏览器 `Intl.DisplayNames` 按当前语言生成；第三方接口返回的地理位置文本保持原样

## 安装为应用（PWA）

站点可以安装到桌面或手机主屏幕，由 `vite-plugin-pwa` 在构建时生成 `manifest.webmanifest` 和 Service Worker（配置在 `vite.config.ts`）。

- Service Worker 只预缓存页面外壳（JS、CSS、HTML、图标）；所有检测请求、`/api/*`、`/oui/*.json`、`/servers.json` 始终走网络，不会显示过期的 IP 结果
- 导航栏的「安装应用」按钮（`src/components/InstallButton.tsx`）：浏览器给出安装信号时直接弹出系统安装框；否则按识别到的浏览器（Chrome、Edge、Safari、iOS、Android、微信等应用内置浏览器）显示对应的安装步骤。已作为应用打开、或浏览器不支持安装（桌面 Firefox）时不显示
- 浏览器识别在 `src/lib/pwa.ts`；Chrome / Edge 的菜单项名称写在各语言词典的 `pwa.chrome.*`、`pwa.edge.*` 里，浏览器改名后需要同步更新
- 新版本部署后，已打开的页面要到下次打开或刷新才会更新

## 开发

```bash
npm install
npm run dev        # 纯前端开发（/api/* 不可用，会自动回退）
npm run dev:cf     # 构建并用 wrangler 本地模拟 Cloudflare Pages（含 Functions）
```

## 部署到 Cloudflare Pages

在 Cloudflare 控制台 → Workers & Pages → 创建 Pages 项目 → 连接此 GitHub 仓库：

- 构建命令：`npm run build`
- 输出目录：`dist`
- `functions/` 目录会被自动识别为 Pages Functions

或在本地执行 `npx wrangler login` 后运行 `npm run deploy`。

可选环境变量（Pages 项目 → 设置 → 环境变量）：

- `IPAPI_PRO_KEY`：IP-API Pro 的 Key；不填则走免费的 `http://ip-api.com`（每分钟 45 次）
- `CLOUDFLARE_RADAR_TOKEN`：Cloudflare API 令牌，只需 Radar 读取权限，建议设为加密变量；不填时 ASN 档案页不显示流量、连接质量和 RPKI 状态，前缀列表改用 RIPEstat，「全球断网事件」页提示未配置

> 国内访问请绑定自定义域名，`*.pages.dev` 在中国大陆经常无法解析。

## 数据文件

`public/servers.json` 是 Ookla Speedtest 公开服务器列表（`[host, 城市, 国家代码, 运营商]`，约 5600 台），
由 `speedtest.net/api/js/servers` 按国家批量查询得到。该接口会拦截机房 IP，需要在普通浏览器环境下更新。

`public/oui/` 是 IEEE 官方的 MAC 地址分配注册库（MA-L、MA-M、MA-S、CID 四个表，约 5.5 万条），MAC 查询页用它查厂商。按分配记录的哈希分成 256 片，每次查询只下载几个小文件；`meta.json` 记录更新日期和各表条数。
更新方法：`node scripts/build-oui.mjs`（从 `standards-oui.ieee.org` 下载并重新生成）。

`public/cloud/` 是云厂商自己公布的 IP 段（AWS、Google Cloud、Azure、Oracle Cloud、Cloudflare、Fastly、DigitalOcean、Linode、Vultr，约 3.7 万条），
IP 洞察页的「云厂商归属」用它判断一个地址属于哪家云、哪个区域、哪项服务。IPv4 按首个字节、IPv6 按前 16 位分片，每次查询只下载一个文件。
更新方法：`npm run build:cloud`（从各厂商的官方地址下载并重新生成，任何一家的条数明显偏少都会报错中止）。厂商的 IP 段经常变动，建议每月更新一次。

## 说明

所有检测都依赖第三方公开接口，任何一家变更接口都可能导致对应项目显示「获取失败」，需要定期巡检。
