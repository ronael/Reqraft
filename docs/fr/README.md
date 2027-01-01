# Requigami

Transforme une demande brute en un prompt clair, fidèle et directement exploitable par un agent IA.

## Installation

```bash
npm install -g requigami
# ou, avec pnpm :
pnpm setup  # une seule fois si le dossier global n'est pas encore configuré
pnpm add -g requigami
```

Après `pnpm setup`, relancez le terminal avant l'installation globale.

L'interface interactive, ouverte par `rp` seul, a aussi besoin de
[Bun](https://bun.sh). Toutes les autres commandes, `rp "ma demande"` comprise,
ne demandent que Node.js 20 ou plus récent.

### Vous aviez Reqraft

Requigami s'appelait Reqraft jusqu'à la version 0.6.5. Retirez d'abord l'ancien
paquet : les deux fournissent `rp`, et npm refuse d'installer le second.

```bash
npm uninstall -g @reqraft/cli  # avec pnpm : pnpm remove -g @reqraft/cli
npm install -g requigami
```

Vos clés, vos profils et vos réglages restent lus. Pour l'app desktop aussi,
quittez et retirez Reqraft avant d'installer Requigami : les deux répondraient
aux mêmes raccourcis. macOS prend Requigami pour une nouvelle app et redemande
l'autorisation Accessibilité.

## Utilisation rapide

```bash
rp init
rp auth login openai  # si la clé choisie n'est pas déjà dans l'environnement
rp doctor
rp
```

Sous Windows, tapez `reprompt` partout où cette page écrit `rp`. PowerShell a déjà
sa propre commande `rp`, qui supprime des valeurs du registre. Pour un nom plus
court, `reprompt alias set rq` permet de taper `rq` dans le prochain PowerShell
ouvert. Les clés y passent par les variables d'environnement, `rp auth login`
étant réservé à macOS et Linux.

La dernière commande ouvre l'interface interactive. Pour une utilisation directe :

```bash
rp "ajoute un bouton pour exporter le rapport"
```

`rp init` configure le provider, le modèle et les préférences locales. Les clés
API ne sont jamais enregistrées dans `config.json` : Requigami utilise les
variables d'environnement comme `ANTHROPIC_API_KEY` ou `OPENAI_API_KEY`, ou le
stockage sécurisé via `rp auth login <provider>`.

`rp config setup` reste un alias de `rp init`. Utilisez `rp init --reset` ou
`rp config setup --reset` pour reprendre la configuration depuis les valeurs par
défaut.

Le presse-papiers peut servir d'entrée ou de sortie :

```bash
rp --clipboard
rp "ma demande" --copy
```

```bash
rp --profile frontend "améliore la card et fait qu'elle marche mobile"
```

## Dans Codex et Claude Code

Tapez votre demande dans Codex ou Claude Code, puis appuyez sur **Ctrl+G** :
Requigami s'ouvre dessus et la réécrit. Renvoyez le résultat avec **Ctrl+Y**, ou
quittez avec **Ctrl+C** en gardant votre brouillon. Il faut la version 0.7.0 ou
une plus récente. Activez-le une fois :

```bash
rp agents
```

Ça marche aussi depuis l'app desktop (Réglages › Agents IA), ou en collant une
consigne dans votre agent. Agents pris en charge, shells et dépannage :
[terminal-agents.md](terminal-agents.md).

## Profils

- `auto` — le modèle choisit le profil le plus adapté, dans le même appel
- `clean` — correction et clarification légère
- `code` — agents de développement
- `frontend` — implémentation frontend
- `web-design` — conception visuelle
- `debug` — débogage
- `review` — revue de code
- `writing` — rédaction générale
- `expert` — quelques mots deviennent un prompt complet

Les autres profils gardent la demande telle qu'elle est et l'écrivent mieux.
`expert` part d'une idée et écrit le prompt qu'un spécialiste donnerait à une
IA :

```bash
rp --profile expert "créer un site de café"
```

Ce prompt demande une veille sur le domaine, puis les questions auxquelles vous
seul pouvez répondre, chacune avec une recommandation, puis les bases de ce type
de projet : webdesign, SEO et sécurité pour un site, sensations et difficulté
pour un jeu. Une modification d'un logiciel existant reçoit ce qu'il faut lire
d'abord, les pièges habituels et la preuve attendue. Tout autre sujet, d'une
recette à une question juridique, reçoit les questions qui changent la réponse,
et des sources officielles quand elles comptent.

Rien n'est décidé à votre place : ce que vous n'avez pas dit devient une
question. `--level minimal` et `--level complete` donnent un prompt plus court
ou plus long, et `auto` ne choisit jamais ce profil.

## Providers

Anthropic, OpenAI, DeepSeek, Mistral et OpenAI Compatible.

```bash
export ANTHROPIC_API_KEY=...
rp "ma demande" --provider anthropic --model claude-haiku-4-5
```

## Confidentialité

Aucun prompt stocké par défaut, pas de télémétrie, détection locale des secrets. Le suivi des coûts, sur votre ordinateur, ne garde ni votre texte ni le résultat ; `rp config set usageLog false` l'arrête. Voir [docs/privacy.md](../privacy.md).

## Soutenir le projet

Requigami est gratuit. S'il vous aide, vous pouvez [m'offrir un café](https://buymeacoffee.com/ronael).
