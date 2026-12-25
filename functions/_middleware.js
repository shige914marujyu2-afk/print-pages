// 入口の見張り。Access の守りを「/login」だけにした後も、ログインした人・鍵のある端末だけが開ける。
// アイコンと版の番号のほかは、全部見張る（知らない道も見張る）。/api/access は API の中で確かめる。
import { who, giveKey } from "./_auth.js";
const OPEN = new Set(["/favicon-32.png", "/icon-180.png", "/version.json", "/api/access"]);
const page = (status, t, m, btn = "") => new Response(`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>シフト表</title><body style="font:18px/1.8 sans-serif;margin:0;padding:15vh 24px;text-align:center;background:#f4f5f7;color:#1c1c1e"><h1 style="font-size:24px">${t}</h1><p>${m}</p>${btn}</body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
const go = (to, ck) => { const h = new Headers({ location: to, "cache-control": "no-store" }); if (ck) h.append("set-cookie", ck); return new Response(null, { status: 302, headers: h }); };
const DOWN = () => page(503, "登録の確かめができませんでした", "少し待ってから、開き直してください。");
const OFF = () => page(403, "このメールは登録されていません", "管理者に、登録利用者へ追加してもらってください。");
function back(url) {
  try { const n = new URL(url.searchParams.get("next") || "/", url.origin); if (n.origin === url.origin && !/^\/(login|cdn-cgi|api)(\/|$)/i.test(n.pathname) && !n.pathname.startsWith("//")) return n.pathname + n.search; } catch (e) {}
  return "/";
}
export async function onRequest(ctx) {
  const { request, env } = ctx, url = new URL(request.url), p = url.pathname;
  if (OPEN.has(p)) return ctx.next();
  const login = p === "/login" || p === "/login/", w = await who(request, env);
  if (!w.me) {
    if (w.why === "down") return DOWN();
    if (w.why === "off") return OFF();
    if (!login) return go("/login?next=" + encodeURIComponent(p + url.search));
    if (w.why === "old") {
      const to = "/cdn-cgi/access/logout?returnTo=" + encodeURIComponent(url.origin + "/login?next=" + encodeURIComponent(back(url)));
      return page(401, "もう一度ログインしてください", "この端末のログインは外されています。", `<p><a href="${to}" style="display:inline-block;background:#1c1c1e;color:#fff;padding:12px 28px;border-radius:12px;text-decoration:none">ログインし直す</a></p>`);
    }
    return page(503, "ログインの入口が開けませんでした", "管理者に連絡してください。");
  }
  if (login) return go(back(url), await giveKey(request, env, w).catch(() => null));
  const res = await ctx.next();
  if (p !== "/" && p !== "/index.html") return res;
  const ck = await giveKey(request, env, w).catch(() => null), out = new Response(res.body, res);
  out.headers.set("cache-control", "private, no-cache");
  if (ck) out.headers.append("set-cookie", ck);
  return out;
}
