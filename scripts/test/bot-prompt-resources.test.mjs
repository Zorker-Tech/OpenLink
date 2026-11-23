import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'
import { workerPromptResources } from '../../services/agent-worker/src/bot-prompt-resources.ts'

test('Bot workers extend the complete Pi prompt and register the bundled skills', async () => {
  const options = await workerPromptResources({ botMode: true, runtimePolicy: 'Runtime capabilities' })
  const policy = await readFile(new URL('../../services/agent-worker/bot-prompts/system-prompt.md', import.meta.url), 'utf8')

  assert.deepEqual(options.appendSystemPrompt, ['Runtime capabilities'])
  const result = options.appendSystemPromptOverride(['Runtime capabilities'])
  assert.equal(result[1], policy)
  assert.match(policy, /Use Live Browser for one-off public searches, direct lookups, and previews/)
  assert.match(policy, /needs a retained session, saved information, or a lasting change, start in the Bot Computer and choose Chrome/)
  assert.equal(result.at(-1), 'Runtime capabilities')
  const skills = await readdir(options.additionalSkillPaths[0])
  assert.equal(skills.filter(name => name.endsWith('.md')).length, 54)
})

test('Code workers keep Pi discovery when no runtime policy is supplied', async () => {
  assert.deepEqual(await workerPromptResources({ botMode: false }), {})
  assert.deepEqual(await workerPromptResources({ botMode: false, runtimePolicy: 'Runtime capabilities' }), {
    appendSystemPrompt: ['Runtime capabilities'],
  })
})
