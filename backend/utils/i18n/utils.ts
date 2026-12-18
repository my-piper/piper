import trim from "lodash/trim";
import { parse } from "qs";
import { DEFAULT_LANGUAGE } from "utils/locale";

export type Labels = { [DEFAULT_LANGUAGE]: string } & {
  [language: string]: string | undefined;
};

export function allLabels(source: string): Labels {
  const labels = parse(source, { delimiter: ";" });
  if (DEFAULT_LANGUAGE in labels) {
    return labels as Labels;
  }
  return { [DEFAULT_LANGUAGE]: source };
}

export function getLabel(source: string, language: string): string {
  const labels = allLabels(source);
  return trim(labels[language] || labels[DEFAULT_LANGUAGE]);
}
