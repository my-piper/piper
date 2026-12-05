import { Component } from "@angular/core";
import { MockArrayPipe } from "src/pipes/mock-array.pipe";

@Component({
  selector: "app-feed-skeleton",
  templateUrl: "./feed-skeleton.component.html",
  styleUrls: ["./feed-skeleton.component.scss"],
  imports: [MockArrayPipe],
})
export class FeedSkeletonComponent {}
