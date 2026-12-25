import {
  Component,
  DOCUMENT,
  computed,
  inject,
  input,
  linkedSignal,
} from "@angular/core";
import first from "lodash/first";
import {
  ImageData,
  ImagesData,
  Launch,
  LaunchArtefact,
  VideoData,
} from "src/models/launch";
import { ImageFallbackDirective } from "../../directives/image-fall-back.directive";
import { ImageSizeDirective } from "../../directives/image-size";
import { TuiButton, TuiIcon, TuiLoader } from "@taiga-ui/core";
import { NgTemplateOutlet, JsonPipe, KeyValuePipe } from "@angular/common";
import { RouterLink } from "@angular/router";
import { ImageProxyPipe } from "src/pipes/image-proxy";

/** Which output (and image of an image array) is shown. */
export interface ShownOutput {
  id: string;
  index: number;
}

/** Asks to keep still what would move on its own, like a playing video. */
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** A card shows at most this many thumbnails of an image array. */
const MAX_THUMBS = 10;

/** The icon of an output that has no picture to show in the strip. */
const ICONS: Record<string, string> = {
  boolean: "switcher",
  integer: "number",
  float: "number",
  string: "text",
  json: "json",
  image: "image",
  "image[]": "image",
  audio: "audio",
  video: "video",
  archive: "archive",
};

/** One button of the outputs strip. */
export interface Thumbnail extends ShownOutput {
  title: string;
  /** The image's place in an image array, from 1; else `null`. */
  ordinal: number | null;
  /** The picture to show, else the icon. */
  image: string | null;
  icon: string;
}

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
    TuiButton,
    TuiIcon,
    NgTemplateOutlet,
    RouterLink,
    TuiLoader,
    JsonPipe,
    KeyValuePipe,
    ImageProxyPipe,
  ],
})
export class LaunchOutputsComponent {
  readonly mode = input<"card" | "full">("card");

  private readonly window = inject(DOCUMENT).defaultView;

  /**
   * The full view starts a video output muted, unless the user asked for
   * reduced motion; a card only shows its poster. Cards never ask the media
   * query: a list renders many of them at once.
   */
  readonly autoplay = computed(
    () =>
      this.mode() === "full" &&
      !this.window?.matchMedia(REDUCED_MOTION_QUERY).matches,
  );

  /** A card without filled outputs says whether more may still come. */
  readonly running = input(false);

  /** The outputs an ended Launch never set, told as such in the full view. */
  readonly missing = input<ReadonlySet<string>>(new Set());

  /**
   * Outputs fill in live: the list replaces the launch on each change, so the
   * default selection is not pinned here.
   */
  readonly launch = input.required<Launch>();

  /** The output to show first, e.g. from the outputs page's query. */
  readonly active = input<ShownOutput | undefined>(undefined);

  /** The output chosen in the strip, else the `active` one. */
  private readonly chosen = linkedSignal(() => this.active());

  private readonly outputs = computed<LaunchArtefact[]>(() => [
    ...(this.launch()?.outputs?.values() ?? []),
  ]);

  /**
   * The shown output: the chosen one, else the Launch Thumbnail once it is
   * filled (#1133), else the first filled one.
   */
  readonly selected = computed<ShownOutput | undefined>(() => {
    const chosen = this.chosen();
    if (chosen) {
      return chosen;
    }
    const entries = [...(this.launch()?.outputs?.entries() ?? [])];
    const filled = entries.filter(([, o]) => !!o.data);
    const [thumbnail] = filled
      .filter(([, o]) => o.launchThumbnail)
      .sort(
        ([a, { order: x }], [b, { order: y }]) =>
          (x ?? Infinity) - (y ?? Infinity) || (a < b ? -1 : 1),
      );
    const id = (thumbnail ?? first(filled) ?? first(entries))?.[0];
    return id ? { id, index: 0 } : undefined;
  });

  /** Whether any output has data to show yet. */
  readonly filled = computed(() => this.outputs().some((o) => !!o.data));

  /** The strip's buttons: one per output, one per image of an array. */
  readonly strip = computed<Thumbnail[]>(() =>
    // In key order, like the `keyvalue` pipe that renders the outputs.
    [...(this.launch()?.outputs?.entries() ?? [])]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .flatMap(([id, o]) => {
        const icon = ICONS[o.type] ?? "json";
        if (o.type === "image[]") {
          const images = (o.data as ImagesData)?.images ?? [];
          return images.slice(0, MAX_THUMBS).map((image, index) => ({
            id,
            index,
            title: o.title,
            ordinal: index + 1,
            image: image.url,
            icon,
          }));
        }
        const image =
          o.type === "image"
            ? (o.data as ImageData)?.url
            : o.type === "video"
              ? (o.data as VideoData)?.poster
              : null;
        return [
          {
            id,
            index: 0,
            title: o.title,
            ordinal: null,
            image: image || null,
            icon,
          },
        ];
      }),
  );

  /** How many thumbnails a card's strip would hold. */
  readonly thumbs = computed(() => this.strip().length);

  isShown({ id, index }: ShownOutput): boolean {
    const shown = this.selected();
    return shown?.id === id && shown.index === index;
  }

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
