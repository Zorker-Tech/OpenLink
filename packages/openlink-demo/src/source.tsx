import { useEffect, useState } from 'react'
import { ChatCodePreview } from '@/components/chat-code-preview'
import { Button } from '@/components/ui/button'

const url = '/__openlink/demo/preview/code'

export function DemoSource() {
  const [source, setSource] = useState<{ file: string; content: string } | null>(null)
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void fetch(url, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error()
      setSource(await response.json())
    }).catch(() => { if (!controller.signal.aborted) setFeedback('Could not open demo source.') })
    return () => controller.abort()
  }, [])

  async function save() {
    if (!source) return
    try {
      const response = await fetch(url, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: source.content }),
      })
      setFeedback(response.ok ? 'Saved' : 'Could not save demo source.')
    } catch { setFeedback('Could not save demo source.') }
  }

  return (
    <main className="flex h-dvh min-w-0 flex-col gap-2 bg-background p-3 text-foreground">
      <div className="flex items-center justify-end gap-2">
        {feedback && <p className="text-xs" role="status">{feedback}</p>}
        <Button disabled={!source} onClick={() => void save()} size="sm" type="button">Save</Button>
      </div>
      {source && <ChatCodePreview path={source.file} content={source.content} language="markdown"
        className="min-h-0 flex-1" editorClassName="h-[calc(100%-24px)]"
        onEdit={(content) => setSource({ ...source, content })} />}
    </main>
  )
}
