import "reflect-metadata";

import cli from "app/cli";

import "cli/debug";
import "cli/deploys";
import "cli/environment";
import "cli/launches";
import "cli/localized-text";
import "cli/migrations";
import "cli/packages";
import "cli/pipelines";
import "cli/schemas";
import "cli/settings";
import "cli/users";

cli.parse(process.argv);
