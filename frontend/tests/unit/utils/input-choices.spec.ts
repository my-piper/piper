import { choiceGroups, storedChoice } from "src/utils/input-choices";

describe("choiceGroups", () => {
  it("shows NSFW options as an ordinary group", () => {
    const options = [
      "sd.safetensors|Stable Diffusion",
      "albedo.safetensors|AlbedoBase XL <SDXL>",
      "explicit.safetensors|Explicit <NSFW>",
    ];

    const groups = choiceGroups(options, (label) => label);

    expect(groups).toEqual([
      {
        name: null,
        choices: [{ value: "sd.safetensors", label: "Stable Diffusion" }],
      },
      {
        name: "SDXL",
        choices: [{ value: "albedo.safetensors", label: "AlbedoBase XL" }],
      },
      {
        name: "NSFW",
        choices: [{ value: "explicit.safetensors", label: "Explicit" }],
      },
    ]);
  });
});

it("groups options under a name that every object has", () => {
  const groups = choiceGroups(["fast <constructor>"], (label) => label);

  expect(groups).toEqual([
    { name: "constructor", choices: [{ value: "fast", label: "fast" }] },
  ]);
});

describe("storedChoice", () => {
  const options = ["raw", "png|PNG", "1:1 <Square>", "4:3|Photo <Wide>", 5];

  it.each([
    { stored: "raw", expected: "raw" },
    { stored: "png|PNG", expected: "png" },
    { stored: "png", expected: "png" },
    { stored: "1:1 <Square>", expected: "1:1" },
    { stored: "4:3|Photo <Wide>", expected: "4:3" },
    { stored: 5, expected: 5 },
    { stored: "typed|by hand", expected: "typed|by hand" },
  ])("reads $stored as $expected", ({ stored, expected }) => {
    const value = storedChoice(options, stored);

    expect(value).toBe(expected);
  });
});
