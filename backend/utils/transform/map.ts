import { TransformationType } from "class-transformer";
import { toInstance, toPlain } from "utils/transform/utils";

export const objectsMapTransformer =
  <T>(model: new () => T) =>
  ({
    value,
    type,
  }: {
    value: { [key: string]: object | Map<string, T> } | Map<string, T>;
    type: TransformationType;
  }) => {
    switch (type) {
      case TransformationType.PLAIN_TO_CLASS: {
        if (value === null || value === undefined) {
          return value;
        }

        if (value instanceof Map) {
          return value;
        }
        const map = new Map<string, T>();
        const entries = Object.entries(value as { [key: string]: object });
        for (const [key, val] of entries) {
          map.set(key, toInstance(val, model));
        }
        return map;
      }
      case TransformationType.CLASS_TO_PLAIN: {
        if (value === null || value === undefined) {
          return value;
        }
        const obj: { [key: string]: object } = {};
        for (const [key, val] of value as Map<string, T>) {
          obj[key] = toPlain(val);
        }
        return obj;
      }
      default:
        throw new Error("It is not supported");
    }
  };

export const multipleMapTransformer =
  <T>(discriminator: string, types: { [key: string]: new () => T }) =>
  ({
    value,
    type,
  }: {
    value: { [key: string]: object } | Map<string, T>;
    type: TransformationType;
  }) => {
    switch (type) {
      case TransformationType.PLAIN_TO_CLASS: {
        if (value === null || value === undefined) {
          return value;
        }
        if (value instanceof Map) {
          return value;
        }

        const map = new Map<string, T>();
        const entries = Object.entries(value as { [key: string]: object });
        for (const [key, val] of entries) {
          const model = types[val[discriminator]];
          map.set(key, toInstance(val, model));
        }
        return map;
      }
      case TransformationType.CLASS_TO_PLAIN: {
        if (value === null || value === undefined) {
          return value;
        }
        const obj: { [key: string]: object } = {};
        for (const [key, val] of value as Map<string, T>) {
          obj[key] = toPlain(val);
          for (const type of Object.keys(types)) {
            if (val instanceof types[type]) {
              obj[key][discriminator] = type;
              break;
            }
          }
        }
        return obj;
      }
      default:
        throw new Error("It is not supported");
    }
  };
