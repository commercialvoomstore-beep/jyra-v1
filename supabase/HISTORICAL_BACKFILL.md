# Récupération historique — prototype non déployé

Ce travail est en préparation : **ne pas appliquer en production ni lancer de récupération** avant validation sur un projet et une boîte de test isolés. Il ne concerne pas les pièces jointes ; elles restent à consulter dans Outlook. Aucun changement n'est exécuté par la présence des fichiers dans le dépôt.

## Fonctionnement prévu

Le mode explicite `historical-backfill` utilise sa propre table d'état et son propre curseur Graph, sans effacer ni modifier le curseur delta de réception normale. Il partage le bail de la boîte avec la synchronisation normale (une invocation concurrente peut renvoyer 409). L'intervalle historique est fermé au début et ouvert à la fin ; la fin ne doit pas dépasser la date de départ de la synchronisation normale. Chaque appel ne traite qu'une page, puis enregistre sa progression. Une erreur avant l'enregistrement de la page provoque sa reprise ; les messages déjà importés ou mis en revue ne sont pas réimportés.

La fonction SQL historique ne modifie pas le statut ni la date de mise à jour des tickets existants. Un message du même fil et du même expéditeur peut être rattaché au ticket existant ; un expéditeur différent ou une conversation ambiguë reste en revue. Les messages provenant d'une adresse surveillée sont ignorés comme dans la synchronisation actuelle. Les messages dans des dossiers autres que la boîte de réception ne sont pas traités. Un message plus ancien rattaché à un ticket existant peut modifier l'ordre d'affichage de sa conversation et le message présenté en premier ; vérifier cette conséquence en test. Les quatre messages déjà en revue pour Voomstore ne sont ni supprimés ni résolus par ce prototype.

La période à envisager pour Voomstore est `[2026-11-01 00:00 UTC, 2026-12-20 00:00 UTC)` ; la date de fin doit être confirmée à partir de l'état réel au moment de l'opération. Un état historique doit être initialisé explicitement après validation. Le prototype ne configure ni planificateur ni état de récupération automatiquement.

## Validation indispensable

1. Dans une base de test distincte ayant les migrations 17–20, tester la migration `20261225000000_graph_historical_backfill.sql`, les autorisations et la fonction SQL avec des données **fictives**, sans connecter de boîte de production.
2. Tester les bornes de période, le refus en dehors de l'intervalle, le dédoublonnage, la reprise après erreur, les messages en revue, les tickets nouveaux et existants et la conservation des statuts résolus et fermés. Contrôler les droits (aucun accès utilisateur aux états ou RPC réservés au service).
3. Tester la nouvelle version des deux fichiers `graph-sync` sur une boîte Microsoft Graph de test distincte : pagination et filtres Graph, curseur historique indépendant, synchronisation normale, exclusion mutuelle, reprise, expiration de bail et journaux sans secrets. La pagination peut évoluer si la boîte change pendant le parcours ; comparer les résultats à Outlook et prévoir une procédure de vérification avant toute utilisation réelle.
4. Tester la présentation des conversations et les quotas/délais Edge et Graph. Prendre une sauvegarde, définir la surveillance et la procédure de retour arrière, puis obtenir l'accord explicite avant toute opération en production.

Les tests locaux JavaScript ne démontrent ni la validité SQL sur Supabase ni l'interopérabilité avec Microsoft Graph. Ne pas envoyer de secrets dans les captures ou conversations.
