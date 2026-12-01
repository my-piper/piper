import { APP_BASE_HREF } from "@angular/common";
import {
  provideHttpClient,
  withInterceptorsFromDi,
  withXhr,
} from "@angular/common/http";
import { APP_INITIALIZER, NgModule, DOCUMENT, signal } from "@angular/core";
import { ReactiveFormsModule } from "@angular/forms";
import { BrowserModule } from "@angular/platform-browser";
import { RouterModule } from "@angular/router";
import {
  provideTaiga,
  tuiButtonOptionsProvider,
  tuiHintOptionsProvider,
  tuiIconsProvider,
  tuiTextfieldOptionsProvider,
  TuiAppearance,
  TuiButton,
  TuiButtonX,
  TuiDialog,
  TuiDropdown,
  TuiHint,
  TuiIcon,
  TuiLink,
  TuiLoader,
  TuiNotification,
  TuiRoot,
} from "@taiga-ui/core";
import { WaIntersectionObserver } from "@ng-web-apis/intersection-observer";
import { TuiTable } from "@taiga-ui/addon-table";
import { PIPER_ICONS } from "src/icons";
import {
  TuiAccordion,
  TuiBadge,
  TuiButtonLoading,
  TuiSkeleton,
  TuiTabs,
} from "@taiga-ui/kit";
import { TuiCardLarge, TuiNavigation } from "@taiga-ui/layout";
import { NgHcaptchaModule } from "ng-hcaptcha";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";
import { SocketIoModule } from "ngx-socket-io";
import { AssetsComponent } from "src/app/assets/assets.component";
import { DeployPipelineComponent } from "src/app/deploy-pipeline/deploy-pipeline.component";
import { EditInputComponent } from "src/app/edit-input/edit-input.component";
import { EditNodeComponent } from "src/app/edit-node/edit-node.component";
import { EditPipelineInputComponent } from "src/app/edit-pipeline-input/edit-pipeline-input.component";
import { EditPipelineVisualComponent } from "src/app/edit-pipeline-visual/edit-pipeline-visual.component";
import { EditPipelineYamlComponent } from "src/app/edit-pipeline-yaml/edit-pipeline-yaml.component";
import { LaunchesComponent } from "src/app/launches/launches.component";
import { NodeStateComponent } from "src/app/node-state/node-state.component";
import { NodeComponent } from "src/app/node/node.component";
import { PipelineInputComponent } from "src/app/pipeline-input/pipeline-input.component";
import { PipelineOutputComponent } from "src/app/pipeline-output/pipeline-output.component";
import { ProjectComponent } from "src/app/project/project.component";
import { ProjectsComponent } from "src/app/projects/projects.component";
import { CanvasMinimapComponent } from "src/app/canvas-minimap/canvas-minimap.component";
import { DrawerCloseComponent } from "src/app/drawer-close/drawer-close.component";
import { LaunchInfoComponent } from "src/app/launch-info/launch-info.component";
import { NodeSearchComponent } from "src/app/node-search/node-search.component";
import { SelectNodeComponent } from "src/app/select-node/select-node.component";
import { SelectThemeComponent } from "src/app/select-theme/select-theme.component";
import { AutoScrollDirective } from "src/directives/auto-scroll";
import { CopyToClipboardDirective } from "src/directives/copy-clipboard.directive";
import { DragCloneDirective } from "src/directives/drag-clone.directive";
import { DragMoveDirective } from "src/directives/drag-move.directive";
import { DropZoneDirective } from "src/directives/drop-zone.directive";
import { ImageFallbackDirective } from "src/directives/image-fall-back.directive";
import { ImageSizeDirective } from "src/directives/image-size";
import { InspectDirective } from "src/directives/inspect";
import { CanvasPanDirective } from "src/directives/canvas-pan.directive";
import { CanvasSelectDirective } from "src/directives/canvas-select.directive";
import { PitchZoomDirective } from "src/directives/pitch-zoom.directive";
import { ScrollInsideDirective } from "src/directives/scroll-inside.directive";
import { SubmitButtonDirective } from "src/directives/submit-button.directive";
import { AppConfig } from "src/models/app-config";
import { CanPipe } from "src/pipes/can";
import { CenterPipe } from "src/pipes/center";
import { CurvePipe } from "src/pipes/curve";
import { DurationPipe } from "src/pipes/duration";
import { RunDurationPipe } from "src/pipes/run-duration";
import { FirstPipe } from "src/pipes/first";
import { GroupListPipe } from "src/pipes/group-list";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { PipelineInputPipe } from "src/pipes/input";
import { IsPipe } from "src/pipes/is";
import { MapToPlainPipe } from "src/pipes/map-to-plain";
import { MarkdownPipe } from "src/pipes/markdown";
import {
  InputFlowsPipe,
  InputOffsetPipe,
  NodePipe,
  OutputOffsetPipe,
} from "src/pipes/node";
import { NotPipe } from "src/pipes/not";
import { ObjectPathsPipe } from "src/pipes/object-paths";
import { OrderByPipe } from "src/pipes/order-by";
import { PiperIconPipe } from "src/pipes/piper-icon";
import { ErrorDialogComponent } from "./error-dialog/error-dialog.component";
import { TeamBadgeComponent } from "./team-badge/team-badge.component";
import { RoutedDialogComponent } from "./routed-dialog/routed-dialog.component";
import { ConnectedAccountsComponent } from "./connected-accounts/connected-accounts.component";
import { PipelineOutputPipe } from "src/pipes/output";
import { ParseJsonPipe } from "src/pipes/parse-json";
import { GetPercentPipe } from "src/pipes/percents";
import { DeclaredVariablesPipe } from "src/pipes/declared-variables";
import { PipelineFinishedMetricPipe } from "src/pipes/pipeline-finished-metric";
import { PipelineNodeUpdatesPipe } from "src/pipes/pipeline-node-updates";
import { PlainPipe } from "src/pipes/plain";
import { PositionPipe } from "src/pipes/position";
import { ShiftPipe } from "src/pipes/shift";
import { SplitPipe } from "src/pipes/split";
import { ValuesPipe } from "src/pipes/values";
import { YamlPipe } from "src/pipes/yaml";
import { Ajv, ajvFactory } from "src/providers/ajv";
import { appConfigFactory } from "src/providers/app-config";
import { ScrollTopListener } from "src/providers/scroll-top.listener";
import { provideValidationErrors } from "src/providers/validation-errors";
import { applyMonacoTheme, ThemeManager } from "src/services/theme.service";
import { baseHrefFactory } from "src/providers/base-href";
import { SharedModule } from "./shared.module";
import { TaigaFormsModule } from "./taiga-forms.module";
import { AppComponent } from "./app.component";
import { ArtefactsComponent } from "./artefacts/artefacts.component";
import { AssistantComponent } from "./assistant/assistant.component";
import { BatchesComponent } from "./batches/batches.component";
import { ChangeNameComponent } from "./change-name/change-name.component";
import { ChangePasswordComponent } from "./change-password/change-password.component";
import { EditFlowTransformerComponent } from "./edit-flow-transformer/edit-flow-transformer.component";
import { EditNodeAppComponent } from "./edit-node-app/edit-node-app.component";
import { EditNodeCatalogComponent } from "./edit-node-catalog/edit-node-catalog.component";
import { EditNodeDesignComponent } from "./edit-node-design/edit-node-design.component";
import { EditNodeEnvironmentComponent } from "./edit-node-environment/edit-node-environment.component";
import { EditNodeInputsComponent } from "./edit-node-inputs/edit-node-inputs.component";
import { EditNodeScriptComponent } from "./edit-node-script/edit-node-script.component";
import { NodeScriptHelpComponent } from "./node-script-help/node-script-help.component";
import { EditNodeYamlComponent } from "./edit-node-yaml/edit-node-yaml.component";
import { EditPipelineDesignComponent } from "./edit-pipeline-design/edit-pipeline-design.component";
import { EditPipelineEnvironmentComponent } from "./edit-pipeline-environment/edit-pipeline-environment.component";
import { EnvironmentComponent } from "./environment/environment.component";
import { ProjectSettingsComponent } from "./project-settings/project-settings.component";
import { FeedSkeletonComponent } from "./feed-skeleton/feed-skeleton.component";
import { InspectComponent } from "./inspect/inspect.component";
import { IoValueComponent } from "./io-value/io-value.component";
import { JsonEditorComponent } from "./json-editor/json-editor.component";
import { LaunchOutputsPageComponent } from "./launch-outputs-page/launch-outputs-page.component";
import { LaunchOutputsComponent } from "./launch-outputs/launch-outputs.component";
import { LaunchesPageComponent } from "./launches-page/launches-page.component";
import { AppLayoutComponent } from "./layout/layout.component";
import { MeUserComponent } from "./me-user/me-user.component";
import { NodeAppComponent } from "./node-app/node-app.component";
import { NodeInLaunchComponent } from "./node-in-launch/node-in-launch.component";
import { NodeInputsComponent } from "./node-inputs/node-inputs.component";
import { NodeJobsComponent } from "./node-jobs/node-jobs.component";
import { NodeOutputsComponent } from "./node-outputs/node-outputs.component";
import { EditPackageComponent } from "./node-packages/edit/edit-package.component";
import { ExportPackageComponent } from "./node-packages/export/export-package.component";
import { ImportPackageComponent } from "./node-packages/import/import-package.component";
import { NodePackagesComponent } from "./node-packages/node-packages.component";
import {
  PackagesForUpdateCountPipe,
  PackagesUpdateErrorsCountPipe,
} from "./node-packages/pipes";
import { PipelineMessagesComponent } from "./pipeline-messages/pipeline-messages.component";
import { PipelineReadmeComponent } from "./pipeline-readme/pipeline-readme.component";
import { PlayViaApiComponent } from "./play-via-api/play-via-api.component";
import { McpConnectComponent } from "./mcp-connect/mcp-connect.component";
import { PlayWithProjectComponent } from "./play-with-project/play-with-project.component";
import { PlaygroundComponent } from "./playground/playground.component";
import { ProjectArtefactsComponent } from "./project-artefacts/project-artefacts.component";
import { ProjectStatsComponent } from "./project-stats/project-stats.component";
import { ProjectCallsComponent } from "./project-calls/project-calls.component";
import { ProjectAssetsComponent } from "./project-assets/project-assets.component";
import { ProjectCommentsComponent } from "./project-comments/project-comments.component";
import { ProjectPlaygroundComponent } from "./project-playground/project-playground.component";
import { ImportProjectComponent } from "./projects/import/import-project.component";
import { LoginComponent } from "./signin/login.component";
import { SigupComponent } from "./signup/signup.component";
import { UpdatePipelineNodesComponent } from "./update-pipeline-nodes/update-pipeline-nodes.component";
import { UsersComponent } from "./users/users.component";

@NgModule({
  declarations: [
    InspectDirective,
    CenterPipe,
    PositionPipe,
    AppComponent,
    NodeComponent,
    ProjectComponent,
    EditPipelineYamlComponent,
    EditPipelineVisualComponent,
    DeployPipelineComponent,
    ProjectsComponent,
    LaunchesComponent,
    CurvePipe,
    NodePipe,
    ShiftPipe,
    MapToPlainPipe,
    PlainPipe,
    AssetsComponent,
    OutputOffsetPipe,
    InputOffsetPipe,
    SelectNodeComponent,
    NodeSearchComponent,
    SelectThemeComponent,
    EditNodeComponent,
    IsPipe,
    NodeStateComponent,
    PipelineInputComponent,
    PipelineInputPipe,
    PipelineOutputComponent,
    PipelineOutputPipe,
    DragMoveDirective,
    EditInputComponent,
    EditPipelineInputComponent,
    SplitPipe,
    ImageProxyPipe,
    MarkdownPipe,
    LaunchOutputsComponent,
    PipelineMessagesComponent,
    PipelineFinishedMetricPipe,
    DurationPipe,
    RunDurationPipe,
    LoginComponent,
    SigupComponent,
    AppLayoutComponent,
    NodeInLaunchComponent,
    NodeStateComponent,
    NodeJobsComponent,
    NodeInputsComponent,
    NodeOutputsComponent,
    PlaygroundComponent,
    ProjectPlaygroundComponent,
    EditFlowTransformerComponent,
    PlayWithProjectComponent,
    LaunchOutputsPageComponent,
    ProjectAssetsComponent,
    ImageFallbackDirective,
    FeedSkeletonComponent,
    IoValueComponent,
    GetPercentPipe,
    FirstPipe,
    ValuesPipe,
    LaunchOutputsComponent,
    ArtefactsComponent,
    OrderByPipe,
    PiperIconPipe,
    LaunchesPageComponent,
    ImageSizeDirective,
    UsersComponent,
    BatchesComponent,
    GroupListPipe,
    JsonEditorComponent,
    EditNodeScriptComponent,
    EditNodeInputsComponent,
    EditNodeDesignComponent,
    EditNodeYamlComponent,
    EditNodeCatalogComponent,
    EditNodeEnvironmentComponent,
    EditPipelineEnvironmentComponent,
    SubmitButtonDirective,
    EditPackageComponent,
    ExportPackageComponent,
    YamlPipe,
    NodePackagesComponent,
    ImportPackageComponent,
    ImportProjectComponent,
    PackagesForUpdateCountPipe,
    PackagesUpdateErrorsCountPipe,
    EditPipelineDesignComponent,
    ProjectSettingsComponent,
    CanvasPanDirective,
    CanvasSelectDirective,
    PitchZoomDirective,
    CanPipe,
    NotPipe,
    PipelineReadmeComponent,
    PipelineNodeUpdatesPipe,
    MeUserComponent,
    EnvironmentComponent,
    PlayViaApiComponent,
    ProjectCommentsComponent,
    ChangeNameComponent,
    ChangePasswordComponent,
    UpdatePipelineNodesComponent,
    CopyToClipboardDirective,
    EditNodeAppComponent,
    NodeAppComponent,
    ScrollInsideDirective,
    DragCloneDirective,
    DropZoneDirective,
    InspectComponent,
    AssistantComponent,
    AutoScrollDirective,
    DeclaredVariablesPipe,
    ProjectArtefactsComponent,
    ProjectStatsComponent,
    ProjectCallsComponent,
    InputFlowsPipe,
    ObjectPathsPipe,
    ParseJsonPipe,
  ],
  imports: [
    CanvasMinimapComponent,
    DrawerCloseComponent,
    LaunchInfoComponent,
    McpConnectComponent,
    BrowserModule,
    RouterModule,
    ReactiveFormsModule,
    MonacoEditorModule.forRoot({ onMonacoLoad: () => applyMonacoTheme() }),
    SocketIoModule.forRoot({
      url: "/",
      // LiveService connects once signed in, with the user token.
      options: { transports: ["websocket"], autoConnect: false },
    }),
    SharedModule,
    TaigaFormsModule,
    NgHcaptchaModule.forRoot(),
    TuiRoot,
    NodeScriptHelpComponent,
    ErrorDialogComponent,
    TeamBadgeComponent,
    RoutedDialogComponent,
    ConnectedAccountsComponent,
    TuiButton,
    TuiButtonX,
    TuiIcon,
    TuiDialog,
    ...TuiDropdown,
    ...TuiHint,
    TuiLink,
    TuiLoader,
    ...TuiNotification,
    ...TuiTable,
    TuiBadge,
    TuiButtonLoading,
    ...TuiNavigation,
    ...TuiTabs,
    ...TuiAccordion,
    TuiSkeleton,
    TuiCardLarge,
    TuiAppearance,
    ...WaIntersectionObserver,
  ],
  providers: [
    provideTaiga(),
    tuiIconsProvider(PIPER_ICONS),
    // hints open centered below their anchor, as ui-kit popovers did (#230)
    tuiHintOptionsProvider({ direction: ["bottom", "top"] }),
    // compact defaults: m is 28px on the remapped scale in styles/sizes.scss
    tuiButtonOptionsProvider({ size: "m" }),
    tuiTextfieldOptionsProvider({ size: signal("m") }),
    provideValidationErrors(),
    {
      provide: APP_BASE_HREF,
      useFactory: baseHrefFactory,
      deps: [DOCUMENT],
    },
    {
      provide: AppConfig,
      useFactory: appConfigFactory,
      deps: [],
    },
    {
      provide: Ajv,
      useFactory: ajvFactory,
      deps: [],
    },
    {
      provide: APP_INITIALIZER,
      useFactory: () => () => {},
      deps: [ScrollTopListener, ThemeManager],
      multi: true,
    },
    provideHttpClient(withXhr(), withInterceptorsFromDi()),
  ],
})
export class AppModule {}
