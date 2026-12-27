# Journal de décisions

Le dépôt est public : aucune donnée personnelle ici.

| Date | Décision | Raison | Conséquence |
| --- | --- | --- | --- |
| 2026-12-23 | Supabase pour les comptes et les données | Gratuit, règles d'accès dans la base | Limite de 2 projets actifs par compte |
| 2026-12-23 | Entrée par code d'invitation, pas d'inscription libre | Un seul foyer ; un code se tape aussi dans l'application installée sur iPhone | Mot de passe oublié : retirer le membre puis l'inviter à nouveau |
| 2026-12-23 | L'accès Foyer coche et ajoute seulement, contrôlé par la base | iPad laissé à portée de tous | Pas de corbeille, de notification ni de réglage du foyer sur cet accès |
| 2026-12-23 | Une tâche répétée avance à la date suivante quand on la coche | Pas de copies qui s'accumulent | Un appui sur « Annuler » rétablit la date |
| 2026-12-23 | Rappel à l'heure de la tâche, sinon à 8 h | Une seule règle à retenir | Vérification toutes les 5 minutes |
| 2026-12-23 | Clé de sauvegarde créée sur l'appareil du responsable, jamais envoyée | Le serveur et GitHub ne peuvent que chiffrer | Clé perdue : anciennes sauvegardes illisibles |
| 2026-12-23 | Sauvegardes en « artefacts » GitHub de 30 jours, pas en fichiers du dépôt | Un fichier effacé resterait dans l'historique | Suppression effective, faite par GitHub |
| 2026-12-23 | Le dépôt de sauvegarde s'identifie par signature GitHub (OIDC) | Aucun mot de passe à stocker | Le nom du dépôt est inscrit dans la fonction `backup` |
