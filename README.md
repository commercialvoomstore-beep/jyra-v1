# monjyra

Application React de gestion des tickets. Sans configuration Supabase, l'interface utilise des données fictives enregistrées uniquement dans le navigateur. Avec les deux variables ci-dessous, elle demande une connexion Supabase et charge les tickets réels selon les règles RLS.

## Démarrage

```sh
npm install
npm run dev
npm run build
```

Pour activer Supabase en local, copiez `.env.example` en `.env.local` et renseignez les deux valeurs publiques du projet. Redémarrez le serveur après modification.

## Déploiement Netlify

Dans **Site configuration → Environment variables**, ajouter :

- `VITE_SUPABASE_URL` : URL du projet Supabase.
- `VITE_SUPABASE_PUBLISHABLE_KEY` : clé publique « publishable » ou ancienne clé `anon`.

Ces valeurs sont visibles dans le navigateur. **Ne jamais utiliser une clé secrète ou `service_role`.** Redéployer ensuite le site (les variables Vite sont intégrées lors de la compilation). La commande de build est `npm run build` et le répertoire de publication est `dist`.

La migration et la création du premier profil administrateur sont décrites dans [`supabase/`](supabase/README.md). Un utilisateur sans profil actif ne peut pas lire les données. L'interface permet la connexion, l'attribution par un administrateur et le transfert d'un ticket par son responsable, la consultation, la modification du statut/de la priorité et les notes internes selon les droits des migrations. La migration de visibilité `20261222000000_restrict_collaborator_tickets.sql` est indispensable pour limiter les collaborateurs aux tickets qui leur sont actuellement attribués ; elle doit être testée et appliquée avant utilisation. La liste est chargée au démarrage et après une action ; elle ne se met pas encore à jour en temps réel.

**Fonctions non encore disponibles :** envoi des e-mails Outlook, pièces jointes, notifications par e-mail, réinitialisation de mot de passe depuis l'interface et création des utilisateurs. La réception Outlook nécessite une configuration serveur séparée. L'intégration Supabase doit être vérifiée sur un projet configuré avant utilisation réelle.

Un prototype d’import Outlook pour neuf boîtes distinctes est décrit dans [`supabase/GRAPH_SETUP.md`](supabase/GRAPH_SETUP.md). Il doit être configuré et testé avant activation ; l’envoi de réponses et les pièces jointes ne sont pas encore pris en charge.

Les tests unitaires des contrôles Graph s’exécutent avec `node --test tests/graph-helpers.test.mjs`.

## Notifications d'attribution

La cloche affiche les dernières attributions encore en cours destinées à l'utilisateur connecté, à partir de l'historique existant. Les attributions effectuées par l'utilisateur lui-même ne déclenchent pas d'alerte. Les données se rafraîchissent environ toutes les 60 secondes lorsque l'onglet est visible, ainsi qu'au retour sur l'onglet ; une erreur de rafraîchissement est signalée. Les notifications lues sont mémorisées dans le navigateur de l'utilisateur, pas synchronisées entre appareils. Un lien « Mes tickets » permet aussi d'accéder directement aux tickets attribués.

Aucun e-mail ni notification système n'est envoyé : un utilisateur doit ouvrir l'application pour voir les alertes. Les notifications de réponse client et autres événements ne sont pas encore implémentées. Tester avec deux comptes Supabase distincts avant utilisation ; aucune nouvelle migration n'est nécessaire pour cette fonctionnalité. Les tests unitaires s'exécutent avec `node --test tests/*.test.mjs`.

Les indicateurs collaborateurs comptent uniquement les tickets actuellement attribués : un ticket transféré disparaît de la vue de son ancien responsable. « En cours » et « En attente du client » correspondent aux statuts exacts ; le total inclut également tous les autres statuts.

La migration `20261223000000_collaborator_ticket_transfers.sql` permet au responsable de transférer son ticket à un autre utilisateur actif. La chronologie indique qui a effectué l’attribution, l’ancien et le nouveau responsable et la date. Le collaborateur qui transfère perd l’accès au ticket ; son nouveau responsable et les administrateurs conservent accès à son historique. La migration doit être appliquée et testée après celle de restriction des tickets.
