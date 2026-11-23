import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'

export async function readBotWorkspaceAttachment(workspaceRoot: string, requestedPath: string) {
  const root = await realpath(workspaceRoot)
  const path = await realpath(resolve(root, requestedPath))
  const within = relative(root, path)
  if (!within || within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) throw new Error('Choose a file inside this Bot workspace')
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const info = await file.stat()
    if (!info.isFile() || !info.size || info.size > 2 * 1024 * 1024) throw new Error('Choose a non-empty file no larger than 2 MiB')
    const bytes = Buffer.alloc(info.size)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    if (bytesRead !== info.size) throw new Error('The file changed before it could be attached')
    return { filename: basename(path), contentBase64: bytes.toString('base64') }
  } finally {
    await file.close()
  }
}
