import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";

const parse = (value, fallback) => { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } };

export class SQLiteStore {
  constructor(path, legacyPath, seed) { this.path = path; this.legacyPath = legacyPath; this.seed = seed; this.db = null; this.state = null; }
  async load() {
    this.db = new DatabaseSync(this.path);
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS workspace (id TEXT PRIMARY KEY, name TEXT NOT NULL, settings_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, version INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, initials TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL, runtime TEXT, system_prompt TEXT);
      CREATE TABLE IF NOT EXISTS room_members (room_id TEXT NOT NULL, member_id TEXT NOT NULL, PRIMARY KEY(room_id, member_id));
      CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, author_id TEXT NOT NULL, body TEXT NOT NULL, kind TEXT NOT NULL, metadata_json TEXT NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_room_created ON messages(room_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS messages_body_search ON messages(body);
      CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, room_id TEXT NOT NULL, message_id TEXT NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, room_id TEXT NOT NULL, base_version INTEGER NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, held_at_version INTEGER, pulled_signal_ids_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, owner_id TEXT, created_at TEXT NOT NULL, source_message_id TEXT);
      CREATE TABLE IF NOT EXISTS review_requests (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, reviewer_id TEXT NOT NULL, verdict TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, message_id TEXT, name TEXT NOT NULL, mime_type TEXT NOT NULL, size INTEGER NOT NULL, path TEXT NOT NULL, author_id TEXT NOT NULL, created_at TEXT NOT NULL);`);
    try { this.db.exec("ALTER TABLE tasks ADD COLUMN reviewers_json TEXT NOT NULL DEFAULT '[]'"); } catch {}
    const existing = this.db.prepare("SELECT id FROM workspace LIMIT 1").get();
    if (!existing) {
      const legacy = existsSync(this.legacyPath) ? parse(readFileSync(this.legacyPath, "utf8"), null) : null;
      this.state = legacy || this.seed();
      this.state.files ||= [];
      this.state.settings = { theme: "light", fontSize: "medium", reviewPolicy: "human_gate", ...this.state.settings };
      await this.save();
    }
    this.state = this.readState();
  }
  readState() {
    const workspace = this.db.prepare("SELECT * FROM workspace LIMIT 1").get();
    const rooms = this.db.prepare("SELECT * FROM rooms ORDER BY rowid").all().map(row => ({ ...row, memberIds: this.db.prepare("SELECT member_id FROM room_members WHERE room_id = ?").all(row.id).map(item => item.member_id) }));
    const members = this.db.prepare("SELECT * FROM members ORDER BY rowid").all().map(row => ({ id: row.id, type: row.type, name: row.name, initials: row.initials, role: row.role, status: row.status, runtime: row.runtime || undefined, systemPrompt: row.system_prompt || undefined }));
    const messages = this.db.prepare("SELECT * FROM messages ORDER BY created_at").all().map(row => ({ id: row.id, roomId: row.room_id, authorId: row.author_id, body: row.body, kind: row.kind, metadata: parse(row.metadata_json, {}), version: row.version, createdAt: row.created_at }));
    const inbox = this.db.prepare("SELECT * FROM inbox ORDER BY created_at").all().map(row => ({ id: row.id, agentId: row.agent_id, roomId: row.room_id, messageId: row.message_id, version: row.version, status: row.status, createdAt: row.created_at }));
    const drafts = this.db.prepare("SELECT * FROM drafts ORDER BY created_at").all().map(row => ({ id: row.id, agentId: row.agent_id, roomId: row.room_id, baseVersion: row.base_version, body: row.body, status: row.status, createdAt: row.created_at, heldAtVersion: row.held_at_version || undefined, pulledSignalIds: parse(row.pulled_signal_ids_json, []) }));
    const tasks = this.db.prepare("SELECT * FROM tasks ORDER BY created_at").all().map(row => ({ id: row.id, roomId: row.room_id, title: row.title, status: row.status, ownerId: row.owner_id, createdAt: row.created_at, sourceMessageId: row.source_message_id || undefined, reviewerIds: parse(row.reviewers_json, []) }));
    const reviewRequests = this.db.prepare("SELECT * FROM review_requests ORDER BY created_at").all().map(row => ({ id: row.id, taskId: row.task_id, reviewerId: row.reviewer_id, verdict: row.verdict, body: row.body, createdAt: row.created_at }));
    const files = this.db.prepare("SELECT * FROM files ORDER BY created_at DESC").all().map(row => ({ id: row.id, roomId: row.room_id, messageId: row.message_id || undefined, name: row.name, mimeType: row.mime_type, size: row.size, path: row.path, authorId: row.author_id, createdAt: row.created_at }));
    return { workspace: { id: workspace.id, name: workspace.name }, settings: { theme: "light", fontSize: "medium", reviewPolicy: "human_gate", ...parse(workspace.settings_json, {}) }, rooms, members, messages, inbox, drafts, tasks, reviewRequests, files };
  }
  async save() {
    const state = this.state;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const table of ["workspace", "room_members", "rooms", "members", "messages", "inbox", "drafts", "tasks", "review_requests", "files"]) this.db.exec(`DELETE FROM ${table}`);
      this.db.prepare("INSERT INTO workspace VALUES (?, ?, ?)").run(state.workspace.id, state.workspace.name, JSON.stringify(state.settings));
      const room = this.db.prepare("INSERT INTO rooms VALUES (?, ?, ?, ?)"); const roomMember = this.db.prepare("INSERT INTO room_members VALUES (?, ?)");
      state.rooms.forEach(item => { room.run(item.id, item.name, item.description, item.version); item.memberIds.forEach(memberId => roomMember.run(item.id, memberId)); });
      const member = this.db.prepare("INSERT INTO members VALUES (?, ?, ?, ?, ?, ?, ?, ?)"); state.members.forEach(item => member.run(item.id, item.type, item.name, item.initials, item.role, item.status, item.runtime || null, item.systemPrompt || null));
      const message = this.db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)"); state.messages.forEach(item => message.run(item.id, item.roomId, item.authorId, item.body, item.kind, JSON.stringify(item.metadata || {}), item.version, item.createdAt));
      const inbox = this.db.prepare("INSERT INTO inbox VALUES (?, ?, ?, ?, ?, ?, ?)"); state.inbox.forEach(item => inbox.run(item.id, item.agentId, item.roomId, item.messageId, item.version, item.status, item.createdAt));
      const draft = this.db.prepare("INSERT INTO drafts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"); state.drafts.forEach(item => draft.run(item.id, item.agentId, item.roomId, item.baseVersion, item.body, item.status, item.createdAt, item.heldAtVersion || null, JSON.stringify(item.pulledSignalIds || [])));
      const task = this.db.prepare("INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?)"); state.tasks.forEach(item => task.run(item.id, item.roomId, item.title, item.status, item.ownerId, item.createdAt, item.sourceMessageId || null, JSON.stringify(item.reviewerIds || [])));
      const review = this.db.prepare("INSERT INTO review_requests VALUES (?, ?, ?, ?, ?, ?)"); (state.reviewRequests || []).forEach(item => review.run(item.id, item.taskId, item.reviewerId, item.verdict, item.body, item.createdAt));
      const file = this.db.prepare("INSERT INTO files VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"); (state.files || []).forEach(item => file.run(item.id, item.roomId, item.messageId || null, item.name, item.mimeType, item.size, item.path, item.authorId, item.createdAt));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  room(id) { return this.state.rooms.find(room => room.id === id); }
  agent(id) { return this.state.members.find(member => member.id === id && member.type === "agent"); }
  task(id) { return this.state.tasks.find(task => task.id === id); }
  draft(id) { return this.state.drafts.find(draft => draft.id === id); }
  messages(roomId) { return this.state.messages.filter(message => message.roomId === roomId); }
  recentMessages(roomId, limit = 16) { return this.db.prepare("SELECT * FROM messages WHERE room_id = ? ORDER BY created_at DESC LIMIT ?").all(roomId, limit).reverse().map(row => ({ id: row.id, roomId: row.room_id, authorId: row.author_id, body: row.body, kind: row.kind, metadata: parse(row.metadata_json, {}), version: row.version, createdAt: row.created_at })); }
  searchMessages(query, roomId) { const args = [`%${query}%`]; const sql = `SELECT * FROM messages WHERE body LIKE ? ${roomId ? "AND room_id = ?" : ""} ORDER BY created_at DESC LIMIT 40`; if (roomId) args.push(roomId); return this.db.prepare(sql).all(...args).map(row => ({ id: row.id, roomId: row.room_id, authorId: row.author_id, body: row.body, version: row.version, createdAt: row.created_at })); }
  appendMessage({ roomId, authorId, body, kind = "message", metadata = {} }) { const room = this.room(roomId); if (!room) throw new Error("Room not found"); room.version += 1; const message = { id: crypto.randomUUID(), roomId, authorId, body: body.trim(), kind, metadata, version: room.version, createdAt: new Date().toISOString() }; this.state.messages.push(message); return message; }
  queueSignals(roomId, message, exceptAgentId) { for (const memberId of this.room(roomId).memberIds) { const agent = this.agent(memberId); if (!agent || agent.id === exceptAgentId) continue; this.state.inbox.push({ id: crypto.randomUUID(), agentId: agent.id, roomId, messageId: message.id, version: message.version, status: "unread", createdAt: message.createdAt }); } }
}
