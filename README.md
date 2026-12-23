# Mon Assistant

Tableau de bord familial : l'essentiel de la journée au même endroit, partagé entre les membres du foyer.

> **État : en préparation.** Le besoin est cadré et les maquettes sont prêtes. Le code de l'application n'est pas encore commencé.

## Ce que fera l'application

- Afficher sur un seul écran les tâches, les courses, les rendez-vous et le repas du soir.
- Partager les listes et les tâches entre plusieurs appareils.
- Garder la liste de courses lisible sans réseau.
- Ajouter un élément à la voix : l'assistant propose, l'utilisateur valide.

## Feuille de route

| Lot | Contenu | État |
| --- | --- | --- |
| 1 | Comptes, sécurité, sauvegarde, accueil, courses, tâches, notifications | À venir |
| 2 | Agenda simple, repas et recettes, assistant vocal | À venir |
| 3 | Modules météo, maison et loisirs | À venir |
| 4 | Espaces personnels, Google Agenda | À venir |
| 5 | Idées de repas et de menus par IA | À venir |

Chaque lot doit être utilisable seul avant de passer au suivant.

## Technique envisagée

- **Interface** : application web installable (PWA) sur téléphone, tablette et ordinateur
- **Hébergement** : GitHub Pages
- **Comptes et données** : Supabase (à confirmer)
- **IA** : API OpenAI, appelée uniquement côté serveur

Les instructions d'installation seront ajoutées avec le premier code.

## Sécurité et vie privée

Ce dépôt est public. Il ne doit jamais contenir :

- de donnée personnelle ou familiale, même dans un exemple ou une capture d'écran ;
- de mot de passe, de clé d'API ou de clé de chiffrement ;
- de sauvegarde, même chiffrée.

L'accès aux données sera contrôlé par la base elle-même, pas seulement par l'interface. Aucune donnée réelle ne sera saisie avant la réussite des tests d'isolation entre comptes et de restauration.
