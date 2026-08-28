let state;
let selectedRoomId = "room-launch";
let selectedMemberId = "agent-orion";
let selectedInspectorTab = "inbox";
let selectedRoomView = "chat";
let selectedSettingsSection = "general";
let activeDraft;
const expandedAgentDetails = new Set();
let seenRoomVersions = JSON.parse(localStorage.getItem("meshroom.seen-room-versions") || "{}");
const $ = selector => document.querySelector(selector);
const escape = text => text.replace(/[&<>'"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]);

async function request(path, options = {}) {
  const response = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
  const data = await response.json();
  if (!response.ok) { if (data.state) { state = data.state; activeDraft = data.draft; render(); } throw Object.assign(new Error(data.error || data.reason), { data, status: response.status }); }
  return data;
}
async function load() { state = await request("/api/bootstrap"); applySettings(); render(); }
function room() { return state.rooms.find(item => item.id === selectedRoomId) || state.rooms[0]; }
function roomHasUnread(item) { return item.id !== selectedRoomId && item.version > (seenRoomVersions[item.id] ?? item.version); }
function markRoomRead(item) { seenRoomVersions[item.id] = item.version; localStorage.setItem("meshroom.seen-room-versions", JSON.stringify(seenRoomVersions)); }
function member(id) { return state.members.find(item => item.id === id); }
function selectedMember() { return member(selectedMemberId) || state.members[0]; }
function agent() { const item = selectedMember(); return item?.type === "agent" ? item : undefined; }
function initialsClass(item) { return item.type === "human" ? "human" : item.id === "agent-orion" ? "agent-orion" : "agent-minna"; }
function formatTime(iso) { return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso)); }
function applySettings() {
  const theme = state.settings?.theme || "light";
  document.documentElement.dataset.theme = theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : theme;
  document.documentElement.dataset.fontSize = state.settings?.fontSize || "medium";
}
function modelFor(agent) {
  if (agent.type !== "agent") return { provider: "Human teammate", model: "—" };
  const explicitRuntime = ["codex", "opencode", "pi"].includes(agent.runtime) ? agent.runtime : undefined;
  const activeRuntime = explicitRuntime || (state.config.runtime === "Codex" ? "codex" : state.config.runtime === "OpenCode" ? "opencode" : state.config.runtime === "OpenAI API" ? "openai" : agent.runtime);
  const id = activeRuntime === "demo" ? "local" : activeRuntime;
  const registered = state.config.registeredModels.find(item => item.id === id);
  return registered || { provider: agent.runtime || "local demo", model: agent.runtime === "demo" ? "deterministic local demo" : "provider default" };
}
function agentColor(agent) { return agent.id === "agent-orion" ? "Coral" : "Blue"; }
function renderSettings() {
  $("#appVersion").textContent = `v${state.config.appVersion}`;
  $("#themeSelect").value = state.settings.theme;
  $("#fontSizeSelect").value = state.settings.fontSize;
  $("#reviewPolicySelect").value = state.settings.reviewPolicy || "human_gate";
  $("#modelRegistry").innerHTML = state.config.registeredModels.map(item => `<div class="model-row"><div><strong>${escape(item.provider)}</strong><span>${escape(item.model)}</span></div><em class="model-status ${item.status.replaceAll(" ", "-")}">${escape(item.status)}</em></div>`).join("");
  const agents = state.members.filter(item => item.type === "agent");
  $("#agentCount").textContent = agents.length;
  $("#agentRegistry").innerHTML = agents.map(item => {
    const model = modelFor(item); const expanded = expandedAgentDetails.has(item.id);
    const rooms = state.rooms.filter(room => room.memberIds.includes(item.id)).map(room => `#${room.name}`).join(", ");
    return `<tr><td><span class="avatar ${initialsClass(item)}">${item.initials}</span><strong>${escape(item.name)}</strong></td><td><span class="presence ${item.status}"></span>${escape(item.status)}</td><td><strong>${escape(model.provider)}</strong><span>${escape(model.model)}</span></td><td><span class="agent-rooms">${escape(rooms)}</span><div class="agent-row-actions"><button class="detail-toggle" data-agent-detail="${item.id}" aria-expanded="${expanded}">${expanded ? "Hide" : "View"} details</button><button class="detail-toggle" data-agent-edit="${item.id}">Edit</button><button class="detail-toggle danger" data-agent-delete="${item.id}">Remove</button></div></td></tr><tr class="agent-detail-row ${expanded ? "" : "hidden"}"><td colspan="4"><dl><div><dt>Role profile</dt><dd>${escape(item.role)}</dd></div><div><dt>System prompt</dt><dd>${escape(item.systemPrompt || "No custom prompt")}</dd></div><div><dt>Color</dt><dd>${agentColor(item)} accent</dd></div><div><dt>Rooms</dt><dd>${escape(rooms)}</dd></div></dl></td></tr>`;
  }).join("");
  document.querySelectorAll("[data-settings-section]").forEach(button => button.classList.toggle("active", button.dataset.settingsSection === selectedSettingsSection));
  document.querySelectorAll("[data-settings-panel]").forEach(panel => panel.classList.toggle("hidden", panel.dataset.settingsPanel !== selectedSettingsSection));
}
function render() {
  const current = room(); const focused = selectedMember(); const focusedAgent = agent();
  markRoomRead(current);
  $("#workspaceName").textContent = state.workspace.name;
  renderSettings();
  $("#rooms").innerHTML = state.rooms.map(item => `<button class="room ${item.id === current.id ? "active" : ""}" data-room="${item.id}"><span class="room-hash">#</span>${escape(item.name)}${roomHasUnread(item) ? `<i class="room-unread" title="New activity"></i>` : ""}</button>`).join("");
  $("#members").innerHTML = state.members.filter(item => item.type !== "former_agent").map(item => `<button class="member ${item.id === focused.id ? "selected" : ""}" data-member="${item.id}"><span class="avatar ${initialsClass(item)}">${item.initials}</span><span>${escape(item.name)}</span>${item.type === "agent" ? `<i class="dot ${item.status}"></i>` : `<span class="member-role">you</span>`}</button>`).join("");
  $("#roomTitle").textContent = `# ${current.name}`;
  $("#roomMeta").textContent = `${current.memberIds.length} teammates · room version ${current.version}`;
  document.querySelectorAll("[data-room-view]").forEach(button => button.classList.toggle("active", button.dataset.roomView === selectedRoomView));
  $("#chatView").classList.toggle("hidden", selectedRoomView !== "chat"); $("#tasksView").classList.toggle("hidden", selectedRoomView !== "tasks"); $("#filesView").classList.toggle("hidden", selectedRoomView !== "files");
  const unavailable = (state.config.runtime === "OpenCode" && !state.config.opencodeInstalled) || (state.config.runtime === "Codex" && !state.config.codexInstalled);
  $("#runtimeBadge").textContent = unavailable ? `${state.config.runtime} not installed` : state.config.liveModelAvailable ? `${state.config.runtime} · ${state.config.model}` : "local demo runtime";
  const messages = state.messages.filter(message => message.roomId === current.id);
  $("#messageList").innerHTML = messages.map(message => { const person = member(message.authorId); return `<article class="message ${person.type === "agent" ? "agent-message" : ""}"><span class="avatar ${initialsClass(person)}">${person.initials}</span><div><div class="message-header"><b class="message-name">${escape(person.name)}</b><span class="message-role">${person.type === "agent" ? escape(person.role) : "human"}</span><span class="message-time">${formatTime(message.createdAt)}</span></div><p class="message-body">${escape(message.body)}</p>${message.metadata?.freshness ? `<span class="message-tag">freshness ${message.metadata.freshness}</span>` : ""}</div></article>`; }).join("");
  renderRoomWork(current);
  $("#inspectorIdentity").innerHTML = `<span class="avatar ${initialsClass(focused)}">${focused.initials}</span><div><strong>${escape(focused.name)}</strong><span>${escape(focused.role)} · ${focused.type === "agent" ? focused.status : "human"}</span></div>`;
  document.querySelectorAll("[data-tab]").forEach(button => button.classList.toggle("active", button.dataset.tab === selectedInspectorTab));
  $("#inboxTab").classList.toggle("hidden", selectedInspectorTab !== "inbox"); $("#workTab").classList.toggle("hidden", selectedInspectorTab !== "work"); $("#profileTab").classList.toggle("hidden", selectedInspectorTab !== "profile");
  const signals = focusedAgent ? state.inbox.filter(item => item.agentId === focusedAgent.id && item.roomId === current.id && item.status === "unread") : [];
  $("#inboxCount").textContent = signals.length;
  $("#inboxHint").textContent = focusedAgent ? `New signals stay queryable until ${focused.name} pulls them into its work.` : "Human teammates do not receive an agent inbox.";
  $("#inbox").innerHTML = signals.length ? signals.map(signal => { const message = state.messages.find(item => item.id === signal.messageId); return `<div class="signal"><strong>#${current.name} · v${signal.version}</strong>${escape(message?.body || "Room signal")}</div>`; }).join("") : `<p class="hint">${focusedAgent ? `${escape(focused.name)} has no signals waiting in this room.` : "No inbox for human teammates."}</p>`;
  $("#pull").disabled = !focusedAgent || signals.length === 0;
  const task = state.tasks.find(item => item.roomId === current.id); $("#taskTitle").textContent = task?.title || "No active handoff"; const owner = task && member(task.ownerId); $("#taskOwner").innerHTML = owner ? `<span class="avatar ${initialsClass(owner)}">${owner.initials}</span>${escape(owner.name)} is working` : "Unassigned";
  $("#taskStatus").textContent = task ? task.status.replace("_", " ") : "none";
  $("#taskStatus").className = `status ${task?.status || "open"}`;
  const agentTasks = focusedAgent ? state.tasks.filter(item => item.ownerId === focusedAgent.id) : [];
  $("#agentTasks").innerHTML = agentTasks.length ? `<p class="eyebrow task-heading">${escape(focused.name)}’s assigned work</p>${agentTasks.map(item => `<div class="task-item"><strong>${escape(item.title)}</strong><span>${item.status.replace("_", " ")} · #${escape(roomName(item.roomId))}</span></div>`).join("")}` : `<p class="hint">${focusedAgent ? "No work is assigned to this agent yet." : "This teammate reviews and steers the team’s work."}</p>`;
  $("#claim").disabled = !focusedAgent || !task || task.ownerId === focusedAgent.id;
  $("#draft").disabled = !focusedAgent;
  $("#draft").innerHTML = focusedAgent ? `Ask ${escape(focused.name)} for a draft <span>→</span>` : "Humans write in the room";
  $("#profileStatus").textContent = focused.type === "agent" ? focused.status : "human";
  $("#profileStatus").className = `status ${focused.status || "open"}`;
  const rooms = state.rooms.filter(item => item.memberIds.includes(focused.id)).map(item => `#${item.name}`).join(", ") || "No rooms yet";
  $("#profileDetails").innerHTML = `<div><dt>Role</dt><dd>${escape(focused.role)}</dd></div><div><dt>Presence</dt><dd>${focused.type === "agent" ? escape(focused.status) : "Human teammate"}</dd></div><div><dt>Runtime</dt><dd>${focused.type === "agent" ? escape(focused.runtime || state.config.runtime) : "—"}</dd></div><div><dt>Rooms</dt><dd>${escape(rooms)}</dd></div>`;
  renderDraft(current);
  if (selectedRoomView === "chat") $("#messageList").scrollTop = $("#messageList").scrollHeight;
}
function renderRoomWork(current) {
  const tasks = state.tasks.filter(item => item.roomId === current.id); const files = (state.files || []).filter(item => item.roomId === current.id);
  $("#taskCount").textContent = tasks.length || ""; $("#fileCount").textContent = files.length || "";
  const columns = [["todo", "Todo"], ["in_progress", "In progress"], ["in_review", "In review"], ["done", "Done"]];
  $("#taskBoard").innerHTML = columns.map(([status, label]) => { const entries = tasks.filter(item => item.status === status); return `<section class="task-column"><header><strong>${label}</strong><span>${entries.length}</span></header>${entries.length ? entries.map(task => taskCard(task)).join("") : `<p class="empty-column">Nothing here</p>`}</section>`; }).join("");
  $("#fileList").innerHTML = files.length ? files.map(file => `<article class="file-row"><span class="file-icon">${file.mimeType.startsWith("image/") ? "▧" : "▤"}</span><div><a href="${escape(file.path)}" target="_blank">${escape(file.name)}</a><p>${formatBytes(file.size)} · ${escape(member(file.authorId)?.name || "Unknown")} · ${formatTime(file.createdAt)}</p></div></article>`).join("") : `<div class="empty-files"><strong>No shared files yet</strong><p>Upload a file to attach it to this room and make it available to the team.</p></div>`;
}
function taskCard(task) {
  const owner = task.ownerId && member(task.ownerId); const policy = state.settings.reviewPolicy || "human_gate";
  const reviews = (state.reviewRequests || []).filter(item => item.taskId === task.id);
  const reviewSummary = reviews.length ? `<div class="review-summary">${reviews.map(item => `<span class="verdict ${item.verdict}">${escape(member(item.reviewerId)?.name || "Reviewer")}: ${escape(item.verdict.replace("_", " "))}</span><p>${escape(item.body)}</p>`).join("")}</div>` : "";
  const controls = task.status === "todo" ? `<button data-task-claim="${task.id}">Claim</button>` : task.status === "in_progress"
    ? policy === "reviewer_gate" ? `<button data-request-review="${task.id}">Request agent reviews</button>` : policy === "autonomous_lane" ? `<button data-task-status="${task.id}" data-status="done">Complete task</button>` : `<button data-task-status="${task.id}" data-status="in_review">Send to review</button>`
    : task.status === "in_review" && policy === "human_gate" ? `<button data-task-status="${task.id}" data-status="done">Mark done</button>`
    : task.status === "in_review" && policy === "reviewer_gate" ? `<button data-request-review="${task.id}">Run reviews again</button>` : "";
  return `<article class="board-card"><strong>${escape(task.title)}</strong><p>${owner ? `${escape(owner.name)} · ${escape(owner.role)}` : "Unclaimed"}</p>${reviewSummary}${controls}</article>`;
}
function formatBytes(size) { return size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`; }
function roomName(id) { return state.rooms.find(item => item.id === id)?.name || "unknown"; }
function renderDraft(current) {
  const panel = $("#draftPanel");
  if (!activeDraft || activeDraft.roomId !== current.id || ["sent", "discarded"].includes(activeDraft.status)) { panel.classList.add("hidden"); panel.innerHTML = ""; return; }
  panel.replaceChildren($("#draftTemplate").content.cloneNode(true)); panel.classList.remove("hidden");
  $("#draftBody").textContent = activeDraft.body;
  $("#draftStatus").textContent = activeDraft.status === "held" ? `The room moved from v${activeDraft.baseVersion} to v${activeDraft.heldAtVersion}.` : `Written against room v${activeDraft.baseVersion}. Sending will check freshness.`;
}

$("#rooms").addEventListener("click", event => { const button = event.target.closest("[data-room]"); if (!button) return; selectedRoomId = button.dataset.room; activeDraft = undefined; render(); });
$(".room-tabs").addEventListener("click", event => { const button = event.target.closest("[data-room-view]"); if (!button) return; selectedRoomView = button.dataset.roomView; render(); });
$("#members").addEventListener("click", event => { const button = event.target.closest("[data-member]"); if (!button) return; selectedMemberId = button.dataset.member; activeDraft = undefined; render(); });
$(".inspector-tabs").addEventListener("click", event => { const button = event.target.closest("[data-tab]"); if (!button) return; selectedInspectorTab = button.dataset.tab; render(); });
$("#composer").addEventListener("submit", async event => { event.preventDefault(); const input = $("#messageInput"); const body = input.value.trim(); if (!body) return; try { const result = await request(`/api/rooms/${room().id}/messages`, { method: "POST", body: JSON.stringify({ body }) }); state = result.state; input.value = ""; render(); } catch (error) { alert(error.message); } });
$("#pull").addEventListener("click", async () => { const focused = agent(); if (!focused) return; try { const result = await request(`/api/agents/${focused.id}/inbox/pull`, { method: "POST", body: JSON.stringify({ roomId: room().id }) }); state = result.state; render(); } catch (error) { alert(error.message); } });
$("#draft").addEventListener("click", async () => { const focused = agent(); if (!focused) return; const button = $("#draft"); button.disabled = true; button.textContent = `${focused.name} is thinking…`; try { const result = await request(`/api/agents/${focused.id}/draft`, { method: "POST", body: JSON.stringify({ roomId: room().id }) }); state = result.state; activeDraft = result.draft; render(); } catch (error) { alert(error.message); } finally { render(); } });
$("#draftPanel").addEventListener("click", async event => { const action = event.target.dataset.draftAction; if (!action || !activeDraft) return; try { const result = await request(`/api/drafts/${activeDraft.id}/${action}`, { method: "POST" }); state = result.state; activeDraft = result.draft; render(); } catch (error) { if (error.status !== 409) alert(error.message); } });
$("#learn").addEventListener("click", () => $("#learnDialog").showModal());
$("#closeLearn").addEventListener("click", () => $("#learnDialog").close());
$("#openSearch").addEventListener("click", () => { $("#searchRoomName").textContent = room().name; $("#searchResults").innerHTML = `<p class="hint">Searches this room's persisted messages.</p>`; $("#searchDialog").showModal(); $("#searchInput").focus(); });
$("#searchForm").addEventListener("submit", async event => { event.preventDefault(); const query = $("#searchInput").value.trim(); if (!query) return; try { const result = await request(`/api/search?q=${encodeURIComponent(query)}&roomId=${room().id}`); $("#searchResults").innerHTML = result.results.length ? result.results.map(item => `<article><strong>${escape(member(item.authorId)?.name || "Unknown")}</strong><p>${escape(item.body)}</p><span>v${item.version} · ${formatTime(item.createdAt)}</span></article>`).join("") : `<p class="hint">No messages matched “${escape(query)}”.</p>`; } catch (error) { alert(error.message); } });
$("#newRoom").addEventListener("click", () => $("#roomDialog").showModal());
function openAgentDialog(item) { $("#agentForm").reset(); $("#agentId").value = item?.id || ""; $("#agentDialogEyebrow").textContent = item ? "Edit agent teammate" : "New agent teammate"; $("#agentDialogTitle").textContent = item ? `Update ${item.name}'s role and runtime.` : "Start with a clear role."; $("#agentSubmit").textContent = item ? "Save agent" : "Create agent"; if (item) { $("#agentName").value = item.name; $("#agentRole").value = item.role; $("#agentRuntime").value = item.runtime || "openai"; $("#agentPrompt").value = item.systemPrompt || ""; } $("#agentDialog").showModal(); }
$("#newAgent").addEventListener("click", () => openAgentDialog());
$("#newTaskBoard").addEventListener("click", () => $("#newTask").click());
$("#openSettings").addEventListener("click", () => { $("#workspaceApp").classList.add("hidden"); $("#settingsPage").classList.remove("hidden"); renderSettings(); });
$("#closeSettings").addEventListener("click", () => { $("#settingsPage").classList.add("hidden"); $("#workspaceApp").classList.remove("hidden"); });
$(".settings-nav").addEventListener("click", event => { const button = event.target.closest("[data-settings-section]"); if (!button) return; selectedSettingsSection = button.dataset.settingsSection; renderSettings(); });
$("#agentRegistry").addEventListener("click", async event => { const detail = event.target.closest("[data-agent-detail]"); const edit = event.target.closest("[data-agent-edit]"); const remove = event.target.closest("[data-agent-delete]"); if (detail) { const id = detail.dataset.agentDetail; expandedAgentDetails.has(id) ? expandedAgentDetails.delete(id) : expandedAgentDetails.add(id); renderSettings(); return; } if (edit) { openAgentDialog(state.members.find(item => item.id === edit.dataset.agentEdit)); return; } if (remove) { const target = state.members.find(item => item.id === remove.dataset.agentDelete); if (!target || !confirm(`Remove ${target.name} from the live team? Their past room messages will remain.`)) return; try { const result = await request(`/api/agents/${target.id}`, { method: "DELETE" }); state = result.state; if (selectedMemberId === target.id) selectedMemberId = "human-lina"; expandedAgentDetails.delete(target.id); render(); } catch (error) { alert(error.message); } } });
$("#newTask").addEventListener("click", () => { $("#taskOwnerSelect").innerHTML = `<option value="">Unassigned</option>${state.members.filter(item => item.type === "agent").map(item => `<option value="${item.id}">${escape(item.name)} · ${escape(item.role)}</option>`).join("")}`; $("#taskDialog").showModal(); });
document.addEventListener("click", event => { const dialogId = event.target.dataset.closeDialog; if (dialogId) $("#" + dialogId).close(); });
$("#roomForm").addEventListener("submit", async event => { event.preventDefault(); const form = new FormData(event.target); try { const result = await request("/api/rooms", { method: "POST", body: JSON.stringify(Object.fromEntries(form)) }); state = result.state; selectedRoomId = result.room.id; event.target.reset(); $("#roomDialog").close(); render(); } catch (error) { alert(error.message); } });
$("#taskForm").addEventListener("submit", async event => { event.preventDefault(); const form = Object.fromEntries(new FormData(event.target)); try { const result = await request("/api/tasks", { method: "POST", body: JSON.stringify({ ...form, roomId: room().id }) }); state = result.state; event.target.reset(); $("#taskDialog").close(); render(); } catch (error) { alert(error.message); } });
$("#reviewerForm").addEventListener("submit", async event => { event.preventDefault(); const taskId = $("#reviewTaskId").value; const reviewerIds = [...document.querySelectorAll("#reviewerOptions input:checked")].map(input => input.value); const button = event.target.querySelector("button"); button.disabled = true; button.textContent = "Reviewing…"; try { const result = await request(`/api/tasks/${taskId}/reviews`, { method: "POST", body: JSON.stringify({ reviewerIds }) }); state = result.state; $("#reviewerDialog").close(); render(); } catch (error) { alert(error.message); } finally { button.disabled = false; button.textContent = "Request reviews"; } });
$("#agentForm").addEventListener("submit", async event => { event.preventDefault(); const form = Object.fromEntries(new FormData(event.target)); const id = form.agentId; delete form.agentId; try { const result = await request(id ? `/api/agents/${id}` : "/api/agents", { method: id ? "PATCH" : "POST", body: JSON.stringify(form) }); state = result.state; event.target.reset(); $("#agentDialog").close(); render(); } catch (error) { alert(error.message); } });
$("#settingsForm").addEventListener("submit", async event => { event.preventDefault(); const settings = Object.fromEntries(new FormData(event.target)); try { const result = await request("/api/settings", { method: "POST", body: JSON.stringify(settings) }); state = result.state; applySettings(); render(); } catch (error) { alert(error.message); } });
$("#claim").addEventListener("click", async () => { const task = state.tasks.find(item => item.roomId === room().id); const focused = agent(); if (!task || !focused) return; try { const result = await request(`/api/tasks/${task.id}/claim`, { method: "POST", body: JSON.stringify({ agentId: focused.id }) }); state = result.state; render(); } catch (error) { alert(error.message); } });
$("#taskBoard").addEventListener("click", async event => { const claim = event.target.dataset.taskClaim; const update = event.target.dataset.taskStatus; const review = event.target.dataset.requestReview; if (review) { const task = state.tasks.find(item => item.id === review); const reviewers = state.members.filter(item => item.type === "agent" && item.id !== task.ownerId); $("#reviewTaskId").value = task.id; $("#reviewerOptions").innerHTML = reviewers.map(item => `<label><input type="checkbox" value="${item.id}" checked /> <strong>${escape(item.name)}</strong><span>${escape(item.role)} · ${escape(modelFor(item).model)}</span></label>`).join("") || "<p>No eligible agent reviewer.</p>"; $("#reviewerDialog").showModal(); return; } try { if (claim) { const focused = agent() || state.members.find(item => item.id === "agent-orion"); const result = await request(`/api/tasks/${claim}/claim`, { method: "POST", body: JSON.stringify({ agentId: focused.id }) }); state = result.state; } if (update) { const result = await request(`/api/tasks/${update}/status`, { method: "POST", body: JSON.stringify({ status: event.target.dataset.status }) }); state = result.state; } render(); } catch (error) { alert(error.message); } });
$("#fileInput").addEventListener("change", async event => { const file = event.target.files[0]; if (!file) return; const data = new FormData(); data.append("file", file); try { const response = await fetch(`/api/rooms/${room().id}/files`, { method: "POST", body: data }); const result = await response.json(); if (!response.ok) throw new Error(result.error); state = result.state; event.target.value = ""; render(); } catch (error) { alert(error.message); } });
$("#reset").addEventListener("click", async () => { if (!confirm("Reset the local learning workspace?")) return; state = await request("/api/reset", { method: "POST" }); activeDraft = undefined; selectedRoomId = "room-launch"; selectedMemberId = "agent-orion"; selectedInspectorTab = "inbox"; render(); });
load().then(() => {
  const events = new EventSource("/api/events");
  events.addEventListener("state", event => { state = JSON.parse(event.data); applySettings(); render(); });
}).catch(error => alert(`Could not load Meshroom: ${error.message}`));
