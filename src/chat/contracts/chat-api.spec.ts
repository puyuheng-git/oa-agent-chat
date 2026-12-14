import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const openapiPath = join(root, 'contracts/chat-v1.openapi.json')

describe('chat OpenAPI contract', () => {
  const doc = JSON.parse(readFileSync(openapiPath, 'utf-8'))

  it('exposes stream + messages paths', () => {
    expect(doc.paths['/v1/chat/messages']).toBeTruthy()
    expect(doc.paths['/v1/chat/messages/stream']).toBeTruthy()
    expect(doc.paths['/v1/chat/attachments']).toBeTruthy()
  })

  it('MessageIn schema includes thread_id for parallel threads', () => {
    const schemas = doc.components?.schemas || {}
    const messageIn = schemas.MessageIn
    expect(messageIn).toBeTruthy()
    const props = messageIn.properties || {}
    expect(props.thread_id).toBeTruthy()
    expect(props.message).toBeTruthy()
    expect(props.client_msg_id).toBeTruthy()
    expect(props.attachment_ids).toBeTruthy()
  })
})
