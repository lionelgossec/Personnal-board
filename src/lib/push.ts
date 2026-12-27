import { callFunction, run, supabase } from './api'

export const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  // L'iPad se présente comme un Mac, mais avec un écran tactile.
  (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1)

export const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

export type PushState = 'unsupported' | 'install-first' | 'blocked' | 'off' | 'on'

export async function pushState(): Promise<PushState> {
  if (isApple && !isInstalled()) return 'install-first'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return 'unsupported'
  }
  if (Notification.permission === 'denied') return 'blocked'
  const registration = await navigator.serviceWorker.getRegistration()
  return (await registration?.pushManager.getSubscription()) ? 'on' : 'off'
}

function decodeKey(key: string) {
  const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

async function save(subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON()
  await run(supabase.rpc('save_push_subscription', { endpoint, p256dh: keys!.p256dh, auth: keys!.auth }))
}

export async function enablePush() {
  // iOS exige que la demande suive directement l'appui sur le bouton.
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error('Notifications refusées dans les réglages de l’appareil')
  }
  const { key } = await callFunction<{ key: string }>('push', { action: 'key' })
  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeKey(key),
  })
  await save(subscription)
}

export async function disablePush() {
  const registration = await navigator.serviceWorker?.getRegistration()
  const subscription = await registration?.pushManager?.getSubscription()
  if (!subscription) return
  await run(supabase.rpc('delete_push_subscription', { endpoint: subscription.endpoint }))
  await subscription.unsubscribe()
}

/** Au retour dans l'application : l'abonnement a pu être renouvelé par le téléphone. */
export async function syncPush() {
  const registration = await navigator.serviceWorker?.getRegistration()
  const subscription = await registration?.pushManager?.getSubscription()
  if (subscription) await save(subscription)
}
