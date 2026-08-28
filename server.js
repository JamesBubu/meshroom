import { createServer } from "node:http";
import { readFile, mkdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { SQLiteStore } from "./sqlite-store.js";

const root = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(root, "public");
const dataDir = join(root, "data");
const uploadsDir = join(dataDir, "uploads");
const storePath = join(dataDir, "store.json");
const databasePath = join(dataDir, "meshroom.sqlite");
const appVersion = "0.4.0";
const defaultSettings = { theme: "light", fontSize: "medium", reviewPolicy: "human_gate" };
loadEnv(join(root, ".env"));

function loadEnv(path) {
  if (!existsSync(path)) return;
  for (const line of requireText(path).split(/\r?\n/)) {
    const found = line.match(/^\s*([A-Z0-9_]+)=(.*)$/);
    if (found && !process.env[found[1]]) process.env[found[1]] = found[2].replace(/^['"]|['"]$/g, "");
  }
}
function requireText(path) { return existsSync(path) ? readFileSync(path, "utf8") : ""; }

function seed() {
  const human = { id: "human-lina", type: "human", name: "Lina Yu", initials: "LY", role: "Product lead", status: "online" };
  const orion = { id: "agent-orion", type: "agent", name: "Orion", initials: "OR", role: "Launch strategist", status: "idle", runtime: "openai", systemPrompt: "You are Orion, a concise launch strategist. Work as a teammate. State assumptions, respect current decisions, and ask for a human decision when blocked." };
  const minna = { id: "agent-minna", type: "agent", name: "Minna", initials: "MN", role: "Evidence reviewer", status: "idle", runtime: "demo", systemPrompt: "You are Minna, an evidence reviewer." };
  const room = { id: "room-launch", name: "product-launch", description: "Decisions and coordination for the launch", version: 4, memberIds: [human.id, orion.id, minna.id] };
  const messages = [
    { id: "m1", roomId: room.id, authorId: human.id, body: "We are preparing a launch page for a small product team. The tone should be practical, clear, and free of hype.", kind: "message", metadata: {}, version: 1, createdAt: "2026-08-21T02:40:00.000Z" },
    { id: "m2", roomId: room.id, authorId: orion.id, body: "I’ll turn the decisions in this room into a launch FAQ. I’ll keep the audience and proof points explicit.", kind: "message", metadata: { taskId: "task-faq" }, version: 2, createdAt: "2026-08-21T02:42:00.000Z" },
    { id: "m3", roomId: room.id, authorId: human.id, body: "Audience: product teams already trying AI agents, beginning with one agent before growing a team.", kind: "message", metadata: {}, version: 3, createdAt: "2026-08-21T02:44:00.000Z" },
    { id: "m4", roomId: room.id, authorId: minna.id, body: "Evidence note: shared context and clear ownership are more credible benefits than promising autonomous work.", kind: "message", metadata: {}, version: 4, createdAt: "2026-08-21T02:46:00.000Z" }
  ];
  return { workspace: { id: "workspace-northstar", name: "Northstar Labs" }, settings: { ...defaultSettings }, rooms: [room, { id: "room-research", name: "research", description: "Source notes and questions", version: 0, memberIds: [human.id, minna.id] }], members: [human, orion, minna], messages, inbox: [{ id: "i1", agentId: orion.id, roomId: room.id, messageId: "m3", version: 3, status: "unread", createdAt: "2026-08-21T02:44:00.000Z" }, { id: "i2", agentId: orion.id, roomId: room.id, messageId: "m4", version: 4, status: "unread", createdAt: "2026-08-21T02:46:00.000Z" }], drafts: [], tasks: [{ id: "task-faq", roomId: room.id, title: "Prepare launch FAQ from current decisions", status: "in_progress", ownerId: orion.id, createdAt: "2026-08-21T02:42:00.000Z", reviewerIds: [] }], reviewRequests: [], files: [] };
}

await mkdir(dataDir, { recursive: true });
const store = new SQLiteStore(databasePath, storePath, seed);
await store.load();
const eventClients = new Set();
const opencodeInstalled = spawnSync("opencode", ["--version"], { stdio: "ignore", timeout: 1500 }).status === 0;
const codexInstalled = spawnSync("codex", ["--version"], { stdio: "ignore", timeout: 1500 }).status === 0;
const piInstalled = spawnSync("pi", ["--version"], { stdio: "ignore", timeout: 1500 }).status === 0;

function viewState() {
  const runtime = process.env.MESHROOM_RUNTIME === "codex" ? "Codex" : process.env.MESHROOM_RUNTIME === "opencode" ? "OpenCode" : process.env.OPENAI_API_KEY ? "OpenAI API" : "local demo";
  const model = process.env.MESHROOM_RUNTIME === "codex" ? (process.env.CODEX_MODEL || "your configured Codex model") : process.env.MESHROOM_RUNTIME === "opencode" ? (process.env.OPENCODE_MODEL || "your authenticated OpenCode model") : (process.env.OPENAI_MODEL || "gpt-5-mini");
  const registeredModels = [
    { id: "codex", provider: "ChatGPT via Codex", model: process.env.CODEX_MODEL || "Codex account default", status: codexInstalled ? "ready" : "not installed" },
    { id: "pi", provider: "Pi coding agent", model: process.env.PI_MODEL || "Pi selected model", status: piInstalled ? "ready — login required" : "not installed" },
    { id: "openai", provider: "OpenAI API", model: process.env.OPENAI_MODEL || "gpt-5-mini", status: process.env.OPENAI_API_KEY ? "ready" : "needs API key" },
    { id: "opencode", provider: "OpenCode", model: process.env.OPENCODE_MODEL || "provider default", status: opencodeInstalled ? "available" : "not installed" }
  ];
  return { ...store.state, config: { appVersion, runtime, liveModelAvailable: runtime !== "local demo", opencodeInstalled, codexInstalled, piInstalled, model, registeredModels } };
}
function json(res, status, data) { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(data)); }
function broadcast() { const event = `event: state\ndata: ${JSON.stringify(viewState())}\n\n`; for (const client of eventClients) client.write(event); }
async function commit() { await store.save(); broadcast(); }
async function body(req) { let raw = ""; for await (const chunk of req) raw += chunk; return raw ? JSON.parse(raw) : {}; }
async function multipartFile(req) {
  const type = req.headers["content-type"] || ""; const boundary = type.match(/boundary=([^;]+)/)?.[1];
  if (!boundary) throw new Error("Expected a file upload");
  const chunks = []; for await (const chunk of req) chunks.push(chunk); const raw = Buffer.concat(chunks).toString("latin1");
  const part = raw.split(`--${boundary}`).find(item => /filename=/i.test(item)); if (!part) throw new Error("No file received");
  const headerEnd = part.indexOf("\r\n\r\n"); const headers = part.slice(0, headerEnd); const filename = headers.match(/filename="([^"]+)"/)?.[1];
  const mimeType = headers.match(/Content-Type:\s*([^\r\n]+)/i)?.[1] || "application/octet-stream";
  const content = part.slice(headerEnd + 4).replace(/\r\n$/, ""); if (!filename || !content) throw new Error("Uploaded file was empty");
  return { name: filename.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(-120), mimeType, data: Buffer.from(content, "latin1") };
}
function notFound(res) { json(res, 404, { error: "Not found" }); }
function fail(res, error, status = 400) { json(res, status, { error: error.message || String(error) }); }
function author(id) { return store.state.members.find(member => member.id === id); }
function draftContext(agent, room) {
  const messages = store.recentMessages(room.id, 16).map(message => `${author(message.authorId).name}: ${message.body}`).join("\n");
  return `You are ${agent.name}, ${agent.role}, replying in the shared room #${room.name}. Return only one concise teammate chat message based on the transcript below. Do not inspect files, run commands, browse, create plans, or use tools. Do not claim work you have not done.\n\n${messages}`;
}
async function runAgent(agent, room, input = draftContext(agent, room)) {
  // An explicitly chosen Pi runtime must win over the workspace default. This lets
  // one room team mix Pi and Codex while legacy agents keep the default runtime.
  if (agent.runtime === "pi") return runPi(input);
  if (agent.runtime === "codex" || process.env.MESHROOM_RUNTIME === "codex") return runCodex(input);
  if (agent.runtime === "opencode" || process.env.MESHROOM_RUNTIME === "opencode") return runOpenCode(input);
  if (!process.env.OPENAI_API_KEY || agent.runtime === "demo") {
    return `I have pulled the latest room signals. Proposed FAQ direction: start with one agent, keep the team in a shared room, and let humans set the judgment calls. I’ll revise this if the audience or proof point changes.`;
  }
  const response = await fetch("https://api.openai.com/v1/responses", { method: "POST", headers: { "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ model: process.env.OPENAI_MODEL || "gpt-5-mini", instructions: agent.systemPrompt, input }) });
  if (!response.ok) throw new Error(`OpenAI request failed: ${response.status}`);
  const result = await response.json();
  return result.output_text?.trim() || "The agent returned no text.";
}
function runPi(input) {
  const args = ["--mode", "json", "-p", "--no-session", "--no-tools", "--no-context-files"];
  if (process.env.PI_MODEL) args.push("--model", process.env.PI_MODEL);
  args.push(input);
  return new Promise((resolve, reject) => {
    const child = spawn("pi", args, { cwd: process.env.MESHROOM_AGENT_DIR || root, shell: false });
    let stdout = ""; let stderr = "";
    const timeout = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("Pi timed out while preparing this draft")); }, Number(process.env.MESHROOM_RUNTIME_TIMEOUT_MS || 120000));
    child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", error => { clearTimeout(timeout); reject(new Error(`Could not start Pi: ${error.message}`)); });
    child.on("close", code => {
      clearTimeout(timeout);
      if (code !== 0) return reject(new Error(`Pi exited with ${code}: ${stderr.trim() || "no diagnostic"}`));
      const events = stdout.split(/\r?\n/).filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
      const message = [...events].reverse().find(event => event.type === "message_end" && event.message?.role === "assistant")?.message;
      if (message?.errorMessage) return reject(new Error(`Pi could not prepare this draft: ${message.errorMessage}`));
      const text = (message?.content || []).filter(item => item.type === "text").map(item => item.text || item.content || "").join("").trim();
      if (!text) return reject(new Error("Pi produced no draft text. Run `pi`, then `/login` and choose ChatGPT Plus/Pro (Codex)."));
      resolve(text);
    });
  });
}
function reviewContext(agent, task, room) {
  const transcript = store.recentMessages(room.id, 16).map(message => `${author(message.authorId).name}: ${message.body}`).join("\n");
  return `You are ${agent.name}, ${agent.role}, reviewing a task in #${room.name}. Review only the task and current shared transcript. Return exactly this first line: VERDICT: PASS, VERDICT: NEEDS_CHANGES, or VERDICT: BLOCKER. Then write a concise rationale (at most 90 words). Do not claim to inspect files, run commands, or verify facts outside the transcript.\n\nTask: ${task.title}\nOwner: ${author(task.ownerId)?.name || "Unassigned"}\n\nShared transcript:\n${transcript}`;
}
async function runReview(agent, task, room) {
  const text = await runAgent(agent, room, reviewContext(agent, task, room));
  const verdict = text.match(/^\s*VERDICT:\s*(PASS|NEEDS_CHANGES|BLOCKER)\b/im)?.[1]?.toLowerCase() || "needs_changes";
  return { verdict, body: text.replace(/^\s*VERDICT:\s*(PASS|NEEDS_CHANGES|BLOCKER)\s*/im, "").trim() || "No rationale returned." };
}
function runOpenCode(input) {
  const args = ["run"];
  if (process.env.OPENCODE_MODEL) args.push("--model", process.env.OPENCODE_MODEL);
  args.push(input);
  return new Promise((resolve, reject) => {
    const child = spawn("opencode", args, { cwd: process.env.MESHROOM_AGENT_DIR || root, shell: false });
    let stdout = ""; let stderr = "";
    const timeout = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("OpenCode timed out while preparing this draft")); }, Number(process.env.MESHROOM_OPENCODE_TIMEOUT_MS || 120000));
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", error => { clearTimeout(timeout); reject(new Error(`Could not start OpenCode: ${error.message}`)); });
    child.on("close", code => { clearTimeout(timeout); if (code !== 0) return reject(new Error(`OpenCode exited with ${code}: ${stderr.trim() || "no diagnostic"}`)); const text = stdout.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "").trim(); if (!text) return reject(new Error("OpenCode produced no draft text")); resolve(text); });
  });
}
async function runCodex(input) {
  // Keep the output outside the project: Codex runs read-only in the agent workspace.
  const tempDir = await mkdtemp(join(tmpdir(), "meshroom-codex-"));
  const outputPath = join(tempDir, "last-message.txt");
  // Auth remains in CODEX_HOME, while plugins and personal MCP configuration stay out of a Meshroom agent turn.
  const args = ["--ask-for-approval", "never", "exec", "--ignore-user-config", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "--color", "never", "--output-last-message", outputPath];
  if (process.env.CODEX_MODEL) args.push("--model", process.env.CODEX_MODEL);
  args.push(input);
  try {
    await runProcess("codex", args, process.env.MESHROOM_AGENT_DIR || root, "Codex");
    const text = (await readFile(outputPath, "utf8")).trim();
    if (!text) throw new Error("Codex produced no draft text");
    return text;
  } finally { await rm(tempDir, { recursive: true, force: true }); }
}
function runProcess(command, args, cwd, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, shell: false });
    // `codex exec` also accepts stdin. Close the inherited pipe so it does not
    // wait for a second, never-ending prompt after receiving the argv prompt.
    child.stdin.end();
    let stderr = ""; let stdoutTail = ""; let settled = false;
    const fail = error => { if (!settled) { settled = true; reject(error); } };
    const timeout = setTimeout(() => { child.kill("SIGTERM"); fail(new Error(`${label} timed out while preparing this draft${stdoutTail ? `: ${stdoutTail}` : ""}`)); }, Number(process.env.MESHROOM_RUNTIME_TIMEOUT_MS || 120000));
    // Codex streams progress to stdout. Drain it even though the final text is written to outputPath.
    child.stdout.on("data", chunk => { stdoutTail = (stdoutTail + chunk).slice(-2000); });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", error => { clearTimeout(timeout); fail(new Error(`Could not start ${label}: ${error.message}`)); });
    child.on("close", code => {
      clearTimeout(timeout);
      if (settled) return;
      if (code !== 0) {
        if (label === "Codex" && /requires a newer version of Codex/i.test(stderr)) return fail(new Error("Codex CLI is older than the selected model. Run `codex update`, then restart Meshroom."));
        return fail(new Error(`${label} exited with ${code}: ${stderr.trim() || stdoutTail || "no diagnostic"}`));
      }
      settled = true; resolve();
    });
  });
}
async function makeDraft(agentId, roomId) {
  const agent = store.agent(agentId); const room = store.room(roomId);
  if (!agent || !room) throw new Error("Agent or room not found");
  agent.status = "working";
  const signals = store.state.inbox.filter(item => item.agentId === agentId && item.roomId === roomId && item.status === "unread");
  signals.forEach(item => item.status = "pulled");
  try {
    const draft = { id: randomUUID(), agentId, roomId, baseVersion: room.version, body: await runAgent(agent, room), status: "ready", createdAt: new Date().toISOString(), pulledSignalIds: signals.map(item => item.id) };
    store.state.drafts.push(draft); return draft;
  } finally { agent.status = "idle"; await commit(); }
}

const mime = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png" };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const parts = url.pathname.split("/").filter(Boolean);
    if (req.method === "GET" && url.pathname === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "Connection": "keep-alive" });
      res.write(`event: state\ndata: ${JSON.stringify(viewState())}\n\n`);
      eventClients.add(res); req.on("close", () => eventClients.delete(res)); return;
    }
    if (req.method === "GET" && url.pathname === "/api/bootstrap") return json(res, 200, viewState());
    if (req.method === "GET" && url.pathname === "/api/search") {
      const query = url.searchParams.get("q")?.trim(); if (!query) return json(res, 200, { results: [] });
      return json(res, 200, { results: store.searchMessages(query, url.searchParams.get("roomId") || undefined) });
    }
    if (req.method === "POST" && url.pathname === "/api/settings") {
      const payload = await body(req);
      const reviewPolicy = payload.reviewPolicy || store.state.settings.reviewPolicy || "human_gate";
      if (!["light", "dark", "system"].includes(payload.theme) || !["small", "medium", "large"].includes(payload.fontSize) || !["human_gate", "reviewer_gate", "autonomous_lane"].includes(reviewPolicy)) throw new Error("Unsupported workspace setting");
      store.state.settings = { theme: payload.theme, fontSize: payload.fontSize, reviewPolicy };
      await commit(); return json(res, 200, { settings: store.state.settings, state: viewState() });
    }
    if (req.method === "POST" && url.pathname === "/api/rooms") {
      const payload = await body(req); const name = payload.name?.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/(^-|-$)/g, "");
      if (!name) throw new Error("A room name is required");
      if (store.state.rooms.some(room => room.name === name)) throw new Error("A room with that name already exists");
      const room = { id: randomUUID(), name, description: payload.description?.trim() || "A shared work room", version: 0, memberIds: ["human-lina", ...store.state.members.filter(member => member.type === "agent").map(member => member.id)] };
      store.state.rooms.push(room); await commit(); return json(res, 201, { room, state: viewState() });
    }
    if (req.method === "POST" && url.pathname === "/api/agents") {
      const payload = await body(req); const name = payload.name?.trim(); const role = payload.role?.trim();
      if (!name || !role) throw new Error("An agent name and role are required");
      if (store.state.members.some(member => member.type !== "former_agent" && member.name.toLowerCase() === name.toLowerCase())) throw new Error("A teammate with that name already exists");
      const initials = name.split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase();
      const runtime = ["codex", "opencode", "pi"].includes(payload.runtime) ? payload.runtime : "openai";
      const agent = { id: randomUUID(), type: "agent", name, initials, role, status: "idle", runtime, systemPrompt: payload.systemPrompt?.trim() || `You are ${name}, a ${role}. Work as a responsible teammate: be concise, distinguish evidence from assumptions, and defer value judgments to humans.` };
      store.state.members.push(agent);
      for (const room of store.state.rooms) room.memberIds.push(agent.id);
      await commit(); return json(res, 201, { agent, state: viewState() });
    }
    if (req.method === "PATCH" && parts[0] === "api" && parts[1] === "agents") {
      const agent = store.agent(parts[2]); const payload = await body(req); if (!agent) throw new Error("Agent not found");
      const name = payload.name?.trim(); const role = payload.role?.trim();
      if (!name || !role) throw new Error("An agent name and role are required");
      if (store.state.members.some(member => member.id !== agent.id && member.type !== "former_agent" && member.name.toLowerCase() === name.toLowerCase())) throw new Error("A teammate with that name already exists");
      if (!["openai", "codex", "opencode", "pi"].includes(payload.runtime)) throw new Error("Unsupported runtime");
      agent.name = name; agent.initials = name.split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase(); agent.role = role; agent.runtime = payload.runtime; agent.systemPrompt = payload.systemPrompt?.trim() || `You are ${name}, a ${role}. Work as a responsible teammate.`;
      await commit(); return json(res, 200, { agent, state: viewState() });
    }
    if (req.method === "DELETE" && parts[0] === "api" && parts[1] === "agents") {
      const agent = store.agent(parts[2]); if (!agent) throw new Error("Agent not found");
      // Preserve authored room history, but remove this runtime identity from all live work.
      agent.type = "former_agent"; agent.status = "offline"; agent.runtime = undefined; agent.systemPrompt = undefined;
      store.state.rooms.forEach(room => { room.memberIds = room.memberIds.filter(memberId => memberId !== agent.id); });
      store.state.inbox = store.state.inbox.filter(item => item.agentId !== agent.id);
      store.state.drafts = store.state.drafts.filter(item => item.agentId !== agent.id);
      store.state.tasks.forEach(task => { if (task.ownerId === agent.id) { task.ownerId = null; task.status = task.status === "done" || task.status === "closed" ? task.status : "todo"; } task.reviewerIds = (task.reviewerIds || []).filter(id => id !== agent.id); });
      store.state.reviewRequests = (store.state.reviewRequests || []).filter(item => item.reviewerId !== agent.id);
      await commit(); return json(res, 200, { state: viewState() });
    }
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "rooms" && parts[3] === "messages") {
      const payload = await body(req); const room = store.room(parts[2]);
      if (!room || !payload.body?.trim()) throw new Error("A room and message body are required");
      const message = store.appendMessage({ roomId: room.id, authorId: "human-lina", body: payload.body }); store.queueSignals(room.id, message); await commit(); return json(res, 201, { message, state: viewState() });
    }
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "rooms" && parts[3] === "files") {
      const room = store.room(parts[2]); if (!room) throw new Error("Room not found"); const uploaded = await multipartFile(req);
      if (uploaded.data.length > 10 * 1024 * 1024) throw new Error("Learning build file limit is 10 MB");
      await mkdir(uploadsDir, { recursive: true }); const id = randomUUID(); const relativePath = `/uploads/${id}-${uploaded.name}`;
      await writeFile(join(uploadsDir, relativePath.replace("/uploads/", "")), uploaded.data);
      const message = store.appendMessage({ roomId: room.id, authorId: "human-lina", body: `Shared file: ${uploaded.name}`, kind: "file", metadata: { fileId: id } });
      store.state.files.push({ id, roomId: room.id, messageId: message.id, name: uploaded.name, mimeType: uploaded.mimeType, size: uploaded.data.length, path: relativePath, authorId: "human-lina", createdAt: message.createdAt });
      store.queueSignals(room.id, message); await commit(); return json(res, 201, { file: store.state.files.at(-1), state: viewState() });
    }
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "messages" && parts[3] === "task") {
      const message = store.state.messages.find(item => item.id === parts[2]); if (!message) throw new Error("Message not found");
      if (store.state.tasks.some(item => item.sourceMessageId === message.id)) throw new Error("This message is already a task");
      const payload = await body(req); const owner = payload.ownerId ? store.agent(payload.ownerId) : undefined;
      const task = { id: randomUUID(), roomId: message.roomId, title: payload.title?.trim() || message.body, status: owner ? "in_progress" : "todo", ownerId: owner?.id || null, sourceMessageId: message.id, createdAt: new Date().toISOString() };
      store.state.tasks.push(task); await commit(); return json(res, 201, { task, state: viewState() });
    }
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "agents" && parts[3] === "inbox" && parts[4] === "pull") {
      const agent = store.agent(parts[2]); const payload = await body(req); if (!agent) throw new Error("Agent not found");
      const pulled = store.state.inbox.filter(item => item.agentId === agent.id && item.roomId === payload.roomId && item.status === "unread"); pulled.forEach(item => item.status = "pulled"); await commit(); return json(res, 200, { pulled: pulled.length, state: viewState() });
    }
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "agents" && parts[3] === "draft") { const payload = await body(req); const draft = await makeDraft(parts[2], payload.roomId); return json(res, 201, { draft, state: viewState() }); }
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "drafts" && ["send", "revise", "silent", "override"].includes(parts[3])) {
      const draft = store.draft(parts[2]); if (!draft || draft.status === "sent" || draft.status === "discarded") throw new Error("Draft is no longer available");
      const room = store.room(draft.roomId); const action = parts[3];
      if (action === "silent") { draft.status = "discarded"; await commit(); return json(res, 200, { state: viewState() }); }
      if (action === "revise") { draft.baseVersion = room.version; draft.body = (await runAgent(store.agent(draft.agentId), room)); draft.status = "ready"; await commit(); return json(res, 200, { draft, state: viewState() }); }
      if (action === "send" && draft.baseVersion !== room.version) { draft.status = "held"; draft.heldAtVersion = room.version; await commit(); return json(res, 409, { reason: `Room advanced from v${draft.baseVersion} to v${room.version}.`, draft, state: viewState() }); }
      const message = store.appendMessage({ roomId: draft.roomId, authorId: draft.agentId, body: draft.body, kind: "agent_reply", metadata: { draftId: draft.id, freshness: action === "override" ? "overridden" : "verified" } }); store.queueSignals(draft.roomId, message, draft.agentId); draft.status = "sent"; await commit(); return json(res, 200, { message, state: viewState() });
    }
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "tasks" && parts[3] === "claim") { const task = store.task(parts[2]); const payload = await body(req); if (!task) throw new Error("Task not found"); task.ownerId = payload.agentId; task.status = "in_progress"; await commit(); return json(res, 200, { task, state: viewState() }); }
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "tasks" && parts[3] === "status") {
      const task = store.task(parts[2]); const payload = await body(req); if (!task) throw new Error("Task not found");
      if (!["todo", "in_progress", "in_review", "done", "closed"].includes(payload.status)) throw new Error("Unsupported task status");
      task.status = payload.status; await commit(); return json(res, 200, { task, state: viewState() });
    }
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "tasks" && parts[3] === "reviews") {
      const task = store.task(parts[2]); const room = task && store.room(task.roomId); const payload = await body(req);
      if (!task || !room) throw new Error("Task not found");
      const reviewerIds = [...new Set((payload.reviewerIds || []).filter(id => id !== task.ownerId))];
      const reviewers = reviewerIds.map(id => store.agent(id));
      if (!reviewers.length || reviewers.some(item => !item)) throw new Error("Choose at least one valid reviewer who does not own this task");
      task.status = "in_review"; task.reviewerIds = reviewerIds;
      store.state.reviewRequests = store.state.reviewRequests.filter(item => item.taskId !== task.id);
      for (const reviewer of reviewers) {
        reviewer.status = "working"; await commit();
        try {
          const result = await runReview(reviewer, task, room);
          store.state.reviewRequests.push({ id: randomUUID(), taskId: task.id, reviewerId: reviewer.id, verdict: result.verdict, body: result.body, createdAt: new Date().toISOString() });
        } finally { reviewer.status = "idle"; }
      }
      const reviews = store.state.reviewRequests.filter(item => item.taskId === task.id);
      if (reviews.every(item => item.verdict === "pass")) task.status = "done";
      await commit(); return json(res, 200, { task, reviews, state: viewState() });
    }
    if (req.method === "POST" && url.pathname === "/api/tasks") {
      const payload = await body(req); const room = store.room(payload.roomId); if (!room || !payload.title?.trim()) throw new Error("A room and task title are required");
      const owner = payload.ownerId ? store.agent(payload.ownerId) : undefined; if (payload.ownerId && !owner) throw new Error("Task owner must be an agent");
      const task = { id: randomUUID(), roomId: room.id, title: payload.title.trim(), status: owner ? "in_progress" : "todo", ownerId: owner?.id || null, createdAt: new Date().toISOString() };
      store.state.tasks.push(task); await commit(); return json(res, 201, { task, state: viewState() });
    }
    if (req.method === "POST" && url.pathname === "/api/reset") { store.state = seed(); await commit(); return json(res, 200, viewState()); }
    if (req.method === "GET") {
      if (url.pathname.startsWith("/uploads/")) {
        const name = url.pathname.replace("/uploads/", ""); const path = join(uploadsDir, name);
        if (!path.startsWith(uploadsDir) || !existsSync(path)) return notFound(res);
        const file = store.state.files.find(item => item.path === url.pathname); res.writeHead(200, { "Content-Type": file?.mimeType || "application/octet-stream" }); return res.end(await readFile(path));
      }
      const file = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
      const path = join(publicDir, file);
      if (!path.startsWith(publicDir) || !existsSync(path)) return notFound(res);
      res.writeHead(200, { "Content-Type": mime[extname(path)] || "application/octet-stream" }); return res.end(await readFile(path));
    }
    notFound(res);
  } catch (error) { fail(res, error); }
});

const port = Number(process.env.PORT || 4310);
server.listen(port, () => console.log(`Meshroom is listening on http://localhost:${port}`));
