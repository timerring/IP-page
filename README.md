# IP Page

一个纯前端为主的网络环境测试工具，部署在 Cloudflare Pages（静态页面 + 两个 Pages Functions）。

| 页面 | 路径 | 原理 |
| --- | --- | --- |
| 本机 IP 查询 | `/` | ip.sb 单协议接口分别测 IPv4/IPv6；国内视角 ip138、ip.cn；国际视角 Cloudflare（自有 `/api/geo`）、IPinfo；8 个站点 HTTPS 连通性计时 |
| 网站分流测试 | `/split-tunnel` | 访问各网站的 `/cdn-cgi/trace` 拿到"访问该站时的出口 IP"；国内用阿里/腾讯 JSONP、网易/字节响应头 |
| 多出口 IP 查询 | `/multi` | 通过 WebSocket 向全球 Ookla Speedtest 服务器发送 `GETIP`，汇总各地看到的出口 IP |
| CDN 命中节点 | `/cdn-node-lookup` | 请求各 CDN 的测试资源，从响应头解析边缘节点 |
| DNS 出口查询 | `/dns-exit-lookup` | 网易 nstool、阿里、ip-api EDNS、Fastly、Surfshark、BrowserLeaks、ipleak.net 的 DNS 泄漏检测 |
| WebRTC UDP | `/stun` | RTCPeerConnection + 22 个 STUN 服务器，取 srflx 候选地址 |
| IP 洞察 | `/query?ip=` | 11 个在线数据源 + 浏览器内加载 DB-IP / GeoLite2 离线库（mmdb） |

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

> 国内访问请绑定自定义域名，`*.pages.dev` 在中国大陆经常无法解析。

## 数据文件

`public/servers.json` 是 Ookla Speedtest 公开服务器列表（`[host, 城市, 国家代码, 运营商]`，约 5600 台），
由 `speedtest.net/api/js/servers` 按国家批量查询得到。该接口会拦截机房 IP，需要在普通浏览器环境下更新。

## 说明

所有检测都依赖第三方公开接口，任何一家变更接口都可能导致对应项目显示「获取失败」，需要定期巡检。
