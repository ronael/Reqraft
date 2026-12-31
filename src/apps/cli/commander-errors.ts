import type { CommanderError } from "commander";
import type { Translator } from "@/i18n/translate.js";

// Commander words its refusals in English and hands nothing else over: the
// option, the suggestion and the argument are read from its sentences.
const UNKNOWN_OPTION =
  /^error: unknown option '([^]+?)'(?:\n\(Did you mean (?:one of )?(.+)\?\))?$/;
const OPTION_WITHOUT_VALUE = /^error: option '(?:-[a-z], )?(--[a-z-]+) .+' argument missing$/;
const MISSING_ARGUMENT = /^error: missing required argument '(.+)'$/;

function describeUnknownOption(
  given: string,
  suggestion: string | undefined,
  t: Translator,
): string {
  const [option = given] = given.split("=");
  // No option holds a blank: this is a text whose first character is a dash.
  if (/\s/.test(option)) return t("cli.textWithDash");
  return suggestion === undefined
    ? t("cli.unknownOption", { option })
    : t("cli.unknownOptionSuggested", { option, suggestion });
}

/** What Commander refused in the command line, said to the person who typed it. */
export function describeCommanderError({ message }: CommanderError, t: Translator): string {
  const [, unknownOption, suggestion] = UNKNOWN_OPTION.exec(message) ?? [];
  if (unknownOption !== undefined) return describeUnknownOption(unknownOption, suggestion, t);

  const option = OPTION_WITHOUT_VALUE.exec(message)?.[1];
  if (option !== undefined) return t("cli.optionWithoutValue", { option });

  const argument = MISSING_ARGUMENT.exec(message)?.[1];
  if (argument !== undefined) return t("cli.missingArgument", { argument });

  return t("cli.invalidCommand");
}
