import { callFunction } from './api'
import { toProposals, type Heard, type Proposal } from './assistant'
import type { Member } from './types'

export type Answer = { full: true } | { full?: false; said: string; proposals: Proposal[] }

async function base64(blob: Blob) {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
  return url.slice(url.indexOf(',') + 1)
}

export async function understand(sound: Blob, me: Member, members: Member[]): Promise<Answer> {
  const answer = await callFunction<{ full?: boolean; said: string; items: Heard[] }>(
    'assistant', { audio: await base64(sound), type: sound.type }, 60_000,
  )
  return answer.full ? { full: true } : { said: answer.said, proposals: toProposals(answer.items, me, members) }
}
