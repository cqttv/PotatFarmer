import assert from "node:assert/strict";
import test from "node:test";

import { closeDb, initDb, recordEvent } from "../src/db/index.js";
import { routeGet } from "../src/http/server.js";

function route(path: string): ReturnType<typeof routeGet> {
  return routeGet(new URL(path, "http://localhost"));
}

function jsonBody(response: ReturnType<typeof routeGet>): unknown {
  assert.ok(response);
  assert.equal(typeof response.body, "string");
  return JSON.parse(response.body as string);
}

test("routes serve the dashboard, stats, and events", (t) => {
  initDb(":memory:");
  t.after(() => {
    closeDb();
  });
  recordEvent({
    executedAt: "2026-06-01T00:00:00.000Z",
    command: "p",
    category: "harvest",
    delta: 10,
    balanceAfter: 110,
    responseText: "harvested",
  });

  const dashboard = route("/");
  assert.equal(dashboard?.status, 200);
  assert.equal(dashboard.headers["Content-Type"], "text/html; charset=utf-8");

  const stats = route("/stats");
  assert.equal(stats?.status, 200);
  assert.deepEqual(Object.keys(jsonBody(stats) as object), [
    "player",
    "session",
    "today",
    "week",
    "allTime",
  ]);

  const events = route(
    "/events?from=2026-01-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z",
  );
  assert.equal(events?.status, 200);
  assert.deepEqual(events.logFields, { eventCount: 1 });
  assert.deepEqual(jsonBody(events), {
    events: [
      {
        id: 1,
        executedAt: "2026-06-01T00:00:00.000Z",
        command: "p",
        category: "harvest",
        delta: 10,
        balanceAfter: 110,
      },
    ],
  });

  const event = route("/events/1");
  assert.equal(event?.status, 200);
  assert.equal(
    (jsonBody(event) as { event: { responseText: string } }).event.responseText,
    "harvested",
  );
});

test("routes distinguish a missing event from an unknown path", (t) => {
  initDb(":memory:");
  t.after(() => {
    closeDb();
  });

  const missingEvent = route("/events/999");
  assert.equal(missingEvent?.status, 404);
  assert.deepEqual(jsonBody(missingEvent), { error: "event not found" });

  assert.equal(route("/events/abc"), null);
  assert.equal(route("/favicon.ico"), null);
});
