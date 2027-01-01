import { callFunction } from './api'
import { toProposals, toWork, type Heard, type HeardWork, type Proposal } from './assistant'
import type { Member } from './types'

/** Où peut aller ce qui est dicté : le foyer, le travail, ou les deux, triés par l'assistant. */
export type Scope = 'home' | 'work' | 'both'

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

export async function understand(sound: Blob, me: Member, members: Member[], scope: Scope): Promise<Answer> {
  const answer = await callFunction<{ full?: boolean; said: string; items: Heard[] | HeardWork[]; work?: HeardWork[] }>(
    'assistant', { audio: await base64(sound), type: sound.type, work: scope === 'work', both: scope === 'both' }, 60_000,
  )
  if (answer.full) return { full: true }
  const proposals = scope === 'work' ? toWork(answer.items as HeardWork[])
    : [...toProposals(answer.items as Heard[], me, members), ...toWork(answer.work ?? [])]
  return { said: answer.said, proposals }
}
