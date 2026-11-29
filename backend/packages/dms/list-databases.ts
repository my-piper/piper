import nocodb from "app/nocodb";
import { toInstance } from "core-kit/packages/transform";
import { Database, DatabaseList } from "models/dms-database";

/** The NocoDB bases of the DMS workspace. */
export async function listDatabases(): Promise<Database[]> {
  const { data } = await nocodb.get("meta/workspaces/wdd0aiuk/bases");
  const { list } = toInstance(data as object, DatabaseList);
  return list;
}
