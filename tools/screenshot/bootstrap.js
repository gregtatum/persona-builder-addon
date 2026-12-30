/* Browser-side, classic script: runs before the harness module and survives it.
 * A module that throws while it is being evaluated takes its own error handling
 * down with it, so both the gate and the reporting live out here. */
(function () {
  // Firefox captures at the load event and waits for nothing else, so a page
  // that fills itself in from IndexedDB shoots empty. This image is served by
  // the screenshot tool, which holds the response open until the page says it
  // has rendered. It has to be requested before the load event: one started
  // afterwards does not hold the capture back.
  var gate = document.createElement("img");
  gate.src = "/__gate.png";
  gate.alt = "";
  gate.style.cssText =
    "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.appendChild(gate);

  var done = false;

  window.__shot = {
    ready: function () {
      if (!done) {
        done = true;
        fetch("/__ready");
      }
    },
    fail: function (message) {
      var banner = document.createElement("pre");
      banner.style.cssText =
        "position:fixed;top:0;left:0;right:0;z-index:99;margin:0;padding:12px;" +
        "background:#b00020;color:#fff;font:13px monospace;white-space:pre-wrap";
      banner.textContent = message;
      document.body.appendChild(banner);
      // Released anyway: a screenshot of the banner says more than a timeout.
      if (!done) {
        done = true;
        fetch("/__ready?error=" + encodeURIComponent(message));
      }
    },
  };

  window.addEventListener("error", function (event) {
    window.__shot.fail(
      "JS ERROR: " + ((event.error && event.error.stack) || event.message)
    );
  });
})();
