// These fragments run in the generated Node middleware alongside its shared process helpers.
// Compact builds substitute the disabled worker implementation at bundle time.
export const botWorkerDispatch = String.raw`  if (process.env.MIWU_OPENCODE_BOT_WORKER === "1" || args[0] === "opencode-bot-worker") {
    await runOpenCodeBotWorker(args);
    return;
  }
  if (process.env.MIWU_CLAUDE_CODE_BOT_WORKER === "1" || args[0] === "claude-bot-worker") {
    await runClaudeCodeBotWorker(args);
    return;
  }
  if (process.env.MIWU_CODEX_BOT_WORKER === "1" || args[0] === "codex-bot-worker") {
    await runCodexBotWorker(args);
    return;
  }`;

export const botWorkerSource = String.raw`async function runClaudeCodeBotWorker(args) {
  const options = parseAppServerOptions(args);
  const lock = acquireBotWorkerLock("claude");
  if (!lock) return;
  try {
    const server = new ClaudeCodeAppServer(options);
    server.ensureBotBridgeRegistered();
    log("claude_bot_worker_start", {
      workspaceName: options.workspaceName,
      pid: process.pid,
      lockPath: lock.path,
      claudeConfigDir: nonEmptyEnv("CLAUDE_CONFIG_DIR"),
      claudeUserDataDir: currentClaudeAppUserDataDir(),
      model: nonEmptyEnv("MIWU_CLAUDE_CODE_MODEL") || nonEmptyEnv("CODEXL_CLAUDE_CODE_MODEL") || agentEnv(codexRuntimeAgent(), "MODEL") || ""
    });
    await waitForTerminationSignal();
    await botBridge().stop();
    log("claude_bot_worker_stop", { pid: process.pid });
  } finally {
    releaseBotWorkerLock(lock);
  }
}

async function runOpenCodeBotWorker(args) {
  const options = parseOpenCodeBotWorkerOptions(args);
  const lock = acquireBotWorkerLock("opencode");
  if (!lock) return;
  try {
    const worker = new OpenCodeBotWorker(options);
    worker.ensureBotBridgeRegistered();
    log("opencode_bot_worker_start", {
      workspaceName: options.workspaceName,
      pid: process.pid,
      lockPath: lock.path,
      cwd: worker.defaultCwd,
      command: worker.command
    });
    await waitForTerminationSignal();
    await botBridge().stop();
    log("opencode_bot_worker_stop", { pid: process.pid });
  } finally {
    releaseBotWorkerLock(lock);
  }
}

async function runCodexBotWorker(args) {
  const options = parseCodexBotWorkerOptions(args);
  const agent = codexRuntimeAgent();
  const lock = acquireBotWorkerLock(agent);
  if (!lock) return;
  try {
    const worker = new CodexBotWorker(options);
    worker.ensureBotBridgeRegistered();
    log(agent + "_bot_worker_start", {
      workspaceName: options.workspaceName,
      pid: process.pid,
      lockPath: lock.path,
      cwd: worker.defaultCwd,
      command: worker.command
    });
    await waitForTerminationSignal();
    await botBridge().stop();
    log(agent + "_bot_worker_stop", { pid: process.pid });
  } finally {
    releaseBotWorkerLock(lock);
  }
}

class OpenCodeBotWorker {
  constructor(options) {
    this.workspaceName = options.workspaceName || "OpenCode";
    this.command = expandHome(nonEmptyEnv("MIWU_OPENCODE_BIN") || nonEmptyEnv("OPENCODE_BIN") || "opencode");
    this.defaultCwd = resolveOpenCodeBotCwd(
      nonEmptyEnv("MIWU_OPENCODE_BOT_CWD"),
      nonEmptyEnv("MIWU_BOT_GATEWAY_CWD")
    );
    this.store = null;
    this.turnStates = new Map();
    this.restoredPendingTurns = false;
  }

  ensureBotBridgeRegistered() {
    const bridge = botBridge();
    bridge.setInboundHandler((event, queued, eventId, activeBridge) => this.handleInbound(event, queued, eventId, activeBridge));
    this.restorePendingTurns(bridge);
  }

  async handleInbound(event, _queued, eventId, bridge) {
    let text = botEventText(event);
    if (!text) {
      log("bot_gateway_inbound_skip", { eventId, reason: "empty_text", agent: "opencode" });
      return;
    }
    const commandReply = await this.handleCommand(event, text, bridge);
    if (commandReply && typeof commandReply === "object" && commandReply.forwardText) {
      text = commandReply.forwardText;
    } else if (commandReply !== null) {
      await bridge.sendReplyToEvent(event, commandReply, "miwu:opencode:command:" + eventId);
      log("bot_gateway_command_replied", { eventId, agent: "opencode", textLen: commandReply.length });
      return;
    }

    const position = this.enqueueTurn(event, eventId, bridge, text);
    if (position > 0) {
      await bridge.sendReplyToEvent(event, "Queued behind the active turn (position " + position + "). Use /session status or /session cancel.", "miwu:opencode:queued:" + eventId);
    }
  }

  enqueueTurn(event, eventId, bridge, text) {
    const key = botConversationKey(event);
    const state = this.turnStates.get(key) || { active: null, pending: [] };
    const job = { id: eventId || stableBotKey(botEventDedupeKey(event)), event, eventId, text, key, createdAt: Date.now(), bridge };
    state.pending.push(job);
    this.turnStates.set(key, state);
    this.persistPendingTurn(job);
    const position = (state.active ? 1 : 0) + state.pending.length - 1;
    log("opencode_bot_turn_queued", { eventId, position });
    void this.drainTurnQueue(key, state);
    return position;
  }

  async drainTurnQueue(key, state) {
    if (state.draining) return;
    state.draining = true;
    try {
      while (state.pending.length) {
        const job = state.pending.shift();
        state.active = { job, child: null, startedAt: Date.now(), cancelRequested: false };
        try {
          await this.runTurn(job.event, job.eventId, job.bridge, job.text, key, state.active);
        } catch (error) {
          try {
            await job.bridge.sendReplyToEvent(job.event, "Agent turn failed: " + conciseError(error), "miwu:opencode:error:" + job.eventId);
          } catch (replyError) {
            log("opencode_bot_turn_error_reply_failed", { eventId: job.eventId, error: formatError(error), replyError: formatError(replyError) });
          }
          log("opencode_bot_turn_failed", { eventId: job.eventId, error: formatError(error) });
        } finally {
          this.removePendingTurn(job.id);
          state.active = null;
        }
      }
    } finally {
      state.draining = false;
      if (!state.active && !state.pending.length) this.turnStates.delete(key);
    }
  }

  async runTurn(event, eventId, bridge, text, key, activeTurn) {
    let entry = this.conversationEntry(key);
    if (entry && entry.sessionId && bridge.config.sessionIdleMinutes > 0 && Date.now() - Number(entry.updatedAt || 0) >= bridge.config.sessionIdleMinutes * 60_000) {
      entry = { ...entry, sessionId: "", title: "", updatedAt: Date.now() };
      this.setConversationEntry(key, entry);
    }
    const cwd = resolveOpenCodeBotCwd(entry && entry.projectDirectory, this.defaultCwd);
    let prompt = await botPromptWithAttachments(event, text, bridge.config, path.join(bridge.config.stateDir || cwd, "attachments"));
    if (!bridge.config.shellEnabled) {
      prompt = "Bot policy: shell and terminal tools are disabled. Do not invoke shell commands; use non-shell tools only.\n\n" + prompt;
    }
    if (entry && Array.isArray(entry.memory) && entry.memory.length) {
      prompt = "Persistent session context:\n" + entry.memory.map((item) => "- " + item).join("\n") + "\n\nUser message:\n" + prompt;
    }
    const args = ["run", "--format", "json", "--dir", cwd];
    if (entry && entry.model) args.push("--model", entry.model);
    if (entry && entry.effort) args.push("--variant", entry.effort);
    if (entry && entry.mode) args.push("--agent", entry.mode);
    if (entry && entry.sessionId) {
      args.push("--session", entry.sessionId);
    } else {
      args.push("--title", stringValue(entry && entry.title) || "Bot: " + this.workspaceName);
    }
    if (boolEnv("MIWU_OPENCODE_BOT_AUTO_APPROVE")) args.push("--auto");
    args.push("--", prompt);

    const streamId = "opencode-" + stableBotKey(eventId).slice(-16);
    let streamedText = "";
    let lastStreamAt = 0;
    const result = await runOpenCodeBotCli(this.command, args, cwd, {
      timeoutMs: bridge.config.maxTurnTimeMs,
      onSpawn: (child) => { activeTurn.child = child; },
      onJson: (value) => {
        const parsedEvent = parseOpenCodeRunOutput(JSON.stringify(value));
        if (!parsedEvent.text || parsedEvent.text === streamedText) return;
        streamedText = parsedEvent.text;
        if (Date.now() - lastStreamAt < 700) return;
        lastStreamAt = Date.now();
        void bridge.sendStreamToEvent(event, streamId, streamedText, false, "miwu:opencode:stream:" + eventId).catch((error) => bridge.logError("stream_failed", error));
      }
    });
    const parsed = parseOpenCodeRunOutput(result.stdout);
    const sessionId = parsed.sessionId || (entry && entry.sessionId) || "";
    if (sessionId) {
      this.setConversationEntry(key, {
        ...(entry || {}),
        sessionId,
        projectDirectory: cwd,
        title: (entry && entry.title) || "Bot: " + this.workspaceName,
        updatedAt: Date.now()
      });
    }
    const errorText = parsed.error || result.error || (result.exitCode !== 0
      ? result.stderr || "OpenCode exited with code " + result.exitCode
      : "");
    const responseText = errorText
      ? "Agent turn failed: " + errorText
      : parsed.text || parsed.fallbackText || "OpenCode completed the turn without a text response.";
    if (bridge.config.streamReplies && !errorText) {
      await bridge.sendStreamToEvent(event, streamId, responseText, true, "miwu:opencode:stream:" + eventId).catch(() => undefined);
    } else {
      await bridge.sendReplyToEvent(event, responseText, "miwu:opencode:" + eventId + ":" + (sessionId || uuid()));
    }
    await sendBotTextArtifacts(event, bridge, responseText, cwd, "miwu:opencode:artifact:" + eventId);
    log("bot_gateway_inbound_replied", {
      eventId,
      agent: "opencode",
      sessionId,
      exitCode: result.exitCode,
      textLen: responseText.length
    });
  }

  async handleCommand(event, text, bridge) {
    const command = parseBotCommand(text);
    if (!command) return null;
    const key = botConversationKey(event);
    try {
      if (command.name === "unknown") return "Unknown Bot command. Send /project or /session to see available commands.";
      if (command.domain === "project") {
        if (command.name === "help") return projectCommandHelpText("OpenCode");
        if (command.name === "current") return this.renderCurrentProject(key);
        const sessions = await this.listSessions();
        const projects = agentProjectsFromDirectories(
          [this.defaultCwd, ...sessions.map((session) => session.directory)],
          this.defaultCwd
        );
        for (const project of projects) project.name = this.projectLabel(project.directory, project.name);
        if (command.name === "ls") {
          return renderAgentProjectList("OpenCode", projects, this.projectDirectory(key), { args: command.args });
        }
        if (command.name === "search") {
          return renderAgentProjectList("OpenCode", projects, this.projectDirectory(key), { query: command.args });
        }
        if (command.name === "rename") {
          if (!command.args) return "Usage: /project name <label>.";
          this.loadStore().projectAliases[comparableProjectDirectory(this.projectDirectory(key))] = command.args.slice(0, 80);
          this.saveStore();
          return "Project label updated to " + command.args.slice(0, 80) + ".";
        }
        if (command.name === "select") {
          if (!command.args) return "Usage: /project use <project-number>. Send /project list to list projects.";
          const project = resolveAgentProject(command.args, projects);
          if (!project) return "Project '" + command.args + "' was not found. Send /project list to list projects.";
          this.setConversationEntry(key, {
            sessionId: "",
            projectDirectory: project.directory,
            title: "",
            updatedAt: Date.now()
          });
          return "Selected project " + project.name + "\npath: " + project.directory + "\nUse /session list or /session new to choose a session.";
        }
      }
      if (command.domain === "session") {
        if (command.name === "help") return sessionCommandHelpText("OpenCode");
        if (command.name === "status") return this.renderTurnStatus(key);
        if (command.name === "cancel") return this.cancelTurns(key);
        if (["approve", "deny", "answer"].includes(command.name)) return "No permission request is waiting for this conversation.";
        if (command.name === "current") return this.renderCurrentSession(key);
        if (command.name === "reset" || command.name === "new") {
          const directory = this.projectDirectory(key);
          this.setConversationEntry(key, {
            sessionId: "",
            projectDirectory: directory,
            title: command.name === "new" ? command.args : "",
            updatedAt: Date.now()
          });
          return command.name === "new"
            ? "Ready. The next message will create a new OpenCode session in project " + projectNameFromDirectory(directory) + "."
            : "Session selection cleared. The next message will create a new OpenCode session in the current project.";
        }
        const directory = this.projectDirectory(key);
        const includeArchived = command.name === "ls" && command.args.toLowerCase() === "archived";
        const sessions = (await this.listSessions(includeArchived)).filter((session) => sameProjectDirectory(session.directory, directory));
        if (command.name === "ls") {
          return renderOpenCodeSessionList(sessions, this.conversationEntry(key), directory, { args: includeArchived ? "1" : command.args });
        }
        if (command.name === "search") {
          return renderOpenCodeSessionList(sessions, this.conversationEntry(key), directory, { query: command.args });
        }
        if (command.name === "select") {
          if (!command.args) return "Usage: /session use <session-number>. Send /session list to list sessions.";
          const session = resolveOpenCodeSession(command.args, sessions);
          if (!session) return "Session '" + command.args + "' was not found in the current project. Send /session list to list sessions.";
          this.setConversationEntry(key, {
            sessionId: session.id,
            projectDirectory: resolveOpenCodeBotCwd(session.directory, directory),
            title: session.title,
            updatedAt: session.updatedAt || Date.now()
          });
          return "Selected session " + shortSessionId(session.id) + ": " + session.title + "\nNext message will continue in this OpenCode session.";
        }
        if (command.name === "rename") return this.renameCurrentSession(key, command.args);
        if (["archive", "restore", "delete"].includes(command.name)) return this.mutateSession(command.name, command.args, sessions, key);
        if (command.name === "history") return this.renderSessionHistory(key, command.args);
        if (command.name === "model") return this.updateSessionSetting(key, "model", command.args);
        if (command.name === "effort") return this.updateSessionSetting(key, "effort", command.args);
        if (command.name === "mode") return this.updateSessionSetting(key, "mode", command.args);
        if (command.name === "models") return this.renderModels(command.args);
        if (command.name === "usage") return this.renderSessionUsage(key);
        if (command.name === "memory") return this.updateSessionMemory(key, command.args);
        if (command.name === "skills") return renderAgentSkills(directory, "opencode");
        if (command.name === "skill") return forwardSkillCommand(command.args);
        if (command.name === "shortcut") return this.handleSessionShortcut(key, command.args);
        if (command.name === "doctor") return renderBotDiagnostics(bridge.diagnostics());
        if (command.name === "deliveries") return renderBotDeliveries(bridge.diagnostics());
      }
      return null;
    } catch (error) {
      return "OpenCode bot command failed: " + conciseError(error);
    }
  }

  async listSessions(includeArchived = false) {
    const result = await runOpenCodeBotCli(this.command, ["session", "list", "--format", "json", "-n", "100"], this.defaultCwd);
    if (result.exitCode !== 0) {
      throw new Error(result.error || result.stderr || "OpenCode session list exited with code " + result.exitCode);
    }
    const store = this.loadStore();
    return parseOpenCodeSessionList(result.stdout)
      .map((session) => ({ ...session, title: store.sessionAliases[session.id] || session.title, archived: store.archivedSessionIds.includes(session.id) }))
      .filter((session) => includeArchived ? session.archived : !session.archived);
  }

  loadStore() {
    if (this.store) return this.store;
    const value = readJsonFile(openCodeBotSessionStorePath());
    const conversations = value && typeof value === "object" &&
      Number(value.version || 0) >= 2 &&
      value.conversations && typeof value.conversations === "object"
      ? value.conversations
      : {};
    const pendingTurns = value && Array.isArray(value.pendingTurns) ? value.pendingTurns.filter((item) => item && typeof item === "object") : [];
    const projectAliases = value && value.projectAliases && typeof value.projectAliases === "object" ? value.projectAliases : {};
    const sessionAliases = value && value.sessionAliases && typeof value.sessionAliases === "object" ? value.sessionAliases : {};
    const archivedSessionIds = value && Array.isArray(value.archivedSessionIds) ? value.archivedSessionIds.filter((item) => typeof item === "string") : [];
    this.store = { version: OPENCODE_BOT_SESSION_STORE_VERSION, conversations, pendingTurns, projectAliases, sessionAliases, archivedSessionIds };
    return this.store;
  }

  saveStore() {
    const file = openCodeBotSessionStorePath();
    const temporary = file + "." + process.pid + ".tmp";
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temporary, JSON.stringify(this.loadStore(), null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(temporary, file);
  }

  conversationEntry(key) {
    const entry = this.loadStore().conversations[key];
    if (!entry || typeof entry !== "object") return null;
    const projectDirectory = stringValue(entry.projectDirectory) || stringValue(entry.directory);
    if (!projectDirectory) return null;
    try {
      return fs.statSync(expandHome(projectDirectory)).isDirectory()
        ? { ...entry, projectDirectory }
        : null;
    } catch {
      return null;
    }
  }

  setConversationEntry(key, entry) {
    this.loadStore().conversations[key] = entry;
    this.saveStore();
  }

  projectDirectory(key) {
    const entry = this.conversationEntry(key);
    return resolveOpenCodeBotCwd(entry && entry.projectDirectory, this.defaultCwd);
  }

  renderCurrentProject(key) {
    const directory = this.projectDirectory(key);
    return [
      "Current OpenCode project:",
      projectNameFromDirectory(directory),
      "path: " + directory
    ].join("\n");
  }

  renderCurrentSession(key) {
    const entry = this.conversationEntry(key);
    const directory = this.projectDirectory(key);
    if (!entry || !stringValue(entry.sessionId)) {
      return "No selected OpenCode session in project " + projectNameFromDirectory(directory) + ". Use /session list, /session use <n>, or send any message to create one.";
    }
    return [
      "Current OpenCode session:",
      shortSessionId(entry.sessionId) + " " + (entry.title || "OpenCode session"),
      "project: " + projectNameFromDirectory(directory),
      "path: " + directory
    ].join("\n");
  }

  projectLabel(directory, fallback) {
    return this.loadStore().projectAliases[comparableProjectDirectory(directory)] || fallback;
  }

  renameCurrentSession(key, label) {
    const entry = this.conversationEntry(key);
    if (!entry || !entry.sessionId) return "No session is selected.";
    const name = String(label || "").trim().slice(0, 100);
    if (!name) return "Usage: /session name <label>.";
    this.loadStore().sessionAliases[entry.sessionId] = name;
    this.setConversationEntry(key, { ...entry, title: name, updatedAt: Date.now() });
    return "Session renamed to " + name + ".";
  }

  async mutateSession(action, args, visibleSessions, key) {
    const parsed = parseConfirmedTarget(args);
    const all = action === "restore" ? await this.listSessions(true) : visibleSessions;
    const session = resolveOpenCodeSession(parsed.target, all);
    if (!session) return "Session '" + parsed.target + "' was not found.";
    const store = this.loadStore();
    if (action === "archive") {
      if (!store.archivedSessionIds.includes(session.id)) store.archivedSessionIds.push(session.id);
      if (this.conversationEntry(key) && this.conversationEntry(key).sessionId === session.id) {
        this.setConversationEntry(key, { sessionId: "", projectDirectory: this.projectDirectory(key), title: "", updatedAt: Date.now() });
      } else this.saveStore();
      return "Session archived: " + session.title + ". Use /session list archived to view archived sessions.";
    }
    if (action === "restore") {
      store.archivedSessionIds = store.archivedSessionIds.filter((id) => id !== session.id);
      this.saveStore();
      return "Session restored: " + session.title + ".";
    }
    if (!parsed.confirmed) return "Deletion is permanent. Send /session delete " + parsed.target + " confirm.";
    const result = await runOpenCodeBotCli(this.command, ["session", "delete", session.id], this.defaultCwd, { timeoutMs: 60_000 });
    if (result.exitCode !== 0) return "Session deletion failed: " + (result.error || result.stderr || "exit " + result.exitCode);
    delete store.sessionAliases[session.id];
    store.archivedSessionIds = store.archivedSessionIds.filter((id) => id !== session.id);
    this.saveStore();
    return "Session deleted: " + session.title + ".";
  }

  async renderSessionHistory(key, args) {
    const entry = this.conversationEntry(key);
    if (!entry || !entry.sessionId) return "No session is selected.";
    const result = await runOpenCodeBotCli(this.command, ["export", entry.sessionId], this.projectDirectory(key), { timeoutMs: 60_000 });
    if (result.exitCode !== 0) return "Unable to read session history: " + (result.error || result.stderr);
    return renderExportedHistory(result.stdout, args);
  }

  updateSessionSetting(key, setting, args) {
    const entry = this.conversationEntry(key) || { sessionId: "", projectDirectory: this.projectDirectory(key), title: "" };
    const value = String(args || "").trim();
    if (!value) return "Current " + setting + ": " + (entry[setting] || "default") + ".";
    const allowed = setting === "effort" ? new Set(["low", "medium", "high", "xhigh", "max", "ultra", "reset"]) : null;
    if (allowed && !allowed.has(value)) return "Supported effort values: low, medium, high, xhigh, max, ultra, reset.";
    entry[setting] = value === "reset" ? "" : value;
    entry.updatedAt = Date.now();
    this.setConversationEntry(key, entry);
    return setting + " set to " + (entry[setting] || "default") + ".";
  }

  async renderModels(query) {
    const args = ["models"];
    if (String(query || "").trim()) args.push(String(query).trim());
    const result = await runOpenCodeBotCli(this.command, args, this.defaultCwd, { timeoutMs: 60_000 });
    if (result.exitCode !== 0) return "Unable to list models: " + (result.error || result.stderr);
    return splitBotMessage(result.stdout, 3500)[0] || "No models were returned.";
  }

  async renderSessionUsage(key) {
    const entry = this.conversationEntry(key);
    if (!entry || !entry.sessionId) return "No session is selected.";
    const result = await runOpenCodeBotCli(this.command, ["export", entry.sessionId], this.projectDirectory(key), { timeoutMs: 60_000 });
    if (result.exitCode !== 0) return "Unable to read usage: " + (result.error || result.stderr);
    return renderExportedUsage(result.stdout);
  }

  updateSessionMemory(key, args) {
    const entry = this.conversationEntry(key) || { sessionId: "", projectDirectory: this.projectDirectory(key), title: "" };
    const command = parseSubcommand(args);
    const memory = Array.isArray(entry.memory) ? entry.memory : [];
    if (!command.name || command.name === "list") return memory.length ? "Session memory:\n" + memory.map((item, index) => (index + 1) + ". " + item).join("\n") : "Session memory is empty.";
    if (command.name === "clear") entry.memory = [];
    else if (command.name === "add" && command.args) entry.memory = [...memory, command.args.slice(0, 2000)].slice(-20);
    else return "Usage: /session memory list | add <text> | clear.";
    entry.updatedAt = Date.now();
    this.setConversationEntry(key, entry);
    return command.name === "clear" ? "Session memory cleared." : "Session memory added.";
  }

  handleSessionShortcut(key, args) {
    const entry = this.conversationEntry(key) || { sessionId: "", projectDirectory: this.projectDirectory(key), title: "" };
    const shortcuts = entry.shortcuts && typeof entry.shortcuts === "object" ? entry.shortcuts : {};
    const command = parseSubcommand(args);
    if (!command.name || command.name === "list") {
      const names = Object.keys(shortcuts).sort();
      return names.length ? "Session shortcuts:\n" + names.map((name) => "- " + name + ": " + shortcuts[name]).join("\n") : "No session shortcuts are configured.";
    }
    if (command.name === "add") {
      const definition = parseSubcommand(command.args);
      if (!definition.name || !definition.args) return "Usage: /session shortcut add <name> <prompt>.";
      shortcuts[definition.name] = definition.args.slice(0, 2000);
      entry.shortcuts = shortcuts;
      this.setConversationEntry(key, { ...entry, updatedAt: Date.now() });
      return "Shortcut saved: " + definition.name + ".";
    }
    if (command.name === "remove") {
      delete shortcuts[String(command.args || "").trim().toLowerCase()];
      entry.shortcuts = shortcuts;
      this.setConversationEntry(key, { ...entry, updatedAt: Date.now() });
      return "Shortcut removed.";
    }
    if (command.name === "run") {
      const invocation = parseSubcommand(command.args);
      const prompt = shortcuts[invocation.name];
      return prompt ? { forwardText: prompt + (invocation.args ? "\n\n" + invocation.args : "") } : "Shortcut '" + invocation.name + "' was not found.";
    }
    return "Usage: /session shortcut list | add <name> <prompt> | remove <name> | run <name> [input].";
  }

  renderTurnStatus(key) {
    const state = this.turnStates.get(key);
    if (!state || (!state.active && !state.pending.length)) return "No Agent turn is running or queued for this conversation.";
    const lines = [];
    if (state.active) lines.push("Running for " + formatDuration(Date.now() - state.active.startedAt) + ": " + promptTitle(state.active.job.text));
    lines.push("Queued turns: " + state.pending.length);
    lines.push("Use /session cancel to stop the active turn and clear this conversation's queue.");
    return lines.join("\n");
  }

  cancelTurns(key) {
    const state = this.turnStates.get(key);
    if (!state || (!state.active && !state.pending.length)) return "No Agent turn is running or queued for this conversation.";
    const cleared = state.pending.splice(0);
    for (const job of cleared) this.removePendingTurn(job.id);
    if (state.active) {
      state.active.cancelRequested = true;
      interruptChildProcess(state.active.child);
    }
    return "Cancellation requested. Cleared " + cleared.length + " queued turn" + (cleared.length === 1 ? "" : "s") + ".";
  }

  persistPendingTurn(job) {
    const store = this.loadStore();
    if (!store.pendingTurns.some((item) => item.id === job.id)) {
      store.pendingTurns.push({ id: job.id, event: job.event, eventId: job.eventId, text: job.text, key: job.key, createdAt: job.createdAt });
      store.pendingTurns = store.pendingTurns.slice(-100);
      this.saveStore();
    }
  }

  removePendingTurn(id) {
    const store = this.loadStore();
    const next = store.pendingTurns.filter((item) => item.id !== id);
    if (next.length !== store.pendingTurns.length) {
      store.pendingTurns = next;
      this.saveStore();
    }
  }

  restorePendingTurns(bridge) {
    if (this.restoredPendingTurns) return;
    this.restoredPendingTurns = true;
    for (const item of this.loadStore().pendingTurns.slice()) {
      if (!item.event || !item.text) continue;
      const key = item.key || botConversationKey(item.event);
      const state = this.turnStates.get(key) || { active: null, pending: [] };
      state.pending.push({ ...item, key, bridge });
      this.turnStates.set(key, state);
      void this.drainTurnQueue(key, state);
    }
  }
}

class CodexBotWorker extends OpenCodeBotWorker {
  constructor(options) {
    super(options);
    this.agent = codexRuntimeAgent();
    this.agentLabel = this.agent === "zcode" ? "ZCode" : "Codex";
    this.workspaceName = options.workspaceName || this.agentLabel;
    this.command = expandHome(codexRuntimeRealCli(this.agent));
    this.defaultCwd = resolveOpenCodeBotCwd(nonEmptyEnv("MIWU_BOT_GATEWAY_CWD"), os.homedir());
    this.store = null;
  }

  async handleCommand(event, text, bridge) {
    const parsed = parseBotCommand(text);
    if (parsed && parsed.domain === "session" && parsed.name === "skills") {
      return renderAgentSkills(this.projectDirectory(botConversationKey(event)), this.agent);
    }
    const response = await super.handleCommand(event, text, bridge);
    return typeof response === "string" ? response.replace(/OpenCode/g, this.agentLabel) : response;
  }

  async runTurn(event, eventId, bridge, text, key, activeTurn) {
    let entry = this.conversationEntry(key);
    if (entry && entry.sessionId && bridge.config.sessionIdleMinutes > 0 && Date.now() - Number(entry.updatedAt || 0) >= bridge.config.sessionIdleMinutes * 60_000) {
      entry = { ...entry, sessionId: "", title: "", updatedAt: Date.now() };
      this.setConversationEntry(key, entry);
    }
    const cwd = resolveOpenCodeBotCwd(entry && entry.projectDirectory, this.defaultCwd);
    const input = await botInputForEvent(event, text, bridge.config, path.join(bridge.config.stateDir || cwd, "attachments"));
    let prompt = botPromptFromInput(input);
    if (!bridge.config.shellEnabled) {
      prompt = "Bot policy: shell and terminal tools are disabled. Do not invoke shell commands; use non-shell tools only.\n\n" + prompt;
    }
    if (entry && entry.mode === "plan") {
      prompt = "Session mode: plan only. Analyze and propose a plan without modifying files.\n\n" + prompt;
    }
    if (entry && Array.isArray(entry.memory) && entry.memory.length) {
      prompt = "Persistent session context:\n" + entry.memory.map((item) => "- " + item).join("\n") + "\n\nUser message:\n" + prompt;
    }
    const args = ["exec"];
    if (entry && entry.sessionId) args.push("resume");
    args.push("--json", "--skip-git-repo-check");
    for (const imagePath of botImagePathsFromInput(input)) args.push("--image", imagePath);
    if (entry && entry.model) args.push("--model", entry.model);
    if (entry && entry.effort) args.push("-c", "model_reasoning_effort=" + JSON.stringify(entry.effort));
    const sandboxMode = bridge.config.shellEnabled ? "workspace-write" : "read-only";
    if (entry && entry.sessionId) args.push("-c", "sandbox_mode=" + JSON.stringify(sandboxMode));
    else args.push("--sandbox", sandboxMode);
    if (entry && entry.sessionId) args.push(entry.sessionId);
    args.push(prompt);

    const streamId = this.agent + "-" + stableBotKey(eventId).slice(-16);
    const streamParts = new Map();
    let lastStreamAt = 0;
    const result = await runCodexBotCli(this.command, args, cwd, this.agent, {
      timeoutMs: bridge.config.maxTurnTimeMs,
      onSpawn: (child) => { activeTurn.child = child; },
      onJson: (value) => {
        rememberCodexBotOutput(value, streamParts);
        const streamedText = Array.from(streamParts.values()).join("\n").trim();
        if (!streamedText || Date.now() - lastStreamAt < 700) return;
        lastStreamAt = Date.now();
        void bridge.sendStreamToEvent(event, streamId, streamedText, false, "miwu:" + this.agent + ":stream:" + eventId).catch((error) => bridge.logError("stream_failed", error));
      }
    });
    const parsed = parseCodexBotOutput(result.stdout);
    const sessionId = parsed.sessionId || entry && entry.sessionId || "";
    if (sessionId) {
      this.setConversationEntry(key, {
        ...(entry || {}),
        sessionId,
        projectDirectory: cwd,
        title: entry && entry.title || "Bot: " + this.workspaceName,
        updatedAt: Date.now()
      });
    }
    const errorText = parsed.error || result.error || (result.exitCode !== 0 ? result.stderr || this.agentLabel + " exited with code " + result.exitCode : "");
    const responseText = errorText
      ? "Agent turn failed: " + errorText
      : parsed.text || parsed.fallbackText || this.agentLabel + " completed the turn without a text response.";
    if (bridge.config.streamReplies && !errorText) {
      await bridge.sendStreamToEvent(event, streamId, responseText, true, "miwu:" + this.agent + ":stream:" + eventId).catch(() => undefined);
    } else {
      await bridge.sendReplyToEvent(event, responseText, "miwu:" + this.agent + ":" + eventId + ":" + (sessionId || uuid()));
    }
    await sendBotTextArtifacts(event, bridge, responseText, cwd, "miwu:" + this.agent + ":artifact:" + eventId);
    log("bot_gateway_inbound_replied", { eventId, agent: this.agent, sessionId, exitCode: result.exitCode, textLen: responseText.length });
  }

  async listSessions(includeArchived = false) {
    const store = this.loadStore();
    return scanCodexBotSessions(codexRuntimeHome())
      .map((session) => ({
        ...session,
        title: store.sessionAliases[session.id] || session.title,
        archived: store.archivedSessionIds.includes(session.id)
      }))
      .filter((session) => includeArchived ? session.archived : !session.archived);
  }

  loadStore() {
    if (this.store) return this.store;
    const value = readJsonFile(codexBotSessionStorePath(this.agent));
    const conversations = value && typeof value === "object" && value.conversations && typeof value.conversations === "object" ? value.conversations : {};
    const pendingTurns = value && Array.isArray(value.pendingTurns) ? value.pendingTurns.filter((item) => item && typeof item === "object") : [];
    const projectAliases = value && value.projectAliases && typeof value.projectAliases === "object" ? value.projectAliases : {};
    const sessionAliases = value && value.sessionAliases && typeof value.sessionAliases === "object" ? value.sessionAliases : {};
    const archivedSessionIds = value && Array.isArray(value.archivedSessionIds) ? value.archivedSessionIds.filter((item) => typeof item === "string") : [];
    this.store = { version: OPENCODE_BOT_SESSION_STORE_VERSION, conversations, pendingTurns, projectAliases, sessionAliases, archivedSessionIds };
    return this.store;
  }

  saveStore() {
    writeJsonAtomic(codexBotSessionStorePath(this.agent), this.loadStore());
  }

  async mutateSession(action, args, visibleSessions, key) {
    const parsed = parseConfirmedTarget(args);
    const all = action === "restore" ? await this.listSessions(true) : visibleSessions;
    const session = resolveOpenCodeSession(parsed.target, all);
    if (!session) return "Session '" + parsed.target + "' was not found.";
    const store = this.loadStore();
    if (action === "archive") {
      if (!store.archivedSessionIds.includes(session.id)) store.archivedSessionIds.push(session.id);
      if (this.conversationEntry(key) && this.conversationEntry(key).sessionId === session.id) {
        this.setConversationEntry(key, { sessionId: "", projectDirectory: this.projectDirectory(key), title: "", updatedAt: Date.now() });
      } else this.saveStore();
      return "Session archived: " + session.title + ". Use /session list archived to view archived sessions.";
    }
    if (action === "restore") {
      store.archivedSessionIds = store.archivedSessionIds.filter((id) => id !== session.id);
      this.saveStore();
      return "Session restored: " + session.title + ".";
    }
    if (!parsed.confirmed) return "Deletion is permanent. Send /session delete " + parsed.target + " confirm.";
    try {
      fs.unlinkSync(session.file);
    } catch (error) {
      return "Session deletion failed: " + conciseError(error);
    }
    delete store.sessionAliases[session.id];
    store.archivedSessionIds = store.archivedSessionIds.filter((id) => id !== session.id);
    this.saveStore();
    return "Session deleted: " + session.title + ".";
  }

  async renderSessionHistory(key, args) {
    const entry = this.conversationEntry(key);
    if (!entry || !entry.sessionId) return "No session is selected.";
    const session = (await this.listSessions(true)).find((item) => item.id === entry.sessionId);
    if (!session || !session.file) return "Unable to read session history.";
    return renderCodexBotHistory(session.file, args);
  }

  async renderSessionUsage(key) {
    const entry = this.conversationEntry(key);
    if (!entry || !entry.sessionId) return "No session is selected.";
    const session = (await this.listSessions(true)).find((item) => item.id === entry.sessionId);
    if (!session || !session.file) return "Usage data is unavailable for this session.";
    const values = readJsonLines(session.file, 2000);
    return renderExportedUsage(JSON.stringify(values));
  }

  async renderModels(query) {
    const file = this.agent === "zcode"
      ? nonEmptyEnv("MIWU_ZCODE_MODEL_CATALOG_FILE") || nonEmptyEnv("CODEXL_ZCODE_MODEL_CATALOG_FILE")
      : nonEmptyEnv("MIWU_CODEX_MODEL_CATALOG_FILE") || nonEmptyEnv("CODEXL_CODEX_MODEL_CATALOG_FILE");
    const ids = Array.from(collectCodexModelIds(readJsonFile(file), new Set())).sort();
    const search = String(query || "").trim().toLowerCase();
    const filtered = search ? ids.filter((id) => id.toLowerCase().includes(search)) : ids;
    return filtered.length ? this.agentLabel + " models:\n" + filtered.slice(0, 100).map((id) => "- " + id).join("\n") : "No matching models were found.";
  }
}

function parseCodexBotWorkerOptions(args) {
  let workspaceName = nonEmptyEnv("MIWU_CODEX_WORKSPACE_NAME") || nonEmptyEnv("CODEXL_CODEX_WORKSPACE_NAME") || nonEmptyEnv("CODEXL_ZCODE_WORKSPACE_NAME") || "Codex";
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--workspace-name" && args[i + 1]) {
      workspaceName = args[i + 1];
      i += 1;
    }
  }
  return { workspaceName };
}

function codexBotSessionStorePath(agent) {
  const stateDir = nonEmptyEnv("MIWU_BOT_GATEWAY_STATE_DIR") || nonEmptyEnv("CODEXL_BOT_GATEWAY_STATE_DIR") || nonEmptyEnv("BOT_GATEWAY_STATE_DIR") || path.join(CONFIG_DIR, "bot-gateway", safePathSegment(nonEmptyEnv("MIWU_BOT_PROFILE_ID") || "default"));
  return path.join(expandHome(stateDir), safePathSegment(agent) + "-bot-sessions.json");
}

async function runCodexBotCli(command, args, cwd, agent, options = {}) {
  const env = childEnvForAgent(agent);
  delete env.MIWU_CODEX_BOT_WORKER;
  delete env.MIWU_CLI_DIRECT_PROFILE_DISPATCH;
  delete env.ELECTRON_RUN_AS_NODE;
  let child;
  try {
    child = spawnAgentCli(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  } catch (error) {
    return { exitCode: 1, stdout: "", stderr: "", error: conciseError(error) };
  }
  if (typeof options.onSpawn === "function") options.onSpawn(child);
  let stdout = "";
  let stderr = "";
  let pendingJson = "";
  let spawnError = "";
  const append = (current, chunk) => {
    const next = current + chunk.toString("utf8");
    return next.length > 4 * 1024 * 1024 ? next.slice(-4 * 1024 * 1024) : next;
  };
  child.stdout.on("data", (chunk) => {
    stdout = append(stdout, chunk);
    if (typeof options.onJson !== "function") return;
    pendingJson += chunk.toString("utf8");
    const lines = pendingJson.split(/\r?\n/g);
    pendingJson = lines.pop() || "";
    for (const line of lines) {
      try { options.onJson(JSON.parse(line)); } catch { /* Ignore diagnostics. */ }
    }
  });
  child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk); });
  child.once("error", (error) => { spawnError = conciseError(error); });
  let timedOut = false;
  let forceKillTimer = null;
  const timeoutMs = Number(options.timeoutMs) || 10 * 60 * 1000;
  const timer = setTimeout(() => {
    timedOut = true;
    interruptChildProcess(child);
    forceKillTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* Already exited. */ } }, 5000);
  }, timeoutMs);
  const result = await waitForChildResult(child);
  clearTimeout(timer);
  if (forceKillTimer) clearTimeout(forceKillTimer);
  return { exitCode: result.exitCode, stdout: stdout.trim(), stderr: stderr.trim(), error: timedOut ? "Agent timed out after " + timeoutMs + "ms" : spawnError };
}

function rememberCodexBotOutput(value, parts) {
  if (!value || typeof value !== "object") return;
  const item = value.item && typeof value.item === "object" ? value.item : value;
  const type = String(item.type || value.type || "").toLowerCase();
  if (!type.includes("agent_message") && !(type.includes("message") && String(item.role || "").toLowerCase() === "assistant")) return;
  const text = stringValue(item.text) || textFromContent(item.content);
  if (text) parts.set(stringValue(item.id) || "message-" + parts.size, text);
}

function parseCodexBotOutput(output) {
  let sessionId = "";
  let error = "";
  const parts = new Map();
  const fallback = [];
  for (const rawLine of String(output || "").split(/\r?\n/g)) {
    const line = rawLine.trim();
    if (!line) continue;
    let value;
    try { value = JSON.parse(line); } catch { fallback.push(line); continue; }
    sessionId = valueStringAtPaths(value, ["/thread_id", "/threadId", "/session_id", "/sessionId", "/payload/id"]) || sessionId;
    rememberCodexBotOutput(value, parts);
    const type = String(value.type || "").toLowerCase();
    if (type.includes("error") || type === "turn.failed") error = valueStringAtPaths(value, ["/message", "/error/message", "/error"]) || error;
  }
  return { sessionId, error, text: Array.from(parts.values()).join("\n").trim(), fallbackText: fallback.join("\n").trim() };
}

function scanCodexBotSessions(home) {
  const root = path.join(expandHome(home), "sessions");
  const files = [];
  const visit = (directory, depth) => {
    if (depth > 6 || files.length >= 500) return;
    let entries = [];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file, depth + 1);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) files.push(file);
    }
  };
  visit(root, 0);
  return files.map(parseCodexBotSessionFile).filter(Boolean).sort((left, right) => right.updatedAt - left.updatedAt);
}

function parseCodexBotSessionFile(file) {
  const values = readJsonLines(file, -80);
  if (!values.length) return null;
  let id = "";
  let directory = "";
  let title = "";
  let timestamp = "";
  for (const value of values) {
    const payload = value && value.payload && typeof value.payload === "object" ? value.payload : value;
    id = id || valueStringAtPaths(payload, ["/id", "/session_id", "/sessionId"]);
    directory = directory || valueStringAtPaths(payload, ["/cwd", "/directory", "/path"]);
    timestamp = timestamp || valueStringAtPaths(payload, ["/timestamp", "/created_at", "/createdAt"]);
    if (!title) {
      const role = String(payload && payload.role || "").toLowerCase();
      if (role === "user") title = (textFromContent(payload.content) || stringValue(payload.text)).slice(0, 100);
    }
  }
  if (!id) id = path.basename(file, ".jsonl").replace(/^rollout-/, "");
  let updatedAt = Date.parse(timestamp) || 0;
  try { updatedAt = Math.max(updatedAt, fs.statSync(file).mtimeMs); } catch { /* Keep parsed time. */ }
  return { id, title: title || "Untitled", directory: directory || os.homedir(), updatedAt, file };
}

function readJsonLines(file, limit) {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
  const lines = text.split(/\r?\n/g).filter(Boolean);
  const count = Number(limit) || lines.length;
  const selected = count < 0 ? lines.slice(0, Math.abs(count)) : lines.slice(Math.max(0, lines.length - count));
  return selected.map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function renderCodexBotHistory(file, countArg) {
  const messages = [];
  for (const value of readJsonLines(file, 2000)) {
    const payload = value && value.payload && typeof value.payload === "object" ? value.payload : value;
    const role = String(payload && payload.role || "").toLowerCase();
    if (role !== "user" && role !== "assistant") continue;
    const text = textFromContent(payload.content) || stringValue(payload.text);
    if (text) messages.push({ role: role === "user" ? "User" : "Agent", text });
  }
  const requested = Number(countArg);
  const count = Number.isInteger(requested) ? Math.min(30, Math.max(1, requested)) : 10;
  const recent = messages.slice(-count);
  return recent.length ? "Recent session history:\n" + recent.map((item) => item.role + ": " + item.text.slice(0, 500)).join("\n\n") : "Session history is empty.";
}

function collectCodexModelIds(value, output, depth = 0) {
  if (!value || typeof value !== "object" || depth > 6) return output;
  if (!Array.isArray(value)) {
    const id = stringValue(value.id) || stringValue(value.slug) || stringValue(value.model);
    if (id && id.length < 200) output.add(id);
  }
  for (const child of Array.isArray(value) ? value : Object.values(value)) collectCodexModelIds(child, output, depth + 1);
  return output;
}

function parseOpenCodeBotWorkerOptions(args) {
  let workspaceName = nonEmptyEnv("MIWU_OPENCODE_WORKSPACE_NAME") || "OpenCode";
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--workspace-name" && args[i + 1]) {
      workspaceName = args[i + 1];
      i += 1;
    }
  }
  return { workspaceName };
}

function openCodeBotSessionStorePath() {
  const stateDir = nonEmptyEnv("MIWU_BOT_GATEWAY_STATE_DIR") ||
    nonEmptyEnv("CODEXL_BOT_GATEWAY_STATE_DIR") ||
    nonEmptyEnv("BOT_GATEWAY_STATE_DIR") ||
    path.join(CONFIG_DIR, "bot-gateway", safePathSegment(nonEmptyEnv("MIWU_BOT_PROFILE_ID") || "default"));
  return path.join(expandHome(stateDir), "opencode-bot-sessions.json");
}

function resolveOpenCodeBotCwd() {
  const candidates = Array.from(arguments).concat([openCodeDesktopDefaultCwd(), os.homedir(), process.cwd()]);
  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = expandHome(candidate);
    try {
      if (fs.statSync(resolved).isDirectory()) return resolved;
    } catch {
      // Try the next configured directory.
    }
  }
  return process.cwd();
}

function openCodeDesktopDefaultCwd() {
  return path.parse(os.homedir()).root || process.cwd();
}

async function runOpenCodeBotCli(command, args, cwd, options = {}) {
  const env = withoutKeys(process.env, [
    "MIWU_OPENCODE_BOT_WORKER",
    "MIWU_CLI_DIRECT_PROFILE_DISPATCH",
    "ELECTRON_RUN_AS_NODE"
  ]);
  env.OPENCODE_CLIENT = "cli";
  if (process.platform !== "win32") env.PWD = cwd;
  let child;
  try {
    child = spawnAgentCli(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
  } catch (error) {
    return { exitCode: 1, stdout: "", stderr: "", error: conciseError(error) };
  }
  if (typeof options.onSpawn === "function") options.onSpawn(child);

  let stdout = "";
  let stderr = "";
  let spawnError = "";
  const append = (current, chunk) => {
    const next = current + chunk.toString("utf8");
    return next.length > 4 * 1024 * 1024 ? next.slice(-4 * 1024 * 1024) : next;
  };
  let pendingJson = "";
  child.stdout.on("data", (chunk) => {
    stdout = append(stdout, chunk);
    if (typeof options.onJson !== "function") return;
    pendingJson += chunk.toString("utf8");
    const lines = pendingJson.split(/\r?\n/g);
    pendingJson = lines.pop() || "";
    for (const line of lines) {
      try { options.onJson(JSON.parse(line)); } catch { /* Ignore diagnostics. */ }
    }
  });
  child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk); });
  child.once("error", (error) => { spawnError = conciseError(error); });

  let timedOut = false;
  let forceKillTimer = null;
  const timeoutMs = Number(options.timeoutMs) || numberEnv("MIWU_OPENCODE_BOT_TURN_TIMEOUT_MS", 10 * 60 * 1000);
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      child.kill("SIGTERM");
    } catch {
      // The process may have already exited.
    }
    forceKillTimer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // The process may have already exited.
      }
    }, 5000);
  }, timeoutMs);
  const result = await waitForChildResult(child);
  clearTimeout(timer);
  if (forceKillTimer) clearTimeout(forceKillTimer);
  return {
    exitCode: result.exitCode,
    stdout: stdout.trim(),
    stderr: stderr.trim(),
    error: timedOut ? "OpenCode timed out after " + timeoutMs + "ms" : spawnError
  };
}

function acquireBotWorkerLock(agent) {
  const lockPath = botWorkerLockPath(agent);
  const token = uuid();
  const payload = {
    pid: process.pid,
    token,
    startedAt: Date.now()
  };
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(lockPath, JSON.stringify(payload, null, 2), { flag: "wx" });
      const lock = { path: lockPath, token };
      process.once("exit", () => releaseBotWorkerLock(lock));
      return lock;
    } catch (error) {
      if (!error || error.code !== "EEXIST") throw error;
      const existing = readJsonFile(lockPath) || {};
      const existingPid = Number(existing.pid);
      if (existingPid && existingPid !== process.pid && processIsRunning(existingPid)) {
        log(agent + "_bot_worker_lock_held", { lockPath, pid: process.pid, ownerPid: existingPid });
        return null;
      }
      try {
        fs.unlinkSync(lockPath);
        log(agent + "_bot_worker_stale_lock_removed", { lockPath, pid: process.pid, ownerPid: existingPid || null });
      } catch (unlinkError) {
        log(agent + "_bot_worker_lock_remove_failed", { lockPath, pid: process.pid, error: formatError(unlinkError) });
        return null;
      }
    }
  }
  log(agent + "_bot_worker_lock_failed", { lockPath, pid: process.pid });
  return null;
}

function releaseBotWorkerLock(lock) {
  if (!lock || !lock.path) return;
  try {
    const existing = readJsonFile(lock.path) || {};
    if (existing.token && existing.token !== lock.token) return;
    fs.unlinkSync(lock.path);
  } catch {
    // The lock may have already been removed during shutdown.
  }
}

function botWorkerLockPath(agent) {
  const stateDir = nonEmptyEnv("MIWU_BOT_GATEWAY_STATE_DIR") ||
    nonEmptyEnv("CODEXL_BOT_GATEWAY_STATE_DIR") ||
    nonEmptyEnv("BOT_GATEWAY_STATE_DIR") ||
    path.join(CONFIG_DIR, "bot-gateway", safePathSegment(nonEmptyEnv("MIWU_BOT_PROFILE_ID") || "default"));
  return path.join(expandHome(stateDir), safePathSegment(agent) + "-bot-worker.lock");
}

function processIsRunning(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === "EPERM");
  }
}

function waitForTerminationSignal() {
  return new Promise((resolve) => {
    const timer = setInterval(() => {}, 2147483647);
    const done = () => {
      clearInterval(timer);
      process.off("SIGINT", done);
      process.off("SIGTERM", done);
      process.off("SIGHUP", done);
      resolve();
    };
    process.once("SIGINT", done);
    process.once("SIGTERM", done);
    process.once("SIGHUP", done);
  });
}

function readBotGatewayBridgeConfig() {
  const enabled = boolEnv("MIWU_BOT_GATEWAY_ENABLED") || boolEnv("CODEXL_BOT_GATEWAY_ENABLED");
  const platform = normalizeBotGatewayPlatform(nonEmptyEnv("MIWU_BOT_GATEWAY_PLATFORM") || nonEmptyEnv("CODEXL_BOT_GATEWAY_PLATFORM") || "none");
  const handoffEnabled = boolEnv("MIWU_BOT_HANDOFF_ENABLED") || boolEnv("CODEXL_BOT_HANDOFF_ENABLED");
  return {
    acknowledgeEvents: boolEnv("MIWU_BOT_GATEWAY_ACK_EVENTS"),
    args: jsonArrayEnv("MIWU_BOT_GATEWAY_ARGS_JSON"),
    authType: normalizeBotGatewayAuthType(platform, nonEmptyEnv("MIWU_BOT_GATEWAY_AUTH_TYPE") || ""),
    autoStartIntegration: boolEnv("MIWU_BOT_GATEWAY_AUTO_START_INTEGRATION"),
    command: nonEmptyEnv("MIWU_BOT_GATEWAY_COMMAND") || "",
    conversationRef: jsonObjectEnv("MIWU_BOT_GATEWAY_CONVERSATION_REF_JSON"),
    createIntegration: boolEnv("MIWU_BOT_GATEWAY_CREATE_INTEGRATION"),
    credentials: sanitizeBotGatewayRecord(jsonObjectEnv("MIWU_BOT_GATEWAY_CREDENTIALS_JSON") || {}),
    cwd: nonEmptyEnv("MIWU_BOT_GATEWAY_CWD") || "",
    enabled: enabled && platform !== "none",
    forwardAllAgentMessages: boolEnv("MIWU_BOT_GATEWAY_FORWARD_ALL_AGENT_MESSAGES") || boolEnv("CODEXL_BOT_GATEWAY_FORWARD_ALL_CODEX_MESSAGES"),
    handoff: {
      enabled: handoffEnabled,
      idleSeconds: numberEnv("MIWU_BOT_HANDOFF_IDLE_SECONDS", numberEnv("CODEXL_BOT_HANDOFF_IDLE_SECONDS", 30)),
      phoneBluetoothTargets: listEnv("MIWU_BOT_HANDOFF_PHONE_BLUETOOTH_TARGETS") || listEnv("CODEXL_BOT_HANDOFF_PHONE_BLUETOOTH_TARGETS"),
      phoneWifiTargets: listEnv("MIWU_BOT_HANDOFF_PHONE_WIFI_TARGETS") || listEnv("CODEXL_BOT_HANDOFF_PHONE_WIFI_TARGETS"),
      screenLock: boolEnv("MIWU_BOT_HANDOFF_SCREEN_LOCK") || boolEnv("CODEXL_BOT_HANDOFF_SCREEN_LOCK"),
      userIdle: boolEnv("MIWU_BOT_HANDOFF_USER_IDLE") || boolEnv("CODEXL_BOT_HANDOFF_USER_IDLE")
    },
    integrationConfig: websocketBotGatewayIntegrationConfig(platform, jsonObjectEnv("MIWU_BOT_GATEWAY_CONFIG_JSON") || {}),
    integrationId: nonEmptyEnv("MIWU_BOT_GATEWAY_INTEGRATION_ID") || nonEmptyEnv("CODEXL_BOT_GATEWAY_INTEGRATION_ID") || "",
    language: normalizeBotLanguage(nonEmptyEnv("MIWU_BOT_GATEWAY_LANGUAGE") || "auto"),
    maxAttachmentBytes: numberEnv("MIWU_BOT_GATEWAY_MAX_ATTACHMENT_BYTES", 20 * 1024 * 1024),
    maxTurnTimeMs: numberEnv("MIWU_BOT_GATEWAY_MAX_TURN_TIME_MS", 10 * 60 * 1000),
    mediaEnabled: boolEnv("MIWU_BOT_GATEWAY_MEDIA_ENABLED"),
    messageChunkChars: numberEnv("MIWU_BOT_GATEWAY_MESSAGE_CHUNK_CHARS", 3500),
    platform,
    pollIntervalMs: numberEnv("MIWU_BOT_GATEWAY_POLL_INTERVAL_MS", 2000),
    profileId: nonEmptyEnv("MIWU_BOT_PROFILE_ID") || agentEnv(codexRuntimeAgent(), "PROFILE") || "default",
    profileName: nonEmptyEnv("MIWU_BOT_PROFILE_NAME") || agentEnv(codexRuntimeAgent(), "WORKSPACE_NAME") || "miwu",
    requestTimeoutMs: numberEnv("MIWU_BOT_GATEWAY_REQUEST_TIMEOUT_MS", 600000),
    sessionIdleMinutes: numberEnv("MIWU_BOT_GATEWAY_SESSION_IDLE_MINUTES", 0),
    shellEnabled: boolEnv("MIWU_BOT_GATEWAY_SHELL_ENABLED"),
    sourceDir: nonEmptyEnv("MIWU_BOT_GATEWAY_SOURCE_DIR") || "",
    startupTimeoutMs: numberEnv("MIWU_BOT_GATEWAY_STARTUP_TIMEOUT_MS", 10000),
    stateDir: nonEmptyEnv("MIWU_BOT_GATEWAY_STATE_DIR") || nonEmptyEnv("CODEXL_BOT_GATEWAY_STATE_DIR") || nonEmptyEnv("BOT_GATEWAY_STATE_DIR") || "",
    streamReplies: boolEnv("MIWU_BOT_GATEWAY_STREAM_REPLIES"),
    tenantId: nonEmptyEnv("MIWU_BOT_GATEWAY_TENANT_ID") || nonEmptyEnv("CODEXL_BOT_GATEWAY_TENANT_ID") || "miwu"
  };
}

function normalizeBotLanguage(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "zh" || normalized === "zh-cn" || normalized === "zh_cn") return "zh-CN";
  if (normalized === "en" || normalized === "en-us" || normalized === "en_us") return "en";
  return "auto";
}

function normalizeBotGatewayPlatform(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized || normalized === "off" || normalized === "disabled") return "none";
  if (normalized === "lark") return "feishu";
  if (normalized === "dingding") return "dingtalk";
  if (["wechat", "weixin", "wx", "weixin-ilink", "weixin_ilink", "ilink"].includes(normalized)) return "weixin-ilink";
  if (["wecom", "wework", "wechat-work", "work-weixin", "enterprise-wechat"].includes(normalized)) return "wecom";
  return normalized;
}

function normalizeBotGatewayAuthType(platform, value) {
  const normalized = String(value || "").trim().toLowerCase().replace(/-/g, "_");
  if (!platform || platform === "none") return "";
  if (!normalized || normalized === "default" || normalized === "auto" || normalized === "webhook" || normalized === "webhook_secret" || normalized === "outgoing_webhook") {
    return defaultBotGatewayAuthType(platform);
  }
  if (normalized === "appsecret") return "app_secret";
  if (normalized === "bottoken" || normalized === "token") return "bot_token";
  if (normalized === "oauth" || normalized === "oauth_2") return "oauth2";
  if (["qr", "qr_login", "qrcode", "qr_code"].includes(normalized)) return "qr_login";
  return normalized;
}

function defaultBotGatewayAuthType(platform) {
  if (platform === "weixin-ilink") return "qr_login";
  if (platform === "feishu" || platform === "dingtalk" || platform === "wecom") return "app_secret";
  if (platform === "slack" || platform === "discord" || platform === "telegram" || platform === "line") return "bot_token";
  if (platform === "imessage") return "local";
  return "";
}

function websocketBotGatewayIntegrationConfig(platform, value) {
  const config = sanitizeBotGatewayRecord(value);
  delete config.transport;
  delete config.sendMode;
  const transport = botGatewayWebSocketTransport(platform);
  return transport ? { ...config, transport } : config;
}

function botGatewayWebSocketTransport(platform) {
  if (!platform || platform === "none") return "";
  return platform === "slack" ? "socket" : "websocket";
}

function sanitizeBotGatewayRecord(value) {
  const result = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const [key, rawValue] of Object.entries(value)) {
    if (!key.trim() || isWebhookRelatedBotGatewayKey(key)) continue;
    result[key] = rawValue;
  }
  return result;
}

function isWebhookRelatedBotGatewayKey(key) {
  const normalized = key.trim().toLowerCase().replace(/[_-]+/g, "");
  return normalized.includes("webhook") || normalized === "sendmode";
}

class BotGatewayBridge {
  constructor(config) {
    this.config = config;
    this.child = null;
    this.client = null;
    this.runtimeState = loadBotRuntimeState(config);
    this.forwarded = new Set(Object.keys(this.runtimeState.forwarded || {}));
    this.inboundHandler = null;
    this.inboundEvents = new Set(Object.keys(this.runtimeState.processedEvents || {}));
    this.latestEvent = null;
    this.messageCounter = 0;
    this.pollTimer = null;
    this.startPromise = null;
    this.flushingOutbox = null;
    this.suppressedTurnIds = new Set();
    this.claudeCliCapture = { finalText: "", resultCount: 0, text: "" };
    this.turnCaptures = new Map();
  }

  setInboundHandler(handler) {
    this.inboundHandler = typeof handler === "function" ? handler : null;
    if (this.inboundHandler) {
      this.ensureStarted().catch((error) => this.logError("start_failed", error));
    }
  }

  suppressTurn(turnId) {
    if (turnId) this.suppressedTurnIds.add(String(turnId));
  }

  unsuppressTurn(turnId) {
    if (turnId) this.suppressedTurnIds.delete(String(turnId));
  }

  async stop() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    const client = this.client;
    this.client = null;
    this.startPromise = null;
    this.updateDiagnostics({ state: "stopped", stoppedAt: new Date().toISOString() });
    await closeBotGatewayClient(client);
  }

  handleClaudeCliLine(line) {
    if (!line || !this.config.enabled) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    if (message.type === "stream_event" && message.event) {
      this.captureClaudeStreamEvent(message.event);
      return;
    }
    if (message.type === "assistant" && message.message && message.message.content) {
      const text = textFromContent(message.message.content);
      if (text) this.claudeCliCapture.finalText = text;
      return;
    }
    if (message.type === "result") {
      const errorText = message.is_error ? stringValue(message.result) || "Claude Code returned an error" : "";
      const text = errorText
        ? "Agent turn failed: " + errorText
        : this.claudeCliCapture.finalText || stringValue(message.result) || this.claudeCliCapture.text;
      this.completeClaudeCliCapture(text, Boolean(errorText));
      return;
    }
    const result = stringValue(message.result);
    if (result && !message.method && !message.params) {
      this.completeClaudeCliCapture(result, false);
    }
  }

  captureClaudeStreamEvent(event) {
    if (!event || typeof event !== "object") return;
    if (event.type === "content_block_delta" && event.delta && event.delta.type === "text_delta" && typeof event.delta.text === "string") {
      this.claudeCliCapture.text += event.delta.text;
      return;
    }
    if (event.type === "content_block_start" && event.content_block) {
      const text = textFromContent([event.content_block]);
      if (text) this.claudeCliCapture.finalText = text;
    }
  }

  completeClaudeCliCapture(text, isError) {
    const trimmed = typeof text === "string" ? text.trim() : "";
    if (!trimmed) return;
    this.claudeCliCapture.resultCount += 1;
    const key = [
      isError ? "claude-cli-error" : "claude-cli",
      process.pid,
      this.claudeCliCapture.resultCount,
      trimmed.length
    ].join(":");
    this.forwardAgentText(key, trimmed, {});
    this.claudeCliCapture.finalText = "";
    this.claudeCliCapture.text = "";
  }

  handleJsonRpcLine(line) {
    if (!line || !this.config.enabled) return;
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    this.handleJsonRpcValue(value);
  }

  handleJsonRpcValue(value) {
    if (!this.config.enabled || !value || typeof value !== "object") return;
    const method = typeof value.method === "string" ? value.method : "";
    const params = value.params && typeof value.params === "object" ? value.params : {};
    if (method === "item/completed") {
      this.handleCompletedItem(params);
    } else if (method === "item/agentMessage/delta") {
      this.handleAgentMessageDelta(params);
    } else if (method === "turn/completed") {
      this.handleTurnCompleted(params);
    }
  }

  handleCompletedItem(params) {
    const item = params.item && typeof params.item === "object" ? params.item : null;
    if (!isAgentMessageItem(item)) return;
    const text = agentMessageItemText(item).trim();
    if (!text) return;
    const capture = this.turnCapture(params);
    if (capture) capture.finalText = text;
    const key = ["item", params.threadId, params.turnId, item.id, text.length].map((part) => String(part || "")).join(":");
    this.forwardAgentText(key, text, params);
  }

  handleAgentMessageDelta(params) {
    const delta = typeof params.delta === "string" ? params.delta : typeof params.text === "string" ? params.text : "";
    if (!delta) return;
    const capture = this.turnCapture(params);
    if (capture) capture.text += delta;
  }

  handleTurnCompleted(params) {
    const turn = params.turn && typeof params.turn === "object" ? params.turn : null;
    const captureKey = turnCaptureKey(params);
    const errorText = turnErrorText(turn);
    if (errorText) {
      const key = ["turn-error", params.threadId || (turn && turn.threadId), turn && turn.id, errorText.length].map((part) => String(part || "")).join(":");
      this.forwardAgentText(key, "Agent turn failed: " + errorText, params);
      if (captureKey) this.turnCaptures.delete(captureKey);
      return;
    }
    const capture = captureKey ? this.turnCaptures.get(captureKey) : null;
    const text = capture ? (capture.finalText || capture.text || "").trim() : "";
    if (text) {
      const key = ["turn", params.threadId || (turn && turn.threadId), turn && turn.id, text.length].map((part) => String(part || "")).join(":");
      this.forwardAgentText(key, text, params);
    }
    if (captureKey) this.turnCaptures.delete(captureKey);
  }

  turnCapture(params) {
    const key = turnCaptureKey(params);
    if (!key) return null;
    let capture = this.turnCaptures.get(key);
    if (!capture) {
      capture = { finalText: "", text: "" };
      this.turnCaptures.set(key, capture);
    }
    return capture;
  }

  forwardAgentText(key, text, params) {
    if (this.forwarded.has(key)) return;
    const turnId = params && (params.turnId || params.turn_id || (params.turn && params.turn.id));
    if (turnId && this.suppressedTurnIds.has(String(turnId))) {
      log("bot_gateway_forward_skip", { key, reason: "bot_inbound_turn" });
      return;
    }
    const decision = this.forwardDecision();
    if (!decision.shouldForward) {
      log("bot_gateway_forward_skip", { key, reason: decision.reason });
      return;
    }
    this.forwarded.add(key);
    this.ensureStarted()
      .then(() => this.sendText(key, text, params, decision))
      .catch((error) => {
        this.forwarded.delete(key);
        this.logError("forward_failed", error);
      });
  }

  forwardDecision() {
    if (this.config.forwardAllAgentMessages) {
      return { shouldForward: true, reason: "forward_all" };
    }
    if (!this.config.handoff.enabled) {
      return { shouldForward: false, reason: "forwarding_disabled" };
    }
    const presence = evaluateHandoffPresence(this.config.handoff);
    return {
      shouldForward: presence.away,
      reason: presence.away ? presence.reasons.join(", ") : presence.evidence.join(", ")
    };
  }

  async sendText(key, text, params, decision) {
    const conversationRef = this.resolveConversationRef();
    if (!conversationRef) {
      throw new Error("No Bot Gateway conversationRef is configured and no inbound bot event context is available.");
    }
    const outbound = {
      tenantId: this.resolveTenantId(),
      integrationId: this.resolveIntegrationId(),
      conversationRef,
      intent: {
        type: "text",
        text
      },
      idempotencyKey: "miwu:handoff:" + this.config.profileId + ":" + stableBotKey(key)
    };
    await this.sendDurable(outbound, { kind: "handoff", sourceKey: key });
    this.rememberForwarded(key);
    log("bot_gateway_forward_sent", {
      key,
      reason: decision.reason,
      textLen: text.length,
      threadId: params.threadId || "",
      turnId: params.turnId || ""
    });
  }

  async sendReplyToEvent(event, text, key) {
    if (!text || !String(text).trim()) return;
    await this.ensureStarted();
    text = localizeBotReply(String(text), botLanguageForEvent(this.config.language, event));
    const conversationRef = conversationRefFromEvent(event) || this.config.conversationRef;
    if (!conversationRef) {
      throw new Error("No Bot Gateway conversationRef is available for inbound bot response.");
    }
    const chunks = splitBotMessage(String(text), this.config.messageChunkChars);
    for (let index = 0; index < chunks.length; index += 1) {
      const chunk = chunks[index];
      const outbound = this.outboundForEvent(event, conversationRef, botTextIntent(chunk), key + ":part:" + (index + 1));
      await this.sendDurable(outbound, { kind: "reply", sourceKey: key });
    }
  }

  async sendCardToEvent(event, card, fallbackText, key) {
    await this.ensureStarted();
    const conversationRef = conversationRefFromEvent(event) || this.config.conversationRef;
    if (!conversationRef) throw new Error("No Bot Gateway conversationRef is available for card response.");
    const language = botLanguageForEvent(this.config.language, event);
    const localizedFallback = localizeBotReply(fallbackText, language);
    const localizedCard = language === "zh-CN" ? localizeBotCard(card) : card;
    const outbound = this.outboundForEvent(event, conversationRef, { type: "card", card: localizedCard, fallbackText: localizedFallback }, key);
    await this.sendDurable(outbound, { kind: "card", sourceKey: key });
  }

  async sendMediaToEvent(event, media, caption, key) {
    if (!this.config.mediaEnabled) return;
    await this.ensureStarted();
    const conversationRef = conversationRefFromEvent(event) || this.config.conversationRef;
    if (!conversationRef) throw new Error("No Bot Gateway conversationRef is available for media response.");
    const fallbackText = caption || media.filename || media.url || "Attachment";
    const outbound = this.outboundForEvent(event, conversationRef, { type: "media", media, caption, fallbackText }, key);
    await this.sendDurable(outbound, { kind: "media", sourceKey: key });
  }

  async sendStreamToEvent(event, streamId, text, final, key) {
    if (!this.config.streamReplies || !text) return;
    await this.ensureStarted();
    const conversationRef = conversationRefFromEvent(event) || this.config.conversationRef;
    if (!conversationRef) return;
    const outbound = this.outboundForEvent(event, conversationRef, {
      type: "stream_text",
      streamId,
      text,
      final: Boolean(final),
      fallbackText: text
    }, key + ":" + (final ? "final" : stableBotKey(text.slice(-160))));
    await this.sendDurable(outbound, { kind: "stream", sourceKey: key });
  }

  outboundForEvent(event, conversationRef, intent, key) {
    return {
      tenantId: eventString(event, "tenantId") || this.config.tenantId || "miwu",
      integrationId: eventString(event, "integrationId") || this.config.integrationId,
      conversationRef,
      intent,
      idempotencyKey: stableBotKey(key)
    };
  }

  async sendDurable(outbound, metadata) {
    const id = outbound.idempotencyKey || stableBotKey(JSON.stringify(outbound));
    let entry = this.runtimeState.outbox.find((item) => item.id === id);
    if (!entry) {
      entry = { id, outbound, metadata, attempts: 0, createdAt: Date.now(), nextAttemptAt: 0 };
      this.runtimeState.outbox.push(entry);
      this.saveRuntimeState();
    }
    return this.deliverOutboxEntry(entry);
  }

  async deliverOutboxEntry(entry) {
    entry.attempts += 1;
    entry.lastAttemptAt = Date.now();
    this.saveRuntimeState();
    try {
      const response = await withTimeout(this.client.send(entry.outbound), this.config.requestTimeoutMs, "Bot Gateway request timed out: outbound.send");
      const result = response && response.result && typeof response.result === "object" ? response.result : response || {};
      this.runtimeState.outbox = this.runtimeState.outbox.filter((item) => item.id !== entry.id);
      this.runtimeState.deliveries.push({
        id: entry.id,
        kind: entry.metadata && entry.metadata.kind || "message",
        status: stringValue(result.status) || "sent",
        platformMessageId: stringValue(result.platformMessageId),
        deliveredAt: Date.now()
      });
      this.runtimeState.deliveries = this.runtimeState.deliveries.slice(-100);
      this.updateDiagnostics({ lastDeliveryAt: new Date().toISOString(), lastDeliveryStatus: stringValue(result.status) || "sent" }, false);
      this.saveRuntimeState();
      return response;
    } catch (error) {
      entry.lastError = formatError(error);
      entry.nextAttemptAt = Date.now() + Math.min(60_000, 1000 * 2 ** Math.min(entry.attempts, 6));
      this.updateDiagnostics({ lastError: entry.lastError, lastErrorAt: new Date().toISOString() }, false);
      this.saveRuntimeState();
      throw error;
    }
  }

  async flushOutbox() {
    if (this.flushingOutbox) return this.flushingOutbox;
    this.flushingOutbox = (async () => {
      const now = Date.now();
      for (const entry of this.runtimeState.outbox.slice()) {
        if (entry.nextAttemptAt && entry.nextAttemptAt > now) continue;
        try {
          await this.deliverOutboxEntry(entry);
        } catch {
          // Retain the entry for the next retry window.
        }
      }
    })().finally(() => { this.flushingOutbox = null; });
    return this.flushingOutbox;
  }

  resolveTenantId() {
    return eventString(this.latestEvent, "tenantId") || this.config.tenantId || "miwu";
  }

  resolveIntegrationId() {
    return eventString(this.latestEvent, "integrationId") || this.config.integrationId;
  }

  resolveConversationRef() {
    if (this.config.conversationRef) return this.config.conversationRef;
    const event = this.latestEvent;
    return conversationRefFromEvent(event);
  }

  async ensureStarted() {
    if (this.client) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.start().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async start() {
    const sdk = await loadBotGatewaySdk();
    const env = Object.assign({}, process.env, {
      BOT_GATEWAY_STATE_DIR: this.config.stateDir || path.join(CONFIG_DIR, "bot-gateway", safePathSegment(this.config.profileId)),
      CODEXL_HOME: CONFIG_DIR
    });
    const clientOptions = botGatewaySdkClientOptions(this.config, env, sdk);
    this.client = sdk.createBotGatewayClient(clientOptions);
    attachBotGatewayStdioErrorHandler(this.client);
    await withTimeout(this.client.health(), this.config.startupTimeoutMs, "Bot Gateway health check timed out.");
    this.updateDiagnostics({ state: "connected", connectedAt: new Date().toISOString(), lastError: "" });
    await this.ensureIntegration();
    await this.flushOutbox();
    await this.pollEvents();
    this.pollTimer = setInterval(() => {
      this.flushOutbox().catch((error) => this.logError("outbox_flush_failed", error));
      this.pollEvents().catch((error) => this.logError("poll_failed", error));
    }, Math.max(500, this.config.pollIntervalMs));
    log("bot_gateway_started", { platform: this.config.platform, sdkTransport: clientOptions.transport, command: clientOptions.command || "sdk-bundled" });
  }

  async ensureIntegration() {
    if (!this.config.integrationId) return;
    if (this.config.createIntegration && this.config.authType !== "qr_login") {
      await botGatewayClientRequest(this.client, "integrations.create", {
        id: this.config.integrationId,
        tenantId: this.config.tenantId,
        platform: this.config.platform,
        authType: this.config.authType,
        credentials: this.config.credentials,
        config: this.config.integrationConfig
      }, this.config.requestTimeoutMs);
    }
    if (this.config.autoStartIntegration) {
      await botGatewayClientRequest(this.client, "integrations.start", {
        integrationId: this.config.integrationId
      }, this.config.requestTimeoutMs).catch((error) => {
        log("bot_gateway_integration_start_skip", { error: formatError(error) });
      });
    }
  }

  async pollEvents() {
    if (!this.client) return;
    if (this.pollingEvents) return;
    this.pollingEvents = true;
    try {
      const result = await withTimeout(this.client.events(20), this.config.requestTimeoutMs, "Bot Gateway request timed out: events.list");
      const events = Array.isArray(result && result.events) ? result.events : [];
      for (const queued of events) {
        const event = queued && queued.event && typeof queued.event === "object" ? queued.event : null;
        if (!event || !this.matchesEvent(event)) continue;
        if (event.actor && event.actor.isBot === true) continue;
        this.latestEvent = event;
        this.updateDiagnostics({ lastEventAt: new Date().toISOString(), lastEventType: eventString(event, "type") }, false);
        const eventId = eventIdFromQueued(queued, event);
        if (this.inboundHandler) {
          await this.dispatchInboundEvent(queued, event, eventId);
        } else {
          await this.ackEvent(eventId);
        }
      }
    } finally {
      this.pollingEvents = false;
    }
  }

  async dispatchInboundEvent(queued, event, eventId) {
    const key = eventId || botEventDedupeKey(event);
    if (this.inboundEvents.has(key)) {
      await this.ackEvent(eventId);
      return;
    }
    this.inboundEvents.add(key);
    try {
      await this.inboundHandler(event, queued, eventId || key, this);
      this.rememberProcessedEvent(key);
      await this.ackEvent(eventId);
    } catch (error) {
      this.inboundEvents.delete(key);
      throw error;
    }
  }

  async ackEvent(eventId) {
    if (!this.config.acknowledgeEvents || !eventId) return;
    await withTimeout(this.client.ackEvent(eventId), this.config.requestTimeoutMs, "Bot Gateway request timed out: events.ack").catch((error) => {
      log("bot_gateway_ack_failed", { eventId, error: formatError(error) });
    });
  }

  matchesEvent(event) {
    if (this.config.integrationId && event.integrationId !== this.config.integrationId) return false;
    if (this.config.platform && this.config.platform !== "none" && event.platform !== this.config.platform) return false;
    if (this.config.tenantId && event.tenantId !== this.config.tenantId) return false;
    return true;
  }

  rememberProcessedEvent(key) {
    this.runtimeState.processedEvents[key] = Date.now();
    pruneTimestampRecord(this.runtimeState.processedEvents, 2000, 7 * 24 * 60 * 60 * 1000);
    this.saveRuntimeState();
  }

  rememberForwarded(key) {
    this.runtimeState.forwarded[key] = Date.now();
    pruneTimestampRecord(this.runtimeState.forwarded, 1000, 24 * 60 * 60 * 1000);
    this.forwarded = new Set(Object.keys(this.runtimeState.forwarded));
    this.saveRuntimeState();
  }

  diagnostics() {
    return {
      ...this.runtimeState.diagnostics,
      outboxCount: this.runtimeState.outbox.length,
      recentDeliveries: this.runtimeState.deliveries.slice(-10),
      processedEventCount: Object.keys(this.runtimeState.processedEvents).length,
      platform: this.config.platform,
      integrationId: this.config.integrationId
    };
  }

  updateDiagnostics(patch, save = true) {
    this.runtimeState.diagnostics = { ...this.runtimeState.diagnostics, ...patch, updatedAt: new Date().toISOString() };
    if (save) this.saveRuntimeState();
  }

  saveRuntimeState() {
    writeJsonAtomic(botRuntimeStatePath(this.config), this.runtimeState);
  }

  logError(event, error) {
    this.updateDiagnostics({ lastError: formatError(error), lastErrorAt: new Date().toISOString(), lastErrorEvent: event });
    log("bot_gateway_" + event, { error: formatError(error) });
  }
}

let BOT_GATEWAY_SDK_PROMISE = null;

async function loadBotGatewaySdk() {
  if (!BOT_GATEWAY_SDK_PROMISE) {
    BOT_GATEWAY_SDK_PROMISE = importBotGatewaySdk();
  }
  return BOT_GATEWAY_SDK_PROMISE;
}

async function importBotGatewaySdk() {
  const candidates = [];
  const configured = nonEmptyEnv("MIWU_BOT_GATEWAY_SDK_MODULE");
  if (configured) {
    candidates.push(configured);
  }
  const bundled = bundledBotGatewaySdkModule();
  if (bundled) {
    candidates.push(bundled);
  }
  candidates.push("@the-next-ai/bot-gateway-sdk");
  const errors = [];
  for (const candidate of candidates) {
    try {
      const sdk = await import(botGatewaySdkImportSpecifier(candidate));
      if (sdk && typeof sdk.createBotGatewayClient === "function") {
        return sdk;
      }
      errors.push(candidate + ": missing createBotGatewayClient export");
    } catch (error) {
      errors.push(candidate + ": " + formatError(error));
    }
  }
  throw new Error("Unable to load @the-next-ai/bot-gateway-sdk. " + errors.join("; "));
}

function bundledBotGatewaySdkModule() {
  const resourcesPath = process["resourcesPath"];
  const candidates = [
    path.join(__dirname, "bot-gateway-sdk", "dist", "index.js"),
    ...(resourcesPath
      ? [
          path.join(resourcesPath, "app.asar", "dist", "main", "bot-gateway-sdk", "dist", "index.js"),
          path.join(resourcesPath, "app", "dist", "main", "bot-gateway-sdk", "dist", "index.js")
        ]
      : [])
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || "";
}

function botGatewaySdkImportSpecifier(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "@the-next-ai/bot-gateway-sdk";
  if (path.isAbsolute(trimmed)) return pathToFileURL(trimmed).href;
  if (path.win32.isAbsolute(trimmed)) return pathToFileURL(trimmed, { windows: true }).href;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  return trimmed;
}

function botGatewaySdkClientOptions(config, env, sdk) {
  const command = resolveBotGatewayCommand(config) || resolveBundledBotGatewayCommand(sdk);
  const commandOptions = Object.assign({}, command || {});
  const electronRunAsNode = Boolean(commandOptions.electronRunAsNode);
  delete commandOptions.electronRunAsNode;
  return {
    transport: "stdio",
    ...commandOptions,
    env: electronRunAsNode ? { ...env, ELECTRON_RUN_AS_NODE: "1" } : env
  };
}

function resolveBotGatewayCommand(config) {
  if (config.command) {
    return {
      command: expandHome(config.command),
      args: config.args,
      cwd: config.cwd || process.cwd()
    };
  }
  return undefined;
}

function resolveBundledBotGatewayCommand(sdk) {
  if (!sdk || typeof sdk.bundledStdioPath !== "function") {
    return undefined;
  }
  const bundledPath = sdk.bundledStdioPath();
  const runnerPath = materializeBotGatewayStdioRunnerPath(bundledPath);
  return {
    command: process.execPath,
    args: [runnerPath],
    cwd: path.dirname(runnerPath),
    electronRunAsNode: Boolean(process.versions && process.versions.electron)
  };
}

function materializeBotGatewayStdioRunnerPath(sourcePath) {
  const source = fs.readFileSync(sourcePath, "utf8");
  const normalized = normalizeDuplicateShebangs(source);
  const targetDir = path.join(CONFIG_DIR, "bot-gateway", "runners");
  const targetPath = path.join(targetDir, "bot-gateway-stdio.mjs");
  fs.mkdirSync(targetDir, { recursive: true });
  if (!fs.existsSync(targetPath) || fs.readFileSync(targetPath, "utf8") !== normalized) {
    fs.writeFileSync(targetPath, normalized);
  }
  return targetPath;
}

function normalizeDuplicateShebangs(source) {
  const lines = source.split("\n");
  if (!lines[0] || !lines[0].startsWith("#!")) {
    return source;
  }
  let index = 1;
  while (lines[index] && lines[index].startsWith("#!")) {
    index += 1;
  }
  return [lines[0], ...lines.slice(index)].join("\n");
}

function attachBotGatewayStdioErrorHandler(client) {
  const attach = () => {
    const child = client && client.child;
    if (!child || typeof child.once !== "function") return;
    const listenerCount = typeof child.listenerCount === "function" ? child.listenerCount("error") : 0;
    if (listenerCount > 0) return;
    child.once("error", (error) => {
      const pending = client && client.pending instanceof Map ? client.pending : null;
      if (!pending) return;
      for (const request of pending.values()) {
        if (request && typeof request.reject === "function") request.reject(error);
      }
      pending.clear();
    });
  };
  if (!client || typeof client.request !== "function") {
    return;
  }
  const originalRequest = client.request.bind(client);
  client.request = (method, params) => {
    try {
      return originalRequest(method, params);
    } finally {
      attach();
    }
  };
  attach();
}

function botGatewayClientRequest(client, method, params, timeoutMs) {
  if (!client || typeof client.request !== "function") {
    return Promise.reject(new Error("Bot Gateway SDK client does not expose request()."));
  }
  return withTimeout(client.request(method, params), timeoutMs, "Bot Gateway request timed out: " + method);
}

async function closeBotGatewayClient(client) {
  if (!client || typeof client !== "object") return;
  for (const method of ["close", "dispose", "stop"]) {
    if (typeof client[method] !== "function") continue;
    try {
      await Promise.resolve(client[method]());
    } catch (error) {
      log("bot_gateway_client_close_failed", { method, error: formatError(error) });
    }
    return;
  }
}

function evaluateHandoffPresence(config) {
  if (!config.enabled) {
    return { away: false, reasons: [], evidence: ["handoff disabled"] };
  }
  const reasons = [];
  const evidence = [];
  if (config.screenLock) {
    const locked = detectScreenLocked();
    if (locked !== true) {
      return { away: false, reasons, evidence: [locked === false ? "screen unlocked" : "screen lock unknown"] };
    }
    reasons.push("screen locked");
  }
  if (config.userIdle) {
    const seconds = detectUserIdleSeconds();
    if (!Number.isFinite(seconds)) {
      evidence.push("idle time unknown");
    } else if (seconds >= config.idleSeconds) {
      reasons.push("idle for " + seconds + "s");
    } else {
      return { away: false, reasons, evidence: ["idle for " + seconds + "s"] };
    }
  }
  if (config.phoneWifiTargets.length || config.phoneBluetoothTargets.length) {
    evidence.push("phone target checks are configured but not available in miwu middleware");
  }
  return { away: reasons.length > 0, reasons, evidence };
}

function detectScreenLocked() {
  if (process.platform !== "darwin") return null;
  const output = commandOutput("/usr/sbin/ioreg", ["-r", "-k", "CGSSessionScreenIsLocked"]) || commandOutput("/usr/sbin/ioreg", ["-n", "Root", "-d1"]);
  if (!output) return null;
  for (const line of output.split(/\r?\n/g)) {
    if (!line.includes("CGSSessionScreenIsLocked") && !line.includes("IOConsoleLocked")) continue;
    const lower = line.toLowerCase();
    if (lower.includes("yes") || lower.includes("true") || lower.includes("= 1")) return true;
    if (lower.includes("no") || lower.includes("false") || lower.includes("= 0")) return false;
  }
  return false;
}

function detectUserIdleSeconds() {
  if (process.platform !== "darwin") return null;
  const output = commandOutput("/usr/sbin/ioreg", ["-c", "IOHIDSystem"]);
  if (!output) return null;
  for (const line of output.split(/\r?\n/g)) {
    if (!line.includes("HIDIdleTime")) continue;
    const raw = String(line.split("=")[1] || "").trim();
    const digits = raw.match(/^\d+/);
    if (!digits) return null;
    return Math.floor(Number(digits[0]) / 1000000000);
  }
  return null;
}

function commandOutput(command, args) {
  try {
    const result = childProcess.spawnSync(command, args, { encoding: "utf8", timeout: 2000 });
    return result.status === 0 ? result.stdout : "";
  } catch {
    return "";
  }
}`;
