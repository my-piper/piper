import Ajv from "ajv";

/**
 * Ajv as the app configured it before #648, for checking test fixtures
 * against the schemas. The app itself validates with the precompiled
 * src/schemas/validators.js: production's CSP forbids compiling at runtime.
 */
export function ajvFactory() {
  const ajv = new Ajv({ strict: false });
  ajv.addFormat("number", (data) => typeof data === "number");
  ajv.addFormat("url", (data) => /^https?:\/\/[^\s/$.?#].[^\s]*$/.test(data));
  ajv.addFormat("textarea", (data) => typeof data === "string");

  ajv.addKeyword({
    type: "object",
    keyword: "dateObject",
    validate: (schema: boolean, data: any): boolean => {
      if (schema !== true) {
        return true;
      }
      return data instanceof Date && !isNaN(data.getTime());
    },
    errors: false,
  });

  return ajv;
}
