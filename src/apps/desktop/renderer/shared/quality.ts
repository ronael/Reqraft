import type { RepromptResult } from "@/apps/desktop/shared/ipc-contract.js";
import type { Translate } from "./i18n.js";

/**
 * Ce que la capsule dit d'un résultat, en une ligne.
 *
 * Fonction pure et à part : le verdict est la seule chose que quelqu'un lit
 * avant de remplacer son texte, et il doit être testable sans rendre la
 * capsule. « Aucune invention détectée » devant un `src/auth/session.ts` que
 * personne n'a écrit serait exactement le mensonge que ce verdict existe pour
 * empêcher.
 *
 * L'ordre est celui de ce qu'on peut vérifier : un chemin ou une commande se
 * montrent, une restructuration se constate. Le pied reste compact, donc on
 * annonce la première trouvaille, pas un inventaire. Ses valeurs structurées
 * peuvent passer sur la ligne de détail sans concurrencer les métadonnées.
 */
export interface QualityFinding {
  /** Le mot du verdict : ce qui s'est passé. */
  label: string;
  /** La ligne en dessous : de quoi il s'agit précisément. */
  detail: string;
  /** Valeurs à préserver telles quelles, affichées séparément du texte traduit. */
  items?: string[];
}

export interface QualityVerdict extends QualityFinding {
  tone: RepromptResult["quality"]["status"];
}

/** Les contrôles portent sur la génération reçue, jamais sur une édition ultérieure. */
export function describeQualityVerdict(
  result: RepromptResult,
  finalText: string,
  t: Translate,
  sourceText = result.original,
): QualityVerdict {
  if (sourceText !== result.original) {
    return {
      label: t("capsule.sourceEditedVerdict"),
      detail: t("capsule.sourceEditedDetail"),
      tone: "review",
    };
  }
  if (finalText !== result.rewritten) {
    return { label: t("capsule.editedVerdict"), detail: t("capsule.editedDetail"), tone: "review" };
  }
  const { signals, status } = result.quality;
  const finding = describeQualityFinding(signals, t);
  if (finding !== null) return { ...finding, tone: status };
  if (
    signals.some(
      (signal) => signal.code === "disproportionate_expansion" && signal.severity !== "info",
    )
  ) {
    return {
      label: t("capsule.expansionDetected"),
      detail: t("capsule.expansionDetail"),
      tone: status,
    };
  }
  if (status !== "good") {
    return {
      label: t(status === "risky" ? "capsule.qualityRisky" : "capsule.qualityReview"),
      detail: t("capsule.checkResult"),
      tone: status,
    };
  }
  if (signals.length > 0) {
    return {
      label: t("capsule.informativeSignals"),
      detail: t("capsule.checkResult"),
      tone: status,
    };
  }
  return result.original === result.rewritten
    ? { label: t("capsule.textPreserved"), detail: t("capsule.textPreservedDetail"), tone: status }
    : { label: t("capsule.qualityGood"), detail: t("capsule.noInvention"), tone: status };
}

export function describeQualityFinding(
  signals: RepromptResult["quality"]["signals"],
  t: Translate,
): QualityFinding | null {
  const visible = signals.filter((signal) => signal.severity !== "info");
  if (visible.some((signal) => signal.code === "rewrite_instruction")) {
    return {
      label: t("capsule.rewriteInstruction"),
      detail: t("capsule.rewriteInstructionDetail"),
    };
  }
  // Par priorité, pas dans l'ordre du tableau : celui-ci suit l'ordre où les
  // détections tournent, qui n'a rien à voir avec ce qui aide le plus.
  const paths = visible.find((signal) => signal.code === "invented_paths");
  if (paths?.code === "invented_paths") {
    return {
      label: t("capsule.inventionDetected"),
      detail: t("capsule.inventedPaths", { list: paths.params.paths.join(", ") }),
    };
  }

  const commands = visible.find((signal) => signal.code === "invented_commands");
  if (commands?.code === "invented_commands") {
    return {
      label: t("capsule.inventionDetected"),
      detail: t("capsule.inventedCommands", { list: commands.params.commands.join(", ") }),
    };
  }

  // Avant les termes perdus : un bloc modifié en perd souvent, et c'est lui qu'il faut relire.
  const code = visible.find((signal) => signal.code === "altered_code_blocks");
  if (code?.code === "altered_code_blocks") {
    return {
      label: t("capsule.codeAltered"),
      detail: t("capsule.alteredCodeBlocks", { list: code.params.blocks.join(" · ") }),
    };
  }

  const missingTerms = visible.find((signal) => signal.code === "missing_technical_terms");
  if (missingTerms?.code === "missing_technical_terms") {
    return {
      label: t("capsule.technicalTermsMissing"),
      detail: t("capsule.missingTechnicalTerms", { list: missingTerms.params.terms.join(", ") }),
      items: missingTerms.params.terms,
    };
  }

  // Un autre mot : rien n'est « absent de la demande » ici, la demande a
  // changé de forme. Reprendre le même verdict enverrait chercher une invention
  // qui n'existe pas.
  return visible.some((signal) => signal.code === "structural_inflation")
    ? { label: t("capsule.restructured"), detail: t("capsule.structuralInflation") }
    : null;
}
