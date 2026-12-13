import { setTimeout as delay } from "node:timers/promises";

const expected = process.argv[2];

if (expected !== "ready" && expected !== "unavailable") {
  throw new Error("Usage: node --env-file=.env infrastructure/docker/check-health.mjs ready|unavailable");
}

const port = Number(process.env.API_PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("API_PORT must be a valid TCP port");
}

const origin = `http://127.0.0.1:${port}`;
const deadline = Date.now() + 30_000;
const routes = [
  { path: "/health/live", status: 200, state: "ok" },
  { path: "/health/ready", status: expected === "ready" ? 200 : 503, state: expected },
];

async function verify({ path, status, state }) {
  let response;
  try {
    response = await fetch(origin + path, {
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
    });
  } catch {
    throw new Error(`No HTTP response from ${path}`);
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error(`Expected JSON from ${path}`);
  }

  if (
    response.status !== status ||
    body?.status !== state ||
    Object.keys(body).length !== 1
  ) {
    throw new Error(`Expected ${path} to return HTTP ${status} with status "${state}", received HTTP ${response.status}`);
  }
}

let failure;
while (Date.now() < deadline) {
  try {
    for (const route of routes) {
      await verify(route);
    }
    failure = undefined;
    break;
  } catch (error) {
    failure = error;
    await delay(500);
  }
}

if (failure) {
  throw failure;
}

console.log(`API live and database ${expected}`);
