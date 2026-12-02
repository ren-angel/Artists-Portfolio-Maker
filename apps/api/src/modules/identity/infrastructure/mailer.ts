import type { Config } from "../../../platform/config.ts";
import { sendMail } from "../../../platform/mail.ts";

/** Verification and reset messages. The token travels in the URL fragment. */
export async function deliver(
  env: Config,
  email: string,
  purpose: "reset" | "verify",
  secret: string,
) {
  const path = purpose === "verify" ? "verify" : "reset";
  const link = env.APP_ORIGIN + "/auth/" + path + "#" + secret;
  const subject =
    purpose === "verify"
      ? "Confirme seu e-mail / Verify your email"
      : "Redefinir senha / Reset password";
  await sendMail(env, { to: email, kind: purpose, subject, text: subject + "\n\n" + link, link });
}
