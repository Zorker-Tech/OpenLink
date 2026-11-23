import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const botPromptRoot = new URL('../bot-prompts/', import.meta.url)

export async function workerPromptResources({ botMode, runtimePolicy }: { botMode: boolean; runtimePolicy?: string }) {
  const runtimeOptions = runtimePolicy ? { appendSystemPrompt: [runtimePolicy] } : {}
  if (!botMode) return runtimeOptions

  const systemPrompt = await readFile(new URL('system-prompt.md', botPromptRoot), 'utf8')
  return {
    ...runtimeOptions,
    appendSystemPromptOverride: (prompts: string[]) => [
      `OpenLink Bot prompt resources are installed at ${JSON.stringify(fileURLToPath(botPromptRoot))}. Resolve links in the system policy from this directory and links in skills from each skill file's directory.`,
      systemPrompt,
      ...prompts,
    ],
    additionalSkillPaths: [fileURLToPath(new URL('skills/', botPromptRoot))],
  }
}
