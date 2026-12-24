/**
 * Le bandeau qui accompagne un remplacement.
 *
 * La capsule se cache pour rendre le clavier à l'application source, puis le
 * collage prend son temps : ramener l'application devant, envoyer la frappe,
 * laisser l'application insérer un texte parfois long. Rien ne disait, entre
 * les deux, que le remplacement était en cours. Le bandeau prend la place de
 * la capsule le temps du collage, puis confirme et rappelle comment annuler.
 *
 * Ce module porte ce que le processus principal (la fenêtre, la minuterie) et
 * le renderer (le rendu, le fondu) doivent partager au pixel et à la
 * milliseconde près.
 */

/** Hauteur de la pastille, que le placement aligne sur un bord de la capsule. */
export const REPLACE_NOTICE_PILL_HEIGHT = 30;

/**
 * La fenêtre qui porte la pastille.
 *
 * Plus grande qu'elle, transparente, et traversée par les clics : la marge
 * reçoit l'ombre, qu'une fenêtre au ras de la pastille couperait. La largeur
 * tient le libellé le plus long, nom d'application tronqué compris.
 */
export const REPLACE_NOTICE_WINDOW = { width: 480, height: 96 } as const;

/**
 * Le fondu, à l'entrée comme à la sortie : même durée, même courbe.
 *
 * Le processus principal ne cache la fenêtre qu'une fois ce temps écoulé :
 * plus tôt, la sortie serait coupée en plein fondu.
 */
export const REPLACE_NOTICE_FADE_MS = 200;

/**
 * Le temps de lecture de la confirmation, avant le fondu de sortie.
 *
 * De quoi lire « Remplacé dans … » et le raccourci pour annuler, sans laisser
 * le bandeau sur le texte qu'on vient de remplacer.
 */
export const REPLACE_NOTICE_READING_MS = 2600;
