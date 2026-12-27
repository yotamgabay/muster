# The monkey helper: approved drawing

Save the block as an .html file to see it move.

```html
<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Muster monkey sketch</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#fbfbfa;color:#17191a;font:14px/1.45 system-ui,sans-serif;padding:24px}
main{max-width:980px;margin:0 auto}
h1{font-size:18px;margin:0 0 4px}
p{margin:0;color:#6f7476}
.app{display:grid;grid-template-columns:170px 1fr;border:1px solid #e7e7e4;background:#fff;margin:18px 0 10px;height:390px;overflow:hidden}
.side{background:#0e3336;color:#cfe0df;padding:16px 12px}
.side b{color:#fff;display:block;margin-bottom:14px}
.side div{padding:6px 8px}
.side .on{background:#fff;color:#0e3336;border-radius:6px}
.page{position:relative;min-width:0}
.head{height:56px;border-bottom:1px solid #e7e7e4;padding:16px 20px;font-weight:600}
.body{padding:20px}
.row{border-bottom:1px solid #e7e7e4;padding:12px 0}
.row b{display:block}
.row span{color:#6f7476}
.row.hot{animation:hot 1.4s ease-in-out infinite}
@keyframes hot{50%{background:#fdeee7}}
.perch{position:absolute;right:26px;top:9px;width:108px;cursor:pointer}
.bubble{position:absolute;right:140px;top:66px;width:250px;background:#17191a;color:#fff;padding:12px 14px;border-radius:10px;transform-origin:top right;animation:pop .35s cubic-bezier(.3,1.6,.5,1)}
.bubble:after{content:"";position:absolute;right:-7px;top:16px;border:7px solid transparent;border-left-color:#17191a;border-right:0}
.bubble button{margin:10px 8px 0 0;background:#fff;color:#17191a;border:0;border-radius:6px;padding:5px 10px;font:inherit;font-weight:600;cursor:pointer}
.bubble button+button{background:transparent;color:#aeb4b5}
@keyframes pop{from{opacity:0;transform:scale(.6)}}
.tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:26px}
.tabs button{font:inherit;border:1px solid #e7e7e4;background:#fff;border-radius:8px;padding:8px 14px;cursor:pointer}
.tabs button.on{background:#0f6f68;border-color:#0f6f68;color:#fff}
.moods{display:grid;grid-template-columns:repeat(5,1fr);border:1px solid #e7e7e4;background:#fff}
.moods div{padding:12px;text-align:center;border-right:1px solid #e7e7e4}
.moods div:last-child{border:0}
.moods svg{width:100px;margin:6px auto 14px}
.moods b{display:block}
@media(max-width:640px){.app{grid-template-columns:1fr}.side{display:none}.bubble{width:170px}.moods{grid-template-columns:repeat(2,1fr)}}

/* the monkey */
svg.m{display:block;width:100%;overflow:visible}
.m *{transform-box:view-box}
.m .all{transform-origin:60px 130px;animation:breathe 3s ease-in-out infinite}
.m .tail{transform-origin:78px 104px;animation:tail 2.6s ease-in-out infinite}
.m .head{transform-origin:60px 68px;animation:tilt 6s ease-in-out infinite}
.m .eyes{transform-origin:60px 46px;animation:blink 4s infinite}
.m .armR{transform-origin:78px 82px}
.m .armL{transform-origin:42px 82px}
.m .o,.m .grin,.m .shut,.m .z,.m .banana,.m .bang,.m .confetti{display:none}
.alert .all{animation:hop .9s ease-in-out infinite}
.alert .armR{animation:wave .55s ease-in-out infinite alternate}
.alert .smile{display:none}.alert .o,.alert .bang{display:inline}
.alert .bang{transform-origin:100px 20px;animation:hop .9s ease-in-out infinite}
.point .armL{animation:point 1.2s ease-in-out infinite alternate}
.point .head{animation:none;transform:rotate(-9deg)}
.party .all{animation:jump .7s cubic-bezier(.3,0,.5,1) infinite}
.party .armR{animation:cheerR .35s ease-in-out infinite alternate}
.party .armL{animation:cheerL .35s ease-in-out infinite alternate}
.party .smile{display:none}.party .grin,.party .banana,.party .confetti{display:inline}
.party .confetti rect{animation:fall 1.1s linear infinite}
.party .confetti rect:nth-child(2n){animation-delay:.4s}.party .confetti rect:nth-child(3n){animation-delay:.75s}
.sleep .all{animation:breathe 4.5s ease-in-out infinite}
.sleep .head{animation:none;transform:rotate(14deg)}
.sleep .tail{animation-duration:6s}
.sleep .eyes{display:none}.sleep .shut{display:inline}
.sleep .z{display:inline;animation:zz 2.4s ease-in-out infinite}
.sleep .z2{animation-delay:1.2s}
@keyframes breathe{50%{transform:scale(1.015,.985)}}
@keyframes tail{0%,100%{transform:rotate(-8deg)}50%{transform:rotate(12deg)}}
@keyframes tilt{0%,70%,100%{transform:rotate(0)}78%,90%{transform:rotate(7deg)}}
@keyframes blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
@keyframes wave{from{transform:rotate(-85deg)}to{transform:rotate(-115deg)}}
@keyframes point{from{transform:rotate(70deg)}to{transform:rotate(86deg)}}
@keyframes cheerR{from{transform:rotate(-85deg)}to{transform:rotate(-112deg)}}
@keyframes cheerL{from{transform:rotate(85deg)}to{transform:rotate(112deg)}}
@keyframes hop{50%{transform:translateY(-5px)}}
@keyframes jump{0%,100%{transform:scale(1.06,.92)}50%{transform:translateY(-18px) scale(.97,1.04)}}
@keyframes fall{from{transform:translateY(-10px);opacity:1}to{transform:translateY(70px);opacity:0}}
@keyframes zz{0%{opacity:0;transform:translate(0,6px)}40%{opacity:1}100%{opacity:0;transform:translate(10px,-18px)}}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}
</style>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<radialGradient id="fur" cx=".38" cy=".3" r=".8"><stop offset="0" stop-color="#c07c4a"/><stop offset=".65" stop-color="#9a5a32"/><stop offset="1" stop-color="#74401f"/></radialGradient>
<radialGradient id="skin" cx=".45" cy=".35" r=".75"><stop offset="0" stop-color="#ffe9cc"/><stop offset="1" stop-color="#f2c393"/></radialGradient>
<radialGradient id="iris" cx=".5" cy=".7" r=".7"><stop offset="0" stop-color="#8a4f22"/><stop offset=".55" stop-color="#3d2113"/><stop offset="1" stop-color="#1d0e07"/></radialGradient>
<linearGradient id="peel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe566"/><stop offset="1" stop-color="#f2a900"/></linearGradient>
<linearGradient id="scarf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b9a90"/><stop offset="1" stop-color="#0b544f"/></linearGradient>
</defs></svg>
<main>
<h1>A monkey in the corner</h1>
<p>Sketch only, invented data. Pick a moment, or click the monkey.</p>
<div class="app">
  <div class="side"><b>Muster</b><div class="on">Today</div><div>Presence</div><div>Sprint</div><div>Meetings</div><div>Team</div></div>
  <div class="page">
    <div class="head">Today</div>
    <div class="body">
      <div class="row" id="r1"><b>ORB-540 Migrate payment provider keys</b><span>Blocked for 3 days.</span></div>
      <div class="row" id="r2"><b>Sprint 29 work is unevenly spread</b><span>More is assigned than usually fits for 2 people.</span></div>
      <div class="row"><b>3 retro tasks are still open</b><span>Planning is on Sunday.</span></div>
    </div>
    <div class="perch" id="perch" role="button" tabindex="0" aria-label="Monkey helper"></div>
    <div id="say"></div>
  </div>
</div>
<div class="tabs" id="tabs"></div>
<div class="moods" id="moods"></div>
</main>
<script>
const SVG = `<svg class="m" viewBox="0 0 120 140" aria-hidden="true"><g class="all"><g class="tail" ><path d="M78 104C104 108 112 132 96 138C84 142 82 126 93 126" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="10.2"/><path d="M78 104C104 108 112 132 96 138C84 142 82 126 93 126" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="7"/></g><ellipse cx="60" cy="96" rx="25" ry="27" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><ellipse cx="60" cy="101" rx="15" ry="18" fill="#f3d3ac"/><ellipse cx="45" cy="121" rx="12" ry="7" fill="#6f4228" stroke="#452514" stroke-width="1.6"/><ellipse cx="75" cy="121" rx="12" ry="7" fill="#6f4228" stroke="#452514" stroke-width="1.6"/><g class="head"><circle cx="24" cy="46" r="14" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><circle cx="24" cy="46" r="7.5" fill="#f3d3ac" /><circle cx="96" cy="46" r="14" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><circle cx="96" cy="46" r="7.5" fill="#f3d3ac" /><circle cx="60" cy="46" r="34" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><path d="M54 13Q60 2 68 10Q62 9 63 14Z" fill="#8a5634" stroke="#452514" stroke-width="1.6" stroke-linejoin="round"/><path d="M60 31C52 20 32 25 35 43C36 49 37 50 36 56C35 72 48 77 60 77S85 72 84 56C83 50 84 49 85 43C88 25 68 20 60 31Z" fill="#f3d3ac"/><g class="eyes"><ellipse cx="49" cy="46" rx="5" ry="7" fill="#24160f"/><circle cx="51" cy="43" r="1.8" fill="#fff"/><ellipse cx="71" cy="46" rx="5" ry="7" fill="#24160f"/><circle cx="73" cy="43" r="1.8" fill="#fff"/></g><g class="shut" fill="none" stroke="#24160f" stroke-width="2.5" stroke-linecap="round"><path d="M43 47q6 5 12 0"/><path d="M65 47q6 5 12 0"/></g><g fill="#f19a85" opacity=".6"><ellipse cx="42" cy="58" rx="5" ry="3"/><ellipse cx="78" cy="58" rx="5" ry="3"/></g><circle cx="56.5" cy="57" r="1.4" fill="#6f4228"/><circle cx="63.5" cy="57" r="1.4" fill="#6f4228"/><path class="smile" d="M50 64q10 8 20 0" fill="none" stroke="#24160f" stroke-width="2.5" stroke-linecap="round"/><ellipse class="o" cx="60" cy="67" rx="4.5" ry="5" fill="#24160f"/><g class="grin"><path d="M48 62q12 18 24 0z" fill="#24160f"/><path d="M54 69q6 7 12 0q-6-4-12 0z" fill="#f07a6a"/></g></g><g class="armL"><g ><path d="M42 82Q28 92 30 108" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="13.2"/><path d="M42 82Q28 92 30 108" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="10"/></g><circle cx="30" cy="109" r="7" fill="#f3d3ac" stroke="#452514" stroke-width="1.6"/></g><g class="armR"><g ><path d="M78 82Q92 92 90 108" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="13.2"/><path d="M78 82Q92 92 90 108" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="10"/></g><circle cx="90" cy="109" r="7" fill="#f3d3ac" stroke="#452514" stroke-width="1.6"/><g class="banana"><path d="M86 106Q104 112 106 92Q98 104 88 100Z" fill="#ffd23f" stroke="#452514" stroke-width="1.6" stroke-linejoin="round"/></g></g><g transform="translate(-17 -6)"><g class="bang"><circle cx="119" cy="20" r="12" fill="#f97316" stroke="#fff" stroke-width="2.5"/><rect x="117.2" y="12" width="3.6" height="10" rx="1.8" fill="#fff"/><circle cx="119" cy="26" r="2.2" fill="#fff"/></g></g><g transform="translate(-14 -6)" fill="#0f6f68" font-weight="800" font-family="system-ui"><text class="z" x="110" y="30" font-size="16">z</text><text class="z z2" x="121" y="18" font-size="22">Z</text></g><g transform="scale(.86 1)"><g class="confetti"><rect x="8" y="8" width="5" height="9" rx="1" fill="#f97316"/><rect x="34" y="-2" width="5" height="9" rx="1" fill="#0f6f68"/><rect x="68" y="-12" width="5" height="9" rx="1" fill="#2b57b8"/><rect x="98" y="-2" width="5" height="9" rx="1" fill="#ffd23f"/><rect x="128" y="10" width="5" height="9" rx="1" fill="#c2410c"/><rect x="16" y="28" width="5" height="9" rx="1" fill="#6d3fa6"/></g></g></g></svg>`;

const MOODS = {
  idle: ["Quiet", "Sits, blinks, swings its tail.", "", ""],
  alert: ["Heads-up", "Waves when something matters.", "<b>ORB-540 has been blocked for 3 days.</b><br>Worth raising at standup.", "Show me|Later", "r1"],
  point: ["Show around", "Points things out, first visit only.", "This is <b>Needs attention</b>. Start here each morning; the rest can wait.", "Next|Skip the tour", "r2"],
  party: ["Cheer", "When the sprint closes clean.", "<b>Sprint 29 closed with nothing left over!</b> 🍌", "Nice"],
  sleep: ["Muted", "Sleeps until you wake it.", "", ""],
};
const $ = (id) => document.getElementById(id);
const perch = $("perch");
perch.innerHTML = SVG;
let now = "idle";
function show(key) {
  now = key;
  const [, , text, buttons, row] = MOODS[key];
  perch.className = "perch " + key;
  $("say").innerHTML = text ? `<div class="bubble">${text}<br>${buttons.split("|").map((b) => `<button>${b}</button>`).join("")}</div>` : "";
  $("say").querySelectorAll("button").forEach((b) => (b.onclick = () => show("idle")));
  for (const id of ["r1", "r2"]) $(id).classList.toggle("hot", id === row);
  for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.k === key);
}
for (const [k, [name, about]] of Object.entries(MOODS)) {
  $("tabs").insertAdjacentHTML("beforeend", `<button data-k="${k}">${name}</button>`);
  $("moods").insertAdjacentHTML("beforeend", `<div class="${k}">${SVG}<b>${name}</b><p>${about}</p></div>`);
}
for (const b of $("tabs").children) b.onclick = () => show(b.dataset.k);
perch.onclick = () => show(now === "idle" ? "alert" : "idle");
perch.onkeydown = (e) => { if (e.key === "Enter") perch.onclick(); };
show("alert");
</script>
```
