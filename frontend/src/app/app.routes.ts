import { inject } from "@angular/core";
import { Data, Router, Routes, UrlSegment } from "@angular/router";
import { DeployPipelineComponent } from "src/app/deploy-pipeline/deploy-pipeline.component";
import { EditNodeComponent } from "src/app/edit-node/edit-node.component";
import { EditPipelineVisualComponent } from "src/app/edit-pipeline-visual/edit-pipeline-visual.component";
import { EditPipelineYamlComponent } from "src/app/edit-pipeline-yaml/edit-pipeline-yaml.component";
import { NodeStateComponent } from "src/app/node-state/node-state.component";
import { ProjectComponent } from "src/app/project/project.component";
import { ProjectsComponent } from "src/app/projects/projects.component";
import { SelectNodeComponent } from "src/app/select-node/select-node.component";
import { anonymousGuard } from "src/guards/anonymous.guard";
import { childLaunchGuard } from "src/guards/child-launch.guard";
import { shouldCheckReadmeGuard } from "src/guards/pipeline-readme";
import { saveProjectGuard } from "src/guards/save-project.guard";
import { unsavedYamlGuard } from "src/guards/unsaved-yaml.guard";
import { signinNeededGuard } from "src/guards/signin.guard";
import { deployResolver } from "src/resolvers/deploy";
import { deployDraftResolver } from "src/resolvers/deploy-draft";
import { TestDraftComponent } from "src/app/test-draft/test-draft.component";
import { DraftsComponent } from "src/app/drafts/drafts.component";
import { launchResolver } from "src/resolvers/launch";
import { launchMessagesFilterResolver } from "src/resolvers/launch-messages-filter";
import { launchesResolver } from "src/resolvers/launches";
import {
  launchesFilterResolver,
  nestedLaunchesFilterResolver,
  projectPlaygroundLaunchesFilterResolver,
} from "src/resolvers/launches-filter";
import { globalEnvironmentResolver } from "src/resolvers/global-environment";
import {
  nodeFromLaunchResolver,
  nodeFromProjectResolver,
} from "src/resolvers/node";
import { nodePackageResolver } from "src/resolvers/node-package";
import { projectResolver } from "src/resolvers/project";
import { teamResolver } from "src/resolvers/team";
import { userResolver } from "src/resolvers/user";
import { AssetsComponent } from "./assets/assets.component";
import { AssistantComponent } from "./assistant/assistant.component";
import { BatchesComponent } from "./batches/batches.component";
import { EditNodeAppComponent } from "./edit-node-app/edit-node-app.component";
import { EditNodeDesignComponent } from "./edit-node-design/edit-node-design.component";
import { EditNodeEnvironmentComponent } from "./edit-node-environment/edit-node-environment.component";
import { EditNodeInputsComponent } from "./edit-node-inputs/edit-node-inputs.component";
import { EditNodeScriptComponent } from "./edit-node-script/edit-node-script.component";
import { EditNodeYamlComponent } from "./edit-node-yaml/edit-node-yaml.component";
import { EditPipelineDesignComponent } from "./edit-pipeline-design/edit-pipeline-design.component";
import { EditPipelineEnvironmentComponent } from "./edit-pipeline-environment/edit-pipeline-environment.component";
import { LaunchOutputsPageComponent } from "./launch-outputs-page/launch-outputs-page.component";
import { LaunchesPageComponent } from "./launches-page/launches-page.component";
import { AppLayoutComponent } from "./layout/layout.component";
import { EnvironmentComponent } from "./environment/environment.component";
import { NodeAppComponent } from "./node-app/node-app.component";
import { NodeInLaunchComponent } from "./node-in-launch/node-in-launch.component";
import { NodeInputsComponent } from "./node-inputs/node-inputs.component";
import { NodeJobsComponent } from "./node-jobs/node-jobs.component";
import { LaunchLogsComponent } from "./launch-logs/launch-logs.component";
import { NodeOutputsComponent } from "./node-outputs/node-outputs.component";
import { EditPackageComponent } from "./node-packages/edit/edit-package.component";
import { ExportPackageComponent } from "./node-packages/export/export-package.component";
import { ImportPackageComponent } from "./node-packages/import/import-package.component";
import { NodePackagesComponent } from "./node-packages/node-packages.component";
import { PipelineMessagesComponent } from "./pipeline-messages/pipeline-messages.component";
import { PipelineReadmeComponent } from "./pipeline-readme/pipeline-readme.component";
import { PlayViaApiComponent } from "./play-via-api/play-via-api.component";
import { PlayWithProjectComponent } from "./play-with-project/play-with-project.component";
import { PlaygroundComponent } from "./playground/playground.component";
import { ProjectArtefactsComponent } from "./project-artefacts/project-artefacts.component";
import { ProjectAssetsComponent } from "./project-assets/project-assets.component";
import { ProjectCommentsComponent } from "./project-comments/project-comments.component";
import { ProjectStatsComponent } from "./project-stats/project-stats.component";
import { CloneProjectComponent } from "./projects/clone/clone-project.component";
import { CreateProjectComponent } from "./projects/create/create-project.component";
import { ImportProjectComponent } from "./projects/import/import-project.component";
import { LoginComponent } from "./signin/login.component";
import { SigupComponent } from "./signup/signup.component";
import { UpdatePipelineNodesComponent } from "./update-pipeline-nodes/update-pipeline-nodes.component";
import { SettingsComponent } from "./settings/settings.component";
import { EditTeamComponent } from "./teams/edit/edit-team.component";
import { TeamsComponent } from "./teams/teams.component";
import { ApiTokensComponent } from "./api-tokens/api-tokens.component";
import { EditUserComponent } from "./users/edit/edit-user.component";
import { UsersComponent } from "./users/users.component";
import { DialogLabel, titled } from "src/utils/route-dialog";

const LAUNCH_OUTPUTS_LABEL = $localize`:@@label.launch_outputs:Launch outputs`;

/** A dialog label naming a plain value (a login, a deploy address), not a Localized Text. */
function named(prefix: string, name: string | undefined): string {
  return name ? `${prefix}: ${name}` : prefix;
}

/** Names a Draft by the address it will answer at once published. */
const TEST_DRAFT_LABEL: DialogLabel = ({ draft }: Data) =>
  named(
    $localize`:@@label.test_draft:Test draft`,
    draft && [draft.prefix, draft.slug].filter(Boolean).join("/"),
  );

/** Names the deploy by its address, `prefix/slug` or `slug`. */
const CALL_VIA_API_LABEL: DialogLabel = ({ deploy }: Data) =>
  named(
    $localize`:@@label.call_via_api:Call via API`,
    deploy && [deploy.prefix, deploy.slug].filter(Boolean).join("/"),
  );

/** Children of the Projects page, which a Project id can never be. */
const PROJECTS_PAGES = new Set(["new", "import", "clone"]);

export function projectIdMatcher(
  segments: UrlSegment[],
): { consumed: UrlSegment[]; posParams: { [key: string]: UrlSegment } } | null {
  if (
    segments.length >= 2 &&
    segments[0].path === "projects" &&
    !PROJECTS_PAGES.has(segments[1].path)
  ) {
    return {
      consumed: segments.slice(0, 2),
      posParams: {
        id: segments[1],
      },
    };
  }

  return null;
}

export const routes: Routes = [
  // The backend sends single sign-on results to /en/... (the production base
  // href). The dev server builds without localize and serves the app at "/",
  // so drop the prefix here, keeping the query.
  {
    path: "en",
    children: [
      {
        path: "**",
        redirectTo: ({ url, queryParams }) =>
          inject(Router).createUrlTree(["/", ...url.map(({ path }) => path)], {
            queryParams,
          }),
      },
    ],
  },
  {
    path: "login",
    canActivate: [anonymousGuard],
    component: LoginComponent,
  },
  {
    path: "signup",
    canActivate: [anonymousGuard],
    component: SigupComponent,
  },
  {
    path: "",
    component: AppLayoutComponent,
    children: [
      {
        path: "play",
        component: PlaygroundComponent,
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "",
            pathMatch: "full",
            redirectTo: "/projects",
          },
          {
            path: ":id",
            resolve: {
              project: projectResolver,
            },
            component: PlayWithProjectComponent,
            children: [
              {
                path: "readme",
                component: PipelineReadmeComponent,
              },
              {
                path: "scheme",
                // A read-only canvas without runs: no other flags. It takes
                // the whole area, like the editor's canvas.
                data: { fullBleed: true },
                component: EditPipelineVisualComponent,
              },
              {
                path: "api/:prefix/:slug",
                resolve: {
                  deploy: deployResolver,
                },
                component: PlayViaApiComponent,
              },
              {
                path: "api/:slug",
                resolve: {
                  deploy: deployResolver,
                },
                component: PlayViaApiComponent,
              },
              {
                path: "comments",
                component: ProjectCommentsComponent,
              },
              {
                path: "batches",
                component: BatchesComponent,
              },
              {
                path: "",
                resolve: {
                  filter: projectPlaygroundLaunchesFilterResolver,
                },
                data: { compact: true },
                component: LaunchesPageComponent,
                canActivate: [shouldCheckReadmeGuard],
                children: [
                  {
                    path: "outputs/:id",
                    component: LaunchOutputsPageComponent,
                    resolve: {
                      launch: launchResolver,
                    },
                    data: { dialogLabel: LAUNCH_OUTPUTS_LABEL },
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        path: "launches/:id",
        component: EditPipelineVisualComponent,
        canActivate: [signinNeededGuard],
        data: {
          fullBleed: true,
          project: null,
          runs: true,
        },
        resolve: {
          launch: launchResolver,
        },
        children: [
          {
            path: "nodes/:id",
            outlet: "right",
            component: NodeInLaunchComponent,
            resolve: {
              node: nodeFromLaunchResolver,
            },
            children: [
              {
                path: "",
                redirectTo: "outputs",
                pathMatch: "full",
              },
              {
                path: "outputs",
                component: NodeOutputsComponent,
              },
              {
                path: "inputs",
                component: NodeInputsComponent,
              },
              {
                path: "state",
                component: NodeStateComponent,
              },
              {
                path: "logs",
                component: LaunchLogsComponent,
              },
              {
                path: "jobs",
                component: NodeJobsComponent,
              },
            ],
          },
          {
            path: "logs",
            outlet: "right",
            component: LaunchLogsComponent,
          },
          {
            path: "outputs",
            component: LaunchOutputsPageComponent,
          },
          {
            path: "child/:node",
            canActivate: [childLaunchGuard],
            children: [],
          },
          {
            path: "nested",
            component: LaunchesPageComponent,
            resolve: {
              filter: nestedLaunchesFilterResolver,
            },
          },
          {
            path: "messages",
            resolve: {
              filter: launchMessagesFilterResolver,
            },
            component: PipelineMessagesComponent,
          },
        ],
      },
      {
        matcher: projectIdMatcher,
        component: ProjectComponent,
        data: { fullBleed: true },
        canActivate: [signinNeededGuard],
        canDeactivate: [saveProjectGuard],
        resolve: {
          project: projectResolver,
        },
        runGuardsAndResolvers: "pathParamsChange",
        children: [
          {
            path: "artefacts",
            component: ProjectArtefactsComponent,
          },
          {
            path: "environment",
            resolve: {
              environment: globalEnvironmentResolver,
            },
            component: EditPipelineEnvironmentComponent,
          },
          {
            path: "yaml",
            component: EditPipelineYamlComponent,
            canDeactivate: [unsavedYamlGuard],
          },
          {
            path: "design",
            component: EditPipelineDesignComponent,
          },
          {
            path: "deploy",
            component: DeployPipelineComponent,
            children: [
              // before the Deploys' routes; "~" is in no Deploy prefix
              ...["~draft/:slug", "~draft/:prefix/:slug"].map((path) => ({
                path,
                resolve: {
                  draft: deployDraftResolver,
                },
                component: TestDraftComponent,
                data: { dialogLabel: TEST_DRAFT_LABEL },
              })),
              {
                path: ":slug",
                resolve: {
                  deploy: deployResolver,
                },
                component: PlayViaApiComponent,
                data: { dialogLabel: CALL_VIA_API_LABEL },
              },
              {
                path: ":prefix/:slug",
                resolve: {
                  deploy: deployResolver,
                },
                component: PlayViaApiComponent,
                data: { dialogLabel: CALL_VIA_API_LABEL },
              },
            ],
          },
          // the Project's launches, or one of its Deploys' calls
          ...[
            "launches",
            "launches/deploy/:slug",
            "launches/deploy/:prefix/:slug",
          ].map((path) => ({
            path,
            component: LaunchesPageComponent,
            resolve: {
              filter: launchesFilterResolver,
            },
            data: { originFilter: true },
            children: [
              {
                path: "outputs/:id",
                component: LaunchOutputsPageComponent,
                resolve: {
                  launch: launchResolver,
                },
                data: { dialogLabel: LAUNCH_OUTPUTS_LABEL },
              },
            ],
          })),
          {
            path: "stats",
            component: ProjectStatsComponent,
          },
          {
            path: "node-updates",
            component: UpdatePipelineNodesComponent,
          },
          {
            path: "assets",
            component: ProjectAssetsComponent,
          },
          {
            path: "",
            component: EditPipelineVisualComponent,
            data: {
              editable: true,
              runs: true,
            },
            resolve: {
              launches: launchesResolver,
            },
            runGuardsAndResolvers: "pathParamsChange",
            children: [
              {
                path: "launches/:id",
                resolve: {
                  launch: launchResolver,
                },
                outlet: "right",
                children: [
                  {
                    path: "nodes/:id",
                    component: NodeInLaunchComponent,
                    resolve: {
                      node: nodeFromLaunchResolver,
                    },
                    children: [
                      {
                        path: "",
                        redirectTo: "outputs",
                        pathMatch: "full",
                      },
                      {
                        path: "outputs",
                        component: NodeOutputsComponent,
                      },
                      {
                        path: "inputs",
                        component: NodeInputsComponent,
                      },
                      {
                        path: "state",
                        component: NodeStateComponent,
                      },
                      {
                        path: "logs",
                        component: LaunchLogsComponent,
                      },
                      {
                        path: "jobs",
                        component: NodeJobsComponent,
                      },
                    ],
                  },
                ],
              },
              {
                path: "add-node",
                component: SelectNodeComponent,
                outlet: "left",
              },
              {
                path: "assistant",
                component: AssistantComponent,
                outlet: "bottom",
              },
              {
                path: "apps/:id",
                component: NodeAppComponent,
                resolve: {
                  node: nodeFromProjectResolver,
                },
              },
              {
                path: "nodes/:id",
                component: EditNodeInputsComponent,
                outlet: "right",
                resolve: {
                  node: nodeFromProjectResolver,
                },
              },
              {
                path: "nodes/:id/edit",
                component: EditNodeComponent,
                resolve: {
                  node: nodeFromProjectResolver,
                },
                children: [
                  {
                    path: "script",
                    component: EditNodeScriptComponent,
                  },
                  {
                    path: "app",
                    component: EditNodeAppComponent,
                  },
                  {
                    path: "yaml",
                    component: EditNodeYamlComponent,
                  },
                  {
                    path: "environment",
                    component: EditNodeEnvironmentComponent,
                  },
                  {
                    path: "",
                    component: EditNodeDesignComponent,
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        path: "projects",
        component: ProjectsComponent,
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "new",
            component: CreateProjectComponent,
            data: {
              dialogLabel: $localize`:@@label.new_project:New project`,
              // the new project form is short
              dialogSize: "s",
            },
          },
          {
            path: "clone/:id",
            component: CloneProjectComponent,
            data: {
              dialogLabel: $localize`:@@label.clone_project:Clone project`,
              dialogSize: "s",
            },
          },
          {
            path: "import",
            component: ImportProjectComponent,
            data: {
              dialogLabel: $localize`:@@label.import_pipeline:Import a Pipeline (YAML or URL)`,
            },
          },
        ],
      },
      {
        path: "assets",
        component: AssetsComponent,
        canActivate: [signinNeededGuard],
      },
      {
        path: "environment",
        component: EnvironmentComponent,
        canActivate: [signinNeededGuard],
        resolve: {
          environment: globalEnvironmentResolver,
        },
      },
      {
        path: "launches",
        component: LaunchesPageComponent,
        resolve: {
          filter: launchesFilterResolver,
        },
        data: { originFilter: true },
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "outputs/:id",
            component: LaunchOutputsPageComponent,
            resolve: {
              launch: launchResolver,
            },
            data: { dialogLabel: LAUNCH_OUTPUTS_LABEL },
          },
        ],
      },
      {
        path: "packages",
        component: NodePackagesComponent,
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "add",
            component: EditPackageComponent,
            data: {
              dialogLabel: $localize`:@@label.new_package:New package`,
            },
          },
          {
            path: "import",
            component: ImportPackageComponent,
            data: {
              dialogLabel: $localize`:@@label.import_package:Import package`,
            },
          },
          {
            path: ":package/export",
            resolve: {
              nodePackage: nodePackageResolver,
            },
            component: ExportPackageComponent,
            data: {
              dialogLabel: ({ nodePackage }: Data) =>
                titled(
                  $localize`:@@label.export_package:Export package`,
                  nodePackage?.title,
                ),
            },
          },
          {
            path: ":package",
            component: EditPackageComponent,
            resolve: {
              nodePackage: nodePackageResolver,
            },
            data: {
              dialogLabel: ({ nodePackage }: Data) =>
                titled(
                  $localize`:@@label.edit_package:Edit package`,
                  nodePackage?.title,
                ),
            },
          },
        ],
      },
      {
        path: "users",
        component: UsersComponent,
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "add",
            component: EditUserComponent,
            data: { dialogLabel: $localize`:@@label.create_user:Create user` },
          },
          {
            path: ":user",
            component: EditUserComponent,
            resolve: {
              user: userResolver,
            },
            data: {
              dialogLabel: ({ user }: Data) =>
                named($localize`:@@label.edit_user:Edit user`, user?._id),
            },
          },
        ],
      },
      {
        path: "drafts",
        component: DraftsComponent,
        canActivate: [signinNeededGuard],
      },
      {
        path: "api-tokens",
        component: ApiTokensComponent,
        canActivate: [signinNeededGuard],
      },
      {
        path: "teams",
        component: TeamsComponent,
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "add",
            component: EditTeamComponent,
            data: { dialogLabel: $localize`:@@label.create_team:Create team` },
          },
          {
            path: ":team",
            component: EditTeamComponent,
            resolve: {
              team: teamResolver,
            },
            data: {
              dialogLabel: ({ team }: Data) =>
                named($localize`:@@label.edit_team:Edit team`, team?.name),
            },
          },
        ],
      },
      {
        path: "settings",
        component: SettingsComponent,
        canActivate: [signinNeededGuard],
      },
      {
        path: "**",
        redirectTo: "/projects",
      },
    ],
  },
];
