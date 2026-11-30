import { safeReturnUrl } from "src/utils/login-redirect";

describe("safeReturnUrl", () => {
  for (const url of [
    "/projects",
    "/environment?tab=1",
    "/launches/l1#node",
    "/play/p1/readme",
  ]) {
    it(`follows the in-app path ${url}`, () => {
      const result = safeReturnUrl(url);

      expect(result).toBe(url);
    });
  }

  for (const url of [
    null,
    undefined,
    "",
    "projects",
    "https://evil.example/",
    "//evil.example/path",
    "/\\evil.example",
    "javascript:alert(1)",
    "/login",
    "/login?returnUrl=%2Fprojects",
    "/signup",
  ]) {
    it(`ignores ${String(url)}`, () => {
      const result = safeReturnUrl(url);

      expect(result).toBeNull();
    });
  }
});
