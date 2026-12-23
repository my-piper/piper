import { Pipe, PipeTransform } from "@angular/core";

const GROUP_NAME_REGEX = /<(.*?)>/g;

@Pipe({ name: "groupList" })
export class GroupListPipe implements PipeTransform {
  transform(list: string[]): { name: string; options: string[] }[] {
    const orphan: string[] = [];

    const groups = new Map<string, string[]>();
    list.forEach((item) => {
      const matches = [...item.matchAll(/<(.*?)>/g)];
      if (matches.length > 0) {
        const title = item.replaceAll(GROUP_NAME_REGEX, "").trim();
        matches.forEach((match) => {
          const [, name] = match;
          groups.set(name, [...(groups.get(name) ?? []), title]);
        });
      } else {
        orphan.push(item);
      }
    });

    const results = [...groups].map(([name, options]) => ({
      name,
      options: options.sort((a, b) => a.localeCompare(b)),
    }));
    results.unshift({ name: null, options: orphan });
    return results;
  }
}
