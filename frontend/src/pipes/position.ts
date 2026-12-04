import { Pipe, PipeTransform } from "@angular/core";

type Point = { x: number; y: number };

@Pipe({
  name: "position",
  standalone: false,
})
export class PositionPipe implements PipeTransform {
  transform({ x, y }: Point) {
    return {
      top: `${y}px`,
      left: `${x}px`,
    };
  }
}
