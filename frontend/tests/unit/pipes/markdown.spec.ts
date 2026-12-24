import { Component, input } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { MarkdownPipe } from "src/pipes/markdown";

@Component({
  selector: "app-markdown-host",
  template: `
    <div class="trusted" [innerHTML]="source() | markdown"></div>
    <div
      class="sanitized"
      [innerHTML]="source() | markdown: { safe: false }"
    ></div>
  `,
  imports: [MarkdownPipe],
})
class MarkdownHostComponent {
  source = input.required<string>();
}

function render(source: string) {
  TestBed.configureTestingModule({
    imports: [MarkdownHostComponent],
  });
  const fixture = TestBed.createComponent(MarkdownHostComponent);
  fixture.componentRef.setInput("source", source);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe("MarkdownPipe", () => {
  it("renders Markdown as HTML", () => {
    const element = render("# Title\n\nSome **bold** text");

    const trusted = element.querySelector(".trusted");
    expect(trusted.querySelector("h1").textContent).toBe("Title");
    expect(trusted.querySelector("strong").textContent).toBe("bold");
  });

  it("does not take an indented first line for a code block", () => {
    const element = render("    Here is the result\n");

    const trusted = element.querySelector(".trusted");
    expect(trusted.querySelector("code")).toBeNull();
    expect(trusted.querySelector("p").textContent).toBe("Here is the result");
  });

  it("renders nothing for a missing text", () => {
    const element = render(undefined);

    expect(element.querySelector(".trusted").innerHTML).toBe("");
  });

  it("strips scripts and event handlers when the HTML is not trusted", () => {
    const element = render(
      '**text**\n\n<img src="x" onerror="alert(1)"><script>alert(2)</script>',
    );

    const sanitized = element.querySelector(".sanitized");
    expect(sanitized.querySelector("strong").textContent).toBe("text");
    expect(sanitized.querySelector("img").getAttribute("onerror")).toBeNull();
    expect(sanitized.querySelector("script")).toBeNull();
  });
});
