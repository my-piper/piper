import {
  Component,
  computed,
  ElementRef,
  input,
  linkedSignal,
  viewChildren,
} from "@angular/core";
import first from "lodash/first";
import {
  ImageData,
  ImagesData,
  Launch,
  LaunchArtefact,
} from "src/models/launch";
import { ImageFallbackDirective } from "../../directives/image-fall-back.directive";
import { ImageSizeDirective } from "../../directives/image-size";
import { TuiIcon, TuiLoader } from "@taiga-ui/core";
import {
  NgTemplateOutlet,
  JsonPipe,
  SlicePipe,
  KeyValuePipe,
} from "@angular/common";
import { RouterLink } from "@angular/router";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { ImageProxyPipe } from "src/pipes/image-proxy";

/** Which output (and image of an image array) is shown. */
export interface ShownOutput {
  id: string;
  index: number;
}

/** A card shows at most this many thumbnails of an image array. */
const MAX_THUMBS = 10;

@Component({
  selector: "app-launch-outputs",
  host: {
    "[attr.data-mode]": "mode()",
  },
  templateUrl: "./launch-outputs.component.html",
  styleUrls: ["./launch-outputs.component.scss"],
  imports: [
    ImageFallbackDirective,
    ImageSizeDirective,
    TuiIcon,
    NgTemplateOutlet,
    RouterLink,
    TuiLoader,
    JsonPipe,
    SlicePipe,
    KeyValuePipe,
    I18nPipe,
    ImageProxyPipe,
  ],
})
export class LaunchOutputsComponent {
  readonly mode = input<"card" | "full">("card");

  /** A card without filled outputs says whether more may still come. */
  readonly running = input(false);

  /**
   * Outputs fill in live: the list replaces the launch on each change, so the
   * default selection is not pinned here.
   */
  readonly launch = input.required<Launch>();

  /** The output to show first, e.g. from the outputs page's query. */
  readonly active = input<ShownOutput | undefined>(undefined);

  /** The output chosen in the strip, else the `active` one. */
  private readonly chosen = linkedSignal(() => this.active());

  readonly buttons = viewChildren<ElementRef>("buttonRef");

  private readonly outputs = computed<LaunchArtefact[]>(() => [
    ...(this.launch()?.outputs?.values() ?? []),
  ]);

  /** The shown output: the chosen one, else the first filled one. */
  readonly selected = computed<ShownOutput | undefined>(() => {
    const chosen = this.chosen();
    if (chosen) {
      return chosen;
    }
    const entries = [...(this.launch()?.outputs?.entries() ?? [])];
    const filled = entries.find(([, o]) => !!o.data);
    const id = filled?.[0] ?? first(entries)?.[0];
    return id ? { id, index: 0 } : undefined;
  });

  /** Whether any output has data to show yet. */
  readonly filled = computed(() => this.outputs().some((o) => !!o.data));

  /** How many thumbnails a card's strip would hold. */
  readonly thumbs = computed(() =>
    this.outputs().reduce(
      (sum, o) =>
        sum +
        (o.type === "image[]"
          ? Math.min((o.data as ImagesData)?.images?.length ?? 0, MAX_THUMBS)
          : 1),
      0,
    ),
  );

  activate(id: string, index: number = 0) {
    this.chosen.set({ id, index });
  }

  startDrag(event: DragEvent, output: LaunchArtefact) {
    switch (output.type) {
      case "image": {
        const image = output.data as ImageData;
        event.dataTransfer.setData("text/uri", image.url);
        break;
      }
    }
  }
}
