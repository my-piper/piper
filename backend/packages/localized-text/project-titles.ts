import { longEnoughTitle, numberedTitle } from "packages/projects/titles";

/**
 * The titles of each owner's Projects while they are converted, so a title
 * that becomes one the owner already has is numbered as an import numbers it.
 */
export class ProjectTitles {
  private readonly owners = new Map<string, Map<string, number>>();

  private of(owner: string) {
    if (!this.owners.has(owner)) {
      this.owners.set(owner, new Map());
    }
    return this.owners.get(owner);
  }

  add(owner: string, title: string) {
    const titles = this.of(owner);
    const key = title.toLowerCase();
    titles.set(key, (titles.get(key) ?? 0) + 1);
  }

  private remove(owner: string, title: string) {
    const titles = this.of(owner);
    const key = title.toLowerCase();
    const left = (titles.get(key) ?? 0) - 1;
    if (left > 0) {
      titles.set(key, left);
    } else {
      titles.delete(key);
    }
  }

  /**
   * Gives a Project the title `to`, or the first free `to (n)` from 2 on. A
   * title too short to be saved again is numbered from 1.
   */
  rename(owner: string, from: string, to: string): string {
    this.remove(owner, from);
    const taken = this.of(owner);
    let title = longEnoughTitle(to);
    for (let n = 2; taken.has(title.toLowerCase()); n++) {
      title = numberedTitle(to, n);
    }
    this.add(owner, title);
    return title;
  }
}
