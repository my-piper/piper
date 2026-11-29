import { RegistryStore } from "./store";

/** The Package Registry in memory, for tests. */
export class MemoryRegistry implements RegistryStore {
  private files = new Map<string, Buffer>();

  private key(nodePackage: string, version: number, path: string) {
    return `${nodePackage}/${version}/${path}`;
  }

  async put(nodePackage: string, version: number, path: string, data: Buffer) {
    this.files.set(this.key(nodePackage, version, path), Buffer.from(data));
  }

  async get(nodePackage: string, version: number, path: string) {
    return this.files.get(this.key(nodePackage, version, path)) ?? null;
  }

  async has(nodePackage: string, version: number, path: string) {
    return this.files.has(this.key(nodePackage, version, path));
  }

  /** Every stored file as `<package>/<version>/<path>`, in write order. */
  paths(): string[] {
    return [...this.files.keys()];
  }

  clear() {
    this.files.clear();
  }
}
