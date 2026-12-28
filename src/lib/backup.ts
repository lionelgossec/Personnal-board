import { Decrypter, generateX25519Identity, identityToRecipient } from 'age-encryption'
import { unzipSync } from 'fflate'

export type Backup = {
  version: number
  exported_at: string
  shopping_items: { deleted_at: string | null }[]
  tasks: { deleted_at: string | null }[]
  /** Absents des sauvegardes d'avant le lot 2. */
  events?: { deleted_at: string | null }[]
  recipes?: { deleted_at: string | null }[]
  /** Absent des sauvegardes d'avant le lot 3. */
  home_items?: { deleted_at: string | null }[]
  /** Absent des sauvegardes d'avant l'espace de travail. */
  work_items?: { deleted_at: string | null }[]
}

export async function createBackupKey() {
  const secret = await generateX25519Identity()
  return { secret, publicKey: await identityToRecipient(secret) }
}

/** Ouvre une sauvegarde sur l'appareil : ni la clé ni le contenu lisible ne partent sur le réseau. */
export async function openBackup(file: Uint8Array, secret: string): Promise<Backup> {
  // GitHub livre le fichier dans une archive zip.
  const isZip = file[0] === 0x50 && file[1] === 0x4b
  const content = isZip ? Object.values(unzipSync(file))[0] : file
  const decrypter = new Decrypter()
  try {
    decrypter.addIdentity(secret.trim())
  } catch {
    throw new Error('Cette clé n’est pas complète : elle commence par AGE-SECRET-KEY-1')
  }
  try {
    return JSON.parse(await decrypter.decrypt(content, 'text'))
  } catch {
    throw new Error('Impossible d’ouvrir ce fichier avec cette clé')
  }
}
