/**
 * [hosts.mjs](../../bridge/hosts.mjs) — 브리지를 어느 브라우저에 어떤 모양으로 등록하는지.
 *
 * 등록이 틀려도 오류는 나지 않는다. 브라우저가 조용히 브리지를 못 찾을 뿐이라,
 * 덱에는 "등록되지 않았습니다" 만 뜨고 원인은 보이지 않는다. 그래서 각 브라우저가
 * 실제로 읽는 자리와 키, 그리고 **확장이 실제로 갖게 될 ID** 와 맞는지를 여기서 잰다.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  CHROMIUM_EXTENSION_ID,
  HOST_NAME,
  REGISTRATIONS,
  hostManifest,
  isOwnManifest,
  manifestDir,
  manifestFileName,
  registryPath,
} from '../../bridge/hosts.mjs'
import { manifestFor } from '../../scripts/target.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const manifest = JSON.parse(readFileSync(resolve(here, '../../manifest.json'), 'utf8'))

/** 크롬이 공개키에서 확장 ID 를 만드는 방식: SHA-256 앞 16바이트를 a~p 로 적는다. */
function chromiumIdFromKey(key) {
  const hex = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)
  return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('')
}

describe('확장 ID', () => {
  it('크로미움용 ID 가 manifest.json 의 key 와 맞는다', () => {
    expect(CHROMIUM_EXTENSION_ID).toBe(chromiumIdFromKey(manifest.key))
  })

  it('Firefox 용 ID 가 Firefox 빌드의 gecko.id 와 맞는다', () => {
    const firefox = manifestFor(manifest, 'firefox', '0.0.0')
    expect(hostManifest('firefox', 'x').allowed_extensions).toEqual([
      firefox.browser_specific_settings.gecko.id,
    ])
  })
})

describe('hostManifest', () => {
  const launcher = 'C:\\bridge\\host.bat'

  it('크로미움은 allowed_origins 로만 허락한다', () => {
    const out = hostManifest('chromium', launcher)
    expect(out).toMatchObject({ name: HOST_NAME, path: launcher, type: 'stdio' })
    expect(out.allowed_origins).toEqual([`chrome-extension://${CHROMIUM_EXTENSION_ID}/`])
    expect(out).not.toHaveProperty('allowed_extensions')
  })

  it('Firefox 는 allowed_extensions 로만 허락한다', () => {
    const out = hostManifest('firefox', launcher)
    expect(out).toMatchObject({ name: HOST_NAME, path: launcher, type: 'stdio' })
    expect(out).not.toHaveProperty('allowed_origins')
  })

  it('계열마다 파일이 따로다 — 서로의 키를 모르는 브라우저가 거부하지 않게', () => {
    expect(manifestFileName('chromium')).not.toBe(manifestFileName('firefox'))
  })
})

describe('REGISTRATIONS', () => {
  it('Firefox 는 Mozilla 자리에 등록한다', () => {
    const firefox = REGISTRATIONS.filter((r) => r.family === 'firefox')
    expect(firefox.map((r) => registryPath(r.base))).toEqual([
      `HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${HOST_NAME}`,
    ])
  })

  it('크로미움 계열 다섯은 그대로 남아 있다', () => {
    const chromium = REGISTRATIONS.filter((r) => r.family === 'chromium').map((r) => r.label)
    expect(chromium).toEqual(['Chrome', 'Edge', 'Chromium', 'Brave', 'Whale'])
  })
})

describe('manifestDir', () => {
  // 저장소는 OneDrive 로 여러 PC 가 함께 쓴다. 매니페스트에는 그 PC 의 절대 경로가 박히므로
  // 저장소 안에 두면 마지막으로 등록한 PC 가 다른 PC 의 등록을 덮어쓴다 — 실제로 그랬다.
  it('PC 마다 따로인 LOCALAPPDATA 아래에 둔다', () => {
    const dir = manifestDir({ LOCALAPPDATA: String.raw`C:\Users\me\AppData\Local` }, String.raw`C:\Users\me`)
    expect(dir).toBe(String.raw`C:\Users\me\AppData\Local\XDeck\bridge`)
  })

  it('LOCALAPPDATA 가 없으면 홈 폴더의 같은 자리로', () => {
    expect(manifestDir({}, String.raw`C:\Users\me`)).toBe(String.raw`C:\Users\me\AppData\Local\XDeck\bridge`)
  })

  it('저장소 안을 가리키지 않는다', () => {
    const repo = resolve(here, '../..')
    const dir = manifestDir(process.env)
    expect(dir.toLowerCase().startsWith(repo.toLowerCase())).toBe(false)
  })
})

describe('isOwnManifest', () => {
  const launcher = String.raw`C:\Users\me\OneDrive\덱\bridge\host.bat`

  it('이 PC 의 실행 파일을 가리키는 옛 매니페스트만 내 것이다', () => {
    expect(isOwnManifest(hostManifest('chromium', launcher), launcher)).toBe(true)
    // 대소문자만 다른 것은 윈도우에서 같은 경로다.
    expect(isOwnManifest(hostManifest('chromium', launcher.toUpperCase()), launcher)).toBe(true)
  })

  it('다른 PC 가 쓴 것은 지우지 않는다 — 그 PC 가 아직 그걸 보고 있다', () => {
    const other = String.raw`C:\Users\other\OneDrive\덱\bridge\host.bat`
    expect(isOwnManifest(hostManifest('firefox', other), launcher)).toBe(false)
  })

  it('모양이 틀린 것은 내 것이 아니다', () => {
    expect(isOwnManifest(null, launcher)).toBe(false)
    expect(isOwnManifest({}, launcher)).toBe(false)
  })
})
