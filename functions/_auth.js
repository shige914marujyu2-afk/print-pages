// だれが開いているかを確かめる（ページ・動画・API で共通）
// 1) Cloudflare Access のログイン証明（JWT）  2) 端末の鍵（クッキー sh_key。一度ログインした端末に渡す長い合い言葉）
// どちらで来ても「今も登録利用者の一覧に居る人か」を確かめる。一覧を確かめられない時は通さない。
// KV： dkey:<鍵のハッシュ> = {email, iat, ext}（鍵そのものは置かない）／ out:<メール> = 端末のログインを外した時刻
export const ACCT = "5c0946314d5211a39f463309bf43a6c9";
const TEAM = "https://cool-shape-5099.cloudflareaccess.com";
// このアプリ（kaisou-shift）用の証明の印。ほかのアプリ用の証明は断る。Access のアプリを作り直した時は、ここも変える
const AUD = "938f1c9734f6fa90d465083de20667b1ae02928e22445d2c82441acca75ca879";
export const MEMBER_POLICY = "c23a2025-4cd3-4a74-8101-a411597debc0";
export const ADMIN_POLICY_NAME = "shift-admins";
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCT}/access/policies`;
const COOKIE = "sh_key", DAY = 86400, KEEP = 400 * DAY;

export const low = e => String(e || "").trim().toLowerCase();
export const emailsOf = pol => (pol.include || []).map(r => r.email && low(r.email.email)).filter(Boolean);
export async function cf(env, path, opt = {}) {
  const r = await fetch(API + path, { ...opt, headers: { authorization: "Bearer " + env.CF_API_TOKEN, "content-type": "application/json" } });
  const j = await r.json().catch(() => ({}));
  if (!j.success) throw new Error("Cloudflare: " + ((j.errors || []).map(e => e.message).join(" / ") || r.status));
  return j.result;
}

function b64u(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
const part = s => JSON.parse(new TextDecoder().decode(b64u(s)));
function cookie(req, name) { for (const p of (req.headers.get("cookie") || "").split(/;\s*/)) { const i = p.indexOf("="); if (i > 0 && p.slice(0, i) === name) return p.slice(i + 1); } return ""; }
async function sha(s) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, "0")).join(""); }

let certs = null;
async function certKey(kid) {
  const find = () => certs && certs.keys.find(k => k.kid === kid);
  if (!certs || certs.at < Date.now() - 3600e3 || (!find() && certs.at < Date.now() - 60e3)) {
    const j = await (await fetch(TEAM + "/cdn-cgi/access/certs")).json();
    if (!Array.isArray(j.keys)) throw new Error("certs");
    certs = { at: Date.now(), keys: j.keys };
  }
  return find();
}
// 証明が本物なら {email, iat}、ちがえば null。印の一覧が取れない時だけ例外
async function verify(tok) {
  let head, pay, sig, h, p;
  try { [h, p, sig] = tok.split("."); head = part(h); pay = part(p); sig = b64u(sig); } catch (e) { return null; }
  if (!head || !pay || pay.iss !== TEAM || ![].concat(pay.aud).includes(AUD) || !(pay.exp * 1000 > Date.now()) || !pay.iat || !pay.email) return null;
  const jwk = await certKey(head.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, new TextEncoder().encode(h + "." + p));
  return ok ? { email: low(pay.email), iat: pay.iat * 1000 } : null;
}

// 今使ってよい人（登録利用者・管理者・ソフト開発者）。1分だけ覚える
let list = null;
export const forgetList = () => { list = null; };
async function allowed(env, email) {
  if (!env.CF_API_TOKEN || !env.OWNER_EMAIL) throw new Error("setup");
  const load = async () => {
    const all = await cf(env, "?per_page=100");
    const mem = all.find(x => x.id === MEMBER_POLICY) || await cf(env, "/" + MEMBER_POLICY), adm = all.find(x => x.name === ADMIN_POLICY_NAME);
    return list = { at: Date.now(), set: new Set([low(env.OWNER_EMAIL), ...emailsOf(mem), ...(adm ? emailsOf(adm) : [])]) };
  };
  let l = list;
  if (!l || l.at < Date.now() - 60e3) l = await load();
  // 今追加されたばかりの人が、覚えた一覧のせいで断られないように、居ない時は読み直す
  if (!l.set.has(email) && l.at < Date.now() - 5e3) l = await load();
  return l.set.has(email);
}
const outAt = async (env, e) => env.SHIFT_KV ? +(await env.SHIFT_KV.get("out:" + e)) || 0 : 0;

// 返す物：{me, iat, key} ／ 通せない時は {me:null, why:"none"|"old"|"off"|"down"}
export async function who(req, env) {
  let why = "none";
  try {
    for (const tok of new Set([req.headers.get("cf-access-jwt-assertion"), cookie(req, "CF_Authorization")])) {
      const j = tok && await verify(tok);
      if (!j) continue;
      if (!(await allowed(env, j.email))) { why = "off"; continue; }
      if (j.iat <= await outAt(env, j.email)) { why = "old"; continue; }
      return { me: j.email, iat: j.iat, via: "login" };
    }
    const k = await keyRec(req, env);
    if (k && k.iat > await outAt(env, k.email) && await allowed(env, k.email)) return { me: k.email, iat: k.iat, via: "key" };
  } catch (e) { return { me: null, why: "down" }; }
  return { me: null, why };
}
async function keyRec(req, env) {
  const v = cookie(req, COOKIE);
  if (!env.SHIFT_KV || !/^[\w-]{43}$/.test(v)) return null;
  const hash = await sha(v), r = await env.SHIFT_KV.get("dkey:" + hash, "json");
  return r && r.email && r.iat ? { ...r, hash, v } : null;
}

// 端末の鍵を渡す・期限を延ばす。鍵を新しく作るのは、本物のログイン証明で来た時だけ
export async function giveKey(req, env, w) {
  if (!env.SHIFT_KV) return null;
  const put = (hash, r) => env.SHIFT_KV.put("dkey:" + hash, JSON.stringify(r), { expirationTtl: KEEP, metadata: { e: r.email } });
  let k = await keyRec(req, env), v;
  if (k && (k.email !== w.me || k.iat <= await outAt(env, k.email))) k = null;
  if (k) { v = k.v; if (k.ext < Date.now() - 7 * DAY * 1000) await put(k.hash, { email: k.email, iat: k.iat, ext: Date.now() }); }
  else {
    if (w.via !== "login") return null;
    v = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    // iat は元のログインの時刻。端末を外した直後に、古い証明から作られた鍵も、あとで必ず断れる
    await put(await sha(v), { email: w.me, iat: w.iat, ext: Date.now() });
  }
  return `${COOKIE}=${v}; Path=/; Max-Age=${KEEP}; HttpOnly; Secure; SameSite=Lax`;
}

// その人の全部の端末のログインを外す。外した時刻を置く（それより前のログインと鍵は全部断る）→ 鍵の記録も消す
export async function dropKeys(env, email) {
  if (!env.SHIFT_KV) return;
  await env.SHIFT_KV.put("out:" + email, String(Date.now()));
  let cursor;
  do {
    const l = await env.SHIFT_KV.list({ prefix: "dkey:", cursor });
    for (const k of l.keys) if (k.metadata && k.metadata.e === email) await env.SHIFT_KV.delete(k.name);
    cursor = l.list_complete ? null : l.cursor;
  } while (cursor);
}
