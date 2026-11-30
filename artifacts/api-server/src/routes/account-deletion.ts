import { Router, type IRouter } from "express";
import { sendMail, templates } from "../lib/mailer";
import { logger } from "../lib/logger";

const router: IRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX = { name: 120, email: 200, accountIdentifier: 200, reason: 500, details: 2000 };

function clean(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

router.post("/request", async (req, res): Promise<void> => {
  try {
    const name = clean(req.body?.name, MAX.name);
    const email = clean(req.body?.email, MAX.email).toLowerCase();
    const accountIdentifier = clean(req.body?.accountIdentifier, MAX.accountIdentifier);
    const reason = clean(req.body?.reason, MAX.reason);
    const details = clean(req.body?.details, MAX.details);
    const confirm = req.body?.confirm === true;

    if (!name) {
      res.status(400).json({ error: "Your name is required." });
      return;
    }
    if (!email || !EMAIL_RE.test(email)) {
      res.status(400).json({ error: "A valid contact email is required." });
      return;
    }
    if (!accountIdentifier) {
      res.status(400).json({ error: "Please provide the email or phone number on the account to delete." });
      return;
    }
    if (!confirm) {
      res.status(400).json({ error: "Please confirm that you want to request account and data deletion." });
      return;
    }

    const submittedAt = new Date().toISOString();
    const html = templates.accountDeletionRequest({
      name,
      email,
      phone: accountIdentifier,
      reason: reason || undefined,
      details: details || undefined,
      submittedAt,
    });

    const sent = await sendMail({
      to: "info@atasportslive.com",
      subject: `Account Deletion Request — ${accountIdentifier}`,
      html,
      text: [
        "Account Deletion Request",
        "",
        `Name: ${name}`,
        `Contact email: ${email}`,
        `Account email/phone: ${accountIdentifier}`,
        `Submitted: ${submittedAt}`,
        reason ? `Reason: ${reason}` : "",
        details ? `Details: ${details}` : "",
      ].filter(Boolean).join("\n"),
    });

    if (!sent) {
      logger.warn({ email, accountIdentifier }, "Account deletion request email was not sent");
      res.status(503).json({ error: "Could not send your request right now. Please email info@atasportslive.com directly." });
      return;
    }

    logger.info({ email, accountIdentifier }, "Account deletion request submitted");
    res.json({ ok: true, message: "Your account deletion request has been sent. Our team will review it and contact you if needed." });
  } catch (err) {
    logger.error({ err }, "Failed to submit account deletion request");
    res.status(500).json({ error: "Failed to submit your request. Please try again." });
  }
});

export default router;
