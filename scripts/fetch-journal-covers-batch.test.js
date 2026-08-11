'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { runDownloadPool } = require('./fetch-journal-covers-batch.js')

function taskWithResults(results, state) {
  return async (candidate) => {
    state.active++
    state.maxActive = Math.max(state.maxActive, state.active)
    await new Promise((resolve) => setTimeout(resolve, 5))
    state.active--
    return { ok: results[candidate] }
  }
}

test('strictly caps successful downloads under concurrency', async () => {
  const candidates = Array.from({ length: 10 }, (_, index) => index)
  const state = { active: 0, maxActive: 0 }
  const handled = []
  const summary = await runDownloadPool(
    candidates,
    { concurrency: 4, maxDownloads: 3 },
    taskWithResults(candidates.map(() => true), state),
    async (candidate, result) => handled.push({ candidate, result })
  )

  assert.equal(summary.successful, 3)
  assert.equal(summary.attempted, 3)
  assert.equal(handled.length, 3)
  assert.ok(state.maxActive <= 3)
})

test('releases failed slots without exceeding the success cap', async () => {
  const outcomes = [false, true, false, true, true, true, true]
  const candidates = outcomes.map((_, index) => index)
  const state = { active: 0, maxActive: 0 }
  const summary = await runDownloadPool(
    candidates,
    { concurrency: 3, maxDownloads: 3 },
    taskWithResults(outcomes, state)
  )

  assert.equal(summary.successful, 3)
  assert.equal(summary.attempted, 5)
  assert.ok(state.maxActive <= 3)
})

test('processes every candidate when no success cap is set', async () => {
  const candidates = Array.from({ length: 8 }, (_, index) => index)
  const state = { active: 0, maxActive: 0 }
  const summary = await runDownloadPool(
    candidates,
    { concurrency: 3, maxDownloads: 0 },
    taskWithResults(candidates.map(() => true), state)
  )

  assert.equal(summary.successful, 8)
  assert.equal(summary.attempted, 8)
  assert.ok(state.maxActive <= 3)
})
