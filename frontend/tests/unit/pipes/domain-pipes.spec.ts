import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  signal,
} from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { Subject } from "rxjs";
import { Pipeline } from "src/models/pipeline";
import { User, UserRole } from "src/models/user";
import { CanPipe } from "src/pipes/can";
import { InputFlowsPipe } from "src/pipes/node";
import { outputOffset } from "src/utils/node-layout";
import { PipelineInputPipe } from "src/pipes/input";
import { MeManager } from "src/services/me.service";
import { ProjectManager } from "src/services/project.manager";
import { getDeclaredVariables } from "src/utils/pipeline";
import { toInstance } from "src/utils/models";
import { smallGraph, user } from "../../fixtures/models";
import { smallGraphPipeline } from "../../fixtures/plain";
import { useZonelessChangeDetection } from "../../helpers/zoneless";

/** MeManager double: `current` is the signal the spec signs users in with. */
function meDouble(current: User | null) {
  const user = signal<User | null>(current);
  return { current: user, user };
}

/** A CanPipe that reads `me`, built where `inject()` works. */
function canPipe(me: ReturnType<typeof meDouble>) {
  TestBed.configureTestingModule({
    providers: [{ provide: MeManager, useValue: me }],
  });
  return TestBed.runInInjectionContext(() => new CanPipe());
}

@Component({
  selector: "app-can-host",
  template: `@if (role | can) {
    <span>allowed</span>
  }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
class CanHost {
  readonly role = UserRole.admin;
}

function projectManagerDouble() {
  return { updates: new Subject<object | null>() } as unknown as ProjectManager;
}

/** A DestroyRef that is never destroyed: the pipe outlives the spec. */
function destroyRefDouble() {
  return {
    destroyed: false,
    onDestroy: () => (): void => undefined,
  } as unknown as DestroyRef;
}

describe("domain pipes", () => {
  describe("getDeclaredVariables", () => {
    it("collects the variables every node declares", () => {
      const plain = smallGraphPipeline() as {
        nodes: Record<string, Record<string, unknown>>;
      };
      plain.nodes["node_one"]["environment"] = {
        OPENAI_KEY: {
          type: "string",
          description: "Get it here",
        },
      };
      plain.nodes["node_two"]["environment"] = {
        RETRIES: { type: "integer" },
      };

      const variables = getDeclaredVariables(toInstance(plain, Pipeline));

      expect([...variables.keys()]).toEqual(["OPENAI_KEY", "RETRIES"]);
      expect(variables.get("OPENAI_KEY")).toMatchObject({
        type: "string",
        description: "Get it here",
      });
      expect(variables.get("RETRIES").type).toBe("integer");
    });

    it("returns nothing when no node declares environment", () => {
      const variables = getDeclaredVariables(smallGraph());

      expect(variables.size).toBe(0);
    });
  });

  describe("CanPipe", () => {
    const owner = () => user("owner");

    const cases: [string, User | null, boolean][] = [
      ["anonymous", null, false],
      ["owner", user("owner"), true],
      ["editor", user("editor"), true],
      ["admin", user("admin"), true],
      ["stranger", user("stranger"), false],
    ];

    for (const [name, current, expected] of cases) {
      it(`resolves editor permission for ${name} on an owned resource`, () => {
        const pipe = canPipe(meDouble(current));

        const can = pipe.transform(UserRole.editor, owner());

        expect(can).toBe(expected);
      });
    }

    it("re-evaluates when the signed-in user changes", () => {
      const me = meDouble(null);
      const pipe = canPipe(me);
      const before = pipe.transform(UserRole.admin, owner());

      me.user.set(user("admin"));

      expect(before).toBe(false);
      expect(pipe.transform(UserRole.admin, owner())).toBe(true);
    });

    it("accepts repeated calls without an owner", () => {
      const pipe = canPipe(meDouble(user("admin")));
      pipe.transform(UserRole.admin);

      const can = pipe.transform(UserRole.admin);

      expect(can).toBe(true);
    });

    describe("in an OnPush template", () => {
      useZonelessChangeDetection();

      it("re-renders when the signed-in user changes", async () => {
        const me = meDouble(user("stranger"));
        TestBed.configureTestingModule({
          declarations: [CanHost, CanPipe],
          providers: [{ provide: MeManager, useValue: me }],
        });
        const fixture = TestBed.createComponent(CanHost);
        await fixture.whenStable();
        const before = fixture.nativeElement.textContent.trim();

        me.user.set(user("admin"));
        await fixture.whenStable();

        expect(before).toBe("");
        expect(fixture.nativeElement.textContent.trim()).toBe("allowed");
      });
    });
  });

  describe("flow lookup", () => {
    it("finds pipeline-input and node flows that feed one input", () => {
      const pipeline = smallGraph();
      const pipe = new InputFlowsPipe(
        projectManagerDouble(),
        destroyRefDouble(),
      );

      const prompt = pipe.transform(pipeline, "node_one", "prompt").getValue();
      const text = new InputFlowsPipe(
        projectManagerDouble(),
        destroyRefDouble(),
      )
        .transform(pipeline, "node_two", "text")
        .getValue();

      expect(prompt).toEqual([
        pipeline.inputs.get("topic").flows.get("topic_to_prompt"),
      ]);
      expect(text).toEqual([pipeline.flows.get("one_to_two")]);
    });

    it("recomputes flows when the project manager publishes an update", () => {
      const pipeline = smallGraph();
      const manager = projectManagerDouble();
      const flows = new InputFlowsPipe(manager, destroyRefDouble()).transform(
        pipeline,
        "node_two",
        "text",
      );

      pipeline.flows.delete("one_to_two");
      manager.updates.next(null);

      expect(flows.getValue()).toEqual([]);
    });

    it("places outputs in sorted key order", () => {
      const node = smallGraph().nodes.get("node_two");

      const offset = outputOffset(node, "result");

      // The second row: 1px border + 26px title + 4px padding + 22 + 11.
      expect(offset).toBe(64);
    });

    it("rejects unknown pipeline inputs explicitly", () => {
      const pipe = new PipelineInputPipe();

      expect(() => pipe.transform(smallGraph(), "missing")).toThrowError(
        "Input missing not found",
      );
    });
  });
});
