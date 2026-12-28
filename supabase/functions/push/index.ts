import { dropGone, send, type Subscription, vapidKeys } from "../_shared/push.ts";
import { admin, asCaller, HttpError, json, must, serve } from "../_shared/server.ts";

type Device = Omit<Subscription, "id"> & { member_id: string; subscription_id: string };
type DueTask = Device & { task_id: string; title: string };
type DueEvent = Device & {
  event_id: string;
  title: string;
  start_time: string | null;
  is_today: boolean;
};
type DueWork = Device & {
  item_id: string;
  title: string;
  kind: "task" | "reminder" | "meeting" | "focus" | "document" | "answer";
  start_time: string | null;
  minutes: number;
  place: string;
  waiting: boolean;
  days_left: number;
};
type Reminder = Device & { kind: "task" | "event" | "work"; item_id: string; title: string; body: string };

function eventBody({ start_time, is_today }: DueEvent) {
  const day = is_today ? "Aujourd’hui" : "Demain";
  return start_time ? `${day} à ${start_time.slice(0, 5)}` : `${day}, toute la journée`;
}

function workBody({ kind, start_time, minutes, place, waiting, days_left }: DueWork) {
  const day = days_left <= 0 ? "aujourd’hui" : days_left === 1 ? "demain" : `dans ${days_left} jours`;
  const time = start_time ? ` à ${start_time.slice(0, 5)}` : "";
  if (kind === "meeting") return `Rendez-vous ${day}${time}${place && `, ${place}`}`;
  if (kind === "document") return `À rendre ${day}${time}`;
  if (kind === "answer") return `${waiting ? "Réponse attendue" : "Réponse à donner"} ${day}`;
  if (kind === "focus") {
    const hours = Math.floor(minutes / 60), rest = minutes % 60;
    return `C’est le moment de te concentrer, ${hours ? `${hours} h${rest ? ` ${rest}` : ""}` : `${rest} min`}`;
  }
  return kind === "task" ? "Travail, à faire aujourd’hui" : "Rappel de travail";
}

async function remind() {
  const tasks: DueTask[] = await must(admin.rpc("claim_due_reminders"));
  const events: DueEvent[] = await must(admin.rpc("claim_event_reminders"));
  const work: DueWork[] = await must(admin.rpc("claim_work_reminders"));
  const rows: Reminder[] = [
    ...work.map((w) => ({ ...w, kind: "work" as const, body: workBody(w) })),
    ...events.map((e) => ({ ...e, kind: "event" as const, item_id: e.event_id, body: eventBody(e) })),
    ...tasks.map((t) => ({ ...t, kind: "task" as const, item_id: t.task_id, body: "À faire maintenant" })),
  ];
  if (!rows.length) return json({ sent: 0 });
  const keys = await vapidKeys();

  // Une seule notification par appareil, même si plusieurs rappels tombent en même temps.
  const devices = new Map<string, Reminder[]>();
  for (const row of rows) {
    devices.set(row.subscription_id, [...(devices.get(row.subscription_id) ?? []), row]);
  }
  const results = await Promise.all(
    [...devices].map(async ([id, due]) => {
      const kinds = new Set(due.map((r) => r.kind));
      const url = kinds.size > 1 ? "#/" : { event: "#/agenda", task: "#/taches", work: "#/travail" }[due[0].kind];
      const message = due.length === 1
        ? { title: due[0].title, body: due[0].body, url }
        : {
          title: kinds.has("event") || kinds.has("work") ? `${due.length} rappels` : `${due.length} tâches à faire`,
          body: due.map((r) => r.title).join(", "),
          url,
        };
      return { id, due, outcome: await send({ ...due[0], id }, message, keys) };
    }),
  );
  await dropGone(results);

  const reached = new Set(
    results.filter((r) => r.outcome === "sent").flatMap((r) => r.due.map((d) => d.item_id)),
  );
  const failed = results.filter((r) => r.outcome === "failed").flatMap((r) => r.due)
    .filter((d) => !reached.has(d.item_id));
  const retry = (kind: Reminder["kind"]) => [
    ...new Set(failed.filter((d) => d.kind === kind).map((d) => d.item_id)),
  ];
  const lateTasks = retry("task"), lateEvents = retry("event"), lateWork = retry("work");
  if (lateTasks.length) await must(admin.rpc("release_reminders", { task_ids: lateTasks }));
  if (lateEvents.length) {
    await must(admin.rpc("release_event_reminders", { event_ids: lateEvents }));
  }
  if (lateWork.length) await must(admin.rpc("release_work_reminders", { item_ids: lateWork }));
  return json({
    sent: results.filter((r) => r.outcome === "sent").length,
    retry: lateTasks.length + lateEvents.length + lateWork.length,
  });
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
          body: "Tu recevras ici tes tâches et tes rendez-vous.",
          url: "#/taches",
        }, keys),
      })),
    );
    await dropGone(results);
    return json({ sent: results.filter((r) => r.outcome === "sent").length });
  }

  throw new HttpError(400, "Action inconnue");
});
