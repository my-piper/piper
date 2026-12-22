import { fitSections } from "src/app/section-tabs/fit-sections";

const row = (available: number) => ({
  available,
  tabs: [100, 100, 100],
  gap: 2,
  more: 30,
  moreActive: 80,
});

describe("fitSections", () => {
  it("shows every tab when they fit exactly, without the button", () => {
    expect(fitSections(row(304), 0)).toBe(3);
  });

  it("keeps room for the button once a tab is collapsed", () => {
    expect(fitSections(row(303), 0)).toBe(2);
    expect(fitSections(row(234), 0)).toBe(2);
    expect(fitSections(row(233), 0)).toBe(1);
  });

  it("keeps room for the open section's name when its tab is collapsed", () => {
    expect(fitSections(row(240), 2)).toBe(1);
    expect(fitSections(row(240), 1)).toBe(2);
  });

  it("shows only the button when no tab fits", () => {
    expect(fitSections(row(90), 0)).toBe(0);
  });
});
