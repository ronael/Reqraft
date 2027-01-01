# Requigami dans Codex et Claude Code

Tapez votre demande dans Codex, Claude Code ou un autre agent du terminal comme
elle vient, appuyez sur sa touche d'éditeur (**Ctrl+G** dans la plupart), et
Requigami s'ouvre dessus et la réécrit. Changez de profil, de niveau ou de
modèle, regardez le diff, puis renvoyez le résultat avec **Ctrl+Y**, ou quittez
avec **Ctrl+C** pour retrouver votre brouillon intact.

## Comment ça marche

Codex, Claude Code et les agents listés plus bas savent confier le brouillon en
cours à un éditeur externe.
Ils l'écrivent dans un fichier, lancent le programme nommé par `VISUAL` (ou
`EDITOR`), attendent qu'il se termine, puis remettent le contenu du fichier
dans leur zone de saisie.

Requigami joue cet éditeur. `rp edit <fichier>` lit le brouillon, le réécrit
avec votre fournisseur, votre profil et votre niveau habituels, et n'écrit le
résultat que si vous le gardez. Une réécriture annulée ou ratée laisse le
fichier tel quel : l'agent vous rend votre brouillon, sans message d'erreur.

Pour qu'un agent passe par `rp edit`, Requigami ajoute une ligne par agent au
fichier de démarrage de votre shell. Cette ligne règle `VISUAL` pour cet agent
seulement : `git commit` et tous les autres outils gardent votre éditeur. Si
l'agent lance lui-même une commande qui ouvre un éditeur, comme `git commit`
sans `-m`, `rp edit` confie ce fichier à votre `EDITOR` sans y toucher : il ne
réécrit que les brouillons de l'agent, fichiers Markdown ou texte hors d'un
dossier `.git`.

```sh
# >>> requigami agents >>>
function codex { VISUAL="rp edit" command codex "$@"; }
function claude { VISUAL="rp edit" command claude "$@"; }
# <<< requigami agents <<<
```

Rien ne part vers votre fournisseur avant Ctrl+G, et seulement le brouillon,
comme pour n'importe quelle réécriture `rp`. La détection des secrets
s'applique de la même façon.

## Relire dans l'app

Quand l'app Requigami est ouverte, Ctrl+G montre le brouillon dans la capsule
plutôt que dans le terminal : l'avant et l'après, le profil et le niveau, et un
résultat que vous pouvez retoucher. **Remplacer** le renvoie à l'agent et
ramène le terminal au premier plan. Votre brouillon reste tel quel si vous
fermez la capsule, si vous l'ouvrez pour autre chose ou si vous appuyez sur
Échap dans le terminal. Copier le résultat ne met pas fin à la relecture.

La relecture reste dans le terminal quand l'app est fermée, quand l'agent tourne
en SSH et quand vous donnez vous-même un profil ou un niveau à `rp edit`.

Réglages › Agents IA › Relecture choisit entre les deux.

## Relire dans le terminal

App fermée, `rp edit` ouvre l'interface complète de `rp` sur votre brouillon et
le réécrit aussitôt. Tout ce que `rp` propose y est : le profil (Ctrl+P), le
niveau (Ctrl+L) et le modèle (Ctrl+O), le diff (Ctrl+D) et l'explication
(Ctrl+E). Vous pouvez aussi retoucher le brouillon dans l'éditeur et le
réécrire avec Ctrl+G. **Ctrl+Y** renvoie le résultat à l'agent ; **Ctrl+C**
laisse votre brouillon tel quel.

Cette interface tourne sur Bun, comme `rp` seul. Sans Bun, `rp edit` montre une
relecture plus courte : Entrée garde la réécriture, `r` en relance une, Échap
rend votre brouillon.

## L'activer

Il faut l'outil en ligne de commande, `rp`, en version 0.7.0 ou plus récente :
une version plus ancienne rend votre brouillon tel quel. Si vous n'avez que l'app
desktop, lancez d'abord ceci :

```sh
npm install -g requigami
```

Un `rp` plus ancien vient de Reqraft, l'ancien nom de Requigami. Retirez-le
avant, avec `npm uninstall -g @reqraft/cli` : npm refuse d'installer les deux.

Choisissez ensuite la façon qui vous va.

- **Dans l'app desktop** : Réglages › Agents IA liste les agents trouvés sur
  votre ordinateur. **Activer** écrit la ligne ; **Copier la ligne** vous la
  laisse coller vous-même.
- **En ligne de commande** : `rp agents` montre la même liste et propose les
  mêmes choix. `rp init` pose la question à la fin de la configuration.
- **Laisser votre agent s'en charger** : **Copier pour votre agent** (dans
  l'app) ou le troisième choix de `rp agents` copie une courte consigne.
  Collez-la dans Codex ou Claude Code : l'agent installe `rp` s'il manque, puis
  lance `rp agents --enable --yes`.

Ouvrez ensuite un nouvel onglet de terminal : un shell ne lit son fichier de
démarrage qu'au lancement.

```sh
rp agents                 # liste les agents et propose quoi faire
rp agents --enable --yes  # active tous les agents installés, sans demander
rp agents --print         # affiche les lignes à coller soi-même
rp agents --prompt        # affiche la consigne pour votre agent
rp agents --disable       # retire les lignes de Requigami
```

## Agents pris en charge

| Agent | Commande | Raccourci | Remarque |
|---|---|---|---|
| Codex (OpenAI) | `codex` | Ctrl+G | |
| Claude Code (Anthropic) | `claude` | Ctrl+G | aussi Ctrl+X Ctrl+E |
| Gemini CLI (Google) | `gemini` | Ctrl+G | version 0.38 ou plus ; un éditeur choisi avec `/editor` passe avant |
| GitHub Copilot CLI | `copilot` | Ctrl+G | |
| opencode | `opencode` | Ctrl+X E | aussi `/editor` |
| Kimi Code | `kimi` | Ctrl+G | un éditeur choisi avec `/editor` passe avant |
| pi | `pi` | Ctrl+G | le réglage `externalEditor` passe avant |
| Mistral Vibe | `vibe` | Ctrl+G | |
| Aider | `aider` | Ctrl+X Ctrl+E | |
| Crush | `crush` | Ctrl+O | ne lit que `EDITOR`, que sa ligne règle à la place de `VISUAL` |
| Grok Build (xAI) | `grok` | Ctrl+G | en mode minimal ; dans l'interface complète, « Edit Prompt in External Editor » dans la palette |

Pas pris en charge, et affichés comme tels quand ils sont installés :

| Agent | Pourquoi |
|---|---|
| Qwen Code | il lance son éditeur comme un seul chemin, sans place pour `rp edit` |
| Cursor CLI, Amp | documentés, pas encore vérifiés dans leur code |
| goose, Kiro CLI | leur éditeur envoie un nouveau prompt au lieu de rendre le brouillon |

Vérifié le 25 novembre 2026 dans le code source de chaque agent, ou dans sa
documentation quand le code est fermé.

## Shells

Requigami écrit pour le shell nommé par `SHELL`, ou PowerShell sous Windows.
`rp agents --shell <nom>` en choisit un autre. Sous macOS et Linux, l'app
desktop demande à votre shell de connexion où sont ses fichiers, et écrit dans
le même. Sous Windows, elle écrit pour Windows PowerShell 5.1 : lancez
`rp agents` dans PowerShell 7 pour brancher celui-là.

| Shell | Fichier | Ligne pour Codex |
|---|---|---|
| zsh | `~/.zshrc`, ou celui de `ZDOTDIR` | `function codex { VISUAL="rp edit" command codex "$@"; }` |
| bash | `~/.bashrc` ; sous macOS, `~/.bash_profile` ou le profil que vous avez déjà, sauf s'il lit `~/.bashrc` | la même qu'en zsh |
| fish | `~/.config/fish/config.fish` | `function codex --wraps codex; VISUAL="rp edit" command codex $argv; end` |
| PowerShell | le profil du PowerShell qui lance `rp`, 5.1 (`Documents/WindowsPowerShell`) ou 7 (`Documents/PowerShell`) | une fonction `codex` qui règle `$env:VISUAL` le temps de l'appel, puis le rétablit |

Un alias à vous comme `alias codex="codex --yolo"` marche toujours en zsh et en
bash, et passe lui aussi par Requigami. Toute autre définition de la commande,
fonction ou alias vers un autre programme, reste telle que vous l'avez écrite :
Requigami donne sa ligne et n'ajoute rien. Pour brancher cet agent, réglez
`VISUAL` dans votre propre définition :

```sh
alias claude='VISUAL="rp edit" ~/.claude/local/claude'
```

## Quand ça ne marche pas

**« Cannot open external editor: set $VISUAL or $EDITOR before starting
Codex. »** Cet agent a été lancé depuis un shell qui n'a pas lu la nouvelle
ligne. Quittez-le, ouvrez un nouvel onglet de terminal (ou lancez
`source ~/.zshrc`), puis relancez-le. Avec tmux, les panneaux ouverts avant le
changement gardent leur ancien shell : ouvrez une nouvelle fenêtre.

**« editor exited with status 1 »** : `rp edit` n'a pas pu se lancer. Vérifiez
que `rp --version` marche dans ce terminal, puis lancez `rp doctor`.

**La réécriture a échoué** : l'interface dit pourquoi, et Ctrl+C rend votre
brouillon inchangé. Dans la relecture courte, la raison reste affichée jusqu'à
ce que vous appuyiez sur Entrée.

**« La commande est déjà définie ligne … »** : votre fichier de démarrage lui
donne un sens à lui, voir [Shells](#shells).

**« Un bloc de Requigami est abîmé dans … »** : une des deux marques qui entourent
les lignes de Requigami manque, ou le bloc s'y trouve deux fois. Requigami ne change
rien tant que le fichier n'a pas un bloc entier, ou aucun.

**Le retirer** : `rp agents --disable`, ou **Désactiver** dans Réglages ›
Agents IA, retire les lignes de Requigami et laisse le reste du fichier tel quel.
