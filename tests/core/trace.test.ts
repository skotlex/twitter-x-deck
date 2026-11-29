/**
 * [trace.ts](../../src/core/trace.ts) — 재생 추적 기록의 모양.
 *
 * 증상을 겪은 뒤 grep 으로 찾는 파일이라, 한 기록이 한 줄이고 `키=값` 경계가
 * 흐트러지지 않는 것이 전부다.
 */
import { describe, expect, it } from 'vitest'
import { formatTraceLine, sanitizeEntries, shortMediaSrc, TRACE_BATCH_LIMIT } from '@core/trace'

describe('sanitizeEntries', () => {
  it('모양이 틀린 것은 버린다', () => {
    expect(sanitizeEntries('nope')).toEqual([])
    expect(
      sanitizeEntries([null, 1, { t: 'x', ctx: 'a', ev: 'b' }, { t: 1, ctx: 2, ev: 'b' }, { t: 1, ctx: 'a', ev: 'b' }]),
    ).toEqual([{ t: 1, ctx: 'a', ev: 'b' }])
  })

  it('값은 문자열·숫자·참거짓·null 만 남기고 줄바꿈을 편다', () => {
    const [entry] = sanitizeEntries([
      { t: 1, ctx: 'host', ev: 'play', data: { a: 'x\ny', b: 2, c: true, d: null, e: { no: 1 }, 'bad key': 1 } },
    ])
    expect(entry?.data).toEqual({ a: 'x y', b: 2, c: true, d: null })
  })

  it('한 묶음의 수를 넘기면 잘라낸다', () => {
    const many = Array.from({ length: TRACE_BATCH_LIMIT + 5 }, (_, index) => ({ t: index, ctx: 'a', ev: 'b' }))
    expect(sanitizeEntries(many)).toHaveLength(TRACE_BATCH_LIMIT)
  })

  it('지나치게 긴 값은 자른다', () => {
    const [entry] = sanitizeEntries([{ t: 1, ctx: 'a', ev: 'b', data: { long: 'x'.repeat(1000) } }])
    expect(String(entry?.data?.long).length).toBeLessThanOrEqual(200)
  })
})

describe('formatTraceLine', () => {
  it('시각 · 출처 · 문서 · 사건 · 키=값 순으로 한 줄', () => {
    const t = new Date(2026, 10, 30, 9, 5, 7, 42).getTime()
    const line = formatTraceLine(
      { t, ctx: 'host', ev: 'ALERT playing-unseen', data: { id: 'v3', muted: false, vol: 0.5, t: 12.25 } },
      'tab=4/f=0',
    )
    expect(line).toBe('2026-11-30 09:05:07.042 tab=4/f=0 [host] ALERT playing-unseen id=v3 muted=0 vol=0.50 t=12.25')
  })

  it('공백이 든 값과 빈 값은 따옴표로 묶는다', () => {
    const line = formatTraceLine({ t: 0, ctx: 'deck', ev: 'x', data: { a: 'b c', e: '' } }, '-')
    expect(line.endsWith('a="b c" e=""')).toBe(true)
  })
})

describe('shortMediaSrc', () => {
  it('x.com 영상 주소는 숫자 id 와 파일 이름만 남긴다', () => {
    expect(
      shortMediaSrc('https://video.twimg.com/ext_tw_video/1861234567890/pu/vid/avc1/720x1280/AbCd.mp4?tag=12'),
    ).toBe('1861234567890/AbCd.mp4')
  })

  it('HLS 의 blob 주소와 빈 값', () => {
    expect(shortMediaSrc('blob:https://x.com/1234-abcd')).toBe('blob')
    expect(shortMediaSrc('')).toBe('')
    expect(shortMediaSrc(null)).toBe('')
  })
})
