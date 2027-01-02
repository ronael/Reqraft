# Confidentialité

Requigami est conçu pour rester local et respectueux de la vie privée.

## Données utilisateur

- Aucun prompt n'est conservé par défaut.
- Aucune télémétrie n'est envoyée par défaut (`telemetry: false`).
- Les clés API sont lues depuis les variables d'environnement ou le stockage sécurisé du système, et ne sont jamais écrites dans `config.json` ni dans les logs.
- Le presse-papiers est lu et écrit uniquement lorsque vous le demandez explicitement.

## Trace des requêtes

L'onglet « Coûts » des Réglages dit ce que vos requêtes ont coûté. Pour cela, Requigami ajoute une ligne à un fichier de votre ordinateur après chaque requête envoyée à un provider, par l'application comme par `rp`. La ligne contient la date et l'heure, l'origine (application ou terminal), le provider, le modèle, le profil, le niveau, la durée, le nombre de tokens, le coût estimé et l'issue : réussie, échouée ou interrompue.

Elle ne contient jamais votre texte, le résultat, un message d'erreur, une clé ni l'adresse d'un serveur. Elle n'est envoyée nulle part.

Il y a un fichier par mois, `usage/AAAA-MM.jsonl`, dans le dossier de `config.json`, lisible par vous seul. Les fichiers restent jusqu'à ce que vous les effaciez :

- « Ne pas garder », dans Réglages › Coûts, arrête la trace, dans le terminal aussi ; `rp config set usageLog false` fait la même chose. La configuration d'un projet ne peut pas changer ce choix ;
- « Tout effacer », au même endroit, supprime les fichiers de tous les mois.

Le coût est une estimation : Requigami multiplie les tokens annoncés par le provider par ses prix publics, relevés à la date que l'onglet affiche. Il ne demande rien à votre compte. L'essai de connexion de `rp init`, une requête de quelques tokens, n'entre pas dans la trace.

## Détection des secrets

Avant chaque envoi à un provider, Requigami analyse localement le texte pour détecter :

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
