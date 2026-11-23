import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { findBotAttachment, prepareBotGroupAttachments, prepareBotWorkerAttachments, stageBotAttachmentUploads } from '../../source/host/bot/bot-attachments.ts'

test('Bot attachments preserve filenames and bytes and only read the addressed conversation media store', async t => {
  const previous = process.env.SLATE_DATA_ROOT
  const root = mkdtempSync(`${tmpdir()}/work-host-bot-attachments-`)
  process.env.SLATE_DATA_ROOT = root
  t.after(() => {
    if (previous === undefined) delete process.env.SLATE_DATA_ROOT
    else process.env.SLATE_DATA_ROOT = previous
    rmSync(root, { force: true, recursive: true })
  })
  const contentBase64 = Buffer.from('Project notes').toString('base64')
  await assert.rejects(stageBotAttachmentUploads('agent-one', [{ filename: '../outside.txt', contentBase64 }]))
  assert.throws(() => statSync(`${root}/agents/agent-one`))
  const [file] = await stageBotAttachmentUploads('agent-one', [{ filename: 'Notes.txt', contentBase64 }])
  assert(file)
  const workerFiles = await prepareBotWorkerAttachments('agent-one', { attachedFilePaths: [file.path], attachmentNames: new Map([[file.path, file.name]]) })
  const [workerFile] = workerFiles
  assert(workerFile?.type === 'file')
  assert.equal(workerFile.filename, 'Notes.txt')
  assert.equal(workerFile.contentBase64, contentBase64)
  const transcript = [{ kind: 'user-attachment', id: 'entry-one', file_path: file.path, file_name: file.name }]
  assert.deepEqual(await findBotAttachment('agent-one', transcript, 'entry-one'), { filename: 'Notes.txt', contentBase64, mediaType: 'application/octet-stream' })
  assert.equal(await findBotAttachment('agent-two', transcript, 'entry-one'), null)
  assert.equal(await findBotAttachment('agent-one', transcript, 'missing'), null)
  assert.deepEqual(await prepareBotGroupAttachments('agent-two', transcript), [])
  const [groupFile] = await prepareBotGroupAttachments('agent-one', transcript)
  assert(groupFile?.type === 'file')
  assert.equal(groupFile.contentBase64, contentBase64)

  const audioBytes = Buffer.from('524946462400000057415645666d7420', 'hex').toString('base64')
  const [audio, disguised] = await stageBotAttachmentUploads('agent-one', [
    { filename: 'voice.wav', contentBase64: audioBytes },
    { filename: 'disguised.weba', contentBase64: Buffer.from('<html>not audio</html>').toString('base64') },
  ])
  assert(audio && disguised)
  const audioEntries = [
    { kind: 'user-attachment', id: 'recording', file_path: audio.path, file_name: audio.name },
    { kind: 'send-message', id: 'reply', message: { type: 'attachment', url: disguised.path, file_name: disguised.name } },
  ]
  assert.equal((await findBotAttachment('agent-one', audioEntries, 'recording'))?.mediaType, 'audio/wav')
  assert.equal((await findBotAttachment('agent-one', audioEntries, 'reply'))?.mediaType, 'application/octet-stream')
  const [workerAudio] = await prepareBotGroupAttachments('agent-one', audioEntries.slice(0, 1))
  assert(workerAudio?.type === 'file')
  assert.equal(workerAudio.mediaType, 'audio/wav')
  assert.equal(workerAudio.contentBase64, audioBytes)
})
