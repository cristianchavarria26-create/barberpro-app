// BarberPro Barberos — background check (@capacitor/background-runner).
// Android runs "checkBookings" about every 15 minutes while the app is closed. It asks the site for new
// reservations of the signed-in barber and shows a local notification for each one. The app hands the
// site address, the session token and the last reservation seen to this runner through "configure".
// This runs outside the WebView: only fetch, CapacitorKV and CapacitorNotifications are used.

var DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
var MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];

function kvGet(key) {
  var value = CapacitorKV.get(key);
  if (value && typeof value === "object") return value.value || "";
  return value || "";
}

function bookingText(item) {
  var parts = String(item.date || "").split("-");
  var when = item.time || "";
  if (parts.length === 3) {
    var date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12));
    when = DAYS[date.getUTCDay()] + " " + Number(parts[2]) + " " + MONTHS[Number(parts[1]) - 1] + " " + (item.time || "");
  }
  var first = String(item.customerName || "Cliente").trim().split(/\s+/)[0];
  return "Nueva reserva: " + first + ", " + (item.serviceName || "") + ", " + when;
}

addEventListener("configure", function (resolve, reject, args) {
  try {
    var details = args || {};
    if (typeof details.url === "string") CapacitorKV.set("url", details.url);
    if (typeof details.token === "string") CapacitorKV.set("token", details.token);
    // With native push (Firebase) working, Android already shows each reservation: this check then only
    // keeps track of the last reservation, so nothing is announced twice.
    if (details.push !== undefined) CapacitorKV.set("push", details.push ? "1" : "");
    if (details.latestId !== undefined && details.latestId !== null) {
      var current = Number(kvGet("latestId") || 0);
      if (details.reset || Number(details.latestId) > current) CapacitorKV.set("latestId", String(Number(details.latestId)));
    }
    resolve();
  } catch (error) {
    reject(error);
  }
});

addEventListener("checkBookings", async function (resolve, reject) {
  try {
    var url = kvGet("url");
    var token = kvGet("token");
    if (!url || !token) { resolve(); return; }
    var after = Number(kvGet("latestId") || 0);
    var response = await fetch(url + "/api/barbero/poll?after=" + after, { method: "GET", headers: { Authorization: "Bearer " + token } });
    if (response.status === 401) { CapacitorKV.set("token", ""); resolve(); return; }
    if (!response.ok) { resolve(); return; }
    var data = await response.json();
    var latest = Number(data.latestId || after);
    // The very first check only learns where we are, so old reservations are not announced.
    if (after > 0 && kvGet("push") !== "1" && data.bookings && data.bookings.length) {
      var list = [];
      for (var i = 0; i < data.bookings.length; i++) {
        var item = data.bookings[i];
        list.push({ id: Number(item.id) % 2000000000, title: "Nueva reserva", body: bookingText(item), autoCancel: true });
      }
      CapacitorNotifications.schedule(list);
    }
    if (latest > after) CapacitorKV.set("latestId", String(latest));
    resolve();
  } catch (error) {
    // Offline or the site is down: try again next time.
    resolve();
  }
});
