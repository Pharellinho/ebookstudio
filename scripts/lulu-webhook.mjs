// Registers (or lists) the Lulu webhook that tells EbookStudio when a print
// job changes status (printing, shipped, rejected...).
//
// Run from a terminal, with the Lulu credentials set in that terminal only
// (this script never reads .env files):
//
//   LULU_CLIENT_KEY=... LULU_CLIENT_SECRET=... LULU_API_BASE=https://api.lulu.com \
//     node scripts/lulu-webhook.mjs list
//
//   LULU_CLIENT_KEY=... LULU_CLIENT_SECRET=... LULU_API_BASE=https://api.lulu.com \
//     node scripts/lulu-webhook.mjs register https://www.ebookstudioai.com/api/webhooks/lulu
//
// Without LULU_API_BASE it talks to the sandbox (https://api.sandbox.lulu.com),
// like the app. Prints webhook ids, URLs and topics; never the credentials.

const SANDBOX_BASE = "https://api.sandbox.lulu.com";
const TOPICS = ["PRINT_JOB_STATUS_CHANGED"];

const key = process.env.LULU_CLIENT_KEY?.trim();
const secret = process.env.LULU_CLIENT_SECRET?.trim();
const base = (process.env.LULU_API_BASE?.trim() || SANDBOX_BASE).replace(/\/+$/, "");
const [command, target] = process.argv.slice(2);

function usage(message) {
  if (message) console.error(message);
  console.error("Usage: node scripts/lulu-webhook.mjs list");
  console.error("       node scripts/lulu-webhook.mjs register <https url>");
  process.exit(1);
}

async function token() {
  const response = await fetch(`${base}/auth/realms/glasstree/protocol/openid-connect/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Lulu refused the credentials (HTTP ${response.status}).`);
  const body = await response.json();
  if (!body?.access_token) throw new Error("Lulu answered without an access token.");
  return body.access_token;
}

async function call(method, path, accessToken, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  if (!response.ok) {
    throw new Error(`Lulu answered HTTP ${response.status} to ${method} ${path}: ${typeof parsed === "string" ? parsed.slice(0, 300) : JSON.stringify(parsed).slice(0, 300)}`);
  }
  return parsed;
}

function show(webhook) {
  const topics = Array.isArray(webhook?.topics) ? webhook.topics.join(", ") : "";
  console.log(`- ${webhook?.id ?? "?"}  ${webhook?.is_active ? "active  " : "INACTIVE"}  ${webhook?.url ?? "?"}  [${topics}]`);
}

async function main() {
  if (command !== "list" && command !== "register") usage();
  if (!key || !secret) usage("Set LULU_CLIENT_KEY and LULU_CLIENT_SECRET in this terminal first.");
  console.log(`Lulu API: ${base}${base === SANDBOX_BASE ? " (sandbox)" : ""}`);

  const accessToken = await token();

  if (command === "list") {
    const body = await call("GET", "/webhooks/", accessToken);
    const list = Array.isArray(body) ? body : Array.isArray(body?.results) ? body.results : [];
    if (list.length === 0) console.log("No webhook registered.");
    else list.forEach(show);
    return;
  }

  let url;
  try {
    url = new URL(target ?? "");
  } catch {
    usage("Give the full webhook URL, e.g. https://www.ebookstudioai.com/api/webhooks/lulu");
  }
  if (url.protocol !== "https:") usage("The webhook URL must start with https://");

  const existing = await call("GET", "/webhooks/", accessToken);
  const list = Array.isArray(existing) ? existing : Array.isArray(existing?.results) ? existing.results : [];
  const same = list.find((webhook) => webhook?.url === url.toString());
  if (same) {
    console.log("Already registered:");
    show(same);
    if (!same.is_active) console.log("It is INACTIVE (Lulu switches a webhook off after repeated failures): re-activate it in Lulu's developer portal.");
    return;
  }

  const created = await call("POST", "/webhooks/", accessToken, { url: url.toString(), topics: TOPICS });
  console.log("Registered:");
  show(created);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
