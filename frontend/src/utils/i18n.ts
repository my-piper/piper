/**
 * Reads a Localized Text (GLOSSARY.md), which Piper keeps for legacy data
 * only: the `en` value, else the first value, else the text as is; trimmed,
 * and "" for no text.
 *
 * - A key is a two-letter lowercase language with an optional region
 *   (`en`, `pt-BR`).
 * - Multiline: a line `--- key ---` opens a section; the text before the
 *   first marker is `en` when it is not blank.
 * - Inline: the trimmed text starts with `key=`; a `;` splits it only when
 *   the next key follows (`en=a;b;ru=c` is `a;b`). Values are not decoded,
 *   and a repeated key keeps its first value.
 *
 * The backend has the same rule in `backend/utils/i18n/utils.ts`; both run
 * the cases in `backend/tests/unit/utils/localized-text-cases.json`.
 */
const KEY = "[a-z]{2}(?:-[A-Za-z]{2})?";
const MARKER = new RegExp(
  `^---[ \\t]*(${KEY})[ \\t]*---[ \\t]*(?:\\r?\\n|$)`,
  "m",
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

/** The English text of a Localized Text. */
export function getLabel(source: string | null | undefined): string {
  if (!source) {
    return "";
  }
  const found = values(source);
  if (!found?.length) {
    return source.trim();
  }
  const [, text] = found.find(([key]) => key === "en") ?? found[0];
  return text.trim();
}
