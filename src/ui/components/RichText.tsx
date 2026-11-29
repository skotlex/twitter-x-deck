/** 본문 안의 링크·멘션·해시태그를 눌러갈 수 있게 만든다. */
import { Fragment, type ReactNode, useMemo, useState } from 'react'
import { foldText, RICH_TOKEN_RE } from '../lib/format'

/** 링크는 도메인과 경로 앞부분만 남겨 카드 폭을 넘기지 않게 한다. */
function shortenUrl(raw: string): string {
  try {
    const url = new URL(raw)
    const host = url.hostname.replace(/^www\./, '')
    const rest = `${url.pathname}${url.search}`.replace(/\/$/, '')
    const label = rest && rest !== '/' ? `${host}${rest}` : host
    return label.length > 42 ? `${label.slice(0, 41)}…` : label
  } catch {
    return raw
  }
}

const linkClass =
  'text-accent underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none'

function tokenToNode(token: string, key: number): ReactNode {
  if (token.startsWith('http')) {
    // 문장 끝 문장부호가 URL 에 딸려 들어오는 경우가 흔하다.
    const trailing = /[.,!?)\]]+$/.exec(token)?.[0] ?? ''
    const href = trailing ? token.slice(0, -trailing.length) : token
    return (
      <Fragment key={key}>
        <a href={href} target="_blank" rel="noreferrer noopener" className={linkClass}>
          {shortenUrl(href)}
        </a>
        {trailing}
      </Fragment>
    )
  }

  if (token.startsWith('@')) {
    return (
      <a
        key={key}
        href={`https://x.com/${token.slice(1)}`}
        target="_blank"
        rel="noreferrer noopener"
        className={linkClass}
      >
        {token}
      </a>
    )
  }

  return (
    <a
      key={key}
      href={`https://x.com/hashtag/${encodeURIComponent(token.slice(1))}`}
      target="_blank"
      rel="noreferrer noopener"
      className={linkClass}
    >
      {token}
    </a>
  )
}

export function RichText({ text, className = '' }: { text: string; className?: string }) {
  if (!text) return null

  const nodes: ReactNode[] = []
  let cursor = 0
  let key = 0

  for (const match of text.matchAll(RICH_TOKEN_RE)) {
    const index = match.index ?? 0
    if (index > cursor) nodes.push(text.slice(cursor, index))
    nodes.push(tokenToNode(match[0], (key += 1)))
    cursor = index + match[0].length
  }
  if (cursor < text.length) nodes.push(text.slice(cursor))

  return <p className={`whitespace-pre-wrap break-words ${className}`}>{nodes}</p>
}

/**
 * 긴 본문은 접어 두고 `더 보기` 로 편다 — x.com 과 같은 감각이다.
 *
 * 컬럼은 좁아서 긴 글 하나가 화면을 통째로 차지하면 그 아래 글을 훑을 수 없다.
 * 편 뒤에는 `접기` 로 되돌린다. 줄 수로 자르는 `clampClass` 는 접혀 있을 때만 건다 —
 * 폈는데도 여섯 줄에서 잘리면 편 보람이 없다.
 *
 * 단추는 본문 아래 따로 둔다. 본문 끝에 붙이면 줄 수 자르기에 함께 잘려 보이지 않는다.
 */
export function FoldableText({
  text,
  className = '',
  clampClass = '',
}: {
  text: string
  className?: string
  /** 접혀 있을 때만 거는 줄 수 자르기. */
  clampClass?: string
}) {
  const [open, setOpen] = useState(false)
  const head = useMemo(() => foldText(text), [text])
  if (!text) return null

  const folded = head !== null && !open
  return (
    <>
      <RichText
        text={folded ? `${head}…` : text}
        className={open ? className : `${className} ${clampClass}`}
      />
      {head !== null && (
        <button
          type="button"
          onClick={(event) => {
            // 카드를 누른 것으로 치면 상세가 열린다.
            event.stopPropagation()
            setOpen(!open)
          }}
          className="mt-0.5 block text-[13px] font-medium text-accent hover:underline"
        >
          {open ? '접기' : '더 보기'}
        </button>
      )}
    </>
  )
}
