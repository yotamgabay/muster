# Shlomi alive: approved sketch

Save the block as an .html file to see it move.

```html
<!doctype html><meta charset="utf-8"><title>Shlomi, alive</title><style>
*{box-sizing:border-box}body{margin:0;background:#fbfbfa;font:14px/1.45 system-ui,sans-serif;color:#17191a;padding:20px}
.app{position:relative;max-width:920px;height:480px;margin:0 auto;border:1px solid #e7e7e4;background:#fff;overflow:hidden}
.head{height:56px;border-bottom:1px solid #e7e7e4;padding:17px 20px;font-weight:600}
.row{margin:0 20px;padding:18px 0;border-bottom:1px solid #e7e7e4;width:56%}.row b{display:block}.row span{color:#6f7476}.row.hot{background:#fdeee7}
#fly{position:absolute;width:120px;left:0;top:0;transition:transform 1.3s cubic-bezier(.45,.05,.25,1);cursor:pointer}
#bob{animation:bob 2.8s ease-in-out infinite}@keyframes bob{50%{translate:0 -9px}}
#lean{transition:rotate .5s}
#say{position:absolute;background:#17191a;color:#fff;border-radius:10px;padding:10px 14px;max-width:230px;opacity:0;transition:opacity .3s;pointer-events:none}#say.on{opacity:1}
.bar{max-width:920px;margin:12px auto;display:flex;gap:8px;flex-wrap:wrap}.bar button{font:inherit;border:1px solid #e7e7e4;background:#fff;border-radius:8px;padding:8px 14px;cursor:pointer}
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
<div class="app" id="app"><div class="head">Today</div><div class="row" id="r1"><b>ORB-540 Migrate payment provider keys</b><span>Blocked for 3 days.</span></div><div class="row" id="r2"><b>Pull request waiting for review</b><span>Opened 2 days ago.</span></div><div class="row" id="r3"><b>3 retro tasks are still open</b><span>Planning is on Sunday.</span></div>
<div id="say"></div><div id="fly"><div id="lean"><div id="bob"><div id="m" class="idle"><svg class="m" viewBox="0 0 120 140" aria-hidden="true"><g class="all"><g class="tail" ><path d="M78 104C104 108 112 132 96 138C84 142 82 126 93 126" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="10.2"/><path d="M78 104C104 108 112 132 96 138C84 142 82 126 93 126" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="7"/></g><ellipse cx="60" cy="96" rx="25" ry="27" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><ellipse cx="60" cy="101" rx="15" ry="18" fill="#f3d3ac"/><ellipse cx="45" cy="121" rx="12" ry="7" fill="#6f4228" stroke="#452514" stroke-width="1.6"/><ellipse cx="75" cy="121" rx="12" ry="7" fill="#6f4228" stroke="#452514" stroke-width="1.6"/><g class="head"><circle cx="24" cy="46" r="14" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><circle cx="24" cy="46" r="7.5" fill="#f3d3ac" /><circle cx="96" cy="46" r="14" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><circle cx="96" cy="46" r="7.5" fill="#f3d3ac" /><circle cx="60" cy="46" r="34" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><path d="M54 13Q60 2 68 10Q62 9 63 14Z" fill="#8a5634" stroke="#452514" stroke-width="1.6" stroke-linejoin="round"/><path d="M60 31C52 20 32 25 35 43C36 49 37 50 36 56C35 72 48 77 60 77S85 72 84 56C83 50 84 49 85 43C88 25 68 20 60 31Z" fill="#f3d3ac"/><g class="eyes"><ellipse cx="49" cy="46" rx="5" ry="7" fill="#24160f"/><circle cx="51" cy="43" r="1.8" fill="#fff"/><ellipse cx="71" cy="46" rx="5" ry="7" fill="#24160f"/><circle cx="73" cy="43" r="1.8" fill="#fff"/></g><g class="shut" fill="none" stroke="#24160f" stroke-width="2.5" stroke-linecap="round"><path d="M43 47q6 5 12 0"/><path d="M65 47q6 5 12 0"/></g><g fill="#f19a85" opacity=".6"><ellipse cx="42" cy="58" rx="5" ry="3"/><ellipse cx="78" cy="58" rx="5" ry="3"/></g><circle cx="56.5" cy="57" r="1.4" fill="#6f4228"/><circle cx="63.5" cy="57" r="1.4" fill="#6f4228"/><path class="smile" d="M50 64q10 8 20 0" fill="none" stroke="#24160f" stroke-width="2.5" stroke-linecap="round"/><ellipse class="o" cx="60" cy="67" rx="4.5" ry="5" fill="#24160f"/><g class="grin"><path d="M48 62q12 18 24 0z" fill="#24160f"/><path d="M54 69q6 7 12 0q-6-4-12 0z" fill="#f07a6a"/></g></g><g class="armL"><g ><path d="M42 82Q28 92 30 108" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="13.2"/><path d="M42 82Q28 92 30 108" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="10"/></g><circle cx="30" cy="109" r="7" fill="#f3d3ac" stroke="#452514" stroke-width="1.6"/></g><g class="armR"><g ><path d="M78 82Q92 92 90 108" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="13.2"/><path d="M78 82Q92 92 90 108" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="10"/></g><circle cx="90" cy="109" r="7" fill="#f3d3ac" stroke="#452514" stroke-width="1.6"/><g class="banana"><path d="M86 106Q104 112 106 92Q98 104 88 100Z" fill="#ffd23f" stroke="#452514" stroke-width="1.6" stroke-linejoin="round"/></g></g><g transform="translate(-17 -6)"><g class="bang"><circle cx="119" cy="20" r="12" fill="#f97316" stroke="#fff" stroke-width="2.5"/><rect x="117.2" y="12" width="3.6" height="10" rx="1.8" fill="#fff"/><circle cx="119" cy="26" r="2.2" fill="#fff"/></g></g><g transform="translate(-14 -6)" fill="#0f6f68" font-weight="800" font-family="system-ui"><text class="z" x="110" y="30" font-size="16">z</text><text class="z z2" x="121" y="18" font-size="22">Z</text></g><g transform="scale(.86 1)"><g class="confetti"><rect x="8" y="8" width="5" height="9" rx="1" fill="#f97316"/><rect x="34" y="-2" width="5" height="9" rx="1" fill="#0f6f68"/><rect x="68" y="-12" width="5" height="9" rx="1" fill="#2b57b8"/><rect x="98" y="-2" width="5" height="9" rx="1" fill="#ffd23f"/><rect x="128" y="10" width="5" height="9" rx="1" fill="#c2410c"/><rect x="16" y="28" width="5" height="9" rx="1" fill="#6d3fa6"/></g></g></g></svg></div></div></div></div></div>
<div class="bar"><button data-a="tell">Tell me something</button><button data-a="tour">Show me around</button><button data-a="party">Sprint done!</button><button data-a="sleep">Nap</button></div>
<script>
const $ = (i) => document.getElementById(i);
let x = 770, y = 340, run = 0;
const home = [770, 340];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function mood(k) { $("m").className = k; }
async function go(tx, ty) {
  $("lean").style.rotate = (tx < x ? -12 : 12) + "deg";
  x = tx; y = ty; $("fly").style.transform = `translate(${x}px,${y}px)`;
  await wait(1300); $("lean").style.rotate = "0deg";
}
function say(t) { const s = $("say"); s.innerHTML = t || ""; s.classList.toggle("on", !!t); if (t) { s.style.left = x - 230 + "px"; s.style.top = y + 20 + "px"; } }
const hot = (id) => { for (const r of document.querySelectorAll(".row")) r.classList.toggle("hot", r.id === id); };
const at = (id) => [$("app").clientWidth - 340, $(id).offsetTop - 30];
async function act(a) {
  const me = ++run; say(); hot(); mood("idle");
  if (a === "tell") { await go(...at("r2")); if (me !== run) return; mood("alert"); hot("r2"); say("A review has waited <b>2 days</b>."); }
  if (a === "tour") for (const [id, t] of [["r1", "Start here: what is stuck."], ["r2", "Then who is waiting."], ["r3", "And what to close before planning."]]) {
    await go(...at(id)); if (me !== run) return; mood("point"); hot(id); say(t); await wait(2200); if (me !== run) return; say(); hot(); mood("idle"); }
  if (a === "party") { await go($("app").clientWidth / 2 - 60, 150); if (me !== run) return; mood("party"); await wait(2600); }
  if (a === "sleep") { await go(...home); if (me === run) mood("sleep"); return; }
  if (a === "tour" || a === "party") { if (me !== run) return; mood("idle"); say(); await go(...home); }
}
for (const b of document.querySelectorAll(".bar button")) b.onclick = () => act(b.dataset.a);
$("fly").onclick = () => act("tell");
$("fly").style.transform = `translate(${x}px,${y}px)`;
</script>
```
