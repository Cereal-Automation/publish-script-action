import * as core from '@actions/core'
import { ApiError, ClientOptions, uploadRelease } from './client.js'
import { InputError, readInputs } from './inputs.js'

export async function run(options: ClientOptions = {}): Promise<void> {
  try {
    const token = core.getInput('token')
    if (token !== '') {
      core.setSecret(token)
    }

    const inputs = await readInputs(name => core.getInput(name))
    core.info(`Uploading ${inputs.jarPath} as ${inputs.versionName}${inputs.releaseToProduction ? ' and releasing it to production' : ' as a draft release'}.`)

    const release = await uploadRelease(inputs, { log: core.warning, ...options })

    core.setOutput('release-id', release.id)
    core.setOutput('script-id', release.script_id)
    core.setOutput('version-code', String(release.version_code ?? ''))
    core.setOutput('in-production', String(release.in_production))
    core.setOutput('dashboard-url', release.dashboard_url)
    core.info(
      `${release.script_id} ${release.version_name} (version code ${release.version_code}) is ${release.in_production ? 'in production' : 'the draft release'}: ${release.dashboard_url}`,
    )
  } catch (error) {
    if (error instanceof ApiError && error.release) {
      core.setOutput('release-id', error.release.id)
      core.setOutput('in-production', 'false')
      core.setOutput('dashboard-url', error.release.dashboard_url)
      core.setFailed(`The jar was uploaded as a draft release, but not released to production:\n${error.message}\nSee ${error.release.dashboard_url}`)
    } else if (error instanceof ApiError || error instanceof InputError) {
      core.setFailed(error.message)
    } else {
      core.setFailed(error instanceof Error ? error.message : String(error))
    }
  }
}
