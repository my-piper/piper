import { ResolveFn } from "@angular/router";
import { Launch } from "src/models/launch";
import { Node } from "src/models/node";
import { Project } from "src/models/project";

/** The `node` route datum; a routed component takes it as its `node` input. */
export interface RoutedNode {
  id: string;
  node: Node;
}

export const nodeFromProjectResolver = ((route) => {
  const { id } = route.params;
  const project = route.parent.data["project"] as Project;
  return { id, node: project.pipeline.nodes.get(id) };
}) satisfies ResolveFn<RoutedNode>;

export const nodeFromLaunchResolver = ((route) => {
  const { id } = route.params;
  const launch = route.parent.data["launch"] as Launch;
  return { id, node: launch.pipeline.nodes.get(id) };
}) satisfies ResolveFn<RoutedNode>;
