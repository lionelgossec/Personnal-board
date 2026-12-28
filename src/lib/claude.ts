import type { OAuthGrant } from '@supabase/supabase-js'
import { supabase } from './api'

export const CLAUDE_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/claude`

/** Présent quand Claude renvoie ici pour demander l'accord de la personne. */
export const authorizationId = new URLSearchParams(location.search).get('authorization_id')

/** N'importe quelle application peut demander un accès : seules les adresses de Claude sont acceptées. */
export function isClaude(redirect: string) {
  try {
    const { protocol, hostname } = new URL(redirect)
    return protocol === 'https:' && ['claude.ai', 'claude.com'].includes(hostname)
  } catch {
    return false
  }
}

function checked<T>({ data, error }: { data: T | null; error: { message: string } | null }) {
  if (error || !data) throw new Error('La demande de Claude n’est plus valable. Recommence depuis Claude.')
  return data
}

/** `null` : accord déjà donné, le navigateur repart vers Claude. */
export async function claudeRequest(id: string) {
  const details = checked(await supabase.auth.oauth.getAuthorizationDetails(id))
  const target = 'redirect_url' in details ? details.redirect_url : details.redirect_uri
  if (!isClaude(target)) throw new Error('Cette demande ne vient pas de Claude. Elle est refusée.')
  if (!('redirect_url' in details)) return details
  location.assign(details.redirect_url)
  return null
}

export async function answerClaude(id: string, accepted: boolean) {
  const { oauth } = supabase.auth
  checked(await (accepted ? oauth.approveAuthorization(id) : oauth.denyAuthorization(id)))
}

export async function claudeGrants(): Promise<OAuthGrant[]> {
  const { data, error } = await supabase.auth.oauth.listGrants()
  if (error) throw error
  return data ?? []
}

export async function revokeClaude(grants: OAuthGrant[]) {
  for (const { client } of grants) {
    const { error } = await supabase.auth.oauth.revokeGrant({ clientId: client.id })
    if (error) throw new Error('Claude n’a pas pu être déconnecté, réessaie')
  }
}
