import { PipelineFinishedMetric } from "src/models/pipeline-finished-metric";
import { PipelineMessage } from "src/models/pipeline-message";
import { toInstance } from "src/utils/models";

const AT = Date.UTC(2026, 10, 30, 13, 43, 34);

const CASES: { model: new () => object; field: string }[] = [
  { model: PipelineFinishedMetric, field: "finishedAt" },
  { model: PipelineMessage, field: "createdAt" },
];

describe.each(CASES)("$model.name.$field", ({ model, field }) => {
  it("reads the ISO date the backend sends as the same instant", () => {
    const plain = { [field]: "2026-11-30T13:43:34.000Z" };

    const instance = toInstance(plain, model) as unknown as Record<
      string,
      Date
    >;

    expect(instance[field].getTime()).toBe(AT);
  });

  it("reads a zone-less date of an answer cached before as UTC", () => {
    const plain = { [field]: "2026-11-30 13:43:34" };

    const instance = toInstance(plain, model) as unknown as Record<
      string,
      Date
    >;

    expect(instance[field].getTime()).toBe(AT);
  });
});
