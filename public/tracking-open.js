// TRACKING-001: open a private tracking link (`/t#trk_…`). The credential is in the URL fragment,
// which browsers never send to the server. This script:
// - reads it, then immediately removes it from the address bar and this history entry;
// - posts it to /t/open in the request body (never a path or query string);
// - keeps it in memory only (no storage) so a failed request can be retried;
// - on success goes to the token-free tracking page /t/v/<handle> (cookie set by the server).
// Without this script the page's form is the way in (paste the saved link or code).
(function () {
  "use strict";
  var TOKEN = /^#(trk_[A-Za-z0-9_-]{43})$/;
  var form = document.querySelector("[data-open-form]");
  var box = document.querySelector("[data-opening]");
  var status = document.querySelector("[data-opening-status]");
  var failed = document.querySelector("[data-opening-failed]");
  var retry = document.querySelector("[data-retry]");
  // Shown by default for browsers without JavaScript; this script is running, so hide it.
  var noScriptNote = document.querySelector("[data-no-script-note]");
  if (noScriptNote) noScriptNote.hidden = true;
  var pending = null; // the credential, in memory only, until the exchange succeeds
  var busy = false;

  function clearFragment() {
    try {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } catch {
      /* very old browsers: the fragment stays, but it is still never sent to the server */
    }
  }

  function take() {
    var match = TOKEN.exec(window.location.hash || "");
    if (window.location.hash) clearFragment();
    if (!match) return;
    pending = match[1];
    open();
  }

  function show(state) {
    if (!box) return;
    box.hidden = false;
    if (status) status.hidden = state !== "opening";
    if (failed) failed.hidden = state !== "failed";
    if (form) form.hidden = state === "opening";
    if (state === "failed" && retry) retry.focus();
  }

  function open() {
    if (!pending || busy) return;
    if (!window.fetch || !window.URLSearchParams) return fallback();
    busy = true;
    show("opening");
    var body = new URLSearchParams();
    body.set("code", pending);
    window
      .fetch("/t/open", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: body,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "manual",
        referrerPolicy: "no-referrer",
      })
      .then(function (response) {
        busy = false;
        return response.json().then(
          function (data) {
            if (
              response.ok &&
              data &&
              typeof data.handle === "string" &&
              /^[A-Za-z0-9_-]{24}$/.test(data.handle)
            ) {
              pending = null;
              window.location.replace("/t/v/" + data.handle);
              return;
            }
            // A temporary outage: keep the credential in memory and offer a retry.
            if (data && data.outcome === "unavailable") {
              show("failed");
              return;
            }
            // Refused (invalid or rate limited): show the page's explanation and the manual form.
            pending = null;
            window.location.replace(
              "/t?m=" + encodeURIComponent((data && data.outcome) || "invalid"),
            );
          },
          function () {
            show("failed"); // not this server's answer (proxy or network page): keep the credential
          },
        );
      })
      .catch(function () {
        busy = false;
        show("failed"); // network failure: keep the credential in memory and offer a retry
      });
  }

  // No fetch: submit the page's own form natively (the credential goes in the request body).
  function fallback() {
    if (!form) return;
    var hidden = form.querySelector("input[name=code]");
    if (!hidden) return;
    hidden.value = pending;
    pending = null;
    form.submit();
  }

  if (retry) retry.addEventListener("click", open);
  // Opening another saved link while this page is open only changes the fragment.
  window.addEventListener("hashchange", take);
  take();
})();
