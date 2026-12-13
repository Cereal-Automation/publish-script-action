import { readFile, stat } from 'node:fs/promises'

export const MAX_RELEASE_NOTES = 1000
const MAX_VERSION_NAME = 50

export interface Inputs {
  token: string
  jarPath: string
  versionName: string
  releaseNotes: string | undefined
  releaseToProduction: boolean
  apiUrl: string
}

/** Reads an input the way @actions/core does: trimmed, '' when unset. */
export type GetInput = (name: string) => string

export class InputError extends Error {}

export async function readInputs(getInput: GetInput): Promise<Inputs> {
  const token = required(getInput, 'token')
  const jarPath = required(getInput, 'jar')
  const versionName = required(getInput, 'version-name')
  if (versionName.length > MAX_VERSION_NAME) {
    throw new InputError(`version-name is longer than ${MAX_VERSION_NAME} characters.`)
  }

  const jar = await stat(jarPath).catch(() => undefined)
  if (!jar?.isFile()) {
    throw new InputError(`jar: no file at ${jarPath}. Build the jar in an earlier step.`)
  }

  return {
    token,
    jarPath,
    versionName,
    releaseNotes: await readReleaseNotes(getInput('release-notes'), getInput('release-notes-file')),
    releaseToProduction: readBoolean(getInput('release-to-production'), 'release-to-production'),
    apiUrl: (getInput('api-url') || 'https://marketplace.cereal-automation.com').replace(/\/+$/, ''),
  }
}

async function readReleaseNotes(notes: string, notesFile: string): Promise<string | undefined> {
  if (notes !== '' && notesFile !== '') {
    throw new InputError('Give release-notes or release-notes-file, not both.')
  }

  let text = notes
  if (notesFile !== '') {
    text = (await readFile(notesFile, 'utf8').catch(() => {
      throw new InputError(`release-notes-file: cannot read ${notesFile}.`)
    })).trim()
  }

  if (text === '') {
    return undefined
  }
  if (text.length > MAX_RELEASE_NOTES) {
    throw new InputError(`Release notes are ${text.length} characters; the limit is ${MAX_RELEASE_NOTES}.`)
  }

  return text
}

function required(getInput: GetInput, name: string): string {
  const value = getInput(name)
  if (value === '') {
    throw new InputError(`Input required and not supplied: ${name}`)
  }
  return value
}

function readBoolean(value: string, name: string): boolean {
  if (value === '' || value.toLowerCase() === 'false') {
    return false
  }
  if (value.toLowerCase() === 'true') {
    return true
  }
  throw new InputError(`${name} must be "true" or "false", not "${value}".`)
}
