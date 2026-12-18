import { parse } from "qs";

const SPLIT_REGEX = /---\s*(\w+)\s*---\s*\n/g;
const DELIMITER = ";";
type Labels = { en: string } & { [language: string]: string | undefined };

export function getLabels(source: string): Labels {
  const mode = SPLIT_REGEX.test(source) ? "multiline" : "inline";
  switch (mode) {
    case "multiline": {
      const chunks = source.split(SPLIT_REGEX);
      const [en] = chunks;
      const languages: Labels = { en };
      for (let i = 1; i < chunks.length; i += 2) {
        const [l, c] = [chunks[i], chunks[i + 1]];
        languages[l] = c;
      }
      return languages;
    }
    case "inline":
    default: {
      const languages = parse(source, { delimiter: DELIMITER }) as Labels;
      return "en" in languages ? languages : { en: source };
    }
  }
}

/** The English text of a Localized Text. */
export function getLabel(source: string) {
  if (!source) {
    return null;
  }
  return getLabels(source).en;
}
