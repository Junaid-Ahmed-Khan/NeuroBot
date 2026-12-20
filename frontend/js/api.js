/* Thin API client with automatic access-token refresh (single-flight). */
(() => {
  const API_BASE = window.API_BASE || (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1" ? "http://localhost:8000" : "https://neuro-bot-lyart.vercel.app");
  const ACCESS_KEY = "rag_access_token";
  const REFRESH_KEY = "rag_refresh_token";

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }

  const tokens = {
    get access() { return localStorage.getItem(ACCESS_KEY); },
    get refresh() { return localStorage.getItem(REFRESH_KEY); },
    set(pair) {
      localStorage.setItem(ACCESS_KEY, pair.access_token);
      localStorage.setItem(REFRESH_KEY, pair.refresh_token);
    },
    clear() {
      localStorage.removeItem(ACCESS_KEY);
      localStorage.removeItem(REFRESH_KEY);
    },
  };

  function formatError(data, status) {
    if (data && typeof data.detail === "string") return data.detail;
    if (data && Array.isArray(data.detail)) {
      return data.detail
        .map((e) => (e.msg || "Invalid value").replace(/^Value error,\s*/i, ""))
        .join(". ");
    }
    return `Request failed (${status})`;
  }

  async function rawRequest(path, { method = "GET", body, formData, auth = true } = {}) {
    const headers = {};
    let payload;
    if (formData) {
      payload = formData;
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    if (auth && tokens.access) headers.Authorization = `Bearer ${tokens.access}`;
    try {
      return await fetch(API_BASE + path, { method, headers, body: payload });
    } catch {
      throw new ApiError("Cannot reach the server. Is the backend running?", 0);
    }
  }

  let refreshPromise = null;
  function refreshTokens() {
    if (!tokens.refresh) return Promise.resolve(false);
    if (!refreshPromise) {
      refreshPromise = (async () => {
        try {
          const res = await rawRequest("/auth/refresh", {
            method: "POST",
            body: { refresh_token: tokens.refresh },
            auth: false,
          });
          if (!res.ok) return false;
          tokens.set(await res.json());
          return true;
        } catch {
          return false;
        }
      })().finally(() => { refreshPromise = null; });
    }
    return refreshPromise;
  }

  async function request(path, options = {}) {
    let res = await rawRequest(path, options);
    if (res.status === 401 && options.auth !== false) {
      if (await refreshTokens()) {
        res = await rawRequest(path, options);
      } else {
        tokens.clear();
        window.location.href = "index.html";
        throw new ApiError("Session expired. Please sign in again.", 401);
      }
    }
    if (res.status === 204) return null;
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) throw new ApiError(formatError(data, res.status), res.status);
    return data;
  }

  async function streamRequest(path, body, onToken, onStart) {
    const options = { method: "POST", body };
    let res = await rawRequest(path, options);
    if (res.status === 401) {
      if (await refreshTokens()) {
        res = await rawRequest(path, options);
      } else {
        tokens.clear();
        window.location.href = "index.html";
        throw new ApiError("Session expired. Please sign in again.", 401);
      }
    }
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch { /* empty response */ }
      throw new ApiError(formatError(data, res.status), res.status);
    }
    if (!res.body?.getReader) throw new ApiError("This browser does not support streamed responses.", 0);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let completed = null;
    const consumeLine = (line) => {
      if (!line.trim()) return;
      let event;
      try { event = JSON.parse(line); }
      catch { throw new ApiError("The server sent an invalid stream response.", res.status); }
      if (event.type === "start") onStart?.(event);
      else if (event.type === "token") onToken?.(event.content || "");
      else if (event.type === "done") completed = event;
      else if (event.type === "error") throw new ApiError(event.detail || "The assistant stream failed.", 502);
    };
    try {
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        const lines = buffer.split("\n");
        buffer = lines.pop();
        lines.forEach(consumeLine);
        if (done) break;
      }
      if (buffer.trim()) consumeLine(buffer);
    } finally {
      reader.releaseLock();
    }
    if (!completed) throw new ApiError("The assistant stream ended before completing.", 502);
    return completed;
  }

  window.Api = {
    ApiError,
    isLoggedIn: () => Boolean(tokens.access && tokens.refresh),

    signup: (data) => request("/auth/signup", { method: "POST", body: data, auth: false }),
    async login(email, password) {
      const pair = await request("/auth/login", { method: "POST", body: { email, password }, auth: false });
      tokens.set(pair);
      return pair;
    },
    async logout() {
      const refresh = tokens.refresh;
      try {
        if (refresh) await request("/auth/logout", { method: "POST", body: { refresh_token: refresh }, auth: false });
      } catch { /* ignore */ } finally {
        tokens.clear();
      }
    },
    forgotPassword: (email) => request("/auth/forgot-password", { method: "POST", body: { email }, auth: false }),
    resetPassword: (data) => request("/auth/reset-password", { method: "POST", body: data, auth: false }),
    me: () => request("/auth/me"),

    askBot: (question, conversationId) =>
      request("/askbot", { method: "POST", body: { question, conversation_id: conversationId } }),
    askBotStream: (question, conversationId, onToken, onStart) =>
      streamRequest("/askbot/stream", { question, conversation_id: conversationId }, onToken, onStart),
    listConversations: () => request("/conversations"),
    getMessages: (id) => request(`/conversations/${id}/messages`),
    deleteConversation: (id) => request(`/conversations/${id}`, { method: "DELETE" }),

    uploadDocuments(fileList) {
      const form = new FormData();
      for (const file of fileList) form.append("files", file);
      return request("/documents/upload", { method: "POST", formData: form });
    },
    listDocuments: () => request("/documents"),
  };
})();
