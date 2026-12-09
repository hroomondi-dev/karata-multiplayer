// Where the game server lives. The website version talks to its own origin.
// The Android app is loaded from local files, so it needs the hosted server URL.
// The build workflow overwrites SERVER_URL if the repository variable KARATA_SERVER_URL is set.
(function () {
  var SERVER_URL = 'https://karata-server-production.up.railway.app';
  var inApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  if (inApp && SERVER_URL) window.KARATA_SERVER = SERVER_URL;
  window.KARATA_SHARE_BASE = (inApp ? SERVER_URL : location.origin + location.pathname).replace(/\/$/, '') + '/';
})();
