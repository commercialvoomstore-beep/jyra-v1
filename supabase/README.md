# Fondations Supabase

La migration `migrations/20261217000000_ticket_foundations.sql` prépare les profils, les neuf alias, les tickets, les messages et l'historique. Les utilisateurs actifs lisent tous les tickets ; les écritures prévues passent par des fonctions SQL qui vérifient les droits. Un administrateur attribue les tickets ; un collaborateur peut prendre un ticket non attribué et modifier ou annoter les siens. Les notes internes ne déclenchent aucun envoi.

## Installation

1. Créer un projet Supabase et appliquer la migration depuis l'éditeur SQL ou via la CLI Supabase. Appliquer une seule fois sur une base neuve.
2. Créer manuellement le premier utilisateur dans Supabase Auth, puis créer son profil depuis l'éditeur SQL avec son identifiant réel :

```sql
insert into public.profiles (id, display_name, role)
values ('IDENTIFIANT_UUID_DE_L_UTILISATEUR', 'Administrateur', 'admin');
```

3. Créer les autres utilisateurs dans Auth et leurs profils correspondants. Un utilisateur Auth sans profil actif ne peut pas accéder aux données. Ne jamais placer une clé `service_role` dans le navigateur.

La gestion des comptes depuis l'interface n'est pas encore implémentée. La migration n'est pas automatiquement appliquée. L'interface utilise Supabase si les variables publiques documentées dans le README principal sont configurées ; sinon elle reste une démonstration locale. Outlook n'est pas encore connecté. Les pièces jointes, l'envoi et la réception de mails, les notifications, les transferts/libérations par un collaborateur, et les tests d'intégration restent à réaliser. La création initiale des tickets doit être effectuée par un futur service serveur privilégié et contrôlé, jamais directement par le navigateur.
