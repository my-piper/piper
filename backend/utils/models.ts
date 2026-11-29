import { toInstance } from "core-kit/packages/transform";
import { NotFoundError } from "core-kit/types/errors";

export function toModels<T>(arr: object[], model: new () => T): T[] {
  return arr.map((o) => toInstance(o, model));
}

export function toModel<T>(obj: object | null, model: new () => T): T {
  if (!obj) {
    throw new NotFoundError();
  }

  return toInstance(obj, model);
}
