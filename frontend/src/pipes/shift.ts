import { Pipe, PipeTransform } from "@angular/core";

type Point = { x: number; y: number };
type Shift = { x?: number; y?: number };

@Pipe({
  name: "shift",
  // impure: the canvas moves a node by editing its `arrange` in
  // place, so the same point can have a new position (#730)
  pure: false,
})
export class ShiftPipe implements PipeTransform {
  transform({ x, y }: Point, { x: shiftX, y: shiftY }: Shift): Point {
    return { x: x + (shiftX || 0), y: y + (shiftY || 0) };
  }
}
