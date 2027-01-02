/**
 * IPC channel names — the single point of definition (DESKTOP.md §8.1).
 *
 * Zero-import module on purpose: the sandboxed preload bundles it, so it must
 * stay free of any runtime dependency. Payload types and validation schemas
 * live in `ipc-contract.ts`; handlers live in `main/ipc.ts`. No channel is
 * declared anywhere else.
 */
export const IPC_CHANNELS = {
  // Renderer → main, with response (invoke/handle).
  repromptStart: "reprompt:start",
  repromptCancel: "reprompt:cancel",
  captureSelection: "capture:selection",
  resultAccept: "result:accept",
  // A result copied by hand, like any other text. It writes nothing: the text is
  // already in the clipboard, and only kept to know it is not the person's own.
  resultCopied: "result:copied",
  configRead: "config:read",
  configWrite: "config:write",
  providersStatus: "providers:status",
  doctorRun: "doctor:run",
  // Partager un diagnostic dans une issue GitHub. Volontairement distinct de
  // `doctor:run` et sans charge utile : le renderer demande une copie, il ne
  // fournit jamais le texte. Il n'existe toujours aucun canal presse-papiers
  // générique — accepter n'importe quelle chaîne du renderer reviendrait à lui
  // donner le presse-papiers de l'utilisateur. Le seul texte du renderer qui
  // atteigne le presse-papiers passe par `result:accept`, où il n'est reçu
  // qu'avec un runId existant, borné et validé par le contrat.
  doctorCopy: "doctor:copy",
  permissionsState: "permissions:state",
  permissionsRequest: "permissions:request",
  // Ouvre le volet Confidentialité et sécurité de la permission nommée. Le
  // renderer envoie un mot d'une énumération de deux valeurs, jamais une URL :
  // c'est le processus principal qui détient la correspondance, sinon
  // `shell.openExternal` deviendrait un lanceur de schémas piloté par le
  // renderer. Nécessaire parce que macOS ne réaffiche pas l'invite
  // Accessibilité après un refus, et n'a aucune invite pour l'Automatisation —
  // sans ce chemin, un échec de permission n'a plus de suite dans l'app.
  systemOpenPermissionSettings: "system:open-permission-settings",
  updatesState: "updates:state",
  updatesCheck: "updates:check",
  updatesOpenDownload: "updates:open-download",
  // None of the three names a version, a file or an address: what gets installed
  // is what the main process found, and only once macOS accepted its signature.
  updatesInstall: "updates:install",
  updatesCancel: "updates:cancel",
  updatesRestart: "updates:restart",
  // Contract amendment (WORKLOG lot 4): the popover needs the profile catalog,
  // and both popover and capsule need to open the settings window. §8.1's
  // table predates those surfaces; channels are still defined ONLY here.
  profilesList: "profiles:list",
  // Local profile management (settings → Profils). `profiles:list` stays the
  // lightweight identity feed the popover and the capsule use; these carry the
  // origin, and — for an explicit edit only — a profile's full contents.
  profilesCatalog: "profiles:catalog",
  profileRead: "profiles:read",
  profileSave: "profiles:save",
  profileDuplicate: "profiles:duplicate",
  profileDelete: "profiles:delete",
  profileExport: "profiles:export",
  // La langue de l'interface, résolue par le processus principal. Le renderer
  // la demande au montage plutôt que d'embarquer les catalogues : une seule
  // source de vérité, partagée avec le CLI.
  localeRead: "locale:read",
  // Doublon volontaire de `capsule:opened` : un message poussé se perd si le
  // renderer n'écoute pas encore, et la capsule reste alors sur son état de
  // départ, sablier compris. Elle peut donc aussi demander pourquoi elle est
  // ouverte, au montage.
  capsulePending: "capsule:pending",
  // La hauteur de la capsule, proposée par le renderer et arbitrée par le
  // processus principal. Le renderer n'a jamais accès à `BrowserWindow` : il
  // envoie un nombre borné, et seul le principal connaît la zone de travail,
  // l'ancre de la session et le côté d'ouverture. Voir
  // `shared/capsule-geometry.ts` pour les trois régimes de hauteur.
  capsuleResize: "capsule:resize",
  // The capsule has drawn the opening it was given. The main process shows the
  // window veiled until then: it would appear with its previous image, the
  // text of the previous opening included (`main/windows/veil.ts`).
  capsulePainted: "capsule:painted",
  capsuleHide: "capsule:hide",
  windowOpenSettings: "window:open-settings",
  windowOpenWelcomeTour: "window:open-welcome-tour",
  // La fenêtre Requigami, le contenu du panneau dans une fenêtre ordinaire. Le
  // panneau l'ouvre en lui confiant son texte ; la fenêtre le reprend en se
  // montant, par une demande et non par un message poussé, qui se perdrait
  // tant que son renderer n'écoute pas encore — la leçon de `capsule:pending`.
  windowOpenApp: "window:open-app",
  appWindowPending: "app-window:pending",
  // Sa réponse quand le panneau lui propose son texte alors qu'elle existe déjà.
  appWindowAnswer: "app-window:answer",
  shortcutsState: "shortcuts:state",
  // Reprend les raccourcis globaux suspendus depuis le menu de la barre. La
  // suspension est visible dans le Diagnostic ; sans ce canal, la seule façon
  // de la lever serait de retrouver la case dans le menu du tray, ce que
  // l'onglet ne peut ni montrer ni désigner.
  shortcutsResume: "shortcuts:resume",
  // Desktop onboarding: someone who installed only the application must be
  // able to configure it without the CLI. `onboarding:state` reports whether
  // a usable configuration exists and offers the choices; `credential:save`
  // hands a secret to the main process, which is the only side allowed to
  // hold one; `onboarding:complete` persists the result through the shared
  // configuration domain.
  onboardingState: "onboarding:state",
  onboardingTourComplete: "onboarding:tour-complete",
  onboardingComplete: "onboarding:complete",
  credentialSave: "credential:save",
  // Managing providers after setup. Configuring one only during onboarding
  // would mean a key can never be replaced and an endpoint never corrected
  // without the CLI — which is what the desktop is meant to stop requiring.
  credentialDelete: "credential:delete",
  providerSave: "providers:save",
  providerDelete: "providers:delete",
  // Checking a provider without leaving the settings. The passive status only
  // says whether a key was found, never whether what is configured holds
  // together — the answer used to require running the whole diagnostic, which
  // tests every provider at once and reports none of them individually.
  providerTest: "providers:test",
  // Le catalogue réel d'un fournisseur, pour l'onglet Modèles. Distinct de
  // `providers:status`, qui ne porte que les préréglages figés du dépôt : ceux-
  // là vieillissent, et rien dans les réglages ne permettait de choisir un
  // modèle sorti depuis. La requête ne nomme qu'un fournisseur ; les
  // credentials restent hydratés et utilisés dans le processus principal.
  modelsList: "models:list",
  // Settings › Costs: what the requests of a month used and cost, and a way to
  // erase it all. No text goes through here: the log never had any.
  usageRead: "usage:read",
  usageClear: "usage:clear",
  // Réglages › Agents IA : quels agents du terminal confient leur brouillon à
  // `rp edit`, et la ligne du fichier de démarrage qui les y conduit. Le
  // renderer ne nomme qu'un agent ou un texte par son identifiant : le fichier,
  // la recherche dans le PATH et le presse-papiers restent au processus principal.
  agentsState: "agents:state",
  agentsSet: "agents:set",
  agentsCopy: "agents:copy",
  // Ce qui est nouveau depuis la dernière version vue, annoncé une seule fois.
  announcementsRead: "announcements:read",
  announcementsDismiss: "announcements:dismiss",
  // La page du fournisseur où l'on crée une clé : la requête nomme un
  // fournisseur du catalogue, l'adresse reste dans le processus principal.
  providerOpenKeyPage: "provider:open-key-page",
  // What is being written in Settings and not saved yet: the page ends with its
  // window, the main process does not.
  settingsDrafts: "settings:drafts",
  settingsKeepDrafts: "settings:keep-drafts",
  // Ouvrir Requigami à l'ouverture de session (main/login-item.ts).
  loginItemState: "login-item:state",
  loginItemSet: "login-item:set",
  loginItemOpenSystemSettings: "login-item:open-system-settings",
  // « Essayer » à la fin de la configuration : la saisie libre, comme son raccourci.
  capsuleOpenInput: "capsule:open-input",
  // Main → renderer, pushed (webContents.send).
  runDelta: "run:delta",
  runDone: "run:done",
  runError: "run:error",
  runCancelled: "run:cancelled",
  // The panel offers its text to a Requigami window that already exists: only its
  // page knows whether someone wrote in it. Carries no text: the window gets it
  // in return for accepting.
  appWindowOffered: "app-window:offered",
  // A profile was created, changed, copied or deleted: the new catalogue, for
  // the surfaces that live as long as the application.
  profilesChanged: "profiles:changed",
  // Sent by the main each time the capsule is (re)shown: the window persists
  // between triggers, so the renderer must reset its session on this event.
  capsuleOpened: "capsule:opened",
  // Les phases du bandeau qui accompagne un remplacement, poussées à sa
  // propre fenêtre : voir `shared/replace-notice.ts`.
  replaceNotice: "replace:notice",
  // The language changed while the windows were open: each reads its labels
  // again with `locale:read`. No payload, so there is one way to get them.
  localeChanged: "locale:changed",
  // Where the new version stands: it downloads for longer than a request waits,
  // and goes on with Settings closed.
  updatesChanged: "updates:changed",
  settingsTabAsked: "settings:tab-asked",
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

/** Channels the renderer invokes and the main process answers. */
export const REQUEST_CHANNELS = [
  IPC_CHANNELS.repromptStart,
  IPC_CHANNELS.repromptCancel,
  IPC_CHANNELS.captureSelection,
  IPC_CHANNELS.resultAccept,
  IPC_CHANNELS.resultCopied,
  IPC_CHANNELS.configRead,
  IPC_CHANNELS.configWrite,
  IPC_CHANNELS.providersStatus,
  IPC_CHANNELS.doctorRun,
  IPC_CHANNELS.doctorCopy,
  IPC_CHANNELS.permissionsState,
  IPC_CHANNELS.permissionsRequest,
  IPC_CHANNELS.systemOpenPermissionSettings,
  IPC_CHANNELS.updatesState,
  IPC_CHANNELS.updatesCheck,
  IPC_CHANNELS.updatesOpenDownload,
  IPC_CHANNELS.updatesInstall,
  IPC_CHANNELS.updatesCancel,
  IPC_CHANNELS.updatesRestart,
  IPC_CHANNELS.profilesList,
  IPC_CHANNELS.profilesCatalog,
  IPC_CHANNELS.profileRead,
  IPC_CHANNELS.profileSave,
  IPC_CHANNELS.profileDuplicate,
  IPC_CHANNELS.profileDelete,
  IPC_CHANNELS.profileExport,
  IPC_CHANNELS.localeRead,
  IPC_CHANNELS.capsulePending,
  IPC_CHANNELS.capsuleResize,
  IPC_CHANNELS.capsulePainted,
  IPC_CHANNELS.capsuleHide,
  IPC_CHANNELS.windowOpenSettings,
  IPC_CHANNELS.windowOpenWelcomeTour,
  IPC_CHANNELS.windowOpenApp,
  IPC_CHANNELS.appWindowPending,
  IPC_CHANNELS.appWindowAnswer,
  IPC_CHANNELS.shortcutsState,
  IPC_CHANNELS.shortcutsResume,
  IPC_CHANNELS.onboardingState,
  IPC_CHANNELS.onboardingTourComplete,
  IPC_CHANNELS.onboardingComplete,
  IPC_CHANNELS.credentialSave,
  IPC_CHANNELS.credentialDelete,
  IPC_CHANNELS.providerSave,
  IPC_CHANNELS.providerDelete,
  IPC_CHANNELS.providerTest,
  IPC_CHANNELS.modelsList,
  IPC_CHANNELS.usageRead,
  IPC_CHANNELS.usageClear,
  IPC_CHANNELS.agentsState,
  IPC_CHANNELS.agentsSet,
  IPC_CHANNELS.agentsCopy,
  IPC_CHANNELS.announcementsRead,
  IPC_CHANNELS.announcementsDismiss,
  IPC_CHANNELS.providerOpenKeyPage,
  IPC_CHANNELS.settingsDrafts,
  IPC_CHANNELS.settingsKeepDrafts,
  IPC_CHANNELS.loginItemState,
  IPC_CHANNELS.loginItemSet,
  IPC_CHANNELS.loginItemOpenSystemSettings,
  IPC_CHANNELS.capsuleOpenInput,
] as const;

/** Channels the main process pushes to the renderer. */
export const PUSH_CHANNELS = [
  IPC_CHANNELS.runDelta,
  IPC_CHANNELS.runDone,
  IPC_CHANNELS.runError,
  IPC_CHANNELS.runCancelled,
  IPC_CHANNELS.appWindowOffered,
  IPC_CHANNELS.profilesChanged,
  IPC_CHANNELS.capsuleOpened,
  IPC_CHANNELS.replaceNotice,
  IPC_CHANNELS.localeChanged,
  IPC_CHANNELS.updatesChanged,
  IPC_CHANNELS.settingsTabAsked,
] as const;
