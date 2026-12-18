import { CONFIRMATION_CODE_EXPIRE, CONFIRMATION_CODE_KEY } from "consts/redis";
import { sendEmail } from "app/mailer";
import redis from "app/redis";
import { handlebars, markdown } from "utils/templates";
import { readFile } from "fs/promises";
import { sid } from "utils/string";

/** Emails a signup confirmation code, valid for 5 minutes. */
export async function sendConfirmationCode(email: string) {
  const subject = "Your code";
  const template = markdown(
    await readFile("./emails/confirmation.txt", "utf-8")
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
