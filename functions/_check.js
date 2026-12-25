// 送られて来た物の確かめ（画面で命令として動く物を、保存する前に断る）
// シフトのデータ：中を開いて、名前・番号・区分などに、使えない記号が無いかを見る
const BAD = /[<>"'`\\]/, MAX = 20e6;
export const badText = s => BAD.test(s);
async function inflate(b64, format) {
  const u = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const rd = new Blob([u]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const out = []; let n = 0;
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    n += value.length; if (n > MAX) { await rd.cancel().catch(() => {}); throw new Error("big"); }
    out.push(value);
  }
  return new TextDecoder().decode(await new Blob(out).arrayBuffer());
}
// 返す物：""＝よい ／ "form"＝読めない ／ "char"＝使えない記号がある
export async function checkData(d) {
  let o;
  try {
    let m;
    if ((m = d.match(/^S3:(\d+):([A-Za-z0-9+/=]+)$/i)) && m[2].length === +m[1]) o = JSON.parse(await inflate(m[2], "deflate-raw"));
    else if ((m = d.match(/^SHIFT2:(\d+):([A-Za-z0-9+/=]+)$/)) && m[2].length === +m[1]) o = JSON.parse(await inflate(m[2], "deflate"));
    else if ((m = d.match(/^SHIFT1:([A-Za-z0-9+/=]+)$/))) o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[1]), c => c.charCodeAt(0))));
    if (!o || typeof o !== "object" || !Array.isArray(o.m || o.members)) return "form";
    // 希望休の表の文は自由な文なので、記号も使える（画面では必ず文字として出す）
    const free = new Set(["ht", "hd", "hopeText", "hopeDef"]);
    for (const k of ["mo", "months"]) for (const q in o[k] || {}) if (!/^\d{4}-\d{1,2}$/.test(q)) return "char";
    const bad = v => typeof v === "string" ? BAD.test(v) : !!v && typeof v === "object" && Object.keys(v).some(k => BAD.test(k) || bad(v[k]));
    for (const k in o) if (BAD.test(k) || !free.has(k) && bad(o[k])) return "char";
    return "";
  } catch (e) { return "form"; }
}
// 要望のファイル：写真・PDF・文字・表だけ。種類は、送り主の言う物でなく名前から決める
const IMG = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic", heif: "image/heif", bmp: "image/bmp", avif: "image/avif", tif: "image/tiff", tiff: "image/tiff" };
const DOC = { pdf: "application/pdf", txt: "text/plain", csv: "text/csv", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
export function fileType(name, type) {
  const m = String(name).match(/\.([A-Za-z0-9]+)$/);
  if (m) return IMG[m[1].toLowerCase()] || DOC[m[1].toLowerCase()] || "";
  return Object.values(IMG).includes(type) ? type : "";
}
