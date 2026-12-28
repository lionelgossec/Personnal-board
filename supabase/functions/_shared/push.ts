import * as webpush from "npm:web-push@4.0.0";
import { admin, must } from "./server.ts";

const SITE = "https://lionelgossec.github.io/Personnal-board/";

type Keys = { vapid_public: string; vapid_private: string };
export type Subscription = { id: string; endpoint: string; p256dh: string; auth: string };
type Outcome = "sent" | "gone" | "failed";

/** Créées au premier appel et gardées dans la base : personne n'a à les manipuler. */
export async function vapidKeys(): Promise<Keys> {
  const existing: Keys | null = await must(admin.rpc("get_vapid_keys"));
  if (existing) return existing;
  const { publicKey, privateKey } = webpush.generateVAPIDKeys();
  return await must(
    admin.rpc("init_vapid_keys", { public_key: publicKey, private_key: privateKey }),
  );
}

export async function send(sub: Subscription, message: object, keys: Keys): Promise<Outcome> {
  try {
    const { endpoint, method, headers, body } = webpush.generateRequestDetails(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(message),
      {
        vapidDetails: {
          subject: SITE,
          publicKey: keys.vapid_public,
          privateKey: keys.vapid_private,
        },
        TTL: 12 * 3600,
        urgency: "high",
      },
    );
    const response = await fetch(endpoint, { method, headers, body });
    await response.body?.cancel();
    if (response.ok) return "sent";
    if (response.status === 404 || response.status === 410) return "gone";
    console.error("Notification refusée", response.status);
  } catch (error) {
    console.error("Notification non envoyée", error);
  }
  return "failed";
}

export async function dropGone(results: { id: string; outcome: Outcome }[]) {
  const gone = results.filter((r) => r.outcome === "gone").map((r) => r.id);
  if (gone.length) await must(admin.rpc("drop_push_subscriptions", { subscription_ids: gone }));
}
