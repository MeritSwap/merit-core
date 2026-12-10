// QR codes for deposit addresses, drawn locally from the address that passed the checks (never taken from a route).
// Only in the browser: on the server (the public API) there is no screen to show a QR on, so it returns "".
export async function qrDataUrl(text, opts = { margin: 1, width: 240 }) {
  if (typeof document === "undefined") return "";
  const { toDataURL } = await import("qrcode");
  return toDataURL(text, opts);
}
