/**
 * Reads a Localized Text (GLOSSARY.md), the form Piper 1 kept its texts in.
 * Only the v1 import and `localized-text migrate` do (ADR 0028).
 *
 * - A key is a two-letter lowercase language with an optional region
 *   (`en`, `pt-BR`).
 * - Multiline: a line `--- key ---` opens a section; the text before the
 *   first marker is `en` when it is not blank.
 * - Inline: the trimmed text starts with `key=`; a `;` splits it only when
 *   the next key follows (`en=a;b;ru=c` is `a;b`). Values are not decoded,
 *   and a repeated key keeps its first value.
 */
const KEY = "[a-z]{2}(?:-[A-Za-z]{2})?";
const MARKER = new RegExp(
  `^---[ \\t]*(${KEY})[ \\t]*---[ \\t]*(?:\\r?\\n|$)`,
  "m"
);
const INLINE_START = new RegExp(`^${KEY}=`);
const INLINE_BREAK = new RegExp(`;(?=\\s*${KEY}=)`);
const INLINE_SEGMENT = new RegExp(`^(${KEY})=([\\s\\S]*)$`);

type Value = [key: string, text: string];

function multiline(source: string): Value[] {
  const [before, ...sections] = source.split(MARKER);
  const values: Value[] = before.trim() ? [["en", before]] : [];
  for (let i = 0; i < sections.length; i += 2) {
    values.push([sections[i], sections[i + 1]]);
  }
  return values;
}

function inline(text: string): Value[] {
  return text.split(INLINE_BREAK).map((segment) => {
    const [, key, value] = INLINE_SEGMENT.exec(segment.trimStart());
    return [key, value];
  });
}

function values(source: string): Value[] | null {
  if (MARKER.test(source)) {
    return multiline(source);
  }
  const text = source.trim();
  return INLINE_START.test(text) ? inline(text) : null;
}

/** What a Localized Text becomes in plain English. */
export type EnglishText = {
  text: string;
  // false when it has no English and another language stands in
  english: boolean;
};

function plainEnglish(source: string): EnglishText | null {
  const found = values(source)?.map(([key, text]) => [key, text.trim()]);
  if (!found?.length) {
    return null;
  }
  const [key, text] =
    found.find(([key, text]) => key === "en" && text) ??
    found.find(([, text]) => text) ??
    found[0];
  return { text, english: key === "en" || !text };
}

/**
 * The plain English of a stored Localized Text, or null for any other text:
 * the `en` value, else the first one that is not empty. Of a text whose every
 * line is a Localized Text of its own (`en=…;ru=…`) each line is kept.
 */
export function toEnglish(source: string): EnglishText | null {
  const lines = source.trim().split(/\r?\n/);
  const filled = lines.filter((line) => line.trim());
  if (filled.length > 1 && filled.every((line) => /^\s*en=/.test(line))) {
    const read = lines.map((line) => plainEnglish(line));
    return {
      text: read.map((line) => line?.text ?? "").join("\n"),
      english: read.every((line) => line?.english ?? true),
    };
  }
  return plainEnglish(source);
}
