import { describeLaunchHistory } from "../../helpers/launch-history-contract";
import { MemoryLaunchHistory } from "packages/launches/history/memory-store";

describeLaunchHistory("in memory", new MemoryLaunchHistory());
