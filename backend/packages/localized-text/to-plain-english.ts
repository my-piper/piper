import isEqual from "lodash/isEqual";
import { optionValue, replaceGroups } from "utils/enum-option";
import { EnglishText, toEnglish } from "./to-english";

/** One stored text or value the conversion changes, by its dotted path. */
export type TextChange = {
  path: string;
  from: string;
  to: string;
  // false when the text has no English and another language stands in
  english: boolean;
};

type Plain = Record<string, unknown>;

// inputs keep a value apart from its options: the Launch request's
type Values = Plain | undefined;

const NODE_TEXTS = ["title", "description"];
const PIPELINE_TEXTS = ["name", "description", "readme"];
const INPUT_TEXTS = ["title", "description", "placeholder"];

function isPlain(value: unknown): value is Plain {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function entries(value: unknown): [string, Plain][] {
  return isPlain(value)
    ? Object.entries(value).filter((entry): entry is [string, Plain] =>
        isPlain(entry[1])
      )
    : [];
}

/**
 * An enum option in plain English: its label and group names are converted
 * and its value stays, since Nodes receive it. A group may hold a Localized
 * Text (`en=A <en=G;ru=…>;ru=…`) or stand in each language of the label
 * (`en=A <G>;ru=… <…>`). Null when nothing changes.
 */
function englishOption(option: string): EnglishText | null {
  let english = true;
  // groups first: their `;ru=` would end the label's English
  const grouped = replaceGroups(option, (name) => {
    const found = toEnglish(name);
    english &&= found?.english ?? true;
    return `<${found?.text ?? name}>`;
  });
  const bar = grouped.indexOf("|");
  const label = bar < 0 ? null : toEnglish(grouped.slice(bar + 1));
  if (!label) {
    return grouped === option ? null : { text: grouped, english };
  }

  // groups written after the last language belong to the whole option
  const groups =
    groupsOf(label.text).length > 0 ? [] : groupsOf(grouped.slice(bar + 1));
  const shown = [label.text, ...groups].filter(Boolean).join(" ");
  return {
    text: shown ? `${grouped.slice(0, bar)}|${shown}` : grouped.slice(0, bar),
    english: english && label.english,
  };
}

function groupsOf(option: string): string[] {
  const groups: string[] = [];
  replaceGroups(option, (name) => {
    groups.push(`<${name}>`);
    return "";
  });
  return groups;
}

/** Converts texts in place and keeps a list of what it changed. */
class Converter {
  readonly changes: TextChange[] = [];

  private set(
    holder: Plain,
    key: string,
    path: string,
    to: string,
    english = true
  ) {
    const from = holder[key] as string;
    if (from !== to) {
      holder[key] = to;
      this.changes.push({ path: `${path}${key}`, from, to, english });
    }
  }

  texts(holder: Plain, keys: string[], path: string) {
    for (const key of keys) {
      const source = holder[key];
      const found = typeof source === "string" ? toEnglish(source) : null;
      if (found) {
        this.set(holder, key, path, found.text, found.english);
      }
    }
  }

  /** The tags in plain English, those that became the same merged. */
  tags(holder: Plain, path: string) {
    if (!Array.isArray(holder.tags)) {
      return;
    }
    const before = this.changes.length;
    const tags = [...(holder.tags as unknown[])];
    const texts = tags as unknown as Plain;
    this.texts(texts, Object.keys(tags), `${path}tags.`);
    if (this.changes.length > before) {
      holder.tags = [...new Set(tags)];
    }
  }

  /**
   * A value saved as the whole option (#1099) becomes the option's value. In
   * a list `a|b` is two values, so it stays when both are options.
   */
  private value(holder: Values, key: string, path: string, input: Plain) {
    const saved = holder?.[key];
    const options = input.enum;
    if (
      typeof saved !== "string" ||
      !Array.isArray(options) ||
      !options.includes(saved)
    ) {
      return;
    }
    if (String(input.type).endsWith("[]")) {
      const values = new Set(
        options.map((option) =>
          typeof option === "string" ? optionValue(option) : option
        )
      );
      if (saved.split("|").every((part) => values.has(part))) {
        return;
      }
    }
    this.set(holder, key, path, optionValue(saved));
  }

  /** Inputs, and the values a Launch request (`values`) saves for them. */
  inputs(inputs: unknown, path: string, values: Values, valuesPath: string) {
    for (const [id, input] of entries(inputs)) {
      const at = `${path}inputs.${id}.`;
      // before the options change: a saved value is matched to them
      this.value(input, "default", at, input);
      this.value(values, id, valuesPath, input);
      this.texts(input, INPUT_TEXTS, at);
      if (isPlain(input.dynamic)) {
        this.texts(input.dynamic, ["title"], `${at}dynamic.`);
      }
      if (Array.isArray(input.enum)) {
        const options = input.enum as unknown as Plain;
        for (const [i, option] of input.enum.entries()) {
          const found =
            typeof option === "string" ? englishOption(option) : null;
          if (found) {
            this.set(options, `${i}`, `${at}enum.`, found.text, found.english);
          }
        }
      }
    }
  }

  node(node: Plain, path: string, values?: Values, valuesPath = "") {
    this.texts(node, NODE_TEXTS, path);
    this.tags(node, path);
    if (isPlain(node.category)) {
      this.texts(node.category, ["title"], `${path}category.`);
    }
    for (const [id, group] of entries((node.groups as Plain)?.inputs)) {
      this.texts(group, NODE_TEXTS, `${path}groups.inputs.${id}.`);
    }
    this.inputs(node.inputs, path, values, valuesPath);
    for (const field of ["outputs", "environment"]) {
      for (const [id, item] of entries(node[field])) {
        this.texts(item, NODE_TEXTS, `${path}${field}.${id}.`);
      }
    }
  }

  pipeline(pipeline: Plain, path: string, launchRequest: unknown) {
    const request = isPlain(launchRequest) ? launchRequest : {};
    this.texts(pipeline, PIPELINE_TEXTS, path);
    this.tags(pipeline, path);
    if (isPlain(pipeline.category)) {
      this.texts(pipeline.category, ["title"], `${path}category.`);
    }
    for (const [id, group] of entries((pipeline.layout as Plain)?.groups)) {
      this.texts(group, ["title"], `${path}layout.groups.${id}.`);
    }
    this.inputs(
      pipeline.inputs,
      path,
      isPlain(request.inputs) ? request.inputs : undefined,
      "launchRequest.inputs."
    );
    for (const [id, output] of entries(pipeline.outputs)) {
      this.texts(output, NODE_TEXTS, `${path}outputs.${id}.`);
    }
    for (const [id, node] of entries(pipeline.nodes)) {
      const saved = (request.nodes as Record<string, Plain>)?.[id]?.inputs;
      this.node(
        node,
        `${path}nodes.${id}.`,
        isPlain(saved) ? saved : undefined,
        `launchRequest.nodes.${id}.inputs.`
      );
    }
  }
}

export type Converted<T> = { plain: T; changes: TextChange[] };

function convert<T extends object>(
  source: T,
  run: (converter: Converter, plain: Plain) => void
): Converted<T> {
  const plain = structuredClone(source);
  const converter = new Converter();
  run(converter, plain as Plain);
  return { plain, changes: converter.changes };
}

/** A stored catalog Node with its texts in plain English. */
export function englishNode<T extends object>(node: T): Converted<T> {
  return convert(node, (converter, plain) => converter.node(plain, ""));
}

/** The texts of a stored Node Package, in plain English. */
export function englishNodePackage<T extends object>(found: T): Converted<T> {
  return convert(found, (converter, plain) =>
    converter.texts(plain, ["title", "description", "readme"], "")
  );
}

/**
 * A document that holds a Pipeline (a Project, a Deploy or a Draft) with its
 * texts in plain English: the Pipeline's, its own title and tags, and its
 * Project's title. Values its Launch request and defaults hold as a whole
 * option become the option's value.
 */
export function englishDocument<T extends object>(document: T): Converted<T> {
  return convert(document, (converter, plain) => {
    if (isPlain(plain.pipeline)) {
      converter.pipeline(plain.pipeline, "pipeline.", plain.launchRequest);
    }
    converter.texts(plain, ["title"], "");
    converter.tags(plain, "");
    if (isPlain(plain.project)) {
      converter.texts(plain.project, ["title"], "project.");
    }
  });
}

/** The top-level fields that differ, as `$set` writes them. */
export function changedFields(before: object, after: object): Plain {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) => !isEqual(value, (before as Plain)[key])
    )
  );
}
