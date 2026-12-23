import {
  englishDocument,
  englishNode,
  englishNodePackage,
} from "packages/localized-text/to-plain-english";
import { describe, expect, it } from "vitest";

describe("englishNode", () => {
  it("converts every text a Node shows", () => {
    const node = {
      _id: "n",
      title: "en=Node;ru=Узел",
      description: "en=Does it;ru=Делает",
      tags: ["en=cheap;ru=дешево", "cheap", "fast"],
      category: { _id: "images", title: "en=Images;ru=Картинки" },
      script: "en=1;ru=2",
      groups: { inputs: { main: { title: "en=Main;ru=Главное" } } },
      inputs: {
        size: {
          title: "en=Size;ru=Размер",
          placeholder: "en=Pick;ru=Выбери",
          dynamic: { id: "x", title: "en=More;ru=Ещё" },
        },
      },
      outputs: { image: { title: "en=Image;ru=Картинка" } },
    };

    const { plain } = englishNode(node);

    expect(plain).toEqual({
      _id: "n",
      title: "Node",
      description: "Does it",
      tags: ["cheap", "fast"],
      category: { _id: "images", title: "Images" },
      script: "en=1;ru=2",
      groups: { inputs: { main: { title: "Main" } } },
      inputs: {
        size: {
          title: "Size",
          placeholder: "Pick",
          dynamic: { id: "x", title: "More" },
        },
      },
      outputs: { image: { title: "Image" } },
    });
  });

  it.each([
    { option: "auto|en=Auto;ru=Авто", expected: "auto|Auto" },
    {
      option: "1:1|en=1:1 <en=Square;ru=Квадрат>;ru=1:1",
      expected: "1:1|1:1 <Square>",
    },
    {
      option: "1024x1024 <en=Square;ru=Квадрат>",
      expected: "1024x1024 <Square>",
    },
    {
      option: "a|en=A;ru=А <Plain> <en=Two;ru=Два>",
      expected: "a|A <Plain> <Two>",
    },
    {
      option: "1:1|en=1:1 <Square>;ru=1:1 <Квадрат>",
      expected: "1:1|1:1 <Square>",
    },
    { option: "4:3|Photo <Wide>", expected: "4:3|Photo <Wide>" },
    { option: "plain", expected: "plain" },
    { option: 5, expected: 5 },
  ])("converts the option $option", ({ option, expected }) => {
    const node = { inputs: { mode: { type: "string", enum: [option] } } };

    const { plain } = englishNode(node);

    expect(plain.inputs.mode.enum).toEqual([expected]);
  });

  it("changes nothing the second time, nor the source", () => {
    const node = {
      title: "en=Node;ru=Узел",
      inputs: {
        mode: {
          enum: ["a|en=A;ru=А <en=G;ru=Г>"],
          default: "a|en=A;ru=А <en=G;ru=Г>",
        },
      },
    };

    const first = englishNode(node);
    const second = englishNode(first.plain);

    expect(node.title).toBe("en=Node;ru=Узел");
    expect(first.plain.inputs.mode).toEqual({
      enum: ["a|A <G>"],
      default: "a",
    });
    expect(second.changes).toEqual([]);
  });

  it("marks a text that has no English", () => {
    const node = { title: "ru=Узел;de=Knoten", description: "en=;ru=Текст" };

    const { changes } = englishNode(node);

    expect(changes).toEqual([
      { path: "title", from: node.title, to: "Узел", english: false },
      {
        path: "description",
        from: node.description,
        to: "Текст",
        english: false,
      },
    ]);
  });
});

describe("englishDocument", () => {
  it("converts a Project's own texts, its Pipeline's and saved whole options", () => {
    const project = {
      _id: "p",
      title: "en=My project;ru=Мой проект",
      tags: ["en=cheap;ru=дешево"],
      pipeline: {
        name: "en=My project;ru=Мой проект",
        readme: "Hello\n--- ru ---\nПривет",
        tags: ["en=cheap;ru=дешево"],
        layout: { groups: { g: { title: "en=Frame;ru=Рамка" } } },
        inputs: {
          mode: {
            type: "string",
            enum: ["a|en=A;ru=А", "b|B"],
            default: "b|B",
          },
        },
        outputs: { out: { title: "en=Out;ru=Выход" } },
        nodes: {
          one: {
            title: "en=One;ru=Один",
            inputs: { mode: { type: "string", enum: ["a|en=A;ru=А"] } },
          },
        },
      },
      launchRequest: {
        inputs: { mode: "a|en=A;ru=А", text: "en=typed;ru=by hand" },
        nodes: { one: { inputs: { mode: "a|en=A;ru=А" } } },
      },
    };

    const { plain } = englishDocument(project);

    expect(plain).toEqual({
      _id: "p",
      title: "My project",
      tags: ["cheap"],
      pipeline: {
        name: "My project",
        readme: "Hello",
        tags: ["cheap"],
        layout: { groups: { g: { title: "Frame" } } },
        inputs: {
          mode: { type: "string", enum: ["a|A", "b|B"], default: "b" },
        },
        outputs: { out: { title: "Out" } },
        nodes: {
          one: {
            title: "One",
            inputs: { mode: { type: "string", enum: ["a|A"] } },
          },
        },
      },
      launchRequest: {
        inputs: { mode: "a", text: "en=typed;ru=by hand" },
        nodes: { one: { inputs: { mode: "a" } } },
      },
    });
  });

  it("keeps two values of a list that look like one whole option", () => {
    const document = {
      pipeline: {
        inputs: { tags: { type: "string[]", enum: ["a|b", "b"] } },
      },
      launchRequest: { inputs: { tags: "a|b" } },
    };

    const { changes } = englishDocument(document);

    expect(changes).toEqual([]);
  });

  it("converts the title of a Deploy's Project", () => {
    const deploy = { project: { _id: "p", title: "en=API;ru=АПИ" } };

    const { plain } = englishDocument(deploy);

    expect(plain.project).toEqual({ _id: "p", title: "API" });
  });
});

describe("englishNodePackage", () => {
  it("converts the texts of a package", () => {
    const found = { title: "en=Fal;ru=Фал", description: "x", author: "en=a" };

    const { plain } = englishNodePackage(found);

    expect(plain).toEqual({ title: "Fal", description: "x", author: "en=a" });
  });
});
