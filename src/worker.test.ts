import { assert, mockHost, mountWorker, test } from 'orca/testing'
// @ts-expect-error The worker ships as dependency-free JavaScript.
import * as worker from '../worker/main.mjs'

test('Orca loads the native worker with only plugin settings available', async () => {
  const host = mockHost({capabilities: ['settings:own'], settings: {vaultPath: ''}})
  const instance = await mountWorker(worker, {host})
  try {
    assert.deepEqual(await instance.request('vault.overview', {}), {exists: false, vault: ''})
    assert.deepEqual(instance.refusals, [])
  } finally {
    await instance.deactivate()
  }
})
