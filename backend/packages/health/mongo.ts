import { mongo } from "app/mongo";
import { Check } from "./probes";

export const mongoCheck: Check = {
  name: "mongo",
  run: () => mongo.db("admin").command({ ping: 1 }),
};
