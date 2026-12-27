/**
 * Parses the raw headers of an email: the route it took (Received lines), the receiving server's
 * SPF / DKIM / DMARC verdicts and the sender fields. Pure text processing, nothing is sent anywhere.
 */
import { isIP, isPrivateIP } from './ip'

export interface Header {
  name: string
  value: string
}

/** Unfolds continuation lines and stops at the first blank line (where the message body starts) */
export function parseHeaders(raw: string): Header[] {
  const out: Header[] = []
  const lines = raw.replace(/\r\n?/g, '\n').replace(/^\n+/, '').split('\n')
  for (const line of lines) {
    if (line.trim() === '') {
      if (out.length) break
      continue
    }
    if (/^[ \t]/.test(line)) {
      if (out.length) out[out.length - 1].value += ` ${line.trim()}`
      continue
    }
    const m = /^([!-9;-~]+):[ \t]?(.*)$/.exec(line)
    if (m) out.push({ name: m[1], value: m[2].trim() })
  }
  return out
}

function decodeBytes(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

/** RFC 2047 encoded words (`=?UTF-8?B?…?=`) in a header value */
export function decodeWords(value: string): string {
  return value
    .replace(/(\?=)\s+(=\?)/g, '$1$2')
    .replace(/=\?([^?\s]+)\?([bBqQ])\?([^?]*)\?=/g, (whole, charset: string, enc: string, text: string) => {
      try {
        if (enc.toLowerCase() === 'b') return decodeBytes(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)), charset)
        const bytes: number[] = []
        for (let i = 0; i < text.length; i++) {
          if (text[i] === '_') bytes.push(32)
          else if (text[i] === '=' && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 1, i + 3))) {
            bytes.push(parseInt(text.slice(i + 1, i + 3), 16))
            i += 2
          } else bytes.push(text.charCodeAt(i))
        }
        return decodeBytes(Uint8Array.from(bytes), charset)
      } catch {
        return whole
      }
    })
}

export interface Hop {
  from?: string
  /** Address the receiving server saw the connection come from */
  ip?: string
  by?: string
  /** Protocol keyword after "with": ESMTPS, HTTP, LMTP… */
  with?: string
  /** True when the Received line mentions TLS (ESMTPS / "version=TLS…") */
  tls: boolean
  date?: Date
  /** Seconds since the previous hop; negative when the two servers' clocks disagree */
  delay?: number
  raw: string
}

const bareIp = (s: string) => s.replace(/^\[|\]$/g, '').replace(/^IPv6:/i, '')

function findIp(text: string): string | undefined {
  const found: string[] = []
  for (const m of text.matchAll(/\[(?:IPv6:)?([0-9a-fA-F:.]+)\]/gi)) found.push(m[1])
  for (const m of text.matchAll(/\(([^()]*)\)/g)) for (const w of m[1].split(/[\s,]+/)) found.push(bareIp(w))
  const ips = found.filter((x) => isIP(x))
  return ips.find((x) => !isPrivateIP(x)) ?? ips[0]
}

function parseDate(s: string): Date | undefined {
  const t = Date.parse(s.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim())
  return Number.isNaN(t) ? undefined : new Date(t)
}

export function parseReceived(value: string): Hop {
  const semi = value.lastIndexOf(';')
  const body = semi < 0 ? value : value.slice(0, semi)
  const date = semi < 0 ? undefined : parseDate(value.slice(semi + 1))
  const fromMatch = /(?:^|\s)from\s+(\S+)/i.exec(body)
  const byIndex = body.search(/(?:^|\s)by\s+\S/i)
  const byMatch = /(?:^|\s)by\s+(\S+)/i.exec(body)
  const withMatch = /\swith\s+(Microsoft SMTP Server|\S+)/i.exec(body)
  // 连接来源的地址写在 from 子句里（by 之前）
  const fromClause = fromMatch ? body.slice(fromMatch.index, byIndex > fromMatch.index ? byIndex : undefined) : ''
  const fromHost = fromMatch ? bareIp(fromMatch[1]) : undefined
  const ip = fromMatch ? findIp(fromClause) ?? (fromHost && isIP(fromHost) ? fromHost : undefined) : undefined
  const proto = withMatch?.[1].replace(/[;,]$/, '')
  return {
    from: fromHost !== ip ? fromHost : undefined,
    ip,
    by: byMatch ? bareIp(byMatch[1]).replace(/[;,]$/, '') : undefined,
    with: proto,
    tls: /^(E?SMTPS|E?SMTPSA|UTF8SMTPS|UTF8SMTPSA|HTTPS)$/i.test(proto ?? '') || /version=TLS|\(TLS|using TLS|cipher=/i.test(body),
    date,
    raw: value,
  }
}

export interface AuthResult {
  /** spf, dkim, dmarc, arc, … */
  method: string
  /** pass, fail, softfail, neutral, none, temperror, permerror, … */
  result: string
  /** The property values that say what was checked, e.g. `header.d=example.org` */
  props: string[]
  comment?: string
}

function parseAuthSegments(segments: string[]): AuthResult[] {
  const out: AuthResult[] = []
  for (const seg of segments) {
    const m = /^\s*([a-z][a-z0-9-]*)\s*=\s*([a-z]+)/i.exec(seg)
    if (!m) continue
    const comment = /\(([^()]*)\)/.exec(seg)?.[1].trim()
    const rest = seg.slice(m[0].length).replace(/\([^()]*\)/g, ' ')
    const props = [...rest.matchAll(/([a-z]+\.[a-z0-9_-]+)=("[^"]*"|\S+)/gi)].map((p) => `${p[1]}=${p[2].replace(/^"|"$/g, '')}`)
    out.push({ method: m[1].toLowerCase(), result: m[2].toLowerCase(), props, comment })
  }
  return out
}

export interface AuthSummary {
  /** Which header the verdicts come from */
  source: 'Authentication-Results' | 'ARC-Authentication-Results' | 'Received-SPF'
  /** The server that made the checks, when the header names it */
  server?: string
  results: AuthResult[]
}

export interface Sender {
  from?: string
  to?: string
  subject?: string
  date?: string
  messageId?: string
  returnPath?: string
  replyTo?: string
  mailer?: string
  /** X-Originating-IP and similar: the address of the device that submitted the message */
  originIp?: string
}

export type Alignment = 'aligned' | 'mismatch' | 'absent'

export interface Analysis {
  headerCount: number
  sender: Sender
  fromDomain?: string
  returnPathDomain?: string
  /** Signing domain and selector of every DKIM-Signature header */
  signatures: Array<{ domain: string; selector?: string }>
  dkimAlignment: Alignment
  spfAlignment: Alignment
  auth?: AuthSummary
  /** In the order the message travelled: the first entry is the server closest to the sender */
  hops: Hop[]
  /** Seconds from the first to the last timestamped hop */
  totalSeconds?: number
}

function addressDomain(value: string | undefined): string | undefined {
  if (!value) return
  const m = /<[^<>@\s]*@([^<>\s]+)>/.exec(value) ?? /[^\s<>@"]+@([a-z0-9._-]+)/i.exec(value)
  return m?.[1].toLowerCase().replace(/\.$/, '')
}

/** Relaxed alignment as DMARC uses it, approximated without a public suffix list: one name is the other or a parent of it */
const related = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)

export function analyze(raw: string): Analysis {
  const headers = parseHeaders(raw)
  const all = (name: string) => headers.filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value)
  const first = (...names: string[]) => {
    for (const n of names) {
      const v = all(n)[0]
      if (v) return decodeWords(v)
    }
  }

  const hops = all('Received').map(parseReceived).reverse()
  for (let i = 1; i < hops.length; i++) {
    const a = hops[i - 1].date
    const b = hops[i].date
    if (a && b) hops[i].delay = Math.round((b.getTime() - a.getTime()) / 1000)
  }
  const dated = hops.filter((h) => h.date)
  const totalSeconds = dated.length > 1 ? Math.round((dated[dated.length - 1].date!.getTime() - dated[0].date!.getTime()) / 1000) : undefined

  let auth: AuthSummary | undefined
  const ar = all('Authentication-Results')[0]
  const arc = all('ARC-Authentication-Results')[0]
  const rspf = all('Received-SPF')[0]
  if (ar) {
    const parts = ar.split(';')
    // Microsoft 365 省略了开头的服务器名，第一段就是结论
    const named = !/^\s*[a-z][a-z0-9-]*\s*=\s*[a-z]+/i.test(parts[0])
    auth = { source: 'Authentication-Results', server: named ? parts[0].trim().split(/\s+/)[0] || undefined : undefined, results: parseAuthSegments(named ? parts.slice(1) : parts) }
  } else if (arc) {
    const [, server, ...rest] = arc.split(';')
    auth = { source: 'ARC-Authentication-Results', server: server?.trim().split(/\s+/)[0] || undefined, results: parseAuthSegments(rest) }
  } else if (rspf) {
    const m = /^\s*([a-z]+)/i.exec(rspf)
    if (m) auth = { source: 'Received-SPF', results: [{ method: 'spf', result: m[1].toLowerCase(), props: [], comment: /\(([^()]*)\)/.exec(rspf)?.[1].trim() }] }
  }
  if (auth && !auth.results.length) auth = undefined

  const signatures = all('DKIM-Signature')
    .map((v) => {
      const t: Record<string, string> = {}
      for (const part of v.split(';')) {
        const i = part.indexOf('=')
        if (i > 0) t[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim()
      }
      return { domain: (t.d ?? '').toLowerCase(), selector: t.s || undefined }
    })
    .filter((s) => s.domain)

  const sender: Sender = {
    from: first('From'),
    to: first('To'),
    subject: first('Subject'),
    date: first('Date'),
    messageId: first('Message-ID', 'Message-Id'),
    returnPath: first('Return-Path'),
    replyTo: first('Reply-To'),
    mailer: first('X-Mailer', 'User-Agent'),
    originIp: [first('X-Originating-IP', 'X-Source-IP', 'X-Sender-IP')].map((v) => (v ? bareIp(v.trim()) : undefined)).find((v) => v && isIP(v)),
  }
  const fromDomain = addressDomain(sender.from)
  const returnPathDomain = addressDomain(sender.returnPath)
  const dkimAlignment: Alignment = !signatures.length || !fromDomain ? 'absent' : signatures.some((s) => related(s.domain, fromDomain)) ? 'aligned' : 'mismatch'
  const spfAlignment: Alignment = !returnPathDomain || !fromDomain ? 'absent' : related(returnPathDomain, fromDomain) ? 'aligned' : 'mismatch'

  return { headerCount: headers.length, sender, fromDomain, returnPathDomain, signatures, dkimAlignment, spfAlignment, auth, hops, totalSeconds }
}

/** 1.2 s style durations, without localized unit names */
export function formatDuration(seconds: number): string {
  const s = Math.abs(seconds)
  const sign = seconds < 0 ? '−' : ''
  if (s < 60) return `${sign}${s} s`
  if (s < 3600) return `${sign}${Math.floor(s / 60)} min ${s % 60} s`
  if (s < 86400) return `${sign}${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
  return `${sign}${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`
}

export const SAMPLE = `Delivered-To: alice@example.net
Received: by 2002:a05:6a10:8e0a:b0:5c1:2f3a:9d1 with SMTP id k10csp1234567pxf;
        Mon, 14 Dec 2026 01:15:42 -0800 (PST)
Return-Path: <bob@example.org>
Received: from fhigh-a4-smtp.messagingengine.com (fhigh-a4-smtp.messagingengine.com. [103.168.172.155])
        by mx.google.com with ESMTPS id d9443c01a7336-2a1b2c3d4e5si1234567plb.211.2026.12.14.01.15.41
        for <alice@example.net>
        (version=TLS1_3 cipher=TLS_AES_256_GCM_SHA384 bits=256/256);
        Mon, 14 Dec 2026 01:15:41 -0800 (PST)
Received-SPF: pass (google.com: domain of bob@example.org designates 103.168.172.155 as permitted sender) client-ip=103.168.172.155;
Authentication-Results: mx.google.com;
       dkim=pass header.i=@example.org header.s=fm2 header.b=Qm9iJ3Mg;
       spf=pass (google.com: domain of bob@example.org designates 103.168.172.155 as permitted sender) smtp.mailfrom=bob@example.org;
       dmarc=pass (p=QUARANTINE sp=QUARANTINE dis=NONE) header.from=example.org
Received: from phl-compute-05.internal (phl-compute-05.internal [10.202.2.45])
        by mailfhigh.phl.internal (Postfix) with ESMTP id 8B2F1EC0071
        for <alice@example.net>; Mon, 14 Dec 2026 04:15:38 -0500 (EST)
Received: from phl-mailfrontend-01 ([10.202.2.162])
        by phl-compute-05.internal (MEProxy); Mon, 14 Dec 2026 04:15:36 -0500
DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=example.org; h=
        cc:content-type:date:from:message-id:mime-version:subject:to;
        s=fm2; t=1797239736; bh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=;
        b=Qm9iJ3MgZXhhbXBsZSBzaWduYXR1cmUsIG5vdCBhIHJlYWwgb25l
X-Mailer: MessagingEngine.com Webmail Interface
MIME-Version: 1.0
Message-Id: <5f3c1a9e-7b2d-4c1e-9f0a-2d6b8e4a1c33@app.fastmail.com>
Date: Mon, 14 Dec 2026 10:15:35 +0100
From: =?UTF-8?B?Qm9iIE3DvGxsZXI=?= <bob@example.org>
To: Alice <alice@example.net>
Subject: =?UTF-8?Q?Quarterly_report_=E2=80=93_draft?=
Content-Type: text/plain
`
