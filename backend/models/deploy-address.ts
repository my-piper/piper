import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";
import { User } from "./user";

/**
 * A Deploy address as stored in `deployAddresses` (ADR 0023): the Project it
 * belongs to, the version it points to and the last version number given
 * there. `_id` is the address (`deployId`). It claims the address: another
 * Project deploying there gets ConflictError (#708).
 */
export class DeployAddressRecord {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  prefix!: string | null;

  @Expose()
  @Type(() => String)
  slug!: string;

  // the `_id` of the owning Project; null for a Deploy made without one
  @Expose()
  @Type(() => String)
  project!: string | null;

  // the `_id` of the current version
  @Expose()
  @Type(() => String)
  current!: string | null;

  @Expose()
  @Type(() => Date)
  currentSince?: Date;

  // who made the version current; absent on versions migrated as current
  // without a `deployedBy`
  @Expose()
  @Type(() => User)
  currentBy?: User;

  // the `_id`s of the versions kept at the address
  @Expose()
  @Type(() => String)
  versions!: string[];

  // set while the address is being removed: it takes no new version
  @Expose()
  @Type(() => Boolean)
  removing?: boolean;

  // the highest version number given at the address, deleted ones included
  @Expose()
  @Type(() => Number)
  lastVersion!: number;

  constructor(defs: Partial<DeployAddressRecord> = {}) {
    assign(this, defs);
  }
}
