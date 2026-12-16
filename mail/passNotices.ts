/**
 * Company Pass notices for the pm-api edge function.
 *
 * The function that actually sends mail is deployed on Supabase
 * (project uovcicqaxqzziregyxxz, function pm-api) and is not in git.
 * On 16 December 2026 each venue notice was delivered twice, in the
 * same second, as two Resend messages to the same address: one set
 * Reply-To and one did not. The matching member email was sent once.
 * A join later that afternoon produced four of each shape, which is
 * the same pair repeated for every Stripe delivery and every repeated
 * address on the venue list.
 *
 * Both of those call sites should call deliverVenueNotice once, with
 * one scope that names the member action (subscription id plus the
 * transition), not the Stripe event id. A webhook retry of that same
 * action then claims nothing. A later action, such as a second end
 * that afternoon, uses a new scope and sends once.
 *
 * The from address stays no-reply@mail.performermethod.com.
 * The business name in the from line and the footer is Performer Method.
 */

export const FROM_ADDRESS = "no-reply@mail.performermethod.com";
export const BRAND_NAME = "Performer Method";
export const PASS_URL = "https://performermethod.com/portal.html?view=pass";

const LEGACY_BRAND = "The Performer Method";

export type OutboundMail = {
  to: string;
  from: string;
  fromName: string;
  replyTo?: string;
  subject: string;
  text: string;
};

export type MailSender = (mail: OutboundMail) => void | Promise<void>;

/** First claim of a key wins. A database ledger should insert that key uniquely. */
export type NoticeLedger = {
  claim(key: string): boolean | Promise<boolean>;
};

export class MemoryLedger implements NoticeLedger {
  private readonly sent = new Set<string>();

  claim(key: string): boolean {
    if (this.sent.has(key)) return false;
    this.sent.add(key);
    return true;
  }
}

export type VenueKind = "joined" | "paused" | "ending" | "resumed" | "ended";

export type PassMember = {
  name: string;
  email: string;
  mobile: string;
  production: string;
  started: string;
  city?: string;
  pauseFrom?: string;
  pauseUntil?: string;
  endsOn?: string;
};

export function applyBrand(text: string): string {
  return text.replaceAll(LEGACY_BRAND, BRAND_NAME);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** One address once, in first-seen order. Blank entries are dropped. */
export function uniqueRecipients(emails: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const email = normalizeEmail(raw);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

function footer(): string {
  return `${BRAND_NAME} · performermethod.com`;
}

function details(member: PassMember): string {
  return [
    `Member\t${member.name}`,
    `Email\t${member.email}`,
    `Mobile\t${member.mobile}`,
    `Production\t${member.production}`,
    `Started\t${member.started}`,
  ].join("\n");
}

function letter(heading: string, lead: string, extra?: string): string {
  const lines = [`[${BRAND_NAME}]`, "", heading, "", lead, ""];
  if (extra) lines.push(extra, "");
  lines.push(footer());
  return applyBrand(lines.join("\n"));
}

export function venueNotice(kind: VenueKind, member: PassMember): { subject: string; text: string } {
  const name = member.name;
  switch (kind) {
    case "joined":
      return {
        subject: applyBrand(`New Company Pass member: ${name}`),
        text: letter(
          "New Company Pass member.",
          `${name} has joined the Company Performer Pass in ${member.city || "their city"} and will book an induction to collect their FOB.`,
          details(member),
        ),
      };
    case "paused":
      return {
        subject: applyBrand(`Company Pass paused: ${name}`),
        text: letter(
          "Company Pass paused.",
          `${name} has paused their Company Pass from ${member.pauseFrom} to ${member.pauseUntil}. Please switch their FOB off for those dates.`,
          details(member),
        ),
      };
    case "ending":
      return {
        subject: applyBrand(`Company Pass ending: ${name}`),
        text: letter(
          "Company Pass ending.",
          `${name} has given notice. Their Company Pass ends on ${member.endsOn}. Please switch their FOB off from that date.`,
          details(member),
        ),
      };
    case "resumed":
      return {
        subject: applyBrand(`Company Pass resumed: ${name}`),
        text: letter(
          "Company Pass resumed.",
          `${name}'s Company Pass is active again. Please switch their FOB back on.`,
          details(member),
        ),
      };
    case "ended":
      return {
        subject: applyBrand(`Company Pass ended: ${name}`),
        text: letter(
          "Company Pass ended.",
          `${name}'s Company Pass has ended. Please switch their FOB off.`,
          details(member),
        ),
      };
  }
}

export type MemberKind = "pause" | "notice";

export function memberNotice(kind: MemberKind, member: PassMember): { subject: string; text: string } {
  if (kind === "pause") {
    return {
      subject: applyBrand("Your pause is set"),
      text: letter(
        "Your pause is set.",
        `Your Company Pass pauses on ${member.pauseFrom} and starts again on ${member.pauseUntil}. There are no payments in between.`,
        `Back sooner? You can resume early from your pass.\n\nOpen your pass\n${PASS_URL}`,
      ),
    };
  }
  return {
    subject: applyBrand("Your notice is in"),
    text: letter(
      "Your notice is in.",
      `We've received your notice. Your Company Pass stays active until ${member.endsOn}, and the weekly payments continue until then.`,
      `Changed your mind? You can keep your pass from the same place, any time before then.\n\nOpen your pass\n${PASS_URL}`,
    ),
  };
}

async function firstClaims(ledger: NoticeLedger, emails: readonly string[], keyFor: (email: string) => string): Promise<string[]> {
  const winners: string[] = [];
  for (const email of emails) {
    const result = ledger.claim(keyFor(email));
    const ok = typeof result === "boolean" ? result : await result;
    if (ok) winners.push(email);
  }
  return winners;
}

function mailFor(
  to: string,
  replyTo: string | undefined,
  subject: string,
  text: string,
): OutboundMail {
  const mail: OutboundMail = {
    to,
    from: FROM_ADDRESS,
    fromName: BRAND_NAME,
    subject,
    text,
  };
  if (replyTo) mail.replyTo = normalizeEmail(replyTo);
  return mail;
}

export async function deliverVenueNotice(input: {
  scope: string;
  kind: VenueKind;
  member: PassMember;
  recipients: readonly string[];
  replyTo?: string;
  ledger: NoticeLedger;
  send: MailSender;
}): Promise<OutboundMail[]> {
  const { subject, text } = venueNotice(input.kind, input.member);
  // Claim every address before sending. A second caller for this same
  // action then finds nothing left to send. A failed send is not retried.
  const winners = await firstClaims(input.ledger, uniqueRecipients(input.recipients), (to) =>
    `venue:${input.scope}:${input.kind}:${to}`,
  );
  const sent: OutboundMail[] = [];
  for (const to of winners) {
    const mail = mailFor(to, input.replyTo, subject, text);
    await input.send(mail);
    sent.push(mail);
  }
  return sent;
}

export async function deliverMemberNotice(input: {
  scope: string;
  kind: MemberKind;
  member: PassMember;
  ledger: NoticeLedger;
  send: MailSender;
}): Promise<OutboundMail | null> {
  const to = normalizeEmail(input.member.email);
  if (!to) return null;
  const [won] = await firstClaims(input.ledger, [to], (email) => `member:${input.scope}:${input.kind}:${email}`);
  if (!won) return null;
  const { subject, text } = memberNotice(input.kind, input.member);
  const mail = mailFor(to, undefined, subject, text);
  await input.send(mail);
  return mail;
}
