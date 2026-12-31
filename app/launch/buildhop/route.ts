import { BUILDHOP_CSP } from "@/lib/preview/buildhopPolicy";
import { STAGE_SAMPLES } from "@/lib/preview/stageSample";

// Deliberately a static HTML route handler, not an App Router page. It never
// enters the authenticated layout, analytics providers, or client runtime.
export const dynamic = "force-static";

const example = STAGE_SAMPLES.Validation;
const tryUrl = "https://buildmind.live/try?utm_source=buildhop&amp;utm_medium=directory&amp;utm_campaign=buildhop_launch_20270101";
const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value: string) => value.replace(/[&<>"']/g, char => entities[char] ?? char);

export function GET() {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="robots" content="noindex,nofollow">
<title>BuildMind · Founder action preview</title>
<style>
*{box-sizing:border-box}
html{background:#101014;color:#f4f1fa;color-scheme:dark}
body{margin:0;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.5}
main{max-width:820px;margin:0 auto;padding:24px clamp(16px,5vw,44px) 34px}
.brand{display:flex;align-items:center;gap:10px;font-size:18px;letter-spacing:-.03em;font-weight:750}
.brand img{width:34px;height:34px;border-radius:9px;display:block}
.kicker{color:#c4b5fd;font-size:11px;letter-spacing:.11em;text-transform:uppercase;font-weight:750}
.hero{padding:clamp(20px,5vw,42px) 0 20px}
h1{font-weight:720;font-size:clamp(27px,5vw,43px);letter-spacing:-.045em;line-height:1.12;margin:7px 0 10px;max-width:600px}
p{margin:0}
.sub{color:#c7c3d1;font-size:clamp(14px,2.2vw,17px);max-width:570px}
.card{border:1px solid #373249;background:#1b1924;border-radius:20px;padding:clamp(18px,4vw,28px)}
.card-top{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.tag{background:#33274e;color:#e3d6ff;border-radius:999px;padding:4px 10px;font-size:12px;font-weight:650}
h2{font-size:clamp(20px,3.5vw,27px);letter-spacing:-.025em;line-height:1.28;margin:12px 0 8px;font-weight:680;max-width:620px}
.why{color:#cbc6d5;font-size:14px}
.evidence{margin-top:18px;padding:15px 0 0;border-top:1px solid #3d364b;display:grid;grid-template-columns:1fr 1fr;gap:18px}
.evidence>div{min-width:0}
.evidence h3{font-weight:700;font-size:12px;margin:0 0 5px;color:#c4b5fd}
.evidence p{font-size:13px;color:#e2deea}
.cta{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:22px}
.cta a{background:#a890f4;color:#171022;font-weight:750;font-size:14px;border-radius:10px;min-height:46px;padding:11px 18px;text-decoration:none;display:inline-flex;align-items:center;gap:8px}
.cta a:hover{background:#c4b5fd}
.cta a:focus-visible{outline:3px solid #f4f1fa;outline-offset:3px}
.cta span{font-size:12px;color:#bdb7ca;max-width:260px}
footer{font-size:12px;color:#aba5bd;margin-top:20px;padding-top:14px;border-top:1px solid #292633}
@media(max-width:460px){main{padding-top:16px}.hero{padding-top:22px}.evidence{grid-template-columns:1fr;gap:14px}.cta a{width:100%;justify-content:center}}
</style>
</head>
<body>
<main>
<header class="brand"><img src="/logo/icon-96.png" alt="" width="34" height="34">BuildMind</header>
<section class="hero" aria-labelledby="hero-heading">
<p class="kicker">Founder's desk · Public sample</p>
<h1 id="hero-heading">Make your next move count.</h1>
<p class="sub">BuildMind helps founders choose an action, understand why it matters, and learn from what really happens.</p>
</section>
<section class="card" aria-labelledby="sample-action">
<div class="card-top"><p class="kicker">Today's sample action</p><span class="tag">Validation</span></div>
<h2 id="sample-action">${escape(example.action)}</h2>
<p class="why">${escape(example.why)}</p>
<div class="evidence">
<div><h3>${escape(example.draftLabel)}</h3><p>${escape(example.draft)}</p></div>
<div><h3>Evidence to record</h3><p>${escape(example.evidence)}</p></div>
</div>
<div class="cta"><a href="${tryUrl}" target="_blank" rel="noopener noreferrer">Try BuildMind free <span aria-hidden="true" style="color:inherit;font-size:18px">↗</span></a><span>Five startup stages. No signup or card needed to try a sample. Opens in a new tab.</span></div>
</section>
<footer>Fixed example, not your live workspace or an AI-generated recommendation.</footer>
</main>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": BUILDHOP_CSP,
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "public, max-age=300",
    },
  });
}
