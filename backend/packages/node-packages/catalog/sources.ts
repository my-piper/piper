import axios from "axios";
import { createLogger } from "core-kit/packages/logger";
import { toInstance } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { NodePackage } from "models/node-package";
import * as YAML from "yaml";
import { readArchive } from "../archive";

/** Every way a Node Package version reaches the catalog. */
export type PackageSource =
  // a Package Archive (zip) uploaded by an admin
  | { kind: "archive"; data: Buffer }
  // package YAML pasted by an admin
  | { kind: "yaml"; yaml: string }
  // package YAML loaded from a URL (admin import, CLI)
  | { kind: "url"; url: string }
  // a newer version the periodic update check found at the package's URL
  | { kind: "update"; nodePackage: NodePackage }
  // a new package described without Nodes (the package editor)
  | { kind: "add"; nodePackage: NodePackage }
  // new description of an installed package (the package editor)
  | { kind: "edit"; _id: string; nodePackage: NodePackage };

export type SourceKind = PackageSource["kind"];

/** YAML pasted into the import dialog, or the URL to load it from. */
export function importSource(text: string): PackageSource {
  return /^https?:\/\//.test(text)
    ? { kind: "url", url: text }
    : { kind: "yaml", yaml: text };
}

/** What a source asks to publish, before any rule is checked. */
export type Candidate = {
  nodePackage: NodePackage;
  // Node sources replace the package's Nodes; the editor only describes the
  // package and keeps the Nodes it has.
  withNodes: boolean;
  // Package Registry files of an archive, `package.yaml` among them
  files: Map<string, Buffer>;
  // archive files left out of the registry
  dropped: string[];
};

function fromPlain(plain: unknown): NodePackage {
  if (typeof plain !== "object" || plain === null || Array.isArray(plain)) {
    throw new DataError("Node package must be an object");
  }
  return toInstance(plain, NodePackage);
}

function parseYaml(yaml: string): NodePackage {
  let plain: unknown;
  try {
    plain = YAML.parse(yaml);
  } catch {
    throw new DataError("YAML parse error");
  }
  return fromPlain(plain);
}

// The editor describes a package; its Nodes come only with a YAML import or
// an archive, and the cursor is the catalog's own.
function describedOnly(nodePackage: NodePackage): NodePackage {
  const described = new NodePackage({ ...nodePackage });
  delete described.nodes;
  delete described.cursor;
  return described;
}

function withNodes(nodePackage: NodePackage): Candidate {
  return { nodePackage, withNodes: true, files: new Map(), dropped: [] };
}

export async function readSource(source: PackageSource): Promise<Candidate> {
  const logger = createLogger("package-catalog");

  switch (source.kind) {
    case "archive": {
      const { nodePackage, files, dropped } = readArchive(source.data);
      return { nodePackage, withNodes: true, files, dropped };
    }
    case "yaml":
      logger.info("Import from YAML");
      return withNodes(parseYaml(source.yaml));
    case "url": {
      logger.info(`Import from URL ${source.url}`);
      const { data } = await axios(source.url);
      return withNodes(
        typeof data === "string" ? parseYaml(data) : fromPlain(data)
      );
    }
    case "update":
      return withNodes(source.nodePackage);
    case "add":
      return {
        nodePackage: describedOnly(source.nodePackage),
        withNodes: false,
        files: new Map(),
        dropped: [],
      };
    case "edit": {
      const nodePackage = describedOnly(source.nodePackage);
      nodePackage._id = source._id;
      return { nodePackage, withNodes: false, files: new Map(), dropped: [] };
    }
  }
}
