import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'

export interface Upload {
  apiUrl: string
  token: string
  jarPath: string
  versionName: string
  releaseNotes: string | undefined
  releaseToProduction: boolean
}

export interface Release {
  id: string
  script_id: string
  version_name: string
  version_code: number | null
  release_notes: string | null
  in_production: boolean
  dashboard_url: string
}

/** The API refused the request; message says why, in words a developer can act on. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The release, when it was uploaded but not released to production. */
    readonly release?: Release,
  ) {
    super(message)
  }
}

export interface ClientOptions {
  fetch?: typeof fetch
  /** Waits between attempts, in milliseconds; one attempt more than its length. */
  retryDelays?: number[]
  sleep?: (ms: number) => Promise<void>
  log?: (message: string) => void
}

const DEFAULT_RETRY_DELAYS = [2_000, 5_000, 10_000]

/**
 * Uploads the jar to POST /api/developer/v1/releases. Network errors, 429 and
 * 5xx are retried: uploading again only replaces the same draft release.
 */
export async function uploadRelease(upload: Upload, options: ClientOptions = {}): Promise<Release> {
  const doFetch = options.fetch ?? fetch
  const delays = options.retryDelays ?? DEFAULT_RETRY_DELAYS
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const jar = new Blob([await readFile(upload.jarPath)], { type: 'application/java-archive' })

  for (let attempt = 0; ; attempt++) {
    let response: Response
    try {
      response = await doFetch(`${upload.apiUrl}/api/developer/v1/releases`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${upload.token}`, Accept: 'application/json' },
        body: form(upload, jar),
      })
    } catch (error) {
      if (attempt < delays.length) {
        options.log?.(`Upload failed (${describe(error)}); retrying in ${delays[attempt] / 1000}s.`)
        await sleep(delays[attempt])
        continue
      }
      throw new ApiError(`Could not reach ${upload.apiUrl}: ${describe(error)}`, 0)
    }

    if ((response.status === 429 || response.status >= 500) && attempt < delays.length) {
      options.log?.(`The marketplace answered ${response.status}; retrying in ${delays[attempt] / 1000}s.`)
      await sleep(delays[attempt])
      continue
    }

    return await readResponse(response)
  }
}

function form(upload: Upload, jar: Blob): FormData {
  const body = new FormData()
  body.set('jar', jar, basename(upload.jarPath))
  body.set('version_name', upload.versionName)
  if (upload.releaseNotes !== undefined) {
    body.set('release_notes', upload.releaseNotes)
  }
  body.set('release_to_production', upload.releaseToProduction ? '1' : '0')
  return body
}

async function readResponse(response: Response): Promise<Release> {
  const body = (await response.json().catch(() => undefined)) as
    | { message?: string; errors?: Record<string, string[]>; release?: Release }
    | undefined

  if (response.ok && body?.release) {
    return body.release
  }

  const reasons = Object.values(body?.errors ?? {}).flat()
  const message =
    response.status === 401
      ? 'The deploy token is invalid, expired or revoked. Create a new one on the Deploy tokens page of the developer dashboard.'
      : response.status === 413
        ? 'The jar is too large for the marketplace.'
        : reasons.length > 0
          ? [body?.message && reasons.length > 1 ? body.message : undefined, ...reasons].filter(Boolean).join('\n')
          : (body?.message ?? `The marketplace answered ${response.status}.`)

  throw new ApiError(message, response.status, body?.release)
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause
    return cause instanceof Error ? `${error.message}: ${cause.message}` : error.message
  }
  return String(error)
}
