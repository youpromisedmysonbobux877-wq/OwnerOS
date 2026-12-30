import { afterEach, describe, expect, it, vi } from "vitest";
import { bookingIcs, computeSlots, dayStart, hoursProblem, slugProblem, slugify, zonedToUtc, type SlotRules } from "@/lib/booking";
import { addBookingEvent, googleBusy, microsoftBusy, readBusy, removeBookingEvent } from "@/lib/server/connectors/booking-calendar";

const NY = "America/New_York";
const at = (s: string) => Date.parse(s);
const rules = (r: Partial<SlotRules> = {}): SlotRules => ({ timezone: NY, hours: { "1": [{ start: "09:00", end: "12:00" }] }, blocked_dates: [], slot_step_minutes: 30, buffer_minutes: 0, min_notice_minutes: 0, max_days_ahead: 60, ...r });
const NOW = at("2027-01-01T00:00:00Z");
// Monday 4 January 2027: 9:00 in New York is 14:00 UTC.
const FROM = at("2027-01-04T00:00:00Z"), TO = at("2027-01-06T00:00:00Z");
const times = (s: number[]) => s.map((t) => new Date(t).toISOString().slice(11, 16));

describe("free times", () => {
  it("offers only starts whose whole appointment fits in opening hours", () => {
    expect(times(computeSlots(rules(), 60, [], FROM, TO, NOW))).toEqual(["14:00", "14:30", "15:00", "15:30", "16:00"]);
    expect(computeSlots(rules(), 240, [], FROM, TO, NOW)).toEqual([]);
  });
  it("skips busy times and keeps the gap on both sides", () => {
    const busy = [{ start: at("2027-01-04T15:00:00Z"), end: at("2027-01-04T15:30:00Z") }];
    expect(times(computeSlots(rules(), 30, busy, FROM, TO, NOW))).toEqual(["14:00", "14:30", "15:30", "16:00", "16:30"]);
    expect(times(computeSlots(rules({ buffer_minutes: 15 }), 30, busy, FROM, TO, NOW))).toEqual(["14:00", "16:00", "16:30"]);
  });
  it("respects notice, days off, split hours and the booking window", () => {
    expect(times(computeSlots(rules({ min_notice_minutes: 60 }), 30, [], FROM, TO, at("2027-01-04T15:10:00Z")))).toEqual(["16:30"]);
    expect(computeSlots(rules({ blocked_dates: ["2027-01-04"] }), 30, [], FROM, TO, NOW)).toEqual([]);
    expect(computeSlots(rules({ max_days_ahead: 1 }), 30, [], FROM, TO, NOW)).toEqual([]);
    expect(times(computeSlots(rules({ hours: { "1": [{ start: "09:00", end: "10:00" }, { start: "13:00", end: "14:00" }] } }), 60, [], FROM, TO, NOW))).toEqual(["14:00", "18:00"]);
  });
  it("finds one exact start, as the server does when someone books", () => {
    const t = at("2027-01-04T14:30:00Z");
    expect(computeSlots(rules(), 30, [], t, t + 1, NOW)).toEqual([t]);
    expect(computeSlots(rules(), 30, [], t + 60_000, t + 60_001, NOW)).toEqual([]);
  });
  it("follows clock changes", () => {
    // 14 March 2027: New York skips 2:00-3:00. 7 November: 1:00-2:00 happens twice.
    expect(zonedToUtc("2027-03-14", 150, NY)).toBeNull();
    expect(zonedToUtc("2027-03-15", 540, NY)).toBe(at("2027-03-15T13:00:00Z"));
    const sunday = rules({ hours: { "0": [{ start: "01:00", end: "04:00" }] }, max_days_ahead: 365 });
    expect(times(computeSlots(sunday, 60, [], at("2027-03-14T00:00:00Z"), at("2027-03-15T00:00:00Z"), NOW))).toEqual(["06:00", "06:30", "07:00"]);
    const fall = computeSlots(sunday, 60, [], at("2027-11-07T00:00:00Z"), at("2027-11-08T00:00:00Z"), NOW);
    expect(new Set(fall).size).toBe(fall.length);
  });
  it("works in zones east of UTC and where midnight is skipped", () => {
    const s = computeSlots(rules({ timezone: "Pacific/Auckland" }), 180, [], at("2027-01-03T00:00:00Z"), TO, NOW);
    expect(new Date(s[0]).toISOString()).toBe("2027-01-03T20:00:00.000Z");
    expect(new Date(dayStart("2027-09-05", "America/Santiago")).toISOString()).toBe("2027-09-05T04:00:00.000Z");
  });
});

describe("page settings", () => {
  it("checks hours and addresses", () => {
    expect(hoursProblem({ "1": [{ start: "09:00", end: "17:00" }] })).toBeNull();
    expect(hoursProblem({ "1": [{ start: "17:00", end: "09:00" }] })).toMatch(/Monday must close/);
    expect(hoursProblem({ "2": [{ start: "12:00", end: "14:00" }, { start: "09:00", end: "13:00" }] })).toMatch(/overlapping/);
    expect(slugify("Café & Co. Studio!")).toBe("cafe-co-studio");
    expect(slugProblem("manage")).toMatch(/reserved/);
    expect(slugProblem("-x")).toMatch(/3 to 60/);
  });
  it("writes a valid calendar file", () => {
    const ics = bookingIcs({ id: "b1", title: "Intro; with Acme, Inc", start_at: "2027-01-04T14:00:00Z", end_at: "2027-01-04T14:30:00Z", location: "é".repeat(60) }, new Date(NOW));
    expect(ics).toContain("SUMMARY:Intro\\; with Acme\\, Inc\r\n");
    expect(ics).toContain("DTSTART:20270104T140000Z\r\n");
    expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });
});

describe("connected calendars", () => {
  const reply = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status });
  const mock = (...r: Response[]) => { const f = vi.fn(); r.forEach((x) => f.mockResolvedValueOnce(x)); vi.stubGlobal("fetch", f); return f; };
  afterEach(() => vi.unstubAllGlobals());
  const booking = { id: "0f8fad5b-d9cb-469f-a165-70867728950e", title: "Intro with Cleo", start: "2027-01-04T14:00:00.000Z", end: "2027-01-04T14:30:00.000Z", invite: "cleo@x.test" };

  it("ignores free, declined and cancelled events, and blocks whole days locally", () => {
    const t = { start: { dateTime: "2027-01-04T09:00:00-05:00" }, end: { dateTime: "2027-01-04T10:00:00-05:00" } };
    expect(googleBusy(t, NY)).toEqual({ start: at("2027-01-04T14:00:00Z"), end: at("2027-01-04T15:00:00Z") });
    expect(googleBusy({ ...t, transparency: "transparent" }, NY)).toBeNull();
    expect(googleBusy({ ...t, attendees: [{ self: true, responseStatus: "declined" }] }, NY)).toBeNull();
    expect(googleBusy({ start: { date: "2027-01-04" }, end: { date: "2027-01-05" } }, NY)).toEqual({ start: at("2027-01-04T05:00:00Z"), end: at("2027-01-05T05:00:00Z") });
    const m = { start: { dateTime: "2027-01-04T14:00:00.0000000" }, end: { dateTime: "2027-01-04T15:00:00.0000000" } };
    expect(microsoftBusy({ ...m, showAs: "busy" }, NY)?.start).toBe(at("2027-01-04T14:00:00Z"));
    expect(microsoftBusy({ ...m, showAs: "free" }, NY)).toBeNull();
  });
  it("reads every page of a busy calendar", async () => {
    const ev = { start: { dateTime: "2027-01-04T14:00:00Z" }, end: { dateTime: "2027-01-04T15:00:00Z" } };
    const f = mock(reply(200, { items: [ev], nextPageToken: "p2" }), reply(200, { items: [ev] }));
    expect(await readBusy("google_calendar", "t", "a", "b", NY)).toHaveLength(2);
    expect(f.mock.calls[1][0]).toContain("pageToken=p2");
  });
  it("creates a Google event under the booking's id and invites the client", async () => {
    const f = mock(reply(200, { id: "x" }));
    await addBookingEvent("google_calendar", "t", booking);
    expect(f.mock.calls[0][0]).toContain("sendUpdates=all");
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ id: "0f8fad5bd9cb469fa16570867728950e", attendees: [{ email: "cleo@x.test" }] });
  });
  it("doesn't invite anyone when confirmations are off", async () => {
    const f = mock(reply(200, { id: "x" }));
    await addBookingEvent("google_calendar", "t", { ...booking, invite: null });
    expect(f.mock.calls[0][0]).toContain("sendUpdates=none");
    expect(JSON.parse(f.mock.calls[0][1].body).attendees).toEqual([]);
  });
  it("treats an event that already exists as added, and a real failure as a failure", async () => {
    mock(reply(409, {}), reply(200, { id: "same", status: "confirmed" }));
    expect(await addBookingEvent("google_calendar", "t", booking)).toBe("same");
    mock(reply(400, {}), reply(404, {}));
    await expect(addBookingEvent("google_calendar", "t", booking)).rejects.toThrow(/error \(400\)/);
  });
  it("sends Microsoft UTC times and a transaction id", async () => {
    const f = mock(reply(201, { id: "m1" }));
    expect(await addBookingEvent("microsoft_calendar", "t", booking)).toBe("m1");
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ transactionId: booking.id, start: { dateTime: "2027-01-04T14:00:00.000", timeZone: "UTC" } });
  });
  it("counts an event that's already gone as removed", async () => {
    mock(reply(410, {}));
    await expect(removeBookingEvent("google_calendar", "t", "x", true)).resolves.toBeUndefined();
    mock(reply(403, {}));
    await expect(removeBookingEvent("google_calendar", "t", "x", true)).rejects.toThrow();
  });
});
