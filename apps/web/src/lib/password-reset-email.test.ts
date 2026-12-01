import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import type { Email } from "@/lib/email";

const sendEmail = mock.fn(async (_email: Email) => true);
const sent = () => sendEmail.mock.calls[0].arguments[0];

let sendPasswordResetLink: typeof import("./password-reset-email").sendPasswordResetLink;

const LINK =
  "http://localhost:3000/api/auth/reset-password/abc123?callbackURL=%2Freset-password&x=1";

describe("sendPasswordResetLink", () => {
  before(async () => {
    mock.module("@/lib/email", { namedExports: { sendEmail } });
    ({ sendPasswordResetLink } = await import("./password-reset-email"));
  });

  beforeEach(() => sendEmail.mock.resetCalls());

  it("mails the link to the account's own address", async () => {
    await sendPasswordResetLink({ name: "Ada Lovelace", email: "ada@example.test" }, LINK);
    expect(sendEmail.mock.callCount()).toBe(1);
    expect(sent().to).toBe("ada@example.test");
    expect(sent().text).toContain(LINK);
    expect(sent().html).toContain(`href="${LINK.replace(/&/g, "&amp;")}"`);
  });

  it("escapes the name in the HTML and keeps it to one line in the text", async () => {
    await sendPasswordResetLink(
      { name: "<b>Ada</b>\nVisit https://evil.example", email: "ada@example.test" },
      LINK,
    );
    expect(sent().html).not.toContain("<b>Ada</b>");
    expect(sent().text.split("\n")[0]).toContain("Visit https://evil.example");
  });

  it("sends nothing for a guest, whose address nobody reads", async () => {
    await sendPasswordResetLink(
      { name: "Ferocious Hamster", email: "temp@guest.example", isAnonymous: true },
      LINK,
    );
    expect(sendEmail.mock.callCount()).toBe(0);
  });
});
