/**
 * 재생 추적 기록을 파일에 쓴다.
 *
 * 확장은 파일을 쓸 수 없어 브리지가 대신 쓴다. 자리는 이 저장소의 `logs/` 다 —
 * 브리지는 등록할 때 이 폴더의 `host.mjs` 를 그대로 가리키므로, 그 한 단계 위가 곧
 * 프로젝트 폴더다. 기록에는 게시물 id 가 들어 있어 `.gitignore` 로 막아 둔다.
 *
 * 파일은 PC 마다 따로다 (`media-trace-<PC 이름>.log`). 저장소는 OneDrive 로 여러 PC 가
 * 함께 쓰는데, 한 파일에 섞이면 어느 PC 의 기록인지 가릴 수 없고 동기화가 서로의
 * 쓰기를 덮을 수도 있다.
 *
 * [host.mjs](./host.mjs) 에서 떼어 둔 이유는 [messages.mjs](./messages.mjs) 와 같다 —
 * 저 파일은 불러오는 것만으로 표준 입출력에 붙어 돌기 시작한다.
 */
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 기본 자리 — 저장소의 `logs/`. */
export const DEFAULT_LOG_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'logs')

export const LOG_NAME = 'media-trace'

/** 한 파일이 이만큼 크면 다음 파일로 넘긴다. */
export const LOG_LIMIT_BYTES = 5 * 1024 * 1024

/**
 * 이 PC 의 기록 파일 이름 (확장자 앞까지). 파일 이름에 못 쓰는 글자는 `_` 로 바꾼다.
 *
 * @param pc PC 이름. 기본은 `os.hostname()`
 */
export function traceLogName(pc = hostname()) {
  const safe = String(pc).replace(/[^\w.-]/g, '_') || 'pc'
  return `${LOG_NAME}-${safe}`
}

/** 넘긴 파일을 몇 개까지 남기는지. `<이름>.1.log` 가 가장 최근이다. */
export const LOG_KEEP = 3

/** 한 번에 받는 줄 수와 한 줄의 길이 상한. 받은 것을 그대로 믿지 않는다. */
const MAX_LINES = 1000
const MAX_LINE = 4000

const fileAt = (dir, name, index) => join(dir, index === 0 ? `${name}.log` : `${name}.${index}.log`)

/** 꽉 찬 파일을 한 칸씩 밀어낸다. 맨 끝 것은 지운다. */
function rotate(dir, name, keep) {
  rmSync(fileAt(dir, name, keep), { force: true })
  for (let index = keep - 1; index >= 0; index -= 1) {
    const from = fileAt(dir, name, index)
    if (existsSync(from)) renameSync(from, fileAt(dir, name, index + 1))
  }
}

/**
 * 줄들을 덧붙인다. 파일이 차 있으면 먼저 넘긴다.
 *
 * @returns 실제로 적은 줄 수
 */
export function appendTrace(
  lines,
  { dir = DEFAULT_LOG_DIR, limit = LOG_LIMIT_BYTES, keep = LOG_KEEP, name = traceLogName() } = {},
) {
  if (!Array.isArray(lines)) return 0
  const clean = lines
    .slice(0, MAX_LINES)
    .filter((line) => typeof line === 'string' && line.length > 0)
    // 줄바꿈이 섞여 오면 한 기록이 두 줄로 갈라져 grep 으로 찾을 때 반쪽만 나온다.
    .map((line) => line.replace(/[\r\n]+/g, ' ').slice(0, MAX_LINE))
  if (clean.length === 0) return 0

  mkdirSync(dir, { recursive: true })
  const file = fileAt(dir, name, 0)
  try {
    if (statSync(file).size >= limit) rotate(dir, name, keep)
  } catch {
    // 아직 파일이 없다.
  }
  appendFileSync(file, `${clean.join('\n')}\n`, 'utf8')
  return clean.length
}
