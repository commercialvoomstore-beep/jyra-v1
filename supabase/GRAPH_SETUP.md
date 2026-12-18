# Réception Outlook : neuf boîtes Microsoft 365

Cette intégration est un **prototype non déployé et non testé sur votre environnement**. Elle lit les boîtes de réception de neuf boîtes distinctes du même tenant. Chaque boîte possède son propre curseur et son propre verrou ; une erreur sur l'une ne bloque pas les autres. Les messages ne sont ni modifiés ni supprimés dans Outlook.

**Ne pas activer en production avant validation** : la migration et la fonction n'ont pas encore été testées avec Microsoft 365/Supabase. L'envoi des réponses, les notifications et l'import des pièces jointes ne sont pas implémentés. Lorsqu'un message indique des pièces jointes, un événement demande de les consulter dans Outlook ; aucun fichier n'est enregistré dans monjyra.

## Microsoft 365

1. Vérifier que les neuf adresses de `public.monitored_aliases` sont bien neuf boîtes de réception du même tenant Entra ID. L'adresse de la boîte surveillée devient l'adresse de réception du ticket, indépendamment des champs À/Cc du message.
2. Enregistrer une application serveur Entra ID et lui accorder, avec consentement administrateur, le droit d'application Graph `Mail.Read` pour la lecture. **Une autorisation d'application non restreinte peut donner accès à toutes les boîtes du tenant.** Configurer une restriction Exchange Online adaptée pour limiter l'accès aux neuf boîtes, et tester à la fois une boîte autorisée et une boîte non autorisée avant de lancer la synchronisation. Attention : des autorisations non restreintes coexistantes peuvent continuer d'accorder un accès plus large ; vérifier les permissions effectives.
3. Noter les identifiants de l'application et du tenant ; créer un secret client conservé uniquement dans le coffre Supabase. Aucun compte Outlook personnel des collaborateurs n'est nécessaire. Aucun droit `Mail.Send` n'est nécessaire pour ce prototype de lecture ; l'envoi depuis chaque boîte sera traité séparément.

## Supabase et planification

1. Sur un projet de test, appliquer les migrations dans l'ordre : `20261217000000_ticket_foundations.sql`, `20261218000000_graph_inbound.sql`, `20261219000000_graph_multiple_mailboxes.sql`, puis `20261220000000_graph_new_messages_only.sql`. La migration multi-boîtes prépare des états distincts ; la dernière impose une date de départ explicite par boîte et désactive l'ancienne prise de bail. Si les premières migrations sont déjà appliquées, ne pas les réexécuter ; appliquer uniquement celles qui manquent. L'ancien prototype n'ayant pas été activé, aucune reprise automatique de ses anciens états ou tickets n'est prévue.
2. Déployer la fonction Supabase Edge `graph-sync`. `supabase/config.toml` désactive la vérification JWT de la passerelle pour cette fonction : elle vérifie elle-même un secret de planification. Choisir un secret long, aléatoire et unique ; ne pas l'exposer au navigateur ni à Netlify.
3. Configurer les secrets de la fonction : `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET` et `GRAPH_SYNC_SECRET`. `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` sont normalement fournis par Supabase à la fonction. Ne jamais mettre la clé de service ni les secrets dans des variables `VITE_`, le code ou les journaux.
4. Configurer un planificateur **côté serveur**, avec un appel `POST` par boîte et l'en-tête `Authorization: Bearer <GRAPH_SYNC_SECRET>`. Le corps JSON de chaque appel est par exemple :

   ```json
   {"mailbox":"contact@voomnettechnology.ci"}
   ```

   Reprendre les neuf adresses configurées dans `public.monitored_aliases`. Le planificateur conserve le secret dans son propre coffre ; ne pas appeler la fonction depuis le navigateur. Une adresse absente ou inactive est refusée par la base.
5. Chaque appel traite **une page Graph d'une boîte**. Si `has_more` vaut `true`, d'autres pages restent à traiter pour cette boîte ; programmer les appels suivants. Une exécution concurrente pour la même boîte renvoie 409 ; une erreur renvoie 500 et ne valide pas le curseur de la page. Surveiller les échecs et la progression de chaque boîte ; le prototype ne fournit pas encore d'interface de supervision ni de planificateur intégré.

## Date de départ et points de contrôle

- La migration ajoute une date de départ vide pour chaque boîte et ne lance rien. Tant que cette date n'est pas définie, la synchronisation de la boîte échoue sans importer de message. Après déploiement du nouveau code et validation des tests, un administrateur peut initialiser les dates une seule fois, au moment convenu, avec :

  ```sql
  update public.graph_mailbox_state
  set import_after = statement_timestamp()
  where import_after is null;
  ```

  Cette opération concerne toutes les boîtes encore sans date. Ne pas réinitialiser les dates : cela pourrait ignorer des messages. Les boîtes ajoutées ultérieurement nécessitent leur propre état et date de départ.
- La première synchronisation parcourt encore les messages existants pour établir son curseur Graph, mais seuls les messages dont `receivedDateTime` est égal ou postérieur à la date de départ de la boîte sont éligibles à l'import. Les anciens messages restent dans Outlook et ne créent pas de ticket. Les nouvelles pages peuvent prendre du temps à être parcourues ; surveiller les erreurs et la progression. Une date de réception absente ou invalide bloque la page au lieu de l'importer par défaut.
- La date retenue est celle de réception fournie par Graph, pas celle de déplacement dans la boîte de réception. Un ancien message déplacé après activation reste exclu ; un message non présent dans la boîte de réception au moment du parcours peut ne pas être récupéré.
- Le curseur n'avance qu'après traitement de toute la page. L'identifiant Graph immuable est dédoublonné *par boîte*, de même que les conversations : un message reçu dans deux boîtes peut créer deux tickets distincts. Le traitement reprend après échec ; une expiration de curseur exige une intervention. Ne pas supprimer l'état sans analyser les conséquences.
- Une réponse ayant la même conversation et le même expéditeur que le ticket est rattachée à celui-ci ; un ticket résolu/fermé est rouvert. Une conversation ambiguë ou un expéditeur différent est placé en revue dans `public.graph_mailbox_review` ; aucune interface de revue n'existe encore. Les messages envoyés par une des neuf adresses surveillées sont ignorés pour limiter les boucles : cela ignore aussi les demandes légitimes provenant de ces adresses.
- Tester sur des boîtes de test : chaque boîte et sa catégorie, les réponses, doublons, erreurs et reprises indépendantes, les messages de plusieurs expéditeurs, les pièces jointes, la protection des secrets et les droits effectifs Graph. Ne pas utiliser de données sensibles pour les premiers tests. Les scénarios complexes (transferts, groupes, plusieurs expéditeurs, changements d'adresse, e-mails classés hors de la boîte de réception) nécessitent une validation métier supplémentaire.
