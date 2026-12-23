import { describe, expect, it, vi } from "vitest";

// the module only counts titles; `titles.ts` beside it reads Mongo
vi.mock("app/mongo", () => ({ default: {} }));

const { ProjectTitles } = await import(
  "packages/localized-text/project-titles"
);

describe("ProjectTitles", () => {
  it("numbers a title the owner already has, ignoring case", () => {
    const titles = new ProjectTitles();
    titles.add("jane", "my project");
    titles.add("jane", "en=My project;ru=1");
    titles.add("jane", "en=My project;ru=2");

    const first = titles.rename("jane", "en=My project;ru=1", "My project");
    const second = titles.rename("jane", "en=My project;ru=2", "My project");

    expect([first, second]).toEqual(["My project (2)", "My project (3)"]);
  });

  it("does not count another owner's title", () => {
    const titles = new ProjectTitles();
    titles.add("joe", "My project");
    titles.add("jane", "en=My project;ru=1");

    const title = titles.rename("jane", "en=My project;ru=1", "My project");

    expect(title).toBe("My project");
  });

  it("numbers a title too short to be saved again", () => {
    const titles = new ProjectTitles();
    titles.add("jane", "en=Cat;ru=Кот");

    const title = titles.rename("jane", "en=Cat;ru=Кот", "Cat");

    expect(title).toBe("Cat (1)");
  });
});
