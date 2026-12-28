// Lightweight guest reporting — progressive enhancement only (GEN-009 §3, GEN-011 §5). The form
// works without this file (a normal form post). With it:
// - the report is sent in the background with visible, announced progress, so the page — and
//   the typed text and chosen photos — stays in place if the connection is slow or drops;
// - a failed or interrupted send can be retried with the SAME idempotency key (the server
//   returns the same reference instead of a second report), and sending can be stopped;
// - success is shown only when this server's confirmation page arrives; an unknown outcome is
//   never described as "nothing was sent";
// - if the page is reloaded mid-send, the same key is reused (sessionStorage, this tab only);
// - photos are downscaled before upload, and the tracking link can be copied.
(function () {
  "use strict";
  var form = document.querySelector("[data-lite-form]");
  if (form) enhanceForm(form);
  enhanceCopy();

  function enhanceForm(form) {
    var keyInput = form.querySelector("input[name=idempotencyKey]");
    var button = form.querySelector("button[type=submit]");
    var notice = form.querySelector("[data-send-notice]");
    var sendingBox = form.querySelector("[data-sending]");
    var statusEl = form.querySelector("[data-sending-status]");
    var progress = form.querySelector("[data-progress]");
    var stop = form.querySelector("[data-stop]");
    // A fixed key: the action URL contains the location code, which must not be stored.
    var storeKey = "pending-report";
    var msg = function (name) {
      return form.getAttribute("data-msg-" + name) || "";
    };
    var xhr = null;
    var slowTimer = null;
    var lastAnnounced = 0;

    // A send was in flight when this page (re)loaded: reuse its key so a retry can't duplicate.
    // Only on a fresh form (a re-rendered form with errors already carries the right key), and
    // only for 10 minutes — an old key must never swallow a different, later report.
    var pending = read(storeKey);
    if (pending && keyInput && !document.querySelector(".summary")) {
      keyInput.value = pending;
      showNotice(msg("resumed"));
    }

    form.addEventListener("submit", function (event) {
      if (!window.XMLHttpRequest || !window.FormData) return; // native form post
      event.preventDefault();
      if (xhr) return; // already sending: a second tap does nothing
      send();
    });
    if (stop) {
      stop.addEventListener("click", function () {
        if (xhr) xhr.abort();
      });
    }
    wirePhotos(form);

    function send() {
      hideNotice();
      if (keyInput) write(storeKey, keyInput.value);
      setSending(true);
      statusEl.textContent = msg("sending");
      progress.value = 0;
      progress.removeAttribute("value"); // indeterminate until the browser reports sizes
      lastAnnounced = 0;
      slowTimer = window.setTimeout(function () {
        statusEl.textContent = msg("sendingslow");
      }, 15000);
      xhr = new XMLHttpRequest();
      xhr.open("POST", form.getAttribute("action"));
      if (xhr.upload) {
        xhr.upload.onprogress = function (event) {
          if (!event.lengthComputable || event.total === 0) return;
          var pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
          progress.value = pct;
          // Announce in coarse steps only (screen readers shouldn't hear every percent).
          if (pct >= lastAnnounced + 25 && pct < 100) {
            lastAnnounced = pct - (pct % 25);
            statusEl.textContent = msg("sending") + " " + lastAnnounced + "%";
          }
        };
      }
      xhr.onload = function () {
        var page = xhr.getResponseHeader("X-Report-Page");
        if (page === "confirmation" || page === "form" || page === "message") {
          if (page === "confirmation") remove(storeKey); // committed and confirmed
          var html = xhr.responseText;
          finish();
          // Show this server's page in place (confirmation, or the form with its explanation).
          document.open();
          document.write(html);
          document.close();
          window.scrollTo(0, 0);
          return;
        }
        unknown(msg("unknownoutcome")); // e.g. a proxy or gateway error page
      };
      xhr.onerror = function () {
        unknown(msg("unknownoutcome"));
      };
      xhr.onabort = function () {
        unknown(msg("stopped"));
      };
      xhr.send(new FormData(form));
    }

    function unknown(text) {
      finish();
      showNotice(text); // the key stays stored: sending again returns the same report
      if (button) button.focus();
    }
    function finish() {
      window.clearTimeout(slowTimer);
      xhr = null;
      setSending(false);
    }
    function setSending(on) {
      sendingBox.hidden = !on;
      if (button) {
        button.setAttribute("aria-disabled", on ? "true" : "false");
        button.hidden = on;
      }
      if (on && stop) stop.focus();
    }
    function showNotice(text) {
      if (!notice || !text) return;
      notice.textContent = text;
      notice.hidden = false;
    }
    function hideNotice() {
      if (notice) notice.hidden = true;
    }
  }

  function wirePhotos(form) {
    var input = form.querySelector("input[type=file][data-max]");
    if (!input || !window.DataTransfer || !window.HTMLCanvasElement) return;
    input.addEventListener("change", function () {
      var files = Array.prototype.slice.call(
        input.files || [],
        0,
        Number(input.getAttribute("data-max")) || 3,
      );
      Promise.all(files.map(shrink))
        .then(function (out) {
          var dt = new DataTransfer();
          out.forEach(function (f) {
            dt.items.add(f);
          });
          input.files = dt.files;
        })
        .catch(function () {
          /* keep the originals; the server checks and re-encodes */
        });
    });
  }

  function shrink(file) {
    return new Promise(function (resolve) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return resolve(file);
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var max = 2048,
          w = img.naturalWidth,
          h = img.naturalHeight,
          s = Math.min(1, max / Math.max(w, h));
        var canvas = document.createElement("canvas");
        canvas.width = Math.round(w * s);
        canvas.height = Math.round(h * s);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(
          function (blob) {
            resolve(
              blob && blob.size < file.size
                ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" })
                : file,
            );
          },
          "image/jpeg",
          0.82,
        );
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        resolve(file);
      };
      img.src = url;
    });
  }

  function enhanceCopy() {
    var copy = document.querySelector("[data-copy]");
    if (!copy || !navigator.clipboard) return;
    copy.hidden = false;
    copy.addEventListener("click", function () {
      navigator.clipboard.writeText(copy.getAttribute("data-copy")).then(function () {
        var status = document.querySelector("[data-copy-status]");
        if (status) status.textContent = "Link copied.";
      });
    });
  }

  // sessionStorage can be unavailable (private mode, blocked storage): never let it break sending.
  var PENDING_MS = 10 * 60 * 1000;
  function read(k) {
    try {
      var raw = JSON.parse(window.sessionStorage.getItem(k) || "null");
      if (!raw || !/^[0-9a-f-]{36}$/i.test(raw.key) || Date.now() - raw.at > PENDING_MS) {
        window.sessionStorage.removeItem(k);
        return null;
      }
      return raw.key;
    } catch {
      return null;
    }
  }
  function write(k, v) {
    try {
      window.sessionStorage.setItem(k, JSON.stringify({ key: v, at: Date.now() }));
    } catch {
      /* ignore */
    }
  }
  function remove(k) {
    try {
      window.sessionStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  }
})();
