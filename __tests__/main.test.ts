import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const core = vi.hoisted(() => ({
  inputs: {} as Record<string, string>,
  outputs: {} as Record<string, string>,
  secrets: [] as string[],
  failed: undefined as string | undefined,
}))

vi.mock('@actions/core', () => ({
  getInput: (name: string) => core.inputs[name] ?? '',
  setSecret: (secret: string) => void core.secrets.push(secret),
  setOutput: (name: string, value: string) => void (core.outputs[name] = value),
  setFailed: (message: string) => void (core.failed = message),
  info: () => {},
  warning: () => {},
}))

const { run } = await import('../src/main.js')

const release = {
  id: 'rel-1',
  script_id: 'com.example.script',
  version_name: '1.0.0',
  version_code: 7,
  release_notes: null,
  in_production: true,
  dashboard_url: 'https://example.test/releases',
}

function answer(status: number, body: unknown) {
  return (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
}

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'main-'))
  const jar = join(dir, 'script.jar')
  await writeFile(jar, 'jar')
  core.inputs = { token: 'cereal_dt_secret', jar, 'version-name': '1.0.0', 'release-to-production': 'true' }
  core.outputs = {}
  core.secrets = []
  core.failed = undefined
})

describe('run', () => {
  it('masks the token and sets the outputs', async () => {
    await run({ fetch: answer(201, { release }) })

    expect(core.failed).toBeUndefined()
    expect(core.secrets).toEqual(['cereal_dt_secret'])
    expect(core.outputs).toEqual({
      'release-id': 'rel-1',
      'script-id': 'com.example.script',
      'version-code': '7',
      'in-production': 'true',
      'dashboard-url': 'https://example.test/releases',
    })
  })

  it('fails on an input error without calling the marketplace', async () => {
    core.inputs['version-name'] = ''
    const fetch = vi.fn()

    await run({ fetch })

    expect(core.failed).toBe('Input required and not supplied: version-name')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('fails with the reason and keeps the draft outputs when releasing to production failed', async () => {
    await run({
      fetch: answer(422, {
        message: 'The release was uploaded as a draft, but could not be released to production.',
        errors: { release_to_production: ['The script is not live yet.'] },
        release: { ...release, in_production: false },
      }),
    })

    expect(core.failed).toBe(
      'The jar was uploaded as a draft release, but not released to production:\nThe script is not live yet.\nSee https://example.test/releases',
    )
    expect(core.outputs).toEqual({ 'release-id': 'rel-1', 'in-production': 'false', 'dashboard-url': 'https://example.test/releases' })
  })

  it('fails with the refusal when nothing was uploaded', async () => {
    await run({ fetch: answer(403, { message: 'This deploy token may not release to production.' }) })

    expect(core.failed).toBe('This deploy token may not release to production.')
    expect(core.outputs).toEqual({})
  })
})
