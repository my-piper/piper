import {
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  OnInit,
  output,
} from "@angular/core";
import { DropZoneHub } from "src/services/drop-zone.hub";

@Directive({ selector: "[dropZone]" })
export class DropZoneDirective implements OnInit {
  private readonly dropZoneService = inject(DropZoneHub);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly drop = output<{
    top: number;
    left: number;
    payload: any;
  }>();

  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    const { nativeElement: el } = this.hostRef;
    this.dropZoneService.register(el, this);
    this.destroyRef.onDestroy(() => this.dropZoneService.remove(el));
  }
}
