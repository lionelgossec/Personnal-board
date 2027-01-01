# Mon Assistant

Tableau de bord familial : l'essentiel de la journée au même endroit, partagé entre les membres du foyer.

> **État : lots 1, 2 et 3 en service.**

## Ce que fera l'application

- Afficher sur un seul écran les tâches, les courses, les rendez-vous et le repas du soir.
- Partager les listes et les tâches entre plusieurs appareils.
- Suivre ce qui revient à la maison (entretien, piscine, jardin, travaux, équipements) et la météo.
- Tenir un espace de travail privé, avec alertes avant chaque date à tenir.
- Garder la liste de courses lisible sans réseau.
- Ajouter un élément à la voix : l'assistant propose, l'utilisateur valide.

## Feuille de route

| Lot | Contenu | État |
| --- | --- | --- |
| 1 | Comptes, sécurité, sauvegarde, accueil, courses, tâches, notifications | En service |
| 2 | Agenda simple, repas et recettes, assistant vocal | En service, dictée depuis Claude en essai |
| 3 | Météo et maison | En service |
| Ajout rapide | Deux icônes sur l'écran d'accueil, pour écrire ou parler | En cours de mise en service |
| Travail | Espace de travail privé : rendez-vous, concentration, documents à rendre, réponses, alertes | En service |
| 4 | Espaces personnels, Google Agenda | À venir |
| 5 | Idées de repas et de menus par IA | À venir |

Chaque lot doit être utilisable seul avant de passer au suivant.

## Technique

- **Interface** : application web installable (PWA) sur téléphone, tablette et ordinateur
- **Hébergement** : GitHub Pages
- **Comptes et données** : Supabase
- **Météo** : [Open-Meteo](https://open-meteo.com/), appelé depuis l'application
- **IA** : API OpenAI, appelée uniquement côté serveur

Les choix et leurs raisons sont dans le [journal de décisions](docs/decisions.md).

## Développer

```sh
npm install
npm test            # règles d'accès (Postgres local requis) et calculs
npm run test:e2e    # parcours complet dans un navigateur (Playwright requis)
npm run dev
```

- `src/` : l'application (React, TypeScript, Vite)
- `supabase/migrations/` : tables, règles d'accès, rappels, corbeille, restauration
- `supabase/functions/` : invitations, notifications, export chiffré, assistant vocal, connecteur pour Claude
- `docs/sauvegarde.yml` : automatisation à placer dans le dépôt privé de sauvegarde

## Sécurité et vie privée

Ce dépôt est public. Il ne doit jamais contenir :

- de donnée personnelle ou familiale, même dans un exemple ou une capture d'écran ;
- de mot de passe, de clé d'API ou de clé de chiffrement ;
- de sauvegarde, même chiffrée.

L'accès aux données est contrôlé par la base elle-même, pas seulement par l'interface.

L'assistant vocal n'envoie à OpenAI que l'enregistrement dicté et la date du jour, jamais les données du foyer. Pour écrire une recette, seuls partent les noms des repas choisis et le nombre de personnes. Il propose, la personne valide. Il s'arrête à 5 $ par mois.

Le connecteur pour Claude (`supabase/functions/claude/`) ajoute des rendez-vous, des tâches, des courses, des recettes et des éléments de travail. Il ne peut rien lire, et chacun l'autorise puis le retire depuis l'application.
