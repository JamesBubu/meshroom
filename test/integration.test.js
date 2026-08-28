import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const port = 4312;
const base = `http://localhost:${port}`;
let server;

function call(path, options = {}) {
  return fetch(`${base}${path}`, { headers: { "Content-Type": "application/json" }, ...options })
    .then(async response => ({ status: response.status, data: await response.json() }));
}

test.before(async () => {
  server = spawn(process.execPath, ["server.js"], { cwd: new URL("..", import.meta.url), env: { ...process.env, PORT: String(port) } });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Meshroom test server did not start")), 3000);
    server.stdout.on("data", chunk => { if (chunk.toString().includes("Meshroom is listening")) { clearTimeout(timeout); resolve(); } });
    server.on("error", reject);
  });
});

test.after(async () => {
  await call("/api/reset", { method: "POST" });
  server.kill("SIGTERM");
});

test("a draft is held when the room changes, then can be revised and sent", async () => {
  await call("/api/reset", { method: "POST" });
  const draft = await call("/api/agents/agent-orion/draft", { method: "POST", body: JSON.stringify({ roomId: "room-launch" }) });
  assert.equal(draft.status, 201);
  assert.equal(draft.data.draft.baseVersion, 4);

  const message = await call("/api/rooms/room-launch/messages", { method: "POST", body: JSON.stringify({ body: "A new decision arrived while Orion was writing." }) });
  assert.equal(message.status, 201);
  assert.equal(message.data.state.rooms.find(room => room.id === "room-launch").version, 5);
  assert.equal(message.data.state.inbox.some(signal => signal.agentId === "agent-orion" && signal.status === "unread"), true);

  const held = await call(`/api/drafts/${draft.data.draft.id}/send`, { method: "POST" });
  assert.equal(held.status, 409);
  assert.equal(held.data.draft.status, "held");

  const revised = await call(`/api/drafts/${draft.data.draft.id}/revise`, { method: "POST" });
  assert.equal(revised.status, 200);
  assert.equal(revised.data.draft.baseVersion, 5);

  const sent = await call(`/api/drafts/${draft.data.draft.id}/send`, { method: "POST" });
  assert.equal(sent.status, 200);
  assert.equal(sent.data.message.metadata.freshness, "verified");
});

test("room changes are pushed to connected views", async () => {
  await call("/api/reset", { method: "POST" });
  const stream = await fetch(`${base}/api/events`);
  const reader = stream.body.getReader();
  await reader.read(); // initial state snapshot

  await call("/api/rooms/room-launch/messages", { method: "POST", body: JSON.stringify({ body: "A teammate joined from another tab." }) });
  const pushed = await reader.read();
  const payload = new TextDecoder().decode(pushed.value);
  assert.match(payload, /event: state/);
  assert.match(payload, /A teammate joined from another tab/);
  await reader.cancel();
});

test("a human can create a room and hand off a task to an agent", async () => {
  await call("/api/reset", { method: "POST" });
  const room = await call("/api/rooms", { method: "POST", body: JSON.stringify({ name: "Research Brief", description: "Claims to verify" }) });
  assert.equal(room.status, 201);
  assert.equal(room.data.room.name, "research-brief");
  assert.equal(room.data.room.memberIds.includes("agent-orion"), true);

  const task = await call("/api/tasks", { method: "POST", body: JSON.stringify({ roomId: room.data.room.id, title: "Find source-backed proof points", ownerId: "agent-minna" }) });
  assert.equal(task.status, 201);
  assert.equal(task.data.task.status, "in_progress");
  assert.equal(task.data.task.ownerId, "agent-minna");
});

test("a new named agent gains a durable identity and joins rooms", async () => {
  await call("/api/reset", { method: "POST" });
  const created = await call("/api/agents", { method: "POST", body: JSON.stringify({ name: "Iris", role: "Customer research lead", runtime: "codex" }) });
  assert.equal(created.status, 201);
  assert.equal(created.data.agent.initials, "I");
  assert.equal(created.data.agent.role, "Customer research lead");
  assert.equal(created.data.agent.runtime, "codex");
  assert.equal(created.data.state.rooms.every(room => room.memberIds.includes(created.data.agent.id)), true);
});

test("workspace settings persist theme and font preferences without exposing credentials", async () => {
  await call("/api/reset", { method: "POST" });
  const saved = await call("/api/settings", { method: "POST", body: JSON.stringify({ theme: "dark", fontSize: "large" }) });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.settings, { theme: "dark", fontSize: "large", reviewPolicy: "human_gate" });
  assert.equal(saved.data.state.config.appVersion, "0.4.0");
  assert.equal(saved.data.state.config.registeredModels.some(model => model.id === "codex"), true);
  assert.equal(saved.data.state.config.registeredModels.some(model => model.id === "pi"), true);
});

test("a Pi-backed teammate can be registered alongside Codex teammates", async () => {
  await call("/api/reset", { method: "POST" });
  const created = await call("/api/agents", { method: "POST", body: JSON.stringify({ name: "Pia", role: "Independent reviewer", runtime: "pi" }) });
  assert.equal(created.status, 201);
  assert.equal(created.data.agent.runtime, "pi");
  assert.equal(created.data.state.config.registeredModels.some(model => model.id === "pi"), true);
});

test("an agent can be edited then safely removed without deleting room history", async () => {
  await call("/api/reset", { method: "POST" });
  const created = await call("/api/agents", { method: "POST", body: JSON.stringify({ name: "Pia", role: "Reviewer", runtime: "pi", systemPrompt: "Review evidence carefully." }) });
  const id = created.data.agent.id;
  const edited = await call(`/api/agents/${id}`, { method: "PATCH", body: JSON.stringify({ name: "Pia Chen", role: "Quality reviewer", runtime: "codex", systemPrompt: "State the evidence and verdict." }) });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.agent.name, "Pia Chen");
  assert.equal(edited.data.agent.runtime, "codex");
  const task = await call("/api/tasks", { method: "POST", body: JSON.stringify({ roomId: "room-launch", title: "Check removal", ownerId: id }) });
  const removed = await call(`/api/agents/${id}`, { method: "DELETE" });
  assert.equal(removed.status, 200);
  assert.equal(removed.data.state.members.find(item => item.id === id).type, "former_agent");
  assert.equal(removed.data.state.rooms.every(room => !room.memberIds.includes(id)), true);
  assert.equal(removed.data.state.tasks.find(item => item.id === task.data.task.id).ownerId, null);
  assert.equal(removed.data.state.messages.some(item => item.id === "m2"), true);
});

test("messages are searched in SQLite and tasks move through review to done", async () => {
  await call("/api/reset", { method: "POST" });
  const found = await call("/api/search?q=shared%20context&roomId=room-launch");
  assert.equal(found.status, 200);
  assert.equal(found.data.results.length, 1);
  assert.match(found.data.results[0].body, /shared context/i);

  const task = await call("/api/tasks", { method: "POST", body: JSON.stringify({ roomId: "room-launch", title: "Review the launch evidence", ownerId: "agent-orion" }) });
  const review = await call(`/api/tasks/${task.data.task.id}/status`, { method: "POST", body: JSON.stringify({ status: "in_review" }) });
  assert.equal(review.data.task.status, "in_review");
  const done = await call(`/api/tasks/${task.data.task.id}/status`, { method: "POST", body: JSON.stringify({ status: "done" }) });
  assert.equal(done.data.task.status, "done");
});

test("reviewer gate persists each agent verdict and keeps non-unanimous work in review", async () => {
  await call("/api/reset", { method: "POST" });
  await call("/api/settings", { method: "POST", body: JSON.stringify({ theme: "light", fontSize: "medium", reviewPolicy: "reviewer_gate" }) });
  const task = await call("/api/tasks", { method: "POST", body: JSON.stringify({ roomId: "room-launch", title: "Check the launch evidence", ownerId: "agent-orion" }) });
  const reviews = await call(`/api/tasks/${task.data.task.id}/reviews`, { method: "POST", body: JSON.stringify({ reviewerIds: ["agent-minna"] }) });
  assert.equal(reviews.status, 200);
  assert.equal(reviews.data.task.status, "in_review");
  assert.equal(reviews.data.reviews.length, 1);
  assert.equal(reviews.data.reviews[0].reviewerId, "agent-minna");
  assert.equal(reviews.data.reviews[0].verdict, "needs_changes");
});
