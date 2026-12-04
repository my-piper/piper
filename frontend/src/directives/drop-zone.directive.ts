import {
  Directive,
  ElementRef,
  OnDestroy,
  OnInit,
  output,
} from "@angular/core";
import { DropZoneHub } from "src/services/drop-zone.hub";

@Directive({
  selector: "[dropZone]",
  standalone: false,
})
export class DropZoneDirective implements OnInit, OnDestroy {
  readonly drop = output<{
    top: number;
    left: number;
    payload: any;
  }>();

  constructor(
    private dropZoneService: DropZoneHub,
    private hostRef: ElementRef<HTMLElement>,
  ) {}

  ngOnInit(): void {
    const { nativeElement: el } = this.hostRef;
    this.dropZoneService.register(el, this);
  }

  ngOnDestroy(): void {
    const { nativeElement: el } = this.hostRef;
    this.dropZoneService.remove(el);
  }
}
