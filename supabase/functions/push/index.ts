import * as webpush from "npm:web-push@4.0.0";
import { admin, asCaller, HttpError, json, must, serve } from "../_shared/server.ts";

const SITE = "https://lionelgossec.github.io/Personnal-board/";

type Keys = { vapid_public: string; vapid_private: string };
type Subscription = { id: string; endpoint: string; p256dh: string; auth: string };
type Reminder = Omit<Subscription, "id"> & {
  task_id: string;
  title: string;
  member_id: string;
  subscription_id: string;
};
type Outcome = "sent" | "gone" | "failed";

/** Créées au premier appel et gardées dans la base : personne n'a à les manipuler. */
async function vapidKeys(): Promise<Keys> {
  const existing: Keys | null = await must(admin.rpc("get_vapid_keys"));
  if (existing) return existing;
  const { publicKey, privateKey } = webpush.generateVAPIDKeys();
  return await must(
    admin.rpc("init_vapid_keys", { public_key: publicKey, private_key: privateKey }),
  );
}

async function send(sub: Subscription, message: object, keys: Keys): Promise<Outcome> {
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

async function dropGone(results: { id: string; outcome: Outcome }[]) {
  const gone = results.filter((r) => r.outcome === "gone").map((r) => r.id);
  if (gone.length) await must(admin.rpc("drop_push_subscriptions", { subscription_ids: gone }));
}

async function remind() {
  const rows: Reminder[] = await must(admin.rpc("claim_due_reminders"));
  if (!rows.length) return json({ sent: 0 });
  const keys = await vapidKeys();

  // Une seule notification par appareil, même si plusieurs tâches tombent en même temps.
  const devices = new Map<string, Reminder[]>();
  for (const row of rows) {
    devices.set(row.subscription_id, [...(devices.get(row.subscription_id) ?? []), row]);
  }
  const results = await Promise.all(
    [...devices].map(async ([id, tasks]) => {
      const message = tasks.length === 1
        ? { title: tasks[0].title, body: "À faire maintenant", url: "#/taches" }
        : {
          title: `${tasks.length} tâches à faire`,
          body: tasks.map((t) => t.title).join(", "),
          url: "#/taches",
        };
      return { id, tasks, outcome: await send({ ...tasks[0], id }, message, keys) };
    }),
  );
  await dropGone(results);

  const reached = new Set(
    results.filter((r) => r.outcome === "sent").flatMap((r) => r.tasks.map((t) => t.task_id)),
  );
  const retry = [
    ...new Set(
      results.filter((r) => r.outcome === "failed")
        .flatMap((r) => r.tasks.map((t) => t.task_id))
        .filter((id) => !reached.has(id)),
    ),
  ];
  if (retry.length) await must(admin.rpc("release_reminders", { task_ids: retry }));
  return json({ sent: results.filter((r) => r.outcome === "sent").length, retry: retry.length });
}

serve(async (req) => {
  const { action } = await req.json();

  if (action === "key") return json({ key: (await vapidKeys()).vapid_public });

  if (action === "remind") {
    const secret = req.headers.get("x-cron-secret") ?? "";
    if (!await must(admin.rpc("check_cron_secret", { secret }))) throw new HttpError(403, "Refusé");
    return await remind();
  }

  if (action === "test") {
    const { data, error } = await asCaller(req).rpc("my_push_subscriptions");
    if (error) throw new HttpError(401, "Connecte-toi d'abord");
    const keys = await vapidKeys();
    const results = await Promise.all(
      (data as Subscription[]).map(async (sub) => ({
        id: sub.id,
        outcome: await send(sub, {
          title: "Les notifications marchent",
          body: "Tu recevras ici tes tâches à échéance.",
          url: "#/taches",
        }, keys),
      })),
    );
    await dropGone(results);
    return json({ sent: results.filter((r) => r.outcome === "sent").length });
  }

  throw new HttpError(400, "Action inconnue");
});
