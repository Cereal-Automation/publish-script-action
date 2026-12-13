import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { InputError, readInputs } from '../src/inputs.js'

let dir: string
let jar: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'inputs-'))
  jar = join(dir, 'script.jar')
  await writeFile(jar, 'jar')
})

function inputs(values: Record<string, string>) {
  const all: Record<string, string> = { token: 'cereal_dt_x', jar, 'version-name': '1.0.0', ...values }
  return (name: string) => all[name] ?? ''
}

describe('readInputs', () => {
  it('reads the minimal inputs with defaults', async () => {
    expect(await readInputs(inputs({}))).toEqual({
      token: 'cereal_dt_x',
      jarPath: jar,
      versionName: '1.0.0',
      releaseNotes: undefined,
      releaseToProduction: false,
      apiUrl: 'https://marketplace.cereal-automation.com',
    })
  })

  it.each(['token', 'jar', 'version-name'])('requires %s', async name => {
    await expect(readInputs(inputs({ [name]: '' }))).rejects.toThrow(`Input required and not supplied: ${name}`)
  })

  it('refuses a jar that does not exist', async () => {
    await expect(readInputs(inputs({ jar: join(dir, 'missing.jar') }))).rejects.toThrow(/no file at/)
  })

  it('refuses a jar path that is a directory', async () => {
    await expect(readInputs(inputs({ jar: dir }))).rejects.toThrow(InputError)
  })

  it('refuses a version name over 50 characters', async () => {
    await expect(readInputs(inputs({ 'version-name': 'v'.repeat(51) }))).rejects.toThrow(/longer than 50/)
  })

  it('reads release notes from the input', async () => {
    expect((await readInputs(inputs({ 'release-notes': 'Fixed it' }))).releaseNotes).toBe('Fixed it')
  })

  it('reads and trims release notes from a file', async () => {
    const file = join(dir, 'notes.md')
    await writeFile(file, '\nFixed it\n\n')
    expect((await readInputs(inputs({ 'release-notes-file': file }))).releaseNotes).toBe('Fixed it')
  })

  it('treats an empty notes file as no notes', async () => {
    const file = join(dir, 'notes.md')
    await writeFile(file, '  \n')
    expect((await readInputs(inputs({ 'release-notes-file': file }))).releaseNotes).toBeUndefined()
  })

  it('refuses both release notes inputs', async () => {
    await expect(readInputs(inputs({ 'release-notes': 'a', 'release-notes-file': 'b' }))).rejects.toThrow(/not both/)
  })

  it('refuses a notes file it cannot read', async () => {
    await expect(readInputs(inputs({ 'release-notes-file': join(dir, 'missing.md') }))).rejects.toThrow(/cannot read/)
  })

  it('allows notes of exactly 1000 characters and refuses more', async () => {
    expect((await readInputs(inputs({ 'release-notes': 'n'.repeat(1000) }))).releaseNotes).toHaveLength(1000)
    await expect(readInputs(inputs({ 'release-notes': 'n'.repeat(1001) }))).rejects.toThrow(/1001 characters/)
  })

  it.each([
    ['true', true],
    ['TRUE', true],
    ['false', false],
    ['', false],
  ])('reads release-to-production %j as %s', async (value, expected) => {
    expect((await readInputs(inputs({ 'release-to-production': value }))).releaseToProduction).toBe(expected)
  })

  it('refuses a release-to-production that is not a boolean', async () => {
    await expect(readInputs(inputs({ 'release-to-production': 'yes' }))).rejects.toThrow(/"true" or "false"/)
  })

  it('drops trailing slashes from the api url', async () => {
    expect((await readInputs(inputs({ 'api-url': 'https://example.test//' }))).apiUrl).toBe('https://example.test')
  })
})
