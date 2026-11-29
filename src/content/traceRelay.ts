/**
 * 재생 추적 기록을 백그라운드로 나른다. 흐름은 [trace.ts](../core/trace.ts) 참고.
 *
 * MAIN world 추적기는 chrome API 를 못 쓴다. 같은 프레임의 ISOLATED world(여기)가
 * `postMessage` 로 받아 백그라운드에 넘기고, 반대로 백그라운드가 '지금 영상을 다 적어라'
 * 고 하면 MAIN world 로 내려보낸다.
 *
 * 덱 자신(ISOLATED)도 `traceNote` 로 같은 길에 싣는다 — 사용자가 영상을 보기로 한
 * 순간과 그 까닭은 덱만 안다.
 */
import {
  MEDIA_TRACE,
  sanitizeEntries,
  TRACE_BATCH_LIMIT,
  TRACE_CHANNEL,
  TRACE_DUMP,
  type TraceEntry,
  type TraceValue,
} from '@core/trace'

/** 백그라운드로 보내는 간격. 영상 이벤트는 몰려 오므로 묶어서 보낸다. */
const SEND_MS = 1000

let pending: TraceEntry[] = []
let timer = 0

function canSend(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function'
}

function send(): void {
  timer = 0
  if (pending.length === 0) return
  const batch = pending.slice(0, TRACE_BATCH_LIMIT)
  pending = pending.slice(TRACE_BATCH_LIMIT)
  try {
    // 답을 기다리지 않는다. 확장을 새로 올려 이 문맥이 끊긴 뒤라면 그냥 잃는다.
    void chrome.runtime.sendMessage({ type: MEDIA_TRACE, entries: batch })?.catch?.(() => {})
  } catch {
    // 위와 같다.
  }
  if (pending.length > 0) timer = window.setTimeout(send, 0)
}

function enqueue(entries: TraceEntry[]): void {
  if (!canSend() || entries.length === 0) return
  pending.push(...entries)
  // 백그라운드가 잠든 사이 쌓이기만 하지 않게 상한을 둔다. 오래된 것부터 버린다.
  if (pending.length > 2000) pending = pending.slice(-2000)
  if (!timer) timer = window.setTimeout(send, SEND_MS)
}

/** 덱이 남기는 기록. 영상 요소가 아니라 사용자의 뜻(눌렀다·소리를 켰다)을 적는다. */
export function traceNote(ev: string, data: Record<string, TraceValue> = {}): void {
  enqueue([{ t: Date.now(), ctx: 'deck', ev, data }])
}

let relaying = false

/** 이 프레임의 MAIN world 추적기와 백그라운드를 잇는다. 프레임마다 한 번. */
export function startTraceRelay(): void {
  if (relaying || !canSend()) return
  relaying = true

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return
    const data = event.data as { channel?: unknown; dir?: unknown; entries?: unknown } | null
    if (data?.channel !== TRACE_CHANNEL || data.dir !== 'up') return
    enqueue(sanitizeEntries(data.entries))
  })

  chrome.runtime.onMessage.addListener((message: unknown) => {
    const { type, reason } = (message ?? {}) as { type?: unknown; reason?: unknown }
    if (type !== TRACE_DUMP) return undefined
    window.postMessage(
      { channel: TRACE_CHANNEL, dir: 'down', reason: typeof reason === 'string' ? reason : 'request' },
      window.location.origin,
    )
    return undefined
  })
}
