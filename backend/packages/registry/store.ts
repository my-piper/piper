/**
 * The storage port of the Package Registry: the files of uploaded Node
 * Package versions, addressed by package, version and path inside the
 * version. Built-in packages never reach a store (`files.ts` serves them).
 */
export interface RegistryStore {
  put(
    nodePackage: string,
    version: number,
    path: string,
    data: Buffer
  ): Promise<void>;
  // null when the version has no such file
  get(
    nodePackage: string,
    version: number,
    path: string
  ): Promise<Buffer | null>;
  has(nodePackage: string, version: number, path: string): Promise<boolean>;
}
