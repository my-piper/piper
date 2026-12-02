import { Languages } from "utils/locale";
import { User } from "models/user";

export type Injector = {
  ip: string;
  currentUser?: User;
  /** How `currentUser` signed this request; the API token wins when both are sent. */
  credential?: "userToken" | "apiToken";
  language: Languages;
};
