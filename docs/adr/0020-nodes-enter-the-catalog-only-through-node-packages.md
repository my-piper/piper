# Nodes enter the catalog only through Node Packages

Amends ADR 0007: there is no `POST /api/nodes` anymore.

A Project could publish one of its Nodes to the catalog. The node editor's Catalog tab gave the Node a `catalog` entry (id, version, category, package), and `POST /api/nodes` upserted it into the `nodes` collection with `source: "catalog"`. That path skipped everything a Node Package goes through. It had no version gate, no ownership check against the package it named, and no registry, so its script was stored inline and could change under the same version. It was a second way into the catalog beside `publish(source)` in `packages/node-packages/catalog` (ADR 0003).

We removed it. A Node gets into the catalog only as part of a Node Package: an archive, a YAML or URL import, the periodic update or the package editor, all through `publish(source)`.

## Consequences

- `POST /api/nodes`, the Catalog tab of the node editor and the `NodeCatalog` model are gone. The route answers 404.
- `schemas/node.json` still accepts a Node's `catalog` block and `source: "catalog"`, marked deprecated, so stored Projects, Deploys and imported Pipelines stay valid. Models don't keep `catalog`: it is dropped when a Node is read.
- Nodes already published this way stay in the catalog and still work. There is no data migration; an admin deletes them by hand when they're no longer needed.
- The Editor role keeps loading and preparing Node scripts. Publishing Nodes is no longer part of it.
- The node-update check (`GET /api/projects/:_id/check-node-updates`) still only looks at `source: "catalog"` Nodes, so it now serves only the Nodes published before this change. Basing it on Node Package Nodes is #746.
