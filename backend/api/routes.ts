// Every API area registers its routes on the shared app as a side effect of
// being imported, in the order below: a route registered earlier wins, so a
// static path such as /api/projects/stats is imported before the parameter
// route that would also match it (/api/projects/:_id). The order holds only
// while no module awaits at its top level (#653, enforced by ESLint).
import "./artefacts";
// before the locale route in server.ts, which still matches the dropped locales
import "./legacy-locales";
import "./assets";
import "./batches";
import "./dms";
import "./environment";
import "./launches";
import "./me";
import "./messages";
import "./node-packages";
import "./nodes";
import "./pipelines";
import "./projects";
import "./settings";
import "./teams";
import "./users";
import "./utils";

import "./deploys";
import "../packages/debug";
