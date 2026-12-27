import { Encrypter } from "npm:age-encryption@0.4.0";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@6.3.1";
import { admin, HttpError, json, must, serve } from "../_shared/server.ts";

// Seule l'automatisation du dépôt privé de sauvegarde peut appeler cette fonction.
// GitHub signe son identité à chaque passage : aucun mot de passe à stocker.
const ISSUER = "https://token.actions.githubusercontent.com";
const REPOSITORY = Deno.env.get("BACKUP_REPOSITORY") ?? "lionelgossec/mon-assistant-sauvegardes";
const AUDIENCE = "mon-assistant-sauvegarde";
const jwks = createRemoteJWKSet(
  new URL(Deno.env.get("BACKUP_JWKS_URL") ?? `${ISSUER}/.well-known/jwks`),
);

async function checkCaller(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer: ISSUER, audience: AUDIENCE });
    if (payload.repository === REPOSITORY && payload.ref === "refs/heads/main") return;
  } catch (error) {
    console.error("Identité refusée", error);
  }
  throw new HttpError(403, "Refusé");
}

serve(async (req) => {
  await checkCaller(req);
  const { action } = await req.json();

  if (action === "confirm") {
    await must(admin.rpc("confirm_backup"));
    return json({ ok: true });
  }
  if (action !== "export") throw new HttpError(400, "Action inconnue");

  const backup: { public_key: string | null } | null = await must(admin.rpc("export_backup"));
  if (!backup?.public_key) {
    throw new HttpError(409, "Clé de sauvegarde absente : la créer dans Réglages > Sauvegarde");
  }
  const { public_key, ...content } = backup;
  const encrypter = new Encrypter();
  encrypter.addRecipient(public_key);
  const file = await encrypter.encrypt(JSON.stringify(content));
  return new Response(new Uint8Array(file), { headers: { "Content-Type": "application/octet-stream" } });
});
