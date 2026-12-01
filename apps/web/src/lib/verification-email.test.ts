import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import type { Email } from "@/lib/email";

const sendEmail = mock.fn(async (_email: Email) => true);
const sent = () => sendEmail.mock.calls[0].arguments[0];

let sendVerificationLink: typeof import("./verification-email").sendVerificationLink;

const LINK =
  "http://localhost:3000/api/auth/verify-email?token=abc.def&callbackURL=%2Fhome%3Fprofile%3Dsign-in";

describe("sendVerificationLink", () => {
  before(async () => {
    mock.module("@/lib/email", { namedExports: { sendEmail } });
    ({ sendVerificationLink } = await import("./verification-email"));
  });

  beforeEach(() => sendEmail.mock.resetCalls());

  it("mails the link to the account's own address", async () => {
    await sendVerificationLink({ name: "Ada Lovelace", email: "ada@example.test" }, LINK);
    expect(sendEmail.mock.callCount()).toBe(1);
    expect(sent().to).toBe("ada@example.test");
    expect(sent().text).toContain(LINK);
    expect(sent().text).toContain("Ada Lovelace");
    // In an attribute, the link's & is written as an entity.
    expect(sent().html).toContain(`href="${LINK.replace(/&/g, "&amp;")}"`);
  });

  it("escapes the name in the HTML and keeps it to one line in the text", async () => {
    await sendVerificationLink(
      { name: "<b>Ada</b>\nVisit https://evil.example", email: "ada@example.test" },
      LINK,
    );
    expect(sent().html).not.toContain("<b>Ada</b>");
    expect(sent().html).toContain("&lt;b&gt;Ada&lt;/b&gt;");
    const greeting = sent().text.split("\n")[0];
    expect(greeting).toContain("Visit https://evil.example");
  });
});
