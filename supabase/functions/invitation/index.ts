import { admin, HttpError, json, must, serve } from "../_shared/server.ts";

type Invitation = { display_name: string; role: "owner" | "adult" | "kiosk" };

serve(async (req) => {
  const { action, code, email, password } = await req.json();
  if (typeof code !== "string" || code.length > 40) throw new HttpError(400, "Code invalide");

  const invitation: Invitation | null = await must(admin.rpc("peek_invitation", { code }));
  if (!invitation) throw new HttpError(404, "Ce code est inconnu, déjà utilisé ou expiré");
  if (action === "peek") return json(invitation);
  if (action !== "accept") throw new HttpError(400, "Action inconnue");

  // L'iPad partagé n'a ni adresse ni mot de passe à retenir : le serveur les tire au sort,
  // l'appareil s'en sert une fois et garde sa session.
  const credentials = invitation.role === "kiosk"
    ? {
      email: `foyer-${crypto.randomUUID()}@foyer.example.com`,
      password: crypto.randomUUID() + crypto.randomUUID(),
    }
    : { email: String(email ?? "").trim(), password: String(password ?? "") };
  if (credentials.password.length < 10) {
    throw new HttpError(400, "Le mot de passe doit avoir au moins 10 caractères");
  }

  const { data, error } = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  if (error) {
    if (error.code === "email_exists") throw new HttpError(409, "Cette adresse a déjà un compte");
    if (error.code === "weak_password") throw new HttpError(400, "Ce mot de passe est trop facile à deviner");
    if (error.code === "validation_failed") throw new HttpError(400, "Cette adresse e-mail n'est pas valide");
    throw error;
  }
  const accepted = await admin.rpc("accept_invitation", { code, new_user_id: data.user.id });
  if (accepted.error) {
    // Code utilisé entre-temps par quelqu'un d'autre : pas de compte orphelin.
    await admin.auth.admin.deleteUser(data.user.id);
    throw new HttpError(409, "Ce code vient d'être utilisé");
  }
  return json(credentials);
});
