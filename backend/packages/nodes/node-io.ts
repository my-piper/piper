import * as storage from "app/storage";
import { createLogger } from "core-kit/packages/logger";
import { dataUriToBuffer } from "data-uri-to-buffer";
import { Launch } from "models/launch";
import { Node, NodeOutput } from "models/node";
import { NodeOutputs } from "types/node";
import { Primitive } from "types/primitive";
import { liveState } from "packages/launches/live-state";
import { isDataUri } from "utils/data-uri";
import { getFileInfo } from "utils/files";
import { sid } from "utils/string";
import { download } from "utils/web";

const logger = createLogger("packages/nodes/node-io");

export const getNodeInputs =
  ({ launch, node }: { launch: Launch; node: Node }) =>
  async (id: string): Promise<{ [key: string]: Primitive }> =>
    liveState.inputs(launch._id, id, node.inputs);

export const convertOutputs =
  ({
    launch,
    node,
    bucket,
  }: {
    launch: Launch;
    node: string;
    bucket: "artefacts" | "outputs" | null;
  }) =>
  async (
    outputs: NodeOutputs,
    config: Map<string, NodeOutput>
  ): Promise<{ [key: string]: Primitive }> => {
    const results: { [key: string]: Primitive } = {};
    for (const [key, output] of config) {
      const saveBinary = async (data: Buffer, fileName: string) => {
        const { ext } = await getFileInfo(data);

        const action = (() => {
          switch (bucket) {
            case "outputs":
              logger.debug("Save data to outputs");
              return storage.output;
            case "artefacts":
            default:
              logger.debug("Save data to artefacts");
              return storage.artefact;
          }
        })();

        return await action(data, `${fileName}.${ext}`);
      };

      const saveUri = async (url: string) => {
        if (storage.bucket(url) === (bucket ?? null)) {
          return url;
        }

        const { data } = await download(url);
        const fileName = [launch._id, node, key, sid(2)].join("_");
        return await saveBinary(data, fileName);
      };

      const value = outputs.get(key);
      if (value !== undefined) {
        if (value !== null) {
          switch (output.type) {
            case "boolean":
              results[key] = value as boolean;
              break;
            case "integer":
            case "float":
              results[key] = value as number;
              break;
            case "string":
              results[key] = value as string;
              break;
            case "string[]":
              results[key] = (value as string[]).join("|");
              break;
            case "json":
              results[key] = JSON.stringify(value, null, "  ");
              break;
            case "image":
            case "archive":
            case "audio":
            case "video": {
              if (typeof value === "string") {
                if (value === "") {
                  // An empty string means no value, like null
                  results[key] = null;
                } else if (isDataUri(value)) {
                  // Handle data URI
                  const { buffer } = dataUriToBuffer(value);
                  const fileName = [launch._id, node, key, sid(2)].join("_");
                  results[key] = await saveBinary(
                    Buffer.from(buffer),
                    fileName
                  );
                } else {
                  // Regular URL string
                  results[key] = await saveUri(value as string);
                }
              } else {
                throw new Error(`Can't convert binary`);
              }
              break;
            }
            case "image[]": {
              const urls = [];
              let index = 0;
              for (const image of value as string[]) {
                if (typeof image === "string") {
                  if (image === "") {
                    // An empty item means no image
                    continue;
                  } else if (isDataUri(image)) {
                    // Handle data URI
                    const { buffer } = dataUriToBuffer(image);
                    const fileName = [launch._id, node, key, index++].join("_");
                    urls.push(await saveBinary(Buffer.from(buffer), fileName));
                  } else {
                    // Regular URL string
                    urls.push(await saveUri(image));
                  }
                } else {
                  throw new Error(`Can't convert image`);
                }
              }
              results[key] = urls.length > 0 ? urls.join("|") : null;
              break;
            }
            default:
              throw new Error(`Wrong output type ${output.type}`);
          }
        } else {
          results[key] = null;
        }
      }
    }
    return results;
  };
