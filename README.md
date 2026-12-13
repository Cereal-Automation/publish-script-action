# Publish Cereal Script

A GitHub Action that uploads a built Cereal Script jar to the [Cereal marketplace](https://marketplace.cereal-automation.com) as the script's **draft release**, and optionally releases it to production.

It only uploads. Build the jar in an earlier step; the action never builds, tags or creates GitHub Releases, so you choose the trigger.

## What it does

1. Reads `package_name` from the jar's `manifest.json`. The script whose Script ID equals it is the one released to. The version code also comes from the manifest.
2. Uploads the jar as that script's draft release. A script has one draft release: a new upload replaces its jar and version name, and keeps its release notes unless you give new ones.
3. With `release-to-production: true`, releases the draft to production. If that fails, the draft stays, the job fails with the reason, and running the job again is safe.

A script's **first** release to production (the one that makes it live) is done in the developer dashboard. Every later one can come from CI.

## Setup

1. In the developer dashboard, open **Deploy tokens** (team owners only) and create a token. Pick the scripts it may upload to, and tick "may release to production" if CI should do that. The token is shown once.
2. Store it as a repository secret, e.g. `CEREAL_DEPLOY_TOKEN`.

## Inputs

| Input | Required | Description |
|---|---|---|
| `token` | yes | The deploy token. |
| `jar` | yes | Path to the built jar. |
| `version-name` | yes | The version name users see (max 50 characters), e.g. `1.4.0` or the tag name. |
| `release-notes` | no | Release notes (max 1000 characters). Leave out to keep the draft's current notes. |
| `release-notes-file` | no | Path to a file with the release notes. Use this or `release-notes`, not both. |
| `release-to-production` | no | `true` to release the upload to production. Default `false`. |
| `api-url` | no | Marketplace base URL. Default `https://marketplace.cereal-automation.com`. |

## Outputs

| Output | Description |
|---|---|
| `release-id` | Id of the uploaded release. |
| `script-id` | Script ID the release belongs to. |
| `version-code` | Version code from the jar's manifest. |
| `in-production` | `true` or `false`. |
| `dashboard-url` | The release in the developer dashboard. |

## Examples

Use a `concurrency` group per script, so two runs never upload to the same draft at once.

### On a GitHub Release

```yaml
on:
  release:
    types: [published]

concurrency: publish-my-script

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-java@v6
        with:
          distribution: temurin
          java-version: 21
      - run: ./gradlew scriptJar
      - uses: Cereal-Automation/publish-script-action@v1
        with:
          token: ${{ secrets.CEREAL_DEPLOY_TOKEN }}
          jar: build/libs/my-script.jar
          version-name: ${{ github.event.release.tag_name }}
          release-notes: ${{ github.event.release.body }}
          release-to-production: true
```

### Several scripts in one repository, a tag per script

Tags like `price-tracker/1.2.0` publish only that script.

```yaml
on:
  push:
    tags: ['*/*']

concurrency: publish-${{ github.ref_name }}

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - id: tag
        run: |
          echo "script=${GITHUB_REF_NAME%%/*}" >> "$GITHUB_OUTPUT"
          echo "version=${GITHUB_REF_NAME#*/}" >> "$GITHUB_OUTPUT"
      - run: ./gradlew :${{ steps.tag.outputs.script }}:scriptJar
      - uses: Cereal-Automation/publish-script-action@v1
        with:
          token: ${{ secrets.CEREAL_DEPLOY_TOKEN }}
          jar: ${{ steps.tag.outputs.script }}/build/libs/${{ steps.tag.outputs.script }}.jar
          version-name: ${{ steps.tag.outputs.version }}
          release-notes-file: ${{ steps.tag.outputs.script }}/RELEASENOTES.md
```

### Several scripts at once, with a matrix

```yaml
jobs:
  publish:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        script: [price-tracker, restock-alert]
    concurrency: publish-${{ matrix.script }}
    steps:
      - uses: actions/checkout@v7
      - run: ./gradlew :${{ matrix.script }}:scriptJar
      - uses: Cereal-Automation/publish-script-action@v1
        with:
          token: ${{ secrets.CEREAL_DEPLOY_TOKEN }}
          jar: ${{ matrix.script }}/build/libs/${{ matrix.script }}.jar
          version-name: ${{ github.sha }}
```

### By hand

```yaml
on:
  workflow_dispatch:
    inputs:
      version-name:
        required: true
      release-to-production:
        type: boolean
        default: false

concurrency: publish-my-script

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: ./gradlew scriptJar
      - uses: Cereal-Automation/publish-script-action@v1
        with:
          token: ${{ secrets.CEREAL_DEPLOY_TOKEN }}
          jar: build/libs/my-script.jar
          version-name: ${{ inputs.version-name }}
          release-to-production: ${{ inputs.release-to-production }}
```

## Errors

| Error | What to do |
|---|---|
| The deploy token is invalid, expired or revoked | Create a new token and update the secret. |
| This deploy token does not cover a script with Script ID … | Check the manifest's `package_name` equals the Script ID, and that the token covers that script. |
| This deploy token may not release to production | Use a token with that permission, or leave `release-to-production` out. |
| Uploaded as a draft release, but not released to production | Fix the reason given (e.g. the script isn't live yet: do its first release in the dashboard), then re-run. |
| 429 / 5xx / network errors | Retried three times automatically. |

## Development

```bash
npm ci
npm run all   # typecheck, test, build dist/
```

`dist/` is committed, because GitHub runs it as is. CI fails when it doesn't match the source.
