import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import {
  BreadcrumbsComponent,
  Crumb,
  projectCrumbs,
} from "src/app/breadcrumbs/breadcrumbs.component";
import { configureAppTestingModule } from "../helpers/editor";

@Component({
  template: `<app-breadcrumbs [crumbs]="crumbs()"
    ><b data-testid="here">Here</b></app-breadcrumbs
  >`,
  imports: [BreadcrumbsComponent],
})
class HostComponent {
  readonly crumbs = signal<Crumb[]>([]);
}

function render(crumbs: Crumb[]) {
  configureAppTestingModule();
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentInstance.crumbs.set(crumbs);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

function links(element: HTMLElement) {
  return Array.from(element.querySelectorAll("tui-breadcrumbs a")).map((a) => [
    a.textContent.trim(),
    a.getAttribute("href"),
  ]);
}

describe("BreadcrumbsComponent", () => {
  it("links each crumb and ends with the projected current page", () => {
    const element = render([
      { label: "Pipelines", link: "/projects" },
      { label: "Project A", link: ["/projects", "a"], shrink: true },
    ]);

    const nav = element.querySelector("app-breadcrumbs");
    const current = nav.querySelector("[aria-current=page]");
    expect(nav.getAttribute("role")).toBe("navigation");
    expect(links(element)).toEqual([
      ["Pipelines", "/projects"],
      ["Project A", "/projects/a"],
    ]);
    expect(current.querySelector("[data-testid=here]")).not.toBeNull();
    expect(nav.textContent.trim().endsWith("Here")).toBe(true);
  });

  it("leads back to the nearest crumb, for phones", () => {
    const element = render([
      { label: "Pipelines", link: "/projects" },
      { label: "Images", link: "/projects", queryParams: { folder: "Images" } },
    ]);

    const back = element.querySelector("a.back");
    expect(back.getAttribute("aria-label")).toBe("Images");
    expect(back.getAttribute("href")).toBe("/projects?folder=Images");
  });

  it("has no back button without crumbs", () => {
    const element = render([]);

    expect(element.querySelector("a.back")).toBeNull();
  });
});

describe("projectCrumbs", () => {
  it("leads to the Pipelines list, cleared of a folder filter", () => {
    expect(projectCrumbs(undefined)).toEqual([
      {
        label: "Pipelines",
        link: "/projects",
        queryParams: { folder: null },
      },
    ]);
  });

  it("adds the Project's folder, opening the list filtered to it", () => {
    const element = render(projectCrumbs("Images"));

    expect(links(element)).toEqual([
      ["Pipelines", "/projects"],
      ["Images", "/projects?folder=Images"],
    ]);
  });
});
