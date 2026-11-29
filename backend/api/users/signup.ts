import api from "app/api";
import axios from "axios";
import { CAPTCHA_REQUIRED, CAPTCHA_SECRET } from "consts/captcha";
import { ALLOW_SIGNUP } from "consts/ui";
import { createLogger } from "core-kit/packages/logger";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { User } from "models/user";
import { getToken } from "packages/users/auth";
import { sendConfirmationCode } from "packages/users/send-confirmation-code";
import { signUp } from "packages/users/sign-up";
import { handle } from "utils/http";
import { Authorization } from "./models/authorization";
import { ConfirmEmailRequest, SignupRequest } from "./models/signup-request";

const logger = createLogger("signup");

api.post(
  "/api/signup",
  handle(() => async ({ body }) => {
    if (!ALLOW_SIGNUP) {
      throw new DataError("Signup has been disabled");
    }

    const request = toInstance(body as object, SignupRequest);
    await validate(request);

    const { email, login, password, code } = request;
    const user = await signUp(new User({ _id: login, email, password }), code);
    return toPlain(new Authorization({ token: getToken(user), user }));
  })
);

api.post(
  "/api/signup/confirm",
  handle(({ language, ip }) => async ({ body }) => {
    if (!ALLOW_SIGNUP) {
      throw new DataError("Signup has been disabled");
    }

    const request = toInstance(body as object, ConfirmEmailRequest);
    await validate(request);

    const { email, captcha } = request;

    if (CAPTCHA_REQUIRED) {
      let success = false;
      try {
        const { data: response } = await axios({
          method: "POST",
          url: "https://hcaptcha.com/siteverify",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
          },
          data: new URLSearchParams({
            response: captcha,
            secret: CAPTCHA_SECRET,
            remoteip: ip,
          }),
        });
        logger.debug(JSON.stringify(response));
        success = response.success;
      } catch (e) {
        logger.error(e);
        throw new DataError("Can't check captcha");
      }
      if (!success) {
        throw new DataError("Wrong captcha");
      }
    }

    await sendConfirmationCode(email, language);

    return null;
  })
);
