// Deploy Drafts (ADR 0021). Imported before the Project routes: the admins'
// list /api/projects/drafts would otherwise match /api/projects/:_id.
import "./list";
import "./prepare";
import "./get";
import "./changes";
import "./publish";
import "./discard";
import "./test";
