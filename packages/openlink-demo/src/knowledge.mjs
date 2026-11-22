import { randomUUID } from 'node:crypto'

export async function handleKnowledge(state, route, search, method, readBody, reply, missing) {
  const { knowledge } = state.data
  const { collections, documents } = knowledge
  const [surface, id] = route
  const details = (item) => ({ workspace_id: state.workspace.id, created_at: state.data.createdAt, updated_at: state.data.createdAt, ...item })

  if (surface === 'collections') {
    if (method === 'GET') return reply({ collections: collections.map(details) })
    if (method === 'POST') {
      const body = await readBody()
      const name = String(body.name ?? '').trim()
      if (!name) return reply({ error: { code: 'INVALID_COLLECTION' } }, 400)
      const collection = details({ id: randomUUID(), name, slug: name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-') || randomUUID(), description: body.description ?? '', status: 'active' })
      collections.push(collection)
      return reply({ collection }, 201)
    }
    if (method === 'DELETE') {
      const collectionId = search.get('collectionId') ?? (await readBody()).collectionId
      knowledge.collections = collections.filter((item) => item.id !== collectionId)
      knowledge.documents = documents.filter((item) => item.collection_id !== collectionId)
      return reply({ ok: true })
    }
  }

  if (surface === 'documents') {
    const document = documents.find((item) => item.id === id)
    if (id && !document) return missing()
    if (id && method === 'DELETE') {
      knowledge.documents = documents.filter((item) => item.id !== id)
      return reply({ ok: true })
    }
    if (id && method === 'GET') {
      const collection = collections.find((item) => item.id === document.collection_id)
      return reply({ document: details(document), collection: details(collection), chunks: [{
        id: document.id + '-chunk', chunk_index: 0, content: document.source_content ?? '', token_count: 42, zero_id: 'demo-' + document.id,
      }] })
    }
    if (method === 'GET') return reply({ documents: documents.map(details) })
    if (method === 'POST') {
      const body = await readBody()
      const collectionId = body.collectionId ?? collections[0]?.id
      if (!collections.some((item) => item.id === collectionId)) return reply({ error: { code: 'COLLECTION_NOT_FOUND' } }, 400)
      const item = details({
        id: randomUUID(), collection_id: collectionId, title: String(body.title || 'Untitled document'),
        source_type: body.sourceType ?? 'text', source_uri: body.sourceUri ?? null, mime_type: body.mimeType ?? 'text/plain',
        source_content: String(body.content ?? body.sourceContent ?? ''), content_hash: randomUUID(), status: 'ready',
        chunk_count: 1, embedding_provider: 'openai', embedding_model: 'text-embedding-3-small', metadata: {}, last_error: null,
      })
      documents.push(item)
      return reply({ document: item, job: { id: item.id, status: 'completed' } }, 201)
    }
  }

  if (surface === 'backends') return reply({ backend: { ...knowledge.backend, chunk_count: documents.length } })
  if (surface === 'deployments' && method === 'POST') {
    const input = await readBody()
    knowledge.backend.mode = input.mode === 'distributed' ? 'distributed' : 'standalone'
    return reply({ backend: knowledge.backend, job: { id: 'demo-deployment', status: 'completed' } }, 201)
  }
  if (surface === 'jobs') return reply({ job: { id, status: 'completed', progress: 100 } })
  if (surface === 'search' && method === 'POST') {
    const input = await readBody()
    const query = String(input.query ?? '').toLowerCase()
    return reply({ results: documents.filter((item) => (item.title + ' ' + item.source_content).toLowerCase().includes(query)).map((item) => ({
      documentId: item.id, title: item.title, content: item.source_content, score: 0.96, document: details(item),
    })) })
  }
  return missing()
}
