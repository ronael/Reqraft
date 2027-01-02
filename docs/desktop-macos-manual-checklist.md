# Checklist de test manuel — desktop macOS

À dérouler sur le **paquet macOS packagé** (`.dmg` ou `.zip` de la release, ou
la sortie de `pnpm build:desktop` puis `electron-builder`), pas sur
`dev:desktop`. Objectif : prouver que l'application s'ouvre, capture une
sélection et réinjecte du texte — trois claims distincts de « le build passe ».

Référence normative : `docs/internal/DESKTOP.md`. Support des plateformes :
`docs/desktop-platform-support.md`.

Avant la revue visuelle, exécuter `pnpm test:desktop:packaged`. Cette commande
construit le vrai `.app`, le lance avec une configuration et un dossier Electron
isolés, puis vérifie le nom produit, les fenêtres persistantes et les raccourcis
enregistrés. Elle ne remplace pas les essais ci-dessous : elle ne touche
volontairement ni aux permissions, ni aux frappes système, ni au presse-papiers.

## Comment s'en servir

- Cocher chaque ligne uniquement après avoir vu le résultat attendu.
- Une ligne qui échoue bloque la release desktop tant qu'elle n'est pas
  corrigée ou explicitement assumée dans `docs/internal/WORKLOG.md`.
- Environnement : vérifier `echo $ELECTRON_RUN_AS_NODE` vide avant tout
  (DESKTOP.md §5.11), sinon l'app packagée quitte en silence avec le code 0.

---

## 1. App packagée macOS

- [ ] Le `.dmg` monte, l'app se copie dans `/Applications`, se lance au premier
      double-clic (signée : sans avertissement ; non signée : macOS la refuse
      jusqu'à la commande des notes de version).
- [ ] Version signée : depuis la précédente, Réglages › Mises à jour télécharge
      la nouvelle, « Redémarrer Requigami » revient dessus, et le raccourci
      marche encore sans redonner l'accès Accessibilité.
- [ ] Installation vierge : les sept écrans de découverte sont lisibles à la
      taille par défaut, les points de progression suivent la navigation, les
      flèches gauche/droite fonctionnent et « Passer » ouvre la configuration.
- [ ] Configuration existante incomplète (clé retirée) : la réparation s'ouvre
      directement, sans rejouer les écrans de découverte.
- [ ] Aucune icône dans le Dock ; l'icône est présente dans la menu bar (app
      accessoire, `LSUIElement`).
- [ ] Le menu de la barre et l'infobulle du tray sont dans la langue résolue au
      démarrage (config → `REQUIGAMI_UI_LOCALE` → langue système → `en`).
- [ ] La version affichée dans les réglages correspond à `src/version.ts`.
- [ ] Réglages ouverts sur « Ouverture de session », couper Requigami dans Réglages
      Système › Général › Ouverture, puis revenir : la ligne le dit aussitôt.
- [ ] Aucune requête réseau autre que le provider configuré (vérifier au
      moniteur réseau pendant une session complète).

## 2. Permissions Accessibilité et Automatisation

- [ ] Premier lancement : **aucune** fenêtre de permission système n'apparaît
      spontanément (DESKTOP.md §5.9).
- [ ] Déclencher une capture sans permission → la capsule s'ouvre en mode
      dégradé explicite, l'app n'est jamais bloquée.
- [ ] Le message de dégradation et le Diagnostic nomment **laquelle** des deux
      permissions manque (Accessibilité vs Automatisation).
- [ ] Accorder l'Accessibilité seule → une action d'injection échoue encore ;
      le message pointe l'Automatisation (erreur `osascript` -1743).
- [ ] Les deux permissions accordées → capture et remplacement fonctionnent
      sans relance de l'app, et le Diagnostic annonce le remplacement possible.
      Ces deux constats vont ensemble : l'un sans l'autre est un défaut.
- [ ] Mise à jour par-dessus une version plus ancienne : Requigami est toujours
      coché dans Accessibilité, mais macOS refuse. La capsule et le Diagnostic
      disent de le retirer de la liste avec « − », puis de l'ajouter à nouveau
      avec « + » ; après quoi le remplacement marche.
- [ ] Révoquer une permission pendant que l'app tourne → l'état se met à jour
      (au plus au prochain déclenchement), sans crash.

## 3. Capture de la sélection

Tester dans **trois applications différentes** (ex. Safari, Notes, VS Code).

- [ ] Sélection de texte + raccourci avec sélection → la capsule s'ouvre ancrée
      près du curseur, le texte capturé est le bon.
- [ ] Aucune sélection + raccourci avec sélection → capsule centrée en saisie
      libre (`nothing-to-capture`), pas d'attente inutile.
- [ ] Sélection identique au contenu courant du presse-papiers → toujours
      capturée (le vidage préalable distingue « rien » de « identique »).
- [ ] **Presse-papiers intact après capture** : contenu et format identiques
      avant/après, y compris après une capture annulée ou en erreur
      (`try/finally`, DESKTOP.md §5.1).
- [ ] Notes ou TextEdit : la sélection est lue sans passer par le presse-papiers
      (un gestionnaire d'historique ne voit passer aucune copie).
- [ ] VS Code, Slack ou Chrome : la capture passe par `⌘C` et donne le bon texte.
- [ ] La capsule s'affiche dès l'appui, avant d'avoir lu la sélection, et rien ne
      se désélectionne dans l'application.
- [ ] Garder les touches du raccourci enfoncées une seconde avant de les lâcher :
      la capture fonctionne toujours, sans « aucune sélection ». Plus de deux
      secondes : la capsule dit de les lâcher.
- [ ] VS Code ou Cursor, curseur dans une ligne et rien de sélectionné : la
      capsule s'ouvre vide, sans prendre la ligne.
- [ ] Texte mis en forme dans le presse-papiers (copié depuis une page web),
      capture dans VS Code : il se colle toujours mis en forme dans Mail.
- [ ] Aucune sélection, mais du texte copié : la capsule le propose dans le
      champ, rien ne part avant `⌘⏎`, et `⏎` colle le résultat à l'endroit du
      curseur dans l'application source.
- [ ] Deux appuis rapides sur le raccourci : une seule capture, une seule
      génération, presse-papiers intact.
- [ ] Raccourci pressé pendant que la capsule travaille déjà sur une sélection :
      rien ne se passe.
- [ ] Texte tapé dans la capsule vide (`⌘⌃N`), envoyé ou non, puis sélection dans
      une autre application + raccourci, la capsule encore ouverte : elle montre
      la sélection et rien de ce qui précédait, même un instant.
- [ ] Même chose pendant que la première reformulation s'écrit : sa réponse
      n'apparaît jamais dans la capsule de la sélection.
- [ ] `⌘⌃N` après une sélection : la capsule s'ouvre vide, ou avec le texte tapé
      plus tôt si sa reformulation n'a été ni collée ni copiée.
- [ ] Raccourci pressé sans sélection pendant qu'on écrit dans la capsule : le
      texte reste, et la capsule dit que rien n'est sélectionné.
- [ ] `⌘⌃⌥R` sur une sélection : la liste des profils s'ouvre sur celui par défaut,
      `⇥` change le niveau, `⏎` reformule avec ce choix. Rien ne part avant.
- [ ] `⌘⌃⌥R` puis `esc` : la sélection et le presse-papiers n'ont pas changé.

## 4. Remplacement

- [ ] `⏎` sur un résultat prêt → le texte de l'application source est remplacé
      par le résultat, la capsule se ferme.
- [ ] Le focus revient à l'application source ; `⌘V` n'atterrit jamais dans la
      capsule (DESKTOP.md §5.2).
- [ ] Presse-papiers de l'utilisateur identique avant/après le remplacement.
- [ ] Application source qui ne repasse pas au premier plan → le refus est
      signalé avec sa raison, pas un échec muet.
- [ ] `⌘Z` dans l'application source annule le remplacement (le collage est une
      seule frappe).
- [ ] Texte qui ne se modifie pas (page ouverte dans Safari, message reçu dans
      Mail) : `⏎` n'annonce pas de remplacement. La capsule revient, le dit, et le
      résultat est copié. Dans Chrome et les applications Electron, qui ne
      donnent pas leur sélection, Requigami ne peut pas le savoir : le bandeau dit
      « Collé », pas « Remplacé ».
- [ ] Avec le popover ouvert, puis les Réglages, puis les deux : `⏎` et le
      remplacement direct collent dans l'application, une seule fois. À faire dans
      Notes et dans une application qui ne donne pas sa sélection (Claude, Discord,
      VS Code).
- [ ] Dans une messagerie, ouvrir une autre conversation pendant la génération,
      puis `⏎` : rien n'y est collé, la capsule dit pourquoi, le résultat est copié.
- [ ] `⌘⇥` vers une autre application juste après `⏎` : le résultat va dans la
      première, ou il est copié. Jamais dans l'autre.
- [ ] Clic sur l'icône de la barre des menus juste après `⏎` : le texte va dans
      l'application, le popover s'ouvre ensuite.
- [ ] Coller à la main deux secondes après le remplacement : c'est ce que l'on
      avait copié, pas le résultat.
- [ ] Remplacement direct (`⌘⌃⇧R`), puis un clic dans une autre fenêtre avant la
      fin de la génération : rien ne se colle, la capsule dit pourquoi, et `⏎`
      remplace la sélection du moment.
- [ ] Dans le Terminal, le bandeau dit « Collé dans Terminal » sans proposer
      d'annuler. Si une commande a écrit entre-temps et effacé la sélection, le
      résultat est copié.

## 5. Fallback copie (mode plancher)

- [ ] Sans permission d'injection (ou en contexte où l'injection est refusée) →
      `⏎` **copie** le résultat au lieu de remplacer, et l'interface le dit.
- [ ] `⌘C` dans la capsule copie le résultat dans tous les cas.
- [ ] Après une copie de secours, le presse-papiers porte bien le résultat
      reformulé (et non l'ancien contenu restauré par-dessus).

## 6. Popover

- [ ] Clic sur l'icône tray → le popover s'ouvre, ancré au tray.
- [ ] `⌘⌃O` ouvre le même popover sans clic, au même emplacement ; un second
      appui le referme. `⌘⌃T` prend le relais si la combinaison est occupée.
- [ ] Saisie / collage de texte, choix provider, modèle, niveau, profil.
- [ ] `⌘⏎` lance la reformulation ; le dernier résultat reste visible.
- [ ] Ouverture des réglages depuis le popover.
- [ ] Perte de focus → le popover se ferme sans laisser de fenêtre fantôme.

## 7. Fenêtre Requigami

- [ ] Menu de l'icône → « Ouvrir la fenêtre Requigami » : une fenêtre ordinaire
      s'ouvre, présente dans le Dock et dans `⌘Tab`, et reste derrière quand on
      clique dans une autre application.
- [ ] Popover avec un texte et son résultat → « Ouvrir dans une fenêtre » : le
      texte, le profil, le niveau et le résultat passent dans la fenêtre, et le
      popover se vide.
- [ ] Même geste quand la fenêtre a déjà un texte : rien n'y est remplacé, et le
      popover le dit en gardant le sien.
- [ ] Écrire un long texte, le lancer avec `⌘⏎`, le corriger, le copier : tout se
      lit à la taille minimale comme en plein écran, sans rien de coupé.
- [ ] Interrompre une reformulation : elle s'arrête, et le texte déjà reçu reste.
- [ ] Redimensionner, fermer avec `⌘W` ou le bouton rouge : Requigami quitte le
      Dock. Rouvrir : même taille, même texte, même résultat.
- [ ] La fermer pendant que les Réglages sont ouverts : ils restent devant, et
      l'icône ne quitte le Dock qu'avec eux.
- [ ] `⌘H` avec la fenêtre ouverte, puis `⌘⌃R` sur une sélection ailleurs : seule
      la capsule apparaît. L'icône du Dock ou `⌘Tab` ramène la fenêtre.
- [ ] La fermer sur un écran externe, le débrancher, la rouvrir : elle tient dans
      l'écran du Mac.
- [ ] Réglages réduits par le bouton jaune, puis « Réglages… » dans le menu de
      l'icône : ils reviennent devant.
- [ ] `⌘⌃R` sur une sélection d'une autre application, la fenêtre ouverte : la
      capsule prend la sélection, et la fenêtre garde son texte.
- [ ] Profil créé, renommé ou supprimé dans les Réglages : la liste de la fenêtre
      suit aussitôt.
- [ ] Quitter Requigami, le relancer : la fenêtre est vide, à la même taille.

## 8. Raccourcis configurés

- [ ] Les cinq raccourcis globaux par défaut se déclenchent (avec sélection,
      saisie libre centrée, popover, remplacement direct et choix du profil).
- [ ] Ouvrir les Réglages dès le lancement : les raccourcis montrent « … », puis
      les vrais, jamais « Aucun raccourci global disponible ».
- [ ] Changer un raccourci dans les réglages → ré-enregistrement à chaud, le
      nouveau raccourci marche sans relance.
- [ ] Donner la même combinaison à deux commandes → le doublon est signalé
      comme conflit Requigami, la première commande reste active et la seconde
      reçoit un repli distinct.
- [ ] Menu tray → cocher « Suspendre les raccourcis globaux » : les cinq
      combinaisons cessent de répondre, la case reste cochée et l'infobulle
      annonce la suspension ; décocher réactive les cinq raccourcis.
- [ ] Pendant la suspension, changer une combinaison dans l'onglet « Réglages »
      puis reprendre : la nouvelle combinaison fonctionne, l'ancienne non.
- [ ] « Réinitialiser » remet les cinq menus sur Automatique et réactive les
      combinaisons de la chaîne de repli actuellement disponibles.
- [ ] Libérer dans une autre app une combinaison précédemment refusée, puis
      cliquer « Retester » : elle devient active sans relancer Requigami.
- [ ] Choisir un raccourci déjà pris → l'échec est affiché, un repli est
      proposé ; jamais silencieux (DESKTOP.md §5.5).
- [ ] Choisir un raccourci intercepté par macOS (ex. `⌘Espace`) → `register()`
      peut renvoyer `true` mais le raccourci ne se déclenche pas ; la
      confirmation par l'usage doit le détecter.
- [ ] Raccourcis de la capsule : `⌥` maintenu (comparaison), `⌘C`, `⌘R`, `⇥`
      (niveau suivant), `⇧⇥` (niveau précédent), `⌘.` (interrompre), `esc`
      (fermer).
- [ ] `⌘D` épingle la comparaison : elle reste après le relâchement de `⌥`, la
      commande du pied s'allume, `⌘D` la referme. `⌘D` ne pose pas de signet
      dans la fenêtre, et `⇥` ne déplace pas le focus.
- [ ] L'épinglage tombe tout seul : `⌘D` puis `⌘R` (ou `⇥`, ou un changement de
      profil) doit rendre un résultat nu, pas une comparaison rouverte sur
      l'ancien « avant ».

## 9. Relance après changement de langue

- [ ] Réglages → onglet « Réglages » → changer la langue d'interface (`fr` ↔ `en`).
- [ ] L'interface annonce que Requigami redémarre automatiquement.
- [ ] L'application **se relance automatiquement**.
- [ ] Après relance, la fenêtre de réglages **se rouvre sur le même onglet**, dans
      la nouvelle langue.
- [ ] Menu de la barre, titres de fenêtre et infobulle du tray sont entièrement
      dans la nouvelle langue (pas de mélange).

## 10. Seconde instance

- [ ] App déjà lancée, ouvrir une seconde instance → aucune nouvelle instance ;
      une fenêtre existante repasse au premier plan.
- [ ] Le raccourci global continue de fonctionner (pas de vol entre instances,
      DESKTOP.md §5.8).

## 11. Provider mock et erreur provider

- [ ] Provider `mock` configuré → cycle complet capture → capsule → résultat →
      remplacement sans réseau.
- [ ] Le verdict de fidélité s'affiche **avant** le texte reformulé.
- [ ] Provider en erreur (clé absente ou invalide, endpoint injoignable) → la
      capsule passe en état `error` avec un message lisible, pas de sablier
      figé ; `esc` ferme proprement.
- [ ] Un modèle que le provider n'a pas (`rp config set defaultModel gpt`) → la
      capsule, le popover et la fenêtre nomment ce modèle et disent où en choisir
      un autre ; l'onglet Modèles le signale sous le champ.
- [ ] Avec une clé d'essai, `rp auth logout` pendant que l'app tourne → Providers
      et Diagnostic disent qu'elle sera perdue en quittant, jamais « protégée ».
- [ ] Avec la même clé, deux générations depuis l'app et une avec `rp` →
      Réglages › Coûts les montre toutes les trois, et le coût du jour est proche
      de celui de la console du provider, qui peut avoir quelques heures de retard.
      Le fichier du mois, dans `usage/` à côté de `config.json`, ne contient ni le
      texte ni la clé. « Ne pas garder » arrête la trace, « Tout effacer » la vide.
- [ ] Après une erreur, `⌘R` relance une génération depuis `analysis` (barre
      d'activité visible, pied cohérent).
- [ ] Génération interrompue avec `⌘.` → texte partiel conservé si présent,
      sinon fermeture ; aucun abonnement de streaming ne fuit (relancer
      plusieurs fois, vérifier l'absence de doublons de `run:delta`).

## 12. Presse-papiers image

- [ ] Copier une image (Aperçu, capture d'écran `⌘⇧4`), sélectionner du texte,
      déclencher le raccourci → **pas de tentative de capture** : la capsule
      s'ouvre centrée en saisie libre (DESKTOP.md §5.1).
- [ ] L'image est toujours dans le presse-papiers après coup (aucun
      aller-retour destructeur).

## 13. Mesure du cycle sélection → capsule → remplacement

- [ ] Chronométrer, hors temps provider, le trajet
      `sélection → raccourci → capsule visible → résultat → remplacement
      appliqué`.
- [ ] Cible : **< 1 s** hors provider (critère DESKTOP.md §11.1) ; le cycle
      capture + réinjection seul doit rester **< 400 ms** (DESKTOP.md §6).
- [ ] Répéter 5 fois de suite dans la même application : pas de dérive, pas de
      ralentissement progressif.
- [ ] Reporter les valeurs mesurées dans `docs/internal/WORKLOG.md` avec la
      version testée et le matériel.

## 14. Ctrl+G dans un agent du terminal

Avec Codex ou Claude Code, et la commande `rp` de la même version que l'app.
Tant que cette version n'est pas publiée, `pnpm pack` fabrique l'archive de la
commande et `npm install -g` l'installe. Garder d'abord une copie du fichier de
démarrage du shell.

- [ ] Réglages › Agents IA : la commande `rp`, le shell, son fichier et les
      agents installés sont les bons. Avec un `rp` plus ancien que la 0.7.0,
      l'onglet demande sa mise à jour avant tout.
- [ ] « Activer », puis un nouvel onglet de terminal : dans l'agent, taper une
      demande et `Ctrl+G`. La capsule s'ouvre sur ce texte et le réécrit ;
      « Remplacer » le remet dans l'agent, et le terminal revient devant.
- [ ] Recommencer, et fermer la capsule ; recommencer, et appuyer sur `esc` dans
      le terminal. L'agent retrouve son brouillon les deux fois.
- [ ] Pendant une relecture, `⌘⌃R` sur une sélection d'une autre application :
      l'agent retrouve son brouillon, et la capsule prend la sélection.
- [ ] Pendant une relecture, verrouiller l'écran, puis le déverrouiller : la
      capsule montre toujours le brouillon, et « Remplacer » le remet dans
      l'agent. De même avec `⌘H` dans la fenêtre de Requigami, puis son icône du
      Dock.
- [ ] Requigami quitté, `Ctrl+G` : l'interface de `rp` s'ouvre dans le terminal.
      `Ctrl+Y` remet le résultat dans l'agent, `Ctrl+C` rend le brouillon.
- [ ] Un `git commit` sans `-m`, lancé par l'agent, ouvre l'éditeur habituel.
- [ ] « Désactiver » : le fichier de démarrage est comme avant.
