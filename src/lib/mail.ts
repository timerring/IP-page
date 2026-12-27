/**
 * Email DNS health of a domain: MX, SPF, DKIM, DMARC and the optional transport records.
 * Every question is a DNS-over-HTTPS query sent from the browser; no SMTP connection is made.
 */
import type { Key } from '../i18n'
import { RR_TYPES } from './dns'
import { NOERROR, NXDOMAIN, dohQuery, txtValue } from './doh'
import { pool } from './net'

export type Status = 'pass' | 'warn' | 'fail' | 'info'

export interface Finding {
  status: Status
  label: readonly [Key, Record<string, string | number>?]
}

export interface MxHost {
  priority: number
  host: string
  v4: string[]
  v6: string[]
}

export interface MxCheck {
  status: Status
  findings: Finding[]
  hosts: MxHost[]
}

export interface SpfCheck {
  status: Status
  findings: Finding[]
  record?: string
  /** DNS lookups the record costs a receiver (RFC 7208 allows 10) */
  lookups: number
  includes: string[]
}

export interface DmarcCheck {
  status: Status
  findings: Finding[]
  record?: string
  /** Where the record was found: the domain itself or a parent it inherits from */
  domain?: string
}

export interface DkimKey {
  selector: string
  record: string
  /** rsa or ed25519 */
  type: string
  bits?: number
  revoked: boolean
}

export interface DkimCheck {
  status: Status
  findings: Finding[]
  keys: DkimKey[]
  /** Number of selectors that were probed */
  tried: number
}

export interface ExtraRecord {
  id: 'mtasts' | 'tlsrpt' | 'bimi'
  name: string
  record?: string
}

export interface MailReport {
  domain: string
  resolver: string
  mx: MxCheck
  spf: SpfCheck
  dkim: DkimCheck
  dmarc: DmarcCheck
  extra: ExtraRecord[]
  /** Worst of MX, SPF and DMARC, plus DKIM when a published key is broken */
  overall: Status
}

export class NoSuchDomainError extends Error {}

const RANK: Record<Status, number> = { info: 0, pass: 1, warn: 2, fail: 3 }
const worst = (list: Status[]): Status => list.reduce<Status>((a, b) => (RANK[b] > RANK[a] ? b : a), 'info')
const f = (status: Status, key: Key, vars?: Record<string, string | number>): Finding => ({ status, label: vars ? [key, vars] : [key] })

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** The domain in a pasted domain, email address or URL; null when there is none. Internationalised names come back in punycode. */
export function parseDomain(input: string): string | null {
  let v = input.trim().toLowerCase()
  if (!v) return null
  v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  if (v.includes('@')) v = v.slice(v.lastIndexOf('@') + 1)
  v = v.replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '').replace(/[<>]/g, '')
  try {
    v = new URL(`http://${v}`).hostname
  } catch {
    return null
  }
  return HOSTNAME.test(v) ? v : null
}

const SELECTOR = /^[a-z0-9](?:[a-z0-9._-]{0,61}[a-z0-9])?$/i
export const parseSelector = (input: string) => (SELECTOR.test(input.trim()) ? input.trim().toLowerCase() : null)

const trimDot = (s: string) => s.replace(/\.$/, '').toLowerCase()

async function txt(name: string, signal: AbortSignal): Promise<{ values: string[]; nx: boolean; resolver: string }> {
  const { msg, resolver } = await dohQuery(name, RR_TYPES.TXT, signal)
  if (msg.rcode !== NOERROR && msg.rcode !== NXDOMAIN) throw new Error(`rcode ${msg.rcode}`)
  return { values: msg.answers.filter((a) => a.type === RR_TYPES.TXT).map((a) => txtValue(a.data).trim()), nx: msg.rcode === NXDOMAIN, resolver }
}

async function addresses(host: string, signal: AbortSignal): Promise<{ v4: string[]; v6: string[] }> {
  const [a, aaaa] = await Promise.all([dohQuery(host, RR_TYPES.A, signal), dohQuery(host, RR_TYPES.AAAA, signal)])
  const pick = (m: typeof a, type: number) => [...new Set(m.msg.answers.filter((x) => x.type === type).map((x) => x.data))]
  return { v4: pick(a, RR_TYPES.A), v6: pick(aaaa, RR_TYPES.AAAA) }
}

// ---------- MX ----------

/** More mail servers than this are listed but not resolved */
const MAX_MX = 8

async function checkMx(domain: string, signal: AbortSignal): Promise<{ check: MxCheck; resolver: string }> {
  const { msg, resolver } = await dohQuery(domain, RR_TYPES.MX, signal)
  if (msg.rcode === NXDOMAIN) throw new NoSuchDomainError(domain)
  if (msg.rcode !== NOERROR) throw new Error(`rcode ${msg.rcode}`)
  const records = msg.answers
    .filter((a) => a.type === RR_TYPES.MX)
    .map((a) => {
      const [p, ...h] = a.data.split(' ')
      return { priority: Number(p), host: trimDot(h.join(' ')) }
    })
    .sort((a, b) => a.priority - b.priority || a.host.localeCompare(b.host))

  // RFC 7505: a single MX with an empty target says the domain takes no mail at all
  if (records.length === 1 && records[0].host === '') {
    return { resolver, check: { status: 'info', findings: [f('info', 'mail.mx.null')], hosts: [] } }
  }
  if (!records.length) {
    const own = await addresses(domain, signal)
    const has = own.v4.length + own.v6.length > 0
    return { resolver, check: { status: has ? 'warn' : 'fail', findings: [has ? f('warn', 'mail.mx.implicit') : f('fail', 'mail.mx.none')], hosts: [] } }
  }

  const hosts: MxHost[] = records.map((r) => ({ ...r, v4: [], v6: [] }))
  const failed = new Set<string>()
  await pool(
    hosts.slice(0, MAX_MX),
    4,
    async (h) => {
      try {
        Object.assign(h, await addresses(h.host, signal))
      } catch (e) {
        if (signal.aborted) throw e
        failed.add(h.host)
      }
    },
    signal,
  )
  const findings: Finding[] = [f('pass', 'mail.mx.ok', { n: hosts.length })]
  for (const h of hosts.slice(0, MAX_MX)) {
    if (!failed.has(h.host) && !h.v4.length && !h.v6.length) findings.push(f('fail', 'mail.mx.noAddr', { host: h.host }))
  }
  return { resolver, check: { status: worst(findings.map((x) => x.status)), findings, hosts } }
}

// ---------- SPF ----------

const SPF_LIMIT = 10
const isSpf = (v: string) => /^v=spf1(\s|$)/i.test(v)

interface SpfWalk {
  lookups: number
  includes: string[]
  missing: string[]
  ptr: boolean
}

/** Counts the DNS lookups of one record and follows its include / redirect targets */
async function walkSpf(record: string, signal: AbortSignal, seen: Set<string>, w: SpfWalk): Promise<void> {
  for (const raw of record.split(/\s+/).slice(1)) {
    const term = raw.replace(/^[+\-~?]/, '')
    const m = /^(include|redirect|a|mx|ptr|exists)(?:[:=/]|$)/i.exec(term)
    if (!m) continue
    const kind = m[1].toLowerCase()
    w.lookups++
    if (kind === 'ptr') w.ptr = true
    if (kind !== 'include' && kind !== 'redirect') continue
    const target = trimDot(term.slice(kind.length + 1))
    // 带宏的目标要到收信时才能展开，这里只计一次查询
    if (!target || target.includes('%')) continue
    if (kind === 'include') w.includes.push(target)
    if (seen.has(target) || w.lookups > SPF_LIMIT) continue
    seen.add(target)
    try {
      const next = (await txt(target, signal)).values.filter(isSpf)
      if (next.length !== 1) w.missing.push(target)
      else await walkSpf(next[0], signal, seen, w)
    } catch (e) {
      if (signal.aborted) throw e
      w.missing.push(target)
    }
  }
}

async function checkSpf(domain: string, signal: AbortSignal): Promise<SpfCheck> {
  const records = (await txt(domain, signal)).values.filter(isSpf)
  if (!records.length) return { status: 'fail', findings: [f('fail', 'mail.spf.none')], lookups: 0, includes: [] }
  if (records.length > 1) return { status: 'fail', findings: [f('fail', 'mail.spf.multiple', { n: records.length })], record: records.join('\n'), lookups: 0, includes: [] }

  const record = records[0]
  const terms = record.split(/\s+/).slice(1)
  const all = terms.map((x) => /^([+\-~?]?)all$/i.exec(x)).find(Boolean)
  const redirect = terms.map((x) => /^redirect=(.+)$/i.exec(x)).find(Boolean)
  const findings: Finding[] = []
  if (all) {
    const q = all[1] || '+'
    findings.push(q === '-' ? f('pass', 'mail.spf.all.fail') : q === '~' ? f('pass', 'mail.spf.all.soft') : q === '?' ? f('warn', 'mail.spf.all.neutral') : f('fail', 'mail.spf.all.pass'))
  } else if (redirect) {
    findings.push(f('info', 'mail.spf.redirect', { domain: trimDot(redirect[1]) }))
  } else {
    findings.push(f('warn', 'mail.spf.noAll'))
  }

  const w: SpfWalk = { lookups: 0, includes: [], missing: [], ptr: false }
  await walkSpf(record, signal, new Set([domain]), w)
  findings.push(w.lookups > SPF_LIMIT ? f('fail', 'mail.spf.tooMany', { n: w.lookups }) : f('pass', 'mail.spf.lookups', { n: w.lookups }))
  for (const d of [...new Set(w.missing)]) findings.push(f('fail', 'mail.spf.includeFail', { domain: d }))
  if (w.ptr) findings.push(f('warn', 'mail.spf.ptr'))
  return { status: worst(findings.map((x) => x.status)), findings, record, lookups: w.lookups, includes: [...new Set(w.includes)] }
}

// ---------- DMARC ----------

const isDmarc = (v: string) => /^v=DMARC1\s*(;|$)/i.test(v)

function tags(record: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of record.split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim()
  }
  return out
}

const POLICIES = ['none', 'quarantine', 'reject']

async function checkDmarc(domain: string, signal: AbortSignal): Promise<DmarcCheck> {
  // 没有公共后缀表，无法准确求出组织域：逐级向上找父域的记录，最少保留两段
  const labels = domain.split('.')
  const candidates = labels.slice(0, Math.max(1, labels.length - 1)).map((_, i) => labels.slice(i).join('.'))
  for (const d of candidates) {
    const records = (await txt(`_dmarc.${d}`, signal)).values.filter(isDmarc)
    if (!records.length) continue
    if (records.length > 1) return { status: 'fail', findings: [f('fail', 'mail.dmarc.multiple', { n: records.length })], record: records.join('\n'), domain: d }
    const record = records[0]
    const t = tags(record)
    const inherited = d !== domain
    const p = (t.p ?? '').toLowerCase()
    const sp = (t.sp ?? '').toLowerCase()
    // 子域继承父域的记录时，生效的是 sp（没有 sp 才是 p）
    const effective = inherited && POLICIES.includes(sp) ? sp : p
    const findings: Finding[] = []
    if (inherited) findings.push(f('info', 'mail.dmarc.inherited', { domain: d }))
    if (!POLICIES.includes(p)) findings.push(f('fail', 'mail.dmarc.p.invalid'))
    else findings.push(effective === 'none' ? f('warn', 'mail.dmarc.p.none') : effective === 'quarantine' ? f('pass', 'mail.dmarc.p.quarantine') : f('pass', 'mail.dmarc.p.reject'))
    if (!inherited && POLICIES.includes(sp) && POLICIES.indexOf(sp) < POLICIES.indexOf(p)) findings.push(f('warn', 'mail.dmarc.sp', { p: sp }))
    const pct = t.pct == null ? 100 : Number(t.pct)
    if (Number.isFinite(pct) && pct < 100 && effective !== 'none') findings.push(f('warn', 'mail.dmarc.pct', { n: pct }))
    findings.push(t.rua ? f('pass', 'mail.dmarc.rua', { addr: t.rua.replace(/mailto:/gi, '').replace(/\s+/g, '') }) : f('info', 'mail.dmarc.noRua'))
    return { status: worst(findings.map((x) => x.status)), findings, record, domain: d }
  }
  return { status: 'fail', findings: [f('fail', 'mail.dmarc.none')] }
}

// ---------- DKIM ----------

/**
 * Selectors cannot be listed from DNS, so the names the large mail services use are probed.
 * A domain using its own selector name is only found when that name is entered.
 */
export const COMMON_SELECTORS = [
  'google', '20230601', '20210112', '20161025', // Google Workspace / Gmail
  'selector1', 'selector2', // Microsoft 365
  'default', 'dkim', 'mail', 'email', 'smtp', 'mx', 'key1', 'key2', 's1', 's2', 'k1', 'k2', 'k3', // common defaults; SendGrid, Mailchimp, Mailgun
  'protonmail', 'protonmail2', 'protonmail3', // Proton
  'fm1', 'fm2', 'fm3', 'mesmtp', // Fastmail
  'zoho', 'zmail', // Zoho
  'mandrill', 'mailjet', 'mxvault', 'pm', 'pic', 'mta', 'mg', 'krs', 'cm', 'sm', 'sig1', 'dk', 'api', // Mandrill, Mailjet, Postmark, Mailgun, Campaign Monitor, iCloud
  's1024', 's2048', 'dkim1', 'dkim2', 'm1', 'mail1', 'selector', 'yandex', 'qq', 's201512', 's110527', 'aliyun', // others: Yandex, QQ, NetEase, Aliyun
]

interface Tlv {
  tag: number
  start: number
  len: number
}

function tlv(b: Uint8Array, pos: number): Tlv | null {
  if (pos + 2 > b.length) return null
  const tag = b[pos]
  let len = b[pos + 1]
  let start = pos + 2
  if (len & 0x80) {
    const n = len & 0x7f
    if (n === 0 || n > 4 || start + n > b.length) return null
    len = 0
    for (let i = 0; i < n; i++) len = len * 256 + b[start + i]
    start += n
  }
  return start + len > b.length ? null : { tag, start, len }
}

/** Modulus size of an RSA public key given as SubjectPublicKeyInfo (the usual form) or as a bare RSAPublicKey */
export function rsaBits(der: Uint8Array): number | undefined {
  const outer = tlv(der, 0)
  if (!outer || outer.tag !== 0x30) return
  let first = tlv(der, outer.start)
  if (!first) return
  if (first.tag === 0x30) {
    const bitString = tlv(der, first.start + first.len)
    if (!bitString || bitString.tag !== 0x03) return
    const inner = tlv(der, bitString.start + 1)
    if (!inner || inner.tag !== 0x30) return
    first = tlv(der, inner.start)
  }
  if (!first || first.tag !== 0x02) return
  let i = first.start
  let n = first.len
  while (n > 0 && der[i] === 0) {
    i++
    n--
  }
  return n ? n * 8 - Math.clz32(der[i]) + 24 : undefined
}

function decodeBase64(s: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

async function dkimKey(selector: string, domain: string, signal: AbortSignal): Promise<DkimKey | null> {
  const values = (await txt(`${selector}._domainkey.${domain}`, signal)).values
  const record = values.find((v) => /(^|;)\s*p=/i.test(v))
  if (!record) return null
  const t = tags(record)
  const type = (t.k || 'rsa').toLowerCase()
  const p = (t.p ?? '').replace(/\s+/g, '')
  const der = p ? decodeBase64(p) : null
  const bits = !der ? undefined : type === 'rsa' ? rsaBits(der) : type === 'ed25519' ? der.length * 8 : undefined
  return { selector, record, type, bits, revoked: p === '' }
}

async function checkDkim(domain: string, custom: string | null, signal: AbortSignal): Promise<DkimCheck> {
  // 有些域名给 *._domainkey 配了通配记录（通常是一把空钥匙，表示「本域不签名」）：这时任何选择器都查得到，逐个探测没有意义
  const probe = `ip-page-probe-${Math.random().toString(36).slice(2, 10)}`
  const wildcard = await dkimKey(probe, domain, signal).catch((e) => {
    if (signal.aborted) throw e
    return null
  })
  if (wildcard) {
    const custom1 = custom ? await dkimKey(custom, domain, signal).catch(() => null) : null
    const key = custom1 ? { ...custom1 } : { ...wildcard, selector: '*' }
    return { status: 'info', findings: [f('info', wildcard.revoked ? 'mail.dkim.wildcardEmpty' : 'mail.dkim.wildcard')], keys: [key], tried: 1 }
  }

  const selectors = [...new Set([...(custom ? [custom] : []), ...COMMON_SELECTORS])]
  const keys: DkimKey[] = []
  await pool(
    selectors,
    8,
    async (s) => {
      try {
        const k = await dkimKey(s, domain, signal)
        if (k) keys.push(k)
      } catch (e) {
        if (signal.aborted) throw e
      }
    },
    signal,
  )
  keys.sort((a, b) => selectors.indexOf(a.selector) - selectors.indexOf(b.selector))

  const findings: Finding[] = []
  if (custom && !keys.some((k) => k.selector === custom)) findings.push(f('fail', 'mail.dkim.customMissing', { selector: custom }))
  if (!keys.length) findings.push(f('info', 'mail.dkim.notFound', { n: selectors.length }))
  for (const k of keys) {
    if (k.revoked) findings.push(f('info', 'mail.dkim.revoked', { selector: k.selector }))
    else if (k.type === 'rsa' && k.bits != null && k.bits < 1024) findings.push(f('fail', 'mail.dkim.weak', { selector: k.selector, bits: k.bits }))
    else if (k.type === 'rsa' && k.bits != null && k.bits < 2048) findings.push(f('warn', 'mail.dkim.short', { selector: k.selector, bits: k.bits }))
    else findings.push(f('pass', 'mail.dkim.found', { selector: k.selector }))
  }
  return { status: worst(findings.map((x) => x.status)), findings, keys, tried: selectors.length }
}

// ---------- optional records ----------

async function checkExtra(domain: string, signal: AbortSignal): Promise<ExtraRecord[]> {
  const specs: Array<{ id: ExtraRecord['id']; name: string; test: RegExp }> = [
    { id: 'mtasts', name: `_mta-sts.${domain}`, test: /^v=STSv1\s*(;|$)/i },
    { id: 'tlsrpt', name: `_smtp._tls.${domain}`, test: /^v=TLSRPTv1\s*(;|$)/i },
    { id: 'bimi', name: `default._bimi.${domain}`, test: /^v=BIMI1\s*(;|$)/i },
  ]
  return Promise.all(
    specs.map(async (s) => {
      try {
        return { id: s.id, name: s.name, record: (await txt(s.name, signal)).values.find((v) => s.test.test(v)) }
      } catch (e) {
        if (signal.aborted) throw e
        return { id: s.id, name: s.name }
      }
    }),
  )
}

export async function checkMail(domain: string, selector: string | null, signal: AbortSignal): Promise<MailReport> {
  // MX 先查：域名不存在时直接报错，不再发后面几十个查询
  const { check: mx, resolver } = await checkMx(domain, signal)
  const [spf, dmarc, dkim, extra] = await Promise.all([checkSpf(domain, signal), checkDmarc(domain, signal), checkDkim(domain, selector, signal), checkExtra(domain, signal)])
  const overall = worst([mx.status, spf.status, dmarc.status, dkim.status === 'fail' || dkim.status === 'warn' ? dkim.status : 'info'])
  return { domain, resolver, mx, spf, dkim, dmarc, extra, overall: overall === 'info' ? 'pass' : overall }
}
