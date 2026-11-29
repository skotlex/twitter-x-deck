import { memo, useContext, useEffect, useRef, useState } from 'react'
import type { Tweet } from '@core/types'
import {
  MEDIA_MAX_HEIGHT,
  smallerMediaSize,
  type MediaMode,
  type MediaSize,
  type Settings,
} from '@core/settings'
import { runTweetAction, type ComposeMode, type TweetAction } from '../../content/actions'
import { grok } from '../../content/grok'
import { loadThread, type ThreadRequest } from '../../content/thread'
import {
  looksKorean,
  READING_LANG,
  translateText,
  type Translation,
  type TranslateEngine,
} from '../../content/translate'
import { useColumnActivity } from '../columnActivity'
import { ColumnScrollContext } from '../columnScroll'
import { ColumnTweetsContext } from '../columnTweets'
import { opensCardDetail } from '../lib/cardClick'
import { formatCount, formatRelative, formatStamp, languageName } from '../lib/format'
import { mayContinueThread, threadMedia, type ThreadMedia } from '../lib/lightboxNav'
import { Lightbox } from './Lightbox'
import { MEDIA_REGION_MARK, MediaSlot } from './MediaGrid'
import { PostComposer } from './PostComposer'
import { FoldableText, RichText } from './RichText'
import { XPageModal } from './XPageModal'
import {
  EyeIcon,
  LikeIcon,
  QuoteIcon,
  ReplyIcon,
  RepostIcon,
  TranslateIcon,
  VerifiedIcon,
  ViewsIcon,
} from './icons'

/**
 * 밀도별 치수를 한곳에 모아둔다.
 * '조밀' 은 사진·글자·여백·미디어를 함께 줄여 한 화면에 들어오는 글 수를 실제로 늘린다.
 * 조회수는 감추지 않는다 — 동작 버튼들과 한 줄에 있어 감춰도 세로가 줄지 않는다.
 */
interface Metrics {
  padding: string
  avatar: number
  text: string
  /** 본문을 몇 줄까지 보여줄지. 넘치면 잘린다. */
  clamp: string
  gap: string
  statsMargin: string
  shrinkMedia: boolean
}

const METRICS: Record<Settings['density'], Metrics> = {
  comfortable: {
    padding: 'px-4 py-3.5',
    avatar: 40,
    text: 'text-[15px] leading-[1.55]',
    clamp: '',
    gap: 'gap-3',
    statsMargin: 'mt-2.5',
    shrinkMedia: false,
  },
  compact: {
    padding: 'px-3 py-2',
    avatar: 30,
    text: 'text-[13.5px] leading-[1.42]',
    clamp: 'line-clamp-6',
    gap: 'gap-2.5',
    statsMargin: 'mt-1',
    shrinkMedia: true,
  },
}

function Avatar({ src, name, size }: { src: string; name: string; size: number }) {
  const style = { width: size, height: size }
  if (!src) {
    return <div style={style} className="shrink-0 rounded-full bg-surface-3" aria-hidden="true" />
  }
  return (
    <img
      src={src}
      alt={name}
      loading="lazy"
      decoding="async"
      style={style}
      className="shrink-0 rounded-full bg-surface-3 object-cover"
    />
  )
}

function AuthorLine({ tweet }: { tweet: Tweet }) {
  return (
    <div className="flex min-w-0 items-baseline gap-1.5">
      <span className="truncate font-semibold text-text">{tweet.author.name}</span>
      {tweet.author.verified && (
        <VerifiedIcon className="h-[15px] w-[15px] shrink-0 translate-y-[2px] text-accent" />
      )}
      <span className="truncate text-[13px] text-faint">@{tweet.author.handle}</span>
      <span className="shrink-0 text-[13px] text-faint">·</span>
      <time
        dateTime={new Date(tweet.createdAt).toISOString()}
        title={formatStamp(tweet.createdAt)}
        className="shrink-0 text-[13px] text-faint"
      >
        {formatRelative(tweet.createdAt)}
      </time>
    </div>
  )
}

/**
 * 카드 안에서 상세를 열어도 되는 클릭인지. 판정은 [cardClick.ts](../lib/cardClick.ts) 에 있다.
 * 기준이 되는 상자는 이벤트를 받은 그 요소다 — 원글은 카드가, 인용글은 인용 상자가 맡는다.
 */
const opensDetail = (event: React.MouseEvent<HTMLElement>): boolean =>
  opensCardDetail(event.target, event.currentTarget)

/**
 * 인용된 글. 배경과 테두리를 함께 줘서 원글 본문과 확실히 갈린다 —
 * 테두리만으로는 밝은 테마에서 거의 보이지 않는다.
 *
 * 상자 전체를 링크로 두지는 않는다. 그러면 사진을 눌러 확대하려 해도 x.com 새 창이
 * 떠버려서, 덱 안에서 끝내자는 원칙과 정면으로 부딪힌다.
 * 원문으로 나가는 길은 작성자 줄에만 둔다 — 원글 카드의 프로필 링크와 같은 규칙이다.
 *
 * 카드에 마우스가 올라가면 카드 배경이 surface-2 쪽으로 밝아진다. 인용 상자가 같은
 * 색이면 그 순간 경계가 사라지므로, 그때는 한 단계 더 진한 색으로 내려앉힌다.
 */
function QuotedTweet({
  tweet,
  mediaMode,
  hoverPlay,
  mediaSize,
  textClass,
  onOpenMedia,
  onOpenDetail,
}: {
  tweet: Tweet
  mediaMode: MediaMode
  hoverPlay: boolean
  mediaSize: MediaSize
  textClass: string
  onOpenMedia: (index: number) => void
  onOpenDetail: () => void
}) {
  return (
    <div
      // 영상 미리보기에서 원글과 갈리는 경계다. 이 상자를 가리키면 인용글 영상이,
      // 바깥을 가리키면 원글 영상이 돈다.
      {...{ [MEDIA_REGION_MARK]: '' }}
      // 인용 상자 안의 클릭은 여기서 가로챈다. 그러지 않으면 원글 상세가 열린다.
      onClick={(event) => {
        if (!opensDetail(event)) return
        event.stopPropagation()
        onOpenDetail()
      }}
      className="mt-2.5 rounded-xl border border-line bg-surface-2 p-3 transition-colors group-hover/card:bg-surface-3 hover:border-line-strong"
    >
      <a
        href={tweet.url}
        target="_blank"
        rel="noreferrer noopener"
        className="flex items-center gap-1.5 text-[13px] hover:text-accent"
        aria-label={`${tweet.author.name} 님의 인용된 게시물 원문 보기`}
      >
        <Avatar src={tweet.author.avatarUrl} name={tweet.author.name} size={20} />
        <span className="truncate font-semibold text-text">{tweet.author.name}</span>
        <span className="truncate text-faint">@{tweet.author.handle}</span>
        <span className="text-faint">·</span>
        <span className="shrink-0 text-faint">{formatRelative(tweet.createdAt)}</span>
      </a>
      {/*
        인용된 글도 스스로 번역한다. 원문은 여섯 줄에서 잘리지만 번역은 글 전체를
        옮겨 통째로 편다 — 잘린 뒤를 읽으려고 원문으로 나가게 두지 않는다.
      */}
      <TweetBody
        tweet={tweet}
        spacing="mt-1.5"
        tone="text-muted"
        textClass={textClass}
        clampClass="line-clamp-6"
      />
      <MediaSlot
        media={tweet.media}
        mode={mediaMode}
        size={smallerMediaSize(mediaSize)}
        sourceUrl={tweet.url}
        hoverPlay={hoverPlay}
        onOpen={onOpenMedia}
      />
    </div>
  )
}

/**
 * 링크 카드를 좌우로 눕히는 크기별 치수.
 *
 * 사진 높이만 깎으면 제목·설명·여백이 그대로 남아 카드가 실제로는 별로 짧아지지 않는다.
 * 그래서 아래 두 단계는 배치 자체를 바꿔 섬네일을 왼쪽으로 돌린다.
 * 여기 없는 단계(크게·원본)는 사진을 위에 크게 얹는 원래 배치를 쓴다.
 */
const CARD_SIDE_LAYOUT: Partial<
  Record<MediaSize, { image: string; minHeight: string; title: string; description: boolean }>
> = {
  // 제목 한 줄만 곁들인 목록형. 한 화면에 들어오는 글 수를 최대로 늘린다.
  small: { image: 'w-[92px]', minHeight: 'min-h-[62px]', title: 'text-[13.5px]', description: false },
  // 사진은 3분의 1만 쓰고 나머지는 기사 설명에 내준다.
  medium: { image: 'w-1/3', minHeight: 'min-h-[116px]', title: 'text-[14px]', description: true },
}

/** 링크 미리보기. 인용글과 같은 이유로 배경을 깔아 본문과 구분한다. */
function LinkCard({ card, mediaSize }: { card: NonNullable<Tweet['card']>; mediaSize: MediaSize }) {
  const Wrapper = card.url ? 'a' : 'div'
  const maxHeight = MEDIA_MAX_HEIGHT[mediaSize]
  const side = CARD_SIDE_LAYOUT[mediaSize]
  const linkProps = card.url
    ? { href: card.url, target: '_blank', rel: 'noreferrer noopener' as const }
    : {}
  // 인용 상자와 같은 이유로, 카드가 밝아지는 동안에는 한 단계 더 진하게 둔다.
  // 가리켰을 때의 테두리도 인용 상자와 같은 경계선 색이다 — 버튼 색을 쓰면 라이트
  // 테마에서 검은 선이 그어져 상자 하나가 유난히 도드라진다.
  const shell = `mt-2.5 overflow-hidden rounded-xl border border-line bg-surface-2 transition-colors group-hover/card:bg-surface-3 ${
    card.url ? 'hover:border-line-strong' : ''
  }`

  if (side) {
    return (
      <Wrapper {...linkProps} className={`${shell} flex items-stretch ${side.minHeight}`}>
        {card.imageUrl && (
          // 글 높이에 맞춰 늘어나야 하므로 칸을 먼저 잡고 그 안을 사진으로 채운다.
          <div className={`relative shrink-0 self-stretch overflow-hidden bg-surface-3 ${side.image}`}>
            <img
              src={card.imageUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
            />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col justify-center px-3 py-2">
          {card.domain && <p className="truncate text-[12px] text-faint">{card.domain}</p>}
          <p className={`mt-0.5 line-clamp-2 font-medium leading-snug text-text ${side.title}`}>
            {card.title}
          </p>
          {side.description && card.description && (
            <p className="mt-1 line-clamp-3 text-[13px] leading-snug text-muted">{card.description}</p>
          )}
        </div>
      </Wrapper>
    )
  }

  return (
    <Wrapper {...linkProps} className={`${shell} block`}>
      {card.imageUrl && (
        // 높이는 감싼 상자가 정한다. 이미지에 max-height 만 걸면 aspect-ratio 와 다퉈
        // 크기 설정이 먹지 않는다.
        <div
          className="overflow-hidden"
          style={{ aspectRatio: 1.91, ...(maxHeight === null ? {} : { maxHeight }) }}
        >
          <img
            src={card.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        </div>
      )}
      <div className="px-3 py-2.5">
        {card.domain && <p className="text-[12px] text-faint">{card.domain}</p>}
        <p className="mt-0.5 line-clamp-2 text-[14px] font-medium text-text">{card.title}</p>
        {card.description && <p className="mt-1 line-clamp-2 text-[13px] text-muted">{card.description}</p>}
      </div>
    </Wrapper>
  )
}

/**
 * 동작 단추의 공통 치수.
 *
 * `whitespace-nowrap` 이 핵심이다. 개수는 한글로 줄여 적는데(`4.4천`·`8.4만`),
 * 한글은 글자 사이 어디서나 줄이 갈릴 수 있어서 칸이 좁아지면 숫자와 단위가
 * **한 단추 안에서 두 줄로 쪼개진다.** 컬럼을 넷 늘어놓고 개수가 큰 글을 만나면
 * 그 자리에서 동작 줄의 높이가 두 배가 됐다.
 *
 * `shrink-0` 은 그 뒤를 받는다. 줄바꿈을 막으면 대신 단추가 눌려 찌그러지는데,
 * 개수는 잘려서는 안 되는 값이다. 좁아서 다 못 들어가면 줄 자체가 접히게 둔다.
 */
const ACTION_BASE =
  '-mx-1.5 flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-1.5 py-1 text-[12.5px] tabular-nums transition-colors disabled:cursor-progress'

/** 개수만 보여주고 누르면 새 창을 여는 동작 (답글). */
function LinkAction({
  icon,
  value,
  label,
  tone,
  onPress,
}: {
  icon: React.ReactNode
  value: number
  label: string
  tone: string
  onPress: () => void
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={`${label} (${value.toLocaleString('ko-KR')})`}
      onClick={(event) => {
        event.stopPropagation()
        onPress()
      }}
      className={`${ACTION_BASE} text-faint ${tone}`}
    >
      {icon}
      {formatCount(value)}
    </button>
  )
}

/**
 * 켜고 끌 수 있는 동작의 공통 상태 (하트·리포스트).
 * 화면은 즉시 바꾸고, 실제 반영은 보이지 않는 x.com 페이지에서 진행한다.
 * 실패하면 표시를 되돌리고 이유를 남긴다.
 */
function useToggleAction(
  initial: boolean,
  tweetUrl: string,
  on: TweetAction,
  off: TweetAction,
  report: (message: string | null) => void,
  /** 반영이 끝난 뒤 알릴 곳. 타임라인에 흔적을 남기는 동작에만 준다. */
  onDone?: () => void,
) {
  const [active, setActive] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const toggle = async () => {
    if (busy) return
    const next = !active
    setActive(next)
    setBusy(true)
    setError(null)
    report(null)
    try {
      await runTweetAction(tweetUrl, next ? on : off)
      onDone?.()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '실패했다'
      setActive(!next)
      setError(message)
      report(message)
    } finally {
      setBusy(false)
    }
  }

  return { active, busy, error, toggle }
}

/** 낙관적 표시. 서버 개수는 다음 수집분에서 따라온다. */
const shownCount = (value: number, initial: boolean, active: boolean): number =>
  value + (active === initial ? 0 : active ? 1 : -1)

/**
 * 누르면 바로 켜고 끄는 동작 (하트).
 * 하트는 타임라인에 아무 것도 남기지 않으므로 끝나도 컬럼을 다시 받지 않는다.
 */
function ToggleAction({
  icon,
  value,
  label,
  tone,
  activeClass,
  initial,
  tweetUrl,
  on,
  off,
  report,
}: {
  icon: React.ReactNode
  value: number
  label: string
  tone: string
  activeClass: string
  initial: boolean
  tweetUrl: string
  on: TweetAction
  off: TweetAction
  /** 실패 이유를 카드 쪽에 올려 눈에 보이게 한다. */
  report: (message: string | null) => void
}) {
  const { active, busy, error, toggle } = useToggleAction(initial, tweetUrl, on, off, report)
  const shown = shownCount(value, initial, active)

  return (
    <button
      type="button"
      disabled={busy}
      aria-pressed={active}
      title={error ? `${label} 실패 — ${error}` : label}
      aria-label={`${label} (${shown.toLocaleString('ko-KR')})`}
      onClick={(event) => {
        event.stopPropagation()
        void toggle()
      }}
      className={`${ACTION_BASE} ${tone} ${
        error ? 'text-danger' : active ? activeClass : 'text-faint'
      } ${busy ? 'opacity-60' : ''}`}
    >
      {icon}
      {formatCount(shown)}
    </button>
  )
}

/**
 * 게시물 언어가 읽는 언어와 다를 때만 번역을 권한다 — 한국어 글마다 붙으면 성가시다.
 *
 * x.com 이 붙인 언어 코드만 믿지 않고 글자도 함께 본다. 한국어 글에 엉뚱한 코드가
 * 붙어 오는 일이 잦은데, 그대로 번역에 넘기면 출발과 도착이 같아져 영어 번역문이 온다.
 */
const translatable = (tweet: Tweet): boolean =>
  tweet.text.length > 0 &&
  Boolean(tweet.lang) &&
  tweet.lang !== READING_LANG &&
  !looksKorean(tweet.text)

/** 번역기 이름. 무엇이 옮긴 글인지 밝혀야 사용자가 곧이곧대로 믿지 않는다. */
const ENGINE_LABEL: Record<TranslateEngine, string> = {
  papago: 'Papago 번역',
  browser: '브라우저 번역',
}

/**
 * 카드가 보이기 전 얼마나 앞서 Grok 번역을 부탁할지.
 *
 * 아래쪽을 넉넉히 둔다 — 내려 읽는 방향이라 거기서 올 카드가 곧 보인다. 보통 속도로
 * 내리면 카드가 보일 때쯤 번역이 와 있다. 위쪽은 되짚어 올라갈 때를 위해 조금만 둔다.
 * 더 늘리면 끝내 안 볼 글까지 물어 요청 한도를 쓴다.
 */
const GROK_PREFETCH_MARGIN = '400px 0px 1500px 0px'

/** 번역 없이 돌아온 카드가 다시 부탁하기까지 최소한 기다리는 시간. */
const GROK_RETRY_MS = 30_000
/** 한 카드가 부탁하는 횟수 상한. 계속 실패하는 글이 요청 한도를 갉아먹지 않게. */
const GROK_RETRY_LIMIT = 4

/**
 * x.com 이 붙여주는 Grok 번역을 받아온다.
 *
 * 카드가 **곧 보이게 될 때** 부탁한다. 컬럼은 글을 수백 개씩 쌓아두는데 그걸 다
 * 물으면 x.com 이 요청 과다로 막는다. 화면을 지나쳐 사라진 카드의 몫은 묻지 않는다.
 * 기준은 컬럼의 스크롤 상자다 — 화면 기준으로 여유를 두면 상자 밖으로 잘린 카드는
 * 끝까지 '안 보임' 이라 미리 부탁하지 못한다.
 *
 * 받은 번역은 저장소에 쟁여 두므로 새로고침 뒤에도 다시 묻지 않는다.
 *
 * 번역 없이 돌아와도 판정이 나지 않았으면(막혔거나 지나가는 실패) 잠시 뒤 다시 부탁한다.
 * 예전에는 한 번 빈손으로 돌아온 카드가 다시 묻지 않아, 막혔던 동안 들어온 글은
 * 탭을 닫을 때까지 원문으로 남았다. 다시 부탁할 때도 곧 보일 카드만 묻는다.
 */
function useGrokTranslation(tweetId: string) {
  const ref = useRef<HTMLDivElement>(null)
  const scrollRoot = useContext(ColumnScrollContext)
  const [text, setText] = useState<string | null>(() => grok.cached(tweetId, READING_LANG) ?? null)

  useEffect(() => {
    const element = ref.current
    if (!element || grok.cached(tweetId, READING_LANG) !== undefined) return
    if (typeof IntersectionObserver === 'undefined') return

    /** 지금 줄에 세워 둔 부탁. 거두면 null 로 돌린다. */
    let request: ReturnType<typeof grok.request> | null = null
    let alive = true
    let attempts = 0
    let retry = 0
    /** 빈손으로 돌아와 다시 부탁하기 전 쉬는 중인지. */
    let resting = false
    /** 카드가 지금 미리 부탁할 범위 안에 있는지. */
    let inside = false

    const ask = () => {
      const current = grok.request(tweetId, READING_LANG)
      request = current
      void current.promise.then((translated) => {
        if (!alive) return
        if (translated) {
          setText(translated)
          observer.disconnect()
          return
        }
        // 지나가서 거둔 부탁이 빈손으로 돌아온 것이다. 다시 들어오면 그때 묻는다.
        if (request !== current) return
        request = null
        attempts += 1
        // 판정이 났으면(이 글은 못 옮긴다) 그만. 아니면 풀릴 즈음 다시 묻는다.
        if (grok.cached(tweetId, READING_LANG) !== undefined || attempts >= GROK_RETRY_LIMIT) {
          observer.disconnect()
          return
        }
        resting = true
        retry = window.setTimeout(
          () => {
            resting = false
            if (inside) ask()
          },
          Math.max(grok.nextAttemptIn(), GROK_RETRY_MS),
        )
      })
    }

    /*
     * 범위를 벗어나면 줄에 세워 둔 부탁을 거둔다. 내려 읽으며 지나친 카드의 몫이 줄에
     * 남아 있으면, 새 글 알약을 눌러 맨 위로 돌아갔을 때 그 글들이 전부 그 뒤로 밀려
     * 번역이 한참 늦었다. 이미 보낸 요청이면 거둬도 답은 와서 쟁여진다.
     */
    const observer = new IntersectionObserver(
      (entries) => {
        const latest = entries[entries.length - 1]
        if (!latest) return
        inside = latest.isIntersecting
        if (inside) {
          if (!request && !resting) ask()
        } else if (request) {
          request.cancel()
          request = null
        }
      },
      { root: scrollRoot?.current ?? null, rootMargin: GROK_PREFETCH_MARGIN },
    )
    observer.observe(element)

    return () => {
      alive = false
      window.clearTimeout(retry)
      observer.disconnect()
      request?.cancel()
    }
  }, [tweetId, scrollRoot])

  return { ref, text }
}

interface BodyProps {
  tweet: Tweet
  /** 위쪽 여백. 원문 언어 표시가 붙으면 그 위에 걸린다. */
  spacing: string
  /** 본문 글자색. 인용글은 한 톤 낮춘다. 원문 언어 표시와 Papago 번역에는 걸지 않는다. */
  tone?: string
  textClass: string
  /**
   * 원문을 몇 줄에서 자를지. 번역문은 줄 수로 자르지 않는다 — 잘린 뒤를 읽으러 원문으로
   * 나가게 두지 않는다. 글자 수로 접는 것(`더 보기`)은 둘 다 같다. 그건 그 자리에서 편다.
   */
  clampClass: string
}

/** 게시물 본문. 번역할 글이면 번역과 함께 그린다. */
function TweetBody(props: BodyProps) {
  if (translatable(props.tweet)) return <TranslatedBody {...props} />
  return (
    <div className={`${props.spacing} ${props.tone ?? ''}`}>
      <FoldableText
        text={props.tweet.text}
        className={props.textClass}
        clampClass={props.clampClass}
      />
    </div>
  )
}

/**
 * 외국어 글의 본문.
 *
 * x.com 처럼 **원문 자리에 Grok 번역을** 그리고, 그 위에 원문 언어를 밝힌다.
 * `원문 보기` 로 원문과 오간다.
 * Grok 번역이 마음에 안 들면 `Papago 번역` 로 원문을 Papago 에 맡기는데, 그 번역은
 * 본문 아래 따로 붙는다 — 본문 자리의 Grok 번역은 그대로 두어 둘을 견줘 볼 수 있다.
 */
function TranslatedBody({ tweet, spacing, tone = '', textClass, clampClass }: BodyProps) {
  const { ref, text: grokText } = useGrokTranslation(tweet.id)
  const [original, setOriginal] = useState(false)
  const translated = grokText !== null && !original

  // x.com 처럼 본문 **위에** 원문 언어를 밝힌다. 읽기 전에 번역문인지 알아야 한다.
  // 언어 이름을 모르면(x.com 이 언어가 아닌 표시를 붙여 온 글) 누가 옮겼는지만 적는다.
  const language = languageName(tweet.lang)

  return (
    <div ref={ref} className={spacing}>
      {grokText !== null && (
        <p
          className="flex items-center gap-1 text-[12.5px] text-faint"
          title="x.com 의 Grok 번역"
        >
          <TranslateIcon className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {language ? `원문 언어 ${language}` : 'Grok 번역'}
          </span>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              setOriginal(!original)
            }}
            className="shrink-0 font-medium text-accent hover:underline"
          >
            {translated ? '원문 보기' : 'Grok 번역'}
          </button>
        </p>
      )}

      <div className={`${tone} ${grokText !== null ? 'mt-0.5' : ''}`}>
        <FoldableText
          text={translated ? grokText : tweet.text}
          className={textClass}
          clampClass={translated ? '' : clampClass}
        />
      </div>

      <PapagoBlock tweet={tweet} textClass={textClass} />
    </div>
  )
}

/**
 * Papago 번역을 본문 아래에 붙인다.
 *
 * Papago 화면을 빌려 하고, 막히면 브라우저 내장 번역기로 물러선다 (`translateText`).
 * 어느 쪽이 옮겼는지는 아래에 적는다. 늘 원문을 옮긴다 — 본문 자리에 Grok 번역이
 * 떠 있어도 그것을 다시 옮기지 않는다.
 */
function PapagoBlock({ tweet, textClass }: { tweet: Tweet; textClass: string }) {
  const [result, setResult] = useState<Translation | null>(null)
  const [shown, setShown] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const text = result?.text ?? null

  // 번역을 기다리는 동안에는 새 글을 목록에 끼워 넣지 않는다 — 결과가 붙을 카드가
  // 그 사이 아래로 밀려나면 어디에 떴는지 찾게 된다. 그동안 온 글은 알약으로 세워둔다.
  useColumnActivity(busy)

  const run = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      setResult(await translateText(tweet.text, tweet.lang ?? 'auto', READING_LANG))
      setShown(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '번역하지 못했습니다')
    } finally {
      setBusy(false)
    }
  }

  const label = busy
    ? '번역하는 중…'
    : text
      ? shown
        ? '번역 숨기기'
        : '번역 보기'
      : 'Papago 번역'

  return (
    <div className="mt-1">
      {result && shown && (
        <div className="mb-1 border-l-2 border-line-strong pl-2.5">
          <RichText text={result.text} className={textClass} />
          <p className="mt-0.5 text-[11.5px] text-faint">{ENGINE_LABEL[result.engine]}</p>
        </div>
      )}

      <button
        type="button"
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation()
          if (text) setShown(!shown)
          else void run()
        }}
        className={`text-[13px] font-medium text-accent hover:underline ${busy ? 'opacity-60' : ''}`}
      >
        {label}
      </button>

      {error && (
        <p className="mt-1 text-[12px] text-danger" role="status">
          번역하지 못했습니다 — {error}
        </p>
      )}
    </div>
  )
}

function MenuItem({
  icon,
  label,
  onSelect,
}: {
  icon: React.ReactNode
  label: string
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={(event) => {
        event.stopPropagation()
        onSelect()
      }}
      className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-text transition-colors hover:bg-surface-2"
    >
      {icon}
      {label}
    </button>
  )
}

/**
 * 리포스트. x.com 과 마찬가지로 누르면 먼저 고르게 한다 —
 * 그대로 올릴지, 한마디 붙여 인용할지.
 */
function RepostAction({
  value,
  initial,
  tweetUrl,
  onQuote,
  report,
  onActed,
}: {
  value: number
  initial: boolean
  tweetUrl: string
  onQuote: () => void
  report: (message: string | null) => void
  onActed: () => void
}) {
  const [open, setOpen] = useState(false)
  const { active, busy, error, toggle } = useToggleAction(
    initial,
    tweetUrl,
    'repost',
    'unrepost',
    report,
    onActed,
  )
  const shown = shownCount(value, initial, active)

  return (
    <div className="relative">
      <button
        type="button"
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        title={error ? `리포스트 실패 — ${error}` : '리포스트'}
        aria-label={`리포스트 (${shown.toLocaleString('ko-KR')})`}
        onClick={(event) => {
          event.stopPropagation()
          setOpen((prev) => !prev)
        }}
        className={`${ACTION_BASE} hover:bg-success/12 hover:text-success ${
          error ? 'text-danger' : active ? 'text-success' : 'text-faint'
        } ${busy ? 'opacity-60' : ''}`}
      >
        <RepostIcon className="h-3.5 w-3.5" />
        {formatCount(shown)}
      </button>

      {open && (
        <>
          {/* 바깥을 눌러 닫는 길. 문서 리스너는 오버레이가 끊으므로 화면을 덮어서 받는다. */}
          <button
            type="button"
            aria-label="메뉴 닫기"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            role="menu"
            className="animate-fade absolute bottom-full left-0 z-50 mb-1.5 w-36 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lg shadow-black/30"
          >
            <MenuItem
              icon={<RepostIcon className="h-4 w-4 text-faint" />}
              label={active ? '리포스트 취소' : '리포스트'}
              onSelect={() => {
                setOpen(false)
                void toggle()
              }}
            />
            <MenuItem
              icon={<QuoteIcon className="h-4 w-4 text-faint" />}
              label="인용"
              onSelect={() => {
                setOpen(false)
                onQuote()
              }}
            />
          </div>
        </>
      )}
    </div>
  )
}

/**
 * 원본 보기로 띄울 대상. 원글은 같은 사람이 이어 쓴 글의 사진까지 함께 묶고,
 * 인용글은 그 글의 사진만 담는다 — 인용글은 원글의 일부일 뿐 이어 쓴 글이 아니다.
 */
type LightboxTarget = ThreadMedia

/** 덱 안 창으로 띄울 x.com 페이지. 어디를 눌렀는지가 게시물이냐 프로필이냐를 정한다. */
interface DetailTarget {
  url: string
  handle: string
  label?: string
}

export interface TweetCardProps {
  tweet: Tweet
  settings: Settings
  /** 새로 들어온 카드에만 등장 애니메이션을 준다. */
  animate?: boolean
  /** 타임라인에 흔적이 남는 일을 마친 직후 (리포스트·인용·답글). 그 컬럼을 새로 받는 신호다. */
  onActed: () => void
}

function TweetCardBase({ tweet, settings, animate = false, onActed }: TweetCardProps) {
  const metrics = METRICS[settings.density]
  const mediaSize = metrics.shrinkMedia ? smallerMediaSize(settings.mediaSize) : settings.mediaSize
  const [lightbox, setLightbox] = useState<LightboxTarget | null>(null)
  const readColumnTweets = useContext(ColumnTweetsContext)
  /** 컬럼에 없는 타래 글을 받아오는 중인 요청. 라이트박스를 닫으면 거둔다. */
  const threadRequest = useRef<ThreadRequest | null>(null)
  const [threadLoading, setThreadLoading] = useState(false)

  const dropThreadRequest = () => {
    threadRequest.current?.cancel()
    threadRequest.current = null
    setThreadLoading(false)
  }

  // 카드가 사라지면 띄워둔 숨은 프레임도 거둔다.
  useEffect(() => () => threadRequest.current?.cancel(), [])

  /**
   * 원글의 사진을 연다. 컬럼에 실린 타래로 먼저 열고, 이어 쓴 글이 있을 만하면
   * 상세 페이지에서 대화를 받아와 뒤에 이어 붙인다 — 컬럼에는 보통 첫 글만 실린다.
   */
  const openMedia = (index: number) => {
    dropThreadRequest()
    setLightbox(threadMedia(readColumnTweets(), tweet, index))
    if (!mayContinueThread(tweet)) return

    const request = loadThread(tweet)
    threadRequest.current = request
    setThreadLoading(true)
    void request.promise.then((fetched) => {
      if (threadRequest.current !== request) return
      threadRequest.current = null
      setThreadLoading(false)
      if (fetched.length === 0) return
      setLightbox((prev) => prev && threadMedia([...readColumnTweets(), ...fetched], tweet, index))
    })
  }

  const closeLightbox = () => {
    dropThreadRequest()
    setLightbox(null)
  }
  const [composer, setComposer] = useState<ComposeMode | null>(null)
  const [detail, setDetail] = useState<DetailTarget | null>(null)
  // 동작 실패 이유. 툴팁에만 두면 아무도 모른 채 숫자만 되돌아간다.
  const [actionError, setActionError] = useState<string | null>(null)
  const quoted = tweet.quoted

  /** 카드를 누르면 답글까지 함께 보는 상세를 연다 — x.com 과 같은 감각이다. */
  const openDetail = (event: React.MouseEvent<HTMLElement>) => {
    if (!opensDetail(event)) return
    setDetail({ url: tweet.url, handle: tweet.author.handle })
  }

  return (
    <article
      onClick={openDetail}
      className={`group/card relative cursor-pointer transition-colors hover:bg-surface-2/60 ${
        settings.cardDivider ? 'border-b border-line-soft' : ''
      } ${metrics.padding} ${animate ? 'animate-enter' : ''}`}
    >
      {tweet.repostedBy && (
        <div
          className="mb-1 flex items-center gap-1.5 text-[12.5px] font-medium text-faint"
          style={{ paddingLeft: metrics.avatar + 12 }}
        >
          <RepostIcon className="h-3.5 w-3.5 shrink-0" />
          <button
            type="button"
            onClick={() =>
              setDetail({
                url: `https://x.com/${tweet.repostedBy?.handle ?? ''}`,
                handle: tweet.repostedBy?.handle ?? '',
                label: '님의 프로필',
              })
            }
            className="truncate hover:text-text hover:underline"
          >
            {tweet.repostedBy.name} 님이 리포스트
          </button>
        </div>
      )}

      <div className={`flex ${metrics.gap}`}>
        <a
          href={`https://x.com/${tweet.author.handle}`}
          target="_blank"
          rel="noreferrer noopener"
          // self-start 가 없으면 flex 가 이 링크를 카드 높이만큼 늘려, 사진 아래
          // 빈 기둥까지 전부 프로필 링크가 된다. 거기를 눌러도 새 창이 떴다.
          className="shrink-0 self-start"
          aria-label={`${tweet.author.name} 프로필`}
        >
          <Avatar src={tweet.author.avatarUrl} name={tweet.author.name} size={metrics.avatar} />
        </a>

        <div className="min-w-0 flex-1">
          <AuthorLine tweet={tweet} />

          {tweet.replyToHandle && (
            <p className="mt-0.5 text-[13px] text-faint">
              <span className="text-accent">@{tweet.replyToHandle}</span> 님에게 보내는 답글
            </p>
          )}

          <TweetBody
            tweet={tweet}
            spacing="mt-1"
            textClass={metrics.text}
            clampClass={metrics.clamp}
          />

          <MediaSlot
            media={tweet.media}
            mode={settings.mediaMode}
            size={mediaSize}
            sourceUrl={tweet.url}
            hoverPlay={settings.hoverPlay}
            onOpen={openMedia}
          />
          {tweet.card && !tweet.media.length && settings.mediaMode !== 'hide' && (
            <LinkCard card={tweet.card} mediaSize={mediaSize} />
          )}
          {quoted && (
            <QuotedTweet
              tweet={quoted}
              mediaMode={settings.mediaMode}
              hoverPlay={settings.hoverPlay}
              mediaSize={mediaSize}
              textClass={metrics.text}
              onOpenMedia={(index) =>
                setLightbox({ groups: [{ media: quoted.media, sourceUrl: quoted.url }], group: 0, index })
              }
              onOpenDetail={() => setDetail({ url: quoted.url, handle: quoted.author.handle })}
            />
          )}

          {/*
            좁은 컬럼에서는 넷이 다 들어가지 못한다. 단추 안에서 개수가 쪼개지는 대신
            줄이 접히게 둔다 — 접히는 것은 눈에 거슬려도 읽히지만, 쪼개진 숫자는 읽히지 않는다.
            사이 간격을 조금 줄여 접히는 일 자체를 먼저 줄인다.
          */}
          <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${metrics.statsMargin}`}>
            <LinkAction
              icon={<ReplyIcon className="h-3.5 w-3.5" />}
              value={tweet.stats.replies}
              label="답글 달기"
              tone="hover:bg-accent-soft hover:text-accent"
              onPress={() => setComposer('reply')}
            />
            <RepostAction
              value={tweet.stats.reposts}
              initial={Boolean(tweet.viewer?.reposted)}
              tweetUrl={tweet.url}
              onQuote={() => setComposer('quote')}
              report={setActionError}
              onActed={onActed}
            />
            <ToggleAction
              icon={<LikeIcon className="h-3.5 w-3.5" />}
              value={tweet.stats.likes}
              label="마음에 들어요"
              tone="hover:bg-danger/12 hover:text-danger"
              activeClass="text-danger"
              initial={Boolean(tweet.viewer?.liked)}
              tweetUrl={tweet.url}
              on="like"
              off="unlike"
              report={setActionError}
            />

            {/* 조회수는 누를 수 없는 숫자다. 동작 버튼들 끝에 같은 리듬으로 붙인다. */}
            {tweet.stats.views ? (
              <span
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12.5px] tabular-nums text-faint"
                title="조회수"
              >
                <ViewsIcon className="h-3.5 w-3.5" />
                {formatCount(tweet.stats.views)}
              </span>
            ) : null}

            <a
              href={tweet.url}
              target="_blank"
              rel="noreferrer noopener"
              aria-label="x.com 에서 원문 보기"
              title="x.com 에서 원문 보기"
              className="ml-auto grid h-7 w-7 place-items-center rounded-full text-faint opacity-0 transition-opacity hover:bg-surface-2 hover:text-text focus-visible:opacity-100 group-hover/card:opacity-100"
            >
              <EyeIcon className="h-4 w-4" />
            </a>
          </div>

          {actionError && (
            <p className="mt-1.5 text-[12px] text-danger" role="status">
              x.com 에 반영하지 못했습니다 — {actionError}
            </p>
          )}
        </div>
      </div>

      {detail && (
        <XPageModal
          url={detail.url}
          handle={detail.handle}
          label={detail.label}
          onClose={() => setDetail(null)}
        />
      )}

      {composer && (
        <PostComposer
          mode={composer}
          target={{ id: tweet.id, url: tweet.url }}
          handle={tweet.author.handle}
          onPosted={onActed}
          onClose={() => setComposer(null)}
        />
      )}

      {lightbox && (
        <Lightbox
          groups={lightbox.groups}
          startGroup={lightbox.group}
          startIndex={lightbox.index}
          threadLoading={threadLoading}
          onClose={closeLightbox}
        />
      )}
    </article>
  )
}

export const TweetCard = memo(TweetCardBase)
