# Réception Outlook : prototype en attente de refonte

> **Ne pas déployer ni activer ce prototype.** Il a été préparé sur l’hypothèse incorrecte d’une seule boîte. Les neuf adresses correspondent à des boîtes distinctes : l’import devra être repensé pour gérer un état de synchronisation et une identité d’envoi par boîte. Les indications suivantes décrivent uniquement le prototype initial et ne constituent pas une procédure adaptée à votre configuration.

Cette première intégration, **non déployée ni testée sur votre environnement**, importe des messages de la boîte de réception par Microsoft Graph. Elle ne modifie ni ne supprime les e-mails. Elle ne sait pas envoyer de réponse, télécharger de pièce jointe, notifier un responsable ou fournir des webhooks. Un ticket dont le message signale une pièce jointe contient un événement demandant de consulter Outlook ; la pièce jointe elle-même n'est pas importée. Ne pas considérer cette intégration comme complète pour la production avant les tests et la gestion des pièces jointes.

## Préparer Microsoft 365

1. Confirmer que les neuf adresses arrivent bien dans la boîte `contact@voomnettechnology.ci` et qu'elles restent visibles dans les destinataires `To` ou `Cc` fournis par Graph. **Tester chaque alias** : les messages en Cci, les listes et certaines configurations de redirection/réécriture peuvent masquer l'adresse d'origine. Dans ce cas, l'identification n'est pas garantie et ne doit pas être supposée correcte.
2. Dans Microsoft Entra ID, enregistrer une application côté serveur, noter son identifiant d'application et l'identifiant du locataire, puis créer un secret client conservé uniquement dans les secrets Supabase. Un administrateur Microsoft 365 doit accorder le consentement à la permission Microsoft Graph **Application `Mail.Read`**. Limiter l'application à la seule boîte prévue par les mécanismes de contrôle d'accès Exchange Online appropriés, puis vérifier cette restriction. Aucun compte Outlook personnel des collaborateurs n'est nécessaire.
3. L'envoi depuis les alias est une étape ultérieure : aucun droit `Mail.Send` n'est nécessaire pour cette première réception.

## Préparer Supabase

1. Appliquer **une fois** la nouvelle migration `migrations/20261218000000_graph_inbound.sql`, après la migration initiale déjà exécutée. Elle crée les tables d'état et les fonctions d'import ; elle ne remplace pas les tables existantes.
2. Déployer la fonction Supabase Edge `graph-sync` depuis ce dépôt avec la CLI Supabase. La configuration `supabase/config.toml` désactive la vérification JWT de la passerelle uniquement pour cette fonction : elle vérifie elle-même un secret de planification. Utiliser une chaîne aléatoire longue et unique pour ce secret, ne jamais la mettre dans le code, les variables `VITE_`, Netlify ou un navigateur.
3. Configurer les secrets de la fonction via les mécanismes de secrets Supabase :
   - `GRAPH_TENANT_ID` et `GRAPH_CLIENT_ID` : identifiants Entra ;
   - `GRAPH_CLIENT_SECRET` : secret de l'application Entra ;
   - `GRAPH_MAILBOX` : `contact@voomnettechnology.ci` ;
   - `GRAPH_SYNC_SECRET` : secret aléatoire servant à authentifier l'appel planifié.

   `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` sont normalement fournis automatiquement à l'exécution des Edge Functions par Supabase. La clé privilégiée reste exclusivement côté serveur.
4. Configurer un planificateur **côté serveur** capable d'envoyer périodiquement une requête `POST` à l'URL de la fonction avec l'en-tête `Authorization: Bearer <GRAPH_SYNC_SECRET>`. Conserver ce secret dans le coffre du planificateur. La fonction traite **une page Graph par appel** ; lorsque `has_more` vaut `true`, il reste des pages pour les prochains appels. Prévoir des alertes sur les réponses non réussies. Ne pas exposer cet appel au navigateur. Une exécution concurrente reçoit HTTP 409 ; un échec renvoie HTTP 500 et conserve le curseur précédent.

La première synchronisation parcourt le contenu existant du dossier **Boîte de réception**, pas seulement les nouveaux mails : vérifier et nettoyer la boîte, ou convenir d'une stratégie de reprise avant de l'activer. Les messages déjà importés sont dédoublonnés par identifiant Graph immuable ; le curseur n'avance qu'après le traitement réussi de la page. Une expiration de curseur Graph provoque une erreur et nécessite une intervention ; ne pas supprimer l'état sans comprendre les conséquences.

## Rattachement et contrôle

- Un message vers un alias surveillé crée un ticket. Une réponse ayant le même identifiant de conversation et le même expéditeur que le ticket est ajoutée à ce ticket ; un ticket résolu ou fermé est rouvert. Une réponse d'une autre personne, une conversation ambiguë ou plusieurs alias surveillés en destinataires est placée en revue dans `public.graph_import_review`, accessible uniquement côté serveur. Prévoir un contrôle manuel régulier de cette table : aucune interface de revue n'existe encore.
- Les messages sans alias reconnu et sans conversation connue sont ignorés ; les messages provenant d'un alias surveillé ne sont pas importés. Les notifications, règles anti-boucle complètes et expéditeurs à ignorer restent à développer.
- Vérifier avec une boîte de test : les neuf alias, une réponse à un ticket, les doublons et les échecs/reprises, les cas ambigus, la présence d'une pièce jointe, les droits Graph et l'absence de secrets dans les logs. Ne pas utiliser de données sensibles pendant les tests.
