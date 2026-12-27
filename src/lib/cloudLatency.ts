import { fetchWithTimeout, sleep } from './net'

/**
 * Latency from the visitor's browser to the regions of the large cloud providers.
 *
 * Every region is reached through an endpoint that the provider itself serves from inside that
 * region, so the time of a request over an already open connection is close to one network
 * round trip to the region:
 *   AWS      dynamodb.<region>.amazonaws.com/ping         regional service endpoint
 *   Google   storage.<region>.rep.googleapis.com          regional endpoint, TLS ends in the region
 *   Azure    <region>.api.cognitive.microsoft.com         regional service endpoint
 *   Alibaba  oss-<region>.aliyuncs.com                    regional object storage endpoint
 *   Tencent  cos.<region>.myqcloud.com                    regional object storage endpoint
 * The answers are errors (400 / 403) or a tiny health text; only the timing is used.
 */

export type ProviderId = 'aws' | 'gcp' | 'azure' | 'alibaba' | 'tencent'

export const PROVIDERS: Array<{ id: ProviderId; color: string; url: (region: string) => string }> = [
  {
    id: 'aws',
    color: '#ff9900',
    url: (r) => `https://dynamodb.${r}.amazonaws.com${r.startsWith('cn-') ? '.cn' : ''}/ping`,
  },
  { id: 'gcp', color: '#4285f4', url: (r) => `https://storage.${r}.rep.googleapis.com/` },
  {
    id: 'azure',
    color: '#0078d4',
    url: (r) => `https://${r}.api.cognitive.${r.startsWith('china') ? 'azure.cn' : 'microsoft.com'}/`,
  },
  { id: 'alibaba', color: '#ff6a00', url: (r) => `https://oss-${r}.aliyuncs.com/` },
  { id: 'tencent', color: '#006eff', url: (r) => `https://cos.${r}.myqcloud.com/` },
]

/** place → [country code, 简体中文, 繁體中文]; other languages show the English name (the key) */
const PLACES = {
  Virginia: ['US', '弗吉尼亚', '維吉尼亞'],
  Ohio: ['US', '俄亥俄', '俄亥俄'],
  'N. California': ['US', '加利福尼亚北部', '加州北部'],
  California: ['US', '加利福尼亚', '加州'],
  'Silicon Valley': ['US', '硅谷', '矽谷'],
  'Los Angeles': ['US', '洛杉矶', '洛杉磯'],
  Oregon: ['US', '俄勒冈', '奧勒岡'],
  Washington: ['US', '华盛顿州', '華盛頓州'],
  Iowa: ['US', '艾奥瓦', '愛荷華'],
  Illinois: ['US', '伊利诺伊', '伊利諾'],
  Texas: ['US', '得克萨斯', '德州'],
  Dallas: ['US', '达拉斯', '達拉斯'],
  Wyoming: ['US', '怀俄明', '懷俄明'],
  Arizona: ['US', '亚利桑那', '亞利桑那'],
  'South Carolina': ['US', '南卡罗来纳', '南卡羅來納'],
  'Salt Lake City': ['US', '盐湖城', '鹽湖城'],
  'Las Vegas': ['US', '拉斯维加斯', '拉斯維加斯'],
  Montreal: ['CA', '蒙特利尔', '蒙特婁'],
  Toronto: ['CA', '多伦多', '多倫多'],
  'Quebec City': ['CA', '魁北克城', '魁北克市'],
  Calgary: ['CA', '卡尔加里', '卡加利'],
  Querétaro: ['MX', '克雷塔罗', '克雷塔羅'],
  'São Paulo': ['BR', '圣保罗', '聖保羅'],
  Santiago: ['CL', '圣地亚哥', '聖地牙哥'],
  Dublin: ['IE', '都柏林', '都柏林'],
  London: ['GB', '伦敦', '倫敦'],
  Cardiff: ['GB', '加的夫', '卡地夫'],
  Paris: ['FR', '巴黎', '巴黎'],
  Frankfurt: ['DE', '法兰克福', '法蘭克福'],
  Berlin: ['DE', '柏林', '柏林'],
  Zurich: ['CH', '苏黎世', '蘇黎世'],
  Stockholm: ['SE', '斯德哥尔摩', '斯德哥爾摩'],
  Gävle: ['SE', '耶夫勒', '耶夫勒'],
  Oslo: ['NO', '奥斯陆', '奧斯陸'],
  Finland: ['FI', '芬兰', '芬蘭'],
  Milan: ['IT', '米兰', '米蘭'],
  Turin: ['IT', '都灵', '杜林'],
  Aragon: ['ES', '阿拉贡', '亞拉岡'],
  Madrid: ['ES', '马德里', '馬德里'],
  Belgium: ['BE', '比利时', '比利時'],
  Netherlands: ['NL', '荷兰', '荷蘭'],
  Warsaw: ['PL', '华沙', '華沙'],
  UAE: ['AE', '阿联酋', '阿聯'],
  Dubai: ['AE', '迪拜', '杜拜'],
  Doha: ['QA', '多哈', '杜哈'],
  Riyadh: ['SA', '利雅得', '利雅德'],
  Dammam: ['SA', '达曼', '達曼'],
  'Tel Aviv': ['IL', '特拉维夫', '特拉維夫'],
  'Cape Town': ['ZA', '开普敦', '開普敦'],
  Johannesburg: ['ZA', '约翰内斯堡', '約翰尼斯堡'],
  Mumbai: ['IN', '孟买', '孟買'],
  Hyderabad: ['IN', '海得拉巴', '海德拉巴'],
  Delhi: ['IN', '德里', '德里'],
  Pune: ['IN', '浦那', '浦那'],
  Chennai: ['IN', '金奈', '清奈'],
  Jamnagar: ['IN', '贾姆讷格尔', '賈姆訥格爾'],
  Singapore: ['SG', '新加坡', '新加坡'],
  Jakarta: ['ID', '雅加达', '雅加達'],
  'Kuala Lumpur': ['MY', '吉隆坡', '吉隆坡'],
  Bangkok: ['TH', '曼谷', '曼谷'],
  Manila: ['PH', '马尼拉', '馬尼拉'],
  Sydney: ['AU', '悉尼', '雪梨'],
  Melbourne: ['AU', '墨尔本', '墨爾本'],
  Auckland: ['NZ', '奥克兰', '奧克蘭'],
  Tokyo: ['JP', '东京', '東京'],
  Osaka: ['JP', '大阪', '大阪'],
  Seoul: ['KR', '首尔', '首爾'],
  'Hong Kong': ['HK', '香港', '香港'],
  Taipei: ['TW', '台北', '台北'],
  Changhua: ['TW', '彰化', '彰化'],
  Beijing: ['CN', '北京', '北京'],
  Hebei: ['CN', '河北', '河北'],
  Zhangjiakou: ['CN', '张家口', '張家口'],
  Hohhot: ['CN', '呼和浩特', '呼和浩特'],
  Ulanqab: ['CN', '乌兰察布', '烏蘭察布'],
  Ningxia: ['CN', '宁夏', '寧夏'],
  Qingdao: ['CN', '青岛', '青島'],
  Shanghai: ['CN', '上海', '上海'],
  Nanjing: ['CN', '南京', '南京'],
  Hangzhou: ['CN', '杭州', '杭州'],
  Wuhan: ['CN', '武汉', '武漢'],
  Guangzhou: ['CN', '广州', '廣州'],
  Shenzhen: ['CN', '深圳', '深圳'],
  Heyuan: ['CN', '河源', '河源'],
  Chengdu: ['CN', '成都', '成都'],
  Chongqing: ['CN', '重庆', '重慶'],
} as const satisfies Record<string, readonly [string, string, string]>

export type Place = keyof typeof PLACES

export const placeCountry = (p: Place): string => PLACES[p][0]
export function placeName(p: Place, locale: string): string {
  return locale === 'zh-CN' ? PLACES[p][1] : locale === 'zh-TW' ? PLACES[p][2] : p
}

const REGIONS: Record<ProviderId, Array<[id: string, place: Place]>> = {
  aws: [
    ['us-east-1', 'Virginia'],
    ['us-east-2', 'Ohio'],
    ['us-west-1', 'N. California'],
    ['us-west-2', 'Oregon'],
    ['ca-central-1', 'Montreal'],
    ['ca-west-1', 'Calgary'],
    ['mx-central-1', 'Querétaro'],
    ['sa-east-1', 'São Paulo'],
    ['eu-west-1', 'Dublin'],
    ['eu-west-2', 'London'],
    ['eu-west-3', 'Paris'],
    ['eu-central-1', 'Frankfurt'],
    ['eu-central-2', 'Zurich'],
    ['eu-north-1', 'Stockholm'],
    ['eu-south-1', 'Milan'],
    ['eu-south-2', 'Aragon'],
    ['me-central-1', 'UAE'],
    ['il-central-1', 'Tel Aviv'],
    ['af-south-1', 'Cape Town'],
    ['ap-south-1', 'Mumbai'],
    ['ap-south-2', 'Hyderabad'],
    ['ap-southeast-1', 'Singapore'],
    ['ap-southeast-2', 'Sydney'],
    ['ap-southeast-3', 'Jakarta'],
    ['ap-southeast-4', 'Melbourne'],
    ['ap-southeast-5', 'Kuala Lumpur'],
    ['ap-southeast-6', 'Auckland'],
    ['ap-southeast-7', 'Bangkok'],
    ['ap-northeast-1', 'Tokyo'],
    ['ap-northeast-2', 'Seoul'],
    ['ap-northeast-3', 'Osaka'],
    ['ap-east-1', 'Hong Kong'],
    ['ap-east-2', 'Taipei'],
    ['cn-north-1', 'Beijing'],
    ['cn-northwest-1', 'Ningxia'],
  ],
  gcp: [
    ['us-central1', 'Iowa'],
    ['us-east1', 'South Carolina'],
    ['us-east4', 'Virginia'],
    ['us-east5', 'Ohio'],
    ['us-south1', 'Dallas'],
    ['us-west1', 'Oregon'],
    ['us-west2', 'Los Angeles'],
    ['us-west3', 'Salt Lake City'],
    ['us-west4', 'Las Vegas'],
    ['northamerica-northeast1', 'Montreal'],
    ['northamerica-northeast2', 'Toronto'],
    ['northamerica-south1', 'Querétaro'],
    ['southamerica-east1', 'São Paulo'],
    ['southamerica-west1', 'Santiago'],
    ['europe-west1', 'Belgium'],
    ['europe-west2', 'London'],
    ['europe-west3', 'Frankfurt'],
    ['europe-west4', 'Netherlands'],
    ['europe-west6', 'Zurich'],
    ['europe-west8', 'Milan'],
    ['europe-west9', 'Paris'],
    ['europe-west10', 'Berlin'],
    ['europe-west12', 'Turin'],
    ['europe-north1', 'Finland'],
    ['europe-north2', 'Stockholm'],
    ['europe-central2', 'Warsaw'],
    ['europe-southwest1', 'Madrid'],
    ['me-west1', 'Tel Aviv'],
    ['me-central1', 'Doha'],
    ['me-central2', 'Dammam'],
    ['africa-south1', 'Johannesburg'],
    ['asia-south1', 'Mumbai'],
    ['asia-south2', 'Delhi'],
    ['asia-southeast1', 'Singapore'],
    ['asia-southeast2', 'Jakarta'],
    ['asia-east1', 'Changhua'],
    ['asia-east2', 'Hong Kong'],
    ['asia-northeast1', 'Tokyo'],
    ['asia-northeast2', 'Osaka'],
    ['asia-northeast3', 'Seoul'],
    ['australia-southeast1', 'Sydney'],
    ['australia-southeast2', 'Melbourne'],
  ],
  azure: [
    ['eastus', 'Virginia'],
    ['eastus2', 'Virginia'],
    ['centralus', 'Iowa'],
    ['northcentralus', 'Illinois'],
    ['southcentralus', 'Texas'],
    ['westcentralus', 'Wyoming'],
    ['westus', 'California'],
    ['westus2', 'Washington'],
    ['westus3', 'Arizona'],
    ['canadacentral', 'Toronto'],
    ['canadaeast', 'Quebec City'],
    ['brazilsouth', 'São Paulo'],
    ['northeurope', 'Dublin'],
    ['westeurope', 'Netherlands'],
    ['uksouth', 'London'],
    ['ukwest', 'Cardiff'],
    ['francecentral', 'Paris'],
    ['germanywestcentral', 'Frankfurt'],
    ['switzerlandnorth', 'Zurich'],
    ['norwayeast', 'Oslo'],
    ['swedencentral', 'Gävle'],
    ['polandcentral', 'Warsaw'],
    ['italynorth', 'Milan'],
    ['spaincentral', 'Madrid'],
    ['uaenorth', 'Dubai'],
    ['qatarcentral', 'Doha'],
    ['southafricanorth', 'Johannesburg'],
    ['centralindia', 'Pune'],
    ['southindia', 'Chennai'],
    ['jioindiawest', 'Jamnagar'],
    ['eastasia', 'Hong Kong'],
    ['southeastasia', 'Singapore'],
    ['indonesiacentral', 'Jakarta'],
    ['malaysiawest', 'Kuala Lumpur'],
    ['japaneast', 'Tokyo'],
    ['japanwest', 'Osaka'],
    ['koreacentral', 'Seoul'],
    ['australiaeast', 'Sydney'],
    ['newzealandnorth', 'Auckland'],
    ['chinanorth2', 'Beijing'],
    ['chinanorth3', 'Hebei'],
    ['chinaeast2', 'Shanghai'],
  ],
  alibaba: [
    ['cn-hangzhou', 'Hangzhou'],
    ['cn-shanghai', 'Shanghai'],
    ['cn-wuhan-lr', 'Wuhan'],
    ['cn-qingdao', 'Qingdao'],
    ['cn-beijing', 'Beijing'],
    ['cn-zhangjiakou', 'Zhangjiakou'],
    ['cn-huhehaote', 'Hohhot'],
    ['cn-wulanchabu', 'Ulanqab'],
    ['cn-shenzhen', 'Shenzhen'],
    ['cn-heyuan', 'Heyuan'],
    ['cn-guangzhou', 'Guangzhou'],
    ['cn-chengdu', 'Chengdu'],
    ['cn-hongkong', 'Hong Kong'],
    ['ap-northeast-1', 'Tokyo'],
    ['ap-northeast-2', 'Seoul'],
    ['ap-southeast-1', 'Singapore'],
    ['ap-southeast-3', 'Kuala Lumpur'],
    ['ap-southeast-5', 'Jakarta'],
    ['ap-southeast-6', 'Manila'],
    ['ap-southeast-7', 'Bangkok'],
    ['us-west-1', 'Silicon Valley'],
    ['us-east-1', 'Virginia'],
    ['na-south-1', 'Querétaro'],
    ['eu-central-1', 'Frankfurt'],
    ['eu-west-1', 'London'],
    ['me-east-1', 'Dubai'],
    ['me-central-1', 'Riyadh'],
  ],
  tencent: [
    ['ap-beijing', 'Beijing'],
    ['ap-nanjing', 'Nanjing'],
    ['ap-shanghai', 'Shanghai'],
    ['ap-guangzhou', 'Guangzhou'],
    ['ap-chengdu', 'Chengdu'],
    ['ap-chongqing', 'Chongqing'],
    ['ap-hongkong', 'Hong Kong'],
    ['ap-tokyo', 'Tokyo'],
    ['ap-seoul', 'Seoul'],
    ['ap-singapore', 'Singapore'],
    ['ap-jakarta', 'Jakarta'],
    ['ap-bangkok', 'Bangkok'],
    ['na-siliconvalley', 'Silicon Valley'],
    ['na-ashburn', 'Virginia'],
    ['sa-saopaulo', 'São Paulo'],
    ['eu-frankfurt', 'Frankfurt'],
  ],
}

export interface CloudRegion {
  /** Unique across providers, e.g. "aws:us-east-1" */
  key: string
  provider: ProviderId
  id: string
  place: Place
  url: string
}

export const CLOUD_REGIONS: CloudRegion[] = PROVIDERS.flatMap((p) =>
  REGIONS[p.id].map(([id, place]) => ({ key: `${p.id}:${id}`, provider: p.id, id, place, url: p.url(id) })),
)

/** Timed requests per region, after the one that opens the connection */
export const SAMPLES = 4
const TIMEOUT = 6000

async function timeOnce(url: string, signal: AbortSignal): Promise<number> {
  const t0 = performance.now()
  await fetchWithTimeout(url, { mode: 'no-cors', referrerPolicy: 'no-referrer', timeout: TIMEOUT, signal })
  return performance.now() - t0
}

/**
 * Milliseconds of the fastest of SAMPLES requests to one region. The first request, which pays for
 * DNS, TCP and TLS, only opens the connection and is not counted. Throws when the region cannot be
 * reached at all.
 */
export async function measureRegion(url: string, signal: AbortSignal): Promise<number> {
  await timeOnce(url, signal)
  let best = Infinity
  for (let i = 0; i < SAMPLES; i++) {
    await sleep(30)
    signal.throwIfAborted()
    try {
      best = Math.min(best, await timeOnce(url, signal))
    } catch (e) {
      // one lost sample is fine as long as another one got through
      if (signal.aborted || (i === SAMPLES - 1 && best === Infinity)) throw e
    }
  }
  return Math.round(best)
}
