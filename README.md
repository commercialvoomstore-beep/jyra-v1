# monjyra

Première interface de démonstration pour la gestion des tickets. Les données sont fictives et conservées uniquement dans le stockage local du navigateur. Aucun compte, e-mail, rôle ou droit d'accès réel n'est connecté ; ne pas utiliser avec des données sensibles ni en production.

## Démarrage

```sh
npm install
npm run dev
```

`npm run build` vérifie la compilation. Les étapes suivantes comprennent l'authentification et les règles RLS Supabase, la persistance serveur, puis l'intégration Microsoft Graph et les notifications. L'envoi depuis les alias doit être vérifié dans Microsoft 365.

Les premières fondations de données et de sécurité Supabase sont dans [`supabase/`](supabase/README.md). Elles ne sont pas encore reliées à l'interface de démonstration.
