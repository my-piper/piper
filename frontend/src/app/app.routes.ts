import { Data, Routes, UrlSegment } from "@angular/router";
import { anonymousGuard } from "src/guards/anonymous.guard";
import { childLaunchGuard } from "src/guards/child-launch.guard";
import { shouldCheckReadmeGuard } from "src/guards/pipeline-readme";
import { saveProjectGuard } from "src/guards/save-project.guard";
import { unsavedYamlGuard } from "src/guards/unsaved-yaml.guard";
import { signinNeededGuard } from "src/guards/signin.guard";
import { deployResolver } from "src/resolvers/deploy";
import { deployDraftResolver } from "src/resolvers/deploy-draft";
import { testCaseResolver } from "src/resolvers/test-case";
import { draftChangesResolver } from "src/resolvers/draft-changes";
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
import {
  LAYOUT_FAILED_PATH,
  LOAD_FAILED_PATH,
  loadFailedGuard,
  loadFailureResolver,
} from "src/providers/navigation-error";
import { AppLayoutComponent } from "./layout/layout.component";
import { LoadFailedComponent } from "./load-failed/load-failed.component";
import { LoginComponent } from "./signin/login.component";
import { draftAddress } from "src/models/deploy-draft";
import { DialogLabel, titled } from "src/utils/route-dialog";

const LAUNCH_OUTPUTS_LABEL = "Launch outputs";

/** Names a Draft by the address it will answer at once published. */
const TEST_CASE_LABEL: DialogLabel = ({ testCase }: Data) =>
  titled("Test case", testCase?.name);
const TEST_DRAFT_LABEL: DialogLabel = ({ draft }: Data) =>
  titled(
    "Test draft",
    draft && [draft.prefix, draft.slug].filter(Boolean).join("/"),
  );

/** Names the Draft whose changes are shown by its address. */
const DRAFT_CHANGES_LABEL: DialogLabel = ({ changes }: Data) =>
  titled("Draft changes", changes && draftAddress(changes.draft));

/** Names the deploy by its address, `prefix/slug` or `slug`. */
const CALL_VIA_API_LABEL: DialogLabel = ({ deploy }: Data) =>
  titled(
    "Call via API",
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
  {
    path: "login",
    canActivate: [anonymousGuard],
    component: LoginComponent,
  },
  {
    path: "signup",
    canActivate: [anonymousGuard],
    loadComponent: () =>
      import("src/app/signup/signup.component").then((m) => m.SigupComponent),
  },
  {
    path: LAYOUT_FAILED_PATH,
    canMatch: [loadFailedGuard],
    resolve: { failure: loadFailureResolver },
    component: LoadFailedComponent,
  },
  {
    path: "",
    component: AppLayoutComponent,
    children: [
      {
        path: "play",
        loadComponent: () =>
          import("src/app/playground/playground.component").then(
            (m) => m.PlaygroundComponent,
          ),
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
            loadComponent: () =>
              import(
                "src/app/play-with-project/play-with-project.component"
              ).then((m) => m.PlayWithProjectComponent),
            children: [
              {
                path: "readme",
                loadComponent: () =>
                  import(
                    "src/app/pipeline-readme/pipeline-readme.component"
                  ).then((m) => m.PipelineReadmeComponent),
              },
              {
                path: "scheme",
                // A read-only canvas without runs: no other flags. It takes
                // the whole area, like the editor's canvas.
                data: { fullBleed: true },
                loadComponent: () =>
                  import(
                    "src/app/edit-pipeline-visual/edit-pipeline-visual.component"
                  ).then((m) => m.EditPipelineVisualComponent),
              },
              {
                path: "api/:prefix/:slug",
                resolve: {
                  deploy: deployResolver,
                },
                loadComponent: () =>
                  import("src/app/play-via-api/play-via-api.component").then(
                    (m) => m.PlayViaApiComponent,
                  ),
              },
              {
                path: "api/:slug",
                resolve: {
                  deploy: deployResolver,
                },
                loadComponent: () =>
                  import("src/app/play-via-api/play-via-api.component").then(
                    (m) => m.PlayViaApiComponent,
                  ),
              },
              {
                path: "comments",
                loadComponent: () =>
                  import(
                    "src/app/project-comments/project-comments.component"
                  ).then((m) => m.ProjectCommentsComponent),
              },
              {
                path: "",
                resolve: {
                  filter: projectPlaygroundLaunchesFilterResolver,
                },
                data: { compact: true },
                loadComponent: () =>
                  import("src/app/launches-page/launches-page.component").then(
                    (m) => m.LaunchesPageComponent,
                  ),
                canActivate: [shouldCheckReadmeGuard],
                children: [
                  {
                    path: "outputs/:id",
                    loadComponent: () =>
                      import(
                        "src/app/launch-outputs-page/launch-outputs-page.component"
                      ).then((m) => m.LaunchOutputsPageComponent),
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
        loadComponent: () =>
          import(
            "src/app/edit-pipeline-visual/edit-pipeline-visual.component"
          ).then((m) => m.EditPipelineVisualComponent),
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
            loadComponent: () =>
              import("src/app/node-in-launch/node-in-launch.component").then(
                (m) => m.NodeInLaunchComponent,
              ),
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
                loadComponent: () =>
                  import("src/app/node-outputs/node-outputs.component").then(
                    (m) => m.NodeOutputsComponent,
                  ),
              },
              {
                path: "inputs",
                loadComponent: () =>
                  import("src/app/node-inputs/node-inputs.component").then(
                    (m) => m.NodeInputsComponent,
                  ),
              },
              {
                path: "state",
                loadComponent: () =>
                  import("src/app/node-state/node-state.component").then(
                    (m) => m.NodeStateComponent,
                  ),
              },
              {
                path: "logs",
                loadComponent: () =>
                  import("src/app/launch-logs/launch-logs.component").then(
                    (m) => m.LaunchLogsComponent,
                  ),
              },
              {
                path: "jobs",
                loadComponent: () =>
                  import("src/app/node-jobs/node-jobs.component").then(
                    (m) => m.NodeJobsComponent,
                  ),
              },
            ],
          },
          {
            path: "logs",
            outlet: "right",
            loadComponent: () =>
              import("src/app/launch-logs/launch-logs.component").then(
                (m) => m.LaunchLogsComponent,
              ),
          },
          {
            path: "outputs",
            loadComponent: () =>
              import(
                "src/app/launch-outputs-page/launch-outputs-page.component"
              ).then((m) => m.LaunchOutputsPageComponent),
          },
          {
            path: "child/:node",
            canActivate: [childLaunchGuard],
            children: [],
          },
          {
            path: "nested",
            loadComponent: () =>
              import("src/app/launches-page/launches-page.component").then(
                (m) => m.LaunchesPageComponent,
              ),
            resolve: {
              filter: nestedLaunchesFilterResolver,
            },
          },
          {
            path: "messages",
            resolve: {
              filter: launchMessagesFilterResolver,
            },
            loadComponent: () =>
              import(
                "src/app/pipeline-messages/pipeline-messages.component"
              ).then((m) => m.PipelineMessagesComponent),
          },
        ],
      },
      {
        matcher: projectIdMatcher,
        loadComponent: () =>
          import("src/app/project/project.component").then(
            (m) => m.ProjectComponent,
          ),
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
            loadComponent: () =>
              import(
                "src/app/project-artefacts/project-artefacts.component"
              ).then((m) => m.ProjectArtefactsComponent),
          },
          {
            path: "environment",
            resolve: {
              environment: globalEnvironmentResolver,
            },
            loadComponent: () =>
              import(
                "src/app/edit-pipeline-environment/edit-pipeline-environment.component"
              ).then((m) => m.EditPipelineEnvironmentComponent),
          },
          {
            path: "yaml",
            loadComponent: () =>
              import(
                "src/app/edit-pipeline-yaml/edit-pipeline-yaml.component"
              ).then((m) => m.EditPipelineYamlComponent),
            canDeactivate: [unsavedYamlGuard],
          },
          {
            path: "design",
            loadComponent: () =>
              import(
                "src/app/edit-pipeline-design/edit-pipeline-design.component"
              ).then((m) => m.EditPipelineDesignComponent),
          },
          {
            path: "deploy",
            loadComponent: () =>
              import("src/app/deploy-pipeline/deploy-pipeline.component").then(
                (m) => m.DeployPipelineComponent,
              ),
            children: [
              // before the Deploys' routes; "~" is in no Deploy prefix
              ...["~draft/:slug", "~draft/:prefix/:slug"].map((path) => ({
                path,
                resolve: {
                  draft: deployDraftResolver,
                },
                loadComponent: () =>
                  import("src/app/test-draft/test-draft.component").then(
                    (m) => m.TestDraftComponent,
                  ),
                data: { dialogLabel: TEST_DRAFT_LABEL },
              })),
              ...["~changes/:slug", "~changes/:prefix/:slug"].map((path) => ({
                path,
                resolve: {
                  changes: draftChangesResolver,
                },
                loadComponent: () =>
                  import("src/app/draft-changes/draft-changes.component").then(
                    (m) => m.DraftChangesComponent,
                  ),
                data: { dialogLabel: DRAFT_CHANGES_LABEL },
              })),
              {
                path: ":slug",
                resolve: {
                  deploy: deployResolver,
                },
                loadComponent: () =>
                  import("src/app/play-via-api/play-via-api.component").then(
                    (m) => m.PlayViaApiComponent,
                  ),
                data: { dialogLabel: CALL_VIA_API_LABEL },
              },
              {
                path: ":prefix/:slug",
                resolve: {
                  deploy: deployResolver,
                },
                loadComponent: () =>
                  import("src/app/play-via-api/play-via-api.component").then(
                    (m) => m.PlayViaApiComponent,
                  ),
                data: { dialogLabel: CALL_VIA_API_LABEL },
              },
            ],
          },
          {
            path: "tests",
            loadComponent: () =>
              import("src/app/project-tests/project-tests.component").then(
                (m) => m.ProjectTestsComponent,
              ),
            children: [
              {
                path: "new",
                loadComponent: () =>
                  import("src/app/test-case/test-case.component").then(
                    (m) => m.TestCaseComponent,
                  ),
                data: { dialogLabel: "New test case" },
              },
              {
                path: ":case",
                resolve: {
                  testCase: testCaseResolver,
                },
                loadComponent: () =>
                  import("src/app/test-case/test-case.component").then(
                    (m) => m.TestCaseComponent,
                  ),
                data: { dialogLabel: TEST_CASE_LABEL },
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
            loadComponent: () =>
              import("src/app/launches-page/launches-page.component").then(
                (m) => m.LaunchesPageComponent,
              ),
            resolve: {
              filter: launchesFilterResolver,
            },
            data: { originFilter: true },
            children: [
              {
                path: "outputs/:id",
                loadComponent: () =>
                  import(
                    "src/app/launch-outputs-page/launch-outputs-page.component"
                  ).then((m) => m.LaunchOutputsPageComponent),
                resolve: {
                  launch: launchResolver,
                },
                data: { dialogLabel: LAUNCH_OUTPUTS_LABEL },
              },
            ],
          })),
          {
            path: "errors",
            loadComponent: () =>
              import("src/app/project-errors/project-errors.component").then(
                (m) => m.ProjectErrorsComponent,
              ),
          },
          {
            path: "stats",
            loadComponent: () =>
              import("src/app/project-stats/project-stats.component").then(
                (m) => m.ProjectStatsComponent,
              ),
          },
          {
            path: "node-updates",
            loadComponent: () =>
              import(
                "src/app/update-pipeline-nodes/update-pipeline-nodes.component"
              ).then((m) => m.UpdatePipelineNodesComponent),
          },
          {
            path: "suggestions",
            loadComponent: () =>
              import(
                "src/app/project-suggestions/project-suggestions.component"
              ).then((m) => m.ProjectSuggestionsComponent),
          },
          {
            path: "assets",
            loadComponent: () =>
              import("src/app/project-assets/project-assets.component").then(
                (m) => m.ProjectAssetsComponent,
              ),
          },
          {
            path: "",
            loadComponent: () =>
              import(
                "src/app/edit-pipeline-visual/edit-pipeline-visual.component"
              ).then((m) => m.EditPipelineVisualComponent),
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
                    loadComponent: () =>
                      import(
                        "src/app/node-in-launch/node-in-launch.component"
                      ).then((m) => m.NodeInLaunchComponent),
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
                        loadComponent: () =>
                          import(
                            "src/app/node-outputs/node-outputs.component"
                          ).then((m) => m.NodeOutputsComponent),
                      },
                      {
                        path: "inputs",
                        loadComponent: () =>
                          import(
                            "src/app/node-inputs/node-inputs.component"
                          ).then((m) => m.NodeInputsComponent),
                      },
                      {
                        path: "state",
                        loadComponent: () =>
                          import(
                            "src/app/node-state/node-state.component"
                          ).then((m) => m.NodeStateComponent),
                      },
                      {
                        path: "logs",
                        loadComponent: () =>
                          import(
                            "src/app/launch-logs/launch-logs.component"
                          ).then((m) => m.LaunchLogsComponent),
                      },
                      {
                        path: "jobs",
                        loadComponent: () =>
                          import("src/app/node-jobs/node-jobs.component").then(
                            (m) => m.NodeJobsComponent,
                          ),
                      },
                    ],
                  },
                ],
              },
              {
                path: "add-node",
                loadComponent: () =>
                  import("src/app/select-node/select-node.component").then(
                    (m) => m.SelectNodeComponent,
                  ),
                outlet: "left",
              },
              {
                path: "apps/:id",
                loadComponent: () =>
                  import("src/app/node-app/node-app.component").then(
                    (m) => m.NodeAppComponent,
                  ),
                resolve: {
                  node: nodeFromProjectResolver,
                },
              },
              {
                path: "nodes/:id",
                loadComponent: () =>
                  import(
                    "src/app/edit-node-inputs/edit-node-inputs.component"
                  ).then((m) => m.EditNodeInputsComponent),
                outlet: "right",
                resolve: {
                  node: nodeFromProjectResolver,
                },
              },
              {
                path: "nodes/:id/edit",
                loadComponent: () =>
                  import("src/app/edit-node/edit-node.component").then(
                    (m) => m.EditNodeComponent,
                  ),
                resolve: {
                  node: nodeFromProjectResolver,
                },
                children: [
                  {
                    path: "script",
                    loadComponent: () =>
                      import(
                        "src/app/edit-node-script/edit-node-script.component"
                      ).then((m) => m.EditNodeScriptComponent),
                  },
                  {
                    path: "app",
                    loadComponent: () =>
                      import(
                        "src/app/edit-node-app/edit-node-app.component"
                      ).then((m) => m.EditNodeAppComponent),
                  },
                  {
                    path: "yaml",
                    loadComponent: () =>
                      import(
                        "src/app/edit-node-yaml/edit-node-yaml.component"
                      ).then((m) => m.EditNodeYamlComponent),
                  },
                  {
                    path: "environment",
                    loadComponent: () =>
                      import(
                        "src/app/edit-node-environment/edit-node-environment.component"
                      ).then((m) => m.EditNodeEnvironmentComponent),
                  },
                  {
                    path: "",
                    loadComponent: () =>
                      import(
                        "src/app/edit-node-design/edit-node-design.component"
                      ).then((m) => m.EditNodeDesignComponent),
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        path: "projects",
        loadComponent: () =>
          import("src/app/projects/projects.component").then(
            (m) => m.ProjectsComponent,
          ),
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "new",
            loadComponent: () =>
              import("src/app/projects/create/create-project.component").then(
                (m) => m.CreateProjectComponent,
              ),
            data: {
              dialogLabel: "New project",
              // the new project form is short
              dialogSize: "s",
            },
          },
          {
            path: "clone/:id",
            loadComponent: () =>
              import("src/app/projects/clone/clone-project.component").then(
                (m) => m.CloneProjectComponent,
              ),
            data: {
              dialogLabel: "Clone project",
              dialogSize: "s",
            },
          },
          {
            path: "import",
            loadComponent: () =>
              import("src/app/projects/import/import-project.component").then(
                (m) => m.ImportProjectComponent,
              ),
            data: {
              dialogLabel: "Import a Pipeline (YAML or URL)",
            },
          },
        ],
      },
      {
        path: "assets",
        loadComponent: () =>
          import("src/app/assets/assets.component").then(
            (m) => m.AssetsComponent,
          ),
        canActivate: [signinNeededGuard],
      },
      {
        path: "environment",
        loadComponent: () =>
          import("src/app/environment/environment.component").then(
            (m) => m.EnvironmentComponent,
          ),
        canActivate: [signinNeededGuard],
        resolve: {
          environment: globalEnvironmentResolver,
        },
      },
      {
        path: "launches",
        loadComponent: () =>
          import("src/app/launches-page/launches-page.component").then(
            (m) => m.LaunchesPageComponent,
          ),
        resolve: {
          filter: launchesFilterResolver,
        },
        data: { originFilter: true },
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "outputs/:id",
            loadComponent: () =>
              import(
                "src/app/launch-outputs-page/launch-outputs-page.component"
              ).then((m) => m.LaunchOutputsPageComponent),
            resolve: {
              launch: launchResolver,
            },
            data: { dialogLabel: LAUNCH_OUTPUTS_LABEL },
          },
        ],
      },
      {
        path: "packages",
        loadComponent: () =>
          import("src/app/node-packages/node-packages.component").then(
            (m) => m.NodePackagesComponent,
          ),
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "add",
            loadComponent: () =>
              import("src/app/node-packages/edit/edit-package.component").then(
                (m) => m.EditPackageComponent,
              ),
            data: {
              dialogLabel: "New package",
            },
          },
          {
            path: "import",
            loadComponent: () =>
              import(
                "src/app/node-packages/import/import-package.component"
              ).then((m) => m.ImportPackageComponent),
            data: {
              dialogLabel: "Import package",
            },
          },
          {
            path: ":package/export",
            resolve: {
              nodePackage: nodePackageResolver,
            },
            loadComponent: () =>
              import(
                "src/app/node-packages/export/export-package.component"
              ).then((m) => m.ExportPackageComponent),
            data: {
              dialogLabel: ({ nodePackage }: Data) =>
                titled("Export package", nodePackage?.title),
            },
          },
          {
            path: ":package",
            loadComponent: () =>
              import("src/app/node-packages/edit/edit-package.component").then(
                (m) => m.EditPackageComponent,
              ),
            resolve: {
              nodePackage: nodePackageResolver,
            },
            data: {
              dialogLabel: ({ nodePackage }: Data) =>
                titled("Edit package", nodePackage?.title),
            },
          },
        ],
      },
      {
        path: "users",
        loadComponent: () =>
          import("src/app/users/users.component").then((m) => m.UsersComponent),
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "add",
            loadComponent: () =>
              import("src/app/users/edit/edit-user.component").then(
                (m) => m.EditUserComponent,
              ),
            data: { dialogLabel: "Create user" },
          },
          {
            path: ":user",
            loadComponent: () =>
              import("src/app/users/edit/edit-user.component").then(
                (m) => m.EditUserComponent,
              ),
            resolve: {
              user: userResolver,
            },
            data: {
              dialogLabel: ({ user }: Data) => titled("Edit user", user?._id),
            },
          },
        ],
      },
      {
        path: "drafts",
        loadComponent: () =>
          import("src/app/drafts/drafts.component").then(
            (m) => m.DraftsComponent,
          ),
        canActivate: [signinNeededGuard],
      },
      {
        path: "api-tokens",
        loadComponent: () =>
          import("src/app/api-tokens/api-tokens.component").then(
            (m) => m.ApiTokensComponent,
          ),
        canActivate: [signinNeededGuard],
      },
      {
        path: "teams",
        loadComponent: () =>
          import("src/app/teams/teams.component").then((m) => m.TeamsComponent),
        canActivate: [signinNeededGuard],
        children: [
          {
            path: "add",
            loadComponent: () =>
              import("src/app/teams/edit/edit-team.component").then(
                (m) => m.EditTeamComponent,
              ),
            data: { dialogLabel: "Create team" },
          },
          {
            path: ":team",
            loadComponent: () =>
              import("src/app/teams/edit/edit-team.component").then(
                (m) => m.EditTeamComponent,
              ),
            resolve: {
              team: teamResolver,
            },
            data: {
              dialogLabel: ({ team }: Data) => titled("Edit team", team?.name),
            },
          },
        ],
      },
      {
        path: "settings",
        loadComponent: () =>
          import("src/app/settings/settings.component").then(
            (m) => m.SettingsComponent,
          ),
        canActivate: [signinNeededGuard],
      },
      {
        path: LOAD_FAILED_PATH,
        canMatch: [loadFailedGuard],
        resolve: { failure: loadFailureResolver },
        // not lazy: a chunk that can't be loaded may be what failed
        component: LoadFailedComponent,
      },
      {
        path: "**",
        redirectTo: "/projects",
      },
    ],
  },
];
