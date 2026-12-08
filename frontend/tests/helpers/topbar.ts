import { NgTemplateOutlet } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  createComponent,
  EnvironmentInjector,
  inject,
} from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { TopbarService } from "src/services/topbar.service";

/** Shows the top bar slots pages fill, like AppLayoutComponent does. */
@Component({
  selector: "app-topbar-outlet-stub",
  template: `<ng-container [ngTemplateOutlet]="topbar.content()" />
    <ng-container [ngTemplateOutlet]="topbar.actions()" />`,
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.Eager,
})
class TopbarOutletStubComponent {
  readonly topbar = inject(TopbarService);
}

/**
 * Renders what pages put in the app top bar next to `fixture`. `topbar` is
 * its element; `detectChanges` updates the fixture and the bar together.
 */
export function attachTopbar(fixture: ComponentFixture<unknown>) {
  // A second TestBed fixture would detach the app root (TestBed keeps one
  // root element in the DOM), so the outlet is created and attached by hand.
  const bar = createComponent(TopbarOutletStubComponent, {
    environmentInjector: TestBed.inject(EnvironmentInjector),
  });
  document.body.appendChild(bar.location.nativeElement);
  bar.changeDetectorRef.detectChanges();
  const topbar = bar.location.nativeElement as HTMLElement;
  fixture.componentRef.onDestroy(() => {
    bar.destroy();
    topbar.remove();
  });
  const detectChanges = () => {
    fixture.detectChanges();
    bar.changeDetectorRef.detectChanges();
  };
  return { topbar, detectChanges };
}
