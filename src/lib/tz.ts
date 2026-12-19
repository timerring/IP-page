/** Offset of a time zone from UTC in minutes at the given moment (DST-aware), or null if unknown. */
export function tzOffsetMinutes(timeZone: string, at = new Date()): number | null {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value
    if (!part) return null
    if (part === 'GMT') return 0
    const m = part.match(/^GMT([+-])(\d{2}):?(\d{2})?$/)
    if (!m) return null
    return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0))
  } catch {
    return null
  }
}

/** "UTC+8", "UTC−3:30", "UTC" */
export function formatOffset(min: number): string {
  if (min === 0) return 'UTC'
  const a = Math.abs(min)
  const h = Math.floor(a / 60)
  const m = a % 60
  return `UTC${min < 0 ? '−' : '+'}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`
}

/** Local wall-clock time "HH:mm" in the given zone, or null for an invalid zone. */
export function timeIn(timeZone: string, locale: string, at = new Date()): string | null {
  try {
    return new Intl.DateTimeFormat(locale, { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
  } catch {
    return null
  }
}

export const browserTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}
