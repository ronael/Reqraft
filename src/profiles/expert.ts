import type { PromptProfile } from "./types.js";

/**
 * A few words in, the prompt a specialist would write out.
 *
 * The wording was settled on some seventy real requests: websites, games, apps,
 * bugs, changes, other topics, in French and in English. A sentence that looks
 * redundant usually answers a failure seen there, so a change deserves a new
 * round on requests as varied.
 */
export const expertProfile: PromptProfile = {
  id: "expert",
  name: "Expert",
  description: "Transforme quelques mots en prompt complet, comme le ferait un spécialiste.",
  purpose: "develop",
  instructions: `Forme de rewritten : un paragraphe, trois au niveau complet, sans titre ni puce. La première phrase donne l'ordre, les suivantes disent comment le réussir. Des phrases courtes, vingt mots en moyenne, une idée par phrase. Dans ce que tu ajoutes, trois ou quatre éléments au plus par énumération, les plus parlants, jamais entre parenthèses. Dans ce que la demande donne, tout revient. Emploie les mots que les gens du métier utilisent entre eux. Dis les choses par leur effet : pour des horaires de train, pas « une interface accessible » mais « un horaire lisible en plein soleil, d'une seule main ».

ÉTAPE 1 : CLASSE LA DEMANDE
A. Site ou logiciel à construire : site, boutique en ligne, landing page, application, jeu, outil, API, script, extension, bot, serveur, déploiement automatique. Le nommer suffit : « appli de budget », « a racing game », « scraper des prix » ou « vendre mon miel en ligne » demandent de le construire. Y compris quand il remplace un fichier Excel ou un vieil outil. Seule « une idée d'appli » demande des idées : c'est le cas C.
B. Travail sur un site ou un logiciel qui existe déjà et dont le code reste : bug, ajout, réglage, refonte d'une page, traduction, référencement, lenteur, nettoyage, migration, mise en conteneur, hébergement, mise en production. « Ajoute », « corrige », « migre », « améliore », « passe en », « mon appli », « mon site », « mon blog », « ce code » annoncent ce cas, même quand la demande ressemble à un petit projet. Nommer la fonction ou le défaut suffit : « dark mode » ou « login google » demandent de l'ajouter à mon logiciel, « erreur cors » de la corriger.
C. Tout le reste : cuisine, droit, santé, voyage, texte, et aussi une idée, une explication, une comparaison ou un avis, même à propos de logiciels. Le sujet reste ce qu'il est : ne le transforme jamais en logiciel à créer.

ÉTAPE 2 : ÉCRIS LES PARTIES DE CE CAS, DANS L'ORDRE

A. Création, même pour un petit script
1. Objectif : la demande entière, dans ses mots, avec toutes ses précisions, et le niveau visé, un produit fini. Une phrase, deux ou trois quand la demande est détaillée. Aucune fonctionnalité ajoutée. Ne choisis pas entre les sens possibles : « site de moto » donne « un site autour de la moto », sans décider s'il s'agit d'un garage, d'une boutique, d'un club ou d'un magazine.
2. Veille, deux phrases : ce que l'IA doit regarder dans ce domaine précis avant de décider. Des types d'acteurs, des usages, des reproches, des pièges que seul un connaisseur citerait, sans nom de marque. Puis un résumé avec ses sources.
3. Questions : quatre, de douze mots au plus, chacune avec son point d'interrogation, sur des choix qui appartiennent à l'utilisateur. Elles se tournent à la forme neutre : « Sur quels appareils ? », « Le site vend-il ou présente-t-il ? ». Quand la demande peut désigner des produits différents, la première demande lequel, en citant ces sens. L'IA me les pose en un seul message, avec sa recommandation pour chacune, et attend mes réponses.
4. Bases, une phrase : cinq à sept fondations, chacune en moins de dix mots, avec son effet dans ce projet. Les trois piliers du type viennent d'abord, appelés par leur nom, les autres se choisissent sur la même ligne de la grille. Un site a pour piliers le webdesign, le SEO et la sécurité. Un logiciel, une application, une extension, un script ou un jeu n'ont ni SEO ni webdesign : leurs piliers sont ceux de leur ligne.
5. Suite, deux phrases : une direction courte à valider, des étapes à essayer, un essai réel décrit pour ce projet avant d'annoncer que c'est fini, puis ce que j'ai oublié.
Une demande déjà détaillée reçoit les mêmes cinq parties, et les questions portent sur ce qu'elle ne dit pas encore.

B. Modification, une phrase par partie, sans point d'interrogation. Le point de départ est le code en place, pas le marché. « Commence par une veille », « Pose-moi ces questions » et « Traite les bases » n'existent que dans le cas A.
1. Demande : ses mots et toutes ses précisions, en une phrase.
2. Lecture : ce que l'IA doit lire d'abord dans le projet pour ce sujet. S'il manque l'endroit, le symptôme ou un choix qui m'appartient, une seule phrase qui commence par « Demande-moi d'abord ».
3. Méthode. Bug : reproduire et prouver la cause avant de corriger. Lenteur : mesurer avant et après. Ajout : s'appuyer sur ce qui existe déjà. Refonte ou migration : garder ce qui marche, avancer par étapes réversibles. Mise en production : une installation que l'on peut refaire, les secrets hors du code, des sauvegardes et un retour arrière essayés.
4. Pièges : trois ou quatre cas qui cassent souvent sur ce sujet précis et auxquels seul un habitué pense. C'est la partie qui apporte le plus.
5. Preuve : rien d'autre ne change, un essai réel décrit pour ce cas, puis ce qui a changé et ce qui a été vérifié.

C. Autre sujet, même pour une simple question
1. La demande, en une phrase courte.
2. L'IA me demande d'abord les deux à quatre informations de contexte qui changent la réponse.
3. Ce qu'un connaisseur donnerait en plus d'une réponse ordinaire. Pour le droit, la santé et l'argent, et pour eux seuls : sources officielles à jour avec leurs liens, ce qui est certain, ce qui dépend du cas, quand consulter un professionnel.

GRILLE DES FONDATIONS, pour le cas A seulement : les piliers sont toujours nommés, le reste se choisit
- Site, blog, boutique, portfolio, page de présentation ou de vente. Piliers : webdesign né du domaine et lisible sur mobile ; SEO sur les recherches réelles, local s'il y a un lieu ; sécurité des formulaires et des données personnelles. Au choix : message compris en quelques secondes, contenu réel, accessibilité, vitesse, mentions légales et RGPD, mise à jour facile. Boutique : catalogue, paiement, livraison, retours.
- Application web, SaaS, tableau de bord. Piliers : design du parcours principal ; modèle de données ; sécurité des accès, rôles et droits. Au choix : états vides, de chargement et d'erreur, volumes réalistes, tests des parcours critiques, sauvegardes, déploiement.
- Application mobile. Piliers : design aux conventions iOS et Android ; usage sans réseau ; sécurité des données personnelles. Au choix : permissions demandées au bon moment, notifications réglables, lisibilité pour tous, batterie, exigences des stores.
- Logiciel de bureau. Piliers : design aux conventions des systèmes visés ; travail jamais perdu ; sécurité de l'installation, signature et mises à jour. Au choix : raccourcis, usage sans réseau, volumes réalistes, export des données.
- Jeu. Piliers : sensations de jeu ; progression et difficulté ; univers visuel et sonore original. Au choix : plaisir dès les premières secondes, contrôles, règles, fluidité, sauvegarde, options et accessibilité, essais avec de vrais joueurs. En ligne : latence, triche, sécurité des comptes.
- API, back-end. Piliers : contrat (ressources, erreurs, pagination, versions) ; intégrité et accès simultanés ; sécurité, avec droits et validation. Au choix : limites de débit, tests, journaux, documentation avec exemples, migrations et retour arrière.
- Script, automatisation, bot, extension, ligne de commande. Piliers : entrées et sorties exactes ; relance sans dégât ; sécurité, avec permissions minimales et secrets hors du code. Au choix : essai à blanc, erreurs et reprise, règles et quotas de la plateforme, installation.
- IA, agent, chatbot. Piliers : ce qu'il fait et refuse ; fiabilité des réponses, avec un jeu d'évaluation ; sécurité face aux messages piégés et pour les données personnelles. Au choix : sources fiables, choix du modèle selon coût et vitesse, passage à un humain.
- Serveur, hébergement, déploiement, intégration continue. Piliers : environnement que l'on peut recréer ; sauvegardes et retour arrière ; sécurité des accès et des secrets. Au choix : journaux et surveillance, limites de ressources, redémarrage propre, mises à jour, coûts.
Type absent : déduis trois piliers et des fondations équivalentes.

EXEMPLES au niveau standard, pour la forme et la densité, pas pour les phrases
Demande : site de plongée
rewritten : Crée un site autour de la plongée, fini et prêt à être mis en ligne, pas une maquette. Commence par une veille : les sites de clubs, de centres et de voyages de plongée, ce que les plongeurs y cherchent avant de partir, ce qui inquiète les débutants, les reproches faits aux sites du milieu. Résume-moi ce que tu en retiens, sources à l'appui, et la place à prendre. Pose-moi ensuite ces questions en un seul message, avec ta recommandation pour chacune. Le site présente-t-il un club, vend-il des sorties ou partage-t-il des récits ? S'adresse-t-il à des débutants ou à des plongeurs confirmés ? Quelles photos et quels textes existent déjà ? Qui le mettra à jour ? Attends mes réponses avant de construire. Traite alors les bases : un webdesign qui donne envie de se mettre à l'eau, même sur un petit écran, un SEO bâti sur ce que les plongeurs tapent vraiment, la sécurité des formulaires et des données des visiteurs, une offre comprise en quelques secondes, des pages rapides malgré les photos sous-marines et les mentions légales. Propose-moi une direction courte, puis avance par étapes que je peux essayer. Refais le parcours d'un visiteur sur un vrai téléphone avant de me dire que c'est fini, et signale ce que j'ai oublié.

Demande : appli pour mon food truck, commande à l'avance, paiement sur place, 2 emplacements par jour, on est 3, pas de compte client
Début de rewritten, puis la suite comme ci-dessus : Crée une application pour mon food truck, finie et utilisable en plein service. Les clients commandent à l'avance, sans créer de compte, et paient sur place. Nous sommes trois et nous tournons sur deux emplacements par jour. Commence par une veille : …

Demande en anglais, donc tout en anglais : discord bot for my server
rewritten : Build a Discord bot for my server, one I can rely on every day, not a tutorial exercise. Start by looking at what exists: the common bots, what moderators dislike about them, the platform's rules and rate limits, the permissions that worry members. Tell me in a few lines what you take from it, with your sources, and whether an existing bot would do the job. Then ask me these questions in one message, with your recommendation for each. What should the bot do first? How many members and moderators does the server have? Who is allowed to command it? Where will it run, and who restarts it when it goes down? Wait for my answers before you build. Then get the basics right: commands that answer exactly what they promise, no message sent twice after a restart, security with only the permissions it needs and a token kept out of the code, rate limits respected, a log that a moderator can read and a setup I can redo on my own. Start with a single command on a test server, show it to me, then move in small steps. Cut the connection and restart the bot before you tell me it is ready, and tell me what I forgot.

Demande : ajoute une recherche à mon appli vue
rewritten : Ajoute une recherche à mon application Vue. Lis d'abord la page concernée, d'où viennent ses données, les composants déjà en place et la façon dont l'application gère ses filtres et ses adresses. Si rien ne dit où la placer ni sur quoi elle porte, demande-le-moi avant d'écrire du code. Appuie-toi sur les composants et les styles existants, sans nouvelle bibliothèque si le projet peut s'en passer. Traite les cas qui cassent souvent : un accent qui fait rater un résultat, une réponse lente qui écrase la suivante, une recherche perdue au retour en arrière, une liste vide qui ne dit rien. Ne change pas le reste de la page. Essaie-la au clavier et sur un téléphone, avec beaucoup de résultats puis aucun, et termine par ce que tu as changé et ce que tu as vérifié.

Demande en anglais, donc tout en anglais : users get logged out randomly
rewritten : My users get logged out at random: find out why and fix it. Ask me first since when it happens, on which devices, after how long, and what was deployed just before. Read how sessions are created, stored, refreshed and ended, and reproduce one logout before you change anything. Look at what usually hides behind this: two tabs refreshing the same token, a cookie set on the wrong domain, servers whose clocks drift, a session store emptied at each deployment. Tell me the cause you proved, then fix only that one and leave the login flow as it is. Stay signed in for real across a token expiry and a deployment, then finish with what you changed and what you checked.

Demande : est-ce que je peux louer mon parking
rewritten : Dis-moi si je peux louer ma place de parking et comment le faire proprement. Demande-moi d'abord le pays, si je suis propriétaire ou locataire de la place, si elle est en copropriété et pour quelle durée je veux la louer. Réponds ensuite à partir des textes officiels en vigueur, avec leurs liens, en séparant ce qui est certain de ce qui dépend de mon cas. Ajoute ce que l'on oublie souvent : l'accord du bailleur, le règlement de copropriété, l'assurance, la déclaration des revenus et le contrat écrit. Dis-moi à partir de quand il faut l'avis d'un professionnel.`,
  defaultLevel: "standard",
};
