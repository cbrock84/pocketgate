// Pocketgate has no dashboard page; its routes serve the phone app. A placeholder for direct visits.
(function () {
  "use strict";
  var SDK = window.__HERMES_PLUGIN_SDK__;
  if (!SDK || !window.__HERMES_PLUGINS__) return;
  var h = SDK.React.createElement;
  function Page() {
    return h("p", { className: "text-sm text-muted-foreground" }, "Pocketgate alerts are set up from the Pocketgate app: Settings, Alerts.");
  }
  window.__HERMES_PLUGINS__.register("pocketgate", Page);
})();
