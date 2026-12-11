import { Pipe, PipeTransform, inject } from "@angular/core";
import { plainToInstance } from "class-transformer";
import { map, Observable } from "rxjs";
import { PipelineFinishedMetric } from "src/models/pipeline-finished-metric";
import { HttpService } from "src/services/http.service";

@Pipe({ name: "pipelineFinishedMetric" })
export class PipelineFinishedMetricPipe implements PipeTransform {
  private readonly http = inject(HttpService);

  transform(launch: string): Observable<PipelineFinishedMetric | null> {
    return this.http
      .get(`launches/${launch}/metrics/finished`)
      .pipe(
        map((json) =>
          json ? plainToInstance(PipelineFinishedMetric, json) : null,
        ),
      );
  }
}
