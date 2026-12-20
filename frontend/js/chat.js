(() => {
  if (!Api.isLoggedIn()) {
    window.location.href = "index.html";
    return;
  }

  const WELCOME_KEY = "rag_welcomed";
  const $ = (sel) => document.querySelector(sel);

  const el = {
    welcome: $("#welcome"), welcomeName: $("#welcome-name"), getStarted: $("#get-started"),
    app: $("#app"), sidebar: $("#sidebar"), menuBtn: $("#menu-btn"), sidebarToggle: $("#sidebar-toggle"),
    list: $("#conversation-list"), newChat: $("#new-chat"), title: $("#chat-title"),
    messages: $("#messages"), form: $("#chat-form"), input: $("#chat-input"), sendBtn: $("#send-btn"),
    username: $("#username"), userAvatar: $("#user-avatar"), signout: $("#signout"),
    uploadBtn: $("#upload-btn"), modal: $("#upload-modal"), uploadClose: $("#upload-close"),
    fileInput: $("#file-input"), uploadSubmit: $("#upload-submit"), uploadStatus: $("#upload-status"),
    docList: $("#document-list"), toast: $("#toast"),
  };

  const state = { conversationId: null, sending: false };

  // ------------------------------------------------------------------
  // Safe mini-Markdown renderer (escape first, then add a few tags)
  // ------------------------------------------------------------------
  function escapeHtml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function inlineMd(text) {
    let out = escapeHtml(text);
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return out;
  }
  function renderCode(part) {
    const nl = part.indexOf("\n");
    const code = nl >= 0 && /^[\w+-]*$/.test(part.slice(0, nl).trim()) ? part.slice(nl + 1) : part;
    return `<pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>`;
  }
  function renderBlocks(text) {
    const html = [];
    let list = null;
    let para = [];
    const flushPara = () => {
      if (para.length) { html.push(`<p>${para.map(inlineMd).join("<br>")}</p>`); para = []; }
    };
    const flushList = () => {
      if (list) {
        html.push(`<${list.tag}>${list.items.map((i) => `<li>${inlineMd(i)}</li>`).join("")}</${list.tag}>`);
        list = null;
      }
    };
    for (const raw of text.split("\n")) {
      const line = raw.trimEnd();
      let m;
      if (!line.trim()) { flushPara(); flushList(); continue; }
      if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
        flushPara();
        if (!list || list.tag !== "ul") { flushList(); list = { tag: "ul", items: [] }; }
        list.items.push(m[1]);
      } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
        flushPara();
        if (!list || list.tag !== "ol") { flushList(); list = { tag: "ol", items: [] }; }
        list.items.push(m[1]);
      } else if ((m = line.match(/^(#{1,4})\s+(.*)$/))) {
        flushPara(); flushList();
        const level = Math.min(m[1].length + 2, 6);
        html.push(`<h${level}>${inlineMd(m[2])}</h${level}>`);
      } else {
        flushList();
        para.push(line);
      }
    }
    flushPara(); flushList();
    return html.join("");
  }
  function renderMarkdown(src) {
    return src.split("```").map((part, i) => (i % 2 === 1 ? renderCode(part) : renderBlocks(part))).join("");
  }

  // ------------------------------------------------------------------
  // UI helpers
  // ------------------------------------------------------------------
  function toast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.toast.hidden = true; }, 4000);
  }

  const SOURCE_LABELS = {
    search: "Wikipedia",
    documents: "Your documents",
    general_knowledge: "General knowledge",
    none: "No reliable source",
  };

  let robotInstance = 0;
  function robotSvgMarkup() {
    const id = `companion-${++robotInstance}`;
    return `<svg class="robot-art" viewBox="0 0 200 220" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="${id}-shell" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#fff"/><stop offset=".55" stop-color="#e5e9f1"/><stop offset="1" stop-color="#b8bfcc"/></linearGradient>
        <linearGradient id="${id}-body" x1=".2" y1="0" x2=".75" y2="1"><stop stop-color="#fff"/><stop offset=".62" stop-color="#e5e9f1"/><stop offset="1" stop-color="#b9bfca"/></linearGradient>
        <linearGradient id="${id}-arm" x1="0" y1="0" x2="1" y2=".2"><stop stop-color="#fff"/><stop offset=".6" stop-color="#dce1eb"/><stop offset="1" stop-color="#b7bfcd"/></linearGradient>
        <linearGradient id="${id}-screen" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#142d3a"/><stop offset="1" stop-color="#071822"/></linearGradient>
        <linearGradient id="${id}-eye" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#8cf6ff"/><stop offset="1" stop-color="#36d4e7"/></linearGradient>
        <radialGradient id="${id}-shadow"><stop stop-color="#111827" stop-opacity=".22"/><stop offset="1" stop-color="#111827" stop-opacity="0"/></radialGradient>
      </defs>
      <ellipse cx="100" cy="211" rx="38" ry="6" fill="url(#${id}-shadow)"/>
      <rect x="78" y="17" width="44" height="14" rx="8" fill="url(#${id}-shell)"/>
      <path d="M100 17V9" stroke="#c6cddd" stroke-width="3" stroke-linecap="round"/><circle cx="100" cy="7" r="4" fill="#aaa1fa"/>
      <g class="robot-svg-arm robot-svg-arm-left"><path d="M49 137C35 137 27 146 21 162L8 193C4 204 13 212 23 207C34 202 44 177 55 158Z" fill="url(#${id}-arm)"/><path d="M46 145C33 150 26 174 18 193" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="3" stroke-linecap="round"/></g>
      <g class="robot-svg-arm robot-svg-arm-right"><path d="M151 137C165 137 173 146 179 162L192 193C196 204 187 212 177 207C166 202 156 177 145 158Z" fill="url(#${id}-arm)"/><path d="M154 145C167 150 174 174 182 193" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="3" stroke-linecap="round"/></g>
      <path d="M48 143C48 128 62 121 78 120H122C138 121 152 128 152 143L167 168C176 184 164 199 151 207C137 216 119 219 100 219S63 216 49 207C36 199 24 184 33 168Z" fill="url(#${id}-body)"/>
      <path d="M51 153C67 162 133 162 149 153" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="4"/>
      <path d="M50 184Q100 202 150 184" fill="none" stroke="#aab2c0" stroke-opacity=".75" stroke-width="2"/>
      <rect x="79" y="112" width="42" height="31" rx="14" fill="url(#${id}-shell)"/>
      <g class="robot-svg-head">
        <rect x="17" y="61" width="24" height="47" rx="12" fill="url(#${id}-shell)"/><rect x="159" y="61" width="24" height="47" rx="12" fill="url(#${id}-shell)"/>
        <rect x="29" y="29" width="142" height="102" rx="41" fill="url(#${id}-shell)"/>
        <rect x="32" y="32" width="136" height="96" rx="38" fill="none" stroke="#fff" stroke-opacity=".65" stroke-width="2"/>
        <path d="M47 48Q60 35 79 38" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="6" stroke-linecap="round"/>
        <rect x="43" y="43" width="114" height="76" rx="30" fill="url(#${id}-screen)" stroke="#293b47" stroke-width="2"/>
        <g class="robot-svg-face">
          <path class="robot-eye" d="M67 82A12 12 0 0 1 91 82Q91 88 85 88H73Q67 88 67 82Z" fill="url(#${id}-eye)"/>
          <path class="robot-eye" d="M109 82A12 12 0 0 1 133 82Q133 88 127 88H115Q109 88 109 82Z" fill="url(#${id}-eye)"/>
          <path d="M91 98Q100 108 109 98V101Q100 112 91 101Z" fill="url(#${id}-eye)"/>
        </g>
      </g>
    </svg>`;
  }

  function buildSourceFooter(source, citations) {
    const footer = document.createElement("div");
    footer.className = `source-footer source-${source}`;
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = `Source: ${SOURCE_LABELS[source] || source}`;
    footer.append(badge);

    citations.forEach((c) => {
      const item = document.createElement(c.url && /^https?:\/\//.test(c.url) ? "a" : "span");
      item.className = "citation";
      item.textContent = c.page ? `${c.title} (p. ${c.page})` : c.title;
      if (item.tagName === "A") {
        item.href = c.url;
        item.target = "_blank";
        item.rel = "noopener noreferrer";
      }
      footer.append(item);
    });
    return footer;
  }

  function scrollToBottom() {
    el.messages.scrollTop = el.messages.scrollHeight;
  }

  function showEmptyState() {
    el.messages.innerHTML = "";
    const empty = document.createElement("div");
    empty.className = "empty-state chat-empty-state";
    empty.append(createBotAvatar("robot-chat-hero"));
    const greeting = document.createElement("h2");
    const username = el.username.textContent.trim();
    greeting.textContent = `Hello, ${username && username !== "…" ? username : "there"}`;
    const prompt = document.createElement("p");
    prompt.textContent = "I’m here when you’re ready. What would you like to explore?";
    const starters = document.createElement("div");
    starters.className = "welcome-actions";
    [
      ["Brainstorm", "Explore ideas and possibilities.", "Help me brainstorm ideas for a project."],
      ["Write code", "Build or debug something.", "Help me write code for a small project."],
      ["Research", "Understand a topic clearly.", "Explain a topic and summarize the key points."],
      ["Design", "Shape a product or experience.", "Help me plan a clean, useful design."],
    ].forEach(([title, detail, promptText]) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "starter-card";
      const heading = document.createElement("strong");
      heading.textContent = title;
      const description = document.createElement("span");
      description.textContent = detail;
      card.append(heading, description);
      card.addEventListener("click", () => {
        el.input.value = promptText;
        el.input.dispatchEvent(new Event("input", { bubbles: true }));
        el.input.focus();
      });
      starters.append(card);
    });
    empty.append(greeting, prompt, starters);
    el.messages.append(empty);
  }

  function appendMessage(role, content, meta = {}) {
    el.messages.querySelector(".empty-state")?.remove();
    const wrap = document.createElement("div");
    wrap.className = `message ${role}`;
    if (role === "bot") wrap.append(createBotAvatar());
    const label = document.createElement("div");
    label.className = "message-label";
    label.textContent = role === "user" ? "You:" : "NeuroBot:";
    const body = document.createElement("div");
    body.className = "message-body";
    if (role === "user") body.textContent = content;
    else body.innerHTML = renderMarkdown(content);
    wrap.append(label, body);
    if (role === "bot" && meta.source === "interrupted") {
      const status = document.createElement("p");
      status.className = "muted";
      status.textContent = "Response interrupted.";
      wrap.append(status);
    } else if (role === "bot" && meta.source) wrap.append(buildSourceFooter(meta.source, meta.citations || []));
    el.messages.append(wrap);
    scrollToBottom();
    return wrap;
  }

  function appendTyping() {
    const wrap = document.createElement("div");
    wrap.className = "message bot";
    wrap.append(createBotAvatar());
    wrap.insertAdjacentHTML("beforeend", '<div class="message-label">NeuroBot:</div><div class="message-body"><span class="typing"><i></i><i></i><i></i></span></div>');
    el.messages.append(wrap);
    scrollToBottom();
    return wrap;
  }

  function createStreamingMessage() {
    el.messages.querySelector(".empty-state")?.remove();
    const wrap = document.createElement("div");
    wrap.className = "message bot";
    wrap.append(createBotAvatar());
    const label = document.createElement("div");
    label.className = "message-label";
    label.textContent = "NeuroBot:";
    const body = document.createElement("div");
    body.className = "message-body streaming";
    wrap.append(label, body);
    el.messages.append(wrap);
    scrollToBottom();
    return { wrap, body };
  }

  function createBotAvatar(sizeClass = "robot-small") {
    const avatar = document.createElement("div");
    avatar.className = `robot-avatar ${sizeClass}`;
    avatar.setAttribute("aria-hidden", "true");
    mountBotAvatar(avatar);
    return avatar;
  }

  function mountBotAvatar(avatar) {
    avatar.innerHTML = robotSvgMarkup();
    if (!avatar.isConnected) {
      requestAnimationFrame(() => {
        if (!avatar.isConnected) return;
        if (window.Bot3D?.mount?.(avatar)) return;
        prepareBotAvatar(avatar);
      });
      return;
    }
    if (window.Bot3D?.mount?.(avatar)) return;
    prepareBotAvatar(avatar);
  }

  function prepareBotAvatar(avatar) {
    avatar.querySelectorAll(".robot-eye").forEach((eye) => {
      eye.style.animationDelay = `${-Math.random() * 4.8}s`;
    });
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    avatar.addEventListener("pointermove", (event) => {
      const rect = avatar.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      avatar.style.setProperty("--look-x", `${Math.max(-2, Math.min(2, x * 4))}px`);
      avatar.style.setProperty("--look-y", `${Math.max(-2, Math.min(2, y * 4))}px`);
    });
    avatar.addEventListener("pointerleave", () => {
      avatar.style.removeProperty("--look-x");
      avatar.style.removeProperty("--look-y");
    });
  }

  function setComposerDisabled(disabled) {
    el.input.disabled = disabled;
    el.sendBtn.disabled = disabled;
  }

  // ------------------------------------------------------------------
  // Conversations
  // ------------------------------------------------------------------
  async function loadConversations() {
    const conversations = await Api.listConversations();
    el.list.innerHTML = "";
    conversations.forEach((c) => {
      const li = document.createElement("li");
      li.className = "conversation-item" + (c.id === state.conversationId ? " active" : "");

      const open = document.createElement("button");
      open.className = "conversation-title";
      open.textContent = c.title;
      open.title = c.title;
      open.addEventListener("click", () => openConversation(c.id, c.title));

      const del = document.createElement("button");
      del.className = "conversation-delete";
      del.textContent = "✕";
      del.title = "Delete conversation";
      del.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!confirm("Delete this conversation?")) return;
        try {
          await Api.deleteConversation(c.id);
          if (state.conversationId === c.id) newChat();
          await loadConversations();
        } catch (err) { toast(err.message); }
      });

      li.append(open, del);
      el.list.append(li);
    });
  }

  async function openConversation(id, title) {
    try {
      const messages = await Api.getMessages(id);
      state.conversationId = id;
      el.title.textContent = title;
      el.messages.innerHTML = "";
      messages.forEach((m) =>
        appendMessage(m.role === "user" ? "user" : "bot", m.content, { source: m.source, citations: m.citations })
      );
      await loadConversations();
      el.sidebar.classList.remove("open");
    } catch (err) { toast(err.message); }
  }

  function newChat() {
    state.conversationId = null;
    el.title.textContent = "New chat";
    showEmptyState();
    el.sidebar.classList.remove("open");
    el.input.focus();
    el.list.querySelectorAll(".active").forEach((n) => n.classList.remove("active"));
  }

  // ------------------------------------------------------------------
  // Sending
  // ------------------------------------------------------------------
  async function sendMessage(question) {
    if (state.sending) return;
    state.sending = true;
    setComposerDisabled(true);
    appendMessage("user", question);
    const typing = appendTyping();
    let streamedText = "";
    let streamedMessage = null;
    try {
      const res = await Api.askBotStream(question, state.conversationId, (token) => {
        if (!streamedMessage) {
          typing.remove();
          streamedMessage = createStreamingMessage();
        }
        streamedText += token;
        streamedMessage.body.textContent = streamedText;
        scrollToBottom();
      }, (start) => {
        state.conversationId = start.conversation_id;
        el.title.textContent = start.conversation_title;
      });
      typing.remove();
      if (!streamedMessage) streamedMessage = createStreamingMessage();
      streamedMessage.body.classList.remove("streaming");
      streamedMessage.body.innerHTML = renderMarkdown(res.answer);
      if (res.source) streamedMessage.wrap.append(buildSourceFooter(res.source, res.citations || []));
      scrollToBottom();
      state.conversationId = res.conversation_id;
      el.title.textContent = res.conversation_title;
      await loadConversations().catch((err) => toast(err.message));
    } catch (err) {
      typing.remove();
      if (streamedMessage) {
        streamedMessage.body.classList.remove("streaming");
        streamedMessage.body.innerHTML = renderMarkdown(streamedText
          ? `${streamedText}\n\nSorry, the response was interrupted: ${err.message}`
          : `Sorry, something went wrong: ${err.message}`);
      } else {
        appendMessage("bot", `Sorry, something went wrong: ${err.message}`);
      }
      await loadConversations().catch(() => {});
    } finally {
      state.sending = false;
      setComposerDisabled(false);
      el.input.focus();
    }
  }

  el.form.addEventListener("submit", (e) => {
    e.preventDefault();
    const question = el.input.value.trim();
    if (!question) return;
    el.input.value = "";
    autoGrow();
    sendMessage(question);
  });
  el.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); el.form.requestSubmit(); }
  });
  function autoGrow() {
    el.input.style.height = "auto";
    el.input.style.height = Math.min(el.input.scrollHeight, 180) + "px";
  }
  el.input.addEventListener("input", autoGrow);

  // ------------------------------------------------------------------
  // Upload modal
  // ------------------------------------------------------------------
  async function refreshDocuments() {
    try {
      const docs = await Api.listDocuments();
      el.docList.innerHTML = "";
      if (!docs.length) {
        const li = document.createElement("li");
        li.className = "muted";
        li.textContent = "No documents yet.";
        el.docList.append(li);
      }
      docs.forEach((d) => {
        const li = document.createElement("li");
        li.textContent = `${d.filename} (${d.chunk_count} chunks)`;
        el.docList.append(li);
      });
    } catch (err) { toast(err.message); }
  }

  function setUploadStatus(text, kind = "") {
    el.uploadStatus.textContent = text;
    el.uploadStatus.className = `form-message ${kind}`;
  }

  el.uploadBtn.addEventListener("click", () => {
    el.modal.hidden = false;
    setUploadStatus("");
    refreshDocuments();
  });
  el.uploadClose.addEventListener("click", () => { el.modal.hidden = true; });
  el.modal.addEventListener("click", (e) => { if (e.target === el.modal) el.modal.hidden = true; });

  el.uploadSubmit.addEventListener("click", async () => {
    if (!el.fileInput.files.length) { setUploadStatus("Choose at least one file.", "error"); return; }
    el.uploadSubmit.disabled = true;
    setUploadStatus("Uploading and indexing… the first upload can take a while (model warm-up).");
    try {
      const res = await Api.uploadDocuments(el.fileInput.files);
      const parts = [];
      if (res.uploaded.length) parts.push(`Indexed ${res.uploaded.length} file(s).`);
      res.failed.forEach((f) => parts.push(`${f.filename}: ${f.error}`));
      setUploadStatus(parts.join(" "), res.failed.length ? "error" : "success");
      el.fileInput.value = "";
      refreshDocuments();
    } catch (err) {
      setUploadStatus(err.message, "error");
    } finally {
      el.uploadSubmit.disabled = false;
    }
  });

  // ------------------------------------------------------------------
  // Shell: welcome, sign out, mobile menu
  // ------------------------------------------------------------------
  function enterChat() {
    el.welcome.hidden = true;
    el.app.hidden = false;
    sessionStorage.setItem(WELCOME_KEY, "1");
    if (!el.messages.children.length) showEmptyState();
    el.input.focus();
  }
  el.getStarted.addEventListener("click", enterChat);

  el.signout.addEventListener("click", async () => {
    await Api.logout();
    sessionStorage.removeItem(WELCOME_KEY);
    window.location.href = "index.html";
  });
  el.newChat.addEventListener("click", newChat);
  function toggleSidebar() {
    if (window.matchMedia("(max-width: 760px)").matches) {
      el.sidebar.classList.toggle("open");
      const expanded = el.sidebar.classList.contains("open");
      el.menuBtn.setAttribute("aria-expanded", String(expanded));
      el.sidebarToggle.setAttribute("aria-expanded", String(expanded));
      el.sidebarToggle.setAttribute("aria-label", expanded ? "Close sidebar" : "Open sidebar");
    } else {
      const collapsed = el.app.classList.toggle("sidebar-collapsed");
      el.menuBtn.setAttribute("aria-expanded", String(!collapsed));
      el.sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
      el.sidebarToggle.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    }
  }
  el.menuBtn.addEventListener("click", toggleSidebar);
  el.sidebarToggle.addEventListener("click", toggleSidebar);
  document.addEventListener("click", (event) => {
    if (window.matchMedia("(max-width: 760px)").matches && el.sidebar.classList.contains("open")
      && !el.sidebar.contains(event.target) && !el.menuBtn.contains(event.target)) {
      el.sidebar.classList.remove("open");
      el.menuBtn.setAttribute("aria-expanded", "false");
      el.sidebarToggle.setAttribute("aria-expanded", "false");
      el.sidebarToggle.setAttribute("aria-label", "Open sidebar");
    }
  });

  async function init() {
    try {
      const me = await Api.me();
      el.username.textContent = me.username;
      el.userAvatar.textContent = me.username.trim().slice(0, 2).toUpperCase();
      el.welcomeName.textContent = `, ${me.username}`;
      await loadConversations();
    } catch (err) {
      toast(err.message);
    }
    if (sessionStorage.getItem(WELCOME_KEY)) enterChat();
  }
  document.querySelectorAll(".robot-avatar").forEach((avatar) => {
    mountBotAvatar(avatar);
  });
  init();
})();
