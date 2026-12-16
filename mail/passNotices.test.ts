import assert from "node:assert/strict";
import test from "node:test";
import {
  BRAND_NAME,
  FROM_ADDRESS,
  MemoryLedger,
  applyBrand,
  deliverMemberNotice,
  deliverVenueNotice,
  type OutboundMail,
  type PassMember,
} from "./passNotices.ts";

const will: PassMember = {
  name: "Will",
  email: "tukia-edwards@outlook.com",
  mobile: "0461479533",
  production: "Lucky Stiff",
  started: "16 December 2026",
  city: "Sydney",
  pauseFrom: "23 December 2026",
  pauseUntil: "6 January 2027",
  endsOn: "13 January 2027",
};

function capture() {
  const sent: OutboundMail[] = [];
  return {
    sent,
    send(mail: OutboundMail) {
      sent.push(mail);
    },
  };
}

test("a venue notice is sent once per action, even when two paths and a repeated address both try", async () => {
  const ledger = new MemoryLedger();
  const box = capture();
  const recipients = [
    "will@performermethod.com",
    " Will@performermethod.com ",
    "will@performermethod.com",
  ];
  const shared = {
    scope: "sub_will:paused:2026-12-23",
    kind: "paused" as const,
    member: will,
    recipients,
    ledger,
    send: box.send,
  };

  await Promise.all([
    deliverVenueNotice({ ...shared, replyTo: "will@performermethod.com" }),
    deliverVenueNotice(shared),
  ]);

  assert.equal(box.sent.length, 1);
  assert.equal(box.sent[0].to, "will@performermethod.com");
  assert.equal(box.sent[0].from, FROM_ADDRESS);
  assert.equal(box.sent[0].fromName, BRAND_NAME);
  assert.equal(box.sent[0].subject, "Company Pass paused: Will");
  assert.equal(box.sent[0].text.includes("The Performer Method"), false);
  assert.equal(box.sent[0].text.startsWith("[Performer Method]"), true);
  assert.equal(box.sent[0].text.endsWith("Performer Method · performermethod.com"), true);
});

test("a later, separate action still sends its own single notice", async () => {
  const ledger = new MemoryLedger();
  const box = capture();
  const base = {
    kind: "ended" as const,
    member: will,
    recipients: ["soma@example.com", "soma@example.com"],
    ledger,
    send: box.send,
  };

  await deliverVenueNotice({ ...base, scope: "sub_will:ended:2026-12-16T03:08:35Z" });
  await deliverVenueNotice({ ...base, scope: "sub_will:ended:2026-12-16T03:08:35Z" });
  await deliverVenueNotice({ ...base, scope: "sub_will:ended:2026-12-16T05:36:01Z" });

  assert.deepEqual(
    box.sent.map((mail) => mail.subject),
    ["Company Pass ended: Will", "Company Pass ended: Will"],
  );
  assert.equal(box.sent.length, 2);
  assert.equal(new Set(box.sent.map((mail) => mail.to)).size, 1);
});

test("two different venue addresses each receive one notice", async () => {
  const box = capture();
  const sent = await deliverVenueNotice({
    scope: "sub_will:joined:2026-12-16",
    kind: "joined",
    member: will,
    recipients: ["desk@soma.example", "owner@soma.example", "desk@soma.example"],
    replyTo: "will@performermethod.com",
    ledger: new MemoryLedger(),
    send: box.send,
  });

  assert.deepEqual(
    sent.map((mail) => mail.to),
    ["desk@soma.example", "owner@soma.example"],
  );
  assert.equal(sent.every((mail) => mail.replyTo === "will@performermethod.com"), true);
  assert.equal(sent[0].text.includes("in Sydney"), true);
  assert.equal(sent[0].fromName, "Performer Method");
});

test("member notices keep a single send and the same name", async () => {
  const ledger = new MemoryLedger();
  const box = capture();
  const first = await deliverMemberNotice({
    scope: "sub_will:pause:2026-12-23",
    kind: "pause",
    member: will,
    ledger,
    send: box.send,
  });
  const second = await deliverMemberNotice({
    scope: "sub_will:pause:2026-12-23",
    kind: "pause",
    member: will,
    ledger,
    send: box.send,
  });

  assert.equal(second, null);
  assert.equal(box.sent.length, 1);
  assert.equal(first?.to, "tukia-edwards@outlook.com");
  assert.equal(first?.from, "no-reply@mail.performermethod.com");
  assert.equal(first?.fromName, "Performer Method");
  assert.equal(first?.subject, "Your pause is set");
  assert.equal(first?.text.includes("The Performer Method"), false);
  assert.equal(first?.text.includes("Performer Method · performermethod.com"), true);

  const notice = await deliverMemberNotice({
    scope: "sub_will:notice:2027-01-13",
    kind: "notice",
    member: will,
    ledger,
    send: box.send,
  });
  assert.equal(notice?.subject, "Your notice is in");
  assert.equal(box.sent.length, 2);
});

test("other template text that still says the old name is rewritten", () => {
  assert.equal(applyBrand("The Performer Method · performermethod.com"), "Performer Method · performermethod.com");
  assert.equal(applyBrand("Welcome to The Performer Method."), "Welcome to Performer Method.");
  assert.equal(applyBrand("no-reply@mail.performermethod.com"), "no-reply@mail.performermethod.com");
});
