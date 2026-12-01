/**
 * 브리지가 재생 추적 기록을 파일에 쓰는 방식.
 *
 * 증상을 겪은 뒤에야 여는 파일이라, 그때 비어 있거나 한 기록이 두 줄로 갈라져 있으면
 * 되짚을 길이 없다. 실제 디스크(임시 폴더)에 써 보고 잰다.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appendTrace, DEFAULT_LOG_DIR, traceLogName } from '../../bridge/traceLog.mjs'

let dir = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'xdeck-trace-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const read = (name) => readFileSync(join(dir, name), 'utf8')

describe('appendTrace', () => {
  it('기본 자리는 저장소의 logs 폴더다', () => {
    expect(DEFAULT_LOG_DIR.replace(/\\/g, '/')).toMatch(/\/logs$/)
    expect(existsSync(join(DEFAULT_LOG_DIR, '..', 'bridge', 'host.mjs'))).toBe(true)
  })

  it('폴더가 없으면 만들고 줄마다 덧붙인다', () => {
    const nested = join(dir, 'logs')
    expect(appendTrace(['첫 줄', '둘째 줄'], { dir: nested, name: 'media-trace' })).toBe(2)
    expect(appendTrace(['셋째 줄'], { dir: nested, name: 'media-trace' })).toBe(1)
    expect(readFileSync(join(nested, 'media-trace.log'), 'utf8')).toBe('첫 줄\n둘째 줄\n셋째 줄\n')
  })

  it('줄바꿈이 섞인 줄은 한 줄로 편다', () => {
    appendTrace(['가\r\n나\n다'], { dir, name: 'media-trace' })
    expect(read('media-trace.log')).toBe('가 나 다\n')
  })

  it('문자열이 아닌 것과 빈 줄은 버린다', () => {
    expect(appendTrace([1, null, '', '남는 줄'], { dir, name: 'media-trace' })).toBe(1)
    expect(appendTrace('배열 아님', { dir, name: 'media-trace' })).toBe(0)
    expect(read('media-trace.log')).toBe('남는 줄\n')
  })

  it('파일이 차면 다음 파일로 넘기고 정해진 수만 남긴다', () => {
    writeFileSync(join(dir, 'media-trace.log'), 'x'.repeat(20))
    appendTrace(['a'], { dir, limit: 10, keep: 2, name: 'media-trace' })
    expect(read('media-trace.1.log')).toBe('x'.repeat(20))
    expect(read('media-trace.log')).toBe('a\n')

    writeFileSync(join(dir, 'media-trace.log'), 'y'.repeat(20))
    appendTrace(['b'], { dir, limit: 10, keep: 2, name: 'media-trace' })
    writeFileSync(join(dir, 'media-trace.log'), 'z'.repeat(20))
    appendTrace(['c'], { dir, limit: 10, keep: 2, name: 'media-trace' })

    expect(read('media-trace.log')).toBe('c\n')
    expect(read('media-trace.1.log')).toBe('z'.repeat(20))
    expect(read('media-trace.2.log')).toBe('y'.repeat(20))
    expect(existsSync(join(dir, 'media-trace.3.log'))).toBe(false)
  })

  it('PC 마다 다른 파일에 쓴다', () => {
    // 저장소는 OneDrive 로 여러 PC 가 함께 쓴다. 한 파일에 섞이면 어느 PC 의 기록인지 가릴 수 없다.
    appendTrace(['가'], { dir, name: traceLogName('DESKTOP-A') })
    appendTrace(['나'], { dir, name: traceLogName('LAPTOP-B') })
    expect(read('media-trace-DESKTOP-A.log')).toBe('가\n')
    expect(read('media-trace-LAPTOP-B.log')).toBe('나\n')
  })

  it('기본 이름은 이 PC 의 이름을 붙인다', () => {
    appendTrace(['다'], { dir })
    expect(read(`${traceLogName()}.log`)).toBe('다\n')
    expect(traceLogName()).not.toBe('media-trace')
  })

  it('넘긴 파일도 PC 이름을 지닌다', () => {
    const name = traceLogName('PC1')
    writeFileSync(join(dir, `${name}.log`), 'x'.repeat(20))
    appendTrace(['a'], { dir, limit: 10, keep: 2, name })
    expect(read('media-trace-PC1.1.log')).toBe('x'.repeat(20))
    expect(read('media-trace-PC1.log')).toBe('a\n')
  })
})

describe('traceLogName', () => {
  it('파일 이름에 못 쓰는 글자는 바꾼다', () => {
    expect(traceLogName('my pc/1:*')).toBe('media-trace-my_pc_1__')
  })

  it('이름이 비면 그래도 이름을 갖는다', () => {
    expect(traceLogName('')).toBe('media-trace-pc')
  })
})
