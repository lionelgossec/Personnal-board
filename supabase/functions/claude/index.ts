import { createMcpHandler, McpServer } from "npm:@modelcontextprotocol/server@2.6.0";
import { z } from "npm:zod@4.6.7";
import { dropGone, send, vapidKeys } from "../_shared/push.ts";
import { admin, must } from "../_shared/server.ts";

// Connecteur pour Claude (protocole MCP). Il sait ajouter, jamais lire : aucun outil ne rend
// une donnée du foyer, et le jeton de Claude n'ouvre rien dans la base (voir la migration).
const base = Deno.env.get("SUPABASE_URL")!;
const here = `${base}/functions/v1/claude`;
const metadata = `${here}/oauth-protected-resource`;

const day = z.iso.date();
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const title = z.string().trim().min(1).max(120).describe("Court, sans la date, l'heure, la quantité ni la personne");
const person = z.string().trim().min(1).max(30).optional()
  .describe("« moi », « nous » pour les deux adultes, ou un prénom dit par la personne. À omettre sinon.");

const items = z.array(z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("event").describe("Rendez-vous ou événement daté"),
    title,
    date: day.describe("AAAA-MM-JJ"),
    time: clock.optional().describe("HH:MM. À omettre pour toute la journée."),
    end_time: clock.optional(),
    person,
  }).refine((e) => e.time || !e.end_time, "end_time demande time"),
  z.object({
    kind: z.literal("task").describe("Chose à faire, y compris après « rappelle-moi »"),
    title,
    date: day.optional().describe("Échéance, AAAA-MM-JJ"),
    time: clock.optional().describe("HH:MM, seulement avec une date"),
    person,
  }).refine((t) => t.date || !t.time, "time demande date"),
  z.object({
    kind: z.literal("shopping").describe("Un article à acheter ; un élément par article"),
    title,
    quantity: z.string().trim().max(40).optional().describe("Par exemple « 2 » ou « 500 g »"),
  }),
  z.object({
    kind: z.literal("recipe").describe("Recette d'un plat, gardée dans le carnet de recettes"),
    title,
    date: day.optional().describe("AAAA-MM-JJ, le soir où ce plat est prévu. À omettre sinon."),
    ingredients: z.array(z.string().trim().min(1).max(90)).min(1).max(40)
      .describe("Un ingrédient par élément : quantité en g, kg, cl ou l, ou un nombre, puis le nom. Par exemple « 400 g pâtes », « 4 œufs », « sel »"),
    instructions: z.string().trim().max(4000).optional().describe("Les étapes, courtes, une par ligne"),
  }),
  z.object({
    kind: z.literal("work").describe("Pour le travail de la personne, dans son espace privé. Seulement si elle parle de son travail."),
    type: z.enum(["task", "reminder", "meeting", "focus", "document", "answer"]).describe(
      "task : chose à faire. reminder : rappel à une heure précise. meeting : rendez-vous. focus : temps de concentration. " +
        "document : document à rendre à une date. answer : réponse attendue ou à donner avant une date.",
    ),
    title,
    date: day.optional().describe("AAAA-MM-JJ, ou date limite. À omettre seulement pour une tâche sans date."),
    time: clock.optional().describe("HH:MM. Obligatoire pour reminder et focus : demande-la si elle manque."),
    end_time: clock.optional().describe("Fin d'un rendez-vous"),
    minutes: z.int().min(5).max(480).optional().describe("Durée d'un temps de concentration"),
    place: z.string().trim().max(300).optional().describe("Lieu ou lien d'un rendez-vous"),
    alert_days: z.array(z.union([z.literal(0), z.literal(1), z.literal(3), z.literal(7)])).max(4).optional()
      .describe("Pour document et answer : jours d'avance des alertes. Par défaut 3, 1 et 0."),
    waiting: z.boolean().optional().describe("Pour answer : true si la personne attend la réponse, false si elle doit la donner"),
  }).refine((w) => w.date || (w.type === "task" && !w.time), "date manquante")
    .refine((w) => w.time || !(w.type === "reminder" || w.type === "focus"), "time manquant")
    .refine((w) => w.time || !w.end_time, "end_time demande time"),
])).min(1).max(80);

const answer = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], isError });

type Item = z.infer<typeof items>[number];
const pages = { event: "#/agenda", task: "#/taches", shopping: "#/courses", recipe: "#/repas", work: "#/travail" };

function when(item: Item) {
  if (!("date" in item) || !item.date) return "";
  const date = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
    .format(new Date(item.date));
  return `, ${date}${"time" in item && item.time ? ` à ${item.time}` : ""}`;
}

/** Prévient la personne, sur ses propres appareils, de ce que Claude vient d'ajouter pour elle. */
async function notify(user: string, added: Item[]) {
  const [member] = await must(admin.from("members").select("id").eq("user_id", user)) ?? [];
  if (!member) return;
  const devices = await must(
    admin.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("member_id", member.id),
  );
  if (!devices?.length) return;
  const kinds = new Set(added.map((i) => i.kind));
  const names = added.slice(0, 5).map((i) => i.title).join(", ");
  const message = {
    title: added.length === 1 ? "Ajouté depuis Claude" : `${added.length} ajouts depuis Claude`,
    body: added.length === 1 ? added[0].title + when(added[0]) : names + (added.length > 5 ? "…" : ""),
    url: kinds.size === 1 ? pages[added[0].kind] : "#/",
  };
  const keys = await vapidKeys();
  await dropGone(await Promise.all(
    devices.map(async (d) => ({ id: d.id, outcome: await send(d, message, keys) })),
  ));
}

/** Après la réponse à Claude : une notification lente ou en échec ne change rien à l'ajout. */
function afterwards(job: Promise<void>) {
  const { EdgeRuntime } = globalThis as { EdgeRuntime?: { waitUntil(job: Promise<void>): void } };
  const safe = job.catch((error) => console.error("Notification non envoyée", error));
  EdgeRuntime?.waitUntil(safe);
}

const handler = (user: string) =>
  createMcpHandler(() => {
    const server = new McpServer({ name: "mon-assistant", title: "Mon Assistant", version: "1.0.0" });
    server.registerTool("ajouter", {
      title: "Ajouter à Mon Assistant",
      description:
        "Ajoute des rendez-vous, des tâches, des articles de courses ou des recettes au tableau de bord familial « Mon Assistant », ou des éléments à l'espace de travail privé de la personne. " +
        "À utiliser quand la personne demande d'y ajouter ou d'y noter quelque chose. " +
        "Avec une recette, n'envoie pas ses ingrédients en articles de courses : la personne choisit ensuite dans " +
        "l'application ceux qui lui manquent. Un soir qui a déjà une recette garde la sienne. " +
        "Dates et heures sont celles de Paris. N'ajoute que ce qui a été demandé. " +
        "Cet outil ne permet ni de lire, ni de modifier, ni de supprimer ce qui s'y trouve.",
      inputSchema: z.object({ items }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async ({ items }) => {
      const { data, error } = await admin.rpc("add_from_claude", {
        person: user,
        items: items.map((i) => i.kind === "recipe" ? { ...i, ingredients: i.ingredients.join("\n") } : i),
      });
      if (!error) {
        afterwards(notify(user, items));
        return answer(data === 1 ? "C'est ajouté." : `${data} éléments ajoutés.`);
      }
      // 22023 : refus prévu, dont le texte aide à corriger. Le reste ne sort pas du serveur.
      if (error.code === "22023") {
        return answer(`${error.message}. Rien n'a été ajouté.`, true);
      }
      console.error("Ajout refusé", error.code);
      return answer("Mon Assistant n'a rien pu ajouter. Réessaie dans un instant.", true);
    });
    return server;
  });

/** La personne derrière un jeton remis à Claude par l'écran d'accord, ou `null`. */
async function caller(req: Request) {
  const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return null;
  // Interroge le service de connexion : un accès retiré cesse tout de suite.
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  const claims = JSON.parse(new TextDecoder().decode(
    Uint8Array.from(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)),
  ));
  return claims.client_id ? data.user.id : null;
}

Deno.serve(async (req) => {
  if (req.method === "GET" && new URL(req.url).pathname.endsWith("/oauth-protected-resource")) {
    return Response.json({
      resource: here,
      authorization_servers: [`${base}/auth/v1`],
      bearer_methods_supported: ["header"],
    });
  }
  const user = await caller(req);
  if (!user) {
    return Response.json({ error: "Connexion requise" }, {
      status: 401,
      headers: { "WWW-Authenticate": `Bearer resource_metadata="${metadata}"` },
    });
  }
  return await handler(user).fetch(req);
});
