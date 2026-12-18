import * as marked from "marked";
import hb from "utils/templates/handlebars";
const { compile } = hb;

export function markdown(content: string): string {
  return marked.parse(content) as string;
}

export function handlebars(template: string, data: object): string {
  return compile(template)(data);
}
