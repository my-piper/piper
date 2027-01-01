import { signal } from "@angular/core";
import { Project } from "src/models/project";
import { CursorPager } from "src/utils/cursor-pager";

export type FolderCount = { group: string; count: number };

// "/" in a group name nests folders: "Marketing/Video" lives in "Marketing"
export const FOLDER_SEPARATOR = "/";

/** How a folder reads its projects, page by page. */
export type FolderPager = Pick<
  CursorPager<Project>,
  "items" | "loading" | "more" | "reload" | "loadMore"
>;

// a node of the projects page's folder tree; what the page changes in place
// (open, loading, renaming, its projects and count) is a signal, so the
// OnPush page sees it
export class Folder {
  readonly expanded = signal(false);
  readonly renaming = signal(false);
  readonly count = signal(0);
  children: Folder[] = [];
  private readonly pager: FolderPager;
  /** The projects read so far. */
  readonly projects: FolderPager["items"];
  readonly loading: FolderPager["loading"];
  // the stored group value, absent for folders that exist only as a path
  group?: string;

  constructor(
    public path: string,
    public name: string,
    public parent: Folder | undefined,
    pagerOf: (folder: Folder) => FolderPager,
  ) {
    this.pager = pagerOf(this);
    this.projects = this.pager.items;
    this.loading = this.pager.loading;
  }

  // pipelines in this folder and every folder below it
  get total(): number {
    return this.children.reduce((sum, c) => sum + c.total, this.count());
  }

  get more(): boolean {
    const loaded = this.projects().length;
    return (
      !!this.group &&
      loaded < this.count() &&
      (loaded === 0 || this.pager.more())
    );
  }

  /** Reads the folder's first page, or the one after those read. */
  load() {
    if (this.projects().length === 0) {
      this.pager.reload();
    } else {
      this.pager.loadMore();
    }
  }
}

/** The tree of the counted groups; `pagerOf` makes each folder's pager. */
export function buildFolders(
  counts: FolderCount[],
  pagerOf: (folder: Folder) => FolderPager,
): Folder[] {
  const roots: Folder[] = [];
  const byPath = new Map<string, Folder>();
  for (const { group, count } of counts) {
    const names = group
      .split(FOLDER_SEPARATOR)
      .map((n) => n.trim())
      .filter((n) => n.length > 0);
    let parent: Folder | undefined;
    for (const name of names) {
      const path = parent ? `${parent.path}${FOLDER_SEPARATOR}${name}` : name;
      let folder = byPath.get(path);
      if (!folder) {
        folder = new Folder(path, name, parent, pagerOf);
        byPath.set(path, folder);
        (parent?.children ?? roots).push(folder);
      }
      parent = folder;
    }
    if (parent) {
      parent.group = group;
      parent.count.update((c) => c + count);
    }
  }
  sortFolders(roots);
  return roots;
}

function sortFolders(folders: Folder[]) {
  folders.sort((a, b) => a.name.localeCompare(b.name));
  folders.forEach((f) => sortFolders(f.children));
}

export function findFolder(
  folders: Folder[],
  group: string,
): Folder | undefined {
  for (const folder of folders) {
    const found =
      folder.group === group ? folder : findFolder(folder.children, group);
    if (found) {
      return found;
    }
  }
  return undefined;
}

export function findFolderByPath(
  folders: Folder[],
  path: string,
): Folder | undefined {
  for (const folder of folders) {
    const found =
      folder.path === path ? folder : findFolderByPath(folder.children, path);
    if (found) {
      return found;
    }
  }
  return undefined;
}

// a folder stays visible when it or anything below it matches
export function matchFolder(folder: Folder, search: string): boolean {
  return (
    folder.name.toLowerCase().includes(search) ||
    folder.children.some((c) => matchFolder(c, search))
  );
}

// drops the project and the folders left empty by it
export function removeFromFolders(folders: Folder[], id: string): Folder[] {
  return folders.filter((folder) => {
    const projects = folder.projects().filter((p) => p._id !== id);
    folder.count.update(
      (c) => c - (folder.projects().length - projects.length),
    );
    folder.projects.set(projects);
    folder.children = removeFromFolders(folder.children, id);
    return folder.total > 0;
  });
}
