/**
 * MAIN world 재생 추적기. 기록 형식과 흐름은 [trace.ts](../core/trace.ts) 참고.
 *
 * 이 문서에서 영상이 언제·왜 돌기 시작했고, 탭이 가려진 순간 무엇이 돌고 있었는지를
 * 남긴다. 덱의 영상은 그림자 DOM 안에 있어 문서에 건 리스너에 닿지 않는다 — 영상
 * 이벤트는 그림자 경계를 넘지 않는다. 그림자는 열린(`open`) 것이라 MAIN world 에서도
 * 들여다볼 수 있어, 그 뿌리에도 따로 건다.
 *
 * **가시성 위장보다 먼저 깔아야 한다.** 위장은 `document.hidden` 을 늘 거짓으로 바꾸고
 * `visibilitychange` 를 맨 앞에서 삼킨다. 진짜 값과 진짜 이벤트를 보려면 그 전에 원본을
 * 잡고 리스너를 앞줄에 세워야 한다. 원본 게터는 이 모듈이 읽히는 순간(문서 시작) 잡는다.
 */
import { isDeckMedia } from '@core/playback'
import { isMasked, MASK_ATTR, OVERLAY_ID } from '@core/role'
import {
  shortMediaSrc,
  TRACE_BATCH_LIMIT,
  TRACE_CHANNEL,
  type TraceEntry,
  type TraceValue,
} from '@core/trace'

const realHiddenGetter = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden')?.get
const realHasFocus = Document.prototype.hasFocus

/** 탭이 실제로 가려져 있는지. 위장과 무관한 값. */
function reallyHidden(): boolean {
  try {
    return realHiddenGetter?.call(document) === true
  } catch {
    return false
  }
}

function reallyFocused(): boolean {
  try {
    return realHasFocus.call(document)
  } catch {
    return false
  }
}

/** 가려진 채 도는 영상을 훑는 주기. 가려진 탭의 타이머는 어차피 이보다 촘촘히 돌지 않는다. */
const WATCH_MS = 5000

/** 경보가 이어지는 동안 다시 적는 간격. 처음 한 번만 적으면 얼마나 오래 돌았는지 모른다. */
const ALERT_REPEAT_MS = 30_000

/** 기록을 모아 보내는 간격. */
const FLUSH_MS = 1000

/** 10초에 적는 기록 수의 상한. 넘치면 버리고 몇 건 버렸는지만 적는다. */
const RATE_WINDOW_MS = 10_000
const RATE_LIMIT = 400

/** 영상 이벤트 중 재생과 닿는 것만. `timeupdate` 따위는 기록을 묻어버린다. */
const MEDIA_EVENTS = ['play', 'playing', 'pause', 'ended', 'emptied', 'volumechange', 'error'] as const

export interface MediaTraceOptions {
  /** 이 문서가 무엇인지 — host(덱이 얹힌 문서) · 컬럼 이름 · page · compose · thread. */
  ctx: string
  /**
   * 이 문서에서 영상이 돌면 안 되는 상황인지 (탭 가시성과 별개로).
   * 수집 프레임·타래 프레임은 늘, 덱이 얹힌 문서는 덮여 있을 때 x.com 영상이 그렇다.
   */
  forbidden: (media: HTMLMediaElement) => boolean
}

let installed: MediaTraceOptions | null = null
let queue: TraceEntry[] = []
let flushTimer = 0
let windowStart = 0
let windowCount = 0
let dropped = 0

const ids = new WeakMap<HTMLMediaElement, string>()
let nextId = 0

function idOf(media: HTMLMediaElement): string {
  let id = ids.get(media)
  if (!id) {
    nextId += 1
    id = `v${nextId}`
    ids.set(media, id)
  }
  return id
}

/** 이 영상이 든 게시물. 덱 카드도 x.com 카드도 `article` 안에 상세 주소 링크를 둔다. */
function statusOf(media: HTMLMediaElement): string {
  const link = media.closest('article')?.querySelector<HTMLAnchorElement>('a[href*="/status/"]')
  return /\/status\/(\d+)/.exec(link?.href ?? '')?.[1] ?? ''
}

function round(value: number, digits = 1): number {
  if (!Number.isFinite(value)) return -1
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

/** 영상 하나의 지금 상태. */
function describe(media: HTMLMediaElement): Record<string, TraceValue> {
  const deck = isDeckMedia(media.getRootNode(), OVERLAY_ID)
  return {
    id: idOf(media),
    owner: deck ? 'deck' : 'x',
    where: media.closest('[role="dialog"]') ? 'dialog' : 'inline',
    tweet: statusOf(media),
    src: shortMediaSrc(media.currentSrc || media.getAttribute('src')),
    paused: media.paused,
    ended: media.ended,
    muted: media.muted,
    vol: round(media.volume, 2),
    t: round(media.currentTime),
    dur: round(media.duration),
    rs: media.readyState,
    autoplay: media.autoplay,
    loop: media.loop,
    conn: media.isConnected,
  }
}

/** 문서 전체의 지금 상태. 모든 기록에 붙여 어떤 조건에서 일어났는지 함께 본다. */
function pageState(): Record<string, TraceValue> {
  return {
    hidden: reallyHidden(),
    focus: reallyFocused(),
    masked: isMasked(),
  }
}

function flush(): void {
  flushTimer = 0
  if (queue.length === 0) return
  const batch = queue.slice(0, TRACE_BATCH_LIMIT)
  queue = queue.slice(TRACE_BATCH_LIMIT)
  try {
    window.postMessage({ channel: TRACE_CHANNEL, dir: 'up', entries: batch }, window.location.origin)
  } catch {
    // 보낼 수 없는 문서다. 기록을 잃을 뿐 페이지에는 영향이 없다.
  }
  if (queue.length > 0) flushTimer = window.setTimeout(flush, 0)
}

/** 기록 한 건. 설치 전에는 아무 일도 하지 않는다. */
export function trace(ev: string, data: Record<string, TraceValue> = {}): void {
  if (!installed) return
  const now = Date.now()
  if (now - windowStart > RATE_WINDOW_MS) {
    if (dropped > 0) {
      queue.push({ t: now, ctx: installed.ctx, ev: 'dropped', data: { count: dropped } })
      dropped = 0
    }
    windowStart = now
    windowCount = 0
  }
  windowCount += 1
  if (windowCount > RATE_LIMIT) {
    dropped += 1
    return
  }
  queue.push({ t: now, ctx: installed.ctx, ev, data })
  if (!flushTimer) flushTimer = window.setTimeout(flush, FLUSH_MS)
}

/** 영상 하나에 대한 기록. 영상 상태와 문서 상태를 함께 싣는다. */
export function traceMedia(ev: string, media: HTMLMediaElement, extra: Record<string, TraceValue> = {}): void {
  if (!installed) return
  trace(ev, { ...describe(media), ...pageState(), ...extra })
}

/** 이 문서와 덱 그림자 안의 모든 영상. */
function allMedia(): HTMLMediaElement[] {
  const found: HTMLMediaElement[] = []
  const collect = (root: ParentNode | null | undefined) => {
    root?.querySelectorAll('video,audio').forEach((node) => {
      if (node instanceof HTMLMediaElement) found.push(node)
    })
  }
  collect(document)
  collect(document.getElementById(OVERLAY_ID)?.shadowRoot)
  return found
}

const playing = (media: HTMLMediaElement) => !media.paused && !media.ended

/** 지금 도는 영상의 id 목록. 가시성이 바뀐 순간에 무엇이 돌고 있었는지 한 줄로 남긴다. */
function playingSummary(): string {
  return allMedia()
    .filter(playing)
    .map((media) => `${idOf(media)}${media.muted ? '' : '(sound)'}`)
    .join(',')
}

/**
 * 영상 이벤트를 이 뿌리에서 받는다.
 *
 * 포착 단계로 건다 — 영상 이벤트는 거품처럼 올라오지 않아 포착 단계에서만 위에서 받는다.
 */
function listen(root: Document | ShadowRoot): void {
  for (const type of MEDIA_EVENTS) {
    root.addEventListener(
      type,
      (event) => {
        const media = event.target
        if (!(media instanceof HTMLMediaElement)) return
        traceMedia(type, media)
      },
      true,
    )
  }
}

/**
 * 가려진 채로, 또는 돌면 안 되는 자리에서 도는 영상을 찾는다.
 *
 * 증상 그 자체다. 처음 걸린 순간 `ALERT playing-unseen` 을, 이어지는 동안 30초마다
 * `ALERT still-playing` 을, 멈추면 `ALERT-END` 를 적는다.
 */
function createWatch(options: MediaTraceOptions): () => void {
  const alerting = new Map<HTMLMediaElement, { since: number; logged: number }>()

  return () => {
    const now = Date.now()
    const hidden = reallyHidden()
    const seen = new Set<HTMLMediaElement>()

    for (const media of allMedia()) {
      if (!playing(media)) continue
      const reason = hidden ? 'tab-hidden' : options.forbidden(media) ? 'forbidden' : ''
      if (!reason) continue
      seen.add(media)
      const known = alerting.get(media)
      if (!known) {
        alerting.set(media, { since: now, logged: now })
        traceMedia('ALERT playing-unseen', media, { reason })
      } else if (now - known.logged >= ALERT_REPEAT_MS) {
        known.logged = now
        traceMedia('ALERT still-playing', media, { reason, forSec: Math.round((now - known.since) / 1000) })
      }
    }

    for (const [media, known] of alerting) {
      if (seen.has(media)) continue
      alerting.delete(media)
      traceMedia('ALERT-END', media, { forSec: Math.round((now - known.since) / 1000) })
    }
  }
}

/**
 * 추적을 건다. 문서마다 한 번.
 *
 * 평범한 x.com 탭(덱과 무관한 문서)에서는 부르지 않는다 — 그건 사용자가 직접 보는 화면이다.
 */
export function installMediaTrace(options: MediaTraceOptions): void {
  if (installed) return
  installed = options

  listen(document)

  // 덱 그림자는 덱이 뜬 뒤에야 생긴다. 생기면 한 번 건다.
  let shadowHooked = false
  const hookShadow = () => {
    if (shadowHooked) return
    const shadow = document.getElementById(OVERLAY_ID)?.shadowRoot
    if (!shadow) return
    shadowHooked = true
    listen(shadow)
    trace('deck-shadow-hooked')
  }

  // 위장이 삼키기 전에 받는다 — 같은 자리(window, 포착 단계)에 먼저 건 리스너가 먼저 돈다.
  let lastHidden = reallyHidden()
  const checkVisibility = (cause: string) => {
    const hidden = reallyHidden()
    if (hidden === lastHidden) return
    lastHidden = hidden
    trace(hidden ? 'tab-hidden' : 'tab-visible', { cause, ...pageState(), playing: playingSummary() })
  }
  window.addEventListener('visibilitychange', () => checkVisibility('event'), true)
  window.addEventListener('pageshow', () => checkVisibility('pageshow'), true)
  window.addEventListener('focus', () => checkVisibility('focus'), true)

  // 덱이 덮개를 걸고 걷는 순간. 통과 모드로 비켜선 동안 튼 x.com 영상이 여기서 갈린다.
  let lastMasked = isMasked()
  new MutationObserver(() => {
    const masked = isMasked()
    if (masked === lastMasked) return
    lastMasked = masked
    trace(masked ? 'mask-on' : 'mask-off', { ...pageState(), playing: playingSummary() })
  }).observe(document.documentElement, { attributes: true, attributeFilter: [MASK_ATTR] })

  const watch = createWatch(options)
  window.setInterval(() => {
    hookShadow()
    // 타이머가 늦게 돌아도 가시성 변화를 놓치지 않는다 (이벤트를 페이지가 먼저 막았을 수 있다).
    checkVisibility('poll')
    watch()
  }, WATCH_MS)

  // 백그라운드가 '이 탭에서 소리가 난다' 를 알아채면 지금 떠 있는 영상을 전부 적게 한다.
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return
    const data = event.data as { channel?: unknown; dir?: unknown; reason?: unknown } | null
    if (data?.channel !== TRACE_CHANNEL || data.dir !== 'down') return
    const reason = typeof data.reason === 'string' ? data.reason : 'request'
    const media = allMedia()
    trace('dump', { reason, count: media.length, ...pageState() })
    for (const item of media) traceMedia('dump-media', item, { reason })
  })

  trace('installed', { url: location.pathname, ...pageState() })
}
