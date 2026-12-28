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
| 2026-12-27 | Un seul repas par jour, le soir, avec une recette ou un texte libre | Rapide à remplir au téléphone | Le midi pourra être ajouté sans perdre de données |
| 2026-12-27 | Ingrédients saisis un par ligne (« 400 g pâtes »), additionnés par article et unité | Pas de formulaire à plusieurs champs | « 2 œufs » et « 200 g œufs » restent deux lignes |
| 2026-12-27 | Rappel de rendez-vous : une heure avant, ou la veille à 18 h ; 8 h pour une journée entière | Réutilise les notifications du lot 1 | Aucun rappel si le rendez-vous est saisi après l'heure du rappel |
| 2026-12-27 | L'accès Foyer ajoute des rendez-vous, sans toucher aux menus ni aux recettes | Même règle que pour les courses et les tâches | Contrôlé par la base |
| 2026-12-27 | L'assistant ne reçoit aucune donnée du foyer, pas même les prénoms | Données de santé jamais envoyées à OpenAI | L'application retrouve elle-même la personne à partir du prénom dicté |
| 2026-12-27 | Plafond de 5 $ tenu dans la base, avec réserve avant chaque appel | Tient même avec des demandes simultanées | Un appel sans réponse compte au prix maximal (0,03 $) ; un refus d'OpenAI ne compte pas |
| 2026-12-28 | Claude ajoute, sans jamais lire : son jeton est traité par la base comme celui d'un inconnu | Le jeton désigne un membre du foyer et ouvrirait sinon toutes les listes | Seule la fonction `claude` écrit, par `add_from_claude` |
| 2026-12-28 | L'écran d'accord n'accepte que les adresses de Claude | L'enregistrement automatique des applications est ouvert à tous | Un autre assistant demanderait un changement de code |
| 2026-12-28 | Une personne peut être dans le foyer sans compte | Attribuer un rendez-vous à quelqu'un qui n'utilise pas l'application | Ses rappels vont aux adultes, avec son prénom ; si elle est invitée plus tard sous le même prénom, elle garde ce qui lui est attribué |
| 2026-12-28 | Une activité de chaque semaine est une seule ligne, ses dates sont calculées | Changer un horaire se fait une seule fois | Modifier l'activité change aussi les semaines passées |
| 2026-12-28 | Dates des vacances officielles gardées dans la base, zone du foyer réglée dans la base | Les rappels en ont besoin sans dépendre d'un autre service | Dates à compléter chaque année (connues jusqu'au début de l'été 2028) ; le premier samedi compte comme vacances |
| 2026-12-28 | Recettes écrites d'abord par l'IA de la personne (Claude par défaut), l'IA intégrée en second choix | Chacun garde son IA, et le plafond sert surtout à la voix | Claude renvoie par le connecteur ; pour une autre IA, on colle sa réponse, dont la forme est fixée par le texte copié |
| 2026-12-28 | Une recette envoyée par Claude ne remplace jamais celle d'un soir qui en a déjà une | Le connecteur ajoute, il ne modifie pas | Un repas seulement écrit prend le nom de sa recette |
| 2026-12-28 | L'IA et le nombre de personnes ne sont pas dans la base | Simple préférence d'affichage | L'IA choisie est retenue par appareil ; par défaut, tout le foyer mange |
| 2026-12-28 | Une recette s'ouvre en lecture, page à part ; la modifier passe par un bouton | On l'ouvre surtout pour cuisiner | Une étape par ligne ; l'écran reste allumé si l'appareil le permet ; ce qui est coché n'est gardé que sur l'appareil, pour la journée |
| 2026-12-28 | Les ingrédients d'une recette ne vont aux courses qu'une fois cochés « je ne l'ai pas », rien n'étant coché d'avance | Beaucoup sont déjà au placard | Claude envoie les recettes seules ; la liste se choisit dans l'application |
| 2026-12-28 | Historique des recettes tiré des repas passés : un repas noté compte comme fait le lendemain | Rien à saisir en plus, déjà sauvegardé | Un repas pas fait se corrige dans la semaine passée ; l'application montre les 1000 derniers soirs |
| 2026-12-28 | Lot 3 : météo et maison, le module loisirs est retiré | Choix du responsable du foyer | Rien n'est prévu à la place |
| 2026-12-28 | Météo par Open-Meteo, demandée directement par l'appareil | Gratuit pour un usage privé, sans clé à garder | Seules les coordonnées de la commune partent, à deux décimales ; aucune garantie de service, donc les dernières prévisions restent affichées avec leur heure |
| 2026-12-28 | Les lieux de la météo sont dans la base, jamais dans le code | Le dépôt est public | Un nouveau foyer choisit son premier lieu dans l'application |
| 2026-12-28 | Maison : une seule sorte de fiche pour les cinq rubriques | Rapide à remplir au téléphone | L'état ne concerne que les travaux, la garantie que les équipements |
| 2026-12-28 | « C'est fait » compte la prochaine échéance à partir du jour même, pas de la date prévue | Un filtre nettoyé en retard repart pour une durée entière | L'annulation reste possible 10 minutes |
| 2026-12-28 | Une échéance de la maison s'affiche aussi dans les tâches le jour venu, et passe par les mêmes rappels | Un seul endroit à regarder | La fonction `push` n'a pas changé ; rappel à 8 h |
| 2026-12-28 | Un ajout depuis Claude envoie une notification à la personne connectée, sur ses appareils | Savoir que c'est bien arrivé sans ouvrir l'application | Envoyée après la réponse à Claude : un échec n'annule pas l'ajout |
| 2026-12-28 | Partout, la case coche et le texte ouvre ; aux courses et en cuisine, toute la ligne coche | Cocher sans le vouloir était l'erreur la plus facile | L'iPad partagé ouvre une tâche en lecture seule |
| 2026-12-28 | Ce qui se perd se rattrape : « Annuler » pendant 10 secondes, et confirmation avant d'abandonner une saisie | Un appui à côté effaçait tout | Un panneau sans saisie se ferme toujours d'un appui |
| 2026-12-28 | Les courses sont rangées par rayon, d'après une liste de mots dans le code | Suivre le magasin, sans saisie en plus ni appel à une IA | Un article inconnu va dans « Autres » ; rien n'est enregistré dans la base |
| 2026-12-28 | Le mode sombre suit le réglage de l'appareil | Pas de réglage de plus | Toute couleur passe par une variable, déclarée une fois par thème dans `src/styles.css` |
| 2026-12-28 | L'accueil du téléphone tient dans l'écran : le nombre de lignes s'adapte à la place | Tout voir d'un coup d'œil | Au moins un rendez-vous et une tâche restent, « Tout voir (n) » donne le total ; très petit écran ou texte très agrandi : la page défile encore |
| 2026-12-28 | Le code n'est pas découpé par page | Il est gardé sur l'appareil après la première visite | À revoir si l'application grossit nettement |
| 2026-12-28 | Maison a son onglet ; au téléphone, la barre montre cinq onglets et défile | Choix du responsable du foyer | Une flèche au bord dit qu'il y a une suite |
| 2026-12-28 | Une tâche se range dans Maison (et revient) par copie puis mise à la corbeille de l'original | Pas de changement de la base, et rien ne se perd si le réseau coupe | L'heure, « Important » et les rythmes par jour ou par semaine n'existent pas dans Maison ; l'original reste 30 jours dans la corbeille |
| 2026-12-28 | Un espace de travail privé, pour le seul responsable du foyer | Son choix ; l'onglet n'existe pas pour les autres | Garanti par la base, pas seulement par l'écran ; l'ouvrir aux autres adultes demanderait de changer les règles d'accès |
| 2026-12-28 | Le travail a sa table, sans lien avec l'agenda ni les tâches du foyer | Aucun risque de mélange ou de fuite | Rien n'apparaît dans l'agenda commun ; sur l'accueil du responsable, une seule ligne |
| 2026-12-28 | Un document à rendre ou une réponse prévient plusieurs fois, à 8 h | Voir venir une date limite | 7, 3, 1 ou 0 jours avant ; une alerte déjà passée à la saisie ne part pas |
| 2026-12-28 | Les propositions du travail viennent de règles simples, sans IA | Gratuit, prévisible, et rien ne sort de l'application | Un temps de concentration avant un document à rendre sous 7 jours, ou une relance ; un refus est retenu par appareil |
| 2026-12-28 | Dicté depuis l'onglet Travail, tout va au travail ; dicté depuis l'accueil, tout va au foyer | Rien de privé n'arrive chez les autres par erreur | Deux consignes séparées pour l'assistant ; le son dicté passe par OpenAI, l'écran le rappelle |
| 2026-12-28 | L'onglet Travail tient en trois tuiles : concentration, prochaines réunions, tâches et rendus | Retour d'usage du responsable du foyer | Plus d'onglets Aujourd'hui, À venir et Fait ; le terminé est replié en bas |
| 2026-12-28 | Le minuteur de concentration retient son heure de fin sur l'appareil | Fermer l'application ne l'arrête plus | Sans nom, juste l'heure et un identifiant ; aucune notification si l'application est fermée à la fin |
| 2026-12-28 | Les durées de concentration vont de 15 en 15 min, jusqu'à 2 h | Demande du responsable du foyer | Le volet d'Android fait de même jusqu'à 1 h, puis va d'heure en heure : le minuteur indique alors l'heure du dessus et de couper à la fin |
| 2026-12-28 | L'application n'active pas « Ne pas déranger » | Android ne le permet pas à un site, et une application relais a été refusée | Le minuteur rappelle les gestes à faire dans le volet du téléphone, avec la durée à choisir |
| 2026-12-28 | Sur téléphone, ajouter et parler restent fixés juste au-dessus des onglets, sur chaque page qui en a | Demande du responsable du foyer : à portée de pouce, sans défiler | Un seul composant (`Dock`), qui donne sa hauteur à la page ; écrans larges inchangés |
| 2026-12-28 | Chaque tuile de l'onglet Travail a son « + » | Demande du responsable du foyer | Il ouvre directement le bon type : concentration, réunion ou tâche |
| 2026-12-28 | Dans l'onglet Travail, écrire et parler tiennent dans une seule barre | Demande du responsable du foyer : les deux boutons côte à côte étaient étranges | Le texte ouvre la fiche déjà nommée, pour choisir le type et la date ; le micro est dans le champ |
| 2026-12-28 | Ajout rapide par deux raccourcis de l'icône, « Ajouter » et « Parler », à glisser sur l'écran d'accueil | Demande du responsable du foyer, sans application en plus | Android ne laisse pas un site créer un vrai widget ; il faut l'application installée par Chrome |
| 2026-12-28 | Écrit dans l'ajout rapide, on choisit soi-même où ranger ; dicté, l'assistant trie entre foyer et travail | Le texte écrit ne part jamais chez OpenAI | Seule exception à la règle « tout au foyer » ou « tout au travail » : chaque proposition dit son côté et en change d'un appui, rien n'est enregistré avant « Valider » |
| 2026-12-28 | Un champ de texte grandit avec ce qu'on y écrit, partout où l'on nomme quelque chose | Demande du responsable du foyer : relire toute la phrase | Composants `Line` et `Lines` (`src/ui/Field.tsx`) ; « Entrée » valide toujours |
| 2026-12-28 | Ce qu'on ajoute sans préciser pour qui est pour soi, à la main, à la voix ou depuis Claude | Demande du responsable du foyer | « Nous deux » se choisit d'un appui ; le filtre choisi dans Tâches l'emporte ; l'accès Foyer ajoute toujours pour « Nous deux » |
