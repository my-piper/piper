import { routeStream } from "src/app/utils/route";
import {
  Component,
  ElementRef,
  Renderer2,
  ViewEncapsulation,
  input,
  computed,
  inject,
} from "@angular/core";
import { RoutedNode } from "src/resolvers/node";
import { ActivatedRoute, Router } from "@angular/router";
import { firstValueFrom, map } from "rxjs";
import { UI } from "src/consts/ui";
import { NodeToLaunch } from "src/models/launch-request";
import { Node } from "src/models/node";
import { Project } from "src/models/project";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { NodeInputs } from "src/types/node";
import { LaunchValues } from "src/utils/launch-values";
import { toInstance, toPlain } from "src/utils/models";

@Component({
  selector: "app-node-app",
  templateUrl: "./node-app.component.html",
  styleUrls: ["./node-app.component.scss"],
  encapsulation: ViewEncapsulation.None,
})
export class NodeAppComponent {
  private readonly http = inject(HttpService);
  private readonly projectManager = inject(ProjectManager);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject(ElementRef);
  private readonly renderer = inject(Renderer2);

  // route params and resolved data (#712)
  protected readonly routedProject = input.required<Project>({
    alias: "project",
  });
  protected readonly routedNode = input.required<RoutedNode>({ alias: "node" });
  /** The routed data as a stream, like `ActivatedRoute.data`. */
  private readonly routeData = routeStream(
    computed(() => ({
      project: this.routedProject(),
      node: this.routedNode(),
    })),
  );

  userRole = UserRole;
  ui = UI;

  project!: Project;
  id!: string;
  node!: Node;

  ngOnInit() {
    this.routeData.subscribe(({ project, node: { id, node } }) => {
      [this.project, this.id, this.node] = [project, id, node];
      this.build();
    });
  }

  private resolveUrl(url: string) {
    if (/^https?:\/\//i.test(url)) {
      return url;
    }

    if (/^https?:\/\//i.test(this.node.app)) {
      return new URL(url, this.node.app).toString();
    }

    return url;
  }

  private async getApp(): Promise<string> {
    if (/^http/.test(this.node.app)) {
      return await firstValueFrom(
        this.http
          .get("utils/fetch", { url: this.node.app }, { responseType: "text" })
          .pipe(map((resp) => resp as string)),
      );
    }
    return this.node.app;
  }

  async prepareApp() {
    const html = await this.getApp();

    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");

    // Rewrite <link>
    doc.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
      const rawHref = link.getAttribute("href");
      if (!rawHref) return;
      link.setAttribute("href", this.resolveUrl(rawHref));
    });

    // Rewrite <script src>
    doc.querySelectorAll("script[src]").forEach((script) => {
      const rawSrc = script.getAttribute("src");
      if (!rawSrc) return;
      script.setAttribute("src", this.resolveUrl(rawSrc));
    });

    // Rewrite images if needed
    doc.querySelectorAll("img[src]").forEach((img) => {
      const rawSrc = img.getAttribute("src");
      if (!rawSrc) return;
      img.setAttribute("src", this.resolveUrl(rawSrc));
    });

    return doc.documentElement.outerHTML;
  }

  private async build() {
    const { pipeline, launchRequest } = this.project;
    const values = new LaunchValues(pipeline, launchRequest);

    const app = this.renderer.createElement("div");
    const appRoot = app.attachShadow({ mode: "open" });

    this.renderer.setProperty(appRoot, "innerHTML", await this.prepareApp());
    this.renderer.appendChild(this.host.nativeElement, app);

    const links = appRoot.querySelectorAll('link[rel="stylesheet"]');
    links.forEach((old: HTMLLinkElement) => {
      const l = document.createElement("link");
      l.rel = "stylesheet";
      l.href = old.href;
      appRoot.appendChild(l);
      old.remove();
    });

    const styles = appRoot.querySelectorAll("style");
    styles.forEach((old: HTMLStyleElement) => {
      const s = document.createElement("style");
      s.textContent = old.textContent;
      appRoot.appendChild(s);
      old.remove();
    });

    this.renderer.setProperty(window, "Piper", {
      create: () => {
        return {
          appRoot,
          meta: {
            node: toPlain(this.node),
          },
          inputs: Object.fromEntries(values.nodeInputs(this.id)) as NodeInputs,
          save: (inputs: NodeInputs) => {
            // only the inputs the app hands back; a value equal to the
            // default drops the override
            const { inputs: update } = toInstance({ inputs }, NodeToLaunch);
            values.setNodeInputs(this.id, update);

            this.projectManager.markDirty();
          },
          close: () => {
            this.router.navigate(["../.."], {
              relativeTo: this.route,
            });
          },
        };
      },
    });

    const scripts: HTMLScriptElement[] = Array.from(
      appRoot.querySelectorAll("script"),
    );

    for (const script of scripts) {
      const s = document.createElement("script");
      for (const { name, value } of Array.from(script.attributes)) {
        s.setAttribute(name, value);
      }

      if (s.hasAttribute("src")) {
        s.setAttribute("src", s.src);
        s.async = false;
      }
      if (!s.src) {
        s.text = script.textContent ?? "";
      }

      const loadPromise = s.src
        ? new Promise<void>((resolve, reject) => {
            s.onload = () => resolve();
            s.onerror = () => reject(new Error(`Failed to load ${s.src}`));
          })
        : Promise.resolve();

      script.replaceWith(s);
      await loadPromise;
    }
  }
}
