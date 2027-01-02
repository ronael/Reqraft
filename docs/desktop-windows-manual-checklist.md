# Passe de test — desktop Windows

À dérouler sur une vraie session Windows avant une release desktop. Cette page
suffit à un agent (Claude Code, Codex…) ouvert dans le dépôt sur la machine
Windows : elle donne l'ordre, ce que les suites vérifient seules, et ce qui se
regarde à l'œil.

Windows reste **Alpha** tant que la passe entière, installateur compris, n'a pas
réussi sur une machine propre. Voir
[le statut des plateformes](desktop-platform-support.md) et la
[roadmap](roadmap.md).

## Avant de commencer

- La deuxième étape prend le clavier, la souris et le presse-papiers. Annoncer
  sa durée à la personne qui utilise la machine et attendre son accord, à chaque
  lancement.
- `%APPDATA%\rp` contient sa vraie configuration : ne pas y toucher. Les suites
  utilisent un profil temporaire, et aucune des clés API de la machine.
- Installer, mettre à niveau ou désinstaller remplace la version dont elle se
  sert : seulement avec son accord, ou dans une VM.
- Ne désactiver aucune protection de Windows, et ne pas activer le mode
  développeur, pour obtenir un résultat « réussi ».
- Le dépôt est public : ni nom de compte, ni chemin de profil, ni texte
  personnel dans un commit ou une PR.

## 1. Sans prendre l'écran

Une dizaine de minutes, pendant lesquelles la machine reste utilisable.

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm build:desktop
pnpm test
pnpm exec electron-builder --win nsis --publish never
```

Dans une session de l'application Claude pour Windows, installer avec
`pnpm install --frozen-lockfile --config.enableGlobalVirtualStore=false`.
L'application détourne vers un dossier à elle ce que ses sessions écrivent dans
`%LOCALAPPDATA%` et `%APPDATA%` : les liens vers les dépendances partagées n'y
mènent nulle part, et tout échoue ensuite sur un « Cannot find package ».

`pnpm test` compile au passage le programme qui tapera et cliquera à l'étape
suivante (`tests/windows/driver.cs`), et vérifie dans PowerShell qu'un alias
lance bien Requigami. La dernière commande produit l'installateur dans
`release/desktop/package/`. Le lint et les tests du terminal, qui demandent Bun,
sont joués sous Windows par la CI.

## 2. Avec le clavier et la souris

Cinq minutes en tout, sans toucher à la machine.

```powershell
pnpm test:windows
pnpm test:desktop:e2e
```

`pnpm test:windows` construit l'application telle qu'on l'installe, puis s'en
sert comme une personne :

- les cinq raccourcis, y compris gardés enfoncés ;
- une sélection réécrite et remise à sa place, avec accents, emoji et retours à
  la ligne, dans un champ standard, dans un champ lent, dans Edge, le Bloc-notes
  (puis annulée) et VS Code ;
- un message de page web dont l'emoji est une image, comme dans WhatsApp ou
  Slack ;
- le bon endroit quand le panneau est resté ouvert, quand l'application a deux
  fenêtres, quand la fenêtre a été réduite, et quand `Alt` est encore enfoncée ;
  un résultat copié quand la fenêtre a été fermée ou que le texte est en lecture
  seule ;
- le presse-papiers rendu tel quel (texte, texte mis en forme, image), et proposé
  quand rien n'est sélectionné ;
- une commande qui continue de tourner dans la console classique et dans Windows
  Terminal, où `Ctrl+C` l'arrêterait ;
- la saisie libre, la comparaison avec `Alt`, le panneau de la zone de
  notification, les Réglages et l'ouverture avec la session.

`pnpm test:desktop:e2e` mesure les fenêtres dans tous leurs états, et confie une
clé d'essai au chiffrement de Windows.

Pour rejouer un seul scénario : `pnpm test:windows -t "Notepad"`.

Un test ignoré n'est pas un test réussi : noter lesquels, et pourquoi (Bloc-notes
déjà ouvert, VS Code absent). Le presse-papiers est rendu à la fin, mais
l'historique `Win+V` garde les textes d'essai.

Ouvrir ensuite chaque image de `release/desktop/windows-report/` : texte net,
rien de coupé, un bord visible tout autour de la capsule et du panneau, rien de
la fenêtre du dessous lisible au travers. `durations.json` donne le temps entre
le raccourci et la capsule, puis entre `Entrée` et le texte collé. Au-delà d'une
seconde, l'attente se sent : le signaler.

## 3. À l'œil

- [ ] Zone de notification : l'icône est nette à l'échelle de l'écran, sur une
      barre claire et sur une barre sombre. Son clic ouvre le panneau à côté
      d'elle, y compris quand elle est rangée dans les icônes masquées ; son clic
      droit ouvre le menu.
- [ ] Onglet « Réglages », « Quand une fenêtre perd le focus » mis sur « La
      masquer » : le panneau ouvert par l'icône se ferme quand on clique de nouveau
      dessus.
- [ ] La capsule reste entière près des bords, sur chaque écran et à chaque
      échelle (100 %, 125 %, 150 %).
- [ ] Fenêtre Requigami, ouverte depuis le menu de l'icône : elle est dans la barre
      des tâches et dans `Alt+Tab`, et tout s'y lit à la plus petite taille comme
      en grand, à 100 % et à 150 %. Fermée, elle quitte la barre des tâches ;
      rouverte, elle a la même taille, le même texte et le même résultat.
- [ ] Portable en 1366 × 768 à 150 % : les Réglages et la configuration tiennent
      à l'écran, dernière ligne et boutons compris.
- [ ] Réglages réduits dans la barre des tâches, puis « Réglages… » dans le menu
      de l'icône : ils reviennent devant. Dans `Alt+Tab`, chaque fenêtre porte son
      nom.
- [ ] « Ouvrir dans une fenêtre », depuis le panneau : le texte et son résultat y
      passent. Si la fenêtre a déjà un texte, rien n'y est remplacé, et le panneau
      le dit.
- [ ] Interrompre une reformulation dans la fenêtre et dans le panneau : le texte
      déjà reçu reste.
- [ ] Word, Outlook, Teams ou Slack, s'ils sont installés : une sélection est
      réécrite et remise à sa place, et `Ctrl+Z` rend le texte de départ.
- [ ] `Ctrl+Alt+C` sur une sélection, puis `Échap` : ni le texte ni le
      presse-papiers n'ont changé.
- [ ] Les Réglages ouverts, puis les Réglages et le panneau : le résultat remplace
      la sélection de l'application, une seule fois.
- [ ] `Alt+Tab` vers une autre fenêtre juste après `Entrée` : le résultat va dans
      la première, ou il est copié. Jamais dans l'autre.
- [ ] Remplacement direct, puis un clic dans une autre fenêtre avant la fin de la
      génération : rien ne se colle, la capsule dit pourquoi, et `Entrée` remplace
      la sélection du moment.
- [ ] Terminal intégré de VS Code, de Cursor ou de Hyper, une commande en cours et
      rien de sélectionné : Requigami n'y reconnaît pas un terminal et lui envoie
      `Ctrl+C`. Noter si la commande s'arrête.
- [ ] Disposition clavier qui utilise AltGr (polonais programmeurs, tchèque,
      international US) : ses lettres se tapent toujours (ń, ó, {, ]…) pendant que
      Requigami tourne, et l'onglet « Réglages » montre les raccourcis retenus à leur
      place.
- [ ] Ouvrir les Réglages dès le lancement : les raccourcis montrent « … », puis
      les vrais, jamais « Aucun raccourci global disponible ».
- [ ] Onglet « Réglages » : changer un raccourci, en choisir un déjà pris,
      suspendre, reprendre et réinitialiser. Le nouveau marche sans relance, et un
      conflit est dit clairement.
- [ ] Changer la langue : Requigami se relance sur le même onglet, et le menu de la
      zone de notification suit.
- [ ] Ctrl+G dans Codex ou Claude Code, avec la commande `reprompt` de la même
      version que l'application. Garder une copie du profil PowerShell, puis
      Réglages › Agents IA › « Activer » : la ligne va dans le profil de Windows
      PowerShell 5.1. Dans un terminal ouvert ensuite, `Ctrl+G` montre le brouillon
      dans la capsule ; « Remplacer » le remet dans l'agent, la fermer rend le
      brouillon. Requigami quitté, la relecture s'ouvre dans le terminal.
      « Désactiver » laisse le profil comme avant.
- [ ] La même chose depuis PowerShell 7, où l'activation se fait avec
      `reprompt agents`. Tant que la version n'est pas publiée, `pnpm pack`
      fabrique l'archive de la commande et `npm install -g` l'installe : elle
      remplace celle de la personne, donc avec son accord.
- [ ] Le Diagnostic explique chaque problème et ne parle jamais d'un réglage de
      macOS. Le remplacement y est annoncé possible, et il marche vraiment.

## 4. Avec une clé d'essai

Une clé créée pour l'occasion, avec une limite de dépense, puis révoquée.

- [ ] La saisir dans Réglages › Providers, quitter, relancer, générer. Elle
      n'apparaît ni dans `config.json` ni dans les journaux. La remplacer, puis la
      retirer : Requigami propose de réparer, sans rejouer la découverte.
- [ ] Une clé fausse, un modèle qui n'existe pas, un réseau coupé et une génération
      interrompue donnent chacun un message clair, et la génération suivante marche.
- [ ] Réglages › Coûts montre ces générations, celles de `reprompt` comprises. Le
      coût du jour est proche de celui de la console du fournisseur, qui peut avoir
      quelques heures de retard. Le fichier du mois, dans `%APPDATA%\rp\usage`, ne
      contient ni le texte ni la clé. « Ne pas garder » arrête la trace, « Tout
      effacer » la vide.
- [ ] Ajouter, modifier et supprimer un fournisseur compatible OpenAI.
- [ ] Profil, niveau, modèle, langue de sortie et délai choisis sont gardés après
      une relance.

## 5. L'installateur

Dans une VM ou une session de test, depuis l'EXE téléchargé de la release ou
celui de la première étape. Le lancer depuis l'Explorateur, jamais depuis une
session de l'application Claude : elle détournerait aussi ce qu'il installe.

- [ ] Noter ce qu'affichent le navigateur et SmartScreen, et vérifier que les
      notes de version décrivent bien ces écrans.
- [ ] Premier lancement depuis le menu Démarrer : l'icône apparaît, la découverte
      puis la configuration s'ouvrent, sans terminal. Rouvrir : elles ne se
      rejouent pas.
- [ ] Un compte dont le nom contient des espaces et des accents marche aussi.
- [ ] « Ouvrir Requigami à l'ouverture de session » : fermer la session, la rouvrir,
      l'icône est là.
- [ ] Désactiver Requigami dans le Gestionnaire des tâches › Démarrage : les
      Réglages disent alors qu'il ne s'ouvrira pas.
- [ ] Installer la version suivante par-dessus : réglages, profils, clés et
      ouverture avec la session sont gardés, et il n'y a qu'un raccourci et qu'une
      entrée dans les applications installées.
- [ ] Désinstaller : plus de processus, plus de raccourci, plus d'entrée au
      démarrage. Noter les fichiers qui restent.

## Compte rendu

Sans clé API ni texte personnel :

| Information                                                 | Valeur |
| ----------------------------------------------------------- | ------ |
| Date, personne ou agent                                     |        |
| Version Requigami, commit                                     |        |
| Windows : édition, version et build (`winver`)              |        |
| Disposition clavier, langue, écrans et mise à l'échelle     |        |
| Tests réussis, échoués et ignorés, suite par suite          |        |
| Temps du raccourci à la capsule, de `Entrée` au texte collé |        |
| Installation vierge, ou mise à niveau depuis quelle version |        |

Puis chaque écart : le parcours exact, ce qui était attendu, ce qui s'est passé,
avec une capture pour un défaut visuel. Dire ce qui n'a pas été essayé. Ne jamais
cocher une ligne parce qu'un build ou un test simulé passe.

Le suffixe `-experimental` tombe quand les cinq étapes ont réussi.
