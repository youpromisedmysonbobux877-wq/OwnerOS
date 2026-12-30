import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emailConfigured, renderEmail, sendEmail } from "@/lib/server/email";

const calls: { url: string; init: RequestInit }[] = [];
let replies: Response[] = [];
beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.EMAIL_FROM = "OwnerOS <billing@mail.example.com>";
  calls.length = 0;
  replies = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return replies.shift() ?? new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());
const msg = { to: "client@example.com", subject: "Invoice INV-1", html: "<p>Hi</p>", text: "Hi" };
const sent = (i = 0) => JSON.parse(calls[i].init.body as string);

describe("sendEmail", () => {
  it("sends through Resend and returns the message id", async () => {
    expect(await sendEmail({ ...msg, replyTo: "owner@acme.com", idempotencyKey: "k1" })).toEqual({ id: "em_1" });
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(sent()).toMatchObject({ to: ["client@example.com"], subject: "Invoice INV-1", html: "<p>Hi</p>", text: "Hi", reply_to: "owner@acme.com", from: "OwnerOS <billing@mail.example.com>" });
    expect(new Headers(calls[0].init.headers).get("idempotency-key")).toBe("k1");
  });
  it("shows the business name on the verified address, without letting it inject another address", async () => {
    await sendEmail({ ...msg, fromName: 'Acme "Best" <evil@x.com>\r\nBcc: a@b.c' });
    expect(sent().from).toBe('"Acme Best evil@x.com Bcc: a@b.c" <billing@mail.example.com>');
  });
  it("keeps line breaks out of the subject", async () => {
    await sendEmail({ ...msg, subject: "Hi\r\nBcc: x@y.z" });
    expect(sent().subject).toBe("Hi Bcc: x@y.z");
  });
  it("throws with the provider's reason when a send is refused", async () => {
    replies = [new Response(JSON.stringify({ message: "The domain is not verified" }), { status: 403 })];
    await expect(sendEmail(msg)).rejects.toThrow(/domain is not verified/);
  });
  it("retries once when rate limited", async () => {
    replies = [new Response("{}", { status: 429, headers: { "retry-after": "0" } })];
    expect(await sendEmail(msg)).toEqual({ id: "em_1" });
    expect(calls).toHaveLength(2);
  });
  it("refuses to pretend when email isn't configured", async () => {
    delete process.env.RESEND_API_KEY;
    expect(emailConfigured()).toBe(false);
    await expect(sendEmail(msg)).rejects.toThrow(/RESEND_API_KEY/);
    expect(calls).toHaveLength(0);
  });
});

describe("renderEmail", () => {
  it("escapes content in HTML and keeps the link in the text version", () => {
    const { html, text } = renderEmail({ businessName: "A & <b>Co</b>", heading: "Invoice", paragraphs: ["<script>x</script>"], button: { label: "Pay now", url: "https://app.example.com/pay/abc?a=1&b=2" } });
    expect(html).not.toContain("<script>");
    expect(html).toContain("A &amp; &lt;b&gt;Co&lt;/b&gt;");
    expect(html).toContain('href="https://app.example.com/pay/abc?a=1&amp;b=2"');
    expect(text).toContain("Pay now: https://app.example.com/pay/abc?a=1&b=2");
  });
});
