# Confidentialité

Reqraft est conçu pour rester local et respectueux de la vie privée.

## Données utilisateur

- Aucun prompt n'est conservé par défaut.
- Aucune télémétrie n'est envoyée par défaut (`telemetry: false`).
- Les clés API sont lues depuis les variables d'environnement ou le stockage sécurisé du système, et ne sont jamais écrites dans `config.json` ni dans les logs.
- Le presse-papiers est lu et écrit uniquement lorsque vous le demandez explicitement.

## Détection des secrets

Avant chaque envoi à un provider, Reqraft analyse localement le texte pour détecter :

- les tokens GitHub (`ghp_...`, `gho_...`, `github_pat_...`, etc.) ;
- les clés API OpenAI (`sk-...`, `sk-proj-...`, `sk-svcacct-...`, `sk-admin-...`) ;
- les clés API Anthropic (`sk-ant-...`) ;
- les clés AWS : identifiants d'accès (`AKIA...`, et `ASIA...` pour les clés temporaires) et clés secrètes ;
- les tokens Slack (`xoxb-...`, `xoxp-...`, etc.) ;
- les clés Stripe de production (`sk_live_...`, `rk_live_...`) ;
- les clés API Google (`AIza...`) ;
- les JSON Web Tokens (`eyJ...`) ;
- les clés privées, du `-----BEGIN … PRIVATE KEY-----` à la ligne `-----END` qui le ferme, ou jusqu'à la fin du texte si elle manque ;
- les valeurs affectées à un nom qui se termine par le mot `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`, `PWD`, `API_KEY`, `ACCESS_KEY`, `SECRET_KEY`, `PRIVATE_KEY` ou `CLIENT_SECRET`, comme `DB_PASSWORD=…`, `apiKey: …` ou `refresh_token=…`, mais pas `max_tokens=…` ni le `PWD=…` que pose le shell. Une référence (`$TOKEN`, `process.env.API_KEY`), `null` ou un exemple à remplacer (`<votre-clé>`) n'est pas un secret. Après `:`, une valeur sans guillemets doit ressembler à un secret (8 caractères dont un chiffre ou un symbole, ou 16 caractères, sans la ponctuation qui termine la phrase), pour qu'une phrase comme « Password: see below » ne soit pas prise pour un mot de passe.

La détection repose sur des motifs connus : elle fait de son mieux, et un secret d'un format qu'elle ne connaît pas peut passer.

Si un secret est détecté, rien n'est envoyé :

- `rp "…"` s'arrête et propose `--redact-secrets` (chaque secret devient `[REDACTED]`, et une affectation garde son nom : `DB_PASSWORD="[REDACTED]"`) ou `--force` ;
- l'éditeur interactif (`rp` seul) refuse l'envoi tant que le secret reste dans le prompt, sauf s'il a été ouvert avec l'une de ces deux options ;
- l'application de bureau propose « Masquer et continuer », qui envoie le texte avec `[REDACTED]` à la place de chaque secret.

## Providers

Les appels se font directement aux API des providers via `fetch`. Aucun serveur intermédiaire n'est utilisé.
