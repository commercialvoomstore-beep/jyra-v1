# Fondations Supabase

La migration initiale `migrations/20261217000000_ticket_foundations.sql` prépare les profils, catégories, tickets, messages et l'historique. **Elle autorise initialement tous les utilisateurs actifs à lire tous les tickets** : la migration ultérieure `20261222000000_restrict_collaborator_tickets.sql` est indispensable pour appliquer la confidentialité demandée. Après cette migration, seuls les administrateurs voient tous les tickets ; les collaborateurs ne lisent que ceux dont ils sont actuellement responsables. La migration `20261224000000_admin_only_ticket_assignments.sql` remplace la règle ultérieure de transfert et réserve les attributions aux administrateurs actifs. Les notes internes ne déclenchent aucun envoi.

## Installation

1. Créer un projet Supabase et appliquer la migration depuis l'éditeur SQL ou via la CLI Supabase. Appliquer une seule fois sur une base neuve.
2. Créer manuellement le premier utilisateur dans Supabase Auth, puis créer son profil depuis l'éditeur SQL avec son identifiant réel :

```sql
insert into public.profiles (id, display_name, role)
values ('IDENTIFIANT_UUID_DE_L_UTILISATEUR', 'Administrateur', 'admin');
```

3. Créer les autres utilisateurs dans Auth et leurs profils correspondants. Un utilisateur Auth sans profil actif ne peut pas accéder aux données. Ne jamais placer une clé `service_role` dans le navigateur.

La gestion des comptes depuis l'interface n'est pas encore implémentée. La migration n'est pas automatiquement appliquée. L'interface utilise Supabase si les variables publiques documentées dans le README principal sont configurées ; sinon elle reste une démonstration locale. Outlook n'est pas encore activé. Les pièces jointes, l'envoi de mails, les notifications, les transferts/libérations par un collaborateur et les tests d'intégration restent à réaliser. La réception préparée nécessite une configuration supplémentaire et ne doit pas être utilisée en production sans tests.

La préparation de la réception Outlook pour neuf boîtes est décrite dans [GRAPH_SETUP.md](GRAPH_SETUP.md). Elle nécessite des migrations supplémentaires, une configuration Microsoft et un planificateur ; elle n’est pas activée automatiquement et reste à tester.

## Droits et attributions

La migration `20261221000000_manage_profile_roles.sql` permet à un administrateur actif de changer le rôle des profils actifs existants. La fonction conserve un événement d'audit, sérialise les changements et refuse de rétrograder le dernier administrateur actif. Les administrateurs restent éligibles comme responsables de tickets. L'attribution utilise la fonction `assign_ticket` de la migration initiale. Tester les règles et appliquer la nouvelle migration avant de déployer l'interface correspondante ; la migration et les droits doivent être vérifiés sur un projet de test avant production. La création et l'invitation des comptes Auth ne sont pas incluses : un compte Auth et un profil actif restent nécessaires pour chaque personne. Aucun compte n'est créé par la migration.

## Visibilité restreinte des collaborateurs

La migration `20261222000000_restrict_collaborator_tickets.sql`, à appliquer après la migration initiale et les autres migrations déjà déployées, remplace les règles de lecture des tickets, messages et événements et réserve l'attribution aux administrateurs. Elle ne supprime aucune donnée. La visibilité et les indicateurs sont fondés sur le responsable **actuel** ; un ticket transféré disparaît de la liste et du total de l'ancien responsable. Les administrateurs conservent une vue globale et peuvent également recevoir des tickets.

**Avant le déploiement en production**, tester sur un projet de test avec un administrateur et deux collaborateurs : lecture directe via l'API d'un ticket non attribué ou d'un autre collaborateur et de ses messages/événements (aucune donnée), refus d'une attribution via RPC par un collaborateur, attribution et réattribution par un administrateur, accès et modification par le nouveau responsable, retrait de l'accès à l'ancien responsable, et continuité de la visibilité admin et de l'import serveur Graph. Tester aussi les notifications et les indicateurs. Ces scénarios RLS/RPC n'ont pas encore été exécutés sur Supabase. Appliquer la migration avant de considérer l'interface comme sécurisée ; masquer des éléments d'interface ne remplace pas les règles RLS.

## Attribution réservée aux administrateurs

La migration `20261224000000_admin_only_ticket_assignments.sql` remplace la fonction d'attribution et réserve l'attribution, la réattribution et la libération aux administrateurs actifs. Les collaborateurs ne peuvent pas transférer leurs tickets, y compris par appel direct à la fonction. L'historique existant est conservé et reste visible selon les règles de lecture du ticket. La migration précédente `20261223000000_collaborator_ticket_transfers.sql` est historique et doit être suivie de la nouvelle si les migrations sont appliquées dans l'ordre.

Avant production, tester avec un administrateur et deux collaborateurs sur un projet de test : refus d'attribution par un collaborateur, attribution et libération par un administrateur, conservation de l'historique, et règles RLS de visibilité. La migration n'a pas été appliquée ni testée sur un projet Supabase ; masquer le contrôle dans l'interface ne suffit pas à bloquer l'API. La migration de restriction de lecture `20261222000000_restrict_collaborator_tickets.sql` est distincte et reste nécessaire pour limiter les tickets visibles.
