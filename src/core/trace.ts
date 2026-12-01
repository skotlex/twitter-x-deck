/**
 * 재생 추적 — 다른 탭에 있는데 영상·소리가 도는 일을 나중에 되짚기 위한 기록.
 *
 * 증상이 간헐적이라 재현하며 볼 수 없다. 그래서 늘 적어 두고, 증상을 겪은 뒤에
 * 프로젝트 폴더의 `logs/media-trace-<PC 이름>.log` 를 연다.
 *
 * 기록은 세 곳에서 나온다.
 *   - MAIN world 인터셉터 — 덱이 얹힌 문서와 숨은 프레임마다. 영상 이벤트·우리가
 *     떼어낸 재생·탭이 가려진 순간·가려진 채 도는 영상 경보 (`injected/mediaTrace.ts`)
 *   - 덱(ISOLATED) — 사용자가 영상을 보기로 한 순간과 그 까닭 (`content/traceRelay.ts`)
 *   - 백그라운드 — 브라우저가 알려주는 '이 탭에서 소리가 난다' 와 탭 전환
 *
 * 파일은 확장이 쓸 수 없어 이미지 번역 브리지(네이티브 호스트)가 대신 쓴다.
 *
 * 여기에는 어느 세계에서도 쓸 수 있는 순수한 조각만 둔다.
 */

/** MAIN world ↔ 같은 프레임의 ISOLATED 중계 사이에 오가는 `postMessage` 의 채널. */
export const TRACE_CHANNEL = 'xdeck/trace'

/** 중계 → 백그라운드. 기록 묶음을 넘긴다. */
export const MEDIA_TRACE = 'xdeck:media-trace'

/** 백그라운드 → 탭의 모든 프레임. 지금 떠 있는 영상을 전부 적게 한다. */
export const TRACE_DUMP = 'xdeck:trace-dump'

/** 기록 한 건에 붙는 값. 한 줄에 `키=값` 으로 늘어놓는다. */
export type TraceValue = string | number | boolean | null

export interface TraceEntry {
  /** 일어난 시각(ms). 모아 보내는 사이 늦어져도 순서를 되짚을 수 있게 그 자리에서 잰다. */
  t: number
  /** 어느 문서에서 — host · foryou · following · page · compose · thread · deck … */
  ctx: string
  /** 무슨 일 — play · pause · detach · ALERT … */
  ev: string
  data?: Record<string, TraceValue>
}

/** 한 묶음에 담는 기록 수의 상한. 넘치는 것은 다음 묶음으로. */
export const TRACE_BATCH_LIMIT = 100

/** 값 하나의 길이 상한. 페이지가 보낸 것도 섞이므로 한 줄이 파일을 잡아먹지 않게 자른다. */
const VALUE_LIMIT = 200

function clipValue(value: string): string {
  const flat = value.replace(/[\r\n\t]+/g, ' ')
  return flat.length > VALUE_LIMIT ? `${flat.slice(0, VALUE_LIMIT - 1)}…` : flat
}

/**
 * 받은 것에서 기록 모양을 갖춘 것만 건진다.
 *
 * MAIN world 에서 올라오는 것은 페이지(x.com)도 같은 통로로 흉내 낼 수 있다. 파일에
 * 적힐 뿐이라 해는 없지만, 모양이 틀린 것과 지나치게 긴 것은 여기서 버린다.
 */
export function sanitizeEntries(value: unknown): TraceEntry[] {
  if (!Array.isArray(value)) return []
  const entries: TraceEntry[] = []
  for (const raw of value.slice(0, TRACE_BATCH_LIMIT)) {
    if (!raw || typeof raw !== 'object') continue
    const { t, ctx, ev, data } = raw as Record<string, unknown>
    if (typeof t !== 'number' || !Number.isFinite(t)) continue
    if (typeof ctx !== 'string' || typeof ev !== 'string') continue
    const entry: TraceEntry = { t, ctx: clipValue(ctx), ev: clipValue(ev) }
    if (data && typeof data === 'object') {
      const clean: Record<string, TraceValue> = {}
      for (const [key, item] of Object.entries(data as Record<string, unknown>).slice(0, 40)) {
        if (!/^[\w.-]{1,32}$/.test(key)) continue
        if (item === null || typeof item === 'boolean') clean[key] = item
        else if (typeof item === 'number') clean[key] = Number.isFinite(item) ? item : String(item)
        else if (typeof item === 'string') clean[key] = clipValue(item)
      }
      entry.data = clean
    }
    entries.push(entry)
  }
  return entries
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

/** 이 PC 의 시각으로. 증상을 겪은 시각을 사람이 기억하는 그대로 찾을 수 있어야 한다. */
export function formatStampLocal(ms: number): string {
  const at = new Date(ms)
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ` +
    `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}`
  )
}

function formatValue(value: TraceValue): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? '1' : '0'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(2)
  // 공백이 든 값은 따옴표로 묶어 `키=값` 경계가 흐트러지지 않게 한다.
  return value === '' || /[\s"=]/.test(value) ? JSON.stringify(value) : value
}

/**
 * 파일에 적을 한 줄.
 *
 * `where` 는 어느 탭·프레임에서 왔는지 — 백그라운드만 아는 값이라 거기서 붙인다.
 * 경보는 `ALERT` 로 시작해 grep 한 번으로 증상이 난 자리를 찾을 수 있다.
 */
export function formatTraceLine(entry: TraceEntry, where: string): string {
  const fields = Object.entries(entry.data ?? {}).map(([key, value]) => `${key}=${formatValue(value)}`)
  return [formatStampLocal(entry.t), where, `[${entry.ctx}]`, entry.ev, ...fields].join(' ')
}

/**
 * 영상 주소를 짧게. 같은 영상을 덱 쪽 기록과 MAIN world 쪽 기록에서 맞춰 볼 수 있으면 된다.
 *
 * x.com 영상 주소는 `video.twimg.com/ext_tw_video/<id>/pu/vid/avc1/720x1280/<이름>.mp4`
 * 꼴이라 마지막 조각(파일 이름)과 숫자 id 하나면 가려진다. HLS 는 `blob:` 이라 주소가
 * 아무것도 말해주지 않는다.
 */
export function shortMediaSrc(url: string | null | undefined): string {
  if (!url) return ''
  if (url.startsWith('blob:')) return 'blob'
  try {
    const parsed = new URL(url)
    const parts = parsed.pathname.split('/').filter(Boolean)
    const id = parts.find((part) => /^\d{6,}$/.test(part))
    const name = parts.at(-1) ?? ''
    return clipValue([id, name].filter(Boolean).join('/') || parsed.hostname)
  } catch {
    return clipValue(url)
  }
}
