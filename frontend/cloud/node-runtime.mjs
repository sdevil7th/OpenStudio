import { readFileSync } from 'node:fs'

// This direct entry point can run from CMake without npm's devEngines checks.
// Package only LTS releases on the pinned major, including later security fixes.
const minimum = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim()
const [major, minor, patch] = minimum.split('.').map(Number)

export function checkSyncRuntime(version = process.versions.node, lts = process.release.lts) {
  const [current, feature, fix] = version.split('.').map(Number)
  if (!lts || !/^\d+\.\d+\.\d+$/.test(version) || current !== major || !(feature > minor || (feature === minor && fix >= patch)))
    throw Error(`Build the sync helper with Node ${major} LTS (${minimum} or later in that line). Run nvm use in frontend first.`)
}
