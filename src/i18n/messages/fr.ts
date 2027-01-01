import { commandName } from "@/i18n/command-name.js";
import type { MessageCatalogue } from "@/i18n/translate.js";

/** Même intitulé pour l'action, le titre du formulaire et l'assistant CLI :
 * les trois ouvrent la même chose. */
const NEW_LOCAL_PROFILE = "Nouveau profil local";

/** « aucun modèle installé », « 1 modèle installé », « 3 modèles installés ». */
function frenchModelCount(count: number): string {
  if (count === 0) return "aucun modèle installé";
  return `${String(count)} ${count === 1 ? "modèle installé" : "modèles installés"}`;
}

/** 3.3 → « 3,3 ». */
function frenchNumber(value: number): string {
  return value.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
}

export const fr = {
  "common.error": () => "Erreur",
  "common.label": ({ label }) => `${label} :`,
  "common.version": () => "Affiche la version",
  "cli.help": () => "Afficher l'aide de la commande",
  "cli.help.usage": () => "Utilisation",
  "cli.help.arguments": () => "Arguments",
  "cli.help.options": () => "Options",
  "cli.help.commands": () => "Commandes",
  "cli.description": () => "Transforme une demande brute en un prompt clair et exploitable.",
  "cli.update.available": ({ current, latest }) =>
    `Reqraft ${latest} est disponible (installée : ${current}). Mets à jour avec npm install -g @reqraft/cli@latest.`,
  "cli.argument.text": () => "Texte à reformuler",
  "cli.option.profile": () => "Profil de reformulation",
  "cli.option.level": () => "Niveau de transformation (minimal, standard, complete)",
  "cli.option.provider": () => "Provider LLM",
  "cli.option.model": () => "Modèle LLM",
  "cli.option.copy": () => "Copier le résultat dans le presse-papiers",
  "cli.option.clipboard": () => "Lire le texte depuis le presse-papiers",
  "cli.option.file": () => "Lire le texte depuis un fichier",
  "cli.option.json": () => "Sortie JSON versionnée",
  "cli.option.diff": () => "Afficher un diff entre l'original et le résultat",
  "cli.option.explain": () => "Afficher une explication des modifications",
  "cli.option.stats": () => "Afficher les statistiques de génération",
  "cli.option.fidelity": () => "Politique de fidélité (permissive, balanced, strict)",
  "cli.option.noStream": () => "Désactiver le streaming",
  "cli.option.timeout": () => "Timeout en millisecondes",
  "cli.option.maxOutputTokens": () => "Plafond de tokens de sortie pour cette génération",
  "cli.option.failOnQuality": () => "Retourner un code non nul si le résultat doit être vérifié",
  "cli.option.verbose": () => "Mode verbeux",
  "cli.option.force": () => "Forcer l'envoi malgré un secret détecté",
  "cli.option.redactSecrets": () => "Masquer automatiquement les secrets détectés",
  "cli.option.uiLocale": () => "Langue de l'interface (auto, en, fr)",
  "cli.option.outputLanguage": () => "Langue du prompt généré (auto conserve celle de l'entrée)",
  "cli.auth.description": () => "Gère les clés API dans le stockage sécurisé",
  "cli.auth.action": () => "login, logout, status",
  "cli.profiles.description": () => "Liste les profils disponibles",
  "cli.profiles.add.description": () => "Crée un profil local",
  "cli.profiles.add.file": () => "Importer un profil depuis un fichier JSON, sans assistant",
  "cli.profiles.remove.description": () => "Supprime un profil local",
  "cli.profiles.remove.id": () => "Identifiant du profil local",
  "cli.providers.description": () => "Liste les providers disponibles",
  "cli.models.description": () => "Liste les modèles recommandés",
  "cli.init.description": () => "Lance l'assistant de configuration initiale",
  "cli.config.description": () => "Gère la configuration",
  "cli.doctor.description": () => "Vérifie l'installation et la configuration",
  "cli.alias.description": () => "Gère les alias shell",
  "cli.reset": () => "Recommencer avec les valeurs par défaut",
  "cli.config.action": () => "get, set, path, setup",
  "cli.config.key": () => "Clé de configuration",
  "cli.config.value": () => "Valeur de configuration",
  "cli.alias.action": () => "set, remove, list",
  "cli.alias.name": () => "Nom de l'alias",
  "cli.alias.dryRun": () => "Afficher la modification sans l'appliquer",
  "reprompt.secretDetected": () => "Un secret potentiel a été détecté dans le texte.",
  "reprompt.secretAdvice": () =>
    "Utilise --redact-secrets pour masquer automatiquement ou --force pour continuer.",
  "reprompt.inputMissing": () =>
    `Aucune entrée fournie. Utilise ${commandName()} --help pour voir les options.`,
  "reprompt.unreadInput": ({ read, unread }) =>
    `Seul ${read} est reformulé. Non lu : ${unread}. Pour tout envoyer, mets-le dans un seul texte.`,
  "reprompt.source.clipboard": () => "le presse-papiers",
  "reprompt.source.file": () => "le fichier",
  "reprompt.source.argument": () => "le texte de la commande",
  "reprompt.source.stdin": () => "ce qui peut arriver par « | » ou « < »",
  "reprompt.profileDetected": ({ profile }) => `Profil détecté : ${profile}`,
  "reprompt.copied": () => "Résultat copié dans le presse-papiers.",
  "reprompt.positiveInteger": ({ label }) => `${label} doit être un entier strictement positif.`,
  "reprompt.outputLimit": () => "La limite de sortie",
  "reprompt.timeout": () => "Le timeout",
  "reprompt.interfaceLanguage": () => "français",
  "stats.title": () => "Stats",
  "stats.duration": () => "Durée",
  "stats.input": () => "Entrée",
  "stats.visibleOutput": () => "Sortie visible",
  "stats.reasoning": () => "Raisonnement",
  "stats.totalOutput": () => "Sortie totale",
  "stats.estimatedCost": () => "Coût estimé",
  "stats.provider": () => "Provider",
  "stats.model": () => "Modèle",
  "stats.quality": () => "Qualité",
  "stats.tokens": ({ value }) => `${String(value)} tokens`,
  "stats.notReported": () => "non communiqué",
  "explain.changes": () => "Modifications",
  "explain.warnings": () => "Avertissements",
  "list.profiles.title": () => "Profils",
  "list.profiles.subtitle": () => "Styles de reformulation disponibles",
  "list.profiles.auto": () => "Détection automatique",
  "list.profiles.builtin": () => "Profils intégrés",
  "list.profiles.local": () => "Profils locaux",
  "list.profiles.localNone": () =>
    `  Aucun profil local. Crées-en un avec « ${commandName()} profiles add ».`,
  "list.profiles.invalid": () => "Fichiers locaux non utilisés",
  "profiles.invalidFile": ({ path, detail }) => `Profil local ignoré : ${path} — ${detail}`,
  "profiles.problem.builtin": ({ id }) =>
    `Le nom « ${id} » est déjà pris par un profil de Reqraft : ce fichier n'est pas utilisé. Pour le garder, il faut le renommer et changer aussi l'« id » écrit dedans. Sinon, il peut être supprimé.`,
  "profiles.problem.fileName": ({ ending }) =>
    `Reqraft n'accepte pas le nom de ce fichier. Il faut des minuscules, des chiffres et des tirets, comme dans « support-client${ending} », et le même nom dans l'« id » écrit dedans.`,
  "profiles.problem.ending": ({ ending }) =>
    `Ce fichier contient un profil, mais son nom doit se terminer par « ${ending} » pour que Reqraft l'utilise.`,
  "profiles.problem.mismatch": ({ id, declared }) =>
    `Ce fichier s'appelle « ${id} », mais l'« id » écrit dedans est « ${declared} ». Il faut le même nom aux deux endroits.`,
  "profiles.problem.fields": ({ fields }) =>
    `Reqraft ne peut pas utiliser ce fichier. À corriger ou à compléter dedans : ${fields}.`,
  "profiles.problem.content": () =>
    "Reqraft n'arrive pas à lire ce fichier. Il y manque peut-être une accolade, une virgule ou un guillemet.",
  "profiles.problem.encoding": () =>
    "Ce fichier n'est pas enregistré en UTF-8 : ses accents seraient perdus. Il faut l'enregistrer en UTF-8.",
  "profiles.problem.access": () =>
    "Reqraft n'a pas pu ouvrir ce fichier ou ce dossier. Ses autorisations sont à vérifier.",
  "profiles.problem.project": ({ id }) =>
    `Le projet a son propre profil « ${id} » : c'est lui qui est utilisé ici.`,
  "tui.command.profileSave": () => "enregistrer",
  "tui.help.group.profiles": () => "Profils locaux",
  "tui.picker.newProfile": () => "Nouveau profil local…",
  "tui.picker.profileHint": () => "^A  gérer les profils locaux",
  "tui.command.profileActions": () => "actions",
  "tui.profileActions.title": ({ id }) => `Profil « ${id} »`,
  "tui.profileActions.edit": () => "Modifier",
  "tui.profileActions.open": () => "Ouvrir dans l'éditeur",
  "tui.profile.opened": ({ path }) => `Ouvert : ${path}`,
  "tui.profileActions.duplicate": () => "Dupliquer",
  "tui.profileActions.export": () => "Exporter en JSON",
  "tui.profileActions.delete": () => "Supprimer",
  "tui.profileActions.create": () => NEW_LOCAL_PROFILE,
  "tui.profileActions.builtinLocked": () => "profil intégré",
  "tui.profileActions.projectLocked": () => "profil du projet",
  "tui.profileForm.titleCreate": () => NEW_LOCAL_PROFILE,
  "tui.profileForm.titleEdit": ({ id }) => `Modifier « ${id} »`,
  "tui.profileForm.titleDuplicate": ({ id }) => `Dupliquer « ${id} »`,
  "tui.profileForm.field.name": () => "Nom",
  "tui.profileForm.field.id": () => "Identifiant",
  "tui.profileForm.field.description": () => "Description",
  "tui.profileForm.field.extends": () => "Base",
  "tui.profileForm.field.defaultLevel": () => "Niveau par défaut",
  "tui.profileForm.field.instructions": () => "Instructions",
  "tui.profileForm.hintNav": () => "Tab champ suivant",
  "tui.profileForm.hintChoice": () => "← → ou ↑ ↓ change la valeur",
  "tui.profileForm.hintSave": () => "^S enregistrer  Échap annuler",
  "tui.profileForm.idLocked": () => "non modifiable",
  "tui.profileForm.empty": () => "(vide)",
  "tui.profileForm.required": () => "Ce champ est obligatoire.",
  "tui.profileForm.idInvalid": () =>
    "Identifiant invalide ou réservé : minuscules, chiffres et tirets, 64 caractères au plus.",
  "tui.profileForm.levelInvalid": () => "Niveau invalide.",
  "tui.profileForm.saving": () => "Enregistrement…",
  "tui.profile.saved": ({ id }) => `Profil « ${id} » enregistré`,
  "tui.profile.deleted": ({ id }) => `Profil « ${id} » supprimé`,
  "tui.profile.exported": ({ path }) => `Exporté vers ${path}`,
  "tui.profile.deleteConfirm": ({ id }) => `Supprimer « ${id} » ? Entrée confirme, Échap annule`,
  "tui.profile.isDefault": ({ id }) =>
    `« ${id} » est le profil par défaut : change-le avant de le supprimer.`,
  "cli.profiles.edit.description": () => "Modifier un profil local",
  "cli.profiles.edit.id": () => "Identifiant du profil local",
  "cli.profiles.duplicate.description": () => "Dupliquer un profil vers un nouveau profil local",
  "cli.profiles.duplicate.source": () => "Profil source (intégré, du projet ou local)",
  "cli.profiles.duplicate.target": () => "Identifiant du nouveau profil local",
  "cli.profiles.duplicate.name": () => "Nom affiché de la copie",
  "cli.profiles.export.description": () => "Exporter un profil au format JSON portable",
  "cli.profiles.export.id": () => "Profil à exporter (intégré, du projet ou local)",
  "cli.profiles.export.output": () => "Écrire dans un fichier plutôt que sur la sortie standard",
  "cli.profiles.export.as": () => "Identifiant porté par le document exporté",
  "profile.origin.builtin": () => "Intégré",
  "profile.origin.local": () => "Local",
  "profiles.base.none": () => "aucune",
  "profiles.base.label": ({ id }) => `profil intégré « ${id} »`,
  "profiles.add.base": ({ allowed }) =>
    `Base héritée d'un profil intégré, vide pour aucune (${allowed})`,
  "profiles.add.baseInvalid": ({ allowed }) =>
    `Base invalide. Laisse vide, ou choisis parmi : ${allowed}.`,
  "profiles.add.idSuggested": ({ id }) => `Identifiant (Entrée pour « ${id} »)`,
  "profiles.edit.title": () => "Modifier un profil local",
  "profiles.edit.subtitle": ({ id }) => `Profil « ${id} » — Entrée conserve la valeur actuelle`,
  "profiles.edit.usage": () => `Usage : ${commandName()} profiles edit <id>`,
  "profiles.edit.builtin": ({ id }) =>
    `« ${id} » est un profil intégré : il n'est pas modifiable. Duplique-le avec « ${commandName()} profiles duplicate ${id} <nouvel-id> ».`,
  "profiles.edit.project": ({ id }: { id: string }) =>
    `« ${id} » appartient à ce projet (.reqraft/profiles). Modifie le fichier dans le dépôt, ou duplique-le pour en obtenir une copie personnelle.`,
  "profiles.remove.project": ({ id }: { id: string }) =>
    `« ${id} » appartient à ce projet (.reqraft/profiles). Supprime le fichier dans le dépôt.`,
  "list.profiles.project": () => "Profils du projet",
  "list.profiles.shadowed": () => "Masqués par ce projet",
  "profiles.edit.unknown": ({ id }) => `Aucun profil local « ${id} ».`,
  "profiles.edit.keepHint": () => "Entrée conserve la valeur affichée entre crochets.",
  "profiles.edit.done": ({ id, path }) => `Profil local « ${id} » mis à jour (${path})`,
  "profiles.edit.abandoned": () => "Modification abandonnée : aucun fichier n'a été touché.",
  "profiles.edit.needsTerminal": () =>
    `« ${commandName()} profiles edit » a besoin d'un terminal interactif. Utilise « ${commandName()} profiles add --file » pour un remplacement non interactif.`,
  "profiles.duplicate.usage": () =>
    `Usage : ${commandName()} profiles duplicate <source> <nouvel-id>`,
  "profiles.duplicate.nameEmpty": () => "Le nom affiché ne peut pas être vide.",
  "profiles.duplicate.done": ({ source, id, path }) =>
    `Profil « ${source} » dupliqué vers le profil local « ${id} » (${path})`,
  "profiles.duplicate.flattened": ({ source }) =>
    `« ${source} » est un profil intégré : ses instructions ont été copiées pour que la copie reste autonome.`,
  "profiles.export.usage": () =>
    `Usage : ${commandName()} profiles export <id> [--output <fichier>]`,
  "profiles.export.renamed": ({ source, id }) =>
    `« ${source} » est un profil intégré : le document exporté porte l'identifiant « ${id} » pour rester importable.`,
  "profiles.export.written": ({ id, path }) => `Profil « ${id} » exporté vers ${path}`,
  "profiles.export.unwritable": ({ path }) => `Impossible d'écrire dans ${path}.`,
  "profiles.add.title": () => NEW_LOCAL_PROFILE,
  "profiles.add.subtitle": () => "Six questions, puis un fichier JSON dans le dossier des profils",
  "profiles.add.id": () => "Identifiant (minuscules, chiffres et tirets)",
  "profiles.add.name": () => "Nom affiché",
  "profiles.add.description": () => "Description courte",
  "profiles.add.level": () => "Niveau par défaut",
  "profiles.add.instructions": () => "Instructions données au modèle (une ligne vide pour finir)",
  "profiles.add.required": () => "Cette réponse est obligatoire.",
  "profiles.add.idInvalid": () =>
    "Identifiant invalide ou réservé : minuscules, chiffres et tirets uniquement, 64 caractères au plus, et différent d'un profil intégré ou de « auto ».",
  "profiles.add.idTaken": ({ id }) => `Le profil local « ${id} » existe déjà.`,
  "profiles.add.levelInvalid": ({ allowed }) => `Niveau invalide. Valeurs acceptées : ${allowed}.`,
  "profiles.add.abandoned": () => "Trop de réponses invalides : création abandonnée.",
  "profiles.add.cancelled": () => "Création annulée.",
  "profiles.add.needsTerminal": () =>
    `« ${commandName()} profiles add » a besoin d'un terminal interactif. Sans terminal, utilise « ${commandName()} profiles add --file <chemin> ».`,
  "profiles.add.fileUnreadable": ({ path }) => `Fichier de profil illisible : ${path}`,
  "profiles.add.fileNotText": ({ path }) =>
    `${path} n'est pas un fichier texte, ou n'est pas enregistré en UTF-8. Enregistre-le en UTF-8, puis recommence.`,
  "profiles.add.fileInvalid": ({ path, detail }) => `Profil invalide dans ${path} : ${detail}`,
  "profiles.add.created": ({ id, path }) => `Profil local « ${id} » créé dans ${path}`,
  "profiles.remove.usage": () => `Usage : ${commandName()} profiles remove <id>`,
  "profiles.remove.builtin": ({ id }) =>
    `« ${id} » est un profil intégré : seuls les profils locaux peuvent être supprimés.`,
  "profiles.remove.unknown": ({ id }) => `Aucun profil local « ${id} ».`,
  "profiles.remove.isDefault": ({ id }) =>
    `« ${id} » est le profil par défaut de la configuration. Change-le d'abord, par exemple avec « ${commandName()} config set defaultProfile auto », puis relance la suppression.`,
  "profiles.remove.confirm": ({ id }) => `Supprimer le profil local « ${id} » ? (o/N) `,
  "profiles.remove.cancelled": () => "Suppression annulée.",
  "profiles.remove.done": ({ id, path }) => `Profil local « ${id} » supprimé (${path})`,
  "list.providers.title": () => "Providers",
  "list.providers.subtitle": () => "Connexions IA disponibles",
  "list.models.title": () => "Modèles",
  "list.models.subtitle": () => "Modèles recommandés par provider",
  "config.setUsage": () => `Usage : ${commandName()} config set <clé> <valeur>`,
  "config.unknownAction": ({ action }) =>
    `Action inconnue : ${action}. Actions : get, set, path, setup`,
  "config.modelFollows": ({ model }) =>
    `defaultModel = ${model} (le modèle conseillé pour ce provider)`,
  "config.modelKept": ({ model }) =>
    `defaultModel reste ${model}. Indique le modèle que sert ton endpoint avec « ${commandName()} config set defaultModel <modèle> ».`,
  "config.modelMismatch": ({ model, owner, provider, providerCommand, modelCommand }) =>
    `${model} est un modèle ${owner}, et le provider est ${provider}. Change l’un des deux avec « ${providerCommand} » ou « ${modelCommand} ».`,
  "config.unknownKey": ({ key }) => `Clé inconnue : ${key}`,
  "doctor.subtitle": () => "État de la configuration et des providers",
  "doctor.configuration": () => "Configuration",
  "doctor.file": () => "Fichier",
  "doctor.provider": () => "Provider",
  "doctor.model": () => "Modèle",
  "doctor.profile": () => "Profil",
  "doctor.timeout": () => "Timeout",
  "doctor.maxOutput": () => "Sortie max.",
  "doctor.adaptive": () => "adaptative",
  "doctor.apiKeys": () => "Clés API",
  "doctor.configured": () => "configuré",
  "doctor.notConfigured": () => "non configuré",
  "doctor.keyLocked": () => "clé verrouillée dans le trousseau du système",
  "doctor.providers": () => "Providers",
  "doctor.configurationValue": () => "configuration",
  "doctor.missing": ({ value }) => `manque ${value}`,
  "doctor.addressInvalid": () => "adresse sans http:// ni https://",
  "doctor.error": () => "erreur",
  "auth.invalidProvider": ({ providers }) =>
    `Provider inconnu, ou qui ne prend pas de clé. Ceux qui en prennent une : ${providers}.`,
  "auth.missingProvider": ({ providers }) =>
    `Précise le provider. Ceux qui prennent une clé : ${providers}.`,
  "auth.invalidAction": () => "Action invalide : login, logout ou status.",
  "auth.login.title": ({ provider }) => `Connexion à ${provider}`,
  "auth.login.subtitle": () => "Stockage sécurisé du système",
  "auth.login.configNote": () => "La clé ne sera jamais écrite dans config.json.\n",
  "auth.login.prompt": ({ provider }) => `Clé API ${provider} (saisie masquée) : `,
  "auth.login.missing": () => "Aucune clé fournie.",
  "auth.login.checking": () => "Vérification de la clé… ",
  "auth.login.valid": () => "valide.",
  "auth.login.saved": ({ provider }) =>
    `Clé ${provider} enregistrée dans le stockage sécurisé du système.`,
  "auth.login.envPriority": ({ envName }) =>
    `Attention : ${envName} est déjà définie et reste prioritaire sur le stockage sécurisé.`,
  "auth.login.envAdvice": () =>
    "Supprime cette variable si elle contient une ancienne clé, puis relance ton terminal.",
  "auth.logout.done": ({ provider }) => `Clé ${provider} supprimée du stockage sécurisé.`,
  "auth.logout.nothing": ({ provider }) =>
    `Aucune clé ${provider} dans le stockage sécurisé : rien à supprimer.`,
  "auth.status.title": () => "Clés API",
  "auth.status.subtitle": () => "Source active pour chaque provider",
  "auth.source.environment": () => "variable d'environnement",
  "auth.source.invalidEnvironment": () => "variable d'environnement invalide (valeur d'exemple)",
  "auth.source.secureStorage": () => "stockage sécurisé",
  "auth.source.locked": () => "stockage sécurisé, verrouillé",
  "auth.source.notConfigured": () => "non configurée",
  "auth.placeholder": () => "Cette valeur ressemble à un exemple, pas à une véritable clé API.",
  "auth.placeholderEnv": ({ envName }) =>
    `${envName} contient une valeur d’exemple invalide. Corrige-la ou supprime-la avant de relancer Reqraft.`,
  "alias.shellUnknown": () => "Shell non reconnu. Shells supportés : Bash, Zsh, Fish, PowerShell.",
  "alias.configUnknown": () => "Impossible de déterminer le fichier de configuration du shell.",
  "alias.setUsage": () => `Usage : ${commandName()} alias set <nom>`,
  "alias.removeUsage": () => `Usage : ${commandName()} alias remove <nom>`,
  "alias.usage": () => `Usage : ${commandName()} alias set|remove|list [nom]`,
  "alias.add": ({ name }) => `Alias à ajouter : ${name}`,
  "alias.remove": ({ name }) => `Alias à supprimer : ${name}`,
  "alias.shell": ({ shell }) => `Shell : ${shell}`,
  "alias.file": ({ path }) => `Fichier : ${path}`,
  "alias.lineReplaced": ({ name, line, text }) =>
    `« ${name} » est déjà défini ligne ${String(line)}. Cette ligne sera remplacée :\n  ${text}`,
  "alias.lineHidden": ({ name, line, text }) =>
    `« ${name} » est déjà défini ligne ${String(line)}. Cette définition n'aura plus d'effet :\n  ${text}`,
  "alias.dryRun": () => "\n[--dry-run] Aucune modification appliquée.",
  "alias.plannedContent": () => "Contenu prévu :",
  "alias.confirmApply": () => "Appliquer la modification ? (o/N) ",
  "cli.agents.description": () => "Branche Reqraft sur Codex et Claude Code (Ctrl+G)",
  "cli.agents.enable": () => "Activer les agents installés et pris en charge",
  "cli.agents.disable": () => "Retirer les lignes de Reqraft du fichier du shell",
  "cli.agents.print": () => "Afficher les lignes à copier soi-même",
  "cli.agents.prompt": () => "Afficher la consigne à donner à ton agent",
  "cli.agents.yes": () => "Ne pas demander de confirmation",
  "cli.agents.shell": () => "Shell à utiliser (zsh, bash, fish, powershell)",
  "cli.edit.description": () =>
    "Réécrit un fichier sur place : l'éditeur que Codex et Claude Code ouvrent avec Ctrl+G",
  "cli.edit.file": () => "Fichier à réécrire",
  "cli.edit.yes": () => "Remplacer sans demander",
  "agents.heading": ({ shell, file }) => `Agents IA · shell ${shell} (${file})`,
  "agents.headingNoShell": () => "Agents IA",
  "agents.shellUnknown": () =>
    "Shell non reconnu : Reqraft sait écrire pour zsh, bash, fish et PowerShell. Précise-le avec --shell.",
  "agents.notFound": () => "non trouvé",
  "agents.on": () => "activé",
  "agents.off": () => "non activé",
  "agents.defined": ({ line }) => `déjà défini ligne ${String(line)}`,
  "agents.connectedByOwn": ({ command, path, line }) =>
    `« ${command} » passe déjà par Reqraft, d'après sa définition ligne ${String(line)} de ${path}.`,
  "agents.reason.noEditor": () => "pas pris en charge : n'ouvre pas d'éditeur externe",
  "agents.reason.sendsDirectly": () =>
    "pas pris en charge : son éditeur envoie le prompt sans le rendre",
  "agents.reason.noArguments": () => "pas pris en charge : n'accepte qu'un éditeur sans argument",
  "agents.reason.unverified": () => "pas encore pris en charge : non vérifié",
  "agents.alsoSupported": ({ agents }) => `Aussi pris en charge, une fois installés : ${agents}.`,
  "agents.linesFor": ({ file }) => `Ces lignes vont dans ${file} :`,
  "agents.choose": () => "Que faire ?",
  "agents.choice.write": () => "Les ajouter pour moi",
  "agents.choice.print": () => "Je les copie moi-même",
  "agents.choice.prompt": () => "Copier une consigne pour mon agent",
  "agents.choice.later": () => "Plus tard",
  "agents.confirm": ({ file }) => `Ajouter ces lignes à ${file} ? (O/n) `,
  "agents.enabledDone": ({ agents, file }) => `✓ ${agents} : activé dans ${file}.`,
  "agents.howTo": ({ shortcut }) =>
    `Ouvre un nouvel onglet de terminal, tape ton texte dans l'agent, puis ${shortcut}.`,
  "agents.disabledDone": ({ file }) => `Lignes de Reqraft retirées de ${file}.`,
  "agents.nothingToEnable": () =>
    "Rien à activer : aucun agent pris en charge n'est installé, ou ils sont déjà activés.",
  "agents.pasteHint": ({ file }) =>
    `Colle ces lignes à la fin de ${file}, puis ouvre un nouvel onglet de terminal.`,
  "agents.promptCopied": () =>
    "Consigne copiée : colle-la dans Codex ou Claude Code, l'agent fera le reste.",
  "agents.promptCopyFailed": () => "Copie impossible ; la voici :",
  "agents.tip": () =>
    `Nouveau : Ctrl+G dans Codex et Claude Code. Active-le avec « ${commandName()} agents ».`,
  "agents.setupPrompt": ({ version }) =>
    [
      "Configure Reqraft pour Ctrl+G sur cette machine :",
      `1. Vérifie \`${commandName()} --version\` ; s'il manque ou précède la ${version}, installe-le avec \`npm install -g @reqraft/cli\`.`,
      `2. Lance \`${commandName()} agents --enable --yes\`, puis montre-moi sa sortie.`,
      "Ne modifie rien d'autre.",
    ].join("\n"),
  "edit.rewriting": () => "Reqraft réécrit ton brouillon…",
  "edit.inApp": () =>
    "Relecture dans l'app Reqraft. Échap, ici ou dans la capsule, laisse ton brouillon tel quel.",
  "edit.before": () => "avant",
  "edit.after": () => "après",
  "edit.keep": () => "garder",
  "edit.retry": () => "relancer",
  "edit.cancel": () => "annuler",
  "edit.empty": () => "Le brouillon est vide : rien à réécrire.",
  "edit.failedReturn": () => "Entrée pour revenir à ton brouillon, inchangé.",
  "alias.confirmRemove": () => "Confirmer la suppression ? (o/N) ",
  "alias.cancelled": () => "Modification annulée.",
  "alias.removalCancelled": () => "Suppression annulée.",
  "alias.added": ({ name, command }) =>
    `Alias '${name}' ajouté. Recharge ton shell ou exécute : ${command}`,
  "alias.removed": ({ name, command }) =>
    `Alias '${name}' supprimé. Recharge ton shell ou exécute : ${command}`,
  "alias.powershellPolicy": () =>
    "Si PowerShell répond que l'exécution de scripts est désactivée, autorise tes propres scripts : Set-ExecutionPolicy -Scope CurrentUser RemoteSigned",
  "alias.none": () => "Aucun alias configuré.",
  "init.localProvider": () => "Serveur local compatible OpenAI",
  "init.keyNotRequired": () => "Aucune variable de clé API nécessaire.",
  "init.keyDetected": ({ envName }) => `${envName} détectée.`,
  "init.keyNotDetected": ({ envName }) => `${envName} non détectée.`,
  "init.currentSession": () => "Session actuelle",
  "init.currentAndPermanent": () => "Session actuelle et configuration permanente",
  "init.permanent": () => "Configuration permanente",
  "init.userPermanent": () => "Configuration utilisateur permanente",
  "init.restartTerminal": () => "Relance ton terminal pour une configuration permanente.",
  "init.placeholderKey": () => "ta-clé",
  "init.summary": () => "Configuration Reqraft",
  "init.apiKey": () => "Clé API",
  "init.copyAuto": () => "Copie auto.",
  "init.streaming": () => "Streaming",
  "init.maxOutput": () => "Sortie max.",
  "init.telemetry": () => "Télémétrie",
  "init.disabled": () => "désactivée",
  "init.yes": () => "oui",
  "init.no": () => "non",
  "init.keyVariable": () => "Variable clé",
  "init.none": () => "aucune",
  "init.providerName": () => "Nom provider",
  "init.keySetup": () => "Clé API à configurer",
  "init.keyRequiredNote": () =>
    "La configuration est enregistrée, mais la connexion au provider nécessite encore une clé.",
  "init.secureMethod": () => "Méthode recommandée, avec le coffre-fort sécurisé du système :",
  "init.envAlternative": () => "Alternative par variable d'environnement :",
  "init.cancelled": () => "Initialisation annulée.",
  "init.overwriteDefaults": () =>
    "Une configuration Reqraft existe déjà. Confirmer l'écrasement avec les valeurs par défaut ?",
  "init.overwrite": () => "Confirmer l'écrasement de la configuration existante ?",
  "init.nextAction": () => "Que souhaites-tu faire ?",
  "init.save": () => "Enregistrer la configuration",
  "init.modify": () => "Modifier un choix",
  "init.cancel": () => "Annuler",
  "init.continueHow": () => "Comment souhaites-tu continuer ?",
  "init.showInstructions": () => "Afficher les instructions de configuration",
  "init.continueWithoutKey": () => "Continuer sans clé pour le moment",
  "init.backProvider": () => "Revenir au choix du provider",
  "init.copyQuestion": () => "Copier automatiquement le résultat dans le presse-papiers ?",
  "init.uiLanguage": () => "Langue interface",
  "init.uiLanguageQuestion": () => "Quelle langue utiliser pour l'interface Reqraft ?",
  "init.outputLanguage": () => "Langue générée",
  "init.outputLanguageQuestion": () => "Dans quelle langue générer les prompts ?",
  "init.outputLanguageAuto": () => "Auto - conserver la langue de l'entrée",
  "init.outputLanguageCustom": () => "Autre langue",
  "init.outputLanguageCustomPrompt": () => "Langue de sortie",
  "init.languageAuto": () => "Auto - suivre la locale du système",
  "init.languageEnglish": () => "English",
  "init.languageFrench": () => "Français",
  "init.streamQuestion": () =>
    "Afficher progressivement la réponse lorsque le provider le permet ?",
  "init.subtitle": () => "Configuration guidée",
  "init.intro": () => "Configure ton provider, ton modèle et tes préférences locales.",
  "init.security": () => "Aucun prompt ni aucune clé API ne sera écrit dans config.json.",
  "init.existingTitle": () => "Configuration existante",
  "init.existing": () => "Une configuration Reqraft existe déjà.",
  "init.modifyExisting": () => "Modifier la configuration existante",
  "init.resetDefaults": () => "Recommencer avec les valeurs par défaut",
  "init.showConfig": () => "Afficher la configuration",
  "init.providerQuestion": () => "Quel provider souhaites-tu utiliser ?",
  "init.noProvider": () => "Aucun provider disponible.",
  "init.internalProviderId": () => "Identifiant interne du provider",
  "init.customProviderName": () => "Nom personnalisé du provider",
  "init.localServer": () => "Serveur local",
  "init.apiKeyEnv": () => "Nom de la variable d'environnement qui contient la clé (optionnel)",
  "init.customHeaders": () =>
    "Headers personnalisés JSON (optionnel, écrits en clair dans config.json)",
  "init.modelId": () => "Identifiant du modèle",
  "init.modelRequired": () => "Indique l'identifiant du modèle à utiliser.",
  "init.manualModel": () => "Saisir un identifiant manuellement",
  "init.modelQuestion": () => "Quel modèle souhaites-tu utiliser ?",
  "init.installedModelQuestion": () => "Quel modèle installé souhaites-tu utiliser ?",
  "init.localServersTitle": () => "Serveurs locaux",
  "init.localServerFound": ({ server, baseUrl, count }) =>
    `${server} détecté sur ${baseUrl} : ${frenchModelCount(count)}.`,
  "init.localServerMissing": ({ server, baseUrl }) => `${server} ne répond pas sur ${baseUrl}.`,
  "init.localServersNone": () =>
    "Aucun serveur local ne répond. Installe Ollama (https://ollama.com) ou démarre le serveur de LM Studio, ou indique ci-dessous l’adresse de ton serveur.",
  "init.localServerQuestion": () => "Quel serveur local utiliser ?",
  "init.localServerChoice": ({ server, count }) => `${server} (${frenchModelCount(count)})`,
  "init.localNoModel": ({ server }) => `Aucun modèle de conversation n’est installé sur ${server}.`,
  "init.localUnreachable": ({ baseUrl }) =>
    `Impossible de lister les modèles de ${baseUrl} : le serveur ne répond pas.`,
  "init.localRecommendation": ({ model, memoryGb, minGb, maxGb }) =>
    `Pour cette machine (${String(memoryGb)} Go de mémoire), Reqraft recommande ${model}, ${frenchNumber(minGb)} à ${frenchNumber(maxGb)} Go à télécharger :`,
  "init.localLmStudioSearch": ({ searchTerm }) =>
    `Dans LM Studio, cherche « ${searchTerm} », télécharge-le puis charge-le.`,
  "init.defaultProfile": () => "Profil par défaut",
  "init.level": () => "Niveau",
  "init.timeoutQuestion": () => "Timeout en millisecondes",
  "init.timeoutInvalid": () => "Le timeout doit être un entier strictement positif.",
  "init.savedMismatch": () => "La configuration relue ne correspond pas aux choix enregistrés.",
  "init.saved": () => "Configuration enregistrée avec succès.",
  "init.active": () => "Configuration active",
  "init.connectionQuestion": () => "Tester maintenant la connexion au provider ?",
  "init.connectionSuccess": ({ durationMs }) => `Connexion réussie en ${String(durationMs)} ms.`,
  "init.connectionFailed": ({ reason }) => `Test de connexion échoué : ${reason}`,
  "init.keyOptional": () => "facultative",
  "init.keyDetectedIn": ({ envName }) => `détectée dans ${envName}`,
  "init.keyNotDetectedIn": ({ envName }) => `non détectée dans ${envName}`,
  "init.headersInvalid": () => "Les headers personnalisés doivent être un objet JSON.",
  "init.idInvalid": () => "L'identifiant n'accepte que des minuscules, des chiffres et des tirets.",
  "init.baseUrlInvalid": () => "L'URL de base doit commencer par http:// ou https://.",
  "init.apiKeyEnvInvalid": () =>
    "Donne le nom de la variable, pas la clé : lettres, chiffres et tirets bas, comme GATEWAY_API_KEY.",
  "init.yourChoice": () => "Ton choix",
  "init.invalidChoice": () => "Choix invalide.",
  "init.yesByDefault": () => "O/n",
  "init.noByDefault": () => "o/N",
  "init.yesNo": () => "Réponds par oui ou non.",
  "tui.loading": () => "chargement",
  "tui.configuration": () => "Configuration",
  "tui.loadingConfig": () => "chargement",
  "tui.loadingConfigBody": () => "Chargement de la configuration Reqraft...",
  "tui.originalPrompt": () => "Prompt original",
  "tui.improvedPrompt": () => "Prompt amélioré",
  "tui.generation": () => "Génération",
  "tui.explanation": () => "Explication",
  "tui.copyToast": () => "Résultat copié dans le presse-papiers.",
  "tui.empty": () => "Aucun résultat pour le moment.",
  "tui.generateHint": () => "Appuie sur Ctrl+G pour générer.",
  "tui.generating": () => "Génération en cours...",
  "tui.preparing": () => "Préparation de la requête.",
  "tui.receiving": () => "Réception du résultat propre.",
  "tui.receivingTokens": () => "réception des tokens...",
  "tui.ready": () => "prêt",
  "tui.profile": () => "profil",
  "tui.level": () => "niveau",
  "tui.provider": () => "provider",
  "tui.model": () => "modèle",
  "tui.changeProfile": () => "Changer de profil",
  "tui.changeLevel": () => "Changer de niveau",
  "tui.changeProvider": () => "Changer de provider",
  "tui.changeModel": () => "Changer de modèle",
  "tui.help": () => "Aide",
  "tui.navigationCompact": () => "  ↑↓ · Entrée · Esc",
  "tui.navigation": () => "  ↑↓ naviguer · Entrée choisir · Esc fermer",
  "tui.shortcut.generate": () => "^G Générer",
  "tui.shortcut.profile": () => "^P Profil",
  "tui.shortcut.level": () => "^L Niveau",
  "tui.shortcut.provider": () => "^I Provider",
  "tui.shortcut.model": () => "^O Modèle",
  "tui.shortcut.diff": () => "^D Diff",
  "tui.shortcut.explain": () => "^E Explication",
  "tui.shortcut.copy": () => "^Y Copier",
  "tui.shortcut.paste": () => "^V Coller",
  "tui.shortcut.reset": () => "^R Reset",
  "tui.shortcut.focus": () => "Tab Focus",
  "tui.tagline": () => " atelier de formulation",
  "tui.helpTitle": () => "Aide Reqraft",
  "tui.helpGenerate": () => "Ctrl+G génère. Ctrl+C interrompt une génération ou quitte.",
  "tui.helpPickers": () => "Ctrl+P, Ctrl+L, Ctrl+I et Ctrl+O ouvrent les sélecteurs.",
  "tui.helpViews": () => "Ctrl+D affiche le diff. Ctrl+E affiche les explications.",
  "tui.helpFocus": () => "Tab change le focus entre prompt et résultat.",
  "tui.helpClose": () => "Esc ferme cette aide.",
  "profile.autoDetection": () => "auto (détection)",
  "input.linesWords": ({ lines, words }) =>
    `${String(lines)} ${lines === 1 ? "ligne" : "lignes"} · ${String(words)} ${words === 1 ? "mot" : "mots"}`,
  "result.pending": () => "en attente",
  // The app shows the errors that name no command, and its windows say « vous »
  // where the terminal says « tu »: those address nobody.
  "error.apiKeyRejected.title": () => "Clé API refusée",
  "error.apiKeyRejected.message": ({ provider }) => `La clé API ${provider} a été refusée.`,
  "error.apiKeyRejected.action": ({ provider }) =>
    `Lance « ${commandName()} auth login ${provider} » ou vérifie la variable d’environnement correspondante.`,
  "error.apiKeyRejected.endpointAction": () =>
    "Vérifie la variable qui contient la clé de cet endpoint : celle que nomme apiKeyEnv dans config.json, ou RP_OPENAI_COMPATIBLE_API_KEY.",
  "error.apiKey.variableAction": ({ envName }) =>
    `Mets une clé valide dans la variable d’environnement ${envName}, puis réessaie.`,
  "error.credit.title": () => "Crédit insuffisant",
  "error.credit.message": ({ provider }) => `Le compte ${provider} n’a plus de crédit.`,
  "error.credit.action": () => "Recharger le compte provider avant de réessayer.",
  "error.spendLimit.title": () => "Plafond de dépenses atteint",
  "error.spendLimit.message": ({ provider }) =>
    `Le compte ${provider} a atteint son plafond de dépenses.`,
  "error.spendLimit.action": () =>
    "Relever ce plafond dans le compte, ou attendre qu’il reparte à zéro.",
  "error.textTooLong.title": () => "Trop long pour ce modèle",
  "error.textTooLong.message": () =>
    "Le texte, avec la place prévue pour la réponse, dépasse ce que ce modèle accepte.",
  "error.textTooLong.action": () =>
    "Raccourcir le texte, choisir un modèle qui en accepte davantage, ou baisser la limite de sortie si elle a été fixée.",
  "error.outputLimitRefused.title": () => "Limite de sortie refusée",
  "error.outputLimitRefused.message": () => "Ce modèle n’accepte pas la limite de sortie demandée.",
  "error.outputLimitRefused.action": () =>
    `Donnes-en une plus basse avec --max-output-tokens, ou pour toutes les demandes avec « ${commandName()} config set maxOutputTokens <nombre> ».`,
  "error.accessDenied.action": ({ provider }) =>
    `Vérifier les droits de la clé et les limites du compte chez ${provider}. Un pays ou un texte non accepté donne la même réponse.`,
  "error.rateLimit.title": () => "Limite de requêtes atteinte",
  "error.rateLimit.message": ({ provider }) => `${provider} limite temporairement les requêtes.`,
  "error.rateLimit.action": () => "Patienter quelques secondes, puis régénérer.",
  "error.unavailable.title": () => "Provider indisponible",
  "error.unavailable.message": ({ provider }) => `${provider} est temporairement indisponible.`,
  "error.unavailable.action": () => "Réessayer dans quelques instants.",
  "error.modelUnknown.title": () => "Modèle introuvable",
  "error.modelUnknown.message": ({ provider, model }) =>
    `Le modèle « ${model} » n’existe pas chez ${provider}, ou ce compte ne peut pas s’en servir pour écrire.`,
  "error.modelUnknown.action": () =>
    `Choisis-en un autre avec --model, ou pour toutes les demandes avec « ${commandName()} config set defaultModel <modèle> ».`,
  "error.modelUnknown.list": () => `« ${commandName()} models » en propose.`,
  "error.endpointNotFound.title": () => "Adresse introuvable",
  "error.endpointNotFound.message": ({ provider, httpStatus }) => {
    const status = httpStatus === undefined ? "" : ` (HTTP ${String(httpStatus)})`;
    return `${provider} ne trouve rien à l’adresse configurée${status}.`;
  },
  "error.endpointNotFound.action": () =>
    `Vérifie l’adresse avec « ${commandName()} init », ou dans la variable d’environnement RP_OPENAI_COMPATIBLE_BASE_URL : elle finit souvent par /v1. Si elle est juste, essaie un autre modèle avec --model.`,
  "error.rejected.title": () => "Requête refusée",
  "error.rejected.message": ({ provider, httpStatus }) =>
    `Requête refusée par ${provider} (HTTP ${String(httpStatus)}).`,
  "error.rejected.action": () =>
    `Vérifie le modèle et la configuration avec « ${commandName()} doctor », puis réessaie.`,
  "error.missingKey.title": () => "Clé API absente",
  "error.missingKey.message": ({ provider }) => `Aucune clé API n’est configurée pour ${provider}.`,
  "error.missingKey.action": ({ provider, envName }) =>
    `Lance « ${commandName()} auth login ${provider} » pour l’ajouter, ou mets-la dans la variable d’environnement ${envName}.`,
  "error.keyLocked.title": () => "Clé API verrouillée",
  "error.keyLocked.message": ({ provider }) =>
    `Le trousseau du système contient la clé API ${provider}, mais ne l’a pas donnée.`,
  "error.keyLocked.action": () =>
    "Déverrouiller le trousseau, ou accepter quand le système demande l’accès, puis réessayer.",
  "error.missingEndpoint.title": () => "Adresse absente",
  "error.missingEndpoint.message": () =>
    "Aucune adresse n’est configurée pour l’endpoint compatible.",
  "error.missingEndpoint.action": () =>
    `Lance « ${commandName()} init » pour l’ajouter, ou mets-la dans la variable d’environnement RP_OPENAI_COMPATIBLE_BASE_URL.`,
  "error.endpointInvalid.title": () => "Adresse invalide",
  "error.endpointInvalid.message": () =>
    "L’adresse de l’endpoint compatible doit commencer par http:// ou https://.",
  "error.endpointInvalid.action": () =>
    `Lance « ${commandName()} init » pour la corriger, ou corrige la variable d’environnement RP_OPENAI_COMPATIBLE_BASE_URL.`,
  "error.request.cancelled": () => "Génération interrompue.",
  "error.request.timeout": ({ timeoutMs }) =>
    `Le provider n’a pas répondu dans le délai de ${String(timeoutMs)} ms.`,
  "error.request.stalled": ({ timeoutMs }) =>
    `Le provider s’est interrompu en pleine réponse : plus rien reçu pendant ${String(timeoutMs)} ms.`,
  "error.request.timeoutUnknown": () => "Le provider n’a pas répondu dans le délai imparti.",
  "error.request.timeoutLocalAction": () =>
    `Un modèle local se charge peut-être encore : réessaie dans un instant. Si cela se répète, augmente le délai de réponse avec « ${commandName()} config set timeoutMs 120000 ».`,
  "error.modelNotInstalled.message": ({ model, provider }) =>
    `Le modèle « ${model} » n’est pas installé sur ${provider}.`,
  "error.modelNotPulled.action": ({ model }) =>
    `Télécharge-le avec « ollama pull ${model} », ou choisis un modèle installé avec « ${commandName()} init ».`,
  "error.result.empty": () =>
    "Le modèle n’a renvoyé aucun texte exploitable. Réessayer, avec une limite de sortie supérieure ou un autre modèle si besoin.",
  "error.internal.unexpected": () => "Une erreur inattendue est survenue.",
  "error.clipboard.read": () => "Impossible de lire le presse-papiers.",
  "error.clipboard.write": () => "Impossible d'écrire dans le presse-papiers.",
  "error.input.file": ({ path }) => `Impossible de lire le fichier ${path}.`,
  "error.input.fileNotText": ({ path }) =>
    `${path} n'est pas un fichier texte, ou n'est pas enregistré en UTF-8. Rien n'a été envoyé. Enregistre-le en UTF-8, puis recommence.`,
  "error.input.stdinNotText": () =>
    "Ce que Reqraft a reçu n'est pas du texte en UTF-8. Rien n'a été envoyé. Enregistre ton texte en UTF-8 dans un fichier, puis donne-le avec --file.",
  "error.config.invalid": ({ path }) => `Le fichier de configuration est invalide : ${path}.`,
  "error.config.invalidKeys": ({ keys, path }) =>
    `Cette version de Reqraft ne sait pas lire ${keys} dans le fichier de configuration : ${path}.`,
  "error.config.setAgain": ({ key }) =>
    `Redéfinis cette clé avec « ${commandName()} config set ${key} <valeur> », ou repars de zéro avec « ${commandName()} init --reset ».`,
  "error.config.correct": () =>
    `Corrige le fichier, ou repars de zéro avec « ${commandName()} init --reset ».`,
  "error.config.valueInvalid": ({ key, expected }) =>
    `Valeur invalide pour ${key}. Valeur attendue : ${expected}.`,
  "error.config.positiveInteger": () => "un nombre entier supérieur à 0",
  "error.config.modelId": () => "l'identifiant d'un modèle",
  "error.runtime.optionInvalid": ({ label }) => `${label} doit être un entier strictement positif.`,
  "error.alias.nameEmpty": () => "Le nom de l'alias ne peut pas être vide.",
  "error.alias.nameInvalid": ({ name }) =>
    `Le nom d'alias « ${name} » contient des caractères invalides.`,
  "error.alias.nameReserved": ({ name }) => `Le nom d'alias « ${name} » est réservé ou dangereux.`,
  "error.alias.exists": ({ name, path }) => `L'alias « ${name} » existe déjà dans ${path}.`,
  "error.alias.nameTaken": ({ name, path, line, text }) =>
    `« ${name} » est déjà défini ligne ${String(line)} de ${path} : ${text}\nChoisis un autre nom, ou retire cette définition.`,
  "error.alias.notFound": ({ name, path }) => `L'alias « ${name} » n'existe pas dans ${path}.`,
  "error.agents.shellUnknown": () =>
    "Shell non reconnu : Reqraft sait écrire pour zsh, bash, fish et PowerShell.",
  "error.agents.unknown": ({ agent }) => `Agent inconnu : ${agent}.`,
  "error.agents.unsupported": ({ agent }) => `Reqraft ne prend pas encore ${agent} en charge.`,
  "error.agents.commandDefined": ({ command, variable, path, line }) =>
    `« ${command} » est déjà défini ligne ${String(line)} de ${path}. Reqraft n'y touche pas : pour s'y brancher, cette définition doit régler ${variable} sur « ${commandName()} edit ».`,
  "error.shell.fileEncoding": ({ path, line }) =>
    `${path} n'est pas enregistré en UTF-8 (voir ligne ${String(line)}), et le modifier l'abîmerait. L'enregistrer en UTF-8, puis recommencer.`,
  "error.shell.fileUnwritable": ({ path }) =>
    `Impossible d'écrire dans ${path}. Rien n'a été modifié : vérifier les droits de ce fichier, puis recommencer.`,
  "error.shell.blockDamaged": ({ path, line, begin, end }) =>
    `Un bloc de Reqraft est abîmé dans ${path} : voir ligne ${String(line)}. Il doit commencer par « ${begin} », finir par « ${end} » et n'apparaître qu'une fois. Rien n'a été modifié : corriger le fichier, puis recommencer.`,
  "error.profile.unknown": ({ profile }) => `Profil inconnu : ${profile}.`,
  "error.profile.unusable": ({ path, reason }) =>
    `Le profil ${path} n’est pas utilisable. ${reason}`,
  "error.profile.fileExists": ({ path }) =>
    `${path} existe déjà : rien n'a été écrit. Déplace ou renomme ce fichier, puis recommence.`,
  "error.profile.notDeleted": ({ path }) => `Impossible de supprimer ${path}.`,
  "error.profile.notOpened": ({ path }) =>
    `Aucune application n'a pu ouvrir ce fichier. Il est ici : ${path}`,
  "error.level.invalid": ({ level }) =>
    `Niveau invalide : ${level}. Choisis minimal, standard ou complete.`,
  "error.fidelity.invalid": ({ fidelity }) =>
    `Mode de fidélité invalide : ${fidelity}. Choisis permissive, balanced ou strict.`,
  "error.provider.unsupported": ({ provider }) => `Provider non supporté : ${provider}.`,
  "error.listedBy": ({ command }) => `« ${commandName()} ${command} » liste ceux qui existent.`,
  "error.provider.network": ({ provider }) =>
    `${provider} est inaccessible. Vérifier la connexion réseau et la base URL du provider, puis réessayer.`,
  "error.provider.silent": ({ provider }) =>
    `${provider} n’a rien envoyé pendant 5 minutes. Reqraft ne peut pas attendre plus longtemps, quel que soit le délai réglé. Choisir un modèle plus rapide, ou raccourcir le texte.`,
  "error.credential.placeholder": () =>
    "Cette valeur ressemble à un exemple, pas à une véritable clé API.",
  "error.credential.controlCharacter": () =>
    "Cette clé contient un retour à la ligne ou un autre caractère invisible. La copier de nouveau, puis réessayer.",
  "error.credential.controlCharacterEnv": ({ envName }) =>
    `La clé de ${envName} contient un retour à la ligne ou un autre caractère invisible. La copier de nouveau, puis réessayer.`,
  "error.credential.placeholderEnv": ({ envName }) =>
    `${envName} contient une valeur d’exemple invalide. La corriger ou la supprimer avant de relancer Reqraft.`,
  "error.credential.storage": ({ provider, envName }) =>
    `Le stockage sécurisé n'est pas disponible pour ${provider}. Utiliser plutôt la variable d'environnement ${envName}.`,
  "error.credential.storageTimeout": ({ provider, seconds }) =>
    `Le trousseau du système n’a pas répondu en ${String(seconds)} secondes pour la clé ${provider}. Déverrouiller le trousseau, puis réessayer.`,
  "error.command.extraArguments": ({ command, extra }) =>
    `« ${command} » n’accepte pas « ${extra} ».`,
  "error.command.keyArgument": ({ command }) =>
    `« ${command} » ne prend que le provider : la clé est demandée ensuite, sans s’afficher.`,
  "error.command.available": ({ commands }) => `Possible ici : ${commands}.`,
  "error.command.quoteText": ({ firstWord }) =>
    `Pour reformuler un texte qui commence par « ${firstWord} », mets-le entier entre guillemets.`,
  "profile.clean.description": () =>
    "Correction orthographique, grammaticale et légère clarification sans enrichir.",
  "profile.code.description": () => "Optimisé pour les agents de développement logiciel.",
  "profile.debug.description": () => "Optimisé pour l'analyse et la correction de bugs.",
  "profile.expert.description": () =>
    "Transforme quelques mots en prompt complet, comme le ferait un spécialiste.",
  "profile.frontend.description": () => "Optimisé pour les demandes d'implémentation frontend.",
  "profile.review.description": () => "Optimisé pour les audits et revues de code.",
  "profile.web-design.description": () =>
    "Optimisé pour la conception visuelle, les landing pages et les interfaces.",
  "profile.writing.description": () =>
    "Reformulation de textes généraux : e-mails, messages, documents.",
  "model.gpt-4.1-mini.description": () => "Rapide et efficace pour le reprompting quotidien.",
  "model.gpt-5-mini.description": () =>
    "Meilleur compromis vitesse/intelligence pour les cas complexes.",
  "model.gpt-5-nano.description": () => "Version la plus rapide et la plus économique de GPT-5.",
  "model.gpt-5.1.description": () => "Modèle avancé pour le code et les tâches agentiques.",
  "model.claude-haiku-4-5.description": () =>
    "Rapide et fiable pour le reprompting avec sortie visible immédiate.",
  "model.claude-sonnet-4-5.description": () => "Alternative de qualité.",
  "model.mistral-small-latest.description": () => "Économique, mode non-thinking par défaut.",
  "model.deepseek-chat.description": () => "Efficace pour le code et les reformulations rapides.",
  "model.claude-sonnet-5.description": () =>
    "Meilleur compromis vitesse/intelligence pour les cas complexes.",
  "model.deepseek-v4-flash.description": () => "Économique, mode non-thinking par défaut.",
  "model.deepseek-v4-pro.description": () => "Alternative de qualité.",
  "model.mistral-small-2603.description": () =>
    "Efficace pour le code et les reformulations rapides.",
  "cli.invalidCommand": () =>
    `Commande ou option invalide. Utilise ${commandName()} --help pour l'aide.`,
  "cli.unknownOption": ({ option }) =>
    `Option inconnue : ${option}. Ajoute --help à la même commande pour voir ses options.`,
  "cli.unknownOptionSuggested": ({ option, suggestion }) =>
    `Option inconnue : ${option}. Voulais-tu dire ${suggestion} ?`,
  "cli.textWithDash": () =>
    `Un texte qui commence par un tiret se lit comme une option. Mets une espace devant : ${commandName()} " - corrige ce point".`,
  "cli.optionWithoutValue": ({ option }) => `${option} attend une valeur.`,
  "cli.missingArgument": ({ argument }) =>
    `Il manque <${argument}>. Ajoute --help à la même commande pour voir ce qu’elle attend.`,
  "cli.invalidLocale": () => "uiLocale invalide. Valeurs attendues : auto, en ou fr.",
  "opentui.entryMissing": () => "Entrée OpenTUI introuvable. Lance `pnpm build` puis réessaie.",
  "opentui.bunRequired": () =>
    `Le mode interactif a besoin de Bun, introuvable sur cette machine. Installe-le depuis https://bun.sh, puis réessaie. ${commandName()} "ta demande" fonctionne sans lui.`,
  "quality.good": () => "Qualité correcte",
  "quality.review": () => "Qualité à vérifier",
  "quality.risky": () => "Qualité risquée",
  "quality.statusGood": () => "correcte",
  "quality.statusReview": () => "à vérifier",
  "quality.statusRisky": () => "risquée",
  "quality.unsupportedAdditions": ({ additions }) => `Ajouts non demandés : ${additions}.`,
  "quality.disproportionateExpansion": () =>
    "La reformulation est nettement plus développée que la demande d'origine.",
  "quality.inventedPaths": ({ paths }: { paths: string }) =>
    `Chemins absents de ta demande : ${paths}.`,
  "quality.inventedCommands": ({ commands }: { commands: string }) =>
    `Commandes absentes de ta demande : ${commands}.`,
  "quality.alteredCodeBlocks": ({ blocks }: { blocks: string }) =>
    `Blocs de code modifiés ou absents de la reformulation : ${blocks}`,
  "quality.missingTechnicalTerms": ({ terms }: { terms: string }) =>
    `Termes techniques perdus dans la reformulation : ${terms}.`,
  "quality.structuralInflation": () =>
    "Ta demande est revenue sous forme de plan structuré ; vérifie que rien n'a été ajouté.",
  "quality.rewriteInstruction": () =>
    "Le modèle demande de reformuler ton texte au lieu de le reformuler directement.",
  "quality.outputTruncated": () => "La réponse a été coupée ; le texte est peut-être incomplet.",
  "quality.unstructuredResponse": () =>
    "Le provider a renvoyé une réponse non structurée ; le texte a été conservé.",
  "quality.modelWarning": ({ detail }) => detail,
  "quality.profileDetectionFallback": () =>
    "Le profil n'a pas pu être déterminé avec certitude ; le profil clean a été utilisé par défaut.",
  "addition.testimonials": () => "témoignages",
  "addition.faq": () => "FAQ",
  "addition.cta": () => "appel à l'action",
  "addition.pricing": () => "tarifs",
  "addition.footer": () => "pied de page",
  "addition.header": () => "en-tête",
  "addition.responsive": () => "responsive",
  "addition.seo": () => "SEO",
  "addition.animations": () => "animations",
  "addition.authentication": () => "authentification",
  "addition.database": () => "base de données",
  "addition.color_palette": () => "palette de couleurs",
  "addition.performance": () => "optimisation des performances",
  "tui.command.generate": () => "Générer",
  "tui.command.cancel": () => "Interrompre",
  "tui.command.exit": () => "Quitter",
  "tui.command.copy": () => "Copier",
  "tui.command.use": () => "Utiliser",
  "tui.agentDraft.hint": ({ use, exit }) =>
    `Brouillon de ton agent. ${use} renvoie la réécriture, ${exit} le laisse tel quel.`,
  "tui.command.reset": () => "Réinitialiser",
  "tui.command.toggleDiff": () => "Afficher le diff",
  "tui.command.explain": () => "Expliquer",
  "tui.command.profile": () => "Profil",
  "tui.command.level": () => "Niveau",
  "tui.command.model": () => "Modèle",
  "tui.command.palette": () => "Commandes",
  "tui.command.help": () => "Aide",
  "tui.command.focusNext": () => "Panneau suivant",
  "tui.command.focusPrevious": () => "Panneau précédent",
  "tui.command.close": () => "Fermer",
  "tui.command.provider": () => "Fournisseur",
  "tui.command.paste": () => "Coller",
  "tui.result.empty": () => "Rien de généré pour l'instant",
  "tui.result.loading": () => "Génération…",
  "tui.panel.prompt": () => "Prompt",
  "tui.panel.result": () => "Résultat",
  "tui.field.profile": () => "profil",
  "tui.field.level": () => "niveau",
  "tui.field.provider": () => "fournisseur",
  "tui.field.model": () => "modèle",
  "tui.turn.you": () => "toi",
  "tui.turn.reqraft": () => "reqraft",
  "tui.turn.user": () => "demande",
  "tui.turn.result": () => "résultat",
  "tui.turn.diff": () => "diff",
  "tui.turn.explain": () => "explication",
  "tui.turn.error": () => "erreur",
  "tui.header.ready": () => "prêt",
  "tui.header.preparing": () => "génération…",
  "tui.transcript.empty": () => "Écris une demande brute puis lance le reprompt.",
  "tui.toast.copied": () => "Résultat copié",
  "tui.toast.reset": () => "Session réinitialisée",
  "tui.toast.cancelled": () => "Génération annulée",
  "tui.secret.title": () => "Secret possible dans le prompt",
  "tui.secret.message": ({ kinds }) =>
    `Rien n'a été envoyé : le prompt contient ce qui ressemble à un secret (${kinds}).`,
  "tui.secret.action": () =>
    `Retire-le du prompt, ou ouvre l'interface avec « ${commandName()} --redact-secrets » pour masquer les secrets à l'envoi.`,
  "tui.tooSmall.title": () => "Terminal trop petit",
  "tui.tooSmall.body": () =>
    "Reqraft a besoin d'un peu plus d'espace pour afficher l'éditeur de manière fiable.",
  "tui.picker.current": () => "actif",
  "tui.picker.search": () => "recherche :",
  "tui.picker.searchHint": () => "tape pour filtrer",
  "tui.picker.noMatch.profile": () => "aucun profil ne correspond",
  "tui.picker.noMatch.level": () => "aucun niveau ne correspond",
  "tui.picker.noMatch.provider": () => "aucun fournisseur ne correspond",
  "tui.picker.noMatch.model": () => "aucun modèle ne correspond",
  "tui.picker.modelHint": () => "tape le nom du modèle",
  "tui.picker.useModel": ({ model }) => `Utiliser « ${model} »`,
  "tui.picker.range": ({ from, to, total }: { from: string; to: string; total: string }) =>
    `${from}–${to} sur ${total}`,
  "tui.palette.title": () => "Commandes",
  "tui.palette.searchPlaceholder": () => "Tape pour filtrer les commandes…",
  "tui.palette.noResult": () => "Aucune commande correspondante",
  "tui.palette.available": () => "disponibles",
  "tui.help.group.run": () => "Exécuter",
  "tui.help.group.settings": () => "Réglages",
  "tui.help.group.result": () => "Résultat",
  "tui.help.group.navigate": () => "Naviguer",
  "tui.result.streaming": () => "Génération…",
} satisfies MessageCatalogue;
