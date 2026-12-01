import { Expose, IsEmail, IsOptional, Matches, Type } from "utils/transform";

export class ConfirmEmailRequest {
  @IsEmail()
  @Expose()
  @Type(() => String)
  email!: string;

  @Expose()
  @IsOptional()
  @Type(() => String)
  captcha!: string;

  @Expose()
  @IsOptional()
  @Type(() => String)
  code!: string;
}

export class SignupRequest {
  @IsEmail()
  @Expose()
  @Type(() => String)
  email!: string;

  @Matches(/^[a-z0-9_.-]{3,15}$/)
  @Expose()
  @Type(() => String)
  login!: string;

  /** The display name; checked against the user schema on sign-up. */
  @Expose()
  @Type(() => String)
  name!: string;

  @Expose()
  @Type(() => String)
  password!: string;

  @Expose()
  @IsOptional()
  @Type(() => String)
  code!: string;
}
