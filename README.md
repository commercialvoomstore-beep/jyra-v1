# monjyra

Application de gestion de tickets construite avec React et Vite, Supabase Auth, PostgreSQL/RLS et Storage. La réception des e-mails est assurée séparément par Microsoft Graph et une fonction Supabase Edge. L'application peut être publiée sur Netlify.

Sans configuration Supabase, monjyra fonctionne en **mode démonstration** avec des données fictives enregistrées dans le navigateur. Avec les variables publiques ci-dessous, l'utilisateur se connecte et l'application accède aux données du projet configuré.

## Démarrage local

Prérequis : Node.js et npm.

```sh
npm ci
npm run dev
```

Pour utiliser un projet Supabase, copier `.env.example` vers `.env.local`, puis renseigner :

- `VITE_SUPABASE_URL` : URL du projet Supabase ;
- `VITE_SUPABASE_PUBLISHABLE_KEY` : clé publique « publishable » ou ancienne clé `anon`.

Redémarrer Vite après modification de ces variables. Si les deux sont absentes, l'application utilise le mode démonstration ; une configuration partielle affiche une erreur. **Ne jamais mettre de clé secrète ni de clé `service_role` dans les variables Vite, le navigateur ou le dépôt.**

Pour vérifier le projet :

```sh
npm run build
node --test tests/*.test.mjs
```

Les tests comprennent des scénarios SQL isolés avec PGlite et des tests de présentation avec JSDOM. Ils ne remplacent pas les tests d'intégration sur Supabase, Storage, Microsoft Graph ou un navigateur réel.

## Fonctionnement des tickets

- Les administrateurs actifs disposent d'une vue globale et peuvent attribuer un ticket à un utilisateur actif, y compris à un administrateur. Un collaborateur voit uniquement les tickets dont il est **actuellement responsable** ; ses indicateurs sont personnels et incluent tous les statuts.
- La liste des tickets est filtrable et défilable. La fiche affiche la conversation, les informations, les documents internes et l'historique d'activité.
- Les **réponses internes** sont enregistrées comme notes dans le ticket et affichées séparément de l'historique. Elles sont visibles dans monjyra uniquement : aucun e-mail n'est envoyé au client. Un brouillon non enregistré reste en mémoire par ticket pendant la session et peut être perdu à la fermeture de l'application.
- Un ticket fermé est en lecture seule jusqu'à sa réouverture par un administrateur actif ou son responsable actuel. Les documents existants restent consultables. Le bouton de fermeture ne vérifie pas que toutes les informations métier ont été renseignées : cette décision revient à l'utilisateur.
- Avec le correctif serveur de fermeture approprié, un nouvel e-mail reçu sur un ticket fermé est conservé sans le rouvrir automatiquement. Il n'existe pas encore de notification spécifique pour ce cas.

**La sécurité ne dépend pas uniquement de l'interface.** Les restrictions de lecture, d'attribution et de modification doivent aussi être en place côté base et Storage. Leur état doit être vérifié sur chaque projet cible, notamment avec des appels directs à l'API.

## Documents internes

Les utilisateurs autorisés peuvent ajouter et télécharger des documents dans le bucket privé `ticket-documents`. Ils ne sont pas envoyés par e-mail ni partagés avec le client. L'accès est prévu pour les administrateurs actifs et le responsable actuel du ticket ; il dépend des règles Storage effectivement installées.

Aucune limite spécifique de taille n'est fixée par l'application ou par le bucket dans la migration : les limites globales du projet et du forfait Supabase s'appliquent. Les fichiers volumineux peuvent échouer ; le transfert actuel n'est pas reprenable. Aucun antivirus n'est fourni. Les noms de fichiers sont simplifiés.

**Les pièces jointes reçues par e-mail ne sont pas automatiquement importées** par cette fonctionnalité, y compris pour les anciens messages. L'ajout manuel d'un document dans monjyra est distinct de la réception Graph. Voir [Documents internes](supabase/INTERNAL_TICKET_DOCUMENTS.md) pour les prérequis et limites ; vérifier l'état réel du projet, certains passages de cette documentation ayant été écrits avant les opérations manuelles de production.

## Réception des e-mails et affichage

La synchronisation Graph est prévue pour plusieurs boîtes distinctes et nécessite une configuration Microsoft, des secrets serveur, des migrations et une planification séparées. Les intervalles d'import et l'état des curseurs sont propres à la configuration du projet. Voir [Configuration Graph](supabase/GRAPH_SETUP.md).

L'import normal conserve le texte brut des messages. Un rendu enrichi optionnel est préparé pour les **nouveaux messages** si sa migration et la fonction Edge correspondante ont été installées et que `GRAPH_RICH_BODY_ENABLED=true` côté serveur. Il n'est pas activé par défaut. En cas d'indisponibilité ou de limite atteinte, le texte brut reste utilisé. La présentation filtrée conserve notamment les paragraphes, listes et tableaux, mais bloque les images, liens actifs et styles afin de limiter les risques. Elle ne reproduit donc pas toujours l'apparence originale. Voir [Présentation des e-mails entrants](supabase/RICH_MESSAGES_SETUP.md).

Les anciens messages déjà importés en texte brut ne retrouvent pas automatiquement leur mise en page ou leurs pièces jointes. Aucun import historique n'est lancé par l'application, les migrations de fermeture ou le rendu enrichi. Un prototype séparé est documenté dans [Récupération historique](supabase/HISTORICAL_BACKFILL.md) ; ne pas le lancer sans décision explicite.

L'envoi de réponses par e-mail n'est pas utilisé dans le parcours de ticket actuel. Une ancienne fonction expérimentale `graph-reply` existe dans le dépôt : la suppression de son formulaire ne la désactive pas côté serveur. Conserver `GRAPH_REPLY_ENABLED=false` et ne pas l'activer sans nouvelle décision, revue et tests. Voir [Réponses Graph](supabase/GRAPH_REPLY_SETUP.md).

## Notifications

La cloche affiche les attributions encore en cours destinées à l'utilisateur connecté, sauf celles qu'il a effectuées lui-même. Les données sont rafraîchies environ toutes les 60 secondes lorsque l'onglet est visible et au retour sur l'onglet. Les notifications lues sont mémorisées dans le navigateur, sans synchronisation entre appareils. Aucun e-mail ni notification système n'est envoyé ; les notifications de réponse client ne sont pas encore disponibles.

## Déploiement et migrations

Pour Netlify, configurer les deux variables `VITE_SUPABASE_*` publiques dans **Site configuration → Environment variables**, puis lancer un nouveau déploiement : Vite intègre ces valeurs au moment de la compilation. Commande : `npm run build` ; répertoire de publication : `dist`.

Les migrations sont dans [`supabase/migrations/`](supabase/migrations/). Elles ne sont pas appliquées automatiquement par le build de l'interface. En particulier :

- `20261222000000_restrict_collaborator_tickets.sql` prépare les restrictions de lecture côté serveur ; `20261224000000_admin_only_ticket_assignments.sql` réserve les attributions aux administrateurs. La migration `20261223000000_collaborator_ticket_transfers.sql` est historique et sa règle de transfert est remplacée par la suivante.
- `20261228000000_internal_ticket_documents.sql` prépare le bucket privé et ses règles. Les règles permissives Storage existantes peuvent s'additionner : les examiner avant utilisation.
- `20261229000000_ticket_closure_lock.sql` prépare la fermeture et la réouverture. Une **correction ciblée équivalente a été exécutée manuellement dans le projet de production `jyra`** ; cette exécution ne met pas nécessairement à jour le suivi des migrations. Ne pas relancer aveuglément cette migration ni [`PRODUCTION_CLOSURE_PATCH.sql`](supabase/PRODUCTION_CLOSURE_PATCH.sql) : réconcilier d'abord le schéma réel et son historique. La correction cible la version Graph présente au moment de l'intervention.
- `20261230000000_graph_rich_messages.sql` prépare le stockage des corps HTML. Son application et l'activation de Graph doivent être vérifiées séparément ; ne pas supposer qu'elles ont eu lieu.

Avant toute intervention sur une base existante : identifier le bon projet, vérifier une sauvegarde, les migrations et les fonctions réellement installées, et tester les droits et les parcours sur un environnement isolé. Les scripts peuvent remplacer des fonctions ou des politiques existantes ; ne pas les exécuter aveuglément, ni supprimer de tickets ou de messages pour contourner un problème.

Documentation technique : [fondations Supabase](supabase/README.md), [fermeture des tickets](supabase/TICKET_CLOSURE_SETUP.md), [documents internes](supabase/INTERNAL_TICKET_DOCUMENTS.md) et [rendu enrichi](supabase/RICH_MESSAGES_SETUP.md). Certains guides décrivent un état antérieur ou un prototype : toujours vérifier le code et l'état de déploiement du projet cible.
