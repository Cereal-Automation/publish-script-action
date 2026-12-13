import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError, Release, Upload, uploadRelease } from '../src/client.js'

const release: Release = {
  id: 'rel-1',
  script_id: 'com.example.script',
  version_name: '1.0.0',
  version_code: 7,
  release_notes: null,
  in_production: false,
  dashboard_url: 'https://example.test/developers/1/scripts/2/releases',
}

let upload: Upload

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'client-'))
  const jarPath = join(dir, 'script.jar')
  await writeFile(jarPath, 'jar bytes')
  upload = {
    apiUrl: 'https://example.test',
    token: 'cereal_dt_secret',
    jarPath,
    versionName: '1.0.0',
    releaseNotes: undefined,
    releaseToProduction: false,
  }
})

interface Call {
  url: string
  init: RequestInit
}

/** A fetch that answers each call with the next response (or throws it). */
function fakeFetch(...answers: (Response | Error)[]) {
  const calls: Call[] = []
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const answer = answers.shift()
    if (answer === undefined) {
      throw new Error('unexpected call')
    }
    if (answer instanceof Error) {
      throw answer
    }
    return answer
  }
  return { fetch: fetch as typeof globalThis.fetch, calls }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const noWait = { sleep: async () => {}, retryDelays: [1, 1, 1] }

describe('uploadRelease', () => {
  it('posts the jar and fields with the token and returns the release', async () => {
    const { fetch, calls } = fakeFetch(json(201, { release }))

    expect(await uploadRelease({ ...upload, releaseNotes: 'Notes', releaseToProduction: true }, { fetch, ...noWait })).toEqual(release)

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://example.test/api/developer/v1/releases')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer cereal_dt_secret', Accept: 'application/json' })
    const body = calls[0].init.body as FormData
    expect(body.get('version_name')).toBe('1.0.0')
    expect(body.get('release_notes')).toBe('Notes')
    expect(body.get('release_to_production')).toBe('1')
    const jar = body.get('jar') as File
    expect(jar.name).toBe('script.jar')
    expect(await jar.text()).toBe('jar bytes')
  })

  it('leaves release notes out when there are none, so the draft keeps its notes', async () => {
    const { fetch, calls } = fakeFetch(json(201, { release }))

    await uploadRelease(upload, { fetch, ...noWait })

    const body = calls[0].init.body as FormData
    expect(body.has('release_notes')).toBe(false)
    expect(body.get('release_to_production')).toBe('0')
  })

  it('retries network errors, 429 and 5xx, then succeeds', async () => {
    const logs: string[] = []
    const { fetch, calls } = fakeFetch(new TypeError('fetch failed'), json(429, {}), json(503, {}), json(201, { release }))

    expect(await uploadRelease(upload, { fetch, ...noWait, log: m => logs.push(m) })).toEqual(release)
    expect(calls).toHaveLength(4)
    expect(logs).toHaveLength(3)
  })

  it('waits the given delays between attempts', async () => {
    const waits: number[] = []
    const { fetch } = fakeFetch(json(502, {}), json(500, {}), json(201, { release }))

    await uploadRelease(upload, { fetch, retryDelays: [10, 20, 30], sleep: async ms => void waits.push(ms) })
    expect(waits).toEqual([10, 20])
  })

  it('gives up after the last retry with the last answer', async () => {
    const { fetch, calls } = fakeFetch(json(500, {}), json(500, {}), json(500, {}), json(500, { message: 'Server Error' }))

    await expect(uploadRelease(upload, { fetch, ...noWait })).rejects.toThrow('Server Error')
    expect(calls).toHaveLength(4)
  })

  it('reports an unreachable marketplace', async () => {
    const error = new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') })
    const { fetch } = fakeFetch(error, error, error, error)

    await expect(uploadRelease(upload, { fetch, ...noWait })).rejects.toThrow(
      'Could not reach https://example.test: fetch failed: getaddrinfo ENOTFOUND',
    )
  })

  it('does not retry a refusal', async () => {
    const { fetch, calls } = fakeFetch(json(422, { message: 'Invalid', errors: { jar: ['No script matches package_name com.x.'] } }))

    await expect(uploadRelease(upload, { fetch, ...noWait })).rejects.toThrow('No script matches package_name com.x.')
    expect(calls).toHaveLength(1)
  })

  it('lists every reason when there are several', async () => {
    const { fetch } = fakeFetch(
      json(422, { message: 'The given data was invalid.', errors: { version_name: ['Too long.'], jar: ['Not a jar.'] } }),
    )

    await expect(uploadRelease(upload, { fetch, ...noWait })).rejects.toThrow('The given data was invalid.\nToo long.\nNot a jar.')
  })

  it('explains a token that is not accepted', async () => {
    const { fetch } = fakeFetch(json(401, { message: 'Unauthenticated.' }))

    const error = await uploadRelease(upload, { fetch, ...noWait }).catch(e => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(401)
    expect(error.message).toMatch(/Deploy tokens page/)
  })

  it('explains a jar that is too large', async () => {
    const { fetch } = fakeFetch(new Response('<html>413</html>', { status: 413 }))

    await expect(uploadRelease(upload, { fetch, ...noWait })).rejects.toThrow('The jar is too large for the marketplace.')
  })

  it('passes the forbidden message on', async () => {
    const { fetch } = fakeFetch(json(403, { message: 'This deploy token may not release to production.' }))

    await expect(uploadRelease(upload, { fetch, ...noWait })).rejects.toThrow('This deploy token may not release to production.')
  })

  it('keeps the uploaded draft release when releasing to production failed', async () => {
    const { fetch } = fakeFetch(
      json(422, { message: 'Not released.', errors: { release_to_production: ['The script is not live yet.'] }, release }),
    )

    const error = await uploadRelease({ ...upload, releaseToProduction: true }, { fetch, ...noWait }).catch(e => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.message).toBe('The script is not live yet.')
    expect(error.release).toEqual(release)
  })

  it('reports a status without a body', async () => {
    const { fetch } = fakeFetch(new Response('', { status: 404 }))

    await expect(uploadRelease(upload, { fetch, ...noWait })).rejects.toThrow('The marketplace answered 404.')
  })
})
