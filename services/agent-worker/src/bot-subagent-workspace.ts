import { constants } from 'node:fs'
import { open, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

const textBytes = 48 * 1024
const allowedPart = (part: string) => !part.startsWith('.')

function assertScope(root: string, path: string) {
  const child = relative(root, path)
  if (child === '..' || child.startsWith('..' + sep) || isAbsolute(child) || !child.split(sep).every(allowedPart)) {
    throw new Error('The path is outside readable workspace files')
  }
}

async function scopedPath(workspace: string, requested: string) {
  if (isAbsolute(requested) || requested.split(/[\\/]/).includes('..')) throw new Error('Choose a relative workspace path')
  const root = await realpath(workspace)
  const path = await realpath(resolve(root, requested))
  assertScope(root, path)
  return { root, path }
}

export async function listSubagentWorkspace(workspace: string, directory: string) {
  const { root, path } = await scopedPath(workspace, directory)
  const dir = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY)
  try {
    const target = process.platform === 'linux' ? '/proc/self/fd/' + dir.fd : path
    assertScope(root, await realpath(target))
    const entries = await readdir(target, { withFileTypes: true })
    return entries
      .filter(entry => allowedPart(entry.name) && (entry.isFile() || entry.isDirectory()))
      .sort((left, right) => left.name.localeCompare(right.name))
      .slice(0, 200)
      .map(entry => entry.name + (entry.isDirectory() ? '/' : ''))
  } finally {
    await dir.close()
  }
}

export async function readSubagentWorkspaceText(workspace: string, requested: string) {
  const { root, path } = await scopedPath(workspace, requested)
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    assertScope(root, await realpath(process.platform === 'linux' ? '/proc/self/fd/' + file.fd : path))
    const info = await file.stat()
    if (!info.isFile()) throw new Error('Choose a text file')
    const buffer = Buffer.alloc(textBytes)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    const data = buffer.subarray(0, bytesRead)
    if (data.includes(0)) throw new Error('Choose a text file')
    return { text: new TextDecoder().decode(data), truncated: info.size > bytesRead }
  } finally {
    await file.close()
  }
}
