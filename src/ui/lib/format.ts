const compact = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 })
const dateOnly = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric' })
const dateWithYear = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })
const clockOnly = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit' })
const fullStamp = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

/** 통계 숫자를 짧게. 0 도 그대로 보여준다 — 반응이 없다는 것도 정보다. */
export function formatCount(value: number | undefined): string {
  if (!value) return '0'
  return value < 1000 ? String(value) : compact.format(value)
}

/**
 * 미리보기용으로 축소된 이미지 URL 을 원본 크기로 되돌린다.
 * pbs.twimg.com 은 `name` 파라미터로 크기를 정한다.
 */
export function originalMediaUrl(url: string): string {
  if (!url.includes('pbs.twimg.com')) return url
  try {
    const parsed = new URL(url)
    parsed.searchParams.set('name', 'orig')
    return parsed.href
  } catch {
    return url
  }
}

/**
 * 목록에 쓸 수 있는 사진 크기와 그 최대 가로 폭(px). 작은 것부터다.
 *
 * `thumb` 은 일부러 뺐다 — 그것만은 축소가 아니라 150×150 **정사각 크롭** 이라
 * 사진이 잘려 나온다. 위쪽도 `medium` 에서 끊는다. 목록에서 2048px(`large`) 를
 * 들고 있을 이유가 없고, 확대해서 볼 때는 라이트박스가 `originalMediaUrl` 로
 * 원본을 따로 받는다.
 */
export const MEDIA_STEPS: readonly { name: string; width: number }[] = [
  { name: 'small', width: 680 },
  { name: 'medium', width: 1200 },
]

/**
 * 그 자리에 실제로 필요한 만큼만 받도록 사진 주소의 크기를 정한다.
 *
 * 디코딩에 드는 메모리는 화면에 그려지는 크기가 아니라 **받은 픽셀 수** 로 정해진다.
 * 예전에는 파싱 시점에 `?name=medium`(1200px) 으로 굳혀 두어서, 컬럼이 340px 이든
 * 1200px 이든 똑같이 1200px 을 받았다. 컬럼은 `flex-1` 이라 창 크기와 컬럼 수에
 * 따라 폭이 크게 달라지므로 한 값으로 맞출 수가 없다.
 *
 * `name` 을 덮어쓰는 방식이라 이미 `?name=medium` 으로 저장된 글에도 그대로 듣는다 —
 * 저장값을 옮길 필요가 없다.
 *
 * @param needed 이 자리에 필요한 가로 **기기 픽셀** 수 (CSS 폭 × 화면 배율).
 */
export function sizedMediaUrl(url: string, needed: number): string {
  if (!url.includes('pbs.twimg.com')) return url
  const step = MEDIA_STEPS.find((candidate) => candidate.width >= needed) ?? MEDIA_STEPS.at(-1)
  if (!step) return url
  try {
    const parsed = new URL(url)
    parsed.searchParams.set('name', step.name)
    return parsed.href
  } catch {
    return url
  }
}

/** 타임라인용 상대 시각. 하루가 넘으면 날짜로 바꾼다. */
export function formatRelative(timestamp: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - timestamp)
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour

  if (diff < minute) return '방금'
  if (diff < hour) return `${Math.floor(diff / minute)}분`
  if (diff < day) return `${Math.floor(diff / hour)}시간`

  const date = new Date(timestamp)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return (sameYear ? dateOnly : dateWithYear).format(date)
}

export function formatStamp(timestamp: number): string {
  return fullStamp.format(new Date(timestamp))
}

/**
 * 시:분만 짚는다.
 * '3분 전' 같은 상대 표현과 달리 다시 그리지 않아도 낡지 않는다 — 아무 것도
 * 안 들어와 화면이 멈춰 있을 때 읽는 값이라 그 성질이 중요하다.
 */
export function formatClock(timestamp: number): string {
  return clockOnly.format(new Date(timestamp))
}

/** 미디어 격자의 종횡비. 1장일 때만 원본 비율을 살린다. */
export function aspectRatio(width: number, height: number): number {
  if (!width || !height) return 16 / 9
  return Math.min(Math.max(width / height, 0.6), 2.2)
}

/** 사람이 읽는 언어 이름을 만드는 도구. 한 번 만들어 둔다. */
let languageNames: Intl.DisplayNames | null | undefined

/**
 * x.com 이 붙인 언어 코드를 한국어 이름으로 옮긴다 (`en` → `영어`). 모르면 null.
 *
 * x.com 은 언어가 아닌 표시도 언어 자리에 싣는다 — `und`(판정 못 함), `zxx`(글자 없음),
 * `qme`·`qht` 같은 `q` 로 시작하는 자체 코드(미디어만 · 해시태그만). 그런 것에는 이름을
 * 붙이지 않는다. 이름을 못 찾으면 브라우저가 코드를 그대로 돌려주므로 그것도 거른다.
 */
export function languageName(code: string | undefined): string | null {
  const lang = code?.trim().toLowerCase() ?? ''
  if (!/^[a-z]{2,3}(-[a-z0-9]+)*$/.test(lang)) return null
  if (lang === 'und' || lang === 'zxx' || /^q[a-t][a-z]$/.test(lang)) return null

  if (languageNames === undefined) {
    try {
      languageNames = new Intl.DisplayNames(['ko'], { type: 'language' })
    } catch {
      languageNames = null
    }
  }
  try {
    const name = languageNames?.of(lang)
    return name && name.toLowerCase() !== lang ? name : null
  } catch {
    return null
  }
}

/**
 * 본문 안에서 눌러갈 수 있는 조각 — 링크·멘션·해시태그.
 *
 * 그리는 쪽([RichText](../components/RichText.tsx))과 접는 쪽(`foldText`)이 같은 경계를
 * 봐야 해서 여기 둔다. 둘이 다르게 자르면 접은 본문 끝에서 `@someone` 이 `@some` 으로
 * 잘린 채 엉뚱한 계정으로 이어진다.
 */
export const RICH_TOKEN_RE =
  /(https?:\/\/\S+|(?<![\w@/])@[A-Za-z0-9_]{1,15}|(?<![\w#/])#[\p{L}\p{N}_]+)/gu

/** 본문이 이 글자 수를 넘기면 접어 두고 `더 보기` 를 단다. */
export const BODY_FOLD_LIMIT = 200

let graphemes: Intl.Segmenter | null | undefined

/** 눈에 보이는 글자 단위로 나눈다. 이모지 하나가 코드 단위 여럿이어도 한 글자다. */
function splitGraphemes(text: string): string[] {
  if (graphemes === undefined) {
    try {
      graphemes = new Intl.Segmenter('ko', { granularity: 'grapheme' })
    } catch {
      graphemes = null
    }
  }
  if (!graphemes) return Array.from(text)
  return Array.from(graphemes.segment(text), (part) => part.segment)
}

/**
 * 접어 둘 때 남길 앞부분. 접을 필요가 없으면 null.
 *
 * 링크·멘션·해시태그 한가운데에서는 자르지 않는다 — 잘린 조각도 링크로 그려지는데
 * 그 주소는 틀린 곳이다. 그 조각 앞에서 끊되, 글이 그 조각으로 시작해 앞에 남는 것이
 * 없으면 조각 뒤에서 끊는다.
 */
export function foldText(text: string, limit: number = BODY_FOLD_LIMIT): string | null {
  const parts = splitGraphemes(text)
  if (parts.length <= limit) return null

  let cut = 0
  for (let at = 0; at < limit; at += 1) cut += parts[at]?.length ?? 0

  for (const match of text.matchAll(RICH_TOKEN_RE)) {
    const start = match.index ?? 0
    const end = start + match[0].length
    if (start >= cut) break
    if (cut < end) {
      cut = text.slice(0, start).trim() ? start : end
      break
    }
  }

  if (!text.slice(cut).trim()) return null
  const head = text.slice(0, cut).trimEnd()
  return head || null
}
