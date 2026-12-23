import { createClient } from "npm:@supabase/supabase-js@2.121.0";

const url = Deno.env.get("SUPABASE_URL")!;
const newKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
const secretKey = (newKeys && JSON.parse(newKeys).default) ||
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

export const admin = createClient(url, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Client qui agit au nom de la personne connectée : les règles d'accès s'appliquent. */
export function asCaller(req: Request) {
  return createClient(url, req.headers.get("apikey") ?? "", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: cors });
}

/** Résultat d'un appel à la base, ou erreur 500 journalisée sans détail pour l'appelant. */
export async function must<T>(call: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await call;
  if (error) throw error;
  return data;
}

export function serve(handler: (req: Request) => Promise<Response>) {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    try {
      if (req.method !== "POST") throw new HttpError(405, "Méthode refusée");
      return await handler(req);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: "Erreur du serveur, réessaie dans un instant" }, 500);
    }
  });
}
