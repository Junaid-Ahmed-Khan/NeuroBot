(() => {
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const USERNAME_RE = /^[A-Za-z0-9_]{3,30}$/;

  if (Api.isLoggedIn()) {
    window.location.href = "chat.html";
    return;
  }

  const views = {
    login: document.getElementById("login-view"),
    signup: document.getElementById("signup-view"),
    forgot: document.getElementById("forgot-view"),
    reset: document.getElementById("reset-view"),
  };
  const banner = document.getElementById("banner");
  const titles = { login: "Sign in", signup: "Sign up", forgot: "Forgot password", reset: "Reset password" };

  function showView(name) {
    Object.entries(views).forEach(([key, el]) => { el.hidden = key !== name; });
    document.title = `NeuroBot – ${titles[name]}`;
  }

  function showBanner(message, kind = "success") {
    banner.textContent = message;
    banner.className = `banner ${kind}`;
    banner.hidden = false;
  }

  document.querySelectorAll("[data-view]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      banner.hidden = true;
      showView(link.dataset.view);
    });
  });

  // ---- form helpers ----
  function showErrors(form, errors) {
    form.querySelectorAll("[data-error-for]").forEach((el) => {
      el.textContent = errors[el.dataset.errorFor] || "";
    });
    return Object.keys(errors).length > 0;
  }
  function setMessage(form, text, kind = "error") {
    const el = form.querySelector(".form-message");
    el.textContent = text || "";
    el.className = `form-message ${kind}`;
  }
  function setBusy(form, busy) {
    form.querySelectorAll("button, input").forEach((el) => { el.disabled = busy; });
  }
  function passwordError(pw) {
    if (pw.length < 8) return "Password must be at least 8 characters";
    if (new TextEncoder().encode(pw).length > 72) return "Password is too long (max 72 bytes)";
    if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Use at least one letter and one number";
    return "";
  }
  const values = (form) => Object.fromEntries(new FormData(form).entries());

  async function submit(form, validate, action, onSuccess) {
    const data = values(form);
    setMessage(form, "");
    if (showErrors(form, validate(data))) return;
    setBusy(form, true);
    try {
      onSuccess(await action(data), data);
    } catch (err) {
      setMessage(form, err.message, "error");
    } finally {
      setBusy(form, false);
    }
  }

  // ---- login ----
  const loginForm = document.getElementById("login-form");
  loginForm.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(
      loginForm,
      (d) => {
        const errs = {};
        if (!EMAIL_RE.test(d.email.trim())) errs.email = "Enter a valid email address";
        if (!d.password) errs.password = "Password is required";
        return errs;
      },
      (d) => Api.login(d.email.trim(), d.password),
      () => {
        sessionStorage.removeItem("rag_welcomed");
        window.location.href = "chat.html";
      }
    );
  });

  // ---- signup ----
  const signupForm = document.getElementById("signup-form");
  signupForm.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(
      signupForm,
      (d) => {
        const errs = {};
        if (!USERNAME_RE.test(d.username.trim())) errs.username = "3-30 characters: letters, numbers, underscores";
        if (!EMAIL_RE.test(d.email.trim())) errs.email = "Enter a valid email address";
        const pwErr = passwordError(d.password);
        if (pwErr) errs.password = pwErr;
        if (d.password !== d.confirm_password) errs.confirm_password = "Passwords do not match";
        return errs;
      },
      (d) => Api.signup({ ...d, username: d.username.trim(), email: d.email.trim() }),
      () => { window.location.href = "index.html?registered=1"; } // redirect to login page
    );
  });

  // ---- forgot password ----
  const forgotForm = document.getElementById("forgot-form");
  const devReset = document.getElementById("dev-reset");
  forgotForm.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(
      forgotForm,
      (d) => (EMAIL_RE.test(d.email.trim()) ? {} : { email: "Enter a valid email address" }),
      (d) => Api.forgotPassword(d.email.trim()),
      (res) => {
        setMessage(forgotForm, res.message, "success");
        if (res.reset_token) { // only when the backend runs with EXPOSE_RESET_TOKEN=true (dev)
          devReset.hidden = false;
          devReset.innerHTML = "";
          const link = document.createElement("a");
          link.href = `index.html?reset_token=${encodeURIComponent(res.reset_token)}`;
          link.textContent = "Dev mode: continue to reset form";
          devReset.append(link);
        }
      }
    );
  });

  // ---- reset password ----
  const resetForm = document.getElementById("reset-form");
  resetForm.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(
      resetForm,
      (d) => {
        const errs = {};
        const pwErr = passwordError(d.new_password);
        if (pwErr) errs.new_password = pwErr;
        if (d.new_password !== d.confirm_password) errs.confirm_password = "Passwords do not match";
        return errs;
      },
      (d) => Api.resetPassword(d),
      () => { window.location.href = "index.html?reset=1"; }
    );
  });

  // ---- initial state from URL ----
  const params = new URLSearchParams(window.location.search);
  if (params.get("reset_token")) {
    resetForm.elements.token.value = params.get("reset_token");
    showView("reset");
  } else {
    showView("login");
    if (params.get("registered")) showBanner("Account created! Please sign in.");
    if (params.get("reset")) showBanner("Password updated. Please sign in.");
  }
})();
