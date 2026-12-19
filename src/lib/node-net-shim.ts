// mmdb-lib 只用到了 Node 'net' 模块的 isIP，这里提供浏览器版本
import { isIPv4, isIPv6 } from './ip'

export const isIP = (s: string) => (isIPv4(s) ? 4 : isIPv6(s) ? 6 : 0)
export default { isIP, isIPv4, isIPv6 }
