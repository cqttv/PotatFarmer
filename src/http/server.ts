import { createServer, type OutgoingHttpHeaders, type Server } from "node:http";

import { WEB_PORT } from "../config.js";
import { cache, getEvent, getEvents } from "../db/index.js";
import { log } from "../logger.js";
import { playerInfo } from "../stats/player.js";
import { sessionStart, sessionTotals } from "../stats/recording.js";

import { DASHBOARD_HTML } from "./dashboard.js";
import { parseEventRange } from "./request.js";

interface RouteResponse {
  status: number;
  headers: OutgoingHttpHeaders;
  body: string | Buffer;
  logFields?: Record<string, unknown>;
}

const JSON_HEADERS: OutgoingHttpHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const DASHBOARD_BODY = Buffer.from(DASHBOARD_HTML);
const DASHBOARD_RESPONSE: RouteResponse = {
  status: 200,
  headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": DASHBOARD_BODY.length,
  },
  body: DASHBOARD_BODY,
};

const EVENT_PATH = /^\/events\/(\d+)$/;

function jsonResponse(
  status: number,
  payload: unknown,
  logFields?: Record<string, unknown>,
): RouteResponse {
  return {
    status,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
    ...(logFields ? { logFields } : {}),
  };
}

function statsResponse(): RouteResponse {
  return jsonResponse(200, {
    player: playerInfo,
    session: { elapsedMs: Date.now() - sessionStart, ...sessionTotals },
    today: cache.today,
    week: cache.week,
    allTime: cache.totals,
  });
}

function eventsResponse(searchParams: URLSearchParams): RouteResponse {
  const { from, to } = parseEventRange(searchParams);
  const events = getEvents(from, to);
  return jsonResponse(200, { events }, { eventCount: events.length });
}

function eventResponse(id: number): RouteResponse {
  const event = getEvent(id);
  return event
    ? jsonResponse(200, { event })
    : jsonResponse(404, { error: "event not found" });
}

export function routeGet(url: URL): RouteResponse | null {
  if (url.pathname === "/") return DASHBOARD_RESPONSE;
  if (url.pathname === "/stats") return statsResponse();
  if (url.pathname === "/events") return eventsResponse(url.searchParams);

  const eventId = url.pathname.match(EVENT_PATH)?.[1];
  return eventId ? eventResponse(Number(eventId)) : null;
}

export function startServer(): Server {
  const server = createServer((req, res) => {
    const startedAt = Date.now();
    const url = new URL(req.url ?? "/", "http://localhost");
    const response = req.method === "GET" ? routeGet(url) : null;
    const request = { method: req.method, path: url.pathname };

    if (!response) {
      res.writeHead(404, JSON_HEADERS);
      res.end('{"error":"not found"}');
      log.warn("HTTP route not found", { ...request, status: 404 });
      return;
    }

    res.writeHead(response.status, response.headers);
    res.end(response.body);
    log.debug("HTTP request completed", {
      ...request,
      status: response.status,
      durationMs: Date.now() - startedAt,
      ...response.logFields,
    });
  });

  server.on("error", (err: Error) => {
    log.error("HTTP server error", err);
  });

  server.listen(WEB_PORT, () => {
    log.info("Dashboard server listening", { port: WEB_PORT });
  });
  return server;
}
