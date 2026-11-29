import { CONFIRMATION_CODE_EXPIRE, CONFIRMATION_CODE_KEY } from "consts/redis";
import { getLabel } from "core-kit/packages/i18n";
import { Languages } from "core-kit/packages/locale";
import { sendEmail } from "core-kit/packages/mailer";
import redis from "core-kit/packages/redis";
import { handlebars, markdown } from "core-kit/packages/templates";
import { readFile } from "fs/promises";
import { sid } from "utils/string";

/** Emails a signup confirmation code, valid for 5 minutes. */
export async function sendConfirmationCode(email: string, language: Languages) {
  const subject = getLabel("en=Your code", language);
  const template = markdown(
    await readFile("./emails/confirmation.txt", "utf-8"),
    language
  );

  const code = sid();

  await redis.setEx(
    CONFIRMATION_CODE_KEY(email),
    CONFIRMATION_CODE_EXPIRE,
    code
  );

  const message = await (async () => {
    const message = handlebars(template, { code });
    const common = await readFile("./emails/common.html", "utf-8");
    return handlebars(common, { message });
  })();
  sendEmail(email, subject, message);
}
