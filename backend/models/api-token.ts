import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";

/**
 * One of a user's API Tokens as its owner sees it. The secret is never stored
 * and `token` is set only in the response that creates it.
 */
export class ApiToken {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  name!: string;

  /** The token's start, `pip_<_id>_`, to tell it apart in a list. */
  @Expose()
  @Type(() => String)
  hint!: string;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  /** Null when the token never expires. */
  @Expose()
  @Type(() => Date)
  expiresAt!: Date | null;

  /** Updated at most once an hour. */
  @Expose()
  @Type(() => Date)
  lastUsedAt?: Date;

  /** The whole token; only in the response that creates it. */
  @Expose()
  @Type(() => String)
  token?: string;

  constructor(defs: Partial<ApiToken> = {}) {
    assign(this, defs);
  }
}

/** An API Token as stored in `apiTokens`. */
export type ApiTokenDocument = {
  _id: string;
  user: string;
  name: string;
  /** SHA-256 of the whole token, hex. */
  hash: string;
  createdAt: Date;
  expiresAt: Date | null;
  lastUsedAt?: Date;
};
