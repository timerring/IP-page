/**
 * Base dictionary. Every other locale must provide exactly these keys (enforced by the Messages type).
 * Placeholders look like {name}; keep them unchanged in translations.
 */
const en = {
  // navigation & page titles
  'nav.home': 'My IP',
  'nav.home.title': 'What Is My IP Address',
  'nav.split': 'Split Tunnel Test',
  'nav.split.title': 'Split Tunnel Test',
  'nav.multi': 'Multi-Exit IP',
  'nav.multi.title': 'Policy-Based Routing IP Lookup',
  'nav.cdn': 'CDN Edge Node',
  'nav.cdn.title': 'CDN Edge Node Lookup',
  'nav.dns': 'DNS Exit',
  'nav.dns.title': 'DNS Exit Lookup',
  'nav.stun': 'WebRTC UDP',
  'nav.stun.title': 'WebRTC (UDP) IP Lookup',
  'nav.query': 'IP Insight',
  'nav.query.title': 'IP Insight',
  'nav.menu': 'Menu',
  'nav.language': 'Language',

  // shared
  'common.loading': 'Loading…',
  'common.failed': 'Failed',
  'common.failedWith': 'Failed: {msg}',
  'common.retry': 'Retry',
  'common.rerun': 'Run again',
  'common.stop': 'Stop',
  'common.copy': 'Copy',
  'common.copyAria': 'Copy to clipboard',
  'common.blocked': 'Possibly blocked by an ad-blocking browser extension',
  'common.listSep': ', ',
  'common.footer': 'Data from third-party public APIs, for reference only',
  'notFound.title': 'Page Not Found',
  'notFound.text': 'This page does not exist or has been moved.',
  'notFound.back': 'Back to My IP',

  // table columns
  'col.website': 'Website',
  'col.ip': 'IP',
  'col.geo': 'Geolocation',
  'col.stunServer': 'STUN Server',
  'col.provider': 'Provider',
  'col.country': 'Country',
  'col.region': 'Region',
  'col.city': 'City',
  'col.asn': 'ASN',
  'col.asOrg': 'AS Org',
  'col.isp': 'ISP',

  // tags
  'tag.domestic': 'China',
  'tag.international': 'Global',

  // brand / service names that differ by language
  'brand.alibaba': 'Alibaba',
  'brand.netease': 'NetEase',
  'brand.bytedance': 'ByteDance',
  'brand.bytedanceN': 'ByteDance {n}',
  'brand.bytedanceIntl': 'ByteDance Global {n}',
  'brand.tencent': 'Tencent',
  'brand.wechat': 'WeChat',
  'brand.taobao': 'Taobao',
  'brand.ipcn': 'IP.cn',
  'brand.cfChina': 'Cloudflare China Network',
  'brand.akamaiMedia': 'Akamai Media Delivery',
  'brand.wangsu': 'Wangsu QUANTIL',
  'brand.cdnetworks': 'CDNetworks',
  'brand.xiaomi': 'Xiaomi Router',
  'brand.douyu': 'Douyu',
  'brand.mgtv': 'Mango TV',

  // home
  'home.desc': 'View the IP address, location and connectivity of your current network',
  'home.lookup': 'Look up this IP',
  'home.checking': 'Checking',
  'home.available': 'Available',
  'home.unavailable': 'Unavailable',
  'home.location': 'Location',
  'home.timezone': 'Time zone',
  'home.coords': 'Coordinates',
  'home.openMap': 'Open in OpenStreetMap',
  'home.tzMismatch': 'Differs from your browser time zone ({tz})',
  'home.noIpv6': 'Your network may not support IPv6',
  'home.noIpv4': 'Unable to get an IPv4 address',
  'home.hidden': 'Hidden',
  'home.moreTests': 'For a complete split-routing test, use {split} and {multi}',
  'home.showInfo': 'Show explanation',
  'home.hideInfo': 'Hide explanation',
  'home.hideIp': 'Hide IP',
  'home.hideDomestic': 'Hide China results',
  'home.hideIntl': 'Hide global results',
  'home.info1': 'IPv4 and IPv6 on the left are each detected through an endpoint that only supports that protocol, to check dual-stack connectivity.',
  'home.info2': 'On the right, "China" sources show the exit you use for sites in mainland China and "Global" sources the exit for overseas sites; if they differ, split routing is most likely enabled.',
  'home.info3': 'The connectivity test below measures HTTPS requests made by the browser (including DNS and TLS handshake), not ICMP ping. Turn on "Hide IP" before sharing a screenshot.',
  'home.pingFail': 'Fail',

  // split tunnel
  'split.desc': 'If you use a split tunnel VPN or a layer-4 split-routing proxy, this tool shows which exit IP you use when visiting different websites, so you can test your routing rules',
  'split.found': '{n} exit IPs found',
  'split.showAll': 'Show all',
  'split.showOk': 'Successful only',
  'split.noIp': 'No IP address obtained',

  // multi-exit
  'multi.desc': 'Get your exit IP addresses through {count} speed-test server probes located in countries and regions around the world, to test and verify your policy-based routing and split tunnel VPN setup',
  'multi.countN': '{n}',
  'multi.countMany': 'thousands of',
  'multi.probes': '{n} probes',
  'multi.andMore': ' and {n} countries/regions in total',
  'multi.singleWarn': 'Only 1 probe reported this IP. It may be a network issue on that speed-test server rather than your exit.',
  'multi.progress': 'Progress',
  'multi.okFail': '({ok} succeeded, {fail} failed)',
  'multi.concurrency': 'Concurrency',
  'multi.running': 'Testing, this may take a while…',
  'multi.loadErr': 'Failed to load the probe list: {err}',
  'multi.found': 'Discovered IP addresses ({n})',

  // CDN
  'cdn.desc': 'See which CDN edge node serves you when you visit common CDN services',

  // DNS exit
  'dns.desc': 'See the exit IP of the recursive DNS resolver (local DNS) you use, to judge whether CDNs can route you correctly and whether there is a DNS leak. To see the exact CDN nodes you hit, use the {link} tool',
  'dns.colIp': 'DNS exit IP',
  'dns.colType': 'Type',
  'dns.colSource': 'Detected by',
  'dns.note': 'How it works: the browser requests a random subdomain, and the detection service\'s authoritative DNS records the IP of the recursive resolver that queried it. Results for China are usually your ISP or a Chinese public DNS; if the DNS exit for global sites is still a Chinese ISP after enabling a proxy, you may have a DNS leak.',

  // STUN
  'stun.desc': 'WebRTC uses UDP by default. Through a series of STUN servers, you can see the IP address used when you send UDP traffic. If it differs from your web browsing exit, your proxy is not handling UDP traffic',
  'stun.unsupported': 'Your browser does not support WebRTC, or it has been disabled.',
  'stun.none': 'Not obtained',

  // IP insight
  'query.desc': 'Look up the geolocation and other information of an IP address across multiple IP data providers. Some providers may have rate limits',
  'query.placeholder': 'Enter an IP address (e.g. 8.8.8.8)',
  'query.submit': 'Query',
  'query.loadOffline': 'Load offline databases',
  'query.invalid': '"{ip}" is not a valid IPv4 / IPv6 address',
  'query.proxied': 'Proxied through this site\'s /api/lookup',
  'query.size': 'about {n} MB',
  'query.offlineHint': 'The offline database requires a {size} download. Click "Load offline databases" above to query it locally in your browser',
  'query.downloading': 'Downloading… {mb} MB',
  'query.notInDb': 'IP not found in this database',
} as const

export default en
