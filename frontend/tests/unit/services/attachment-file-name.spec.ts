import { attachmentFileName } from "src/services/http.service";

describe("the file name of an attachment", () => {
  it("reads a quoted file name", () => {
    const header = 'attachment; filename="Project A.yaml"';

    expect(attachmentFileName(header)).toBe("Project A.yaml");
  });

  it("prefers the UTF-8 name express adds for other characters", () => {
    const header =
      "attachment; filename=\"Proekt ?.yaml\"; filename*=UTF-8''%D0%9F%D1%80%D0%BE%D0%B5%D0%BA%D1%82%20%C3%A4.yaml";

    expect(attachmentFileName(header)).toBe("Проект ä.yaml");
  });

  it("reads an unquoted file name", () => {
    const header = "attachment; filename=projects.zip";

    expect(attachmentFileName(header)).toBe("projects.zip");
  });

  it("has none without the header", () => {
    expect(attachmentFileName(null)).toBeNull();
  });
});

describe("a malformed attachment header", () => {
  it("falls back to the plain name when the UTF-8 name is broken", () => {
    const header =
      "attachment; filename=\"plain.yaml\"; filename*=UTF-8''%E0%A4%A";

    expect(attachmentFileName(header)).toBe("plain.yaml");
  });

  it("has no name without a filename parameter", () => {
    expect(attachmentFileName("attachment")).toBeNull();
  });
});
