import { Pipe, PipeTransform } from "@angular/core";
import * as YAML from "yaml";

@Pipe({ name: "yaml" })
export class YamlPipe implements PipeTransform {
  transform(obj: object): string {
    return YAML.stringify(obj, {
      lineWidth: 0,
    });
  }
}
