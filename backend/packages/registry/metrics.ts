import { BUILTIN_PACKAGES } from "consts/registry";
import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry,
} from "prom-client";

// Where a requested file comes from. Package and version stay out of the
// labels so the number of series doesn't grow with the catalog.
export type FileSource = "builtin" | "s3";

export function fileSource(nodePackage: string): FileSource {
  return BUILTIN_PACKAGES.has(nodePackage) ? "builtin" : "s3";
}

export type RegistryMetrics = {
  contentType: string;
  observe(status: number, source: FileSource, seconds: number): void;
  render(): Promise<string>;
};

// Metrics of one registry app, kept in their own prom-client registry.
export function createRegistryMetrics(): RegistryMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  const labelNames = ["status", "source"] as const;
  const requests = new Counter({
    name: "registry_requests_total",
    help: "Package Registry file requests",
    labelNames,
    registers: [registry],
  });
  const duration = new Histogram({
    name: "registry_request_duration_seconds",
    help: "Time to answer a Package Registry file request",
    labelNames,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });

  return {
    contentType: registry.contentType,
    observe(status, source, seconds) {
      const labels = { status: String(status), source };
      requests.inc(labels);
      duration.observe(labels, seconds);
    },
    render: () => registry.metrics(),
  };
}
