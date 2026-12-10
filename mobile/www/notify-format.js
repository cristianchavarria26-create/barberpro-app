// Shared by the app (window) and the background runner: "Nueva reserva: Juan, Corte clásico, jue 10 dic 16:00".
// Written without Intl, which the background runner's JavaScript engine may not have.
(function (root) {
  var DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  var MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
  function bookingText(item) {
    var parts = String(item.date || "").split("-");
    var when = item.time || "";
    if (parts.length === 3) {
      var date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12));
      when = DAYS[date.getUTCDay()] + " " + Number(parts[2]) + " " + MONTHS[Number(parts[1]) - 1] + " " + (item.time || "");
    }
    var first = String(item.customerName || "Cliente").trim().split(/\s+/)[0];
    return { title: "Nueva reserva", body: "Nueva reserva: " + first + ", " + (item.serviceName || "") + ", " + when };
  }
  root.BarberProFormat = { bookingText: bookingText };
})(typeof window !== "undefined" ? window : globalThis);
