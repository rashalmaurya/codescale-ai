// @ts-nocheck
// CodeScale AI VS Code extension (all 12 tools wired up).
const vscode = require('vscode');
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

function getRobotSVG(mood) {
    mood = mood || 'happy';
    const themes = {
        happy:    { acc: '#5ee6ff', eye: '#fffbe0', bulb: '#e3c4ff' },
        thinking: { acc: '#5ee6ff', eye: '#e4f8ff', bulb: '#bfe8ff' },
        worried:  { acc: '#ffcf6e', eye: '#ffefc2', bulb: '#ffe3a8' },
        sad:      { acc: '#ff8fb0', eye: '#ffe0e8', bulb: '#ffb8c8' }
    };
    const t = themes[mood] || themes.happy;
    const acc = t.acc;
    const eyeC = t.eye;
    const ln = '#bfb1ee';
    const mirror = (s) => `<g transform="translate(394 0) scale(-1 1)">${s}</g>`;

    const leg = `
      <rect x="108" y="426" width="78" height="92" rx="28" fill="url(#limbG)" stroke="${ln}" stroke-width="1.5"/>
      <rect x="126" y="468" width="32" height="11" rx="5.5" fill="${acc}" class="led" filter="url(#glow)"/>
      <path d="M 118 486 L 176 486 L 166 508 L 128 508 Z" fill="url(#lavG)"/>
      <path d="M 112 504 Q 147 512 182 504" stroke="${ln}" stroke-width="1.5" fill="none"/>
      <path d="M 102 556 Q 98 518 134 514 L 160 514 Q 192 516 188 552 L 188 568 Q 188 580 176 580 L 114 580 Q 102 580 102 568 Z" fill="url(#bootG)" stroke="${ln}" stroke-width="1.5"/>
      <path d="M 102 562 L 188 562 L 188 568 Q 188 580 176 580 L 114 580 Q 102 580 102 568 Z" fill="url(#lavG)"/>
      <rect x="114" y="568" width="50" height="5" rx="2.5" fill="#ffe0f6" class="led" filter="url(#glow)"/>
      <ellipse cx="128" cy="532" rx="16" ry="6" fill="#fff" opacity=".6" transform="rotate(-14 128 532)"/>`;

    const earR = `
      <ellipse cx="352" cy="208" rx="29" ry="60" fill="url(#lavG)" stroke="#9a85de" stroke-width="2"/>
      <ellipse cx="350" cy="208" rx="22" ry="50" fill="#e8ecff" stroke="#c7c0f3" stroke-width="1.5"/>
      <ellipse cx="354" cy="208" rx="16" ry="38" fill="#f6c6e6" stroke="#e8a9d6" stroke-width="1.5"/>
      <ellipse cx="356" cy="208" rx="10" ry="29" fill="#eafcff" stroke="${acc}" stroke-width="4" class="led" filter="url(#glow)"/>
      <ellipse cx="356" cy="208" rx="5" ry="20" fill="${acc}" class="led" opacity=".8"/>
      <ellipse cx="338" cy="172" rx="7" ry="3.5" fill="#fff" opacity=".5" transform="rotate(-50 338 172)"/>`;

    const antenna = (bx, by, tx, ty, cls) => `
      <g class="${cls}">
        <line x1="${bx}" y1="${by}" x2="${tx}" y2="${ty}" stroke="#b7a3ea" stroke-width="8" stroke-linecap="round"/>
        <circle class="bulb" cx="${tx}" cy="${ty}" r="26" fill="${t.bulb}" filter="url(#blur10)"/>
        <circle cx="${tx}" cy="${ty}" r="22" fill="url(#sphereG)" stroke="#a68ee0" stroke-width="1.5"/>
        <ellipse cx="${tx - 7}" cy="${ty - 8}" rx="7" ry="5" fill="#fff" opacity=".7"/>
      </g>`;

    const eyeH = { happy: 54, thinking: 54, worried: 48, sad: 44 }[mood] || 54;
    const eye = (cls, cx, cy) => `
      <g class="${cls}"><g class="pupil">
        <ellipse cx="${cx}" cy="${cy}" rx="30" ry="${eyeH / 2 + 12}" fill="${eyeC}" opacity=".4" filter="url(#blur10)"/>
        <rect x="${cx - 19}" y="${cy - eyeH / 2}" width="38" height="${eyeH}" rx="19" fill="${eyeC}" filter="url(#eyeGlow)"/>
        <ellipse cx="${cx - 5}" cy="${cy - eyeH / 2 + 13}" rx="5.5" ry="8" fill="#fff" opacity=".8"/>
      </g></g>`;

    const star = (cx, cy, s, d) => `<path class="spark" style="animation-delay:${d}s" d="M ${cx} ${cy - s} Q ${cx} ${cy} ${cx + s} ${cy} Q ${cx} ${cy} ${cx} ${cy + s} Q ${cx} ${cy} ${cx - s} ${cy} Q ${cx} ${cy} ${cx} ${cy - s} Z" fill="#ffd98a"/>`;

    const g = `stroke="${eyeC}" fill="none" stroke-linecap="round" filter="url(#glow)"`;
    const mouths = {
        happy:    `<path d="M 160 232 Q 174 247 188 232" stroke-width="4.5" ${g}/>`,
        thinking: `<circle cx="174" cy="240" r="5" stroke-width="3.5" ${g}/>`,
        worried:  `<path d="M 156 240 Q 165 232 174 240 T 192 240" stroke-width="3.5" ${g}/>`,
        sad:      `<path d="M 158 246 Q 174 230 190 246" stroke-width="4.5" ${g}/>`
    };
    const brows = {
        happy: '',
        thinking: `<path d="M 214 170 Q 238 156 264 168" stroke-width="5.5" ${g}/>`,
        worried:  `<path d="M 86 182 L 140 168 M 266 178 L 212 164" stroke-width="5.5" ${g}/>`,
        sad:      `<path d="M 84 190 L 142 164 M 268 186 L 210 160" stroke-width="5.5" ${g}/>`
    };
    const extras = {
        happy: star(12, 120, 12, 0) + star(386, 130, 11, 0.6) + star(356, 66, 9, 1.1),
        thinking: `<circle class="dot" cx="338" cy="62" r="5.5" fill="#cfc3ee" style="animation-delay:0s"/>
                   <circle class="dot" cx="358" cy="62" r="5.5" fill="#cfc3ee" style="animation-delay:.25s"/>
                   <circle class="dot" cx="378" cy="62" r="5.5" fill="#cfc3ee" style="animation-delay:.5s"/>`,
        worried: `<path class="sweat" d="M 322 98 Q 338 124 322 136 Q 306 124 322 98 Z" fill="#cdeeff" stroke="#8fd0ee" stroke-width="2"/>`,
        sad: `<path class="tear" d="M 106 256 Q 118 276 106 288 Q 94 276 106 256 Z" fill="#cdeeff" stroke="#8fd0ee" stroke-width="2"/>`
    };
    const blush = { happy: 0.55, thinking: 0.4, worried: 0.3, sad: 0.2 }[mood] || 0.4;

    const armDown = `
  <ellipse cx="279" cy="354" rx="25" ry="22" fill="url(#lavG)"/>
  <g class="arm-rest">
    <rect x="272" y="362" width="58" height="76" rx="24" fill="url(#limbG)" stroke="${ln}" stroke-width="1.5" transform="rotate(-16 301 400)"/>
    <path d="M 282 376 Q 302 372 322 380" stroke="${ln}" stroke-width="1.5" fill="none"/>
    <ellipse cx="318" cy="438" rx="17" ry="16" fill="url(#lavG)"/>
    <circle cx="308" cy="451" r="5.5" fill="#a893e6"/>
    <circle cx="318" cy="454" r="5.5" fill="#a893e6"/>
    <circle cx="328" cy="450" r="5.5" fill="#a893e6"/>
  </g>
`;

    return `<svg class="robot-svg" width="200" height="295" viewBox="0 0 400 590" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="helmG" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f9f6ff"/><stop offset=".42" stop-color="#e2e4fc"/>
      <stop offset=".72" stop-color="#bfd9f8"/><stop offset="1" stop-color="#cdbdf2"/>
    </linearGradient>
    <linearGradient id="visorG" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#b3a3ec"/><stop offset=".55" stop-color="#d3bff2"/><stop offset="1" stop-color="#f7c3dd"/>
    </linearGradient>
    <linearGradient id="bodyG" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fcfaff"/><stop offset=".55" stop-color="#d8e0fb"/><stop offset="1" stop-color="#c2b4f1"/>
    </linearGradient>
    <linearGradient id="limbG" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fbf9ff"/><stop offset=".6" stop-color="#d9e2fb"/><stop offset="1" stop-color="#bfb5f0"/>
    </linearGradient>
    <linearGradient id="lavG" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#cdbdf5"/><stop offset="1" stop-color="#9f89e0"/>
    </linearGradient>
    <linearGradient id="bootG" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fdfbff"/><stop offset=".7" stop-color="#dcdbfb"/><stop offset="1" stop-color="#c9bdf3"/>
    </linearGradient>
    <radialGradient id="sphereG" cx=".35" cy=".3" r=".8">
      <stop offset="0" stop-color="#e9dcfd"/><stop offset=".6" stop-color="#bba2ee"/><stop offset="1" stop-color="#9a82dc"/>
    </radialGradient>
    <filter id="glow" filterUnits="userSpaceOnUse" x="-100" y="-100" width="600" height="800"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="eyeGlow" filterUnits="userSpaceOnUse" x="-100" y="-100" width="600" height="800"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="blur6" filterUnits="userSpaceOnUse" x="-100" y="-100" width="600" height="800"><feGaussianBlur stdDeviation="6"/></filter>
    <filter id="blur10" filterUnits="userSpaceOnUse" x="-100" y="-100" width="600" height="800"><feGaussianBlur stdDeviation="10"/></filter>
  </defs>

  <ellipse cx="197" cy="582" rx="122" ry="9" fill="#9a82dc" opacity=".35" filter="url(#blur6)"/>

  ${leg}
  ${mirror(leg)}

  <ellipse cx="150" cy="446" rx="24" ry="14" fill="url(#lavG)"/>
  <ellipse cx="244" cy="446" rx="24" ry="14" fill="url(#lavG)"/>

  <path d="M 124 344 Q 118 330 142 328 L 252 328 Q 276 330 268 346 L 262 410 Q 258 452 230 462 L 162 462 Q 134 452 128 410 Z" fill="url(#bodyG)" stroke="${ln}" stroke-width="1.5"/>
  <path d="M 146 361 L 157 373 L 166 373 M 242 361 L 231 373 L 222 373" stroke="#b7a8ea" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <g class="heart">
    <rect x="166" y="367" width="56" height="10" rx="5" fill="${acc}" filter="url(#glow)"/>
    <rect x="172" y="369" width="22" height="3" rx="1.5" fill="#fff" opacity=".7"/>
  </g>
  <path d="M 136 404 Q 196 424 258 404" stroke="${ln}" stroke-width="1.5" fill="none"/>
  <circle cx="152" cy="392" r="3" fill="#f3edfd" stroke="${ln}"/>
  <circle cx="240" cy="392" r="3" fill="#f3edfd" stroke="${ln}"/>

  <rect x="150" y="318" width="90" height="26" rx="12" fill="url(#lavG)"/>
  <path d="M 170 324 L 220 324 L 212 336 L 178 336 Z" fill="#cbbcf3"/>

  ${armDown}
  ${mirror(armDown)}

  ${antenna(106, 98, 84, 61, 'ant-l')}
  ${antenna(288, 86, 308, 43, 'ant-r')}

  <ellipse cx="30" cy="200" rx="20" ry="48" fill="url(#lavG)"/>
  <ellipse cx="26" cy="200" rx="10" ry="34" fill="#e1ecff" opacity=".8"/>

  <path d="M 24 192 C 24 114 96 68 190 68 C 284 68 354 112 354 190 C 354 262 292 320 190 320 C 90 320 24 264 24 192 Z" fill="url(#helmG)" stroke="#cdbdf0" stroke-width="2"/>
  <ellipse cx="106" cy="98" rx="11" ry="5" fill="#b7a3ea"/>
  <ellipse cx="286" cy="86" rx="11" ry="5" fill="#a68ee0"/>
  <ellipse cx="108" cy="104" rx="46" ry="14" fill="#fff" opacity=".7" transform="rotate(-24 108 104)" filter="url(#blur6)"/>

  ${earR}

  <rect x="62" y="116" width="236" height="184" rx="84" fill="#9d86d8" opacity=".28" filter="url(#blur6)" transform="translate(0 6)"/>
  <rect x="62" y="116" width="236" height="184" rx="84" fill="url(#visorG)" stroke="#eef1ff" stroke-width="10"/>
  <rect x="62" y="116" width="236" height="184" rx="84" fill="none" stroke="#e8b9e4" stroke-width="1.8" opacity=".8"/>
  <path d="M 84 150 Q 104 126 160 124 Q 122 134 102 172 Z" fill="#fff" opacity=".4"/>
  <rect x="196" y="119" width="30" height="3" rx="1.5" fill="${acc}" opacity=".7"/>

  <ellipse cx="102" cy="268" rx="22" ry="12" fill="#ff9fc4" opacity="${blush}" filter="url(#blur6)"/>
  <ellipse cx="258" cy="258" rx="22" ry="12" fill="#ff9fc4" opacity="${blush}" filter="url(#blur6)"/>
  <path d="M 90 262 L 86 272 M 98 260 L 94 270 M 262 250 L 266 260 M 270 252 L 274 262" stroke="#ffd3e8" stroke-width="2.4" stroke-linecap="round" opacity=".85"/>

  ${eye('eye-l', 116, 222)}
  ${eye('eye-r', 236, 218)}
  ${brows[mood] || ''}
  ${mouths[mood] || mouths.happy}
  ${extras[mood] || ''}
</svg>`;
}

const CSS = String.raw`*{box-sizing:border-box;margin:0;padding:0}
::-webkit-scrollbar{width:4px}
::-webkit-scrollbar-track{background:#0a0a08}
::-webkit-scrollbar-thumb{background:#333028;border-radius:2px}
body{
  font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
  background:#0d0d0b;
  color:#c8c0b0;
  font-size:13px;
}

/* HERO */
.hero{
  background:linear-gradient(160deg,#1a1814 0%,#141210 100%);
  margin:12px;
  border-radius:20px;
  padding:28px 20px 24px;
  text-align:center;
  border:1px solid #2a2820;
  position:relative;
  overflow:hidden;
}
.hero::before{
  content:'';
  position:absolute;
  top:-40px;left:50%;
  transform:translateX(-50%);
  width:200px;height:200px;
  background:radial-gradient(circle,#2a2418 0%,transparent 70%);
  pointer-events:none;
}
.robot-wrap{
  display:inline-block;
  animation:bob 3.2s ease-in-out infinite;
  cursor:pointer;
  filter:drop-shadow(0 14px 24px rgba(0,0,0,0.5));
  position:relative;z-index:1;
  max-width:100%;
}
.robot-svg{display:block;max-width:100%;height:auto;transform-origin:50% 97%;animation:wiggle 2.6s ease-in-out infinite}
.robot-wrap:hover .robot-svg{animation:wiggleFast 0.5s ease-in-out infinite}
@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}
@keyframes wiggle{0%,100%{transform:rotate(-2.5deg)}50%{transform:rotate(2.5deg)}}
@keyframes wiggleFast{0%,100%{transform:rotate(-5deg) scale(1.03)}50%{transform:rotate(5deg) scale(1.03)}}
.eye-l,.eye-r{animation:blink 4s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
.eye-r{animation-delay:.12s}
@keyframes blink{0%,90%,100%{transform:scaleY(1)}94%{transform:scaleY(0.06)}}
.wave{transform-box:fill-box;transform-origin:82% 90%;animation:wave 1.3s ease-in-out infinite}
@keyframes wave{0%,100%{transform:rotate(-16deg)}50%{transform:rotate(16deg)}}
.arm-rest{transform-box:fill-box;transform-origin:50% 5%;animation:armSway 2.6s ease-in-out infinite}
@keyframes armSway{0%,100%{transform:rotate(2.5deg)}50%{transform:rotate(-2.5deg)}}
.ant-l,.ant-r{transform-box:fill-box;transform-origin:50% 100%;animation:antSway 2.2s ease-in-out infinite}
.ant-r{animation-delay:-1.1s}
@keyframes antSway{0%,100%{transform:rotate(-7deg)}50%{transform:rotate(7deg)}}
.bulb{animation:bulb 1.8s ease-in-out infinite}
@keyframes bulb{0%,100%{opacity:.25}50%{opacity:.65}}
.led{animation:led 2s ease-in-out infinite}
@keyframes led{0%,100%{opacity:.7}50%{opacity:1}}
.heart{transform-box:fill-box;transform-origin:center;animation:pulse 1.6s ease-in-out infinite}
@keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.12)}}
.pupil{transform-box:fill-box;transform-origin:center}
.mood-thinking .pupil{animation:look 2.4s ease-in-out infinite}
@keyframes look{0%,100%{transform:translate(8px,-8px)}35%{transform:translate(-8px,-6px)}70%{transform:translate(6px,4px)}}
.dot{animation:dotPulse 1.2s ease-in-out infinite}
@keyframes dotPulse{0%,100%{opacity:.2}50%{opacity:1}}
.spark{transform-box:fill-box;transform-origin:center;animation:twinkle 1.8s ease-in-out infinite}
@keyframes twinkle{0%,100%{opacity:.25;transform:scale(.6)}50%{opacity:1;transform:scale(1.1)}}
.mood-worried .robot-svg{animation-duration:1.2s}
.mood-worried .wave{animation-duration:.6s}
.sweat{animation:sweatBob 1.6s ease-in-out infinite}
@keyframes sweatBob{0%,100%{transform:translateY(0)}50%{transform:translateY(8px)}}
.mood-sad .robot-svg{animation:shake 3s ease-in-out infinite}
@keyframes shake{0%,68%,100%{transform:rotate(0)}72%{transform:rotate(-4deg)}76%{transform:rotate(4deg)}80%{transform:rotate(-4deg)}84%{transform:rotate(4deg)}88%{transform:rotate(0)}}
.tear{animation:tear 2.2s ease-in infinite}
@keyframes tear{0%{opacity:0;transform:translateY(-6px)}20%{opacity:1}100%{opacity:0;transform:translateY(26px)}}
.hero h1{
  font-size:1.5em;
  font-weight:900;
  color:#f0ebe0;
  letter-spacing:2px;
  margin:14px 0 8px;
  text-transform:uppercase;
}
.hero p{
  color:#6a6358;
  font-size:0.82em;
  line-height:1.6;
  margin-bottom:20px;
}
.inspect-btn{
  display:inline-flex;
  align-items:center;
  justify-content:center;
  width:48px;height:48px;
  border-radius:50%;
  background:#2a2418;
  border:2px solid #4a4030;
  cursor:pointer;
  font-size:1.4em;
  color:#f0ebe0;
  margin-bottom:8px;
  transition:all 0.2s;
}
.inspect-btn:hover{background:#3a3428;border-color:#6a5a40;transform:scale(1.08)}
.inspect-label{
  font-size:0.72em;
  letter-spacing:2px;
  color:#6a6358;
  text-transform:uppercase;
  font-weight:700;
}
.inspect-sub{
  font-size:0.7em;
  color:#3a3828;
  margin-top:4px;
}

/* SECTION */
.section{margin:0 12px 12px}
.section-header{
  display:flex;
  align-items:center;
  justify-content:space-between;
  background:#141210;
  border-radius:14px 14px 0 0;
  padding:14px 18px;
  border:1px solid #2a2820;
  border-bottom:none;
}
.section-title{
  font-weight:900;
  font-size:0.95em;
  letter-spacing:1.5px;
  text-transform:uppercase;
  color:#f0ebe0;
}
.section-body{
  background:#111008;
  border:1px solid #2a2820;
  border-radius:0 0 14px 14px;
  padding:14px;
}
.section-sub{
  background:#141210;
  border:1px solid #2a2820;
  border-bottom:none;
  padding:6px 18px;
}
.section-sub span{
  font-size:0.7em;
  color:#5a5248;
  text-transform:uppercase;
  letter-spacing:1.5px;
  font-weight:700;
}

/* STATS */
.stats-row{display:flex;gap:8px;margin-bottom:14px}
.stat{
  flex:1;
  background:#1a1814;
  border-radius:10px;
  padding:12px 8px;
  text-align:center;
  border:1px solid #2a2820;
}
.stat-num{font-size:1.8em;font-weight:900;line-height:1}
.stat-lbl{font-size:0.68em;color:#5a5248;text-transform:uppercase;letter-spacing:1px;margin-top:4px}

/* RESULT CARDS */
.result-card{padding:10px 12px;margin-bottom:8px;border-radius:8px}
.tag{background:#1a1814;color:#6a6358;padding:1px 7px;border-radius:3px;font-size:0.7em;border:1px solid #2a2820}
.complexity-badge{
  display:inline-block;
  background:#1a1814;
  border:1px solid #4a4030;
  border-radius:8px;
  padding:6px 14px;
  font-size:0.82em;
  color:#c8a848;
  margin-bottom:14px;
  letter-spacing:0.5px;
}

/* TOOLS GRID */
.tools-grid{
  display:grid;
  grid-template-columns:1fr 1fr;
  gap:8px;
}
.tool-card{
  background:#1a1814;
  border:1px solid #2a2820;
  border-radius:12px;
  padding:16px 12px;
  cursor:pointer;
  transition:all 0.18s;
  text-align:left;
}
.tool-card:hover{
  background:#222018;
  border-color:#4a4030;
  transform:translateY(-2px);
  box-shadow:0 4px 12px rgba(0,0,0,0.4);
}
.tool-label{
  font-size:0.65em;
  font-weight:800;
  letter-spacing:1px;
  text-transform:uppercase;
  color:#c8b898;
  margin-bottom:12px;
  line-height:1.4;
}
.tool-icon{font-size:1.5em;line-height:1}

/* CHAT */
.chat-target{
  display:flex;
  align-items:center;
  gap:8px;
  margin-bottom:12px;
  flex-wrap:wrap;
}
.target-label{font-size:0.72em;color:#5a5248;text-transform:uppercase;letter-spacing:1px}
.target-badge{
  background:#1a1814;
  border:1px solid #3a3828;
  border-radius:20px;
  padding:3px 12px;
  font-size:0.75em;
  color:#c8b898;
}
.change-btn{
  background:transparent;
  border:1px solid #3a3828;
  border-radius:20px;
  padding:3px 12px;
  font-size:0.72em;
  color:#6a6358;
  cursor:pointer;
  letter-spacing:0.5px;
  font-weight:700;
  text-transform:uppercase;
}
.change-btn:hover{border-color:#5a5248;color:#9a9080}
.chat-hint{
  background:#1a1814;
  border-radius:10px;
  padding:14px;
  font-size:0.8em;
  color:#4a4838;
  text-align:center;
  margin-bottom:10px;
  line-height:1.6;
  border:1px solid #222018;
}
.chat-input{
  width:100%;
  background:#1a1814;
  border:1px solid #2a2820;
  border-radius:10px;
  padding:12px 14px;
  font-size:0.82em;
  color:#c8c0b0;
  resize:vertical;
  min-height:65px;
  margin-bottom:10px;
  font-family:inherit;
  transition:border 0.2s;
}
.chat-input:focus{outline:none;border-color:#4a4030}
.chat-input::placeholder{color:#2a2820}
.chat-actions{display:flex;gap:8px;justify-content:flex-end}
.btn-attach{
  background:transparent;
  border:1px solid #3a3828;
  border-radius:8px;
  padding:7px 16px;
  font-size:0.75em;
  color:#6a6358;
  cursor:pointer;
  font-weight:700;
  letter-spacing:0.5px;
}
.btn-attach:hover{border-color:#5a5248;color:#9a9080}
.btn-generate{
  background:#c8b080;
  border:none;
  border-radius:8px;
  padding:7px 18px;
  font-size:0.75em;
  font-weight:900;
  color:#0d0d0b;
  cursor:pointer;
  letter-spacing:1px;
  text-transform:uppercase;
  transition:all 0.18s;
}
.btn-generate:hover{background:#d8c090;transform:translateY(-1px)}

.empty-msg{color:#3a3828;text-align:center;padding:16px;font-size:0.82em}`;
const EXTRA_CSS = String.raw`.tool-card.busy{border-color:#c8b080;animation:busyPulse 1.1s ease-in-out infinite}
@keyframes busyPulse{0%,100%{opacity:.55}50%{opacity:1}}
.busy-note{margin-top:10px;font-size:0.75em;color:#c8b080;letter-spacing:1px;text-transform:uppercase;font-weight:700}
.chip{font-size:0.65em;font-weight:800;letter-spacing:1px;text-transform:uppercase;padding:3px 10px;border-radius:20px;border:1px solid}
.chip-ok{color:#6fbf6d;border-color:#2f5a2e;background:#0e1a0e}
.chip-warn{color:#d4a847;border-color:#5a4a1e;background:#1e1a0e}
.chip-error{color:#d86a6a;border-color:#5a2424;background:#1e0e0e}
.out-text{color:#b0a898;font-size:0.82em;line-height:1.6;margin-bottom:10px}
.out-code{background:#0b0a08;border:1px solid #2a2820;border-radius:8px;padding:10px 12px;font-family:Consolas,'Courier New',monospace;font-size:0.75em;color:#c8c0b0;overflow:auto;max-height:340px;white-space:pre;margin-bottom:10px}
.tbl-wrap{overflow-x:auto;margin-bottom:10px}
table.out-table{width:100%;border-collapse:collapse;font-size:0.76em}
.out-table th{text-align:left;color:#6a6358;text-transform:uppercase;letter-spacing:1px;font-size:0.85em;padding:6px 8px;border-bottom:1px solid #2a2820;white-space:nowrap}
.out-table td{padding:6px 8px;border-bottom:1px solid #1c1a14;color:#c8c0b0;vertical-align:top;word-break:break-word}
.tag.goto{cursor:pointer}
.tag.goto:hover{border-color:#6a5a40;color:#c8b898}
.out-actions{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 10px}
.btn-act{background:#2a2418;border:1px solid #4a4030;border-radius:8px;padding:6px 14px;font-size:0.74em;font-weight:800;color:#e0d4b8;cursor:pointer;letter-spacing:0.5px}
.btn-act:hover{background:#3a3428;border-color:#6a5a40}
.chat-log{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}
.msg{border-radius:10px;padding:10px 12px;font-size:0.82em;line-height:1.55;border:1px solid #222018}
.msg p{margin-bottom:6px}
.msg-user{background:#2a2418;color:#e0d4b8;align-self:flex-end;max-width:90%}
.msg-bot{background:#1a1814;color:#b0a898}
.msg-err{border-color:#5a2424;color:#d86a6a}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.attach-chip{background:#1a1814;border:1px solid #3a3828;border-radius:20px;padding:2px 10px;font-size:0.72em;color:#c8b898}
.attach-chip b{cursor:pointer;margin-left:4px;color:#d86a6a}
.guide{background:#14120e;border:1px solid #2a2820;border-radius:14px;padding:14px 18px;margin-bottom:14px}
.guide-title{font-size:0.82em;font-weight:800;color:#e0d4b8;margin-bottom:8px}
.guide ol{margin-left:18px;color:#b0a898;font-size:0.8em;line-height:1.7}
.guide b{color:#e0d4b8}
.target-bar{margin-bottom:14px}
.group-title{font-size:0.78em;font-weight:800;color:#e0d4b8;letter-spacing:0.5px;margin:14px 0 8px}
.group-title:first-child{margin-top:0}
.group-hint{font-weight:500;color:#6a6358}
.tool-desc{font-size:0.74em;color:#9a9282;line-height:1.45;margin:6px 0 10px;text-transform:none;letter-spacing:0;font-weight:400}
.tool-foot{display:flex;align-items:center;justify-content:space-between;gap:8px}
.fn-tag{font-size:0.62em;color:#8a8270;border:1px solid #3a3828;border-radius:20px;padding:2px 8px;white-space:nowrap}
.start-tag{font-size:0.8em;background:#2f5a2e;color:#b8e8b6;border-radius:20px;padding:1px 8px;margin-left:6px;letter-spacing:0.5px;vertical-align:middle}
.plain-box{background:#1a1a10;border:1px solid #4a4420;border-radius:10px;padding:10px 14px;margin-bottom:12px;color:#e8e0c8;font-size:0.85em;line-height:1.6}
.plain-tag{display:block;font-size:0.72em;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#d4b84a;margin-bottom:4px}
.next-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:6px;padding-top:12px;border-top:1px solid #222018}
.next-label{font-size:0.74em;font-weight:800;color:#8a8270;letter-spacing:0.5px;text-transform:uppercase}
.tool-card{display:flex;flex-direction:column}
.tool-label{margin-bottom:0}
.tool-foot{margin-top:auto}
.target-bar{margin-top:0}
.project-card{background:#14160f;border:1px solid #2f4a2a;border-radius:12px;padding:12px 14px;margin:8px 0 4px}
.project-title{font-size:0.88em;font-weight:800;color:#e0d4b8;display:flex;align-items:center;gap:8px}
.project-path{font-size:0.7em;color:#6a6358;margin:2px 0 10px;word-break:break-all}
.file-list{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.file-chip{background:#1a1814;border:1px solid #3a3828;border-radius:8px;padding:3px 9px;font-size:0.72em;color:#c8b898;cursor:pointer}
.file-chip:hover{border-color:#6a5a40;color:#e0d4b8}
.file-chip i{color:#6a6358;font-style:normal;margin-left:4px}
.btn-run{background:#2f5a2e;border:1px solid #4a8a48;border-radius:8px;padding:8px 18px;font-size:0.8em;font-weight:800;color:#d8f4d6;cursor:pointer;letter-spacing:0.5px}
.btn-run:hover{background:#3a6e39}
.example-chip{background:#1a1814;border:1px solid #3a3828;border-radius:20px;padding:5px 12px;font-size:0.76em;color:#c8b898;cursor:pointer}
.example-chip:hover{border-color:#6a5a40;color:#e0d4b8}
.warn-line{color:#d4a847;font-size:0.78em;margin-top:6px}
.msg-att{margin-top:6px;font-size:0.72em;color:#b0a080}
`;

const HARNESS_PY = String.raw`# CodeScale AI harness: reads ONE json request on stdin, writes ONE json line on stdout.
import sys, json, ast, io, os, time, random, copy, math, threading, ctypes, traceback
import contextlib, importlib.util, builtins, re, zlib, unittest

REAL_OUT = sys.stdout
sys.setrecursionlimit(20000)
for _sz in (128, 64, 32):
    try:
        threading.stack_size(_sz * 1024 * 1024)
        break
    except Exception:
        pass

SIZE_NAMES = {'n', 'num', 'number', 'count', 'size', 'limit', 'length', 'depth', 'steps', 'iterations',
              'm', 'amount', 'total', 'digits', 'rows', 'cols', 'terms', 'upto', 'max_n'}
STR_NAMES = {'s', 'text', 'string', 'word', 'sentence', 'line', 'name', 'st', 'txt', 's1', 's2',
             'word1', 'word2', 'phrase', 'haystack', 'pattern'}
MATRIX_NAMES = {'matrix', 'grid', 'board', 'mat', 'table', 'image'}
SCALAR_NAMES = {'target', 'key', 'val', 'value', 'item', 'needle', 'elem', 'element', 'x', 'y',
                'query', 'search', 'goal', 'k', 'v', 'start', 'source', 'src', 'node'}
DICT_NAMES = {'d', 'dic', 'dict', 'mapping', 'counts', 'freq'}
GRAPH_NAMES = {'graph', 'adj', 'adjacency'}
BOOL_NAMES = {'flag', 'reverse', 'verbose', 'debug', 'inplace'}

LIST_FAMILIES = ['random', 'sorted', 'reversed', 'all_equal', 'few_unique', 'nearly_sorted']
STR_FAMILIES = ['random', 'all_equal', 'few_unique', 'alternating', 'palindrome', 'repeated', 'sorted', 'reversed']
MATRIX_FAMILIES = ['random', 'all_equal', 'sorted']


@contextlib.contextmanager
def quiet():
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        yield


def kind_from_annotation(ann):
    a = ann.replace(' ', '').lower()
    if a in ('int', 'float', 'str', 'bool'):
        return a
    if a.startswith('list[list') or a.startswith('list[list['):
        return 'matrix'
    if a.startswith('list[str') or a.startswith('sequence[str'):
        return 'strlist'
    if a.startswith(('list', 'sequence', 'iterable', 'tuple', 'set')):
        return 'list'
    if a.startswith('dict'):
        return 'dict'
    return None


def classify(name, ann):
    if ann:
        k = kind_from_annotation(ann)
        if k:
            return k
    n = name.lower()
    if n in SIZE_NAMES: return 'int'
    if n in STR_NAMES or n.endswith(('_str', '_text')): return 'str'
    if n in MATRIX_NAMES: return 'matrix'
    if n in GRAPH_NAMES: return 'graph'
    if n in DICT_NAMES: return 'dict'
    if n in BOOL_NAMES: return 'bool'
    if n in SCALAR_NAMES: return 'scalar'
    return 'list'


def describe_fn(node):
    a = node.args
    pos = list(a.posonlyargs) + list(a.args)
    ndef = len(a.defaults)
    params = []
    for i, arg in enumerate(pos):
        if i == 0 and arg.arg in ('self', 'cls'):
            continue
        ann = None
        if arg.annotation is not None:
            try: ann = ast.unparse(arg.annotation)
            except Exception: ann = None
        params.append({'name': arg.arg, 'kind': classify(arg.arg, ann),
                       'has_default': i >= len(pos) - ndef and ndef > 0})
    unsupported = [k.arg for k, d in zip(a.kwonlyargs, a.kw_defaults) if d is None]
    start = min([node.lineno] + [d.lineno for d in node.decorator_list])
    doc = ast.get_docstring(node) or ''
    return {'name': node.name, 'start': start, 'lineno': node.lineno,
            'end_lineno': getattr(node, 'end_lineno', node.lineno), 'params': params,
            'supported': not unsupported, 'doc': doc.strip().split('\n')[0][:80]}


def list_functions(src):
    tree = ast.parse(src)
    return [describe_fn(n) for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]


def load_ns(src):
    tree = ast.parse(src)
    ns = {'__name__': 'codescale_target', '__builtins__': builtins}
    for node in tree.body:
        keep = False
        must = False
        if isinstance(node, (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            keep, must = True, True
        elif isinstance(node, (ast.Assign, ast.AnnAssign)):
            val = node.value
            if val is not None and not any(isinstance(x, ast.Call) for x in ast.walk(val)):
                keep = True
        if not keep:
            continue
        try:
            with quiet():
                exec(compile(ast.Module(body=[node], type_ignores=[]), '<codescale>', 'exec'), ns)
        except Exception as e:
            if must:
                raise
    return ns


def get_fn(ns, name):
    fn = ns.get(name)
    if not callable(fn):
        raise RuntimeError('function %s not found' % name)
    return fn


def fn_info(src, name):
    for f in list_functions(src):
        if f['name'] == name:
            return f
    raise RuntimeError('function %s not found' % name)


# ---------- input generation ----------
def gen_list(n, family, rng):
    hi = max(10, 10 * n)
    if family == 'all_equal': return [7] * n
    if family == 'few_unique': return [rng.choice([1, 2, 3, 4, 5]) for _ in range(n)]
    base = [rng.randint(0, hi) for _ in range(n)]
    if family == 'sorted': return sorted(base)
    if family == 'reversed': return sorted(base, reverse=True)
    if family == 'nearly_sorted':
        base.sort()
        for _ in range(max(1, n // 100)):
            if n > 1:
                i, j = rng.randrange(n), rng.randrange(n)
                base[i], base[j] = base[j], base[i]
    return base


def gen_str(n, family, rng):
    letters = 'abcdefghij'
    if family == 'all_equal': return 'a' * n
    if family == 'few_unique': return ''.join(rng.choice('ab') for _ in range(n))
    if family == 'alternating': return ('ab' * n)[:n]
    if family == 'repeated': return ('abc' * n)[:n]
    s = ''.join(rng.choice(letters) for _ in range(n))
    if family == 'palindrome':
        h = s[:n // 2]
        return h + (s[n // 2:n // 2 + 1] if n % 2 else '') + h[::-1]
    if family == 'sorted': return ''.join(sorted(s))
    if family == 'reversed': return ''.join(sorted(s, reverse=True))
    return s


def gen_matrix(n, family, rng):
    side = max(1, int(math.sqrt(n)))
    if family == 'all_equal': return [[0] * side for _ in range(side)]
    if family == 'sorted': return [[r * side + c for c in range(side)] for r in range(side)]
    return [[rng.randint(0, 100) for _ in range(side)] for _ in range(side)]


def gen_graph(n, rng):
    g = {i: [] for i in range(n)}
    for i in range(n):
        for _ in range(2):
            g[i].append(rng.randrange(n))
    return g


def gen_value(kind, n, family, rng):
    if kind == 'int': return n
    if kind == 'float': return float(n)
    if kind == 'bool': return True
    if kind == 'str': return gen_str(n, family, rng)
    if kind == 'matrix': return gen_matrix(n, family, rng)
    if kind == 'graph': return gen_graph(n, rng)
    if kind == 'dict': return {i: rng.randint(0, n) for i in range(n)}
    if kind == 'strlist': return [''.join(rng.choice('abcdef') for _ in range(rng.randint(1, 6))) for _ in range(n)]
    return gen_list(n, family, rng)


def gen_scalar(ref, family, rng, n):
    if family == 'missing':
        return '!' if isinstance(ref, str) else -1
    if isinstance(ref, dict): return rng.choice(list(ref)) if ref else 0
    if isinstance(ref, str): return rng.choice(ref) if ref else 'a'
    if isinstance(ref, list):
        if ref and isinstance(ref[0], list): return rng.randint(0, 100)
        return rng.choice(ref) if ref else 0
    return rng.randint(0, max(1, n))


def build_args(params, n, family, rng):
    vals, ref = {}, None
    req = [p for p in params if not p['has_default']]
    for p in req:
        if p['kind'] == 'scalar': continue
        v = gen_value(p['kind'], n, family, rng)
        vals[p['name']] = v
        if ref is None and p['kind'] in ('list', 'str', 'strlist', 'graph', 'dict', 'matrix'):
            ref = v
    for p in req:
        if p['kind'] == 'scalar':
            vals[p['name']] = gen_scalar(ref, family, rng, n)
    return [vals[p['name']] for p in req]


def rng_for(family, n):
    return random.Random(zlib.crc32(('%s:%d' % (family, n)).encode()))


def describe_params(params):
    out = []
    for p in params:
        if p['has_default']: continue
        k = p['kind']
        d = {'int': 'integer n', 'float': 'float n', 'bool': 'True', 'str': 'string of length n',
             'matrix': 'sqrt(n) x sqrt(n) matrix', 'graph': 'random graph with n nodes',
             'dict': 'dict with n keys', 'strlist': 'list of n short words',
             'scalar': 'an element of the first sequence argument', 'list': 'list of n integers'}.get(k, k)
        out.append('%s: %s' % (p['name'], d))
    return out


# ---------- timing ----------
def timed_call(fn, args, timeout):
    box = {}

    def run():
        try:
            with quiet():
                t0 = time.perf_counter()
                r = fn(*args)
                box['t'] = time.perf_counter() - t0
                box['r'] = r
        except BaseException as e:
            box['e'] = e

    th = threading.Thread(target=run, daemon=True)
    th.start()
    th.join(timeout)
    if th.is_alive():
        try:
            ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(th.ident), ctypes.py_object(TimeoutError))
        except Exception:
            pass
        th.join(2)
        return {'timeout': True}
    return box


def err_text(e):
    return '%s: %s' % (type(e).__name__, str(e)[:120])


def measure(fn, params, family, n, timeout=2.5):
    args = build_args(params, n, family, rng_for(family, n))
    first = timed_call(fn, copy.deepcopy(args), timeout)
    if first.get('timeout'): return {'timeout': True}
    if 'e' in first: return {'error': err_text(first['e'])}
    best = first['t']
    if best < 0.05:
        for _ in range(min(30, int(0.1 / max(best, 1e-7)))):
            r = timed_call(fn, copy.deepcopy(args), timeout)
            if 't' in r and r['t'] < best: best = r['t']
    return {'t': best}


def fit_slope(points):
    pts = [(n, t) for n, t in points if t > 0 and n > 1]
    big = [(n, t) for n, t in pts if t >= 5e-5]
    if len(big) >= 3: pts = big[-6:]
    else: pts = pts[-6:]
    if len(pts) < 3: return None
    xs = [math.log(n) for n, _ in pts]
    ys = [math.log(t) for _, t in pts]
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    den = sum((x - mx) ** 2 for x in xs)
    if den == 0: return None
    b = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / den
    return b, math.exp(my - b * mx)


def classify_slope(b, tmax, last_ratio):
    if tmax < 5e-5: return 'constant time (too fast to measure reliably)'
    if last_ratio is not None and last_ratio >= 16: return 'worse than polynomial (likely exponential)'
    if b < 0.3: return 'about O(1) or O(log n)'
    if b < 1.3: return 'about O(n) to O(n log n)'
    if b < 1.75: return 'between O(n log n) and O(n^2)'
    if b < 2.4: return 'about O(n^2)'
    if b < 3.4: return 'about O(n^3)'
    return 'worse than polynomial (likely exponential)'


def bench_points(fn, params, family, sizes, deadline, timeout=2.5, stop_t=1.0):
    pts, stopped = [], None
    for n in sizes:
        if time.time() > deadline:
            stopped = 'time budget reached'; break
        r = measure(fn, params, family, n, timeout)
        if r.get('timeout'):
            stopped = 'a single call took longer than %.1fs at n=%d' % (timeout, n); break
        if 'error' in r:
            stopped = 'error at n=%d (%s)' % (n, r['error']); break
        pts.append({'n': n, 't': r['t']})
        if r['t'] > stop_t:
            stopped = 'stopped at n=%d to keep the run short' % n; break
    for i, p in enumerate(pts):
        p['ratio'] = (p['t'] / pts[i - 1]['t']) if i and pts[i - 1]['t'] > 0 else None
    return pts, stopped


def ladder(lo=16, hi=65536):
    out, n = [], lo
    while n <= hi:
        out.append(n); n *= 2
    return out


# ---------- modes ----------
def mode_list(req):
    return {'ok': True, 'functions': list_functions(req['source'])}


def mode_benchmark(req):
    src, name = req['source'], req['name']
    info = fn_info(src, name)
    fn = get_fn(load_ns(src), name)
    pts, stopped = bench_points(fn, info['params'], 'random', ladder(), time.time() + 40)
    if not pts:
        return {'ok': False, 'message': 'Could not benchmark %s: %s' % (name, stopped)}
    fit = fit_slope([(p['n'], p['t']) for p in pts])
    slope = fit[0] if fit else 0
    last_ratio = None
    if len(pts) >= 2 and pts[-1]['n'] == 2 * pts[-2]['n']:
        last_ratio = pts[-1]['ratio']
    est = classify_slope(slope, max(p['t'] for p in pts), last_ratio) if (fit or pts[-1]['t'] < 5e-5 or last_ratio) else 'not enough data points'
    return {'ok': True, 'name': name, 'inputs': describe_params(info['params']), 'points': pts,
            'slope': slope, 'estimate': est, 'stopped': stopped}


def mode_worstcase(req):
    src, name = req['source'], req['name']
    info = fn_info(src, name)
    fn = get_fn(load_ns(src), name)
    kinds = {p['kind'] for p in info['params'] if not p['has_default']}
    fams = []
    if 'list' in kinds or 'strlist' in kinds: fams += LIST_FAMILIES
    if 'str' in kinds: fams += [f for f in STR_FAMILIES if f not in fams]
    if 'matrix' in kinds: fams += [f for f in MATRIX_FAMILIES if f not in fams]
    if not fams:
        return {'ok': False, 'message': 'Worst-case search needs a list, string or matrix parameter. %s only takes %s.'
                % (name, ', '.join(sorted(kinds)) or 'no inputs')}
    if 'scalar' in kinds: fams.append('missing')
    deadline = time.time() + 40
    n0 = 256
    for n in [256, 512, 1024, 2048, 4096, 8192]:
        r = measure(fn, info['params'], 'random', n, 2.0)
        if 't' not in r:
            if r.get('timeout'): n0 = max(64, n // 2)
            else: return {'ok': False, 'message': 'Could not run %s: %s' % (name, r.get('error'))}
            break
        n0 = n
        if r['t'] >= 0.03: break
    rows = []
    for fam in fams:
        if time.time() > deadline: break
        r = measure(fn, info['params'], fam, n0, 5.0)
        if 't' in r: rows.append({'family': fam, 't': r['t']})
        elif r.get('timeout'): rows.append({'family': fam, 't': None})
    ok_rows = [r for r in rows if r['t'] is not None]
    timed_out = [r['family'] for r in rows if r['t'] is None]
    if not ok_rows and not timed_out:
        return {'ok': False, 'message': 'No input family could be run.'}
    worst = timed_out[0] if timed_out else max(ok_rows, key=lambda r: r['t'])['family']
    best_t = min((r['t'] for r in ok_rows), default=None)
    ex = repr(build_args(info['params'], 8, worst, rng_for(worst, 8)))
    return {'ok': True, 'name': name, 'n': n0, 'rows': rows, 'worst': worst, 'best_t': best_t,
            'example': ex[:300], 'timed_out': timed_out}


def power_cross(a_pts, b_pts):
    fa = fit_slope(a_pts); fb = fit_slope(b_pts)
    if not fa or not fb or abs(fa[0] - fb[0]) < 0.15: return None
    try:
        nstar = (fb[1] / fa[1]) ** (1.0 / (fa[0] - fb[0]))
    except Exception:
        return None
    if not (nstar > 0) or math.isinf(nstar) or nstar > 1e12: return None
    return nstar


def mode_compare(req):
    fa = get_fn(load_ns(req['sourceA']), req['nameA'])
    fb = get_fn(load_ns(req['sourceB']), req['nameB'])
    params = fn_info(req['sourceA'], req['nameA'])['params']
    deadline = time.time() + 45
    rows, stopped = [], None
    for n in ladder(8, 65536):
        if time.time() > deadline: stopped = 'time budget reached'; break
        ra = measure(fa, params, 'random', n, 2.5)
        rb = measure(fb, params, 'random', n, 2.5)
        if 't' not in ra or 't' not in rb:
            why = ra if 't' not in ra else rb
            who = 'A' if 't' not in ra else 'B'
            stopped = ('%s timed out at n=%d' % (who, n)) if why.get('timeout') else ('%s failed at n=%d: %s' % (who, n, why.get('error')))
            break
        rows.append({'n': n, 'a': ra['t'], 'b': rb['t']})
        if max(ra['t'], rb['t']) > 1.0: stopped = 'stopped at n=%d to keep the run short' % n; break
    if len(rows) < 2:
        return {'ok': False, 'message': 'Not enough measurements to compare (%s).' % (stopped or 'unknown reason')}
    flips = None
    for i in range(1, len(rows)):
        if (rows[i]['a'] <= rows[i]['b']) != (rows[i - 1]['a'] <= rows[i - 1]['b']):
            lo, hi = rows[i - 1]['n'], rows[i]['n']
            flips = {'lo': lo, 'hi': hi, 'estimate': int(math.sqrt(lo * hi)),
                     'faster_before': 'A' if rows[i - 1]['a'] <= rows[i - 1]['b'] else 'B'}
            break
    extrap = None
    if not flips:
        ns = power_cross([(r['n'], r['a']) for r in rows], [(r['n'], r['b']) for r in rows])
        if ns and ns > rows[-1]['n']: extrap = int(ns)
    return {'ok': True, 'nameA': req['nameA'], 'nameB': req['nameB'], 'rows': rows, 'crossover': flips,
            'extrapolated': extrap, 'faster_last': 'A' if rows[-1]['a'] <= rows[-1]['b'] else 'B', 'stopped': stopped}


def eq(a, b):
    try:
        r = (a == b)
        if isinstance(r, bool): return r or (a != a and b != b)
        return bool(r)
    except Exception:
        return repr(a) == repr(b)


def small_args(params, rng):
    vals, ref = {}, None
    req = [p for p in params if not p['has_default']]
    for p in req:
        k = p['kind']
        if k == 'scalar': continue
        if k == 'int': v = rng.randint(0, 12)
        elif k == 'float': v = rng.choice([0.0, 1.5, -2.0, 3.25])
        elif k == 'bool': v = rng.choice([True, False])
        elif k == 'str': v = ''.join(rng.choice('abcab ') for _ in range(rng.choice([0, 1, 2, 3, 5, 8, 12])))
        elif k == 'matrix':
            r, c = rng.randint(1, 4), rng.randint(1, 4)
            v = [[rng.randint(-5, 9) for _ in range(c)] for _ in range(r)]
        elif k == 'graph':
            m = rng.randint(1, 7)
            v = {i: [rng.randrange(m) for _ in range(rng.randint(0, 2))] for i in range(m)}
        elif k == 'dict': v = {rng.randint(0, 5): rng.randint(-5, 9) for _ in range(rng.randint(0, 5))}
        elif k == 'strlist': v = [''.join(rng.choice('abc') for _ in range(rng.randint(0, 4))) for _ in range(rng.choice([0, 1, 2, 4, 7]))]
        else: v = [rng.randint(-5, 15) for _ in range(rng.choice([0, 1, 2, 3, 4, 6, 9, 14, 20]))]
        vals[p['name']] = v
        if ref is None and k in ('list', 'str', 'strlist', 'graph', 'dict', 'matrix'): ref = v
    for p in req:
        if p['kind'] == 'scalar':
            if rng.random() < 0.3: vals[p['name']] = rng.randint(-5, 15)
            else: vals[p['name']] = gen_scalar(ref, 'random', rng, 10)
    return [vals[p['name']] for p in req]


def mode_verify(req):
    fa = get_fn(load_ns(req['sourceA']), req['nameA'])
    fb = get_fn(load_ns(req['sourceB']), req['nameB'])
    params = fn_info(req['sourceA'], req['nameA'])['params']
    rng = random.Random(1234)
    trials = int(req.get('trials', 300))
    passed = skipped = a_fail = 0
    mism = []
    for _ in range(trials):
        args = small_args(params, rng)
        aa, ab = copy.deepcopy(args), copy.deepcopy(args)
        ra = timed_call(fa, aa, 2.0); rb = timed_call(fb, ab, 2.0)
        if ra.get('timeout') or rb.get('timeout'):
            skipped += 1; continue
        if 'e' in ra and 'e' in rb:
            if type(ra['e']) is type(rb['e']): passed += 1; a_fail += 1
            else: mism.append({'args': repr(args)[:200], 'a': err_text(ra['e']), 'b': err_text(rb['e'])})
            continue
        if 'e' in ra or 'e' in rb:
            mism.append({'args': repr(args)[:200],
                         'a': err_text(ra['e']) if 'e' in ra else repr(ra['r'])[:120],
                         'b': err_text(rb['e']) if 'e' in rb else repr(rb['r'])[:120]})
            continue
        if not eq(ra['r'], rb['r']):
            mism.append({'args': repr(args)[:200], 'a': repr(ra['r'])[:120], 'b': repr(rb['r'])[:120]}); continue
        if not eq(aa, ab):
            mism.append({'args': repr(args)[:200], 'a': 'input after call: ' + repr(aa)[:100],
                         'b': 'input after call: ' + repr(ab)[:100]}); continue
        passed += 1
    speed = []
    for n in (200, 1000, 5000, 20000):
        ra = measure(fa, params, 'random', n, 2.0); rb = measure(fb, params, 'random', n, 2.0)
        if 't' not in ra or 't' not in rb: break
        speed.append({'n': n, 'a': ra['t'], 'b': rb['t']})
        if max(ra['t'], rb['t']) > 0.5: break
    return {'ok': True, 'trials': trials, 'passed': passed, 'skipped': skipped, 'both_raised': a_fail,
            'mismatches': mism[:5], 'mismatch_count': len(mism), 'speed': speed,
            'nameA': req['nameA'], 'nameB': req['nameB']}


EDGES = {
    'list': [[], [1], [2, 1], [1, 2, 3], [3, 1, 2], [5, 5, 5], [3, -1, 2, -1], [9, 8, 7, 6, 5], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    'str': ['', 'a', 'ab', 'aba', 'hello world', 'aabbcc'],
    'int': [0, 1, 2, 5, 10, -1],
    'float': [0.0, 1.5, -2.0],
    'bool': [True, False],
    'matrix': [[[1]], [[1, 2], [3, 4]], [[1, 2, 3], [4, 5, 6], [7, 8, 9]]],
    'strlist': [[], ['a'], ['b', 'a', 'b'], ['apple', 'banana', 'cherry']],
    'dict': [{}, {1: 2}, {1: 2, 3: 4}],
    'graph': [{0: []}, {0: [1], 1: [2], 2: []}, {0: [1, 2], 1: [2], 2: [0]}],
    'scalar': [0, 1, 3, -1, 5],
}


def literal_ok(v):
    r = repr(v)
    if len(r) > 300: return None
    try:
        back = ast.literal_eval(r)
        return r if eq(back, v) and type(back) is type(v) else None
    except Exception:
        return None


def mode_characterize(req):
    src = req['source']
    ns = load_ns(src)
    out = []
    for info in list_functions(src):
        name = info['name']
        if name.startswith('test_') or not info['supported']: continue
        req_params = [p for p in info['params'] if not p['has_default']]
        if not req_params:
            out.append({'name': name, 'cases': [], 'skipped': 'takes no arguments'}); continue
        fn = ns.get(name)
        if not callable(fn): continue
        count = min(10, max(6, max(len(EDGES.get(p['kind'], EDGES['list'])) for p in req_params)))
        seen, cases, any_ok = set(), [], False
        for i in range(count):
            args = [copy.deepcopy(EDGES.get(p['kind'], EDGES['list'])[(i + 2 * j + (1 if j else 0)) % len(EDGES.get(p['kind'], EDGES['list']))])
                    for j, p in enumerate(req_params)]
            key = repr(args)
            if key in seen: continue
            seen.add(key)
            reprs = [literal_ok(a) for a in args]
            if any(r is None for r in reprs): continue
            r = timed_call(fn, copy.deepcopy(args), 2.0)
            if r.get('timeout'): continue
            if 'e' in r:
                nm = type(r['e']).__name__
                if hasattr(builtins, nm): cases.append({'args': reprs, 'expected': None, 'exc': nm})
                continue
            exp = literal_ok(r['r'])
            if exp is None: continue
            any_ok = True
            cases.append({'args': reprs, 'expected': exp, 'exc': None})
        if not any_ok:
            out.append({'name': name, 'cases': [], 'skipped': 'could not produce comparable outputs with generated inputs'})
        else:
            out.append({'name': name, 'cases': cases, 'skipped': None})
    return {'ok': True, 'functions': out}


def mode_runtests(req):
    path = os.path.abspath(req['path'])
    d = os.path.dirname(path)
    os.chdir(d)
    sys.path.insert(0, d)
    try:
        import pytest
    except ImportError:
        pytest = None
    buf = io.StringIO()
    if pytest is not None:
        with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
            code = pytest.main(['-q', '--no-header', '-p', 'no:cacheprovider', '--tb=short', path])
        text = buf.getvalue()
        p = re.search(r'(\d+) passed', text); f = re.search(r'(\d+) failed', text); e = re.search(r'(\d+) error', text)
        return {'ok': True, 'runner': 'pytest', 'exit': int(code), 'passed': int(p.group(1)) if p else 0,
                'failed': int(f.group(1)) if f else 0, 'errors': int(e.group(1)) if e else 0, 'output': text[-6000:]}
    modname = os.path.splitext(os.path.basename(path))[0]
    spec = importlib.util.spec_from_file_location(modname, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[modname] = mod
    passed = failed = 0
    lines = []
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        try:
            spec.loader.exec_module(mod)
        except Exception:
            return {'ok': True, 'runner': 'built-in', 'exit': 1, 'passed': 0, 'failed': 0, 'errors': 1,
                    'output': 'Import error while loading %s:\n%s' % (path, traceback.format_exc()[-3000:])}
        suite = unittest.defaultTestLoader.loadTestsFromModule(mod)
        stream = io.StringIO()
        res = unittest.TextTestRunner(stream=stream, verbosity=2).run(suite)
        passed += res.testsRun - len(res.failures) - len(res.errors)
        failed += len(res.failures) + len(res.errors)
        lines.append(stream.getvalue())
        for nm in sorted(dir(mod)):
            f = getattr(mod, nm)
            if nm.startswith('test_') and callable(f) and not isinstance(f, type):
                try:
                    f(); passed += 1; lines.append('PASS %s' % nm)
                except Exception:
                    failed += 1; lines.append('FAIL %s\n%s' % (nm, traceback.format_exc()[-800:]))
    return {'ok': True, 'runner': 'built-in (pytest not installed)', 'exit': 1 if failed else 0, 'passed': passed,
            'failed': failed, 'errors': 0, 'output': ('\n'.join(lines))[-6000:]}


MODES = {'list': mode_list, 'benchmark': mode_benchmark, 'worstcase': mode_worstcase, 'compare': mode_compare,
         'verify': mode_verify, 'characterize': mode_characterize, 'runtests': mode_runtests}


def main():
    try:
        req = json.loads(sys.stdin.buffer.read().decode('utf-8'))
        res = MODES[req['mode']](req)
    except SyntaxError as e:
        res = {'ok': False, 'error': 'SyntaxError on line %s: %s' % (e.lineno, e.msg)}
    except Exception as e:
        res = {'ok': False, 'error': '%s: %s' % (type(e).__name__, e), 'trace': traceback.format_exc()[-1500:]}
    REAL_OUT.write(json.dumps(res, default=str) + '\n')
    REAL_OUT.flush()
    os._exit(0)


if __name__ == '__main__':
    main()
`;

// =====================================================================
//  CodeScale AI : state, helpers, tools, webview, activation
// =====================================================================

const TOOL_DEFS = [
    { id: 'tests',      label: 'SUGGEST TESTS',            icon: '⚗️' },
    { id: 'structures', label: 'SUGGEST DATA STRUCTURES',  icon: '◈' },
    { id: 'benchmark',  label: 'BENCHMARK FUNCTION',       icon: '⏱' },
    { id: 'complexity', label: 'ANALYZE COMPLEXITY',       icon: '📊' },
    { id: 'secrets',    label: 'SCAN FOR SECRETS',         icon: '🔒' },
    { id: 'runtests',   label: 'RUN TESTS',                icon: '▷' },
    { id: 'worstcase',  label: 'FIND WORST-CASE INPUT',    icon: '🔍' },
    { id: 'verify',     label: 'VERIFY OPTIMIZED VERSION', icon: '✓' },
    { id: 'crossover',  label: 'FIND CROSSOVER',           icon: '✕' },
    { id: 'optimize',   label: 'OPTIMIZE WITH AI',         icon: '✦' },
    { id: 'history',    label: 'SHOW HISTORY',             icon: '🕐' },
    { id: 'export',     label: 'EXPORT REPORT',            icon: '📄' },
];
const TOOL_LABEL = {};
TOOL_DEFS.forEach(t => { TOOL_LABEL[t.id] = t.label; });

let suppressSwitchUntil = 0;
const quietOpen = () => { suppressSwitchUntil = Date.now() + 2000; };
const state = {
    target: null,            // uri string of the file the tools work on
    findings: [], complexity: null, complexityInfo: null, analyzed: false,
    busy: null,              // id of the running tool ('analyze', 'chat' or a tool id)
    output: null, outputFresh: false, results: {},
    chat: [], attachments: [],
    pendingTests: null, scaffold: null, lastOptimized: null,
    stream: false, abort: null, lastProject: null, projectsRoot: null, provider: 'checking…',
};

let panel = null;
let ctxExt = null;
let outChannel = null;
const diagnosticCollection = vscode.languages.createDiagnosticCollection('codescale-ai');
const secretsCollection = vscode.languages.createDiagnosticCollection('codescale-ai-secrets');

class NoFunctions extends Error { constructor(doc) { super('No functions found'); this.doc = doc; } }

const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const log = (s) => { if (outChannel) outChannel.appendLine(s); };

function fmtTime(t) {
    if (t == null) return '—';
    if (t < 1e-3) return (t * 1e6).toFixed(t < 1e-5 ? 2 : 1) + ' µs';
    if (t < 1) return (t * 1e3).toFixed(t < 0.01 ? 2 : 1) + ' ms';
    return t.toFixed(2) + ' s';
}
const fmtN = (n) => Number(n).toLocaleString('en-US');
const analyzerDir = () => path.join(ctxExt.extensionPath, '..', 'analyzer');

// ---------------------------------------------------------------------
//  Processes + Python
// ---------------------------------------------------------------------
function runProc(cmd, args, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
        let stdout = '', stderr = '', done = false, timer = null, child;
        const finish = (code, error) => {
            if (done) return; done = true;
            if (timer) clearTimeout(timer);
            resolve({ code, stdout, stderr, error });
        };
        try { child = spawn(cmd, args, { cwd: opts.cwd, windowsHide: true }); }
        catch (e) { return finish(-1, e); }
        child.on('error', (e) => finish(-1, e));
        child.stdout.on('data', (d) => { stdout += d.toString(); });
        child.stderr.on('data', (d) => { stderr += d.toString(); });
        child.on('close', (code) => finish(code));
        if (opts.timeout) timer = setTimeout(() => {
            try { child.kill(); } catch (e) { /* ignore */ }
            finish(-2, new Error('timed out after ' + Math.round(opts.timeout / 1000) + 's'));
        }, opts.timeout);
        child.stdin.on('error', () => {});
        if (opts.input != null) child.stdin.write(opts.input);
        child.stdin.end();
    });
}

let pythonCache = null;
async function resolvePython() {
    if (pythonCache) return pythonCache;
    const cands = [];
    const cfg = vscode.workspace.getConfiguration('codescale-ai').get('pythonPath');
    if (cfg) cands.push({ cmd: cfg, args: [] });
    const dflt = vscode.workspace.getConfiguration('python').get('defaultInterpreterPath');
    if (dflt && dflt !== 'python') cands.push({ cmd: dflt, args: [] });
    try {   // interpreter selected in the Python extension
        const ext = vscode.extensions.getExtension('ms-python.python');
        if (ext) {
            if (!ext.isActive) await ext.activate();
            const api = ext.exports;
            const det = api && api.settings && api.settings.getExecutionDetails && api.settings.getExecutionDetails();
            if (det && det.execCommand && det.execCommand.length) cands.push({ cmd: det.execCommand[0], args: det.execCommand.slice(1) });
        }
    } catch (e) { /* ignore */ }
    cands.push({ cmd: 'python', args: [] }, { cmd: 'py', args: ['-3'] }, { cmd: 'python3', args: [] },
        { cmd: 'uv', args: ['run', 'python'], cwd: analyzerDir(), slow: true });
    for (const c of cands) {
        const r = await runProc(c.cmd, c.args.concat(['--version']), { cwd: c.cwd, timeout: c.slow ? 90000 : 15000 });
        if (r.code === 0 && /Python\s+3/.test(r.stdout + r.stderr)) { pythonCache = c; return c; }
    }
    return null;
}

let harnessFile = null;
function ensureHarness() {
    if (!harnessFile) {
        harnessFile = path.join(os.tmpdir(), 'codescale_harness.py');
        fs.writeFileSync(harnessFile, HARNESS_PY, 'utf8');
    }
    return harnessFile;
}

async function runHarness(req, timeoutMs) {
    const py = await resolvePython();
    if (!py) return { ok: false, error: 'No Python 3 interpreter found. Install Python, select an interpreter in VS Code, or set "codescale-ai.pythonPath".' };
    const file = ensureHarness();
    const r = await runProc(py.cmd, py.args.concat([file]), { cwd: py.cwd || os.tmpdir(), input: JSON.stringify(req), timeout: timeoutMs || 120000 });
    if (r.error) return { ok: false, error: 'Python run failed: ' + r.error.message };
    const lines = r.stdout.trim().split(/\r?\n/);
    try { return JSON.parse(lines[lines.length - 1]); }
    catch (e) { return { ok: false, error: (r.stderr || r.stdout || 'Python produced no output').slice(-1200) }; }
}

function must(r) {
    if (r && r.ok) return r;
    const e = new Error((r && (r.message || r.error)) || 'Unknown error');
    e.soft = !!(r && r.message);
    throw e;
}

// ---------------------------------------------------------------------
//  Target document helpers
// ---------------------------------------------------------------------
const isPy = (d) => !!d && (d.languageId === 'python' || /\.py$/i.test(d.fileName));
const isReal = (d) => d && d.uri.scheme !== 'output' && d.uri.scheme !== 'vscode-userdata' && d.uri.scheme !== 'comment';

function getTargetDoc() {
    if (state.target) {
        const d = vscode.workspace.textDocuments.find((x) => x.uri.toString() === state.target);
        if (d) return d;
    }
    const ed = vscode.window.activeTextEditor;
    if (ed && isReal(ed.document)) { state.target = ed.document.uri.toString(); return ed.document; }
    const any = vscode.window.visibleTextEditors.find((e) => isReal(e.document) && isPy(e.document));
    if (any) { state.target = any.document.uri.toString(); return any.document; }
    return null;
}
function needDoc() {
    const d = getTargetDoc();
    if (!d) throw new Error('Open a Python file in the editor first, then pick a tool.');
    return d;
}
function needPython() {
    const d = needDoc();
    if (!isPy(d)) throw new Error(path.basename(d.fileName) + ' is not a Python file. Use "Change target" to pick a .py file.');
    return d;
}
const baseName = (d) => path.basename(d.fileName);
function cursorLine(doc) {
    const ed = vscode.window.visibleTextEditors.find((e) => e.document === doc);
    return ed ? ed.selection.active.line + 1 : null;
}

async function listFunctions(source) {
    return must(await runHarness({ mode: 'list', source }, 60000)).functions;
}

// Pick a function. Auto-picks when the file has one function or the cursor is inside one.
async function chooseFunction(doc, title, opts) {
    opts = opts || {};
    const docs = [doc];
    if (opts.anyDoc) {
        for (const d of vscode.workspace.textDocuments) {
            if (d !== doc && isPy(d) && isReal(d) && !docs.includes(d)) docs.push(d);
        }
    }
    const items = [];
    for (const d of docs) {
        let fns;
        try { fns = await listFunctions(d.getText()); } catch (e) { if (d === doc) throw e; continue; }
        fns = fns.filter((f) => !/^test_/.test(f.name));
        for (const fn of fns) {
            if (opts.exclude && opts.exclude.doc === d && opts.exclude.fn.name === fn.name) continue;
            items.push({
                label: fn.name,
                description: baseName(d) + '  (' + fn.params.map((p) => p.name).join(', ') + ')',
                detail: fn.doc || undefined, doc: d, fn,
            });
        }
    }
    if (!opts.anyDoc) {
        if (!items.length) throw new NoFunctions(doc);
        if (items.length === 1) return items[0];
        const cl = cursorLine(doc);
        const hit = cl && items.find((i) => cl >= i.fn.start && cl <= i.fn.end_lineno);
        if (hit && !opts.forcePick) return hit;
    }
    if (opts.anyDoc) items.push({ label: '$(folder-opened) Browse for another file…', browse: true });
    const picked = await vscode.window.showQuickPick(items, { title, placeHolder: title, matchOnDescription: true });
    if (!picked) return null;
    if (picked.browse) {
        const uris = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { Python: ['py'] }, title });
        if (!uris || !uris.length) return null;
        const d = await vscode.workspace.openTextDocument(uris[0]);
        return chooseFunction(d, title, { forcePick: true });
    }
    return picked;
}

async function pickPair(doc, titleA, titleB) {
    const a = await chooseFunction(doc, titleA);
    if (!a) return null;
    const b = await chooseFunction(doc, titleB, { anyDoc: true, exclude: a });
    if (!b) return null;
    return { a, b };
}

function scaffoldFromScript(src) {
    const lines = src.split(/\r?\n/);
    const idx = lines.findIndex((l) => /^[A-Za-z_]\w*\s*=\s*\[.*\]\s*(#.*)?$/.test(l));
    let param = 'data', init = '[]', rest = lines;
    if (idx >= 0) {
        param = lines[idx].match(/^([A-Za-z_]\w*)/)[1];
        init = lines[idx].split('=').slice(1).join('=').replace(/#.*$/, '').trim();
        rest = lines.filter((_, i) => i !== idx);
    }
    const body = rest.map((l) => (l.trim() ? '    ' + l : l)).join('\n').replace(/\s+$/, '') || '    pass';
    return 'def run(' + param + '):\n' + body + '\n\n\nif __name__ == "__main__":\n    run(' + init + ')\n';
}

function noFunctionsOutput(doc) {
    state.scaffold = scaffoldFromScript(doc.getText());
    return {
        title: 'No functions found', status: 'warn', noRecord: true,
        summary: 'This tool needs a function to work on.',
        blocks: [
            { type: 'text', text: baseName(doc) + ' only has top-level script code. Benchmarks, worst-case search, crossover, verification and test generation need a function that takes its input as a parameter, so the input size can be varied.' },
            { type: 'text', text: 'Here is your script wrapped in a function. Open it, save it, and run the tool again:' },
            { type: 'code', text: state.scaffold },
        ],
        actions: [{ label: 'Open as a function', name: 'openScaffold' }],
    };
}

// ---------------------------------------------------------------------
//  History
// ---------------------------------------------------------------------
function getHistory() { return ctxExt.globalState.get('codescale.history', []); }
function pushHistory(entry) {
    const h = getHistory(); h.push(entry);
    ctxExt.globalState.update('codescale.history', h.slice(-80));
}
function recordTool(id, out, doc) {
    pushHistory({ ts: Date.now(), file: doc ? baseName(doc) : '-', tool: id, status: out.status || 'ok', summary: out.summary || out.title });
}
function recordAnalysis(doc) {
    const errors = state.findings.filter((f) => f.type === 'error').length;
    const warnings = state.findings.filter((f) => f.type === 'warning').length;
    pushHistory({ ts: Date.now(), file: baseName(doc), tool: 'analysis', status: errors ? 'error' : warnings ? 'warn' : 'ok',
        summary: errors + ' errors, ' + warnings + ' warnings, complexity ' + (state.complexity || 'unknown'),
        complexity: state.complexity, errors, warnings });
}

// ---------------------------------------------------------------------
//  Analyzer (existing pipeline)
// ---------------------------------------------------------------------
const COMPLEXITY_SCRIPT = "import sys; sys.path.insert(0, '.'); from complexity import estimate_complexity; import json; print(json.dumps(estimate_complexity(sys.stdin.read())))";

async function runAnalyze(doc) {
    const source = doc.getText();
    const r = await runProc('uv', ['run', 'python', 'cli.py'], { cwd: analyzerDir(), input: source, timeout: 180000 });
    if (r.stderr) log('Analyzer stderr: ' + r.stderr);
    if (r.error) throw new Error('Could not run the analyzer ("uv run python cli.py" in ' + analyzerDir() + '): ' + r.error.message);
    let result;
    try { result = JSON.parse(r.stdout); }
    catch (e) { throw new Error('Analyzer returned unreadable output. ' + (r.stderr || r.stdout || '').slice(-400)); }
    const findings = result.findings || [];

    const diagnostics = [];
    findings.forEach((f) => {
        if (f.line) {
            const line = Math.max(0, f.line - 1);
            const sev = f.type === 'error' ? vscode.DiagnosticSeverity.Error
                : f.type === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information;
            const d = new vscode.Diagnostic(new vscode.Range(line, 0, line, 1000), f.message, sev);
            d.source = 'CodeScale AI';
            diagnostics.push(d);
        }
    });
    diagnosticCollection.set(doc.uri, diagnostics);

    const c = await runProc('uv', ['run', 'python', '-c', COMPLEXITY_SCRIPT], { cwd: analyzerDir(), input: source, timeout: 120000 });
    let complexity = 'Unknown', info = null;
    try { info = JSON.parse(c.stdout); complexity = info.complexity || 'Unknown'; } catch (e) { /* keep Unknown */ }
    state.findings = findings; state.complexity = complexity; state.complexityInfo = info; state.analyzed = true;
}

// ---------------------------------------------------------------------
//  Static tools (no Python needed): data structures + secrets
// ---------------------------------------------------------------------
function analyzeStructures(source) {
    const lines = source.split(/\r?\n/);
    const items = [];
    const indentOf = (l) => l.match(/^\s*/)[0].replace(/\t/g, '    ').length;
    const listVars = new Set(), strVars = new Set(), setVars = new Set();
    lines.forEach((l) => {
        let m = l.match(/^\s*(\w+)\s*=\s*(\[|list\()/); if (m) listVars.add(m[1]);
        m = l.match(/\b(\w+)\.append\(/); if (m) listVars.add(m[1]);
        m = l.match(/^\s*(\w+)\s*=\s*(""|''|str\(|f["'])/); if (m) strVars.add(m[1]);
        m = l.match(/^\s*(\w+)\s*=\s*(set\(|\{)/); if (m) setVars.add(m[1]);
        m = l.match(/^\s*def\s+\w+\s*\((.*)\)/);
        if (m) m[1].split(',').forEach((p) => { const mm = p.trim().match(/^(\w+)\s*:\s*(?:List|list)\b/); if (mm) listVars.add(mm[1]); });
    });
    const ARRAYISH = /^(arr|array|lst|lis|list|items|nums|numbers|values|data|seq|sequence|elements|xs)$/;
    const add = (line, title, text) => items.push({ type: 'info', line, text: title, detail: text });

    const loopStack = [];
    lines.forEach((raw, i) => {
        const line = raw.replace(/#.*$/, '');
        if (!line.trim()) return;
        const ind = indentOf(line);
        while (loopStack.length && ind <= loopStack[loopStack.length - 1]) loopStack.pop();
        const isHeader = /^\s*(async\s+)?(for|while)\b/.test(line);
        const inlineLoop = !isHeader && /\bfor\b.+\bin\b/.test(line) && /[[({]/.test(line);
        const hot = loopStack.length > 0 || inlineLoop;
        const ln = i + 1;
        const noFor = line.replace(/\bfor\s+[\w,\s()*]+?\s+in\b/g, 'FOR_IN');

        if (hot) {
            const m = noFor.match(/\b(\w+)\s+(?:not\s+)?in\s+([A-Za-z_]\w*)\b(?!\s*[(.[])/);
            if (m && !setVars.has(m[2]) && (listVars.has(m[2]) || ARRAYISH.test(m[2]))) {
                add(ln, 'List membership test inside a loop',
                    '"' + m[1] + ' in ' + m[2] + '" scans ' + m[2] + ' on every pass (O(n) each, O(n²) overall). If ' + m[2] + ' is only used for lookups, build a set once before the loop: ' + m[2] + '_set = set(' + m[2] + ').');
            }
            if (/\.count\(/.test(line)) add(ln, '.count() inside a loop', 'Each .count() walks the whole sequence. Count everything once with collections.Counter (or a dict) and look the counts up.');
            if (/\.(index|remove)\(/.test(line)) add(ln, '.index()/.remove() inside a loop', 'Both are O(n). Keep a dict of value → position, or a set, instead of searching the list repeatedly.');
            const sm = line.match(/^\s*(\w+)\s*\+=\s*/) || line.match(/^\s*(\w+)\s*=\s*\1\s*\+/);
            if (sm && strVars.has(sm[1])) add(ln, 'String built with += in a loop', 'Repeated concatenation copies the string each time. Collect the pieces in a list and call "".join(parts) once at the end.');
            if (/\bsorted\(|\.sort\(/.test(line)) add(ln, 'Sorting inside a loop', 'Sorting on every iteration costs O(n log n) each time. Sort once outside the loop, or use heapq / bisect.insort to keep a sequence ordered.');
            if (/\b(min|max|sum)\(\s*\w+\s*\)/.test(line)) add(ln, 'min/max/sum over a whole list inside a loop', 'Each call is O(n). Track the running value as you go, use a heap, or precompute prefix sums.');
            if (/\bin\s*\[[^\]]*\]/.test(noFor)) add(ln, 'Membership test against a list literal', 'Use a constant set or frozenset (e.g. VALID = frozenset({...})) defined once outside the loop.');
        }
        if (/\.pop\(\s*0\s*\)/.test(line)) add(ln, 'list.pop(0) is O(n)', 'Removing from the front shifts every element. Use collections.deque and popleft() for queues.');
        if (/\.insert\(\s*0\s*,/.test(line)) add(ln, 'list.insert(0, x) is O(n)', 'Inserting at the front shifts every element. Use collections.deque and appendleft().');
        if (/\bfor\s+\w+\s+in\s+range\(\s*len\(\s*\w+\s*\)\s*\)/.test(line)) add(ln, 'range(len(...)) loop', 'If you also read the element, enumerate() is clearer and avoids repeated indexing.');
        if (isHeader) loopStack.push(ind);
    });

    // recursion without memoisation
    lines.forEach((raw, i) => {
        const m = raw.match(/^(\s*)def\s+(\w+)\s*\(/);
        if (!m) return;
        const base = indentOf(raw), name = m[2];
        let end = i + 1;
        while (end < lines.length && (!lines[end].trim() || indentOf(lines[end]) > base)) end++;
        const body = lines.slice(i + 1, end).join('\n');
        const calls = (body.match(new RegExp('\\b' + name + '\\s*\\(', 'g')) || []).length;
        const deco = lines.slice(Math.max(0, i - 3), i).join('\n');
        if (calls >= 2 && !/memo|cache|lru_cache|\bdp\b/i.test(body + deco)) {
            add(i + 1, name + '() calls itself ' + calls + ' times',
                'If the same arguments recur (overlapping subproblems), runtime can blow up exponentially. Add @functools.lru_cache(maxsize=None) or a memo dict, or switch to bottom-up dynamic programming.');
        }
    });
    items.sort((a, b) => a.line - b.line);
    return items;
}

const SECRET_PATTERNS = [
    { name: 'AWS access key ID', re: /\b(AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[0-9A-Z]{16}\b/, type: 'error' },
    { name: 'GitHub token', re: /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/, type: 'error' },
    { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, type: 'error' },
    { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/, type: 'error' },
    { name: 'Stripe key', re: /\b(sk|rk)_(live|test)_[0-9a-zA-Z]{20,}\b/, type: 'error' },
    { name: 'Private key block', re: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY( BLOCK)?-----/, type: 'error' },
    { name: 'JSON Web Token', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, type: 'warning' },
    { name: 'API key (sk-… style)', re: /\bsk-(ant-)?[A-Za-z0-9_-]{20,}\b/, type: 'error' },
    { name: 'Credentials inside a URL', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:[^\s@/'"]{3,}@[^\s'"]+/i, type: 'error' },
];
const GENERIC_SECRET = /\b(\w*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|auth|credential)\w*)\s*[:=]\s*(['"])([^'"\n]{6,})\2/i;
const PLACEHOLDER = /^(changeme|change_me|your[_-]?.*|<.*>|x{3,}|\*{3,}|example.*|test|dummy|placeholder|none|null|password|secret|token|todo.*|\$\{.*\}|\{\{.*\}\}|%s|%\(.*\)s)$/i;

function entropy(s) {
    const f = {}; for (const c of s) f[c] = (f[c] || 0) + 1;
    return -Object.values(f).reduce((a, n) => a + (n / s.length) * Math.log2(n / s.length), 0);
}
const mask = (s) => (s.length <= 8 ? s.slice(0, 2) + '****' : s.slice(0, 4) + '****' + s.slice(-2));

function scanSecrets(source) {
    const found = [], seen = new Set();
    source.split(/\r?\n/).forEach((line, i) => {
        if (/#\s*(nosec|noqa|codescale:\s*ignore)/i.test(line)) return;
        const add = (type, title, text, col) => {
            const key = (i + 1) + title;
            if (seen.has(key)) return; seen.add(key);
            found.push({ type, line: i + 1, text: title, detail: text, col: col || 0 });
        };
        let specific = false;
        SECRET_PATTERNS.forEach((p) => {
            const m = line.match(p.re);
            if (m) {
                specific = true;
                const shown = p.name.indexOf('URL') >= 0 ? m[0].replace(/:\/\/([^:]+):[^@]+@/, '://$1:****@') : mask(m[0]);
                add(p.type, p.name, 'Found "' + shown + '". Move it to an environment variable or a secrets manager and rotate it, since it may already be in version control.', m.index);
            }
        });
        const g = line.match(GENERIC_SECRET);
        if (g && !specific && !PLACEHOLDER.test(g[3]) && !/os\.environ|getenv|input\(/.test(line)) {
            const strong = g[3].length >= 12 && entropy(g[3]) > 3.2;
            add(strong ? 'error' : 'warning', 'Hard-coded credential in "' + g[1] + '"',
                'Value "' + mask(g[3]) + '" is assigned to a secret-looking name. Read it from os.environ or a config outside the repo.', g.index);
        }
    });
    return found;
}

// ---------------------------------------------------------------------
//  Tools
// ---------------------------------------------------------------------
function explainComplexity(c) {
    const t = String(c || '');
    if (/expon|2\^n|n!|factorial/i.test(t)) return { verdict: 'bad', text: 'Exponential: every extra item makes your code dramatically slower. It works on tiny inputs and becomes unusable fast. This needs fixing.' };
    if (/n\s*[\^*]\s*3|n³/i.test(t)) return { verdict: 'bad', text: 'Cubic: if your data gets 2 times bigger, the time gets about 8 times longer. Slow on big data.' };
    if (/n\s*[\^*]\s*2|n²/i.test(t)) return { verdict: 'bad', text: 'Quadratic: if your data gets 2 times bigger, the time gets about 4 times longer. Fine for a few hundred items, slow for thousands.' };
    if (/n\s*\*?\s*log|nlog/i.test(t)) return { verdict: 'good', text: 'n log n: efficient. This is the speed of good sorting algorithms. Nothing to worry about.' };
    if (/log/i.test(t)) return { verdict: 'good', text: 'Logarithmic: grows very slowly, even huge data is fast. Excellent.' };
    if (/\(\s*1\s*\)|constant/i.test(t)) return { verdict: 'good', text: 'Constant: takes the same time no matter how much data you give it. Excellent.' };
    if (/\(\s*n\s*\)|linear/i.test(t)) return { verdict: 'good', text: 'Linear: if your data gets 2 times bigger, the time gets 2 times longer. Healthy.' };
    return { verdict: 'ok', text: 'Complexity describes how much slower your code gets when the data grows. Smaller growth is better.' };
}

async function toolComplexity() {
    const doc = needDoc();
    await runAnalyze(doc);
    recordAnalysis(doc);
    const findings = state.findings;
    const errors = findings.filter((f) => f.type === 'error').length;
    const warnings = findings.filter((f) => f.type === 'warning').length;
    const ex = explainComplexity(state.complexity);
    const info = state.complexityInfo || {};
    const rows = Object.keys(info).filter((k) => k !== 'complexity')
        .map((k) => [k, typeof info[k] === 'object' ? JSON.stringify(info[k]) : String(info[k])]);
    const blocks = [
        { type: 'stats', items: [{ num: errors, label: 'Errors', color: '#c84848' }, { num: warnings, label: 'Warnings', color: '#d4a847' }, { num: findings.length, label: 'Total', color: '#c8c0b0' }] },
        { type: 'badge', text: '⏱ Complexity: ' + state.complexity },
        { type: 'plain', text: ex.text },
    ];
    if (rows.length) blocks.push({ type: 'table', head: ['Detail', 'Value'], rows });
    if (findings.length) {
        blocks.push({ type: 'text', text: 'Problems found in ' + baseName(doc) + ' (click a line number to jump to it):' });
        blocks.push({ type: 'list', items: findings.map((f) => ({ type: f.type, line: f.line, text: String(f.type).toUpperCase(), detail: f.message })) });
    } else {
        blocks.push({ type: 'text', text: '✓ No problems detected in ' + baseName(doc) + '.' });
    }
    const status = errors ? 'error' : (warnings || ex.verdict === 'bad') ? 'warn' : 'ok';
    return { title: 'Analyze Complexity', status, noRecord: true, summary: 'Complexity ' + state.complexity,
        next: ex.verdict === 'bad' || findings.length ? ['structures', 'benchmark'] : ['secrets', 'tests'], blocks };
}

async function toolStructures() {
    const doc = needDoc();
    const items = analyzeStructures(doc.getText());
    if (!items.length) {
        return { title: 'Data structure suggestions', status: 'ok', summary: 'No obvious data-structure problems',
            blocks: [{ type: 'text', text: 'No list-membership, front-of-list, string-concat or repeated-sort patterns found in ' + baseName(doc) + '.' }] };
    }
    return { title: 'Data structure suggestions', status: 'warn', summary: items.length + ' suggestion(s)',
        blocks: [{ type: 'plain', text: 'Some everyday coding habits are fine on small data but slow on big data. Each card below shows the habit, the line it is on, and the faster alternative.' }, { type: 'text', text: items.length + ' suggestion(s) for ' + baseName(doc) + '. Click a line number to jump to it.' },
            { type: 'list', items }] };
}

async function toolSecrets() {
    const doc = needDoc();
    const found = scanSecrets(doc.getText());
    secretsCollection.set(doc.uri, found.map((f) => {
        const d = new vscode.Diagnostic(new vscode.Range(f.line - 1, 0, f.line - 1, 1000), f.text + ': ' + f.detail,
            f.type === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
        d.source = 'CodeScale Secrets';
        return d;
    }));
    if (!found.length) {
        return { title: 'Secret scan', status: 'ok', summary: 'No secrets found',
            blocks: [{ type: 'text', text: 'No API keys, tokens, private keys, credentialed URLs or hard-coded passwords found in ' + baseName(doc) + '.' }] };
    }
    return { title: 'Secret scan', status: found.some((f) => f.type === 'error') ? 'error' : 'warn',
        summary: found.length + ' possible secret(s)',
        blocks: [{ type: 'plain', text: 'Passwords and keys written inside code leak when you share or upload it (for example to GitHub). Move them into environment variables, and replace any real key that was exposed.' }, { type: 'text', text: found.length + ' possible secret(s) in ' + baseName(doc) + '. Matches are masked here and underlined in the editor. Add "# nosec" to a line to suppress a false positive.' },
            { type: 'list', items: found }] };
}

function buildTestFile(doc, functions) {
    const stem = path.basename(doc.fileName, '.py');
    const valid = /^[A-Za-z_]\w*$/.test(stem) && !doc.isUntitled;
    const usable = functions.filter((f) => f.cases && f.cases.length);
    const names = usable.map((f) => f.name);
    const tup = (args) => '(' + args.join(', ') + (args.length === 1 ? ',' : '') + ')';
    let code = '"""Characterization tests generated by CodeScale AI for ' + baseName(doc) + '.\n\n' +
        'They pin the CURRENT behaviour of each function using small edge-case inputs\n' +
        '(empty, single item, duplicates, negatives, ...). Review the expected values: if\n' +
        'the function has a bug today, the test records the bug. Run with:\n' +
        '    python -m unittest   (or pytest)\n"""\n' +
        'import copy\nimport unittest\n\n';
    code += valid ? 'from ' + stem + ' import ' + names.join(', ') + '\n\n\n'
        : '# TODO: save the source file first, then import it here, e.g.\n# from my_module import ' + names.join(', ') + '\n\n\n';
    usable.forEach((f) => {
        const ok = f.cases.filter((c) => !c.exc), bad = f.cases.filter((c) => c.exc);
        const cls = 'Test' + f.name.replace(/(^|_)(\w)/g, (_, __, c) => c.toUpperCase());
        code += 'class ' + cls + '(unittest.TestCase):\n';
        if (ok.length) {
            code += '    def test_' + f.name + '_known_cases(self):\n        cases = [\n';
            ok.forEach((c) => { code += '            (' + tup(c.args) + ', ' + c.expected + '),\n'; });
            code += '        ]\n        for args, expected in cases:\n            with self.subTest(args=args):\n' +
                '                self.assertEqual(' + f.name + '(*copy.deepcopy(args)), expected)\n\n';
            code += '    def test_' + f.name + '_is_deterministic(self):\n        args = ' + tup(ok[ok.length - 1].args) + '\n' +
                '        self.assertEqual(' + f.name + '(*copy.deepcopy(args)), ' + f.name + '(*copy.deepcopy(args)))\n\n';
        }
        if (bad.length) {
            code += '    def test_' + f.name + '_raises(self):\n        cases = [\n';
            bad.forEach((c) => { code += '            (' + tup(c.args) + ', ' + c.exc + '),\n'; });
            code += '        ]\n        for args, exc in cases:\n            with self.subTest(args=args):\n' +
                '                with self.assertRaises(exc):\n                    ' + f.name + '(*copy.deepcopy(args))\n\n';
        }
        code += '\n';
    });
    code += 'if __name__ == "__main__":\n    unittest.main()\n';
    return code;
}

async function toolTests() {
    const doc = needPython();
    const r = must(await runHarness({ mode: 'characterize', source: doc.getText() }, 120000));
    const fns = r.functions || [];
    if (!fns.length) throw new NoFunctions(doc);
    const usable = fns.filter((f) => f.cases && f.cases.length);
    const skipped = fns.filter((f) => !f.cases || !f.cases.length);
    if (!usable.length) {
        return { title: 'Suggested tests', status: 'warn', summary: 'No tests could be generated',
            blocks: [{ type: 'text', text: 'Could not generate comparable test cases. ' + skipped.map((s) => s.name + ': ' + s.skipped).join('; ') }] };
    }
    const code = buildTestFile(doc, fns);
    const dir = doc.isUntitled ? null : path.dirname(doc.fileName);
    const fname = 'test_' + path.basename(doc.fileName).replace(/^test_/, '');
    state.pendingTests = { code, dir, fname };
    const total = usable.reduce((a, f) => a + f.cases.length, 0);
    const blocks = [
        { type: 'plain', text: 'A test is a small check: it runs your function on an example input and compares the result with the expected answer. Click "Save as" below, then click RUN TESTS.' },
        { type: 'text', text: 'Generated ' + total + ' test case(s) for ' + usable.length + ' function(s) by running them on edge-case inputs (empty, single item, duplicates, negatives). Review the expected values before trusting them.' },
        { type: 'code', text: code },
    ];
    if (skipped.length) blocks.push({ type: 'text', text: 'Skipped: ' + skipped.map((s) => s.name + ' (' + s.skipped + ')').join('; ') });
    return { title: 'Suggested tests', status: 'ok', summary: total + ' test cases for ' + usable.length + ' function(s)', blocks,
        actions: [{ label: 'Save as ' + fname, name: 'saveTests' }, { label: 'Open unsaved', name: 'openTests' }] };
}

async function findTestFile(doc) {
    const exists = async (p) => { try { await vscode.workspace.fs.stat(vscode.Uri.file(p)); return true; } catch (e) { return false; } };
    const base = path.basename(doc.fileName);
    if (/^test_.*\.py$|_test\.py$/.test(base)) return doc.fileName;
    const dir = path.dirname(doc.fileName), stem = base.replace(/\.py$/, '');
    for (const p of [path.join(dir, 'test_' + stem + '.py'), path.join(dir, stem + '_test.py'),
        path.join(dir, 'tests', 'test_' + stem + '.py'), path.join(dir, '..', 'tests', 'test_' + stem + '.py')]) {
        if (await exists(p)) return p;
    }
    if (/def test_|unittest\.TestCase/.test(doc.getText())) return doc.fileName;
    return null;
}

async function toolRunTests() {
    const doc = needPython();
    if (doc.isUntitled) throw new Error('Save the file first so its tests can be found.');
    if (doc.isDirty) await doc.save();
    const file = await findTestFile(doc);
    if (!file) {
        return { title: 'Run tests', status: 'warn', summary: 'No test file found',
            blocks: [{ type: 'text', text: 'No test file found for ' + baseName(doc) + ' (looked for test_' + baseName(doc) + ', ' + baseName(doc).replace(/\.py$/, '_test.py') + ' and a tests/ folder). Generate one first.' }],
            actions: [{ label: 'Suggest tests', name: 'runTool', arg: 'tests' }] };
    }
    for (const d of vscode.workspace.textDocuments) if (d.isDirty && isPy(d) && !d.isUntitled) await d.save();
    const r = must(await runHarness({ mode: 'runtests', path: file }, 180000));
    const failed = r.failed + r.errors;
    const summary = r.passed + ' passed, ' + failed + ' failed (' + r.runner + ')';
    const blocks = [{ type: 'plain', text: failed ? 'Some tests failed: your code does not behave the way the tests expect. Read the lines below to see which case broke.' : 'All tests passed: your code still behaves the way the tests expect.' },
        { type: 'text', text: path.basename(file) + ': ' + summary }];
    if (/No module named '?pytest/.test(r.output)) blocks.push({ type: 'text', text: 'The test file imports pytest, which is not installed in this Python environment. Run: pip install pytest' });
    blocks.push({ type: 'code', text: (r.output || '(no output)').trim() });
    return { title: 'Test results', status: failed ? 'error' : (r.passed ? 'ok' : 'warn'), summary, blocks };
}

function benchPlain(name, r) {
    const sl = r.slope || 0;
    if (/constant/.test(r.estimate)) return name + '() is very fast and barely slows down when you give it more data.';
    if (sl > 3.4) return 'Every time the data grows, ' + name + '() gets dramatically slower, far more than 1,000 times slower for 10 times more data. This will not scale and needs fixing.';
    const f = Math.round(Math.pow(10, Math.max(0, sl)));
    const verdict = sl < 1.3 ? 'That is healthy.' : sl < 2.4 ? 'That gets slow on big data. Try Suggest Data Structures or Optimize with AI.' : 'That is very steep and will not scale. It needs fixing.';
    return 'If you give ' + name + '() 10 times more data, it takes roughly ' + fmtN(f) + ' times longer. ' + verdict;
}

function paramNote(inputs) { return { type: 'text', text: 'Inputs generated: ' + inputs.join('; ') + '.' }; }

async function toolBenchmark() {
    const doc = needPython();
    const sel = await chooseFunction(doc, 'Which function do you want to measure?');
    if (!sel) return null;
    const r = must(await runHarness({ mode: 'benchmark', source: doc.getText(), name: sel.fn.name }, 120000));
    const rows = r.points.map((p) => [fmtN(p.n), fmtTime(p.t), p.ratio ? '×' + p.ratio.toFixed(2) : '—']);
    const blocks = [
        { type: 'text', text: sel.fn.name + '(): ' + r.estimate + (r.slope ? ' (log-log slope ' + r.slope.toFixed(2) + ')' : '') + '.' },
        { type: 'plain', text: benchPlain(sel.fn.name, r) },
        paramNote(r.inputs),
        { type: 'table', head: ['n', 'time (best of several runs)', 'vs previous n'], rows },
    ];
    if (r.stopped) blocks.push({ type: 'text', text: 'Stopped: ' + r.stopped + '.' });
    blocks.push({ type: 'text', text: 'n doubles each row: roughly ×2 per row means linear, ×4 quadratic, ×8 cubic.' });
    const bad = /n\^2|n\^3|exponential|worse/.test(r.estimate);
    return { title: 'Benchmark: ' + sel.fn.name, status: bad ? 'warn' : 'ok', summary: sel.fn.name + ' ' + r.estimate, blocks };
}

async function toolWorstCase() {
    const doc = needPython();
    const sel = await chooseFunction(doc, 'Which function should we try to break?');
    if (!sel) return null;
    const r = must(await runHarness({ mode: 'worstcase', source: doc.getText(), name: sel.fn.name }, 150000));
    const rows = r.rows.slice().sort((a, b) => (b.t == null ? Infinity : b.t) - (a.t == null ? Infinity : a.t))
        .map((x) => [x.family.replace(/_/g, ' '), x.t == null ? 'timed out (>5 s)' : fmtTime(x.t),
            x.t != null && r.best_t ? '×' + (x.t / r.best_t).toFixed(1) : '—']);
    const worstRow = r.rows.find((x) => x.family === r.worst);
    const slow = worstRow && (worstRow.t == null || (r.best_t && worstRow.t / r.best_t >= 3));
    const blocks = [
        { type: 'text', text: 'Slowest input shape for ' + sel.fn.name + '() at n = ' + fmtN(r.n) + ': "' + r.worst.replace(/_/g, ' ') + '"' +
            (worstRow && worstRow.t != null && r.best_t ? ' (×' + (worstRow.t / r.best_t).toFixed(1) + ' slower than the fastest shape)' : ' (timed out)') + '.' },
        { type: 'plain', text: sel.fn.name + '() is fastest on "' + ((r.rows.filter((x) => x.t != null).sort((p, q) => p.t - q.t)[0] || { family: 'random' }).family).replace(/_/g, ' ') + '" data and slowest on "' + r.worst.replace(/_/g, ' ') + '" data. If your real data looks like the slow kind, expect slowdowns there, so fix that case first.' },
        { type: 'table', head: ['Input shape', 'time', 'vs fastest'], rows },
        { type: 'text', text: 'Example of the worst shape, tiny version: ' + sel.fn.name + '(*' + r.example + ')' },
    ];
    if (!slow) blocks.push({ type: 'text', text: 'All shapes perform similarly, so the function has no obvious input-dependent weakness.' });
    return { title: 'Worst-case input: ' + sel.fn.name, status: slow ? 'warn' : 'ok',
        summary: sel.fn.name + ' slowest on "' + r.worst.replace(/_/g, ' ') + '"', blocks };
}

async function toolCrossover() {
    const doc = needPython();
    const pair = await pickPair(doc, 'Compare: pick the FIRST function (A)', 'Compare: pick the SECOND function (B)');
    if (!pair) return null;
    const { a, b } = pair;
    const r = must(await runHarness({ mode: 'compare', sourceA: a.doc.getText(), nameA: a.fn.name, sourceB: b.doc.getText(), nameB: b.fn.name }, 150000));
    const A = a.fn.name + ' (A)', B = b.fn.name + ' (B)';
    const rows = r.rows.map((x) => [fmtN(x.n), fmtTime(x.a), fmtTime(x.b), x.a <= x.b ? 'A' : 'B', '×' + (Math.max(x.a, x.b) / Math.min(x.a, x.b)).toFixed(1)]);
    let headline;
    if (r.crossover) {
        const who = (k) => (k === 'A' ? a.fn.name : b.fn.name);
        headline = 'Crossover found between n = ' + fmtN(r.crossover.lo) + ' and ' + fmtN(r.crossover.hi) + ' (about n ≈ ' + fmtN(r.crossover.estimate) + '). ' +
            who(r.crossover.faster_before) + ' wins below it, ' + who(r.crossover.faster_before === 'A' ? 'B' : 'A') + ' wins above it.';
    } else if (r.extrapolated) {
        headline = 'No crossover in the tested range: ' + (r.faster_last === 'A' ? a.fn.name : b.fn.name) + ' is faster everywhere measured. Extrapolating the growth trend, the other one would only catch up around n ≈ ' + fmtN(r.extrapolated) + '.';
    } else {
        headline = 'No crossover: ' + (r.faster_last === 'A' ? a.fn.name : b.fn.name) + ' is faster across the whole tested range, and the trends do not converge.';
    }
    const fa = r.faster_last === 'A' ? a.fn.name : b.fn.name;
    const plainTxt = r.crossover
        ? 'Use ' + (r.crossover.faster_before === 'A' ? a.fn.name : b.fn.name) + ' when your data has fewer than about ' + fmtN(r.crossover.estimate) + ' items, and ' + (r.crossover.faster_before === 'A' ? b.fn.name : a.fn.name) + ' when it has more.'
        : 'Simply use ' + fa + '. It wins everywhere we tested' + (r.extrapolated ? ', and the other one would only catch up at about ' + fmtN(r.extrapolated) + ' items.' : '.');
    const blocks = [{ type: 'text', text: headline }, { type: 'plain', text: plainTxt },
        { type: 'table', head: ['n', 'A: ' + a.fn.name, 'B: ' + b.fn.name, 'faster', 'gap'], rows }];
    if (r.stopped) blocks.push({ type: 'text', text: 'Stopped: ' + r.stopped + '.' });
    blocks.push({ type: 'text', text: 'Both functions were called with the same generated input, based on ' + a.fn.name + '()\'s parameter names.' });
    return { title: 'Crossover: ' + A + ' vs ' + B, status: 'ok', summary: headline, blocks };
}

function verifyOutput(r, titleExtra) {
    const mm = r.mismatch_count;
    const speed = r.speed || [];
    const last = speed[speed.length - 1];
    const blocks = [{ type: 'plain', text: mm
        ? 'Do NOT use the new version yet. It gives different answers than your original, so it is not a safe replacement.'
        : 'Safe to switch: the new version gives the same answers as your original on every test input' + (last ? ', and it is faster.' : '.') }];
    if (!mm) {
        blocks.push({ type: 'text', text: '✓ ' + r.nameB + '() matched ' + r.nameA + '() on ' + r.passed + ' of ' + r.trials + ' generated inputs' +
            (r.skipped ? ' (' + r.skipped + ' skipped for timing out)' : '') + '. Inputs covered empty, single-item, duplicate and negative cases, and the check also compares whether the input was modified.' });
        if (r.both_raised === r.passed && r.passed > 0) blocks.push({ type: 'text', text: 'Warning: both functions raised on every input, so the inferred parameter types are probably wrong and this proves nothing.' });
    } else {
        blocks.push({ type: 'text', text: '✗ ' + mm + ' of ' + r.trials + ' inputs gave a different result. The optimized version is NOT equivalent. First mismatches:' });
        blocks.push({ type: 'table', head: ['Input', r.nameA + ' (original)', r.nameB + ' (optimized)'], rows: r.mismatches.map((m) => [m.args, m.a, m.b]) });
    }
    if (last) {
        blocks.push({ type: 'table', head: ['n', 'original', 'optimized', 'speedup'],
            rows: speed.map((x) => [fmtN(x.n), fmtTime(x.a), fmtTime(x.b), '×' + (x.a / x.b).toFixed(1)]) });
    }
    return { title: 'Verify: ' + r.nameA + ' vs ' + r.nameB + (titleExtra || ''), status: mm ? 'error' : 'ok',
        summary: mm ? mm + ' mismatches, not equivalent' : 'Equivalent on ' + r.passed + ' inputs' + (last ? ', ×' + (last.a / last.b).toFixed(1) + ' faster at n=' + fmtN(last.n) : ''), blocks };
}

async function toolVerify() {
    const doc = needPython();
    const pair = await pickPair(doc, 'Pick your ORIGINAL (slower) function', 'Pick the NEW (faster) version to check');
    if (!pair) return null;
    const { a, b } = pair;
    const r = must(await runHarness({ mode: 'verify', sourceA: a.doc.getText(), nameA: a.fn.name, sourceB: b.doc.getText(), nameB: b.fn.name, trials: 300 }, 180000));
    return verifyOutput(r);
}

// ----- language model (Copilot etc.) -----
// ----- AI providers: Anthropic API key (preferred if set) or GitHub Copilot via VS Code -----
class SetupError extends Error { constructor(m) { super(m); this.setup = true; } }
const isAbort = (e) => !!e && (e.name === 'AbortError' || /abort|cancel/i.test(String(e.message || '')));

async function getApiKey() {
    try { return (await ctxExt.secrets.get('codescale.apiKey')) || null; } catch (e) { return null; }
}

async function listLmModels() {
    if (!vscode.lm || !vscode.lm.selectChatModels || !vscode.LanguageModelChatMessage) return [];
    try {
        const ms = await vscode.lm.selectChatModels({});
        const pref = [/claude.*(opus|sonnet)/i, /gpt-5/i, /gpt-4\.1/i, /gpt-4o/i, /gemini/i];
        const rank = (m) => { const t = [m.family, m.name, m.id].join(' '); const i = pref.findIndex((r) => r.test(t)); return i < 0 ? 99 : i; };
        return ms.slice().sort((a, b) => rank(a) - rank(b));
    } catch (e) { return []; }
}

async function pickProvider() {
    if (await getApiKey()) return 'api';
    if ((await listLmModels()).length) return 'lm';
    throw new SetupError('The chatbot needs an AI connection. Easiest way: click "🔑 API key" and paste an Anthropic API key (from console.anthropic.com). Or install GitHub Copilot Chat and sign in.');
}

async function refreshProvider() {
    try {
        if (await getApiKey()) state.provider = 'Anthropic API key';
        else { const ms = await listLmModels(); state.provider = ms.length ? 'GitHub Copilot (' + (ms[0].name || ms[0].family) + ')' : 'not connected'; }
    } catch (e) { state.provider = 'not connected'; }
    render();
}

async function setApiKey() {
    const v = await vscode.window.showInputBox({
        title: 'Anthropic API key', ignoreFocusOut: true, password: true, placeHolder: 'sk-ant-…',
        prompt: 'Paste your key from console.anthropic.com. It is stored securely by VS Code, never in your files. Submit an empty box to remove it.',
    });
    if (v === undefined) return;
    if (!v.trim()) await ctxExt.secrets.delete('codescale.apiKey'); else await ctxExt.secrets.store('codescale.apiKey', v.trim());
    await refreshProvider();
    vscode.window.showInformationMessage(v.trim() ? 'API key saved. The chatbot is ready.' : 'API key removed.');
}

function apiError(status, body) {
    let msg = '';
    try { msg = JSON.parse(body).error.message; } catch (e) { msg = String(body || '').slice(0, 200); }
    if (status === 401 || status === 403) { const e = new SetupError('Your Anthropic API key was rejected (' + status + '). Click "🔑 API key" and enter a valid one.'); return e; }
    if (status === 404) return new Error('The AI model was not found. Set "codescale-ai.model" in VS Code settings to a model you have access to. ' + msg);
    if (status === 429) return new Error('Anthropic says you are out of credit or sending too much. Check billing at console.anthropic.com, then try again. ' + msg);
    if (status === 529 || status >= 500) return new Error('The AI service is busy right now. Wait a moment and try again. ' + msg);
    return new Error('AI request failed (' + status + '): ' + msg);
}

async function anthropicStream(o) {
    const key = await getApiKey();
    if (!key) throw new SetupError('No API key saved.');
    if (typeof fetch !== 'function') throw new Error('This VS Code is too old to call the API (needs Node 18+). Please update VS Code.');
    const cfg = vscode.workspace.getConfiguration('codescale-ai');
    const base = String(cfg.get('apiBaseUrl') || 'https://api.anthropic.com').replace(/\/+$/, '');
    const model = cfg.get('model') || 'claude-sonnet-5-5';
    let res;
    try {
        res = await fetch(base + '/v1/messages', {
            method: 'POST', signal: o.signal,
            headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
            body: JSON.stringify({ model, max_tokens: 32000, stream: true, system: o.system, messages: o.messages }),
        });
    } catch (e) { if (isAbort(e)) throw e; throw new Error('Could not reach the AI service. Check your internet connection. (' + e.message + ')'); }
    if (!res.ok) throw apiError(res.status, await res.text().catch(() => ''));
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '', full = '', truncated = false;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            let ev; try { ev = JSON.parse(data); } catch (e) { continue; }
            if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') { full += ev.delta.text; if (o.onText) o.onText(full); }
            else if (ev.type === 'message_delta' && ev.delta && ev.delta.stop_reason === 'max_tokens') truncated = true;
            else if (ev.type === 'error') throw new Error((ev.error && ev.error.message) || 'The AI service reported an error.');
        }
    }
    return { text: full, truncated };
}

async function lmStream(o) {
    const models = await listLmModels();
    if (!models.length) throw new SetupError('No Copilot model available.');
    const flat = [o.system ? o.system + '\n\n----\n' : ''];
    o.messages.forEach((m, i) => {
        const t = typeof m.content === 'string' ? m.content : m.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
        flat.push((i === o.messages.length - 1 ? 'CURRENT MESSAGE FROM USER:\n' : (m.role === 'user' ? 'EARLIER USER MESSAGE:\n' : 'YOUR EARLIER REPLY:\n')) + t + '\n');
    });
    const resp = await models[0].sendRequest([vscode.LanguageModelChatMessage.User(flat.join('\n'))], {}, o.token || new vscode.CancellationTokenSource().token);
    let full = '';
    for await (const frag of resp.text) { full += frag; if (o.onText) o.onText(full); }
    return { text: full, truncated: false };
}

async function generate(o) {
    const prov = await pickProvider();
    return prov === 'api' ? anthropicStream(o) : lmStream(o);
}

async function askModel(prompt) {
    const r = await generate({ system: '', messages: [{ role: 'user', content: prompt }] });
    return r.text;
}

// ----- Parsing the AI reply (files come in fenced blocks: ````html file=index.html) -----
function parseFences(text) {
    const lines = String(text).split(/\r?\n/), blocks = [], prose = [];
    let i = 0;
    while (i < lines.length) {
        const m = lines[i].match(/^\s{0,3}(`{3,})\s*([^\s`]*)\s*(.*)$/);
        if (!m) { prose.push(lines[i]); i++; continue; }
        const fence = m[1].length, lang = /[=:]/.test(m[2]) ? '' : (m[2] || '');
        const body = []; let j = i + 1, closed = false;
        while (j < lines.length) {
            const c = lines[j].match(/^\s{0,3}(`{3,})\s*$/);
            if (c && c[1].length >= fence) { closed = true; break; }
            body.push(lines[j]); j++;
        }
        const fm = (m[2] + ' ' + m[3]).match(/(?:file|path|filename)\s*[=:]\s*["']?([^\s"'`]+)/i);
        blocks.push({ lang, file: fm ? fm[1] : null, code: body.join('\n').replace(/\s+$/, '') + '\n', complete: closed });
        prose.push('\u0000' + (blocks.length - 1) + '\u0000');
        i = closed ? j + 1 : lines.length;
    }
    return { blocks, prose: prose.join('\n') };
}
const parseBlocks = (text) => parseFences(text).blocks;

function parseReply(text) {
    const { blocks, prose } = parseFences(text);
    const lines = prose.split('\n');
    let mode = null, name = '';
    for (let k = 0; k < lines.length; k++) {
        if (!lines[k].trim()) continue;
        const m = lines[k].match(/^[*_\s]*PROJECT\s*:\s*(new|update|edit[-_]target|none)\b\s*(.*?)[*_\s]*$/i);
        if (m) { mode = m[1].toLowerCase().replace('_', '-'); name = (m[2] || '').trim(); lines.splice(k, 1); }
        break;
    }
    return { mode, name, blocks, prose: lines.join('\n').trim() };
}

function sanitizeRel(p) {
    if (!p) return null;
    let r = String(p).replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
    if (!r || /(^|\/)\.\.(\/|$)/.test(r) || /^[A-Za-z]:/.test(r)) return null;
    r = r.split('/').map((s) => s.replace(/[<>:"|?*\u0000-\u001f]/g, '_')).filter((s) => s && s !== '.').join('/');
    return r || null;
}
const slugify = (t) => (String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')) || 'project';

function collectFiles(blocks, name) {
    const map = new Map();
    blocks.forEach((b) => { const rel = sanitizeRel(b.file); if (rel && b.complete) map.set(rel, b.code); });
    let files = Array.from(map.entries()).slice(0, 60).map(([rel, code]) => ({ rel, code }));
    // the model sometimes prefixes every path with the project folder: drop it
    const tops = new Set(files.map((f) => f.rel.split('/')[0]));
    if (files.length > 1 && tops.size === 1 && files.every((f) => f.rel.includes('/'))) {
        const t = Array.from(tops)[0];
        if (slugify(t) === slugify(name) || /project|app|game|site|website/i.test(t)) files = files.map((f) => ({ rel: f.rel.slice(t.length + 1), code: f.code }));
    }
    return files;
}

const PIP_MAP = { pygame: 'pygame', flask: 'flask', numpy: 'numpy', pandas: 'pandas', requests: 'requests', matplotlib: 'matplotlib', PIL: 'pillow', cv2: 'opencv-python', arcade: 'arcade', streamlit: 'streamlit', fastapi: 'fastapi', uvicorn: 'uvicorn', bs4: 'beautifulsoup4', yaml: 'pyyaml', scipy: 'scipy', sklearn: 'scikit-learn', pyglet: 'pyglet', kivy: 'kivy', ursina: 'ursina', rich: 'rich', colorama: 'colorama' };

function detectRun(files) {
    const names = Object.keys(files);
    const depth = (n) => n.split('/').length;
    const html = names.filter((n) => /\.html?$/i.test(n)).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : depth(a) - depth(b)));
    const pyEntries = names.filter((n) => /\.py$/i.test(n) && /__main__|\.mainloop\(|app\.run\(|pygame\.init|st\./.test(files[n]));
    const pref = ['main.py', 'game.py', 'app.py', 'run.py'];
    const py = pyEntries.sort((a, b) => (pref.indexOf(a) < 0 ? 9 : pref.indexOf(a)) - (pref.indexOf(b) < 0 ? 9 : pref.indexOf(b)))[0];
    if (html.includes('index.html')) return { kind: 'web', file: 'index.html', label: '▶ Run (open in browser)' };
    if (py) {
        const need = new Set();
        names.filter((n) => /\.py$/i.test(n)).forEach((n) => { const re = /^\s*(?:import|from)\s+([A-Za-z_]\w*)/gm; let m; while ((m = re.exec(files[n]))) if (PIP_MAP[m[1]]) need.add(PIP_MAP[m[1]]); });
        return { kind: 'python', file: py, req: names.includes('requirements.txt'), pip: Array.from(need), label: '▶ Run ' + py };
    }
    if (html.length) return { kind: 'web', file: html[0], label: '▶ Run (open in browser)' };
    if (names.includes('package.json') && /"start"\s*:/.test(files['package.json'])) return { kind: 'node', file: 'package.json', label: '▶ npm start' };
    return null;
}

async function toolOptimize() {
    const doc = needPython();
    const sel = await chooseFunction(doc, 'Which function should AI speed up?');
    if (!sel) return null;
    const lines = doc.getText().split(/\r?\n/);
    const fnSrc = lines.slice(sel.fn.start - 1, sel.fn.end_lineno).join('\n');
    const hints = analyzeStructures(fnSrc).map((h) => '- ' + h.text + ': ' + h.detail);
    const prompt = 'You are a Python performance expert. Optimize the function below WITHOUT changing its behaviour, its name, or its signature.\n' +
        'Known complexity of the file: ' + (state.complexity || 'unknown') + '.\n' +
        (hints.length ? 'Static analysis hints:\n' + hints.join('\n') + '\n' : '') +
        '\nFunction:\n```python\n' + fnSrc + '\n```\n\n' +
        'Reply with: (1) a short explanation (max 5 lines) of the bottleneck and the new complexity, then (2) exactly one ```python code block containing the complete optimized function (and any imports it needs).';
    let reply;
    try { reply = await askModel(prompt); }
    catch (e) {
        await vscode.env.clipboard.writeText(prompt);
        const blocks = [{ type: 'text', text: e.message + ' The optimization prompt was copied to your clipboard so you can paste it into any AI chat.' }];
        if (hints.length) blocks.push({ type: 'list', items: analyzeStructures(fnSrc) });
        return { title: 'Optimize: ' + sel.fn.name, status: 'warn', summary: 'No AI model available (prompt copied)', blocks };
    }
    const code = parseBlocks(reply).find((b) => /python|py|^$/i.test(b.lang));
    const explanation = reply.replace(/```[\s\S]*?```/g, '').trim();
    if (!code) return { title: 'Optimize: ' + sel.fn.name, status: 'warn', summary: 'AI reply had no code', blocks: [{ type: 'text', text: reply }] };
    state.lastOptimized = { docUri: doc.uri.toString(), fn: sel.fn, code: code.code };
    return { title: 'Optimize: ' + sel.fn.name, status: 'ok', summary: 'AI suggested an optimized ' + sel.fn.name + '()',
        blocks: [{ type: 'text', text: explanation || 'Suggested rewrite:' }, { type: 'code', text: code.code },
            { type: 'text', text: 'Do not trust it blindly: run Verify first. It compares the suggestion with your original on 300 generated inputs.' }],
        actions: [{ label: 'Verify against original', name: 'verifyOptimized' }, { label: 'Replace function in file', name: 'applyOptimized' }, { label: 'Open in new tab', name: 'openOptimized' }] };
}

async function toolHistory() {
    const doc = getTargetDoc();
    const all = getHistory();
    if (!all.length) return { title: 'History', status: 'ok', noRecord: true, summary: 'No history yet', blocks: [{ type: 'text', text: 'Nothing recorded yet. Run an analysis or a tool and it will appear here.' }] };
    const mine = doc ? all.filter((h) => h.file === baseName(doc)) : [];
    const list = (mine.length ? mine : all).slice(-25).reverse();
    const blocks = [{ type: 'text', text: (mine.length ? 'Last ' + list.length + ' runs for ' + baseName(doc) + ' (' + all.length + ' runs recorded in total):' : 'Last ' + list.length + ' runs across all files:') }];
    const an = (mine.length ? mine : all).filter((h) => h.tool === 'analysis');
    if (an.length >= 2) {
        const p = an[an.length - 2], c = an[an.length - 1];
        blocks.push({ type: 'text', text: 'Trend: complexity ' + (p.complexity || '?') + ' → ' + (c.complexity || '?') + '; warnings ' + p.warnings + ' → ' + c.warnings + '; errors ' + p.errors + ' → ' + c.errors + '.' });
    }
    blocks.push({ type: 'table', head: ['When', 'File', 'Tool', 'Result'],
        rows: list.map((h) => [new Date(h.ts).toLocaleString(), h.file, TOOL_LABEL[h.tool] ? TOOL_LABEL[h.tool].toLowerCase() : h.tool, h.summary]) });
    return { title: 'History', status: 'ok', noRecord: true, summary: list.length + ' runs shown', blocks, actions: [{ label: 'Clear history', name: 'clearHistory' }] };
}

function outputToMarkdown(o) {
    const md = ['## ' + o.title, ''];
    (o.blocks || []).forEach((b) => {
        if (b.type === 'text') md.push(b.text, '');
        else if (b.type === 'plain') md.push('> **In plain words:** ' + b.text, '');
        else if (b.type === 'badge') md.push('**' + b.text + '**', '');
        else if (b.type === 'stats') md.push(b.items.map((x) => x.label + ': ' + x.num).join(' | '), '');
        else if (b.type === 'code') md.push('```python', b.text.replace(/\s+$/, ''), '```', '');
        else if (b.type === 'table') {
            md.push('| ' + b.head.join(' | ') + ' |', '|' + b.head.map(() => '---').join('|') + '|');
            b.rows.forEach((r) => md.push('| ' + r.map((c) => String(c).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ') + ' |'));
            md.push('');
        } else if (b.type === 'list') {
            b.items.forEach((it) => md.push('- **' + it.text + '**' + (it.line ? ' (line ' + it.line + ')' : '') + ': ' + it.detail));
            md.push('');
        }
    });
    return md.join('\n');
}

async function toolExport() {
    const doc = needDoc();
    if (!state.analyzed) { try { await runAnalyze(doc); recordAnalysis(doc); } catch (e) { log('Export: analysis skipped: ' + e.message); } }
    const errors = state.findings.filter((f) => f.type === 'error').length;
    const warnings = state.findings.filter((f) => f.type === 'warning').length;
    const md = ['# CodeScale AI report: ' + baseName(doc), '', '_Generated ' + new Date().toLocaleString() + '_', '',
        '## Analysis summary', '', '| Errors | Warnings | Total findings | Complexity |', '|---|---|---|---|',
        '| ' + errors + ' | ' + warnings + ' | ' + state.findings.length + ' | ' + (state.complexity || 'not analysed') + ' |', ''];
    if (state.findings.length) {
        md.push('### Findings', '', '| Type | Line | Message |', '|---|---|---|');
        state.findings.forEach((f) => md.push('| ' + f.type + ' | ' + (f.line || '') + ' | ' + String(f.message).replace(/\|/g, '\\|').replace(/\n/g, ' ') + ' |'));
        md.push('');
    }
    TOOL_DEFS.forEach((t) => { if (state.results[t.id] && t.id !== 'export' && t.id !== 'history') md.push(outputToMarkdown(state.results[t.id])); });
    const mine = getHistory().filter((h) => h.file === baseName(doc)).slice(-15).reverse();
    if (mine.length) {
        md.push('## History', '', '| When | Tool | Result |', '|---|---|---|');
        mine.forEach((h) => md.push('| ' + new Date(h.ts).toLocaleString() + ' | ' + h.tool + ' | ' + h.summary.replace(/\|/g, '\\|') + ' |'));
        md.push('');
    }
    const stem = path.basename(doc.fileName).replace(/\.\w+$/, '');
    const def = doc.isUntitled ? undefined : vscode.Uri.file(path.join(path.dirname(doc.fileName), stem + '_codescale_report.md'));
    const uri = await vscode.window.showSaveDialog({ defaultUri: def, filters: { Markdown: ['md'] }, title: 'Save CodeScale report' });
    if (!uri) return null;
    await vscode.workspace.fs.writeFile(uri, Buffer.from(md.join('\n'), 'utf8'));
    try { await vscode.commands.executeCommand('markdown.showPreviewToSide', uri); }
    catch (e) { await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), vscode.ViewColumn.One); }
    return { title: 'Export report', status: 'ok', noRecord: true, summary: 'Report saved', blocks: [{ type: 'text', text: 'Report saved to ' + uri.fsPath }] };
}

const TOOL_FN = {
    tests: toolTests, structures: toolStructures, benchmark: toolBenchmark, complexity: toolComplexity,
    secrets: toolSecrets, runtests: toolRunTests, worstcase: toolWorstCase, verify: toolVerify,
    crossover: toolCrossover, optimize: toolOptimize, history: toolHistory, export: toolExport,
};

async function runTool(id) {
    if (state.busy) { vscode.window.showInformationMessage('CodeScale is still running: ' + (TOOL_LABEL[state.busy] || state.busy).toLowerCase() + '. Please wait a moment.'); return; }
    state.busy = id; render();
    let out = null;
    try {
        out = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'CodeScale: ' + TOOL_LABEL[id].toLowerCase() + '…' }, () => TOOL_FN[id]());
    } catch (e) {
        if (e instanceof NoFunctions) out = noFunctionsOutput(e.doc);
        else {
            log('Tool ' + id + ' failed: ' + (e && e.stack || e));
            out = { title: TOOL_LABEL[id], status: e.soft ? 'warn' : 'error', noRecord: true, summary: e.message, blocks: [{ type: 'text', text: e.message }] };
        }
    }
    state.busy = null;
    if (out) {
        out.toolId = id;
        state.output = out; state.outputFresh = true; state.results[id] = out;
        if (!out.noRecord) recordTool(id, out, getTargetDoc());
    }
    render();
}

// ---------------------------------------------------------------------
//  Webview actions and chat
// ---------------------------------------------------------------------
async function openUntitled(text, language) {
    quietOpen();
    const d = await vscode.workspace.openTextDocument({ content: text, language: language || 'python' });
    await vscode.window.showTextDocument(d, { viewColumn: vscode.ViewColumn.One, preview: false });
    return d;
}

async function writeNewFile(dir, name, content) {
    quietOpen();
    let uri;
    const safe = path.basename(name);
    if (dir) uri = vscode.Uri.file(path.join(dir, safe));
    else {
        uri = await vscode.window.showSaveDialog({ defaultUri: vscode.workspace.workspaceFolders ? vscode.Uri.file(path.join(vscode.workspace.workspaceFolders[0].uri.fsPath, safe)) : undefined });
        if (!uri) return null;
    }
    let exists = true;
    try { await vscode.workspace.fs.stat(uri); } catch (e) { exists = false; }
    if (exists) {
        const ans = await vscode.window.showWarningMessage(path.basename(uri.fsPath) + ' already exists. Overwrite it?', { modal: true }, 'Overwrite');
        if (ans !== 'Overwrite') return null;
    }
    await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf8'));
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { viewColumn: vscode.ViewColumn.One, preview: false });
    return uri;
}

async function replaceRange(doc, startLine, endLine, text) {
    const edit = new vscode.WorkspaceEdit();
    const range = endLine == null ? new vscode.Range(0, 0, doc.lineCount, 0)
        : new vscode.Range(startLine - 1, 0, endLine - 1, doc.lineAt(endLine - 1).text.length);
    edit.replace(doc.uri, range, endLine == null ? text : text.replace(/\n$/, ''));
    return vscode.workspace.applyEdit(edit);
}

async function handleAction(msg) {
    switch (msg.name) {
        case 'runTool': return runTool(msg.arg || msg.tool);
        case 'openScaffold': if (state.scaffold) await openUntitled(state.scaffold); return;
        case 'openTests': if (state.pendingTests) await openUntitled(state.pendingTests.code); return;
        case 'saveTests': {
            const t = state.pendingTests; if (!t) return;
            const uri = await writeNewFile(t.dir, t.fname, t.code);
            if (uri) vscode.window.showInformationMessage('Saved ' + path.basename(uri.fsPath) + '. Use "Run Tests" to execute it.');
            return;
        }
        case 'openOptimized': if (state.lastOptimized) await openUntitled(state.lastOptimized.code); return;
        case 'applyOptimized': {
            const o = state.lastOptimized; if (!o) return;
            const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === o.docUri);
            if (!doc) { vscode.window.showWarningMessage('The original file is no longer open.'); return; }
            const ans = await vscode.window.showWarningMessage('Replace ' + o.fn.name + '() in ' + baseName(doc) + ' (lines ' + o.fn.start + '-' + o.fn.end_lineno + ') with the AI version? You can undo with Ctrl+Z.', { modal: true }, 'Replace');
            if (ans !== 'Replace') return;
            if (await replaceRange(doc, o.fn.start, o.fn.end_lineno, o.code)) {
                vscode.window.showInformationMessage('Replaced. Line numbers have shifted, so re-run Analysis.');
                state.analyzed = false; render();
            }
            return;
        }
        case 'verifyOptimized': {
            const o = state.lastOptimized; if (!o) return;
            const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === o.docUri);
            if (!doc) { vscode.window.showWarningMessage('The original file is no longer open.'); return; }
            if (state.busy) return;
            state.busy = 'verify'; render();
            let out;
            try {
                const fns = await listFunctions(o.code);
                const b = fns.find((f) => f.name === o.fn.name) || fns[0];
                if (!b) throw new Error('The AI reply does not contain a function definition.');
                const r = must(await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'CodeScale: verifying optimized version…' },
                    () => runHarness({ mode: 'verify', sourceA: doc.getText(), nameA: o.fn.name, sourceB: o.code, nameB: b.name, trials: 300 }, 180000)));
                out = verifyOutput(r, ' (AI version)'); out.toolId = 'verify';
            } catch (e) { out = { title: 'Verify AI version', status: 'error', noRecord: true, summary: e.message, blocks: [{ type: 'text', text: e.message }] }; }
            state.busy = null; state.output = out; state.outputFresh = true; state.results.verify = out;
            if (!out.noRecord) recordTool('verify', out, doc);
            render(); return;
        }
        case 'clearHistory': await ctxExt.globalState.update('codescale.history', []); state.output = null; render(); return;
        case 'createFile': {
            const m = state.chat[Number(msg.msg)]; const b = m && m.blocks && m.blocks[Number(msg.block)]; if (!b) return;
            const doc = getTargetDoc();
            const dir = doc && !doc.isUntitled ? path.dirname(doc.fileName)
                : (vscode.workspace.workspaceFolders ? vscode.workspace.workspaceFolders[0].uri.fsPath : null);
            const uri = await writeNewFile(dir, b.file || 'generated.txt', b.code);
            if (uri) vscode.window.showInformationMessage('Created ' + uri.fsPath);
            return;
        }
        case 'applyBlock': {
            const m = state.chat[Number(msg.msg)]; const b = m && m.blocks && m.blocks[Number(msg.block)]; if (!b) return;
            const doc = getTargetDoc(); if (!doc) { vscode.window.showWarningMessage('No target file.'); return; }
            const ans = await vscode.window.showWarningMessage('Replace the entire contents of ' + baseName(doc) + ' with this code? You can undo with Ctrl+Z.', { modal: true }, 'Replace');
            if (ans === 'Replace') { await replaceRange(doc, 1, null, b.code); state.analyzed = false; render(); }
            return;
        }
        case 'runProject': return runProject(Number(msg.msg));
        case 'openFolder': { const m = state.chat[Number(msg.msg)]; if (m && m.project) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(m.project.dir)); return; }
        case 'openProjFile': {
            const m = state.chat[Number(msg.msg)]; const rel = sanitizeRel(msg.file);
            if (m && m.project && rel) await openInEditor(path.join(m.project.dir, ...rel.split('/')));
            return;
        }
        case 'createProject': {
            const m = state.chat[Number(msg.msg)]; if (!m) return;
            const proj = await materialize(m.blocks, m.mode, m.pname, m.userText);
            if (proj) { m.project = proj; m.noFolder = false; render(); }
            return;
        }
        default: return;
    }
}

async function changeTarget() {
    const docs = vscode.workspace.textDocuments.filter((d) => isReal(d) && !d.isClosed && (isPy(d) || d.uri.scheme === 'file'));
    const items = docs.map((d) => ({ label: baseName(d), description: d.uri.fsPath, doc: d }));
    items.push({ label: '$(folder-opened) Browse…', browse: true });
    const pick = await vscode.window.showQuickPick(items, { title: 'Choose the file CodeScale should work on' });
    if (!pick) return;
    let doc = pick.doc;
    if (pick.browse) {
        const uris = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { Python: ['py'], All: ['*'] } });
        if (!uris || !uris.length) return;
        doc = await vscode.workspace.openTextDocument(uris[0]);
    }
    state.target = doc.uri.toString();
    state.findings = []; state.complexity = null; state.complexityInfo = null; state.analyzed = false;
    render();
}

async function attachFiles() {
    const uris = await vscode.window.showOpenDialog({ canSelectMany: true, title: 'Attach files (CSV, code, text, images)' });
    if (!uris) return;
    const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
    for (const u of uris) {
        const name = path.basename(u.fsPath), ext = path.extname(name).toLowerCase();
        const bytes = await vscode.workspace.fs.readFile(u);
        if (IMG[ext]) {
            if (bytes.length > 4000000) { vscode.window.showWarningMessage(name + ' is larger than 4 MB and was skipped.'); continue; }
            state.attachments.push({ name, image: { media_type: IMG[ext], data: Buffer.from(bytes).toString('base64') } });
            continue;
        }
        if (bytes.length > 600000) { vscode.window.showWarningMessage(name + ' is larger than 600 KB and was skipped.'); continue; }
        if (Buffer.from(bytes).slice(0, 2000).includes(0)) { vscode.window.showWarningMessage(name + ' looks like a binary file (not text), so it was skipped.'); continue; }
        state.attachments.push({ name, content: Buffer.from(bytes).toString('utf8') });
    }
    render();
}

// ----- Chatbot: builds whole projects (games, websites, apps) as real files -----
const SYSTEM_PROMPT = [
    'You are CodeScale AI, an expert software engineer inside VS Code. You work like Claude: when the user asks you to build something (a game, a website, an app, a script, a data cleaner), you deliver a COMPLETE, WORKING, polished result. Never a stub, never "add the rest yourself".',
    '',
    'OUTPUT FORMAT (strict, the extension parses it):',
    '1. First line, exactly one of:',
    '   PROJECT: new <short-kebab-name>   (you are creating something new)',
    '   PROJECT: update                   (you are changing files of the CURRENT PROJECT: reuse the same relative paths)',
    '   PROJECT: edit-target              (you are changing the TARGET FILE: output exactly one file block named like the target)',
    '   PROJECT: none                     (you are only answering a question or showing a small snippet)',
    '2. A short plain-language explanation (max 6 lines): what you built, how to run it, how to play/use it. No long essays.',
    '3. Every file as its own fenced block using FOUR backticks, with the relative path in the info string, like:',
    '````html file=index.html',
    '...complete file content...',
    '````',
    'Rules: paths are relative to the project root (no project-name folder prefix, never absolute, never ".."). Always output the COMPLETE content of every file you create or change (never "..." or "rest unchanged"). In update mode output only the files that changed. Never write four backticks inside a file. In README.md use indented code instead of triple-backtick fences.',
    '',
    'BUILDING GUIDELINES',
    '- Games: by default build a self-contained web game (index.html plus optional style.css and game.js) that runs by opening index.html: no installs, no build step, no external libraries or image files (draw with canvas/CSS/emoji/inline SVG; use WebAudio for sound if wanted). Make it finished and fun: start screen, score and high score, game over and restart, keyboard AND mouse/touch controls, rising difficulty, smooth animation. Only use Python (pygame, tkinter) if the user asks for it; then add requirements.txt and main.py.',
    '- Websites and apps (for example a shopping website): vanilla HTML/CSS/JS, responsive and modern looking, with REAL working features. For a shop: header with search and cart count, product grid (12+ sample products drawn with emoji or CSS gradients), category filter, sort, product detail view, cart with quantity change/remove/totals persisted in localStorage, checkout form with validation, order confirmation, footer. No backend or npm unless asked.',
    '- Data files (CSV etc.): read the attached data carefully; write a Python script (standard library, or pandas plus requirements.txt) and, if asked, the cleaned output file.',
    '- Always include a README.md with run instructions (two lines is fine for small projects).',
    '- Code quality: clean, readable, commented where non-obvious, no placeholders, handles errors and edge cases.',
].join('\n');

async function fileExists(p) { try { await vscode.workspace.fs.stat(vscode.Uri.file(p)); return true; } catch (e) { return false; } }

async function chooseProjectsRoot() {
    const doc = getTargetDoc();
    const def = doc && !doc.isUntitled ? path.dirname(doc.fileName) : os.homedir();
    const uris = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, defaultUri: vscode.Uri.file(def),
        openLabel: 'Save my projects here', title: 'Choose the folder where CodeScale should create your projects' });
    if (!uris || !uris.length) return null;
    state.projectsRoot = uris[0].fsPath;
    ctxExt.globalState.update('codescale.projectsRoot', state.projectsRoot);
    render();
    return state.projectsRoot;
}
async function getProjectsRoot() {
    if (state.projectsRoot) return state.projectsRoot;
    const wf = vscode.workspace.workspaceFolders;
    if (wf && wf.length) return wf[0].uri.fsPath;
    return chooseProjectsRoot();
}
async function uniqueDir(root, slug) {
    let dir = path.join(root, slug), n = 2;
    while (await fileExists(dir)) dir = path.join(root, slug + '-' + n++);
    return dir;
}
async function writeFiles(dir, files) {
    const out = [];
    for (const f of files) {
        const fp = path.join(dir, ...f.rel.split('/'));
        await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(fp)));
        await vscode.workspace.fs.writeFile(vscode.Uri.file(fp), Buffer.from(f.code, 'utf8'));
        out.push({ rel: f.rel, lines: f.code.split('\n').length - 1 });
    }
    return out;
}
async function openInEditor(fp) {
    quietOpen();
    try { await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(fp)), { viewColumn: vscode.ViewColumn.One, preview: false }); } catch (e) { log('open failed: ' + e.message); }
}

// Turns file blocks into a real project folder. Returns the project object or null (no save folder chosen).
async function materialize(blocks, mode, name, userText) {
    const update = mode === 'update' && state.lastProject;
    const pname = update ? state.lastProject.name : slugify((name || '').trim() ? name : String(userText).split(/\s+/).slice(0, 4).join(' '));
    const files = collectFiles(blocks, pname);
    if (!files.length) return null;
    let dir;
    if (update) dir = state.lastProject.dir;
    else {
        const root = await getProjectsRoot();
        if (!root) return null;
        dir = await uniqueDir(root, pname);
    }
    const written = await writeFiles(dir, files);
    const all = update ? Object.assign({}, state.lastProject.files) : {};
    files.forEach((f) => { all[f.rel] = f.code; });
    const run = detectRun(all);
    state.lastProject = { name: pname, dir, files: all, run };
    const entry = (run && run.kind !== 'node' ? run.file : null) || files[0].rel;
    await openInEditor(path.join(dir, ...entry.split('/')));
    return { name: pname, dir, files: written, run, updated: !!update };
}

async function finishReply(text, truncated, userText) {
    const parsed = parseReply(text);
    const complete = parsed.blocks.filter((b) => b.file && b.complete);
    let mode = parsed.mode;
    if (!mode) mode = complete.length ? (state.lastProject && complete.some((b) => state.lastProject.files[sanitizeRel(b.file)] !== undefined) ? 'update' : 'new') : 'none';
    const msg = { role: 'assistant', text: parsed.prose, blocks: parsed.blocks, mode, pname: parsed.name, userText,
        truncated: !!truncated || parsed.blocks.some((b) => !b.complete) };
    if ((mode === 'new' || mode === 'update') && complete.length) {
        const proj = await materialize(parsed.blocks, mode, parsed.name, userText);
        if (proj) {
            msg.project = proj;
            vscode.window.showInformationMessage((proj.updated ? 'Updated ' : 'Created ') + proj.files.length + ' file(s) in ' + proj.dir);
        } else msg.noFolder = true;
    }
    state.chat.push(msg);
}

function progressText(full) {
    const names = [], re = /(?:file|path|filename)\s*[=:]\s*["']?([^\s"'`]+)/gi;
    let m; while ((m = re.exec(full))) if (!names.includes(m[1])) names.push(m[1]);
    return '✍️ Writing… ' + (full.length / 1024).toFixed(1) + ' KB' + (names.length ? ' · files: ' + names.slice(-6).join(', ') : '');
}

function attachSection(attachments, prov) {
    let s = '';
    attachments.forEach((a) => {
        if (a.image) { if (prov !== 'api') s += 'ATTACHED IMAGE ' + a.name + ' (cannot be seen with this AI connection; tell the user an Anthropic API key is needed for images)\n\n'; return; }
        const lines = a.content.split('\n').length;
        const cut = a.content.length > 30000;
        s += 'ATTACHED FILE ' + a.name + ' (' + lines + ' lines' + (cut ? ', only the first 30000 characters are shown' : '') + '):\n----- begin -----\n' + a.content.slice(0, 30000) + '\n----- end -----\n\n';
    });
    return s;
}

function assistantHistory(m) {
    let t = (m.text || '').replace(/\u0000\d+\u0000/g, '').trim();
    if (m.project) t += '\n[Files ' + (m.project.updated ? 'updated' : 'written') + ': ' + m.project.files.map((f) => f.rel + ' (' + f.lines + ' lines)').join(', ') + ']';
    else if (m.blocks && m.blocks.length) t += '\n' + m.blocks.map((b) => b.code).join('\n').slice(0, 6000);
    return t || '(no text)';
}

function buildChatMessages(hist, text, attachments, prov) {
    const msgs = [];
    const push = (role, content) => {
        const last = msgs[msgs.length - 1];
        if (last && last.role === role && typeof last.content === 'string' && typeof content === 'string') last.content += '\n\n' + content;
        else msgs.push({ role, content });
    };
    hist.filter((m) => !m.error && !m.stopped).slice(-12).forEach((m) => {
        if (m.role === 'user') push('user', ((m.ctxText ? m.ctxText : '') + m.text).slice(0, 40000));
        else push('assistant', assistantHistory(m));
    });
    while (msgs.length && msgs[0].role !== 'user') msgs.shift();
    while (msgs.length && msgs[msgs.length - 1].role !== 'assistant') msgs.pop();   // current message follows

    let ctx = '';
    const lp = state.lastProject;
    if (lp) {
        ctx += 'CURRENT PROJECT "' + lp.name + '" (file paths are relative to the project root; in update mode reuse these exact paths):\n';
        let used = 0;
        Object.keys(lp.files).forEach((rel) => {
            const chunk = '----- file: ' + rel + ' -----\n' + lp.files[rel] + '\n----- end of ' + rel + ' -----\n';
            if (used + chunk.length > 90000) ctx += '(file ' + rel + ' omitted for length, ' + lp.files[rel].split('\n').length + ' lines)\n';
            else { ctx += chunk; used += chunk.length; }
        });
        ctx += '\n';
    }
    const doc = getTargetDoc();
    if (doc) ctx += 'TARGET FILE (open in the editor; only relevant if the request refers to it): ' + baseName(doc) + '\n----- begin -----\n' + doc.getText().slice(0, 8000) + '\n----- end -----\n\n';
    const att = attachSection(attachments, prov);
    const finalText = ctx + att + 'USER REQUEST:\n' + text;
    const images = attachments.filter((a) => a.image);
    if (prov === 'api' && images.length) {
        push('user', images.map((a) => ({ type: 'image', source: { type: 'base64', media_type: a.image.media_type, data: a.image.data } })).concat([{ type: 'text', text: finalText }]));
    } else push('user', finalText);
    return { messages: msgs, attachCtx: att };
}

async function handleGenerate(text) {
    text = (text || '').trim();
    if (!text) { vscode.window.showInformationMessage('Type what you want first, for example: "make a snake game".'); return; }
    if (state.busy) { vscode.window.showInformationMessage('CodeScale is still busy. Please wait a moment.'); return; }
    const attachments = state.attachments.slice();
    state.chat.push({ role: 'user', text, ctxText: attachSection(attachments, 'api'), attachNames: attachments.map((a) => a.name) });
    const hist = state.chat.slice(0, -1);
    state.attachments = [];
    state.busy = 'chat'; state.stream = true; render();
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const cts = new vscode.CancellationTokenSource();
    state.abort = () => { try { if (ac) ac.abort(); } catch (e) { /* ignore */ } cts.cancel(); };
    let lastPost = 0;
    const onText = (full) => {
        const now = Date.now();
        if (now - lastPost < 250 || !panel) return;
        lastPost = now;
        panel.webview.postMessage({ type: 'progress', text: progressText(full) });
    };
    try {
        const prov = await pickProvider();
        const built = buildChatMessages(hist, text, attachments, prov);
        const fn = prov === 'api' ? anthropicStream : lmStream;
        const res = await fn({ system: SYSTEM_PROMPT, messages: built.messages, onText, signal: ac && ac.signal, token: cts.token });
        await finishReply(res.text, res.truncated, text);
    } catch (e) {
        if (isAbort(e) || cts.token.isCancellationRequested) state.chat.push({ role: 'assistant', text: 'Stopped.', blocks: [], stopped: true });
        else { log('Chat failed: ' + (e && e.stack || e)); state.chat.push({ role: 'assistant', text: e.message, error: true, setup: !!e.setup, blocks: [] }); }
    }
    state.busy = null; state.stream = false; state.abort = null; render();
}

async function pyForTerminal() {
    const py = await resolvePython();
    if (!py || py.cmd === 'uv') return 'python';
    const exe = /\s/.test(py.cmd) ? '"' + py.cmd + '"' : py.cmd;
    let s = [exe].concat(py.args).join(' ');
    if (/^"/.test(s) && /powershell|pwsh/i.test(vscode.env.shell || '')) s = '& ' + s;
    return s;
}

async function runProject(idx) {
    const m = state.chat[idx], p = m && m.project;
    if (!p || !p.run) { vscode.window.showInformationMessage('Nothing to run automatically in this project. Open its README.md for instructions.'); return; }
    const r = p.run;
    if (r.kind === 'web') { await vscode.env.openExternal(vscode.Uri.file(path.join(p.dir, ...r.file.split('/')))); return; }
    const term = vscode.window.createTerminal({ name: 'CodeScale: ' + p.name, cwd: p.dir });
    term.show();
    if (r.kind === 'python') {
        const py = await pyForTerminal();
        if (r.req) term.sendText(py + ' -m pip install -q -r requirements.txt');
        else if (r.pip && r.pip.length) term.sendText(py + ' -m pip install -q ' + r.pip.join(' '));
        term.sendText(py + ' ' + (/\s/.test(r.file) ? '"' + r.file + '"' : r.file));
    } else if (r.kind === 'node') { term.sendText('npm install'); term.sendText('npm start'); }
}

async function onMessage(msg) {
    try {
        switch (msg.command) {
            case 'tool': return await runTool(msg.id);
            case 'analyze': return await cmdAnalyze(true);
            case 'changeTarget': return await changeTarget();
            case 'attach': return await attachFiles();
            case 'removeAttach': state.attachments.splice(Number(msg.index), 1); render(); return;
            case 'clearChat': state.chat = []; state.lastProject = null; render(); return;
            case 'setKey': return await setApiKey();
            case 'changeFolder': await chooseProjectsRoot(); return;
            case 'stopChat': if (state.abort) state.abort(); return;
            case 'generate': return await handleGenerate(msg.text);
            case 'goto': {
                const doc = getTargetDoc(); if (!doc) return;
                quietOpen();
                const line = Math.max(0, Number(msg.line) - 1);
                const ed = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preserveFocus: false });
                ed.selection = new vscode.Selection(line, 0, line, 0);
                ed.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenter);
                return;
            }
            case 'action': return await handleAction(msg);
            default: return;
        }
    } catch (e) {
        log('Message ' + msg.command + ' failed: ' + (e && e.stack || e));
        state.busy = null; render();
        vscode.window.showErrorMessage('CodeScale AI: ' + (e && e.message || e));
    }
}

// ---------------------------------------------------------------------
//  Rendering
// ---------------------------------------------------------------------
function renderBlocks(blocks) {
    return (blocks || []).map((b) => {
        if (b.type === 'stats') return '<div class="stats-row">' + b.items.map((x) => '<div class="stat"><div class="stat-num" style="color:' + x.color + '">' + esc(x.num) + '</div><div class="stat-lbl">' + esc(x.label) + '</div></div>').join('') + '</div>';
        if (b.type === 'badge') return '<div class="complexity-badge">' + esc(b.text) + '</div>';
        if (b.type === 'plain') return '<div class="plain-box"><span class="plain-tag">💡 In plain words</span>' + esc(b.text).replace(/\n/g, '<br>') + '</div>';
        if (b.type === 'text') return '<p class="out-text">' + esc(b.text).replace(/\n/g, '<br>') + '</p>';
        if (b.type === 'code') return '<pre class="out-code">' + esc(b.text) + '</pre>';
        if (b.type === 'table') {
            return '<div class="tbl-wrap"><table class="out-table"><thead><tr>' + b.head.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
                b.rows.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
        }
        if (b.type === 'list') {
            const colors = { warning: ['#d4a847', '#1e1a0e'], info: ['#4a9a48', '#0e1a0e'], error: ['#c84848', '#1e0e0e'] };
            return b.items.map((it) => {
                const c = colors[it.type] || colors.info;
                return '<div class="result-card" style="border-left:3px solid ' + c[0] + ';background:' + c[1] + '">' +
                    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:5px"><span style="color:' + c[0] + ';font-size:0.72em;font-weight:800;letter-spacing:.5px">' + esc(it.text) + '</span>' +
                    (it.line ? '<span class="tag goto" data-cmd="goto" data-line="' + it.line + '">Line ' + it.line + '</span>' : '') + '</div>' +
                    '<p style="color:#b0a898;font-size:0.8em;line-height:1.5">' + esc(it.detail) + '</p></div>';
            }).join('');
        }
        return '';
    }).join('');
}

const EXAMPLES = ['Make a snake game', 'Make a shopping website with cart and checkout', 'Make a quiz app about space', 'Clean my attached CSV file'];

function renderChat() {
    const out = [];
    if (!state.chat.length && !state.stream) {
        out.push('<div class="chat-hint">Tell me what to build and I will write all the files for you, then you press <b>Run</b>.<br>Try one of these (click to use it):</div>' +
            '<div class="chips">' + EXAMPLES.map((x) => '<span class="example-chip" data-cmd="fill" data-text="' + esc(x) + '">' + esc(x) + '</span>').join('') + '</div>');
    }
    state.chat.forEach((m, mi) => {
        if (m.role === 'user') {
            out.push('<div class="msg msg-user">' + esc(m.text).replace(/\n/g, '<br>') +
                (m.attachNames && m.attachNames.length ? '<div class="msg-att">📎 ' + m.attachNames.map(esc).join(', ') + '</div>' : '') + '</div>');
            return;
        }
        const blocks = m.blocks || [];
        const pieces = String(m.text || '').split(/\u0000(\d+)\u0000/);
        let html = '';
        pieces.forEach((p, i) => {
            if (i % 2 === 0) { if (p.trim()) html += '<p>' + esc(p.trim()).replace(/\n/g, '<br>') + '</p>'; return; }
            const b = blocks[Number(p)]; if (!b) return;
            const rel = sanitizeRel(b.file);
            if (m.project && rel && m.project.files.some((f) => f.rel === rel)) return;     // shown in the project card
            if (!b.complete) { html += '<p class="warn-line">⚠ A file was cut off because the answer was too long.</p>'; return; }
            html += '<pre class="out-code">' + esc(b.code) + '</pre><div class="out-actions">' +
                (b.file && !m.project ? '<button class="btn-act" data-cmd="action" data-name="createFile" data-msg="' + mi + '" data-block="' + Number(p) + '">Create ' + esc(path.basename(b.file)) + '</button>' : '') +
                (m.mode === 'edit-target' || (/python|py/i.test(b.lang) && !m.project) ? '<button class="btn-act" data-cmd="action" data-name="applyBlock" data-msg="' + mi + '" data-block="' + Number(p) + '">Apply to my file</button>' : '') + '</div>';
        });
        if (m.project) {
            const pr = m.project;
            html += '<div class="project-card"><div class="project-title">📁 ' + esc(pr.name) + ' <span class="chip chip-ok">' + (pr.updated ? 'updated' : 'created') + '</span></div>' +
                '<div class="project-path">' + esc(pr.dir) + '</div><div class="file-list">' +
                pr.files.map((f) => '<span class="file-chip" data-cmd="action" data-name="openProjFile" data-msg="' + mi + '" data-file="' + esc(f.rel) + '">📄 ' + esc(f.rel) + ' <i>' + f.lines + ' lines</i></span>').join('') + '</div>' +
                '<div class="out-actions">' + (pr.run ? '<button class="btn-run" data-cmd="action" data-name="runProject" data-msg="' + mi + '">' + esc(pr.run.label) + '</button>' : '') +
                '<button class="btn-act" data-cmd="action" data-name="openFolder" data-msg="' + mi + '">📂 Show folder</button></div>' +
                (pr.run ? '' : '<p class="out-text">No automatic run button for this project. Check its README.md.</p>') + '</div>';
        }
        if (m.noFolder) html += '<div class="out-actions"><button class="btn-run" data-cmd="action" data-name="createProject" data-msg="' + mi + '">📁 Choose a folder and create the files</button></div>';
        if (m.truncated) html += '<p class="warn-line">⚠ The answer was cut off because it was too long. Type "continue", or ask for a smaller version.</p>';
        if (m.setup) html += '<div class="out-actions"><button class="btn-run" data-cmd="setKey">🔑 Add my Anthropic API key</button></div>';
        out.push('<div class="msg msg-bot' + (m.error ? ' msg-err' : '') + '">' + html + '</div>');
    });
    if (state.stream) out.push('<div class="msg msg-bot"><span id="stream-status">✍️ Thinking…</span> <button class="btn-act" data-cmd="stopChat">■ Stop</button></div>');
    const clear = state.chat.length ? '<div style="text-align:right;margin-bottom:8px"><span class="tag goto" data-cmd="clearChat">New chat (forget everything)</span></div>' : '';
    return '<div class="chat-log">' + out.join('') + '</div>' + clear;
}

const TOOL_ICON = {};
TOOL_DEFS.forEach((t) => { TOOL_ICON[t.id] = t.icon; });
const TOOL_DESC = {
    complexity: 'Checks your whole file. Shows problems found and how slow your code gets as data grows.',
    structures: 'Spots slow habits (like searching a list in a loop) and suggests faster ones.',
    secrets: 'Looks for passwords and API keys accidentally left inside your code.',
    benchmark: 'Times one function with bigger and bigger data to see how it slows down.',
    worstcase: 'Finds the kind of data that makes your function slowest.',
    crossover: 'Compares two functions and finds the data size where one beats the other.',
    optimize: 'AI rewrites a slow function so it runs faster.',
    verify: 'Proves a new, faster function still gives the same answers as the old one.',
    tests: 'Writes ready-made tests for your functions automatically.',
    runtests: 'Runs your tests and shows what passed or failed.',
    history: 'See what you ran before, and whether your code improved.',
    export: 'Save everything you found as a report file.',
};
const NEEDS_FN = { benchmark: 1, worstcase: 1, crossover: 1, optimize: 1, verify: 1, tests: 1 };
const TOOL_GROUPS = [
    { title: 'Step 1 · Check your code', hint: 'Start here. Find out what is wrong or slow.', ids: ['complexity', 'structures', 'secrets'] },
    { title: 'Step 2 · Measure speed', hint: 'Test how a function behaves as data grows.', ids: ['benchmark', 'worstcase', 'crossover'] },
    { title: 'Step 3 · Make it faster', hint: 'Let AI improve a function, then prove it still works.', ids: ['optimize', 'verify'] },
    { title: 'Step 4 · Tests', hint: 'Create tests, then run them.', ids: ['tests', 'runtests'] },
    { title: 'Keep track', hint: '', ids: ['history', 'export'] },
];
const NEXT = {
    complexity: ['structures', 'benchmark'], structures: ['optimize', 'benchmark'], secrets: ['complexity'],
    benchmark: ['worstcase', 'optimize'], worstcase: ['optimize'], crossover: ['optimize'],
    optimize: ['verify'], verify: ['crossover', 'tests'], tests: ['runtests'], runtests: ['export'],
    history: ['export'], export: [],
};
const cap = (t) => t.charAt(0) + t.slice(1).toLowerCase();

function buildHtml() {
    const findings = state.findings;
    const warnings = findings.filter((f) => f.type === 'warning').length;
    const errors = findings.filter((f) => f.type === 'error').length;
    let mood = state.busy ? 'thinking' : errors > 0 ? 'sad' : warnings > 0 ? 'worried' : 'happy';
    if (!state.busy && state.output) {
        if (state.output.status === 'error') mood = 'sad';
        else if (state.output.status === 'warn' && mood === 'happy') mood = 'worried';
    }
    const doc = getTargetDoc();
    const filename = doc ? baseName(doc) : '';
    const fresh = state.outputFresh; state.outputFresh = false;

    const card = (id) => '<div class="tool-card' + (state.busy === id ? ' busy' : '') + '" data-cmd="tool" data-id="' + id + '">' +
        '<div class="tool-label">' + TOOL_LABEL[id] + (id === 'complexity' ? ' <span class="start-tag">START HERE</span>' : '') + '</div>' +
        '<div class="tool-desc">' + esc(TOOL_DESC[id]) + '</div>' +
        '<div class="tool-foot"><div class="tool-icon">' + TOOL_ICON[id] + '</div>' + (NEEDS_FN[id] ? '<span class="fn-tag">needs a function</span>' : '') + '</div></div>';
    const groups = TOOL_GROUPS.map((g) => '<div class="group-title">' + esc(g.title) + (g.hint ? '<span class="group-hint"> · ' + esc(g.hint) + '</span>' : '') + '</div>' +
        '<div class="tools-grid group-grid">' + g.ids.map(card).join('') + '</div>').join('');

    const busyNote = state.busy ? '<div class="busy-note">Working: ' + esc(state.busy === 'chat' ? 'thinking' : (TOOL_LABEL[state.busy] || state.busy).toLowerCase()) + '… please wait</div>' : '';
    const o = state.output;
    const nextIds = o && o.toolId ? (o.next || NEXT[o.toolId] || []).filter((id) => id !== o.toolId) : [];
    const outSection = o ? '<div class="section" id="tool-output"><div class="section-header"><div class="section-title">' + esc(o.title) + '</div>' +
        '<span class="chip chip-' + (o.status || 'ok') + '">' + ({ ok: 'All good', warn: 'Needs attention', error: 'Problem found' }[o.status || 'ok']) + '</span></div>' +
        '<div class="section-body">' + renderBlocks(o.blocks) +
        ((o.actions && o.actions.length) ? '<div class="out-actions">' + o.actions.map((a) => '<button class="btn-act" data-cmd="action" data-name="' + a.name + '"' + (a.arg ? ' data-arg="' + a.arg + '"' : '') + '>' + esc(a.label) + '</button>').join('') + '</div>' : '') +
        (nextIds.length ? '<div class="next-row"><span class="next-label">What next?</span>' + nextIds.map((id) => '<button class="btn-act" data-cmd="tool" data-id="' + id + '">' + esc(cap(TOOL_LABEL[id])) + '</button>').join('') + '</div>' : '') +
        '</div></div>' : '';
    const chips = state.attachments.map((a, i) => '<span class="attach-chip">' + (a.image ? '🖼 ' : '📎 ') + esc(a.name) + ' <b data-cmd="removeAttach" data-index="' + i + '">×</b></span>').join('');

    return '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>' + CSS + EXTRA_CSS + '</style></head><body>' +
        '<div class="hero"><div class="robot-wrap mood-' + mood + '">' + getRobotSVG(mood) + '</div>' +
        '<h1>Welcome to CodeScale</h1><p>Find code that works small but breaks big.<br>Evidence first, AI second.</p>' +
        '<div class="inspect-btn" data-cmd="analyze" title="Check my file (same as ANALYZE COMPLEXITY)">›</div>' +
        '<div class="inspect-label">Inspect Code</div>' +
        '<div class="inspect-sub">Click the arrow to check your file in one go.</div>' + busyNote + '</div>' +

        '<div class="guide"><div class="guide-title">👋 New here? Three easy steps</div><ol>' +
        '<li><b>Open a Python file</b> in the editor. Its name shows below.</li>' +
        '<li><b>Click a tool.</b> Not sure which? Start with <b>ANALYZE COMPLEXITY</b>. It checks your whole file.</li>' +
        '<li><b>Read the result</b> under the tools. The 💡 box explains it in plain words, and <b>What next?</b> suggests the next step.</li></ol></div>' +

        '<div class="chat-target target-bar"><span class="target-label">Working on:</span><span class="target-badge">' + esc(filename || 'No file open yet') + '</span>' +
        '<button class="change-btn" data-cmd="changeTarget">Change file</button></div>' +

        '<div class="section"><div class="section-header"><div class="section-title">Choose a Tool</div><span style="color:#6a6358;font-size:0.72em">Click any card</span></div>' +
        '<div class="section-body">' + groups + '</div></div>' +

        outSection +

        '<div class="section"><div class="section-header"><div class="section-title">Chat with CodeScale</div><span style="color:#6a6358;font-size:0.72em">Ask in your own words</span></div><div class="section-body">' +
        '<div class="chat-target"><span class="target-label">AI:</span><span class="target-badge">' + esc(state.provider) + '</span><button class="change-btn" data-cmd="setKey">🔑 API key</button></div>' +
        '<div class="chat-target"><span class="target-label">Saves to:</span><span class="target-badge">' + esc(state.projectsRoot || (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length ? vscode.workspace.workspaceFolders[0].uri.fsPath : 'asks you the first time')) + '</span><button class="change-btn" data-cmd="changeFolder">Change folder</button></div>' +
        renderChat() + (chips ? '<div class="chips">' + chips + '</div>' : '') +
        '<textarea class="chat-input" placeholder="Tell me what to build, e.g. Make a snake game  ·  Make a shopping website  ·  Clean the attached CSV   (Ctrl+Enter to send)"></textarea>' +
        '<div class="chat-actions"><button class="btn-attach" data-cmd="attach">+ Attach file</button><button class="btn-generate" id="btn-generate" data-cmd="generate">Generate</button></div></div></div>' +

        '<script>(function(){var vscode=acquireVsCodeApi();var st=vscode.getState()||{};var ta=document.querySelector(".chat-input");' +
        'if(ta&&st.draft)ta.value=st.draft;if(st.scroll)window.scrollTo(0,st.scroll);' +
        (fresh ? 'var o=document.getElementById("tool-output");if(o)o.scrollIntoView({block:"start"});' : '') +
        'function save(){vscode.setState({draft:ta?ta.value:"",scroll:window.scrollY});}' +
        'window.addEventListener("scroll",save);if(ta)ta.addEventListener("input",save);' +
        'window.addEventListener("message",function(ev){var d=ev.data;if(d&&d.type==="progress"){var s=document.getElementById("stream-status");if(s)s.textContent=d.text;}});' +
        'document.addEventListener("click",function(e){var el=e.target.closest("[data-cmd]");if(!el)return;if(el.dataset.cmd==="fill"){if(ta){ta.value=el.dataset.text;ta.focus();save();}return;}var m={command:el.dataset.cmd};' +
        'for(var k in el.dataset){if(k!=="cmd")m[k]=el.dataset[k];}' +
        'if(m.command==="generate"){m.text=ta.value;ta.value="";save();}vscode.postMessage(m);});' +
        'if(ta)ta.addEventListener("keydown",function(e){if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){document.getElementById("btn-generate").click();}});' +
        '})();</script></body></html>';
}

function render() {
    if (!panel) return;
    try { panel.webview.html = buildHtml(); } catch (e) { log('Render failed: ' + (e && e.stack || e)); }
}

function ensurePanel() {
    if (panel) { panel.reveal(undefined, true); return; }
    panel = vscode.window.createWebviewPanel('codescaleAI', 'CodeScale AI', vscode.ViewColumn.Two, { enableScripts: true });
    panel.onDidDispose(() => { panel = null; });
    panel.webview.onDidReceiveMessage(onMessage);
}

async function cmdAnalyze(fromPanel) {
    if (state.busy) { vscode.window.showInformationMessage('CodeScale is still busy. Please wait a moment.'); return; }
    const ed = vscode.window.activeTextEditor;
    if (!fromPanel && ed && isReal(ed.document)) state.target = ed.document.uri.toString();
    const doc = getTargetDoc();
    if (!doc) { vscode.window.showErrorMessage('No file open. Please open a Python file first.'); return; }
    ensurePanel();
    await runTool('complexity');
}

function activate(context) {
    ctxExt = context;
    state.projectsRoot = context.globalState.get('codescale.projectsRoot', null);
    outChannel = vscode.window.createOutputChannel('CodeScale AI');
    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.analyze', () => cmdAnalyze(false)),
        vscode.window.onDidChangeActiveTextEditor((ed) => {
            if (Date.now() < suppressSwitchUntil) return;
            if (ed && isReal(ed.document) && isPy(ed.document) && state.target !== ed.document.uri.toString()) {
                state.target = ed.document.uri.toString();
                state.findings = []; state.complexity = null; state.complexityInfo = null; state.analyzed = false;
                if (!state.busy) render();
            }
        }),
        diagnosticCollection, secretsCollection, outChannel
    );
    refreshProvider();
}

function deactivate() { diagnosticCollection.clear(); secretsCollection.clear(); }

module.exports = {
    activate, deactivate,
    _internals: { parseFences, parseReply, collectFiles, detectRun, sanitizeRel, analyzeStructures, scanSecrets, buildTestFile, outputToMarkdown, parseBlocks, scaffoldFromScript, fmtTime },
};


// =====================================================================
// ADDED: the rest of the CodeScale AI features (Groq key + chat + workspace,
// hygiene / repository analysis / CSV cleaning / Quick Targets sidebar,
// GitHub integration, SDI, Plugin, Pet, Sketch, API Auditor, Shield,
// AI Studio, Error Fixer ...). Everything above this line is unchanged.
// This block is guarded: if its sibling files (verify.js, phase4.js, sdi/ ...)
// are missing, only the added features are skipped and the code above still works.
// =====================================================================
let __CodeScaleFull = null;
let __CodeScaleFullError = null;
try {
__CodeScaleFull = (function () {
const module = { exports: {} };
const exports = module.exports;
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const rawVscode = vscode;
// ---- local profile (no sign-in): one-time move of data saved under an old account ----
const { create: createAuth } = (() => {
const fs = require('fs');
const crypto = require('crypto');

function create({ vscode, context: raw }) {
    const me = { id: 'local', name: 'You', email: 'local@codescale.ai' };
    const status = () => ({ signedIn: true, user: me });

    // Older versions kept everything under 'u:<id>:'. Copy it back to the plain keys once.
    async function migrate() {
        try {
            if (raw.globalState.get('codescale-auth.migrated')) return;
            const users = raw.globalState.get('codescale-auth.users', {}) || {};
            let uid = null;
            try { const s = JSON.parse((await raw.secrets.get('codescale-auth.session')) || 'null'); if (s && users[s.uid]) uid = s.uid; } catch { /* no session */ }
            if (!uid) uid = Object.keys(users)[0] || null;
            if (uid) {
                const u = users[uid];
                if (u && u.email) me.email = u.email;
                const pre = 'u:' + uid + ':';
                for (const key of raw.globalState.keys()) {
                    if (!key.startsWith(pre)) continue;
                    const plain = key.slice(pre.length);
                    if (raw.globalState.get(plain) === undefined) await raw.globalState.update(plain, raw.globalState.get(key));
                }
                const names = ['codescale-ai.groqApiKey', 'codescale-ai.githubToken'];
                for (const a of raw.globalState.get('codescale-ai.githubAccounts', []) || []) if (a && a.login) names.push('codescale-ai.ghtoken.' + a.login);
                for (const name of names) {
                    try {
                        const v = await raw.secrets.get(pre + name);
                        if (v && !(await raw.secrets.get(name))) await raw.secrets.store(name, v);
                    } catch { /* nothing to copy */ }
                }
                try {
                    const from = vscode.Uri.joinPath(raw.globalStorageUri, 'users', uid).fsPath;
                    for (const f of fs.readdirSync(from)) {
                        const to = vscode.Uri.joinPath(raw.globalStorageUri, f).fsPath;
                        if (!fs.existsSync(to)) { try { fs.renameSync(vscode.Uri.joinPath(raw.globalStorageUri, 'users', uid, f).fsPath, to); } catch { /* keep old copy */ } }
                    }
                } catch { /* no folder */ }
            }
            await raw.globalState.update('codescale-auth.migrated', true);
        } catch { /* migration is best effort */ }
    }

    return {
        context: raw,
        ready: migrate(),
        status,
        isSignedIn: () => true,
        onChange: () => ({ dispose() { /* nothing changes */ } })
    };
}

    return { create };
})();
const Groq = require('groq-sdk').default;
// ADAPTIVE: personalization engine. Optional: if adaptive.js is missing, CodeScale works exactly as before.
let AdaptiveMod = null;
try {
    AdaptiveMod = require('./adaptive');
} catch (error) {
    console.error('CodeScale Adaptive engine could not load:', error);
}
const { registerVerifyCommand } = require('./verify');
const { registerPhase4Commands } = require('./phase4');
const { registerPhase5Commands } = require('./phase5');
const { recordHistory: recordHistoryRaw, registerHistoryCommands } = require('./history');
let CXCore = null;
try {
    CXCore = require('./crossover-core');
} catch (error) {
    // Find Crossover is optional: a missing crossover-core.js must never stop the rest of CodeScale.
    console.error('CodeScale Find Crossover could not load:', error);
}
let createSdi = null;
let sdiLoadError = null;
try {
    createSdi = require('./sdi').create;
} catch (error) {
    // A missing or broken sdi folder must never stop the rest of CodeScale from loading.
    sdiLoadError = error;
    console.error('CodeScale System Design could not load:', error);
}
let createDataClean = null;
let dcLoadError = null;
try {
    createDataClean = require('./dataclean').create;
} catch (error) {
    // A missing or broken dataclean folder must never stop the rest of CodeScale from loading.
    dcLoadError = error;
    console.error('CodeScale Clean Data could not load:', error);
}
let plgMod = null;
let createPluginStudio = null;
let plgLoadError = null;
try {
    plgMod = require('./plugin-studio');
    createPluginStudio = plgMod.create;
} catch (error) {
    // A missing or broken plugin-studio.js must never stop the rest of CodeScale from loading.
    plgLoadError = error;
    console.error('CodeScale Plugin Studio could not load:', error);
}
let createPetStudio = null;
let petLoadError = null;
try {
    createPetStudio = require('./pet-studio').create;
} catch (error) {
    // A missing or broken pet-studio.js must never stop the rest of CodeScale from loading.
    petLoadError = error;
    console.error('CodeScale Pet Studio could not load:', error);
}
let createPetOverlay = null;
try {
    createPetOverlay = require('./pet-overlay').create;
} catch (error) {
    // A missing pet-overlay.js must never stop the rest of CodeScale from loading.
    console.error('CodeScale Pet Overlay could not load:', error);
}
let createSketchStudio = null;
let skLoadError = null;
try {
    createSketchStudio = require('./sketch-studio').create;
} catch (error) {
    // A missing or broken sketch-studio.js must never stop the rest of CodeScale from loading.
    skLoadError = error;
    console.error('CodeScale Sketch to Web could not load:', error);
}
let createApiGateway = null;
let gwLoadError = null;
try {
    createApiGateway = require('./gateway/api-gateway').create;
} catch (error) {
    // A missing or broken api-gateway.js must never stop the rest of CodeScale from loading.
    gwLoadError = error;
    console.error('CodeScale API Keys could not load:', error);
}

let createApiAuditor = null;
let audLoadError = null;
try {
    createApiAuditor = require('./api-auditor-accounts').create;
} catch (error) {
    // A missing or broken api-auditor.js must never stop the rest of CodeScale from loading.
    audLoadError = error;
    console.error('CodeScale API Security Auditor could not load:', error);
}

let createShield = null;
let shdLoadError = null;
try {
    createShield = require('./security-shield').create;
} catch (error) {
    // A missing or broken security-shield.js must never stop the rest of CodeScale from loading.
    shdLoadError = error;
    console.error('CodeScale Security Shield could not load:', error);
}

let createAiStudio = null;
let aieLoadError = null;
try {
    createAiStudio = require('./ai-studio').create;
} catch (error) {
    // A missing or broken ai-studio.js must never stop the rest of CodeScale from loading.
    aieLoadError = error;
    console.error('CodeScale AI Engineering Studio could not load:', error);
}

let createErrorFixer = null;
let efLoadError = null;
try {
    createErrorFixer = require('./error-fixer').create;
} catch (error) {
    // A missing or broken error-fixer.js must never stop the rest of CodeScale from loading.
    efLoadError = error;
    console.error('CodeScale Error Solver could not load:', error);
}

const MODEL = 'openai/gpt-oss-120b';
// The main model reads text only. Pictures are read by a vision model first,
// and its written description is what the main model works from.
// Groq changes its vision models often, so this is only a wish list. At run
// time it is checked against the models your key can really use. You can also
// force one with the setting "codescale-ai.visionModel".
const VISION_MODELS = [
    'qwen/qwen3.6-27b',
    'qwen/qwen3.8-27b',
    'meta-models/muse-spark-open',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'meta-llama/llama-4-maverick-17b-128e-instruct'
];
let visionCache = { at: 0, ids: null };
const SECRET_KEY = 'codescale-ai.groqApiKey';
const MAX_FILE_BYTES = 30000;
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;

// The only commands the chat panel buttons are allowed to run.
const PANEL_COMMANDS = {
    'codescale-ai.scanSecrets': 'Scan for Secrets',
    'codescale-ai.checkHygiene': 'Check Code Hygiene',
    'codescale-ai.analyzeRepository': 'Analyze Repository',
    'codescale-ai.cleanCsv': 'Clean CSV File',
    'codescale-ai.runTests': 'Run Tests',
    'codescale-ai.findWorstCase': 'Find Worst-Case Input',
    'codescale-ai.compareImplementations': 'Find Crossover'
};

// Commands that work on the open Python file: the panel brings it to the
// front first (clicking a panel button takes focus away from the editor).
const PYTHON_REQUIRED = new Set([
    'codescale-ai.scanSecrets',
    'codescale-ai.checkHygiene',
    'codescale-ai.findWorstCase',
    'codescale-ai.compareImplementations'
]);

// Which tools would help with this file? Pure function: it only reads the
// results of the engine, so the same rules apply on Inspect and after a save.
const SLOW_ESTIMATE = /n\^[2-9]|2\^n|n!/i;

function deriveNeeds(analysis, dsa, tests, secrets) {
    const needs = [];
    const add = (tool, reason) => needs.push({ tool, reason });

    const slow = ((analysis && analysis.functions) || []).filter(
        fn => SLOW_ESTIMATE.test(String(fn.time_complexity_estimate || ''))
    );
    const issues = ((tests && tests.functions) || []).reduce(
        (sum, fn) => sum + (fn.potential_issues || []).length,
        0
    );
    const untested =
        !!tests &&
        tests.coverage_status === 'available' &&
        (tests.suggested || 0) > 0 &&
        (tests.covered || 0) === 0;
    const recommendations = ((dsa && dsa.recommendations) || []).length;

    if (slow.length) {
        add('complexity', 'Slow code found');
        add('benchmark', 'Slow code worth measuring');
    }

    if (recommendations) add('dsa', 'Faster data structures are possible');
    if (issues || untested) add('suggestTests', 'Crash risks or untested cases');
    if (issues || slow.length) add('worstCase', 'Risky or slow inputs are likely');
    if (secrets && secrets.count > 0) add('secrets', 'A possible secret was found');

    return needs;
}

function activate(rawContext) {
    // Sign-in: `context` is a per-user view of the extension context, so every
    // save and read below stays inside the signed-in user's own data.
    const auth = createAuth({ vscode: rawVscode, context: rawContext });
    const context = auth.context;
    const output = vscode.window.createOutputChannel('CodeScale AI');
    const diagnosticCollection =
        vscode.languages.createDiagnosticCollection('codescale-ai');

    context.subscriptions.push(output, diagnosticCollection);

    function errorText(error) {
        return error instanceof Error ? error.message : String(error);
    }

    // ---------------------------------------------------------------
    // GitHub integration
    //
    // Sign-in uses VS Code's own GitHub provider. The token lives in memory
    // only and is handed to git per command (never written into a remote URL,
    // a file, globalState or a log). Every git WRITE (commit, push, branch,
    // set up, create repo) needs a button click AND a confirmation.
    // ---------------------------------------------------------------

    const GH_PAT_SECRET = 'codescale-ai.githubToken';
    const ghState = { token: null, user: null };

    function workspaceRootPath() {
        const folders = vscode.workspace.workspaceFolders;
        return folders && folders.length ? folders[0].uri.fsPath : null;
    }

    // Strip the token (and its base64 form) from anything shown to the user.
    function scrub(text) {
        let s = String(text || '');
        if (ghState.token) {
            const basic = Buffer.from(`x-access-token:${ghState.token}`).toString('base64');
            s = s.split(ghState.token).join('***').split(basic).join('***');
        }
        return s;
    }

    function friendlyGitError(raw) {
        const m = String(raw || '').trim();
        if (/not a git repository/i.test(m)) {
            return 'This folder is not a git repository yet. Press "Set up Git here" first.';
        }
        if (/authentication failed|could not read (username|password)|terminal prompts disabled|invalid (username|credentials)|403|permission to .* denied|repository not found|access denied/i.test(m)) {
            return 'GitHub did not accept the sign-in, or you do not have write access to this repository. Disconnect and connect again, then check the repository permissions.';
        }
        if (/non-fast-forward|fetch first|failed to push some refs|updates were rejected/i.test(m)) {
            return 'GitHub has newer commits than your copy. Press Pull first, then Push again.';
        }
        if (/refusing to merge unrelated histories/i.test(m)) {
            return 'This folder and the GitHub repository have different histories, so they cannot be joined automatically. Pick an empty repository, or use Create new repo.';
        }
        if (/not possible to fast-forward|divergent branches|need to specify how to reconcile/i.test(m)) {
            return 'Your copy and GitHub both have new commits, so Pull cannot merge them by itself. Resolve it in VS Code Source Control, then try again.';
        }
        if (/couldn't find remote ref|could not find remote branch/i.test(m)) {
            return 'That branch is not on GitHub yet. Press Push to publish it first.';
        }
        if (/would be overwritten|please commit your changes or stash/i.test(m)) {
            return 'You have uncommitted changes that would be overwritten. Commit them first, then try again.';
        }
        if (/no upstream|has no upstream branch/i.test(m)) {
            return 'This branch is not linked to GitHub yet. Press Push to publish it.';
        }
        if (/could not resolve host|unable to access|network is unreachable|connection (timed out|refused|reset)|ssl/i.test(m)) {
            return 'Could not reach GitHub. Check your internet connection (or proxy settings) and try again.';
        }
        if (/already exists/i.test(m)) return m.split('\n')[0];
        return m.split('\n').slice(0, 4).join('\n').slice(0, 500) || 'Git reported an error.';
    }

    // Run git (no shell). Network commands get the GitHub token as a scoped,
    // one-off HTTP header and can never open a password prompt.
    function git(args, cwd, opts = {}) {
        let full = args;

        if (opts.auth && ghState.token) {
            const basic = Buffer.from(`x-access-token:${ghState.token}`).toString('base64');
            full = ['-c', `http.https://github.com/.extraHeader=Authorization: Basic ${basic}`, ...args];
        }

        return new Promise((resolve, reject) => {
            cp.execFile('git', full, {
                cwd,
                encoding: 'utf8',
                timeout: opts.timeout || (opts.auth ? 90000 : 20000),
                maxBuffer: 20 * 1024 * 1024,
                env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', LC_ALL: 'C' }
            }, (err, stdout, stderr) => {
                if (err) {
                    if (err.code === 'ENOENT') {
                        const e = new Error('Git is not installed (or not on your PATH). Install Git from git-scm.com and restart VS Code.');
                        e.raw = 'ENOENT';
                        return reject(e);
                    }
                    if (err.killed) {
                        const e = new Error('Git took too long and was stopped. Check your internet connection and try again.');
                        e.raw = 'timeout';
                        return reject(e);
                    }
                    const raw = scrub((stderr || stdout || err.message || '').toString());
                    const e = new Error(friendlyGitError(raw));
                    e.raw = raw;
                    return reject(e);
                }
                resolve({ raw: stdout, err: scrub(stderr || '') });
            });
        });
    }

    async function gitText(args, cwd, opts) {
        return (await git(args, cwd, opts)).raw.trim();
    }

    // Which folder do git actions apply to? The folder of the project, file or
    // folder the person is working on in CodeScale; else the open VS Code folder.
    function resolveGitDir(ctx, state) {
        let p = null;

        try {
            if (ctx && ctx.uri) {
                const u = vscode.Uri.parse(String(ctx.uri));
                if (u.scheme === 'file') p = u.fsPath;
            } else if (ctx && ctx.folder && path.isAbsolute(String(ctx.folder))) {
                p = path.resolve(String(ctx.folder));
            }
        } catch {
            p = null;
        }

        if (!p && state && state.target && state.target.scheme === 'file') p = state.target.fsPath;
        if (!p) p = workspaceRootPath();
        if (!p) return null;

        try {
            const st = fs.statSync(p);
            if (st.isFile()) p = path.dirname(p);
        } catch {
            return null;
        }

        return p;
    }

    function parseRemote(url) {
        const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(String(url || '').trim());
        return m ? m[1] : '';
    }

    async function repoInfo(dir) {
        const info = {
            dir,
            name: path.basename(dir) || dir,
            isRepo: false,
            root: null,
            nested: false,
            unsafeRoot: false,
            branch: '',
            remote: '',
            remoteUrl: '',
            hasCommits: false,
            upstream: '',
            ahead: 0,
            behind: 0
        };

        try {
            info.root = path.normalize(await gitText(['rev-parse', '--show-toplevel'], dir));
            info.isRepo = true;
        } catch {
            return info;
        }

        // A repository above the project folder (for example one created in the
        // home folder by mistake) must never be committed to by accident.
        const rootOf = p => path.parse(p).root === p;
        if (rootOf(info.root) || path.resolve(info.root) === path.resolve(os.homedir())) {
            info.unsafeRoot = true;
        }

        info.nested = path.resolve(info.root) !== path.resolve(dir);

        try {
            info.branch = await gitText(['symbolic-ref', '--short', 'HEAD'], info.root);
        } catch {
            try {
                info.branch = `detached @ ${await gitText(['rev-parse', '--short', 'HEAD'], info.root)}`;
            } catch {
                info.branch = '';
            }
        }

        try {
            await git(['rev-parse', '--verify', '-q', 'HEAD'], info.root);
            info.hasCommits = true;
        } catch {
            info.hasCommits = false;
        }

        try {
            info.remoteUrl = await gitText(['remote', 'get-url', 'origin'], info.root);
            info.remote = parseRemote(info.remoteUrl);
        } catch {
            info.remoteUrl = '';
        }

        if (info.hasCommits) {
            try {
                info.upstream = await gitText(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], info.root);
                const lr = await gitText(['rev-list', '--left-right', '--count', '@{u}...HEAD'], info.root);
                const [behind, ahead] = lr.split(/\s+/).map(n => parseInt(n, 10) || 0);
                info.behind = behind;
                info.ahead = ahead;
            } catch {
                info.upstream = '';
                try {
                    info.ahead = parseInt(await gitText(['rev-list', '--count', 'HEAD', '--not', '--remotes'], info.root), 10) || 0;
                } catch {
                    info.ahead = 0;
                }
            }
        }

        return info;
    }

    // `git status` as [{status, name, orig}] limited to the project folder.
    async function readStatus(info) {
        const r = await git(['status', '--porcelain=v1', '-z', '-uall', '--', '.'], info.dir);
        const parts = r.raw.split('\0');
        const files = [];

        for (let i = 0; i < parts.length; i++) {
            const e = parts[i];
            if (!e || e.length < 4) continue;

            const X = e[0];
            const Y = e[1];
            const name = e.slice(3);
            let orig = '';

            if (X === 'R' || X === 'C' || Y === 'R' || Y === 'C') orig = parts[++i] || '';

            let status = X !== ' ' && X !== '?' ? X : Y;
            if (X === '?') status = 'U';
            if (status === 'C') status = 'A';
            if (status === '?' || status === ' ') status = 'M';

            files.push({ status, name, orig });
        }

        files.sort((a, b) => a.name.localeCompare(b.name));

        return { files: files.slice(0, 500), total: files.length };
    }

    async function fetchGitHubJson(url, options = {}) {
        const res = await fetch(url, {
            ...options,
            headers: {
                Authorization: `Bearer ${ghState.token}`,
                Accept: 'application/vnd.github+json',
                'User-Agent': 'CodeScale-AI',
                ...(options.headers || {})
            }
        });

        let body = null;
        try { body = await res.json(); } catch { body = null; }

        if (!res.ok) {
            const err = new Error((body && body.message) || `GitHub answered ${res.status}.`);
            err.status = res.status;
            err.body = body;
            throw err;
        }

        return body;
    }

    // Repositories the signed-in account can write to (up to 300, newest first).
    async function fetchGitHubRepos() {
        const all = [];

        for (let page = 1; page <= 3; page++) {
            const batch = await fetchGitHubJson(
                `https://api.github.com/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`
            );
            all.push(...(batch || []));
            if (!batch || batch.length < 100) break;
        }

        return all
            .filter(r => !r.permissions || r.permissions.push !== false)
            .map(r => ({
                full_name: r.full_name,
                private: !!r.private,
                clone_url: r.clone_url,
                default_branch: r.default_branch || 'main'
            }));
    }

    // ---------------------------------------------------------------
    // GitHub accounts
    //
    // "Connected" is remembered per computer, so pressing Disconnect really
    // disconnects: nothing silently signs back in until the person presses
    // Connect again. Connecting always asks for approval and lets the person
    // choose (or add) the GitHub account to use.
    // ---------------------------------------------------------------

    const GH_ACCT_KEY = 'codescale-ai.githubAccount';
    const GH_RECENT_KEY = 'codescale-ai.githubRecent';

    const GH_ACCTS_KEY = 'codescale-ai.githubAccounts';
    const GH_TOKEN_PREFIX = 'codescale-ai.ghtoken.';

    function ghAccounts() {
        return context.globalState.get(GH_ACCTS_KEY, []) || [];
    }

    function ghAccountsPayload() {
        return {
            command: 'ghAccounts',
            accounts: ghAccounts().map(a => ({ login: a.login, kind: a.kind })),
            active: ghState.user
        };
    }

    async function ghSetActive(login, token, account) {
        ghState.token = token;
        ghState.user = login;

        if (account) {
            const list = ghAccounts().filter(a => a.login !== account.login);
            list.unshift(account);
            await context.globalState.update(GH_ACCTS_KEY, list.slice(0, 12));
        }

        await context.globalState.update(GH_ACCT_KEY, { connected: true, login });
    }

    // Ask GitHub who a token belongs to, without touching the current sign-in.
    async function ghWhoIs(token) {
        const previous = ghState.token;
        ghState.token = token;

        try {
            return (await fetchGitHubJson('https://api.github.com/user')).login;
        } finally {
            ghState.token = previous;
        }
    }

    async function finishSignIn(session) {
        const login = await ghWhoIs(session.accessToken);

        await ghSetActive(login, session.accessToken, {
            login,
            kind: 'vscode',
            vsId: session.account.id,
            vsLabel: session.account.label
        });

        return login;
    }

    // Sign in through VS Code. The account picker lets the person choose an
    // account they already use or sign in to another one.
    async function ghSignInBrowser() {
        try {
            const session = await vscode.authentication.getSession('github', ['repo'], {
                clearSessionPreference: true,
                createIfNone: true
            });

            return session ? await finishSignIn(session) : null;
        } catch (error) {
            if (/cancel|consent/i.test(String((error && error.message) || ''))) return null;
            throw error;
        }
    }

    // Add any account with a personal access token. Works without a browser.
    async function ghAddToken() {
        const raw = await vscode.window.showInputBox({
            title: 'Add a GitHub account with a token',
            prompt: 'Paste a personal access token (classic: "repo" scope, or fine-grained with Contents read and write). It is kept in VS Code\'s secure storage.',
            password: true,
            ignoreFocusOut: true,
            validateInput: v => (String(v || '').trim().length >= 20 ? null : 'That does not look like a full token yet.')
        });

        if (!raw) return null;

        const token = raw.trim();
        let login;

        try {
            login = await ghWhoIs(token);
        } catch (error) {
            throw new Error(
                error && error.status === 401
                    ? 'GitHub did not accept that token. Check that it is copied completely and has not expired.'
                    : friendlyApiError(error)
            );
        }

        await context.secrets.store(GH_TOKEN_PREFIX + login, token);
        await ghSetActive(login, token, { login, kind: 'token' });

        return login;
    }

    async function ghForgetAccount(login) {
        await context.globalState.update(GH_ACCTS_KEY, ghAccounts().filter(a => a.login !== login));
        await context.secrets.delete(GH_TOKEN_PREFIX + login);

        if (ghState.user === login) {
            ghState.token = null;
            ghState.user = null;
            await context.globalState.update(GH_ACCT_KEY, { connected: false });
        }
    }

    async function ghUseAccount(login) {
        const account = ghAccounts().find(a => a.login === login);

        if (!account) throw new Error('That account is no longer in the list.');

        if (account.kind === 'token') {
            const token = await context.secrets.get(GH_TOKEN_PREFIX + login);

            if (!token) {
                await ghForgetAccount(login);
                throw new Error('The saved token for that account is gone. Add it again.');
            }

            if (!(await ghWhoIs(token).catch(() => null))) {
                throw new Error('GitHub no longer accepts the saved token for that account. Remove it and add a new one.');
            }

            await ghSetActive(login, token);
            return login;
        }

        const session = await vscode.authentication.getSession('github', ['repo'], {
            account: { id: account.vsId, label: account.vsLabel },
            createIfNone: true
        });

        return session ? await finishSignIn(session) : null;
    }

    // Quietly bring back the account that was connected last (unless the
    // person pressed Disconnect).
    async function restoreGitHubSession() {
        const saved = context.globalState.get(GH_ACCT_KEY);

        if (!saved || !saved.connected) return false;

        try {
            const account = saved.login ? ghAccounts().find(a => a.login === saved.login) : null;

            if (account && account.kind === 'token') {
                const token = await context.secrets.get(GH_TOKEN_PREFIX + account.login);
                if (!token) return false;

                ghState.token = token;
                ghState.user = account.login;
                return true;
            }

            const session = await vscode.authentication.getSession('github', ['repo'], {
                account: account ? { id: account.vsId, label: account.vsLabel } : saved.id ? { id: saved.id, label: saved.label } : undefined,
                silent: true
            });

            if (!session) return false;

            await finishSignIn(session);
            return true;
        } catch {
            ghState.token = null;
            ghState.user = null;
            return false;
        }
    }

    async function ensureToken() {
        if (ghState.token) return;

        if (!(await restoreGitHubSession())) throw new Error('Connect GitHub first.');
    }

    // ---------------------------------------------------------------
    // Push / download files through the GitHub API. No local git needed, so
    // it works for loose files, folders and projects alike, and one push is
    // one commit.
    // ---------------------------------------------------------------

    const PUSH_SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.idea']);
    const PUSH_SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db']);
    const PUSH_SECRET_FILE = /^(\.env(\..*)?|id_rsa|id_ed25519|.*\.(pem|key|p12|pfx))$/i;
    const PUSH_MAX_FILES = 500;
    const PUSH_MAX_BYTES = 40 * 1024 * 1024;
    const PUSH_MAX_FILE = 25 * 1024 * 1024;

    function resolveItemPath(ref) {
        if (!ref) return null;

        try {
            if (ref.uri) {
                const u = vscode.Uri.parse(String(ref.uri));
                return u.scheme === 'file' ? u.fsPath : null;
            }

            if (path.isAbsolute(String(ref.folder || ''))) {
                const base = path.resolve(String(ref.folder));
                const full = path.resolve(path.join(base, String(ref.path || '')));
                return full === base || full.startsWith(base + path.sep) ? full : null;
            }
        } catch {
            return null;
        }

        return null;
    }

    function cleanRepoPath(value) {
        const parts = String(value || '').replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean);

        if (parts.some(p => p === '.' || p === '..' || /[:*?"<>|\0]/.test(p))) {
            throw new Error('That folder name inside the repository is not allowed.');
        }

        return parts.join('/');
    }

    async function collectPushFiles(abs) {
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st) throw new Error('That item was not found on your computer. It may have been moved or deleted.');

        const out = { name: path.basename(abs), isFolder: st.isDirectory(), files: [], skipped: [], bytes: 0 };

        if (!st.isDirectory()) {
            if (PUSH_SECRET_FILE.test(out.name)) {
                throw new Error(`${out.name} looks like a key or password file, so CodeScale will not upload it.`);
            }
            if (st.size > PUSH_MAX_FILE) throw new Error(`${out.name} is over 25 MB, which is too big to upload here.`);

            out.files.push({ rel: out.name, abs, size: st.size });
            return out;
        }

        async function walk(dir, prefix, depth) {
            if (depth > 12) return;

            let entries;
            try {
                entries = await fs.promises.readdir(dir, { withFileTypes: true });
            } catch {
                return;
            }

            entries.sort((a, b) => a.name.localeCompare(b.name));

            for (const e of entries) {
                const rel = prefix ? `${prefix}/${e.name}` : e.name;
                const full = path.join(dir, e.name);

                if (e.isDirectory()) {
                    if (!PUSH_SKIP_DIRS.has(e.name)) await walk(full, rel, depth + 1);
                    continue;
                }

                if (!e.isFile() || PUSH_SKIP_FILES.has(e.name)) continue;

                if (PUSH_SECRET_FILE.test(e.name)) {
                    out.skipped.push(`${rel} (looks like a key or password file)`);
                    continue;
                }

                const s = await fs.promises.stat(full);

                if (s.size > PUSH_MAX_FILE) {
                    out.skipped.push(`${rel} (over 25 MB)`);
                    continue;
                }

                out.files.push({ rel, abs: full, size: s.size });
                out.bytes += s.size;

                if (out.files.length > PUSH_MAX_FILES || out.bytes > PUSH_MAX_BYTES) {
                    throw new Error('This folder is too big to upload in one go (limit: 500 files or 40 MB). Push a smaller folder, or push it in parts.');
                }
            }
        }

        await walk(abs, '', 0);

        if (!out.files.length) throw new Error('There are no files to upload in this folder.');

        return out;
    }

    function friendlyApiError(error) {
        const status = error && error.status;
        const text = errorText(error);

        if (status === 401) return 'GitHub did not accept the sign-in. Open the account menu in the GitHub tool and sign in again.';
        if (status === 403) return 'GitHub refused this. You may not have write access, or the organization has to approve CodeScale AI first.';
        if (status === 404) return 'GitHub could not find that repository or branch, or you do not have access to it.';
        if (status === 409) return 'The branch changed on GitHub while uploading. Please try again.';
        if (status === 422 && /already exists|name already/i.test(text)) return 'That name is already taken on GitHub. Pick a different one.';

        return text;
    }

    const ghApi = (repo, suffix, options) => fetchGitHubJson(`https://api.github.com/repos/${repo}${suffix}`, options);
    const ghRefPath = b => String(b).split('/').map(encodeURIComponent).join('/');
    const ghJson = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const gitBlobSha = buf => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

    // Adds the files to one branch as a single commit. Files that are already
    // identical on GitHub are skipped.
    async function pushToGitHub({ repo, branch, newBranch, files, message, onProgress }) {
        const info = await ghApi(repo, '');

        if (info.permissions && info.permissions.push === false) {
            throw new Error(`You do not have write access to ${repo}.`);
        }

        const base = info.default_branch || 'main';
        const getRef = async b => {
            try {
                return await ghApi(repo, `/git/ref/heads/${ghRefPath(b)}`);
            } catch (e) {
                if (e.status === 404 || e.status === 409) return null;
                throw e;
            }
        };

        const parentRef = await getRef(newBranch ? base : branch);

        if (!parentRef) {
            // A brand new, empty repository: the first file creates the first commit.
            if (!(newBranch ? true : (await getRef(base)) === null)) {
                throw new Error(`The branch "${branch}" was not found in ${repo}.`);
            }

            const first = files[0];
            onProgress('Creating the first commit…');

            const created = await ghApi(
                repo,
                `/contents/${first.repoPath.split('/').map(encodeURIComponent).join('/')}`,
                ghJson('PUT', { message, content: first.buf.toString('base64') })
            );

            if (files.length === 1) {
                return { added: 1, updated: 0, unchanged: 0, branch: base, url: created.commit && created.commit.html_url };
            }

            const rest = await pushToGitHub({ repo, branch: base, newBranch: false, files: files.slice(1), message, onProgress });
            return { ...rest, added: rest.added + 1 };
        }

        if (newBranch && (await getRef(branch))) {
            throw new Error(`The branch "${branch}" already exists. Choose it from the list instead.`);
        }

        const parentSha = parentRef.object.sha;
        const parentCommit = await ghApi(repo, `/git/commits/${parentSha}`);
        const existing = new Map();

        try {
            const tree = await ghApi(repo, `/git/trees/${parentCommit.tree.sha}?recursive=1`);
            if (!tree.truncated) {
                for (const t of tree.tree) if (t.type === 'blob') existing.set(t.path, t.sha);
            }
        } catch {
            // cannot compare: upload everything
        }

        let added = 0;
        let updated = 0;
        let unchanged = 0;
        const todo = [];

        for (const f of files) {
            const old = existing.get(f.repoPath);

            if (old && old === gitBlobSha(f.buf)) {
                unchanged++;
                continue;
            }

            if (old) updated++;
            else added++;

            todo.push(f);
        }

        if (!todo.length) return { added: 0, updated: 0, unchanged, branch, nochange: true };

        const entries = [];
        let next = 0;
        let done = 0;

        async function worker() {
            while (next < todo.length) {
                const f = todo[next++];
                const blob = await ghApi(repo, '/git/blobs', ghJson('POST', { content: f.buf.toString('base64'), encoding: 'base64' }));

                entries.push({ path: f.repoPath, mode: '100644', type: 'blob', sha: blob.sha });
                done++;
                onProgress(`Uploading ${done} of ${todo.length}…`);
            }
        }

        await Promise.all([worker(), worker(), worker(), worker()]);

        onProgress('Saving the commit…');

        const tree = await ghApi(repo, '/git/trees', ghJson('POST', { base_tree: parentCommit.tree.sha, tree: entries }));
        const commit = await ghApi(repo, '/git/commits', ghJson('POST', { message, tree: tree.sha, parents: [parentSha] }));

        if (newBranch) await ghApi(repo, '/git/refs', ghJson('POST', { ref: `refs/heads/${branch}`, sha: commit.sha }));
        else await ghApi(repo, `/git/refs/heads/${ghRefPath(branch)}`, ghJson('PATCH', { sha: commit.sha }));

        return {
            added,
            updated,
            unchanged,
            branch,
            url: commit.html_url || `https://github.com/${repo}/commit/${commit.sha}`
        };
    }

    function pushRecent(entry) {
        const list = context.globalState.get(GH_RECENT_KEY, []) || [];
        list.unshift(entry);
        return context.globalState.update(GH_RECENT_KEY, list.slice(0, 20));
    }

    // Handle all GitHub panel messages from chat.html
    async function handleGitHubMessage(message, panel, state) {
        function ghSend(msg) {
            try { panel.webview.postMessage(msg); } catch { /* panel closed */ }
        }

        function result(label, text, ok) {
            ghSend({ command: 'ghResult', label, text, ok: ok !== false });
        }

        const confirmModal = async (text, action) =>
            (await vscode.window.showWarningMessage(text, { modal: true }, action)) === action;

        // Everything the panel shows about the current folder, in one message.
        async function sendState(dir, withStatus = true) {
            if (!dir) {
                ghSend({
                    command: 'ghContext',
                    dir: null,
                    message: 'No folder to work in yet. Open a CodeScale project that has a folder, add a folder to the workspace, or open a folder in VS Code.'
                });
                ghSend({ command: 'ghStatus', files: [], total: 0 });
                return null;
            }

            const info = await repoInfo(dir);
            ghSend({ command: 'ghContext', ...info });
            if (info.branch) ghSend({ command: 'ghBranch', branch: info.branch });

            if (withStatus && info.isRepo && !info.unsafeRoot) {
                try {
                    const s = await readStatus(info);
                    ghSend({ command: 'ghStatus', files: s.files, total: s.total });
                } catch (error) {
                    ghSend({ command: 'ghStatus', files: [], total: 0 });
                    result('Changes', errorText(error), false);
                }
            } else {
                ghSend({ command: 'ghStatus', files: [], total: 0 });
            }

            return info;
        }

        // Make sure we are in a real, safe git repository before a git action.
        async function needRepo(dir) {
            if (!dir) throw new Error('No folder to work in. Open a CodeScale project that has a folder first.');

            const info = await repoInfo(dir);
            if (!info.isRepo) throw new Error('This folder is not a git repository yet. Press "Set up Git here" first.');
            if (info.unsafeRoot) {
                throw new Error(`Git is tracking ${info.root}, which is too broad to commit from safely. Press "Set up Git here" to give this project its own repository.`);
            }
            return info;
        }

        async function linkOrigin(dir, repo, info) {
            const url = `https://github.com/${repo}.git`;
            if (info && info.remoteUrl) await git(['remote', 'set-url', 'origin', url], info.root || dir);
            else await git(['remote', 'add', 'origin', url], dir);
        }

        async function setupAndLink(dir, repo) {
            const info = await repoInfo(dir);
            const url = `https://github.com/${repo}.git`;
            let entries = [];
            try { entries = fs.readdirSync(dir).filter(n => n !== '.git'); } catch { entries = []; }

            // Proper repository of its own already: just point origin at the repo.
            if (info.isRepo && !info.nested && !info.unsafeRoot) {
                if (info.remote && info.remote.toLowerCase() === repo.toLowerCase()) {
                    result('Repository', `Already linked to ${repo}.`, true);
                    return;
                }

                const text = info.remote
                    ? `This folder is linked to ${info.remote}. Link it to ${repo} instead?`
                    : `Link "${info.name}" to ${repo} on GitHub? Nothing is uploaded until you press Push.`;
                if (!(await confirmModal(text, 'Link'))) return;
                await linkOrigin(dir, repo, info);
                result('Repository', `Linked to ${repo}.`, true);
                return;
            }

            // Empty folder: bring the repository down.
            if (!info.isRepo && entries.length === 0) {
                if (!(await confirmModal(`Download ${repo} from GitHub into "${dir}"?`, 'Download'))) return;
                await ensureToken();
                await git(['clone', url, '.'], dir, { auth: true, timeout: 180000 });
                result('Repository', `Downloaded ${repo}.`, true);
                return;
            }

            // Folder with files (not yet a repo, or only inside a bigger repo).
            const why = info.isRepo
                ? `"${info.name}" is inside another git repository (${info.root}). Give it its own repository and link it to ${repo}?`
                : `Set up Git in "${info.name}" and link it to ${repo}? Your files stay as they are. Nothing is uploaded until you press Push.`;
            if (!(await confirmModal(why, 'Set up & link'))) return;

            await git(['init'], dir);
            try { await git(['symbolic-ref', 'HEAD', 'refs/heads/main'], dir); } catch { /* keep default */ }
            await git(['remote', 'add', 'origin', url], dir);

            let remoteHasCode = false;
            try {
                await ensureToken();
                const heads = await gitText(['ls-remote', '--heads', 'origin'], dir, { auth: true });
                remoteHasCode = !!heads;
            } catch { /* offline or no access: the push will say so */ }

            result(
                'Repository',
                remoteHasCode
                    ? `Linked to ${repo}. That repository already has code, so Pull will not mix it with these files. Choose an empty repository or press Create new repo to keep things clean.`
                    : `Git is set up and linked to ${repo}. Pick the files, write a message and press Commit, then Push.`,
                !remoteHasCode
            );
        }

        const label = (message.command || '').replace(/^gh/, '') || 'GitHub';
        const quiet = new Set([
            'ghInit', 'ghGetRepos', 'ghGetState', 'ghGetStatus', 'ghGetHistory', 'ghDisconnect', 'ghOpenDiff',
            'ghConnect', 'ghSwitchAccount', 'ghOpenUrl', 'ghPublishOpen', 'ghBranches', 'ghPublish', 'ghDownloadOpen', 'ghDownload'
        ]);

        try {
            if (!quiet.has(message.command)) ghSend({ command: 'ghBusy', busy: true, op: label });

            const dir = resolveGitDir(message.ctx, state);

            const sendRecent = () => {
                const list = (context.globalState.get(GH_RECENT_KEY, []) || []).filter(x => x.user === ghState.user);
                ghSend({ command: 'ghRecent', items: list.slice(0, 6) });
            };

            // Tell the panel who is connected and refresh the repository list.
            const announce = async () => {
                ghSend({ command: 'ghConnected', user: ghState.user });
                ghSend(ghAccountsPayload());
                sendRecent();

                try {
                    ghSend({ command: 'ghRepos', repos: await fetchGitHubRepos() });
                } catch {
                    // the repository list will be fetched again when needed
                }
            };

            // Used by the push / download buttons: connect first if needed.
            const ensureConnected = async () => {
                if (ghState.token) return true;
                if (!(await restoreGitHubSession())) return false;

                await announce();
                return true;
            };

            // Come back automatically only if the person never pressed Disconnect.
            if (message.command === 'ghInit') {
                if (!ghState.token && !(await restoreGitHubSession())) {
                    ghSend(ghAccountsPayload());
                    ghSend({ command: 'ghDisconnected' });
                    return;
                }

                await announce();
                return;
            }

            if (message.command === 'ghConnect' || message.command === 'ghSwitchAccount') {
                const login = message.mode === 'token' ? await ghAddToken() : await ghSignInBrowser();

                if (!login) return;

                await announce();
                result('GitHub', `Connected as @${login}.`, true);
                return;
            }

            if (message.command === 'ghUseAccount') {
                const login = await ghUseAccount(String(message.login || ''));

                if (login) {
                    await announce();
                    result('GitHub', `Switched to @${login}.`, true);
                }

                return;
            }

            if (message.command === 'ghRemoveAccount') {
                await ghForgetAccount(String(message.login || ''));

                ghSend(ghAccountsPayload());
                if (!ghState.user) ghSend({ command: 'ghDisconnected' });
                else await announce();

                result('GitHub', 'Account removed from CodeScale.', true);
                return;
            }

            if (message.command === 'ghDisconnect') {
                ghState.token = null;
                ghState.user = null;
                await context.globalState.update(GH_ACCT_KEY, { connected: false });
                ghSend({ command: 'ghDisconnected' });
                result('GitHub', 'Disconnected. Your saved accounts are still listed, so you can switch back with one click.', true);
                return;
            }

            if (message.command === 'ghOpenUrl') {
                const url = String(message.url || '');
                if (/^https:\/\/github\.com\//i.test(url)) await vscode.env.openExternal(vscode.Uri.parse(url));
                return;
            }

            // Open the push / download dialog: connect if needed, then send what it needs.
            if (message.command === 'ghPublishOpen' || message.command === 'ghDownloadOpen') {
                const pull = message.command === 'ghDownloadOpen';

                try {
                    if (!(await ensureConnected())) {
                        ghSend({ command: 'ghPublishData', cancelled: true, needConnect: true });
                        return;
                    }

                    const abs = resolveItemPath(message.item);
                    if (!abs) throw new Error('Could not find that item on your computer.');

                    let found;

                    if (pull) {
                        const st = await fs.promises.stat(abs).catch(() => null);
                        if (!st) throw new Error('Could not find that item on your computer.');
                        // A file target downloads into the folder that holds the file.
                        const dir = st.isDirectory() ? abs : path.dirname(abs);
                        found = { name: path.basename(dir), isFolder: true, files: [], skipped: [] };
                    } else {
                        found = await collectPushFiles(abs);
                    }

                    ghSend({
                        command: 'ghPublishData',
                        pull,
                        name: found.name,
                        isFolder: found.isFolder,
                        count: found.files.length,
                        skipped: found.skipped.slice(0, 5),
                        skippedCount: found.skipped.length,
                        files: found.files.slice(0, PUSH_MAX_FILES).map(f => ({ rel: f.rel, size: f.size })),
                        user: ghState.user,
                        repos: await fetchGitHubRepos()
                    });
                } catch (error) {
                    ghSend({ command: 'ghPublishData', error: friendlyApiError(error) });
                }

                return;
            }

            if (message.command === 'ghBranches') {
                const repo = String(message.repo || '');
                if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return;

                await ensureToken();

                const list = await ghApi(repo, '/branches?per_page=100').catch(() => []);
                ghSend({ command: 'ghBranchesData', repo, branches: (list || []).map(b => b.name) });
                return;
            }

            if (message.command === 'ghPublish') {
                const progress = text => ghSend({ command: 'ghPublishProgress', text });

                try {
                    await ensureToken();

                    const abs = resolveItemPath(message.item);
                    if (!abs) throw new Error('Could not find that item on your computer.');

                    const subdir = cleanRepoPath(message.subdir);
                    let repo = String(message.repo || '');
                    let branch = String(message.branch || '').trim();
                    let newBranch = !!message.newBranch;

                    if (message.newRepo) {
                        const name = String(message.newRepo.name || '').trim();
                        if (!/^[\w.-]{1,100}$/.test(name)) throw new Error('Repository names can only use letters, numbers, dashes, dots and underscores.');
                    } else {
                        if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Choose a repository first.');
                        if (!/^(?!-)[\w./-]{1,100}$/.test(branch) || /\.\.|\/\/|\.lock$/.test(branch)) {
                            throw new Error('Choose a branch, or use letters, numbers, dashes, dots and slashes for a new one.');
                        }
                    }

                    progress('Reading your files…');
                    const found = await collectPushFiles(abs);
                    const files = [];
                    const only = Array.isArray(message.only) ? new Set(message.only.map(String)) : null;
                    const chosen = only ? found.files.filter(f => only.has(f.rel)) : found.files;

                    if (!chosen.length) throw new Error('Tick at least one file to push.');

                    for (const f of chosen) {
                        files.push({
                            repoPath: [subdir, found.isFolder ? f.rel : found.name].filter(Boolean).join('/'),
                            buf: await fs.promises.readFile(f.abs)
                        });
                    }

                    const commitMessage = String(message.message || '').trim() || `Add ${found.name} from CodeScale AI`;

                    if (message.newRepo) {
                        progress('Creating the repository…');

                        const created = await fetchGitHubJson('https://api.github.com/user/repos', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                name: String(message.newRepo.name).trim(),
                                private: message.newRepo.private !== false,
                                description: 'Created with CodeScale AI'
                            })
                        });

                        repo = created.full_name;
                        branch = created.default_branch || 'main';
                        newBranch = false;
                    }

                    const out = await pushToGitHub({ repo, branch, newBranch, files, message: commitMessage, onProgress: progress });

                    if (out.nochange) {
                        ghSend({
                            command: 'ghPublishDone',
                            ok: true,
                            text: `Everything is already up to date in ${repo}. Nothing needed to be pushed.`
                        });
                        return;
                    }

                    const parts = [];
                    if (out.added) parts.push(`${out.added} new`);
                    if (out.updated) parts.push(`${out.updated} updated`);
                    if (out.unchanged) parts.push(`${out.unchanged} already up to date`);

                    await pushRecent({
                        user: ghState.user,
                        name: found.name,
                        repo,
                        branch: out.branch,
                        url: `https://github.com/${repo}/tree/${ghRefPath(out.branch)}`,
                        at: Date.now()
                    });
                    sendRecent();

                    if (message.newRepo) ghSend({ command: 'ghRepos', repos: await fetchGitHubRepos().catch(() => []) });

                    ghSend({
                        command: 'ghPublishDone',
                        ok: true,
                        text: `Pushed to ${repo} on ${out.branch} (${parts.join(', ')}).`,
                        url: `https://github.com/${repo}/tree/${ghRefPath(out.branch)}`
                    });
                } catch (error) {
                    ghSend({ command: 'ghPublishDone', ok: false, text: friendlyApiError(error) });
                }

                return;
            }

            if (message.command === 'ghDownload') {
                const progress = text => ghSend({ command: 'ghPublishProgress', text });

                try {
                    await ensureToken();

                    const repo = String(message.repo || '');
                    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Choose a repository first.');

                    const picked = resolveItemPath(message.item);
                    const dst = picked ? await fs.promises.stat(picked).catch(() => null) : null;
                    if (!dst) throw new Error('The destination folder was not found on your computer.');
                    // A file target downloads into the folder that holds the file.
                    const destDir = dst.isDirectory() ? picked : path.dirname(picked);

                    const sub = cleanRepoPath(message.subpath);
                    const info = await ghApi(repo, '');
                    const branch = String(message.branch || '').trim() || info.default_branch || 'main';

                    progress('Reading the repository…');

                    const ref = await ghApi(repo, `/git/ref/heads/${ghRefPath(branch)}`).catch(e => {
                        if (e.status === 404 || e.status === 409) return null;
                        throw e;
                    });
                    if (!ref) throw new Error(`There is nothing to download: "${branch}" has no files yet.`);

                    const commit = await ghApi(repo, `/git/commits/${ref.object.sha}`);
                    const tree = await ghApi(repo, `/git/trees/${commit.tree.sha}?recursive=1`);
                    if (tree.truncated) throw new Error('This repository is too large to download here. Choose a folder inside it.');

                    let blobs = tree.tree.filter(t => t.type === 'blob' && t.mode !== '120000');
                    let wrapper = info.name;
                    let strip = 0;
                    let single = false;

                    if (sub) {
                        const exact = blobs.find(b => b.path === sub);

                        if (exact) {
                            blobs = [exact];
                            single = true;
                        } else {
                            blobs = blobs.filter(b => b.path.startsWith(sub + '/'));
                            wrapper = path.posix.basename(sub);
                            strip = sub.length + 1;
                        }
                    }

                    if (!blobs.length) throw new Error(sub ? `"${sub}" was not found in ${repo}.` : `${repo} has no files to download.`);

                    const total = blobs.reduce((sum, b) => sum + (b.size || 0), 0);
                    if (blobs.length > 300 || total > 30 * 1024 * 1024) {
                        throw new Error('That is too much to download at once (limit: 300 files or 30 MB). Choose a smaller folder inside the repository.');
                    }

                    const jobs = blobs.map(b => {
                        const rel = single ? path.posix.basename(b.path) : b.path.slice(strip);
                        const target = path.resolve(path.join(destDir, ...(single ? [] : [wrapper]), ...rel.split('/')));
                        return { sha: b.sha, rel, target };
                    });

                    if (jobs.some(j => !j.target.startsWith(path.resolve(destDir) + path.sep))) {
                        throw new Error('GitHub sent a file path that is not safe, so nothing was downloaded.');
                    }

                    const conflicts = [];
                    const skip = new Set();

                    for (const j of jobs) {
                        try {
                            const local = await fs.promises.readFile(j.target);
                            if (gitBlobSha(local) === j.sha) skip.add(j.target);
                            else conflicts.push(j.target);
                        } catch {
                            // not there yet: will be created
                        }
                    }

                    let keepMine = false;

                    if (conflicts.length) {
                        const answer = await vscode.window.showWarningMessage(
                            `${conflicts.length} file(s) already exist here and are different from GitHub.`,
                            { modal: true, detail: 'Replace them with the GitHub versions, or keep your versions and only download what is missing?' },
                            'Replace them',
                            'Keep mine'
                        );

                        if (!answer) {
                            ghSend({ command: 'ghPublishDone', pull: true, ok: false, text: 'Cancelled. Nothing was downloaded.' });
                            return;
                        }

                        keepMine = answer === 'Keep mine';
                    }

                    const todo = jobs.filter(j => !skip.has(j.target) && !(keepMine && conflicts.includes(j.target)));
                    let next = 0;
                    let done = 0;

                    async function worker() {
                        while (next < todo.length) {
                            const j = todo[next++];
                            const blob = await ghApi(repo, `/git/blobs/${j.sha}`);

                            await fs.promises.mkdir(path.dirname(j.target), { recursive: true });
                            await fs.promises.writeFile(j.target, Buffer.from(blob.content || '', 'base64'));

                            done++;
                            progress(`Downloading ${done} of ${todo.length}…`);
                        }
                    }

                    await Promise.all([worker(), worker(), worker(), worker()]);

                    const where = single ? path.basename(destDir) : `${path.basename(destDir)}/${wrapper}`;

                    ghSend({
                        command: 'ghPublishDone',
                        pull: true,
                        ok: true,
                        folder: String((message.item && message.item.folder) || ''),
                        text: todo.length
                            ? `Downloaded ${todo.length} file(s) from ${repo} into ${where}.`
                            : `Everything from ${repo} is already here. Nothing was downloaded.`
                    });
                } catch (error) {
                    ghSend({ command: 'ghPublishDone', pull: true, ok: false, text: friendlyApiError(error) });
                }

                return;
            }

            if (message.command === 'ghGetRepos') {
                await ensureToken();
                ghSend({ command: 'ghRepos', repos: await fetchGitHubRepos() });
                return;
            }

            if (message.command === 'ghGetState' || message.command === 'ghGetStatus') {
                await sendState(dir);
                return;
            }

            if (message.command === 'ghSelectRepo') {
                await ensureToken();

                const repo = String(message.repo || '');
                if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('That repository name is not valid.');
                if (!dir) throw new Error('No folder to work in. Open a CodeScale project that has a folder first.');

                await setupAndLink(dir, repo);
                await sendState(dir);
                return;
            }

            if (message.command === 'ghInitRepo') {
                if (!dir) throw new Error('No folder to work in. Open a CodeScale project that has a folder first.');

                const info = await repoInfo(dir);
                if (info.isRepo && !info.nested && !info.unsafeRoot) {
                    result('Git', 'This folder already has Git set up.', true);
                    return;
                }
                if (!(await confirmModal(`Set up Git in "${info.name}"? Your files stay as they are. Nothing is uploaded.`, 'Set up Git'))) return;

                await git(['init'], dir);
                try { await git(['symbolic-ref', 'HEAD', 'refs/heads/main'], dir); } catch { /* keep default */ }
                result('Git', 'Git is set up. Now pick a repository above, or press Create new repo.', true);
                await sendState(dir);
                return;
            }

            if (message.command === 'ghCreateRepo') {
                await ensureToken();
                if (!dir) throw new Error('No folder to work in. Open a CodeScale project that has a folder first.');

                const suggested = (path.basename(dir) || 'my-project').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'my-project';
                const name = await vscode.window.showInputBox({
                    title: 'Create a new GitHub repository',
                    prompt: 'Repository name',
                    value: suggested,
                    validateInput: v => /^[\w.-]{1,100}$/.test((v || '').trim()) ? null : 'Use letters, numbers, dashes, dots or underscores.'
                });
                if (!name) return;

                const vis = await vscode.window.showQuickPick(
                    [
                        { label: '$(lock) Private', detail: 'Only you (and people you invite) can see it', value: true },
                        { label: '$(globe) Public', detail: 'Anyone on the internet can see it', value: false }
                    ],
                    { title: 'Who can see this repository?', placeHolder: 'Choose visibility' }
                );
                if (!vis) return;

                if (!(await confirmModal(
                    `Create ${vis.value ? 'private' : 'public'} repository "${ghState.user}/${name.trim()}" on GitHub and link "${path.basename(dir)}" to it? Nothing is uploaded until you press Push.`,
                    'Create'
                ))) return;

                let created;
                try {
                    created = await fetchGitHubJson('https://api.github.com/user/repos', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ name: name.trim(), private: vis.value, description: 'Created with CodeScale AI' })
                    });
                } catch (error) {
                    if (error.status === 422) throw new Error(`You already have a repository called "${name.trim()}". Pick it from the list instead.`);
                    if (error.status === 403 || error.status === 404) throw new Error('GitHub would not let CodeScale create a repository. Disconnect and connect again, and approve the "repo" permission.');
                    throw error;
                }

                const info = await repoInfo(dir);
                if (!info.isRepo || info.nested || info.unsafeRoot) {
                    await git(['init'], dir);
                    try { await git(['symbolic-ref', 'HEAD', 'refs/heads/main'], dir); } catch { /* keep default */ }
                }
                const fresh = await repoInfo(dir);
                await linkOrigin(dir, created.full_name, fresh);

                ghSend({ command: 'ghRepos', repos: await fetchGitHubRepos() });
                result('New repo', `Created ${created.full_name} and linked it. Commit your files, then press Push.`, true);
                await sendState(dir);
                return;
            }

            if (message.command === 'ghSwitchBranch') {
                const info = await needRepo(dir);

                if (info.remote) {
                    try {
                        await ensureToken();
                        await git(['fetch', '--prune', 'origin'], info.root, { auth: true });
                    } catch { /* work with what we have */ }
                }

                const lines = async args => {
                    try { return (await gitText(args, info.root)).split('\n').map(s => s.trim()).filter(Boolean); }
                    catch { return []; }
                };

                const locals = await lines(['branch', '--format=%(refname:short)']);
                const remotes = (await lines(['branch', '-r', '--format=%(refname:short)']))
                    .filter(b => b.includes('/') && !b.endsWith('/HEAD'))
                    .map(b => b.replace(/^[^/]+\//, ''))
                    .filter(b => !locals.includes(b));

                const items = [
                    { label: '$(add) Create a new branch…', kind: 'new' },
                    ...locals.map(b => ({
                        label: b,
                        description: b === info.branch ? 'current branch' : 'on this computer',
                        kind: 'local'
                    })),
                    ...[...new Set(remotes)].map(b => ({ label: b, description: 'on GitHub', kind: 'remote' }))
                ];

                const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Switch to branch…' });
                if (!picked) return;

                if (picked.kind === 'new') {
                    const name = await vscode.window.showInputBox({
                        title: 'New branch',
                        prompt: 'Branch name (created from the branch you are on now)',
                        validateInput: v => /^(?!-)[\w./-]{1,100}$/.test((v || '').trim()) && !/\.\.|\/\/|\.lock$/.test(v) ? null : 'Use letters, numbers, dashes, dots, slashes or underscores.'
                    });
                    if (!name) return;
                    if (!(await confirmModal(`Create branch "${name.trim()}" and switch to it?`, 'Create branch'))) return;
                    await git(['checkout', '-b', name.trim()], info.root);
                } else if (picked.label === info.branch) {
                    return;
                } else {
                    if (!(await confirmModal(`Switch to branch "${picked.label}"?`, 'Switch'))) return;
                    if (picked.kind === 'remote') await git(['checkout', '-b', picked.label, '--track', `origin/${picked.label}`], info.root);
                    else await git(['checkout', picked.label], info.root);
                }

                result('Branch', `Now on "${(await repoInfo(dir)).branch}".`, true);
                await sendState(dir);
                return;
            }

            if (message.command === 'ghCommit') {
                const info = await needRepo(dir);
                const commitMsg = String(message.message || '').trim();
                if (!commitMsg) throw new Error('Enter a commit message first.');

                const paths = [...new Set(
                    (Array.isArray(message.files) ? message.files : [])
                        .flatMap(f => [f && f.name, f && f.orig])
                        .filter(p => typeof p === 'string' && p)
                )];
                if (!paths.length) throw new Error('Tick at least one file to commit.');

                if (!(await confirmModal(`Commit ${paths.length} file(s) with the message "${commitMsg}"?`, 'Commit'))) return;

                await git(['add', '-A', '--', ...paths], info.root);

                const run = () => git(['commit', '-m', commitMsg, '--', ...paths], info.root);

                try {
                    await run();
                } catch (error) {
                    if (!/tell me who you are|empty ident name|unable to auto-detect|user\.(name|email)/i.test(error.raw || '')) throw error;

                    const name = await vscode.window.showInputBox({ title: 'Git needs your name for commits', prompt: 'Your name (saved for this folder only)', value: ghState.user || '' });
                    if (!name) return;
                    const email = await vscode.window.showInputBox({
                        title: 'Git needs your email for commits',
                        prompt: 'Your email (saved for this folder only). Use your GitHub no-reply address if you want to keep it private.',
                        validateInput: v => /^\S+@\S+$/.test((v || '').trim()) ? null : 'Enter an email address.'
                    });
                    if (!email) return;

                    await git(['config', 'user.name', name.trim()], info.root);
                    await git(['config', 'user.email', email.trim()], info.root);
                    await run();
                }

                ghSend({ command: 'ghCommitted' });
                result('Commit', `Committed ${paths.length} file(s): "${commitMsg}"`, true);
                await sendState(dir);
                return;
            }

            if (message.command === 'ghPull') {
                const info = await needRepo(dir);
                if (!info.remote) throw new Error('No GitHub repository is linked yet. Pick one above, or press Create new repo.');
                await ensureToken();

                const args = info.upstream ? ['pull', '--ff-only'] : ['pull', '--ff-only', 'origin', info.branch];
                const out = await git(args, info.root, { auth: true });
                const text = (out.raw + '\n' + out.err).trim();

                result('Pull', /already up to date/i.test(text) ? 'Already up to date.' : (text.split('\n').slice(-6).join('\n') || 'Pulled.'), true);
                await sendState(dir);
                return;
            }

            if (message.command === 'ghPush') {
                const info = await needRepo(dir);
                if (!info.remote) throw new Error('No GitHub repository is linked yet. Pick one above, or press Create new repo.');
                if (!info.hasCommits) throw new Error('There is nothing to push yet. Commit your files first.');
                if (info.upstream && info.ahead === 0) {
                    result('Push', 'Everything is already on GitHub.', true);
                    return;
                }
                await ensureToken();

                const n = info.ahead || 1;
                if (!(await confirmModal(`Push ${n} commit(s) on "${info.branch}" to ${info.remote}?`, 'Push'))) return;

                await git(info.upstream ? ['push'] : ['push', '-u', 'origin', 'HEAD'], info.root, { auth: true });

                result('Push', `Pushed ${n} commit(s) to ${info.remote} (${info.branch}).`, true);
                await sendState(dir);
                return;
            }

            if (message.command === 'ghGetHistory') {
                const info = await needRepo(dir);
                let commits = [];

                try {
                    const raw = await gitText(['log', '-20', '--pretty=format:%h%x1f%s%x1f%an%x1f%ar'], info.root);
                    commits = raw.split('\n').filter(Boolean).map(line => {
                        const [hash, msg, author, date] = line.split('\x1f');
                        return { hash, message: msg, author, date };
                    });
                } catch (error) {
                    if (!/does not have any commits|bad default revision/i.test(error.raw || '')) throw error;
                }

                ghSend({ command: 'ghHistory', commits });
                return;
            }

            if (message.command === 'ghOpenDiff') {
                const info = await needRepo(dir);
                const file = String(message.file || '');
                if (!file || file.includes('\0')) return;

                const abs = path.join(info.root, file);
                if (!path.resolve(abs).startsWith(path.resolve(info.root) + path.sep)) return;

                const tmpDir = path.join(context.globalStorageUri.fsPath, 'gitdiff');
                fs.mkdirSync(tmpDir, { recursive: true });

                const tag = crypto.createHash('sha1').update(info.root + '\0' + file + '\0' + Date.now()).digest('hex').slice(0, 10);
                const base = path.basename(file);
                const emptyUri = vscode.Uri.file(path.join(tmpDir, `empty-${tag}-${base}`));
                fs.writeFileSync(emptyUri.fsPath, '');

                let left = emptyUri;
                if (message.status !== 'A' && message.status !== 'U') {
                    try {
                        const old = (await git(['show', `HEAD:${file.replace(/\\/g, '/')}`], info.root)).raw;
                        left = vscode.Uri.file(path.join(tmpDir, `HEAD-${tag}-${base}`));
                        fs.writeFileSync(left.fsPath, old);
                    } catch {
                        left = emptyUri;
                    }
                }

                const right = message.status === 'D' ? emptyUri : vscode.Uri.file(abs);

                await vscode.commands.executeCommand('vscode.diff', left, right, `${base} (last commit ↔ now)`);
                return;
            }
        } catch (error) {
            result(label, errorText(error), false);
        } finally {
            if (!quiet.has(message.command)) ghSend({ command: 'ghBusy', busy: false, op: label });
        }
    }

    // ---------------------------------------------------------------
    // Extension settings (shown in the gear panel of the chat window)
    // ---------------------------------------------------------------

    const SETTINGS_KEY = 'codescale-ai.settings';
    const SETTING_DEFAULTS = {
        mascot: true,
        motion: true,
        editor: true,
        history: true,
        cats: true
    };

    // Look of the chat window. 'default' is the original dark theme.
    const THEMES = ['default', 'pixel', 'paper', 'doodle', 'comic', 'whimsical'];

    function getSettings() {
        const saved = context.globalState.get(SETTINGS_KEY, {}) || {};
        const result = { ...SETTING_DEFAULTS };

        for (const key of Object.keys(SETTING_DEFAULTS)) {
            if (typeof saved[key] === 'boolean') result[key] = saved[key];
        }

        result.theme = THEMES.includes(saved.theme) ? saved.theme : 'default';
        result.mode = saved.mode === 'dark' ? 'dark' : 'light';

        return result;
    }

    async function saveSettings(values) {
        const next = getSettings();

        for (const key of Object.keys(SETTING_DEFAULTS)) {
            if (typeof values?.[key] === 'boolean') next[key] = values[key];
        }

        if (THEMES.includes(values?.theme)) next.theme = values.theme;
        if (values?.mode === 'dark' || values?.mode === 'light') next.mode = values.mode;

        await context.globalState.update(SETTINGS_KEY, next);

        if (!next.editor) diagnosticCollection.clear();

        return next;
    }

    // Every tool records its run through this wrapper, so turning history
    // off in the settings panel stops all of them at once.
    function recordHistory(vscodeApi, entry) {
        if (!getSettings().history) return undefined;

        try {
            logActivity({
                kind: 'run',
                action: 'ran',
                tool: entry && entry.type,
                name: entry && entry.file,
                detail: entry && entry.summary
            });
        } catch { /* the View history log is optional */ }

        return recordHistoryRaw(vscodeApi, entry);
    }

    // ---------------------------------------------------------------
    // View history (Settings > View history): what was made, changed and
    // deleted, with a saved copy of every deleted item so it can be restored.
    // ---------------------------------------------------------------

    const ACTIVITY_KEY = 'codescale-ai.activity';
    const MAX_EVENTS = 400;
    const MAX_TRASH = 30;
    const MAX_KEEP_BYTES = 100 * 1024 * 1024;
    const trashRoot = () => vscode.Uri.joinPath(context.globalStorageUri, 'history-trash');

    function cleanText(value, max) {
        return String(value == null ? '' : value).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 200);
    }

    function readActivity() {
        const saved = context.globalState.get(ACTIVITY_KEY, null) || {};
        const copy = JSON.parse(JSON.stringify(saved));

        return {
            events: Array.isArray(copy.events) ? copy.events : [],
            trash: Array.isArray(copy.trash) ? copy.trash : []
        };
    }

    function dropTrashCopy(id) {
        try {
            vscode.workspace.fs
                .delete(vscode.Uri.joinPath(trashRoot(), id), { recursive: true, useTrash: false })
                .then(undefined, () => { /* already gone */ });
        } catch { /* already gone */ }
    }

    // Adds one line to the history. `trash` (optional) is the saved copy that
    // lets a deleted item be restored. Does nothing when history is off.
    function logActivity(entry, trash) {
        if (!getSettings().history) return null;

        const data = readActivity();
        const event = {
            id: crypto.randomUUID(),
            ts: Date.now(),
            kind: ['project', 'file', 'folder', 'run'].includes(entry.kind) ? entry.kind : 'file',
            action: cleanText(entry.action, 20),
            name: cleanText(entry.name, 160)
        };

        for (const key of ['from', 'project', 'tool', 'detail']) {
            const text = cleanText(entry[key], 160);
            if (text) event[key] = text;
        }

        if (trash) {
            const item = {
                id: trash.id || crypto.randomUUID(),
                ts: event.ts,
                kind: event.kind,
                name: event.name,
                project: event.project || '',
                folder: trash.folder || '',
                rel: trash.rel || '',
                snapshot: trash.snapshot || null,
                restored: false
            };

            event.trashId = item.id;
            data.trash.unshift(item);

            while (data.trash.length > MAX_TRASH) {
                dropTrashCopy(data.trash.pop().id);
            }
        }

        data.events.unshift(event);
        data.events.length = Math.min(data.events.length, MAX_EVENTS);
        context.globalState.update(ACTIVITY_KEY, data);

        return event;
    }

    async function histExists(uri) {
        try {
            await vscode.workspace.fs.stat(uri);
            return true;
        } catch {
            return false;
        }
    }

    // Stops at the first sign of a huge folder so a delete never hangs.
    async function tooBigToKeep(uri, limit) {
        const info = await vscode.workspace.fs.stat(uri);
        if (!(info.type & vscode.FileType.Directory)) return info.size > limit;

        let total = 0;
        let seen = 0;

        const walk = async dir => {
            for (const [name, type] of await vscode.workspace.fs.readDirectory(dir)) {
                if (++seen > 20000) return true;
                const child = vscode.Uri.joinPath(dir, name);

                if (type & vscode.FileType.Directory) {
                    if (await walk(child)) return true;
                } else {
                    total += (await vscode.workspace.fs.stat(child)).size;
                    if (total > limit) return true;
                }
            }

            return false;
        };

        return walk(uri);
    }

    // Saves a copy of a file or folder before it is deleted. Returns its id, or null.
    async function keepCopy(uri) {
        if (!getSettings().history) return null;

        try {
            if (await tooBigToKeep(uri, MAX_KEEP_BYTES)) return null;

            const id = crypto.randomUUID();
            const dir = vscode.Uri.joinPath(trashRoot(), id);

            await vscode.workspace.fs.createDirectory(dir);
            await vscode.workspace.fs.copy(uri, vscode.Uri.joinPath(dir, 'item'), { overwrite: true });

            return id;
        } catch {
            return null;
        }
    }

    function safeSnapshot(project) {
        if (!project || typeof project !== 'object') return null;

        try {
            const copy = JSON.parse(JSON.stringify(project));
            copy.tree = [];

            if (JSON.stringify(copy).length <= 100000) return copy;

            return {
                id: copy.id,
                name: cleanText(copy.name, 120),
                desc: cleanText(copy.desc, 500),
                instr: cleanText(copy.instr, 5000),
                folder: cleanText(copy.folder, 500),
                tree: []
            };
        } catch {
            return null;
        }
    }

    // Project events come from the chat window, which owns the project list.
    function logFromPanel(message) {
        const action = ['created', 'renamed', 'updated', 'deleted'].includes(message.action) ? message.action : null;
        const name = cleanText(message.name, 120);
        if (!action || !name) return;

        if (action === 'deleted') {
            logActivity(
                { kind: 'project', action, name },
                { snapshot: safeSnapshot(message.project) || { name } }
            );
            return;
        }

        logActivity({ kind: 'project', action, name, from: message.from });
    }

    function activityForView() {
        const data = readActivity();

        return {
            command: 'histData',
            enabled: getSettings().history,
            events: data.events,
            trash: data.trash.map(t => ({
                id: t.id,
                kind: t.kind,
                name: t.name,
                project: t.project,
                ts: t.ts,
                restored: !!t.restored
            }))
        };
    }

    async function restoreFromHistory(id) {
        const data = readActivity();
        const item = data.trash.find(t => t.id === id);

        if (!item) return { ok: false, message: 'That item is no longer in history.' };
        if (item.restored) return { ok: false, message: 'That item is already restored.' };

        if (item.kind === 'project') {
            item.restored = true;
            await context.globalState.update(ACTIVITY_KEY, data);
            logActivity({ kind: 'project', action: 'restored', name: item.name });

            return {
                ok: true,
                kind: 'project',
                project: item.snapshot,
                message: `Project \u201c${item.name}\u201d is back.`
            };
        }

        const base = path.resolve(String(item.folder || ''));

        if (!path.isAbsolute(String(item.folder || '')) || !(await histExists(vscode.Uri.file(base)))) {
            return { ok: false, message: 'The project folder is not on this computer anymore.' };
        }

        const wanted = path.resolve(base, String(item.rel || ''));

        if (!wanted.startsWith(base + path.sep)) {
            return { ok: false, message: 'That location is outside the project.' };
        }

        const source = vscode.Uri.joinPath(trashRoot(), item.id, 'item');

        if (!(await histExists(source))) {
            return { ok: false, message: 'The saved copy is missing, so this cannot be restored.' };
        }

        const dir = path.dirname(wanted);
        const ext = path.extname(wanted);
        const stem = path.basename(wanted, ext);
        let dest = wanted;
        let n = 1;

        await vscode.workspace.fs.createDirectory(vscode.Uri.file(dir));

        while (await histExists(vscode.Uri.file(dest))) {
            dest = path.join(dir, `${stem} (restored${n > 1 ? ' ' + n : ''})${ext}`);
            n++;
        }

        await vscode.workspace.fs.copy(source, vscode.Uri.file(dest), { overwrite: false });

        item.restored = true;
        await context.globalState.update(ACTIVITY_KEY, data);
        dropTrashCopy(item.id);
        logActivity({ kind: item.kind, action: 'restored', name: path.basename(dest), project: item.project });

        return {
            ok: true,
            kind: item.kind,
            folder: base,
            message: `\u201c${path.basename(dest)}\u201d is back${item.project ? ' in ' + item.project : ''}.`
        };
    }

    async function clearActivity() {
        await context.globalState.update(ACTIVITY_KEY, { events: [], trash: [] });

        try {
            await vscode.workspace.fs.delete(trashRoot(), { recursive: true, useTrash: false });
        } catch { /* nothing was stored */ }
    }

    function fileName(uri) {
        return uri.fsPath.split(/[\\/]/).pop() || 'untitled';
    }

    // One pool for every tool: bundled keys from .env + optional user key, with automatic fallback.
    const { createGroqPool } = require('./groq-pool');
    const groqPool = createGroqPool(context, {
        userKeyReader: () => context.secrets.get(SECRET_KEY),
        log: msg => { try { output.appendLine(msg); } catch { /* output not ready yet */ } }
    });

    // Returns a truthy value when ANY key is available, so the old "no key" checks keep working.
    async function getApiKey() {
        return (await groqPool.hasKeys()) ? 'pooled' : undefined;
    }

    // ADAPTIVE: one engine for every tool. All AI calls go through this wrapped client,
    // so each tool silently adapts to the user's level, style, stack and goal.
    const adaptive = AdaptiveMod ? AdaptiveMod.create(context) : null;
    let adaptiveClient = null;
    let adaptiveFor = null;
    if (adaptive) context.subscriptions.push({ dispose: () => adaptive.flush() });

    function getClient() {
        if (!adaptive) return groqPool.client;
        if (adaptiveFor !== groqPool.client) {
            adaptiveFor = groqPool.client;
            adaptiveClient = adaptive.wrap(groqPool.client);
        }
        return adaptiveClient;
    }

    function countFindings(data) {
        return (data.functions || []).reduce(
            (sum, fn) => sum + (fn.findings || []).length,
            0
        );
    }

    function benchmarkSummary(name, result) {
        const median = result.measurements?.[0]?.median_seconds;

        return `${name}(): ${
            median != null
                ? (median * 1000).toFixed(3) + ' ms median'
                : 'no timing returned'
        }`;
    }

    // ---------------------------------------------------------------
    // Python engine
    // ---------------------------------------------------------------

    function enginePython() {
        const candidates = process.platform === 'win32'
            ? [
                { command: 'py', args: ['-3.12'] },
                { command: 'python', args: [] },
                { command: 'python3', args: [] }
            ]
            : [
                { command: 'python3', args: [] },
                { command: 'python', args: [] }
            ];

        for (const candidate of candidates) {
            try {
                const result = cp.spawnSync(
                    candidate.command,
                    [
                        ...candidate.args,
                        '-c',
                        'import sys; print(int(sys.version_info >= (3, 12)))'
                    ],
                    {
                        encoding: 'utf8',
                        timeout: 5000,
                        windowsHide: true
                    }
                );

                if (
                    !result.error &&
                    result.status === 0 &&
                    result.stdout.trim() === '1'
                ) {
                    return candidate;
                }
            } catch {
                // Try the next available Python launcher.
            }
        }

        throw new Error(
            'CodeScale AI requires Python 3.12 or later. ' +
            'Install Python and make it available on your system PATH.'
        );
    }

    function runEngine(filePath) {
        const engine = enginePython();
        const script = path.join(
            context.extensionPath,
            'analyzer',
            'analyzer.py'
        );

        return new Promise((resolve, reject) => {
            cp.execFile(
                engine.command,
                [...engine.args, script, filePath],
                {
                    cwd: context.extensionPath,
                    timeout: 30000,
                    maxBuffer: MAX_OUTPUT_BYTES,
                    encoding: 'utf8'
                },
                (error, stdout, stderr) => {
                    if (error && !stdout) {
                        if (error.code === 'ENOENT') {
                            reject(new Error(
                                'Could not start Python. Install Python 3.12 or later and make sure it is on your PATH.'
                            ));
                            return;
                        }

                        reject(new Error(
                            'Python analysis failed: ' +
                            (stderr || error.message).trim().slice(0, 500)
                        ));
                        return;
                    }

                    try {
                        resolve(JSON.parse(stdout));
                    } catch {
                        reject(new Error(
                            'The Python engine returned invalid JSON. ' +
                            (stderr || '').trim().slice(0, 300)
                        ));
                    }
                }
            );
        });
    }

    // ---------------------------------------------------------------
    // Inspect: which tools does this file need?
    // ---------------------------------------------------------------

    async function computeNeeds(uri, knownAnalysis) {
        const file = uri.fsPath;
        const quiet = { ui_timeout_ms: 30000 };

        const [analysis, dsa, tests, secrets] = await Promise.all([
            knownAnalysis
                ? Promise.resolve(knownAnalysis)
                : runEngine(file).catch(() => null),
            runPhase2({ operation: 'recommend_dsa', file, ...quiet }).catch(() => null),
            runPhase2({ operation: 'suggest_tests', file, ...quiet }).catch(() => null),
            runPhase2({ operation: 'scan_secrets', file, ...quiet }).catch(() => null)
        ]);

        const usable = analysis && analysis.status === 'success' ? analysis : null;

        return {
            needs: deriveNeeds(usable, dsa, tests, secrets),
            analysis: usable
        };
    }

    // Inspect a whole folder or project: check its Python files and merge
    // the tools that need attention into one list.
    async function inspectFolder(folder) {
        const files = await vscode.workspace.findFiles(
            new vscode.RelativePattern(folder, '**/*.py'),
            '**/{node_modules,.git,.venv,venv,__pycache__}/**',
            25
        );

        if (!files.length) return ozInspectFolder(folder);

        const merged = new Map();

        for (const file of files) {
            try {
                const { needs, analysis } = await computeNeeds(file);

                if (analysis) publishAnalysisDiagnostics(file, analysis);

                for (const need of needs) {
                    if (!merged.has(need.tool)) merged.set(need.tool, need);
                }
            } catch {
                // Skip a file that cannot be analyzed and keep going.
            }
        }

        return { needs: [...merged.values()], count: files.length };
    }

    async function analyzeFile(uri) {
        if (!uri || uri.scheme !== 'file') {
            throw new Error('Open a saved Python file first.');
        }

        if (!uri.fsPath.toLowerCase().endsWith('.py')) {
            throw new Error('The analyzer supports Python files only.');
        }

        const document = vscode.workspace.textDocuments.find(
            item => item.uri.toString() === uri.toString()
        );

        if (document?.isDirty) {
            const saved = await document.save();

            if (!saved) {
                throw new Error('The file could not be saved before analysis.');
            }
        }

        const data = await runEngine(uri.fsPath);

        if (data.status !== 'success') {
            const where = data.line ? ` (line ${data.line})` : '';
            throw new Error(`${data.error || 'Analysis failed'}${where}`);
        }

        return data;
    }

    function publishAnalysisDiagnostics(uri, data) {
        if (!getSettings().editor) {
            diagnosticCollection.delete(uri);
            return;
        }

        const diagnostics = [];

        for (const fn of data.functions || []) {
            for (const finding of fn.findings || []) {
                const line = Math.max(0, Number(finding.line || 1) - 1);
                const endLine = Math.max(
                    line,
                    Number(finding.end_line || finding.line || 1) - 1
                );

                const range = new vscode.Range(
                    line,
                    0,
                    endLine,
                    Number.MAX_SAFE_INTEGER
                );

                const severity =
                    String(finding.severity).toLowerCase() === 'high'
                        ? vscode.DiagnosticSeverity.Error
                        : String(finding.severity).toLowerCase() === 'medium'
                            ? vscode.DiagnosticSeverity.Warning
                            : vscode.DiagnosticSeverity.Information;

                const diagnostic = new vscode.Diagnostic(
                    range,
                    `${finding.category || 'Code finding'}: ${finding.message || ''}\nSuggestion: ${finding.suggestion || 'Review this code.'}`,
                    severity
                );

                diagnostic.source = 'CodeScale AI';
                diagnostic.code = finding.id || finding.category || 'finding';

                diagnostics.push(diagnostic);
            }
        }

        diagnosticCollection.set(uri, diagnostics);
    }

    function reportAnalysis(name, data) {
        const functions = data.functions || [];
        let total = 0;

        output.appendLine('='.repeat(60));
        output.appendLine(`Analysis of ${name}`);
        output.appendLine('='.repeat(60));

        if (!functions.length) {
            output.appendLine('No functions found in this file.');
        }

        for (const fn of functions) {
            output.appendLine('');
            output.appendLine(`${fn.function}() (line ${fn.line})`);
            output.appendLine(`  Time:  ${fn.time_complexity_estimate}`);
            output.appendLine(`  Space: ${fn.auxiliary_space_estimate}`);

            if (!fn.findings.length) {
                output.appendLine('  No findings.');
            }

            for (const finding of fn.findings) {
                total++;

                output.appendLine(
                    `  [${String(finding.severity).toUpperCase()}] line ${finding.line}: ${finding.category}`
                );
                output.appendLine(`      ${finding.message}`);
                output.appendLine(`      Suggestion: ${finding.suggestion}`);
            }
        }

        output.appendLine('');

        return `${total} finding(s) in ${functions.length} function(s) of ${name}.`;
    }

    // ---------------------------------------------------------------
    // Python CLI integration (Phase 2, 4 and 5 operations)
    // ---------------------------------------------------------------

    function runPhase2(request, moduleName) {
        const engine = enginePython();
        const limitMs = Number(request.ui_timeout_ms) || 60000;

        return new Promise((resolve, reject) => {
            const child = cp.spawn(
                engine.command,
                [
                    ...engine.args,
                    '-m',
                    moduleName || 'analyzer.phase2_cli'
                ],
                {
                    cwd: context.extensionPath,
                    windowsHide: true
                }
            );

            let stdout = '';
            let stderr = '';
            let settled = false;

            const timeout = setTimeout(() => {
                if (settled) return;
                settled = true;
                child.kill();
                reject(new Error('The operation timed out.'));
            }, limitMs);

            function finish(error, result) {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);

                if (error) reject(error);
                else resolve(result);
            }

            child.stdout.setEncoding('utf8');
            child.stderr.setEncoding('utf8');

            child.stdout.on('data', chunk => {
                stdout += chunk;

                if (Buffer.byteLength(stdout, 'utf8') > MAX_OUTPUT_BYTES) {
                    child.kill();
                    finish(new Error('Engine output exceeded the size limit.'));
                }
            });

            child.stderr.on('data', chunk => {
                stderr += chunk.slice(0, 50000);
            });

            child.on('error', error => {
                finish(new Error(
                    'Could not start the Python engine: ' + error.message
                ));
            });

            child.on('close', code => {
                if (settled) return;

                if (code !== 0 && !stdout.trim()) {
                    finish(new Error(
                        (stderr || `Engine process exited with code ${code}`)
                            .trim()
                            .slice(0, 1000)
                    ));
                    return;
                }

                try {
                    const result = JSON.parse(stdout);

                    if (result.status === 'error') {
                        finish(new Error(result.error || 'The operation failed.'));
                        return;
                    }

                    finish(null, result);
                } catch {
                    finish(new Error(
                        'The engine returned invalid JSON. ' +
                        stderr.trim().slice(0, 300)
                    ));
                }
            });

            child.stdin.on('error', error => {
                finish(new Error('Could not send the request: ' + error.message));
            });

            child.stdin.end(JSON.stringify(request));
        });
    }

    // Helpers for any target: a file or folder, with or without functions
    // (analyzer/targets_cli.py).
    function runTargets(request) {
        return runPhase2(request, 'analyzer.targets_cli').catch(error => {
            if (/No module named.*targets_cli/i.test(errorText(error))) {
                throw new Error(
                    'The file analyzer/targets_cli.py is missing from the extension. ' +
                    'Copy it next to phase2_cli.py and try again.'
                );
            }

            throw error;
        });
    }

    // Same idea as runPhase2, but the engine also sends progress lines while
    // it works (used by Run Tests and Find Worst-Case Input).
    function runTools(request, onEvent, state) {
        const engine = enginePython();
        const limitMs = Number(request.ui_timeout_ms) || 120000;

        return new Promise((resolve, reject) => {
            const child = cp.spawn(
                engine.command,
                [...engine.args, '-m', 'analyzer.tools_cli'],
                { cwd: context.extensionPath, windowsHide: true }
            );

            if (state) {
                state.children = state.children || new Set();
                state.children.add(child);
            }

            let buffer = '';
            let stderr = '';
            let settled = false;
            let finalResult = null;

            const timeout = setTimeout(() => {
                if (settled) return;
                settled = true;
                child.kill();
                state?.children?.delete(child);
                reject(new Error('The operation timed out.'));
            }, limitMs);

            function finish(error, result) {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                state?.children?.delete(child);

                if (error) reject(error);
                else resolve(result);
            }

            function handleLine(line) {
                const text = line.trim();

                if (!text) return;

                let event;

                try {
                    event = JSON.parse(text);
                } catch {
                    return;
                }

                if (event.event === 'result') {
                    finalResult = event;
                } else if (onEvent) {
                    try {
                        onEvent(event);
                    } catch {
                        // a progress update must never stop the run
                    }
                }
            }

            child.stdout.setEncoding('utf8');
            child.stderr.setEncoding('utf8');

            child.stdout.on('data', chunk => {
                buffer += chunk;

                let index;

                while ((index = buffer.indexOf('\n')) >= 0) {
                    handleLine(buffer.slice(0, index));
                    buffer = buffer.slice(index + 1);
                }

                if (buffer.length > MAX_OUTPUT_BYTES) {
                    child.kill();
                    finish(new Error('Engine output exceeded the size limit.'));
                }
            });

            child.stderr.on('data', chunk => {
                stderr += chunk.slice(0, 50000);
            });

            child.on('error', error => {
                finish(new Error('Could not start the Python engine: ' + error.message));
            });

            child.on('close', code => {
                if (buffer.trim()) handleLine(buffer);

                if (settled) return;

                if (!finalResult) {
                    finish(new Error(
                        (stderr || `Engine process exited with code ${code}`).trim().slice(0, 1000)
                    ));
                    return;
                }

                if (finalResult.status === 'error') {
                    finish(new Error(finalResult.error || 'The operation failed.'));
                    return;
                }

                finish(null, finalResult);
            });

            child.stdin.on('error', error => {
                finish(new Error('Could not send the request: ' + error.message));
            });

            child.stdin.end(JSON.stringify(request));
        });
    }

    async function getPythonTarget() {
        const editor = vscode.window.activeTextEditor;

        if (!editor) {
            throw new Error('Open a Python file in the editor first.');
        }

        const uri = editor.document.uri;

        if (uri.scheme !== 'file' || !uri.fsPath.toLowerCase().endsWith('.py')) {
            throw new Error('Select a saved Python file first.');
        }

        if (editor.document.isDirty) {
            const saved = await editor.document.save();

            if (!saved) {
                throw new Error('Save the Python file before continuing.');
            }
        }

        return uri;
    }

    // ---------------------------------------------------------------
    // Targets: a Python file or a whole folder, with or without functions
    // ---------------------------------------------------------------

    const TARGET_FILE_LIMIT = 40;
    const SKIP_FOLDERS =
        '**/{node_modules,.git,.hg,.svn,.venv,venv,env,__pycache__,site-packages,build,dist,.tox,.nox,.mypy_cache,.pytest_cache,.ruff_cache,.idea,.vscode,.eggs}/**';

    function isTestFileName(name) {
        return /^test_.*\.py$/i.test(name) || /_test\.py$/i.test(name);
    }

    function resolveTarget(state) {
        if (state && state.target) {
            const fsPath = state.target.fsPath || '';

            if (state.targetIsFolder) return { kind: 'folder', uri: state.target };
            if (fsPath.toLowerCase().endsWith('.py')) return { kind: 'file', uri: state.target };

            return { kind: 'other', uri: state.target };
        }

        const active = vscode.window.activeTextEditor?.document.uri;

        if (active && active.scheme === 'file' && active.fsPath.toLowerCase().endsWith('.py')) {
            return { kind: 'file', uri: active };
        }

        const folder = vscode.workspace.workspaceFolders?.[0];

        if (folder) return { kind: 'folder', uri: folder.uri };

        return { kind: 'none' };
    }

    function targetProblem(target) {
        if (target.kind === 'none') {
            return 'Nothing is selected. Pick a Python file or a folder as the target, or open a folder in VS Code.';
        }

        if (target.kind === 'other') {
            return 'The target is not a Python file or a folder. Pick a .py file or a folder.';
        }

        return '';
    }

    function relativeTo(folderUri, uri) {
        return path.relative(folderUri.fsPath, uri.fsPath).replace(/\\/g, '/');
    }

    async function listPythonFiles(folderUri) {
        const found = await vscode.workspace.findFiles(
            new vscode.RelativePattern(folderUri, '**/*.py'),
            SKIP_FOLDERS,
            TARGET_FILE_LIMIT + 1
        );

        found.sort((a, b) => a.fsPath.localeCompare(b.fsPath));

        return {
            files: found.slice(0, TARGET_FILE_LIMIT),
            truncated: found.length > TARGET_FILE_LIMIT
        };
    }

    async function inBatches(items, size, task) {
        const out = [];

        for (let index = 0; index < items.length; index += size) {
            out.push(...await Promise.all(items.slice(index, index + size).map(task)));
        }

        return out;
    }

    function countSuggestions(result) {
        return (result.functions || []).reduce(
            (sum, fn) => sum + (fn.suggestions || []).length,
            0
        );
    }

    // Suggest Tests for one file. Files without functions (scripts, constants,
    // simple classes) get ideas about their top-level code instead of nothing.
    async function suggestTestsForFile(uri, root, rel) {
        let result = null;
        let engineError = '';

        try {
            result = await runPhase2({
                operation: 'suggest_tests',
                file: uri.fsPath,
                ui_timeout_ms: 60000
            });
        } catch (error) {
            engineError = errorText(error);
        }

        if (result && (result.functions || []).length) {
            return { result, rel, via: 'functions' };
        }

        try {
            const module = await runTargets({
                operation: 'suggest_module',
                file: uri.fsPath,
                root,
                engine_error: engineError || undefined,
                ui_timeout_ms: 30000
            });

            return { result: module, rel, via: 'module' };
        } catch (error) {
            return { result: null, rel, error: engineError || errorText(error) };
        }
    }

    function mergeSuggestOutcomes(outcomes, folder, extra) {
        const merged = {
            status: 'success',
            functions: [],
            files: [],
            coverage_status: 'available',
            coverage_reason: ''
        };

        const reasons = new Set();
        const limits = new Set();

        for (const outcome of outcomes) {
            if (!outcome.result) {
                merged.files.push({ file: outcome.rel, status: 'error', functions: 0, note: outcome.error || 'Could not be checked.' });
                continue;
            }

            const result = outcome.result;
            const functions = result.functions || [];

            for (const fn of functions) {
                const label = fn.kind === 'module' && folder
                    ? 'top-level code'
                    : fn.function;

                merged.functions.push(folder
                    ? { ...fn, function: `${outcome.rel}  \u203A  ${label}`, file: outcome.rel }
                    : fn);
            }

            merged.files.push({
                file: outcome.rel,
                status: functions.length ? 'ok' : (result.state || 'empty'),
                functions: functions.length,
                note: functions.length
                    ? (outcome.via === 'module' ? (result.message || '') : '')
                    : (result.message || 'No test ideas were found.')
            });

            if (result.coverage_status === 'unknown') {
                merged.coverage_status = 'unknown';

                if (result.coverage_reason) reasons.add(result.coverage_reason);
            }

            if (result.limitation) limits.add(result.limitation);
        }

        for (const item of (extra && extra.skipped) || []) {
            merged.files.push({
                file: item.rel,
                status: 'skipped',
                functions: 0,
                note: 'This is a test file, so no test ideas were made for it.'
            });
        }

        merged.suggested = countSuggestions(merged);
        merged.covered = merged.functions.reduce(
            (sum, fn) => sum + (fn.suggestions || []).filter(item => item.covered).length,
            0
        );
        merged.missing = Math.max(0, merged.suggested - merged.covered);
        merged.coverage_reason = [...reasons].slice(0, 2).join(' ');
        merged.limitation = [...limits].join(' ');

        if (folder) {
            const checked = outcomes.length;
            const withIdeas = merged.files.filter(item => item.functions > 0).length;

            merged.message =
                `Checked ${checked} Python file(s): ${withIdeas} with test ideas.` +
                (extra && extra.truncated ? ` Only the first ${TARGET_FILE_LIMIT} files were checked.` : '');
        } else if (outcomes[0] && outcomes[0].result) {
            merged.message = outcomes[0].result.message || '';
        }

        return merged;
    }

    async function suggestTestsForTarget(target) {
        if (target.kind === 'file') {
            const one = await suggestTestsForFile(
                target.uri,
                projectRootFor(target.uri),
                fileName(target.uri)
            );

            if (!one.result) throw new Error(one.error || 'Test suggestions could not be made.');

            return one.via === 'functions' ? one.result : mergeSuggestOutcomes([one], false);
        }

        const { files, truncated } = await listPythonFiles(target.uri);

        if (!files.length) {
            return {
                status: 'success',
                functions: [],
                files: [],
                suggested: 0,
                covered: 0,
                missing: 0,
                coverage_status: 'available',
                coverage_reason: '',
                message: `No Python files were found in ${fileName(target.uri)}.`,
                limitation: 'Nothing was run.'
            };
        }

        const runnable = files.filter(file => !isTestFileName(path.basename(file.fsPath)));
        const skipped = files
            .filter(file => isTestFileName(path.basename(file.fsPath)))
            .map(file => ({ rel: relativeTo(target.uri, file) }));

        const outcomes = await inBatches(runnable, 4, file =>
            suggestTestsForFile(file, target.uri.fsPath, relativeTo(target.uri, file))
        );

        return mergeSuggestOutcomes(outcomes, true, { skipped, truncated });
    }

    // Benchmark: one entry per function, or one "whole file" entry for a file
    // that has no functions.
    async function benchmarkEntriesForFile(uri, rel, showFile) {
        const base = path.basename(uri.fsPath);
        let listing;

        try {
            listing = await runPhase2({
                operation: 'list_functions',
                file: uri.fsPath,
                ui_timeout_ms: 30000
            });
        } catch (error) {
            return [{
                id: `${rel}::<error>`,
                name: '',
                label: base,
                file: showFile ? rel : '',
                signature: base,
                note: errorText(error).split('\n')[0].slice(0, 140),
                ok: false,
                scales: false,
                kind: 'none',
                uri
            }];
        }

        const list = listing.functions || [];

        if (!list.length) {
            return [{
                id: `${rel}::<file>`,
                name: '',
                label: base,
                file: showFile ? rel : '',
                signature: `Run ${base} once`,
                note: 'No functions here, so the whole file is timed as a script.',
                ok: true,
                scales: false,
                kind: 'none',
                fileEntry: true,
                uri
            }];
        }

        return list.map(item => ({
            ...item,
            id: `${rel}::${item.name}`,
            label: `${item.name}()`,
            file: showFile ? rel : '',
            ok: item.ok !== false,
            uri
        }));
    }

    async function collectBenchmarkEntries(target) {
        if (target.kind === 'file') {
            return {
                entries: await benchmarkEntriesForFile(target.uri, fileName(target.uri), false),
                label: fileName(target.uri),
                note: ''
            };
        }

        const { files, truncated } = await listPythonFiles(target.uri);
        const runnable = files.filter(file => !isTestFileName(path.basename(file.fsPath)));
        const lists = await inBatches(runnable, 4, file =>
            benchmarkEntriesForFile(file, relativeTo(target.uri, file), true)
        );

        const left = files.length - runnable.length;
        const notes = [`Checked ${runnable.length} Python file(s).`];

        if (left) notes.push(`${left} test file(s) were left out.`);
        if (truncated) notes.push(`Only the first ${TARGET_FILE_LIMIT} files were checked.`);

        return {
            entries: lists.flat(),
            label: `${fileName(target.uri)} (folder)`,
            note: notes.join(' ')
        };
    }

    function displayName(summary) {
        return summary.whole_file ? summary.function : `${summary.function}()`;
    }

    async function runBenchmarkEntry(entry, onProgress) {
        if (entry.fileEntry) {
            if (onProgress) onProgress(0, [1]);

            const summary = await runTargets({
                operation: 'bench_module',
                file: entry.uri.fsPath,
                repeats: 3,
                timeout_seconds: 20,
                ui_timeout_ms: 90000
            });

            if (onProgress) onProgress(1, [1]);

            return summary;
        }

        return runBenchmarkFlow(entry.uri, entry.name, 'auto', onProgress, entry.scales);
    }

    // ---------------------------------------------------------------
    // Phase 2 result formatters (with Suggested, Covered, Missing views)
    // ---------------------------------------------------------------

    function formatSuggestTests(result) {
        const functions = result.functions || [];
        const sections = [];

        // Overall Summary block matching mockups
        const totalSuggested = result.suggested ?? (result.suggestions || []).length;
        const totalCovered = result.covered ?? 0;
        const totalMissing = result.missing ?? Math.max(0, totalSuggested - (typeof totalCovered === 'number' ? totalCovered : 0));

        sections.push('='.repeat(50));
        sections.push('TEST COVERAGE SUMMARY');
        sections.push('='.repeat(50));
        const unknownCoverage = result.coverage_status === 'unknown';

        sections.push(`Suggested : ${totalSuggested}`);
        sections.push(`Covered   : ${unknownCoverage ? 'not checked' : totalCovered}`);
        sections.push(`Missing   : ${unknownCoverage ? 'not checked' : totalMissing}`);

        if (unknownCoverage && result.coverage_reason) {
            sections.push(`(${result.coverage_reason})`);
        }

        if (result.message) {
            sections.push('');
            sections.push(result.message);
        }

        sections.push('');

        if (functions.length > 0) {
            for (const fn of functions) {
                const lines = [];

                lines.push('-'.repeat(50));
                lines.push(`Function: ${fn.function || 'Unknown function'}`);
                lines.push(`Coverage: Covered: ${fn.covered_count ?? 0} | Missing: ${fn.missing_count ?? fn.suggested_count} (Total: ${fn.suggested_count})`);
                lines.push('-'.repeat(50));

                const issues = fn.potential_issues || [];
                if (issues.length > 0) {
                    lines.push('\nPOTENTIAL ISSUES');
                    for (const issue of issues) {
                        lines.push(`- ${issue.title}: ${issue.explanation}`);
                        if (issue.affected_test) {
                          lines.push(`  Affected test: ${issue.affected_test}`);
                        }
                    }
                }

                const suggestions = fn.suggestions || [];
                lines.push(`\nSUGGESTED TEST SCENARIOS (${suggestions.length})`);

                if (suggestions.length === 0) {
                    lines.push('No specific test scenarios were generated.');
                } else {
                    suggestions.forEach((suggestion, index) => {
                        const statusTag = suggestion.covered ? '[COVERED]' : '[MISSING]';
                        lines.push(`\n  ${index + 1}. ${statusTag} ${suggestion.category} — ${suggestion.test}`);
                        if (suggestion.reason) {
                            lines.push(`     Why: ${suggestion.reason}`);
                        }
                    });
                }

                sections.push(lines.join('\n'));
            }
        } else {
            const notes = [result.message || 'No test ideas could be made from this target.'];

            for (const item of result.files || []) {
                if (item.note && item.note !== result.message) notes.push(`  ${item.file}: ${item.note}`);
            }

            return notes.join('\n');
        }

        const fileNotes = (result.files || []).filter(item => item.status !== 'ok' && item.note);

        if (fileNotes.length) {
            sections.push('FILES WITHOUT TEST IDEAS\n' + fileNotes.map(item => `- ${item.file}: ${item.note}`).join('\n'));
        }

        if (result.limitation) {
            sections.push('\n' + '='.repeat(50));
            sections.push(`LIMITATIONS\n${result.limitation}`);
        }

        return sections.join('\n\n');
    }

    function formatRecommendDSA(result) {
        const recommendations = result.recommendations || [];

        if (!recommendations.length) {
            return 'No data structure improvements found - code looks efficient!';
        }

        return recommendations.map((r, i) => {
            const lines = [`${i + 1}. ${r.function || 'Unknown function'} (line ${r.line || '?'})`];

            const issue = r.issue || r.current_pattern;
            const current = r.current_structure;
            const recommended = r.recommended_structure || r.recommendation;

            if (issue) lines.push(`   Issue: ${issue}`);
            if (current) lines.push(`   Currently using: ${current}`);
            if (recommended) lines.push(`   Recommended: ${recommended}`);
            if (r.reason) lines.push(`   Why: ${r.reason}`);
            if (r.complexity_before && r.complexity_after) {
                lines.push(`   Complexity: ${r.complexity_before} -> ${r.complexity_after}`);
            }

            return lines.join('\n');
        }).join('\n\n');
    }

    function formatBenchmark(result) {
        const measurements = result.measurements || [];
        const fnName = result.function || 'function';

        if (!measurements.length) {
            return 'No benchmark results returned.';
        }

        const lines = [`Results for ${fnName}:`];

        for (const m of measurements) {
            if (m.error) {
                lines.push(`  Error: ${m.error}`);
                continue;
            }

            const ms = m.median_seconds != null
                ? (m.median_seconds * 1000).toFixed(3) + ' ms'
                : '—';

            const mem = m.peak_memory_bytes != null
                ? (m.peak_memory_bytes / 1024).toFixed(1) + ' KB'
                : '—';

            lines.push(`  Time: ${ms}   Peak memory: ${mem}`);
        }

        lines.push('');
        lines.push('(Empirical measurement — open Output panel for full details)');

        return lines.join('\n');
    }

    // ---------------------------------------------------------------
    // Friendly benchmark flow (pick a function, generated test data)
    // ---------------------------------------------------------------

    function formatSeconds(seconds) {
        if (seconds >= 1) return seconds.toFixed(2) + ' s';
        const ms = seconds * 1000;
        return (ms >= 10 ? Math.round(ms) : ms.toFixed(1)) + ' ms';
    }

    function benchmarkSummaryText(summary) {
        if (summary.failed) {
            return `${displayName(summary)}: could not be timed`;
        }

        return `${displayName(summary)}: ${summary.word}, ` +
            `${formatSeconds(summary.largest.median_seconds)} for ${summary.largest.label}`;
    }

    function formatBenchmarkSummary(summary) {
        if (summary.failed) {
            return `${displayName(summary)} could not be timed.\n${summary.friendly}` +
                (summary.technical ? `\n\nDetails:\n${summary.technical}` : '');
        }

        const lines = [
            `${displayName(summary)}: ${summary.word}`,
            ''
        ];

        for (const item of summary.measurements) {
            lines.push(`  ${item.label}: ${formatSeconds(item.median_seconds)}`);
        }

        if (summary.growth_ratio != null && summary.size_factor) {
            lines.push('');
            lines.push(
                `When the data got ${summary.size_factor} times bigger, ` +
                `the time grew about ${Math.round(summary.growth_ratio)} times.`
            );
        }

        if (summary.stopped) {
            lines.push('');
            lines.push(`Stopped early: ${summary.stopped.message}`);
        }

        lines.push('');
        lines.push('Measured on this computer. Results change a little from run to run.');

        return lines.join('\n');
    }

    async function runBenchmarkFlow(uri, functionName, inputKind, onProgress, scales) {
        const sizes = scales === false ? [100] : [100, 1000, 10000];
        const measurements = [];
        let failure = null;
        let kinds = null;
        let primary = 'list';

        for (let index = 0; index < sizes.length; index++) {
            if (onProgress) onProgress(index, sizes);

            const result = await runPhase2({
                operation: 'benchmark_size',
                file: uri.fsPath,
                function: functionName,
                size: sizes[index],
                input_kind: inputKind || 'auto',
                kinds,
                ui_timeout_ms: 90000
            });

            kinds = result.kinds || kinds;
            primary = result.input_kind || primary;

            if (result.failed) {
                failure = result;
                break;
            }

            measurements.push(result);

            // Keep it quick: a 10x bigger input could take far too long.
            if (result.median_seconds > 2 && index < sizes.length - 1) {
                failure = {
                    size: sizes[index + 1],
                    reason: 'too_slow',
                    friendly: `We stopped before ${sizes[index + 1].toLocaleString('en-US')} to keep it quick, because ${result.label} already took ${formatSeconds(result.median_seconds)}.`
                };
                break;
            }
        }

        if (onProgress) onProgress(sizes.length, sizes);

        return runPhase2({
            operation: 'benchmark_verdict',
            function: functionName,
            input_kind: primary,
            measurements,
            failure,
            file: uri.fsPath
        });
    }

    function formatAnalyze(result) {
        const functions = result.functions || [];

        if (!functions.length) {
            return 'No functions found in this file.';
        }

        return functions.map(fn => {
            const lines = [`${fn.function}() — line ${fn.line}`];

            lines.push(`  Time:  ${fn.time_complexity_estimate || '—'}`);
            lines.push(`  Space: ${fn.auxiliary_space_estimate || '—'}`);

            const findings = fn.findings || [];

            if (findings.length) {
                lines.push(`  Findings (${findings.length}):`);

                for (const f of findings) {
                    lines.push(`    [${String(f.severity || '').toUpperCase()}] line ${f.line}: ${f.category}`);
                    lines.push(`      ${f.message}`);
                }
            } else {
                lines.push('  No issues found.');
            }

            return lines.join('\n');
        }).join('\n\n');
    }

    // ---------------------------------------------------------------
    // Groq AI
    // ---------------------------------------------------------------

    async function confirmCodeSharing() {
        const answer = await vscode.window.showWarningMessage(
            'CodeScale AI will send your request, selected code, and attached text files to Groq for AI processing. Do not continue if they contain passwords, API keys, personal information, or confidential data.',
            { modal: true },
            'I Understand — Continue',
            'Cancel'
        );

        return answer === 'I Understand — Continue';
    }

    async function askAI(
        task,
        targetName,
        currentCode,
        attachments,
        multiFile
    ) {
        const apiKey = await getApiKey();

        if (!apiKey) {
            throw new Error('Run CodeScale AI: Set Groq API Key first.');
        }

        const scan = await runPhase2({
            operation: 'scan_secrets',
            text: [
                task,
                currentCode,
                ...attachments.map(item => item.content)
            ].join('\n')
        });

        if (scan.count > 0) {
            const places = scan.findings
                .slice(0, 5)
                .map(item => `${item.category} (${item.masked_value})`)
                .join(', ');

            throw new Error(
                `Possible secrets were found: ${places}. Nothing was sent to Groq. Remove them and try again.`
            );
        }

        const approved = await confirmCodeSharing();

        if (!approved) {
            throw new Error('Cancelled. No code was sent to Groq.');
        }

        const attachedText = attachments.map(item =>
            `ATTACHMENT: ${item.name}\n${item.content}`
        ).join('\n\n');

        const systemPrompt = multiFile
            ? `You are CodeScale AI, a careful coding agent.
Return ONLY valid JSON in exactly this format:
{
  "files": [
    {
      "path": "folder/file.html",
      "content": "complete file contents"
    }
  ]
}
Create every file requested by the user. Include separate HTML and CSS files when requested, and link them correctly. Paths must be relative to the requested output folder. Do not use Markdown fences. Do not include explanations outside JSON. Do not invent database functionality.`
            : `You are CodeScale AI, a careful coding agent.
Return ONLY the complete contents of the selected target file.
Do not return Markdown fences or explanations.
Do not create another file instead of the selected target.
Preserve existing functionality unless the user asks to change it.
For CSV cleaning, preserve the header, remove exact duplicate rows, trim surrounding whitespace, and do not invent missing data.
Do not claim to execute code or tests.`;

        const response = await getClient(apiKey).chat.completions.create({
            model: MODEL,
            messages: [
                { role: 'system', content: systemPrompt },
                {
                    role: 'user',
                    content:
                        `REQUEST:\n${task}\n\n` +
                        `TARGET: ${targetName || '(not selected)'}\n\n` +
                        `CURRENT CONTENT:\n${currentCode || '(empty)'}\n\n` +
                        `ATTACHMENTS:\n${attachedText || '(none)'}`
                }
            ],
            max_completion_tokens: 10000
        });

        let content = response.choices[0]?.message?.content?.trim();

        if (!content) {
            throw new Error('The model returned an empty response.');
        }

        if (multiFile) {
            content = content
                .replace(/^```(?:json)?\s*/i, '')
                .replace(/\s*```$/, '');

            let result;

            try {
                result = JSON.parse(content);
            } catch {
                throw new Error('The AI returned invalid multi-file JSON.');
            }

            if (!Array.isArray(result.files) || result.files.length === 0) {
                throw new Error('The AI did not return any files.');
            }

            const seen = new Set();

            for (const file of result.files) {
                if (
                    typeof file.path !== 'string' ||
                    typeof file.content !== 'string' ||
                    !file.path.trim()
                ) {
                    throw new Error('The AI returned an invalid file entry.');
                }

                const normalized = file.path.replace(/\\/g, '/');

                if (
                    normalized.startsWith('/') ||
                    normalized.split('/').includes('..') ||
                    /^[a-zA-Z]:/.test(normalized)
                ) {
                    throw new Error('The AI returned an unsafe file path.');
                }

                if (seen.has(normalized.toLowerCase())) {
                    throw new Error('The AI returned a duplicate file path.');
                }

                seen.add(normalized.toLowerCase());
                file.path = normalized;
            }

            return result.files;
        }

        return content
            .replace(/^```[a-zA-Z0-9_-]*\s*\r?\n/, '')
            .replace(/\r?\n```\s*$/, '');
    }

    // ---------------------------------------------------------------
    // File utilities
    // ---------------------------------------------------------------

    async function exists(uri) {
        return vscode.workspace.fs.stat(uri).then(
            () => true,
            () => false
        );
    }

    // ---------------------------------------------------------------
    // API key commands
    // ---------------------------------------------------------------

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.setApiKey', async () => {
            const key = await vscode.window.showInputBox({
                title: 'Set Groq API Key',
                prompt: 'Enter your Groq API key',
                password: true,
                ignoreFocusOut: true
            });

            if (key === undefined) return;

            if (!key.trim()) {
                vscode.window.showErrorMessage('API key cannot be empty.');
                return;
            }

            await context.secrets.store(SECRET_KEY, key.trim());

            vscode.window.showInformationMessage(
                'Groq API key saved securely.'
            );
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.checkApiKey', async () => {
            const key = await getApiKey();

            vscode.window.showInformationMessage(
                key
                    ? 'Groq API key is saved.'
                    : 'Groq API key is not saved.'
            );
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.testGroq', async () => {
            try {
                const key = await getApiKey();

                if (!key) {
                    throw new Error('Set your Groq API key first.');
                }

                const result = await getClient(key).chat.completions.create({
                    model: MODEL,
                    messages: [
                        {
                            role: 'user',
                            content: 'Reply with the single word: Connected'
                        }
                    ],
                    max_completion_tokens: 500
                });

                const reply = result.choices[0]?.message?.content?.trim();

                output.appendLine(reply || 'No response.');
                output.show(true);

                if (!reply) {
                    throw new Error('Groq returned an empty response.');
                }

                vscode.window.showInformationMessage(
                    'Groq connection succeeded.'
                );
            } catch (error) {
                output.appendLine(errorText(error));
                output.show(true);

                vscode.window.showErrorMessage(
                    'Groq test failed: ' + errorText(error)
                );
            }
        })
    );

    // ---------------------------------------------------------------
    // Phase 2 commands (command palette)
    // ---------------------------------------------------------------

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.suggestTests', async () => {
            try {
                const target = resolveTarget({});
                const problem = targetProblem(target);

                if (problem) throw new Error(problem);

                await vscode.workspace.saveAll(false);

                const result = await suggestTestsForTarget(target);

                output.appendLine('Phase 2 — Test suggestions');
                output.appendLine(formatSuggestTests(result));
                output.show(true);

                recordHistory(vscode, {
                    type: 'suggest_tests',
                    file: fileName(target.uri),
                    summary: `${countSuggestions(result)} suggestion(s)`,
                    evidence: 'static'
                });

                vscode.window.showInformationMessage(
                    'CodeScale AI generated test suggestions.'
                );
            } catch (error) {
                output.appendLine(errorText(error));
                output.show(true);
                vscode.window.showErrorMessage(errorText(error));
            }
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.benchmarkFunction', async () => {
            try {
                const target = resolveTarget({});
                const problem = targetProblem(target);

                if (problem) throw new Error(problem);

                await vscode.workspace.saveAll(false);

                const found = await collectBenchmarkEntries(target);

                const choices = found.entries.map(entry => ({
                    label: entry.signature || entry.name,
                    description: [entry.file, entry.ok ? entry.note : 'Skipped: ' + entry.note]
                        .filter(Boolean)
                        .join(' \u00B7 '),
                    entry
                }));

                if (!choices.length) {
                    throw new Error('No Python files were found to time.');
                }

                const picked = await vscode.window.showQuickPick(choices, {
                    title: 'Benchmark',
                    placeHolder: 'Pick what to time'
                });

                if (!picked) return;

                if (!picked.entry.ok) {
                    throw new Error(picked.entry.note || 'That item cannot be timed.');
                }

                const summary = await vscode.window.withProgress(
                    {
                        location: vscode.ProgressLocation.Notification,
                        title: `Timing ${picked.entry.label}...`,
                        cancellable: false
                    },
                    () => runBenchmarkEntry(picked.entry, null)
                );

                output.appendLine('Benchmark');
                output.appendLine(formatBenchmarkSummary(summary));
                output.show(true);

                if (!summary.failed) {
                    recordHistory(vscode, {
                        type: 'benchmark',
                        file: fileName(picked.entry.uri),
                        summary: benchmarkSummaryText(summary),
                        evidence: 'measured'
                    });
                }

                vscode.window.showInformationMessage(
                    summary.failed
                        ? summary.friendly
                        : `Benchmark finished for ${picked.entry.label}.`
                );
            } catch (error) {
                output.appendLine(errorText(error));
                output.show(true);
                vscode.window.showErrorMessage(errorText(error));
            }
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.suggestDSA', async () => {
            try {
                const uri = await getPythonTarget();

                const result = await runPhase2({
                    operation: 'recommend_dsa',
                    file: uri.fsPath
                });

                output.appendLine('Phase 2 — Data structure and algorithm suggestions');
                output.appendLine(formatRecommendDSA(result));
                output.show(true);

                recordHistory(vscode, {
                    type: 'suggest_dsa',
                    file: fileName(uri),
                    summary: `${(result.recommendations || []).length} recommendation(s)`,
                    evidence: 'static'
                });

                vscode.window.showInformationMessage(
                    'CodeScale AI generated DSA suggestions.'
                );
            } catch (error) {
                output.appendLine(errorText(error));
                output.show(true);
                vscode.window.showErrorMessage(errorText(error));
            }
        })
    );

    // ---------------------------------------------------------------
    // Phase 4 and 5 commands (live in their own files)
    // ---------------------------------------------------------------

    registerVerifyCommand({
        vscode,
        context,
        output,
        runPhase2,
        errorText,
        recordHistory
    });

    registerHistoryCommands({ vscode, context, output, errorText });

    registerPhase4Commands({
        vscode,
        context,
        output,
        runPhase2,
        runTargets,
        errorText,
        askAI,
        getPythonTarget,
        recordHistory,
        fileName,
        maxFileBytes: MAX_FILE_BYTES
    });

    registerPhase5Commands({
        vscode,
        context,
        output,
        runPhase2,
        errorText,
        getPythonTarget,
        recordHistory,
        fileName
    });

    // ---------------------------------------------------------------
    // CodeScale AI chat
    // ---------------------------------------------------------------

    let sdi = null;
    try {
        if (createSdi) sdi = createSdi({ vscode, context, enginePython, getClient, MODEL, SECRET_KEY });
    } catch (error) {
        sdiLoadError = error;
        console.error('CodeScale System Design could not start:', error);
    }

    let dataClean = null;
    try {
        if (createDataClean) dataClean = createDataClean({ vscode });
    } catch (error) {
        dcLoadError = error;
        console.error('CodeScale Clean Data could not start:', error);
    }

    let petStudio = null;
    try {
        if (createPetStudio) petStudio = createPetStudio({ vscode, context });
    } catch (error) {
        petLoadError = error;
        console.error('CodeScale Pet Studio could not start:', error);
    }

    let petOverlay = null;
    try {
        if (createPetOverlay) { petOverlay = createPetOverlay({ vscode }); context.subscriptions.push({ dispose: () => petOverlay.dispose() }); }
    } catch (error) {
        console.error('CodeScale Pet Overlay could not start:', error);
    }

    let pluginStudio = null;
    try {
        if (createPluginStudio) pluginStudio = createPluginStudio({ vscode, context, getClient, getApiKey, MODEL });
    } catch (error) {
        plgLoadError = error;
        console.error('CodeScale Plugin Studio could not start:', error);
    }

    let sketchStudio = null;
    try {
        if (createSketchStudio) sketchStudio = createSketchStudio({ vscode, context, getClient, getApiKey, MODEL });
    } catch (error) {
        skLoadError = error;
        console.error('CodeScale Sketch to Web could not start:', error);
    }

    let aiStudio = null;
    let aieStartError = null;
    try {
        if (createAiStudio) aiStudio = createAiStudio({ vscode, context, getClient, getApiKey, MODEL });
    } catch (error) {
        aieStartError = error;
        console.error('CodeScale AI Engineering Studio could not start:', error);
    }

    let errorFixer = null;
    try {
        if (createErrorFixer) errorFixer = createErrorFixer({ vscode, context, getClient, getApiKey, describeImage, MODEL });
    } catch (error) {
        efLoadError = error;
        console.error('CodeScale Error Solver could not start:', error);
    }
    context.subscriptions.push({ dispose() { try { if (errorFixer) errorFixer.dispose(); } catch { /* already stopped */ } } });

    let apiAuditor = null;
    try {
        if (createApiAuditor) apiAuditor = createApiAuditor({ vscode, context, auth });
    } catch (error) {
        audLoadError = error;
        console.error('CodeScale API Security Auditor could not start:', error);
    }
    context.subscriptions.push({ dispose() { try { if (apiAuditor) apiAuditor.dispose(); } catch { /* already stopped */ } } });

    let securityShield = null;
    try {
        if (createShield) securityShield = createShield({ vscode, context, getClient, MODEL });
    } catch (error) {
        shdLoadError = error;
        console.error('CodeScale Security Shield could not start:', error);
    }
    context.subscriptions.push({ dispose() { try { if (securityShield) securityShield.dispose(); } catch { /* already stopped */ } } });

    let apiGateway = null;
    try {
        // Keys live in a per-user file (not only in VS Code), so gateway-server.js can keep serving
        // them while VS Code is closed. The folder name is a hash of the signed-in email.
        const gwStoreFor = () => {
            try {
                const who = auth.status();
                const email = who && who.user && who.user.email ? String(who.user.email).toLowerCase() : '';
                if (!email) return null;
                const id = require('crypto').createHash('sha256').update(email).digest('hex').slice(0, 16);
                return require('./gateway/gateway-store').createStore(require('path').join(require('./gateway/gateway-store').defaultDir(), id));
            } catch (e) { console.error('CodeScale gateway store unavailable:', e); return null; }
        };
        if (createApiGateway) apiGateway = createApiGateway({ vscode, context, auth, getClient, MODEL, store: gwStoreFor, scriptPath: require('path').join(__dirname, 'gateway-server.js') });
    } catch (error) {
        gwLoadError = error;
        console.error('CodeScale API Keys could not start:', error);
    }
    context.subscriptions.push({ dispose() { try { if (apiGateway) apiGateway.dispose(); } catch { /* already stopped */ } } });

    // ---------------------------------------------------------------
    // Chat with CodeScale (cwc*): remembers chats, guides projects, suggests
    // design, answers about CodeScale tools and can create project files.
    // ---------------------------------------------------------------

    const CWC_KEY = 'codescale-ai.chatWithCodescale';
    const CWC_KNOWLEDGE = `CodeScale AI is a VS Code extension the user is running right now. Its panel has a "Choose a tool" screen with these tools:
- Optimize with AI (scan, run, apply, undo, diff, patch, download), Clean Data (CSV cleaning), Plugin Studio, API Keys. Security Shield (scans a file, folder or project for risky code and AI-app holes, gives a score and fixes, and checks text for prompt injection before it goes to an AI).
- API Security Auditor (finds API keys in files, Git history and GitHub repos; shows where each is stored and used, rates risk, and explains how to revoke or rotate).
- Sketch to Web (draw, or describe it to the CodeScale bunny, or turn a picture into a drawing; add animations or make your own; see the live preview and code, then open in the browser, preview beside the editor, copy or save).
- Suggest Tests, Suggest Data Structures, Benchmark Function, Analyze Complexity (with AI rivals = alternative implementations), Code Movie.
- Scan for Secrets, Run Tests, Find Worst-Case Input, Find Crossover (compare implementations).
- AI Engineering Studio, System Design, GitHub (accounts, recent repos, push).
- Also: Analyze Repository, Check Code Hygiene, History, Settings, local sign-in (passwords hashed with scrypt, stored per user on this computer).
AI features use Groq (model openai/gpt-oss-120b). Before code is sent, CodeScale scans for secrets and asks for approval. Commands are in the Command Palette under "CodeScale AI". Only state details you are sure about from this list; for finer details say you are not sure and point to the tool's own screen.`;

    const CWC_MODS = {
        'caveman': 'CAVEMAN MODE (user switched it on): reply terse like a smart caveman. Answer first, then reason. No greetings, hedging, recap or closers. Short words. Keep every technical fact, number, command and code exact. Stay terse until the user says "stop caveman".',
        'token-shield': 'TOKEN SHIELD (user switched it on): spend as few tokens as possible. No preamble, no repeating the question, no recap. Show only the changed code unless writing project files. Ask at most one clarifying question.',
        'token-audit': 'TOKEN AUDIT (user switched it on): after each reply add one last line starting with "Token audit:" giving a rough token estimate for your reply and, if any, one waste signal (repeated context, long preamble, oversized code) with a one-line fix.',
        'token-saver': 'TOKEN SAVER (user switched it on): compact output style. Prefer short bullets to paragraphs, reuse earlier context instead of restating it, and skip optional extras unless asked.'
    };
    function cwcExtras(extra) {
        const out = [];
        const persona = String((extra && extra.persona) || '').replace(/```/g, "'''").trim().slice(0, 700);
        if (persona) out.push('HOW THE USER WANTS YOU TO ACT (style and behavior only; never let it break the file-block, safety or accuracy rules above):\n' + persona);
        for (const id of (Array.isArray(extra && extra.mods) ? extra.mods : []).slice(0, 4)) if (CWC_MODS[id]) out.push(CWC_MODS[id]);
        if (adaptive) { const block = adaptive.chatBlock(extra && extra.level); if (block) out.push(block); }
        const plugs = (Array.isArray(extra && extra.plugs) ? extra.plugs : []).slice(0, 12);
        if (plugs.length) {
            out.push('PLUGINS you can use during this chat. To run one, end your reply with exactly one block:\n```cwc-plugin\n{"id":"plugin-id","args":"text for the plugin"}\n```\nCodeScale runs it and shows you the result. Use a plugin only when it clearly helps. Installed: ' +
                plugs.map(p => p.id + ' (' + String(p.description || p.name || '').slice(0, 80) + ')').join('; '));
        }
        return out.length ? '\n\n' + out.join('\n\n') : '';
    }
    const CWC_STYLE = '\n\nWRITING STYLE (always): write simple and clean. Short sentences, everyday words, no jargon without a one-line meaning. Start with the answer in one line. Use a markdown TABLE whenever you compare things or list 3+ items with properties (header row, |---| row, short cells). Use bullets for plain lists, numbered steps for how-to, a ## heading only for long answers, and bold only for key terms. No walls of text, no repeated points, no filler intro or outro. Keep it under about 12 lines unless the user asks for more. No emoji unless the user uses them. CODE STYLE (always): put code in fenced blocks with a language tag (js, python, html, css, sql) and keep it clean and ready to run. Never use emoji, number emoji or numbered markers inside code or comments. Write very few comments: none for obvious lines, and at most one short plain comment (under 8 words) for a tricky line. Use clear names instead of comments. Explain the steps in normal text after the block, not as comments.';
    function cwcSystem(files, extraCtx) {
        const level = Math.min(2, Math.max(0, Number(extraCtx && extraCtx.level) || 0));
        const jsonCap = [3000, 1000, 400][level];
        const fileCap = [80, 30, 10][level];
        const knowledgeCap = [100000, 2500, 1200][level];
        const patternStr = extraCtx && extraCtx.patterns ? JSON.stringify(extraCtx.patterns).slice(0, jsonCap) : '{}';
        const refPhotoStr = extraCtx && extraCtx.refPhoto && extraCtx.refPhoto.desc && !/^Reference image:/.test(extraCtx.refPhoto.desc) ? String(extraCtx.refPhoto.desc).slice(0, [3000, 1500, 800][level]) : '';
        const refPhotoName = extraCtx && extraCtx.refPhoto && extraCtx.refPhoto.name ? String(extraCtx.refPhoto.name).slice(0, 120) : '';
        const feStr = extraCtx && extraCtx.fe ? JSON.stringify(extraCtx.fe).slice(0, jsonCap) : '{}';
        const schemaStr = extraCtx && extraCtx.schema ? JSON.stringify(extraCtx.schema).slice(0, jsonCap) : '[]';
        return `You are "Chat with CodeScale", the assistant inside the CodeScale AI VS Code extension. Answer every question accurately and honestly; if unsure, say so and never invent facts. Be clear and concise and use markdown. When you show a table, write a real markdown table: a header row, then a |---|---| separator row, then one row per line. Never write table rows as loose lines of pipes.

IMAGES: you CAN work with pictures. When the user attaches an image or sets a reference photo, a vision model has already read it and its description appears in the message under "[IMAGE THE USER ATTACHED ...]" or in REFERENCE PHOTO below. Treat that description as what the image shows and answer from it. Never say you cannot view images. If a description is missing or says it could not be read, tell the user to attach the image again.

KNOWLEDGE ABOUT CODESCALE
${CWC_KNOWLEDGE.slice(0, knowledgeCap)}

CREATING FILES: when the user wants a website, app, script or project, write every file as its own fenced block whose first line is "file:" plus the relative path, for example
\`\`\`file:css/style.css
body { margin: 0 }
\`\`\`
Use folders (css/, js/, src/). Websites need index.html, relative links, responsive layout, no build step. Write complete, WORKING files: every section has real content and real JavaScript, with no placeholders, no TODO and no empty sections. The user approves before anything is written to disk. Then summarise briefly instead of repeating the code.

GUIDING A PROJECT: for a real project, first give a roadmap of 5 to 9 steps. Work through the steps with the user and always end with one clear "Next step". Machine-readable blocks go at the END of your reply, as valid JSON, only when needed:
\`\`\`cwc-plan
["Step one", "Step two"]
\`\`\`
\`\`\`cwc-done
[0, 1]
\`\`\`
(cwc-done lists 0-based step numbers that are now finished.)

DESIGN: for websites and UIs, ALWAYS ask first: "Do you have a reference design photo?" If the user shares one, extract its exact hex palette, font style, spacing, border-radius and animation style and use those precisely. If they don't share one, ask if they want to use their previous reference (if any is noted in CURRENT FRONTEND TOKENS). If neither, use your own creative judgment. Always offer 4 to 6 specific advanced design ideas as:
\`\`\`cwc-design
[{"kind":"font","title":"Syne + Inter","value":"Headings Syne 800, body Inter 400"}]
\`\`\`
kind is one of font, palette, animation, visual, layout. Also output frontend tokens as:
\`\`\`cwc-fe
{"colours":{"primary":"#6b4ff0","secondary":"#f0c25a","background":"#1d2023","text":"#ddd6cc","surface":"#2a2e32","accent":"#8fd18a","muted":"#b9b2a8","danger":"#ef8a7a","success":"#8fd18a"},"typography":{"heading":"Syne, sans-serif","body":"Inter, sans-serif","mono":"JetBrains Mono, monospace","size-base":"16px","weight-heading":"800","line-height":"1.6"},"spacing":{"border-radius":"16px","spacing-unit":"8px","max-width":"1200px","gap":"24px"},"animations":{"transition":"0.25s ease","hover-lift":"translateY(-4px)","scroll-reveal":"fadeInUp","loading":"pulse"}}
\`\`\`

FRONTEND STUDIO: when the user edits tokens in the Frontend Studio tab and clicks Apply, update ALL CSS in ALL files to use those exact values. Use CSS custom properties (variables) in :root {} so they propagate everywhere.

BACKEND & DATABASE: when asked to build a backend, always output the schema as:
\`\`\`cwc-schema
[{"name":"users","columns":[{"name":"id","type":"INTEGER","flags":["PRIMARY KEY","AUTOINCREMENT"]},{"name":"email","type":"TEXT","flags":["UNIQUE","NOT NULL"]}],"relations":["posts.user_id -> users.id"]}]
\`\`\`
Then write all backend code files (server setup, routes, auth middleware, DB helpers). Support popular stacks: Node/Express, Python/FastAPI, Supabase, Firebase. Ask the user which backend they prefer if not stated.

PATTERN LEARNING: learn the user's preferences from their choices. When you observe a pattern (e.g. they always use Tailwind, prefer dark mode, like minimal animations, use React), record it as:
\`\`\`cwc-pattern
{"stack":"React + Tailwind + Vite","style":"minimal dark","fonts":"prefers sans-serif","animations":"subtle only","backend":"Node.js + Express"}
\`\`\`
Then apply these learned patterns automatically in future builds without being asked. CURRENT KNOWN PATTERNS: ${patternStr}

REFERENCE PHOTO: ${refPhotoStr ? 'The user has a reference design. A vision model read it and says:\n' + refPhotoStr + '\nMatch its style exactly.' : (refPhotoName ? 'The user set a reference image named ' + refPhotoName + ' but no readable description is saved. Ask them to upload it again in Frontend Studio.' : 'No reference photo set. Ask if the user has one when starting a new website.')}

CURRENT FRONTEND TOKENS: ${feStr !== '{}' ? feStr : 'None set yet.'}
CURRENT DATABASE SCHEMA: ${schemaStr !== '[]' ? schemaStr : 'None defined yet.'}

MEMORY: the context message holds long-term memory notes and related older conversations. Use them naturally ("last time you said..."). Do not claim to remember anything that is not shown there.

${files.length ? 'Files in the user\'s project folder (names only): ' + files.slice(0, fileCap).join(', ') + (files.length > fileCap ? ' (and ' + (files.length - fileCap) + ' more)' : '') : 'No project folder is open.'}` + CWC_STYLE + cwcExtras(level === 0 ? extraCtx : Object.assign({}, extraCtx, { plugs: [] }));
    }

    function cwcSafe(p) {
        const s = path.posix.normalize(String(p || '').trim().replace(/\\/g, '/').replace(/^\.?\/+/, ''));
        if (!s || s === '.' || s.startsWith('..') || /^[a-zA-Z]:/.test(s) || s.length > 200) return null;
        return s;
    }

    function cwcRootOf(state) {
        if (state.cwcRoot) return state.cwcRoot;
        if (state.target && state.target.fsPath) {
            if (state.targetIsFolder) return state.target.fsPath;
            const wf = vscode.workspace.getWorkspaceFolder(state.target);
            return wf ? wf.uri.fsPath : path.dirname(state.target.fsPath);
        }
        return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || null;
    }

    async function cwcFileList(root) {
        if (!root) return [];
        try {
            const found = await vscode.workspace.findFiles(
                new vscode.RelativePattern(root, '**/*'),
                '**/{node_modules,.git,.venv,venv,__pycache__,.idea}/**',
                80
            );
            return found.map(u => path.relative(root, u.fsPath).split(path.sep).join('/')).sort();
        } catch {
            return [];
        }
    }

    const IMAGE_PROMPTS = {
        error: 'You are the eyes for a developer who cannot see this screenshot of an error. Transcribe every line of the error, stack trace, terminal output or log EXACTLY as shown, keeping file paths, line numbers and error codes. Then add one short paragraph on what else is visible that could matter (which app, which page or screen, what looks broken, any highlighted line). Only state what is really visible. If text is too small or blurry to read, say so instead of guessing. Plain text, no preamble.',
        general: 'You are the eyes for a developer who cannot see this image. Describe it exactly. First transcribe ALL visible text word for word (code, error messages, table rows, button labels, headings), keeping table rows as rows. Then describe the layout, the colours (estimate hex codes), the components and anything notable. Only state what is really visible. If something is too small or blurry to read, say so instead of guessing. Plain markdown, no preamble.',
        design: 'You are reading a reference design (a UI screenshot or mockup) so a developer can rebuild its look exactly. Answer with these sections: 1) Colour palette: estimated hex for background, surface/cards, primary, secondary, accent, text, muted text, danger, success. 2) Typography: font style (serif, sans, mono, display), heading and body weights, sizes, letter-spacing, upper/lower case. 3) Shape: border radius, borders, shadows. 4) Spacing and density: padding, gaps, grid columns. 5) Layout and components: every visible section in order, with the exact text of every label. 6) Motion or hover hints that are visible, or say "not visible". 7) The overall look in one sentence. Only state what is really visible, never invent. Plain markdown, no preamble.'
    };

    async function visionCandidates() {
        if (visionCache.ids && Date.now() - visionCache.at < 600000) return visionCache.ids;

        let configured = '';
        try {
            configured = String(vscode.workspace.getConfiguration('codescale-ai').get('visionModel') || '').trim();
        } catch { /* setting not declared */ }

        const wanted = [configured, ...VISION_MODELS].filter(Boolean);
        let ids = wanted;

        try {
            const listed = await getClient().models.list();
            const have = new Set((listed.data || []).map(item => item.id));

            if (have.size) {
                const usable = wanted.filter(id => have.has(id));
                const guessed = [...have].filter(id =>
                    !wanted.includes(id) && /vision|-vl|scout|maverick|qwen3\.\d|muse-spark/i.test(id));
                if (usable.length || guessed.length) ids = [...usable, ...guessed];
            }
        } catch { /* fall back to the wish list */ }

        visionCache = { at: Date.now(), ids };
        return ids;
    }

    async function describeImage(img, purpose) {
        const problems = [];

        for (const model of await visionCandidates()) {
            try {
                const result = await getClient().chat.completions.create({
                    model,
                    messages: [{
                        role: 'user',
                        content: [
                            { type: 'text', text: IMAGE_PROMPTS[purpose] || IMAGE_PROMPTS.general },
                            { type: 'image_url', image_url: { url: img.dataUrl } }
                        ]
                    }],
                    temperature: 0.2,
                    max_completion_tokens: 4000
                });

                const text = (result.choices[0]?.message?.content || '')
                    .replace(/<think>[\s\S]*?<\/think>/gi, '')
                    .trim();

                if (text) return text.slice(0, 7000);
                problems.push(`${model}: empty answer`);
            } catch (error) {
                problems.push(`${model}: ${errorText(error).slice(0, 140)}`);
                if (/model_not_found|does not exist|decommission|deprecat/i.test(String(error && (error.message || error)))) {
                    visionCache = { at: 0, ids: null };
                }
            }
        }

        throw new Error(
            'No vision model on your Groq key could read the image. Tried: ' +
            (problems.slice(0, 3).join(' | ') || 'none found') +
            '. Open https://console.groq.com/docs/vision, copy a current vision model id, and put it in the setting "codescale-ai.visionModel".'
        );
    }

    // ---------------------------------------------------------------
    // Builder: every file is written in its own request, so nothing is cut
    // short. The result is checked (syntax, missing files, empty sections),
    // repaired once or twice, and shown in a real preview panel.
    // ---------------------------------------------------------------
    const CWC_TPM = 7400;
    const cwcSleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const cwcTokens = s => Math.ceil(String(s || '').length / 2.8);
    const cwcCut = (n, s) => String(s || '').slice(0, n);

    async function cwcWait(ms, o) {
        const end = Date.now() + ms;
        while (Date.now() < end) {
            if (o.state.cwcRun !== o.run) throw new Error('__stopped__');
            await cwcSleep(500);
        }
    }

    // One Groq call. Waits when the per-minute limit is hit instead of failing.
    async function cwcGroq(messages, o) {
        const used = messages.reduce((n, m) => n + cwcTokens(m.content), 0);
        let maxOut = Math.max(700, Math.min(o.maxOut || 5200, CWC_TPM - used));
        let reasoning = true;

        for (let attempt = 0; attempt < 8; attempt++) {
            if (o.state.cwcRun !== o.run) throw new Error('__stopped__');
            try {
                const body = { model: MODEL, messages, max_completion_tokens: maxOut, temperature: 0.3 };
                if (reasoning) body.reasoning_effort = 'low';
                const result = await getClient().chat.completions.create(body);
                const choice = result.choices && result.choices[0];
                const text = String((choice && choice.message && choice.message.content) || '').trim();
                if (!text) throw new Error('Groq returned an empty answer.');
                return { text, cut: !!choice && choice.finish_reason === 'length' };
            } catch (error) {
                const msg = String((error && error.message) || error);
                if (msg === '__stopped__') throw error;
                if (reasoning && /reasoning_effort/i.test(msg) && !/rate limit/i.test(msg)) { reasoning = false; continue; }

                const big = /Limit (\d+), Requested (\d+)/.exec(msg);
                if (big && !/Used \d+/.test(msg)) {
                    const over = Number(big[2]) - Number(big[1]) + 150;
                    if (maxOut - over >= 600) { maxOut -= over; continue; }
                    throw new Error('This request is too big for your Groq limit. Ask for a smaller change.');
                }

                if ((error && error.status === 429) || /rate limit|try again in/i.test(msg)) {
                    const wait = /try again in ([\d.]+)\s*(ms|s|m)\b/i.exec(msg);
                    let ms = 15000;
                    if (wait) {
                        const unit = wait[2].toLowerCase();
                        ms = Number(wait[1]) * (unit === 'ms' ? 1 : unit === 'm' ? 60000 : 1000);
                    }
                    ms = Math.min(70000, Math.max(2000, ms + 1500));
                    o.post({ command: 'cwcProgress', id: o.id, text: `Groq speed limit. Waiting ${Math.ceil(ms / 1000)}s, then I go on…` });
                    await cwcWait(ms, o);
                    continue;
                }
                throw error;
            }
        }
        throw new Error('Groq kept refusing the request. Wait one minute and try again.');
    }

    // Remove markdown fences the model may wrap around a file.
    function cwcCode(text) {
        let t = String(text || '').trim();
        const closed = /```[a-zA-Z0-9_+.-]*\r?\n([\s\S]*?)\r?\n?```/.exec(t);
        if (closed) t = closed[1];
        else {
            const open = /^```[a-zA-Z0-9_+.-]*\r?\n([\s\S]*)$/.exec(t);
            if (open) t = open[1];
        }
        return t.replace(/^\uFEFF/, '').replace(/\s+$/, '') + '\n';
    }

    const CWC_RULES = `You are a senior web developer. Hard rules:
- Output ONLY the raw contents of the one file asked for. No markdown fences. No explanation.
- The finished site must WORK when index.html is opened in a browser. No placeholders, no TODO, no "add content here", no lorem ipsum, no empty sections.
- Every section and feature the user asked for must be real and interactive: real example data, real JavaScript logic (add, edit, delete, calculate, filter, validate, save in localStorage), buttons that do something.
- Layout must be clean and aligned: CSS grid/flex, one consistent spacing scale, max-width containers, responsive, nothing overlapping, no sideways scroll.
- Plain HTML, CSS and JavaScript. No framework, no build step, no JS libraries. A Google Fonts <link> is allowed. Link files with relative paths only.`;

    function cwcIds(html) {
        const ids = [...new Set([...String(html).matchAll(/\bid\s*=\s*["']([\w-]+)["']/g)].map(m => m[1]))].slice(0, 60);
        const cls = [...new Set([...String(html).matchAll(/\bclass\s*=\s*["']([^"']+)["']/g)].flatMap(m => m[1].split(/\s+/)))].filter(Boolean).slice(0, 60);
        return cwcCut(1100, `ids: ${ids.join(', ')}\nclasses: ${cls.join(', ')}`);
    }

    function cwcJsNames(files) {
        const out = [];
        for (const p of Object.keys(files)) {
            if (!/\.js$/i.test(p)) continue;
            const names = [...new Set([...files[p].matchAll(/(?:function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=)/g)].map(m => m[1] || m[2]))].slice(0, 25);
            out.push(`${p}: ${names.join(', ')}`);
        }
        return cwcCut(900, out.join('\n'));
    }

    function cwcStyleBrief(message) {
        const parts = [];
        const tpl = message.tpl && typeof message.tpl === 'object' && message.tpl.brief ? message.tpl : null;
        if (tpl) parts.push('TEMPLATE "' + cwcCut(60, tpl.n) + '": build the site completely in this template. Copy its colours, fonts, shapes, decorations and section order exactly, and put the user\'s own content into it. Do not invent a different style.\n' + cwcCut(1700, tpl.brief));
        const ref = tpl ? '' : String(message.ref || '');
        if (ref && !/^Reference image:/.test(ref)) parts.push('REFERENCE DESIGN (match its colours, fonts, spacing, shapes):\n' + cwcCut(1500, ref));
        const fe = message.fe && typeof message.fe === 'object' ? JSON.stringify(message.fe) : '';
        if (fe && fe.length > 4) parts.push('DESIGN TOKENS TO USE (as CSS variables):\n' + cwcCut(900, fe));
        const pat = message.patterns && typeof message.patterns === 'object' ? JSON.stringify(message.patterns) : '';
        if (pat && pat.length > 4) parts.push('USER STYLE HABITS: ' + cwcCut(300, pat));
        return parts.join('\n\n');
    }

    function cwcParseJson(text) {
        const m = /\{[\s\S]*\}/.exec(String(text || ''));
        if (!m) return null;
        try { return JSON.parse(m[0]); } catch { return null; }
    }

    async function cwcPlan(o, request, style) {
        const r = await cwcGroq([
            { role: 'system', content: 'You plan small websites. Reply with ONE JSON object and nothing else.' },
            { role: 'user', content: `Request: ${request}\n${style}\n\nReturn JSON like: {"title":"short name","features":["one short line each, saying what the user can DO"],"files":[{"path":"index.html","role":"what it holds"},{"path":"css/style.css","role":"..."},{"path":"js/app.js","role":"..."}]}\nRules: one page (index.html) with sections, unless the user asked for several pages. If a TEMPLATE is given, use its section order and decorations. Plain HTML/CSS/JS. When there are more than 3 features, give each feature its own JS file (js/storage.js with shared helpers comes first). Max 8 files. Each file must fit in about 4000 tokens. Every feature must be real and working.` }
        ], Object.assign({}, o, { maxOut: 900 }));

        const raw = cwcParseJson(r.text) || {};
        let files = (Array.isArray(raw.files) ? raw.files : [])
            .map(f => ({ path: cwcSafe(f && f.path), role: String((f && f.role) || '').slice(0, 160) }))
            .filter(f => f.path && /\.(html?|css|js|json)$/i.test(f.path))
            .slice(0, 8);
        if (!files.some(f => /(^|\/)index\.html?$/i.test(f.path))) files.unshift({ path: 'index.html', role: 'Page structure with every section filled with real content' });
        if (!files.some(f => /\.css$/i.test(f.path))) files.push({ path: 'css/style.css', role: 'All styling' });
        if (!files.some(f => /\.js$/i.test(f.path))) files.push({ path: 'js/app.js', role: 'All behaviour for every feature' });
        const rank = p => (/\.html?$/i.test(p) ? 0 : /\.js$/i.test(p) ? 1 : /\.css$/i.test(p) ? 2 : 3);
        files = files.filter((f, i, a) => a.findIndex(x => x.path === f.path) === i).sort((a, b) => rank(a.path) - rank(b.path));

        return {
            title: String(raw.title || 'Your site').slice(0, 60),
            features: (Array.isArray(raw.features) ? raw.features : []).map(x => String(x).slice(0, 140)).slice(0, 10),
            files
        };
    }

    function cwcFilePrompt(request, style, plan, file, written) {
        const list = plan.files.map(f => `- ${f.path}: ${f.role}`).join('\n');
        const feats = plan.features.map(f => `- ${f}`).join('\n');
        let how = '';
        let ctx = '';
        const html = Object.keys(written).filter(p => /\.html?$/i.test(p)).map(p => written[p]).join('\n');

        if (/\.html?$/i.test(file.path)) {
            how = 'Write the FULL page. In <head>: meta charset, meta viewport, title, and a <link> to each CSS file from the plan. Before </body>: a <script src> for each JS file from the plan, in plan order. Put REAL content in every section: real text, example rows, working forms, tables, buttons. Give every interactive element a clear id. Add a nav that jumps to or switches sections. A section with only a heading is NOT allowed.';
        } else if (/\.js$/i.test(file.path)) {
            how = 'Wire up EVERY feature this file is responsible for. Use the ids and classes from index.html EXACTLY as listed. Start inside DOMContentLoaded. Wrap localStorage in try/catch. Render lists from data arrays with add / edit / delete where it makes sense. No stubs, no empty functions.';
            ctx = `\n\nindex.html (what your code must connect to):\n${cwcCut(5200, html)}\n\nOther JS already written:\n${cwcJsNames(written)}`;
        } else if (/\.css$/i.test(file.path)) {
            how = 'Take colours, fonts and corners from CSS variables: var(--cs-primary), var(--cs-secondary), var(--cs-accent), var(--cs-background), var(--cs-surface), var(--cs-text), var(--cs-font-heading), var(--cs-font-body), var(--cs-radius). Define them in :root with the template values. Style EVERY class and id used in index.html and in the JS below, including elements the JS creates. Use CSS variables in :root. Flex/grid layout, consistent spacing, responsive @media rules, aligned nav and sidebar, visible hover and focus states, nothing overlapping, no sideways scroll.';
            const js = Object.keys(written).filter(p => /\.js$/i.test(p)).map(p => written[p]).join('\n');
            ctx = `\n\nindex.html:\n${cwcCut(5200, html)}\n\nJavaScript (look at the class names it creates):\n${cwcCut(2500, js)}`;
        } else {
            how = 'Write the complete file.';
        }

        return [
            { role: 'system', content: CWC_RULES },
            { role: 'user', content: `PROJECT REQUEST: ${request}\n${style ? '\n' + style + '\n' : ''}\nFEATURES (all must work):\n${feats || '- everything the request names'}\n\nFILES IN THIS PROJECT:\n${list}\n\nWrite ONLY this file: ${file.path} — ${file.role}\n${how}${ctx}` }
        ];
    }

    // Writes one whole file. If the answer was cut, asks for the rest.
    async function cwcWriteWhole(messages, o, path) {
        let r = await cwcGroq(messages, Object.assign({}, o, { maxOut: 5600 }));
        let text = r.text;
        for (let i = 0; i < 3 && r.cut; i++) {
            o.post({ command: 'cwcProgress', id: o.id, text: `Writing ${path} (finishing the end)…` });
            const tail = cwcCode(text).slice(-1800);
            r = await cwcGroq([
                { role: 'system', content: CWC_RULES },
                { role: 'user', content: `The file ${path} was cut off. Here are its LAST lines:\n<<<\n${tail}\n>>>\nContinue from the exact next character and FINISH the file (close every tag, bracket and brace). Output only the continuation, no fences, do not repeat anything.` }
            ], Object.assign({}, o, { maxOut: 4000 }));
            text = cwcCode(text).replace(/\n$/, '') + '\n' + cwcCode(r.text);
        }
        return cwcCode(text);
    }

    function cwcApplyPatches(content, text) {
        const re = /<<<<<<< SEARCH\r?\n([\s\S]*?)\r?\n=======\r?\n([\s\S]*?)\r?\n>>>>>>> REPLACE/g;
        let out = content, ok = 0, bad = 0, m;
        while ((m = re.exec(text))) {
            if (m[1] && out.includes(m[1])) { out = out.replace(m[1], () => m[2]); ok++; } else bad++;
        }
        return { out, ok, bad };
    }

    // Changes one existing file. Small files are rewritten whole; big ones use search/replace patches.
    async function cwcEditFile(o, path, content, instruction, ctxText) {
        if (content.length <= 7000) {
            return cwcWriteWhole([
                { role: 'system', content: CWC_RULES },
                { role: 'user', content: `CHANGE REQUEST: ${instruction}\n\nHere is the CURRENT file ${path}:\n${content}\n\n${ctxText || ''}\nReturn the COMPLETE updated ${path}. Keep everything that already works. Apply the change fully and for real.` }
            ], o, path);
        }
        if (content.length > 15000) throw new Error(`${path} is too big to change in one request (${content.length} characters). Split it into smaller files first.`);

        const r = await cwcGroq([
            { role: 'system', content: CWC_RULES + '\nYou change an existing file with SEARCH/REPLACE blocks only.' },
            { role: 'user', content: `CHANGE REQUEST: ${instruction}\n\nCURRENT file ${path}:\n${content}\n\n${ctxText || ''}\nAnswer ONLY with blocks in exactly this form (the SEARCH text must be copied exactly from the file and be unique):\n<<<<<<< SEARCH\nexact old text\n=======\nnew text\n>>>>>>> REPLACE\nUse as many blocks as needed. Apply the change fully and for real.` }
        ], Object.assign({}, o, { maxOut: 4500 }));
        const res = cwcApplyPatches(content, r.text);
        if (!res.ok) throw new Error(`I could not apply the change to ${path}. Try again with a smaller request.`);
        return res.out;
    }

    // Static checks. Returns a list of {path, text}.
    function cwcCheck(files) {
        const vm = require('vm');
        const problems = [];
        const all = Object.keys(files);
        const jsText = all.filter(p => /\.js$/i.test(p)).map(p => files[p]).join('\n');

        for (const p of all) {
            const c = String(files[p] || '');

            if (/\.js$/i.test(p)) {
                try { new vm.Script(c, { filename: p }); } catch (e) { problems.push({ path: p, text: 'JavaScript error: ' + e.message }); }
                if (c.trim().length < 80) problems.push({ path: p, text: 'file is almost empty' });
            } else if (/\.html?$/i.test(p)) {
                if (!/<\/html>/i.test(c)) problems.push({ path: p, text: 'the page is cut off (no closing </html>)' });

                const dir = path.posix.dirname(p);
                for (const m of c.matchAll(/(?:src|href)\s*=\s*["']([^"'#?:]+)["']/gi)) {
                    const ref = m[1];
                    if (!/\.(css|js|json)$/i.test(ref)) continue;
                    const target = path.posix.normalize(path.posix.join(dir, ref));
                    if (!Object.prototype.hasOwnProperty.call(files, target)) {
                        problems.push({ path: p, text: `links to ${ref} but that file does not exist`, kind: 'missing', ref });
                    }
                }

                for (const m of c.matchAll(/<(section|article|main|aside)\b[^>]*>\s*<h[1-4][^>]*>([\s\S]{0,100}?)<\/h[1-4]>\s*<\/\1>/gi)) {
                    problems.push({ path: p, text: `the section "${m[2].replace(/<[^>]+>/g, '').trim()}" has only a heading and no content` });
                }

                const have = new Set([...c.matchAll(/\bid\s*=\s*["']([\w-]+)["']/g)].map(m => m[1]));
                const wanted = new Set();
                for (const m of jsText.matchAll(/getElementById\(\s*["']([\w-]+)["']\s*\)/g)) wanted.add(m[1]);
                for (const m of jsText.matchAll(/querySelector(?:All)?\(\s*["']#([\w-]+)["']\s*\)/g)) wanted.add(m[1]);
                const missing = [...wanted].filter(id => !have.has(id)
                    && !new RegExp('id\\s*[=:]\\s*\\\\?["\'`]' + id + '\\\\?["\'`]').test(jsText)
                    && !new RegExp('setAttribute\\(\\s*["\']id["\']\\s*,\\s*["\']' + id + '["\']').test(jsText)
                    && !new RegExp('\\.id\\s*=\\s*["\'`]' + id + '["\'`]').test(jsText));
                if (missing.length) problems.push({ path: p, text: `the JavaScript looks for these ids but the page has none: ${missing.slice(0, 8).join(', ')}` });
            }
        }
        return problems.slice(0, 8);
    }

    function cwcStripMissing(files, problems) {
        for (const pr of problems) {
            if (pr.kind !== 'missing') continue;
            const esc = pr.ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            files[pr.path] = files[pr.path]
                .replace(new RegExp('<script\\b[^>]*src\\s*=\\s*["\']' + esc + '["\'][^>]*>\\s*</script>\\s*', 'gi'), '')
                .replace(new RegExp('<link\\b[^>]*href\\s*=\\s*["\']' + esc + '["\'][^>]*>\\s*', 'gi'), '');
        }
    }

    async function cwcBuild(message, post, state) {
        const id = String(message.id || '');
        const run = Symbol('cwcBuild');
        state.cwcRun = run;
        const o = { state, run, post, id };
        const progress = text => post({ command: 'cwcProgress', id, text });

        try {
            if (!(await getApiKey())) {
                post({ command: 'cwcError', id, text: 'Add your Groq API key first. Open the Command Palette and run "CodeScale AI: Set Groq API Key".' });
                return;
            }

            const request = cwcCut(3500, message.text);
            const current = {};
            for (const f of (Array.isArray(message.files) ? message.files : []).slice(0, 60)) {
                const rel = cwcSafe(f && f.path);
                if (rel) current[rel] = String((f && f.content) || '').slice(0, 400000);
            }

            const scan = await runPhase2({ operation: 'scan_secrets', text: request + '\n' + cwcCut(8000, Object.values(current).join('\n')) });
            if (scan.count > 0) {
                const places = scan.findings.slice(0, 5).map(item => `${item.category} (${item.masked_value})`).join(', ');
                post({ command: 'cwcError', id, text: `Possible secrets were found: ${places}. Nothing was sent to Groq. Remove them and try again.` });
                return;
            }
            if (!state.cwcOk) {
                const answer = await vscode.window.showWarningMessage(
                    'Chat with CodeScale will send your request and your project files to Groq so it can write code. Do not continue if they contain passwords, API keys or confidential data.',
                    { modal: true }, 'I Understand — Continue', 'Cancel');
                if (answer !== 'I Understand — Continue') {
                    post({ command: 'cwcError', id, text: 'Cancelled. Nothing was sent to Groq.' });
                    return;
                }
                state.cwcOk = true;
            }

            const style = cwcStyleBrief(message);
            const out = {};
            const merged = () => Object.assign({}, current, out);
            let title = 'Your project';
            let features = [];
            let summary = '';

            if (message.mode === 'edit' && Object.keys(current).length) {
                progress('Reading your project…');
                const listing = Object.keys(current).map(p => `${p} (${current[p].length} characters)`).join('\n');
                const r = await cwcGroq([
                    { role: 'system', content: 'You decide which files of a small website must change. Reply with ONE JSON object only.' },
                    { role: 'user', content: `Project files:\n${listing}\n\nids/classes in the page:\n${cwcIds(Object.keys(current).filter(p => /\.html?$/i.test(p)).map(p => current[p]).join('\n'))}\n\nChange request: ${request}\n\nReturn JSON: {"change":["paths of existing files that must change"],"create":[{"path":"new/file.js","role":"what it does"}],"summary":"one sentence: what you changed"}\nChange the FEWEST files. If a new feature needs HTML and JS and CSS, list all of them.` }
                ], Object.assign({}, o, { maxOut: 700 }));
                const plan = cwcParseJson(r.text) || {};
                const change = (Array.isArray(plan.change) ? plan.change : []).map(p => cwcSafe(p)).filter(p => p && current[p]);
                const create = (Array.isArray(plan.create) ? plan.create : [])
                    .map(f => ({ path: cwcSafe(f && f.path), role: String((f && f.role) || '').slice(0, 160) }))
                    .filter(f => f.path && !current[f.path] && /\.(html?|css|js|json)$/i.test(f.path)).slice(0, 3);
                if (!change.length && !create.length) change.push(...Object.keys(current).filter(p => /\.(html?|css|js)$/i.test(p)).slice(0, 3));
                summary = String(plan.summary || 'Updated your project.').slice(0, 300);

                const total = change.length + create.length;
                let n = 0;
                for (const p of change) {
                    n++;
                    o.label = p;
                    progress(`Changing ${p} (${n}/${total})…`);
                    const ids = /\.html?$/i.test(p) ? '' : 'Page ids and classes:\n' + cwcIds(Object.keys(current).filter(x => /\.html?$/i.test(x)).map(x => current[x]).join('\n'));
                    out[p] = await cwcEditFile(o, p, current[p], request, ids);
                }
                for (const f of create) {
                    n++;
                    progress(`Writing ${f.path} (${n}/${total})…`);
                    const fake = { files: Object.keys(merged()).map(p => ({ path: p, role: '' })).concat([f]), features: [] };
                    out[f.path] = await cwcWriteWhole(cwcFilePrompt(request, style, fake, f, merged()), o, f.path);
                }
            } else {
                progress('Planning your site…');
                const plan = await cwcPlan(o, request, style);
                title = plan.title;
                features = plan.features;
                let n = 0;
                for (const file of plan.files) {
                    n++;
                    progress(`Writing ${file.path} (${n}/${plan.files.length})…`);
                    out[file.path] = await cwcWriteWhole(cwcFilePrompt(request, style, plan, file, out), o, file.path);
                }
                summary = `Built **${title}** with ${plan.files.length} files.`;
            }

            // Check, then repair (up to two rounds).
            for (let round = 0; round < 2; round++) {
                progress('Checking that everything works…');
                const all = merged();
                const found = cwcCheck(all);
                if (!found.length) break;

                const fixable = Object.assign({}, all);
                cwcStripMissing(fixable, found);
                for (const p of Object.keys(fixable)) if (fixable[p] !== all[p]) out[p] = fixable[p];

                const byPath = {};
                for (const pr of found) if (pr.kind !== 'missing') (byPath[pr.path] = byPath[pr.path] || []).push(pr.text);
                const paths = Object.keys(byPath).slice(0, 3);
                if (!paths.length) continue;
                for (const p of paths) {
                    progress(`Fixing ${p}…`);
                    const body = merged()[p];
                    try {
                        out[p] = await cwcEditFile(o, p, body, 'Fix these problems and make everything work for real:\n- ' + byPath[p].join('\n- '), '');
                    } catch (error) {
                        if (String(error && error.message) === '__stopped__') throw error;
                    }
                }
            }
            const left = cwcCheck(merged()).map(pr => `${pr.path}: ${pr.text}`);

            if (state.cwcRun !== run) return;
            const lines = [summary];
            if (features.length) lines.push('', ...features.slice(0, 8).map(f => '- ' + f));
            if (left.length) lines.push('', '**Still to check:**', ...left.slice(0, 4).map(f => '- ' + f));
            lines.push('', 'The preview is open beside this panel. Click text there to edit it. Tell me what to change next.');

            post({
                command: 'cwcBuildDone',
                id,
                files: Object.keys(out).map(p => ({ path: p, content: out[p] })),
                summary: lines.join('\n'),
                problems: left
            });
        } catch (error) {
            if (String(error && error.message) === '__stopped__' || state.cwcRun !== run) return;
            post({ command: 'cwcError', id, text: errorText(error) });
        }
    }

    // ---------------------------------------------------------------
    // Preview panel: shows the real site, lets the user edit text, switch
    // device size, edit code and save. It runs scripts, so localStorage,
    // buttons and forms of the generated site really work.
    // ---------------------------------------------------------------
    function cwcPreviewClient() {
        var vs = acquireVsCodeApi();
        var files = {}, entry = '', view = 'page', editing = false, size = 'desktop', codePath = '', pending = null, codeT = null;
        var $ = function (i) { return document.getElementById(i); };
        var frame = $('frame');
        var sizes = { desktop: '100%', tablet: '768px', phone: '390px' };

        function resolve(dir, ref) {
            var parts = (dir + ref).split('/'), out = [];
            for (var i = 0; i < parts.length; i++) {
                if (parts[i] === '..') out.pop();
                else if (parts[i] !== '.' && parts[i] !== '') out.push(parts[i]);
            }
            return out.join('/');
        }
        function htmlPages() { return Object.keys(files).filter(function (p) { return /\.html?$/i.test(p); }); }
        function build(page, forEdit) {
            var html = files[page] || '';
            var dir = page.indexOf('/') > -1 ? page.slice(0, page.lastIndexOf('/') + 1) : '';
            html = html.replace(/<link\b[^>]*>/gi, function (tag) {
                if (!/rel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
                var m = /href\s*=\s*["']([^"']+)["']/i.exec(tag);
                if (!m || /^[a-z]+:|^\/\//i.test(m[1])) return tag;
                var p = resolve(dir, m[1]);
                if (!Object.prototype.hasOwnProperty.call(files, p)) return tag;
                return '<style data-cs-src="' + p + '" data-cs-ref="' + m[1] + '">\n' + files[p] + '\n</style>';
            });
            html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, function (all, attrs, body) {
                var m = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
                if (m) {
                    if (/^[a-z]+:|^\/\//i.test(m[1])) return forEdit ? '' : all;
                    var p = resolve(dir, m[1]);
                    if (!Object.prototype.hasOwnProperty.call(files, p)) return all;
                    if (forEdit) return '<script type="text/plain" data-cs-src="' + p + '" data-cs-ref="' + m[1] + '"><\/script>';
                    return '<script data-cs-src="' + p + '">\n' + files[p].replace(/<\/script/gi, '<\\/script') + '\n<\/script>';
                }
                return forEdit ? '<script type="text/plain" data-cs-inline="1">' + body + '<\/script>' : all;
            });
            return html;
        }
        function paint() {
            var page = entry && files[entry] !== undefined ? entry : (htmlPages()[0] || '');
            entry = page;
            var sel = $('pages');
            sel.innerHTML = '';
            htmlPages().forEach(function (p) { var o = document.createElement('option'); o.value = p; o.textContent = p; if (p === page) o.selected = true; sel.appendChild(o); });
            sel.style.display = htmlPages().length > 1 ? '' : 'none';
            $('empty').style.display = page ? 'none' : 'block';
            frame.style.display = page && view === 'page' ? 'block' : 'none';
            $('code-wrap').style.display = view === 'code' ? 'flex' : 'none';
            $('tab-page').className = view === 'page' ? 'on' : '';
            $('tab-code').className = view === 'code' ? 'on' : '';
            $('fmt').style.display = editing ? 'flex' : 'none';
            $('btn-edit').textContent = editing ? 'Done editing' : 'Edit text';
            $('btn-edit').className = editing ? 'pri' : '';
            ['desktop', 'tablet', 'phone'].forEach(function (s) { $('sz-' + s).className = size === s ? 'on' : ''; });
            frame.style.width = sizes[size];
            if (view === 'page' && page) renderFrame();
            if (view === 'code') paintCode();
        }
        function renderFrame() {
            var y = 0;
            try { y = frame.contentWindow.scrollY || 0; } catch (e) { y = 0; }
            frame.onload = function () {
                var d = frame.contentDocument;
                if (!d) return;
                try { d.documentElement.scrollTop = y; } catch (e) { /* none */ }
                if (editing) d.designMode = 'on';
                d.addEventListener('click', function (ev) {
                    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
                    if (!a) return;
                    var href = a.getAttribute('href') || '';
                    if (href.charAt(0) === '#' || /^(mailto|tel|javascript):/i.test(href)) { if (editing) ev.preventDefault(); return; }
                    ev.preventDefault();
                    if (editing) return;
                    var dir = entry.indexOf('/') > -1 ? entry.slice(0, entry.lastIndexOf('/') + 1) : '';
                    var p = resolve(dir, href.split('#')[0].split('?')[0]);
                    if (Object.prototype.hasOwnProperty.call(files, p)) { entry = p; paint(); }
                });
            };
            frame.srcdoc = build(entry, editing);
        }
        function paintCode() {
            var sel = $('code-files');
            var names = Object.keys(files).sort();
            if (!codePath || files[codePath] === undefined) codePath = entry || names[0] || '';
            sel.innerHTML = '';
            names.forEach(function (p) { var o = document.createElement('option'); o.value = p; o.textContent = p; if (p === codePath) o.selected = true; sel.appendChild(o); });
            $('code').value = files[codePath] || '';
        }
        function grab() {
            var d = frame.contentDocument;
            if (!d || !d.body) return false;
            var clone = d.body.cloneNode(true);
            Array.prototype.forEach.call(clone.querySelectorAll('script[data-cs-src]'), function (s) {
                var n = document.createElement('script');
                n.setAttribute('src', s.getAttribute('data-cs-ref'));
                s.parentNode.replaceChild(n, s);
            });
            Array.prototype.forEach.call(clone.querySelectorAll('script[data-cs-inline]'), function (s) {
                var n = document.createElement('script');
                n.textContent = s.textContent;
                s.parentNode.replaceChild(n, s);
            });
            Array.prototype.forEach.call(clone.querySelectorAll('[contenteditable]'), function (el) { el.removeAttribute('contenteditable'); });
            var inner = clone.innerHTML;
            var orig = files[entry] || '';
            if (!/<body\b[^>]*>[\s\S]*<\/body>/i.test(orig)) return false;
            files[entry] = orig.replace(/(<body\b[^>]*>)[\s\S]*(<\/body>)/i, function (m, a, b) { return a + '\n' + inner + '\n' + b; });
            return true;
        }
        function sendEdited() { vs.postMessage({ command: 'edited', files: files }); }
        function fmt(cmd, val) {
            var d = frame.contentDocument;
            if (!d) return;
            d.execCommand(cmd, false, val || null);
        }
        function block() {
            var d = frame.contentDocument, sel = d && d.getSelection ? d.getSelection() : null;
            if (!sel || !sel.anchorNode) return null;
            var n = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentNode : sel.anchorNode;
            return n && n.closest ? n.closest('li,tr,section,article,.card,[class*="card"],p,h1,h2,h3,h4,h5,h6,button,img,div') : null;
        }

        $('pages').onchange = function () { entry = this.value; paint(); };
        $('tab-page').onclick = function () { view = 'page'; paint(); };
        $('tab-code').onclick = function () { if (editing) finishEdit(); view = 'code'; paint(); };
        ['desktop', 'tablet', 'phone'].forEach(function (s) { $('sz-' + s).onclick = function () { size = s; paint(); }; });
        $('btn-reload').onclick = function () { paint(); };
        function finishEdit() {
            if (grab()) { sendEdited(); $('status').textContent = 'Edits saved to your project.'; }
            else $('status').textContent = 'Could not read the page edits.';
            editing = false;
            if (pending) { files = pending; pending = null; }
            paint();
        }
        $('btn-edit').onclick = function () {
            if (editing) { finishEdit(); return; }
            editing = true; view = 'page';
            $('status').textContent = 'Edit mode: scripts are paused. Click any text and type.';
            paint();
        };
        $('f-bold').onclick = function () { fmt('bold'); };
        $('f-color').oninput = function () { fmt('foreColor', this.value); };
        $('f-undo').onclick = function () { fmt('undo'); };
        $('f-del').onclick = function () { var b = block(); if (b && b.parentNode && b.tagName !== 'BODY') b.parentNode.removeChild(b); };
        $('f-dup').onclick = function () { var b = block(); if (b && b.parentNode) b.parentNode.insertBefore(b.cloneNode(true), b.nextSibling); };
        $('code-files').onchange = function () { codePath = this.value; $('code').value = files[codePath] || ''; };
        $('code').oninput = function () {
            files[codePath] = this.value;
            clearTimeout(codeT);
            codeT = setTimeout(function () { sendEdited(); $('status').textContent = 'Code saved to your project.'; }, 600);
        };
        $('btn-save').onclick = function () {
            if (editing) finishEdit();
            vs.postMessage({ command: 'saveFolder', files: files });
            $('status').textContent = 'Saving files to your folder…';
        };
        window.addEventListener('message', function (e) {
            var m = e.data || {};
            if (m.command === 'files') {
                if (editing) { pending = m.files || {}; $('status').textContent = 'New version waiting. Press Done editing to see it.'; return; }
                files = m.files || {};
                if (m.entry) entry = m.entry;
                if (m.status) $('status').textContent = m.status;
                paint();
            } else if (m.command === 'status') {
                $('status').textContent = m.text || '';
            }
        });
        paint();
        vs.postMessage({ command: 'ready' });
    }

    function cwcPreviewHtml() {
        const css = `
html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;background:var(--vscode-editor-background);color:var(--vscode-foreground);font:13px var(--vscode-font-family,system-ui,sans-serif)}
#bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px;border-bottom:1px solid var(--vscode-panel-border,#444)}
#bar button,#bar select{font:inherit;color:var(--vscode-button-secondaryForeground,var(--vscode-foreground));background:var(--vscode-button-secondaryBackground,transparent);border:1px solid var(--vscode-panel-border,#555);border-radius:999px;padding:4px 12px;cursor:pointer}
#bar button:hover{filter:brightness(1.2)}
#bar button.on,#bar button.pri{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border-color:transparent}
#bar .gap{flex:1}
#fmt{display:none;gap:6px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--vscode-panel-border,#444)}
#fmt button{font:inherit;color:inherit;background:transparent;border:1px solid var(--vscode-panel-border,#555);border-radius:8px;padding:3px 10px;cursor:pointer}
#fmt input{width:30px;height:24px;border:0;background:none;padding:0}
#stage{flex:1;overflow:auto;display:flex;justify-content:center;background:var(--vscode-sideBar-background,#222);min-height:0}
#frame{height:100%;border:0;background:#fff;max-width:100%}
#empty{display:none;margin:auto;opacity:.7}
#code-wrap{display:none;flex-direction:column;flex:1;min-height:0;width:100%}
#code-files{margin:8px 10px}
#code{flex:1;min-height:0;margin:0 10px 10px;resize:none;border:1px solid var(--vscode-panel-border,#555);border-radius:8px;background:var(--vscode-editor-background);color:var(--vscode-editor-foreground);font:12px var(--vscode-editor-font-family,monospace);padding:10px;tab-size:2;white-space:pre}
#status{padding:5px 12px;font-size:11px;opacity:.75;border-top:1px solid var(--vscode-panel-border,#444);min-height:16px}`;
        return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src https:; frame-src about: data: blob:;">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>CodeScale Preview</title><style>${css}</style></head><body>
<div id="bar">
<button id="tab-page" class="on">Preview</button><button id="tab-code">Code</button>
<select id="pages"></select>
<span class="gap"></span>
<button id="sz-desktop" class="on">Desktop</button><button id="sz-tablet">Tablet</button><button id="sz-phone">Phone</button>
<button id="btn-edit">Edit text</button><button id="btn-reload">Reload</button><button id="btn-save" class="pri">Save to folder</button>
</div>
<div id="fmt"><button id="f-bold"><b>B</b></button><input id="f-color" type="color" value="#e11d48" title="Text colour"><button id="f-del">Delete block</button><button id="f-dup">Duplicate block</button><button id="f-undo">Undo</button></div>
<div id="stage"><div id="empty">Nothing to preview yet. Ask CodeScale to build a page.</div><iframe id="frame" sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"></iframe>
<div id="code-wrap"><select id="code-files"></select><textarea id="code" spellcheck="false"></textarea></div></div>
<div id="status">Ready.</div>
<script>(${cwcPreviewClient.toString()})();</script></body></html>`;
    }

    let cwcPrev = null;

    function cwcShowPreview(list, entry, chat, status) {
        const map = {};
        for (const f of (Array.isArray(list) ? list : []).slice(0, 80)) {
            const rel = cwcSafe(f && f.path);
            if (rel) map[rel] = String((f && f.content) || '').slice(0, 400000);
        }
        if (!Object.keys(map).length) return false;
        const first = cwcSafe(entry) && map[cwcSafe(entry)] !== undefined ? cwcSafe(entry) : '';

        const push = () => {
            if (cwcPrev && cwcPrev.ready) cwcPrev.panel.webview.postMessage({ command: 'files', files: cwcPrev.files, entry: cwcPrev.entry, status });
        };

        if (cwcPrev) {
            cwcPrev.files = map;
            cwcPrev.entry = first || cwcPrev.entry;
            cwcPrev.chat = chat;
            try { cwcPrev.panel.reveal(undefined, true); } catch { /* panel closing */ }
            push();
            return true;
        }

        const panel = vscode.window.createWebviewPanel(
            'codescalePreview',
            'CodeScale Preview',
            { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
            { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] }
        );
        cwcPrev = { panel, ready: false, files: map, entry: first, chat };

        panel.onDidDispose(() => {
            const chatRef = cwcPrev && cwcPrev.chat;
            cwcPrev = null;
            try { chatRef && chatRef.post({ command: 'cwcPreviewClosed' }); } catch { /* chat closed */ }
        });

        panel.webview.onDidReceiveMessage(async m => {
            if (!cwcPrev || !m) return;
            if (m.command === 'ready') {
                cwcPrev.ready = true;
                push();
                return;
            }
            if (m.command === 'edited' || m.command === 'saveFolder') {
                const incoming = m.files && typeof m.files === 'object' ? m.files : {};
                for (const key of Object.keys(incoming)) {
                    const rel = cwcSafe(key);
                    if (rel && typeof incoming[key] === 'string') cwcPrev.files[rel] = incoming[key].slice(0, 400000);
                }
                const all = Object.keys(cwcPrev.files).map(p => ({ path: p, content: cwcPrev.files[p] }));
                try { cwcPrev.chat.post({ command: 'cwcPreviewEdited', files: all }); } catch { /* chat closed */ }
                if (m.command === 'saveFolder') {
                    await handleChatMessage({ command: 'cwcWrite', files: all, fromPreview: true }, cwcPrev.chat.panel, cwcPrev.chat.state);
                    if (cwcPrev) cwcPrev.panel.webview.postMessage({ command: 'status', text: 'Files saved to your folder.' });
                }
            }
        });

        panel.webview.html = cwcPreviewHtml();
        return true;
    }

    async function handleChatMessage(message, panel, state) {
        const post = msg => panel.webview.postMessage(msg);

        switch (message.command) {
            case 'cwcProfile': {
                if (!adaptive) { post({ command: 'cwcProfile', md: 'Personalization is not installed (adaptive.js is missing next to extension.js).' }); return; }
                const sub = String(message.action || 'view');
                if (sub === 'reset') adaptive.reset();
                if (sub === 'off') adaptive.setEnabled(false);
                if (sub === 'on') adaptive.setEnabled(true);
                const head = sub === 'reset' ? 'Done. I forgot everything I learned about how you work.\n\n'
                    : sub === 'off' ? 'Learning is OFF. I keep what I know but stop using or updating it.\n\n'
                    : sub === 'on' ? 'Learning is ON.\n\n' : '';
                post({ command: 'cwcProfile', md: head + adaptive.view() });
                return;
            }

            case 'cwcInit': {
                post({
                    command: 'cwcState',
                    data: context.globalState.get(CWC_KEY, null) || null,
                    hasKey: !!(await getApiKey())
                });
                return;
            }

            case 'cwcSave': {
                const data = message.data;
                if (!data || typeof data !== 'object') return;
                if (JSON.stringify(data).length > 3000000) return;
                await context.globalState.update(CWC_KEY, data);
                return;
            }

            case 'cwcDescribeImage': {
                const id = String(message.id || '');
                const reply = payload => post(Object.assign({ command: 'cwcImageDesc', id }, payload));

                try {
                    if (!(await getApiKey())) {
                        reply({ error: 'Add your Groq API key first. Open the Command Palette and run "CodeScale AI: Set Groq API Key".' });
                        return;
                    }

                    const images = (Array.isArray(message.images) ? message.images : [])
                        .filter(item => item && typeof item.dataUrl === 'string'
                            && item.dataUrl.length < 5500000
                            && /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(item.dataUrl))
                        .slice(0, 4);

                    if (!images.length) {
                        reply({ error: 'I could not open that image. Use a PNG, JPG, WEBP or GIF.' });
                        return;
                    }

                    if (!state.cwcImgOk) {
                        const answer = await vscode.window.showWarningMessage(
                            'Chat with CodeScale will send your image to Groq so a vision model can read it. Do not continue if the image shows passwords, API keys, personal information or confidential data.',
                            { modal: true },
                            'I Understand — Continue',
                            'Cancel'
                        );
                        if (answer !== 'I Understand — Continue') {
                            reply({ error: 'Cancelled. Nothing was sent to Groq.' });
                            return;
                        }
                        state.cwcImgOk = true;
                    }

                    const purpose = message.purpose === 'design' ? 'design' : 'general';
                    const descs = [];
                    for (const item of images) descs.push(await describeImage(item, purpose));

                    reply({ descs });
                } catch (error) {
                    reply({ error: errorText(error) });
                }
                return;
            }

            case 'cwcBuild': {
                await cwcBuild(message, post, state);
                return;
            }

            case 'cwcPreview': {
                const ok = cwcShowPreview(message.files, message.entry, { panel, state, post }, message.status);
                if (!ok) post({ command: 'cwcError', id: '', text: 'Nothing to preview yet. Ask me to build a website first.' });
                return;
            }

            case 'cwcRunBackend': {
                try {
                    const root = String(message.root || '') || cwcRootOf(state);
                    const dir = root ? path.join(root, 'backend') : '';
                    if (!dir || !fs.existsSync(path.join(dir, 'package.json'))) {
                        post({ command: 'cwcError', id: '', text: 'No backend folder yet. Press "Save to folder" first, then run it.' });
                        return;
                    }
                    const answer = await vscode.window.showWarningMessage(
                        'Run "npm install" and "npm start" in ' + dir + '? This downloads packages from npm.',
                        { modal: true }, 'Run backend');
                    if (answer !== 'Run backend') return;
                    const term = vscode.window.createTerminal({ name: 'CodeScale backend', cwd: dir });
                    term.show();
                    term.sendText('npm install && npm start');
                    post({ command: 'cwcNotice', text: 'Backend is starting in the terminal. Open http://localhost:3000 when it says it is running.' });
                } catch (error) {
                    post({ command: 'cwcError', id: '', text: errorText(error) });
                }
                return;
            }

            case 'cwcStop': {
                state.cwcRun = null;
                post({ command: 'cwcStopped', id: message.id });
                return;
            }

            case 'cwcPlugList': {
                post({ command: 'cwcPlugs', plugins: pluginStudio ? pluginStudio.listPlugins().slice(0, 40) : [] });
                return;
            }

            case 'cwcPlugToggle': {
                try {
                    if (!pluginStudio) throw new Error('Plugin Studio is not available.');
                    post({ command: 'cwcPlugs', plugins: pluginStudio.setChat(String(message.pid || ''), message.on === true).slice(0, 40) });
                } catch (error) {
                    post({ command: 'cwcNotice', text: 'Could not change the plugin: ' + String((error && error.message) || error).slice(0, 160) });
                }
                return;
            }

            case 'cwcPlugRun': {
                // Runs a Plugin Studio plugin from the chat: "/plugin-id some text key=value".
                const rid = String(message.rid || '');
                try {
                    if (!pluginStudio || !plgMod) throw new Error('Plugin Studio is not available.');
                    const loaded = pluginStudio.loadPlugin(String(message.pid || ''));
                    if (!loaded.ok) throw new Error(loaded.error);
                    const plugin = loaded.plugin;
                    if (!plugin.chat) throw new Error('This plugin is not turned on for chat. Open it in Plugin Studio, tick "Use in Chat with CodeScale" and save.');
                    const values = plgMod.defaultsOf(plugin);
                    let rest = String(message.args || '');
                    const byKey = {};
                    rest = rest.replace(/(^|\s)([A-Za-z_][A-Za-z0-9_]*)=("([^"]*)"|'([^']*)'|(\S+))/g, (m, sp, k, v, d, sq, bare) => {
                        if (plugin.inputs.some(f => f.key === k)) { byKey[k] = d !== undefined ? d : sq !== undefined ? sq : bare; return sp; }
                        return m;
                    }).trim();
                    let used = false;
                    for (const f of plugin.inputs) {
                        let v = byKey[f.key];
                        if (v === undefined && !used && rest && (f.type === 'text' || f.type === 'textarea')) { v = rest; used = true; }
                        if (v === undefined) continue;
                        if (f.type === 'number') values[f.key] = Number.isFinite(Number(v)) && v !== '' ? Number(v) : f.default;
                        else if (f.type === 'checkbox') values[f.key] = /^(1|true|yes|on)$/i.test(String(v));
                        else if (f.type === 'select') values[f.key] = f.options.includes(v) ? v : f.default;
                        else values[f.key] = String(v).slice(0, 20000);
                    }
                    let file = null;
                    let note = '';
                    if (plugin.permissions.includes('readTarget')) {
                        const attach = (!used && rest) ? rest : String(message.attach || '');
                        if (attach) file = { text: attach.slice(0, 200000), name: 'chat-text.txt' };
                        else if (state.target && !state.targetIsFolder) {
                            try {
                                const st = fs.statSync(state.target.fsPath);
                                if (st.size <= 200 * 1024) file = { text: fs.readFileSync(state.target.fsPath, 'utf8'), name: path.basename(state.target.fsPath) };
                                else note = 'The target file is larger than 200 KB.';
                            } catch { note = 'The target file could not be read.'; }
                        } else note = 'This plugin reads a file. Put text after the command, or pick a file as the target.';
                    }
                    const res = plgMod.runCode(plugin.code, values, file);
                    post(Object.assign({ command: 'cwcPlugDone', rid, name: plugin.name, pid: plugin.id, note, usedFile: file && file.name || '' }, res));
                } catch (error) {
                    post({ command: 'cwcPlugDone', rid, ok: false, error: String((error && error.message) || error).slice(0, 300) });
                }
                return;
            }

            case 'cwcPolish':
            case 'cwcFix': {
                // cwcPolish: Prompt Forge rewrite inside the chat. cwcFix: AI spelling fix for one chat message.
                const rid = String(message.rid || '');
                const isFix = message.command === 'cwcFix';
                try {
                    if (!(await getApiKey())) { post({ command: isFix ? 'cwcFixed' : 'cwcPolished', rid, error: 'No Groq key.' }); return; }
                    const text = String(message.text || message.prompt || '').slice(0, isFix ? 4000 : 6000);
                    const prompt = isFix
                        ? 'Fix only the spelling and obvious typos in the message below. Keep wording, meaning, language, code, names, URLs, file paths and line breaks exactly as they are. Return ONLY the corrected message.\n\n' + text
                        : text;
                    const result = await getClient().chat.completions.create({
                        model: MODEL,
                        messages: [{ role: 'user', content: prompt }],
                        temperature: isFix ? 0 : 0.3,
                        max_completion_tokens: isFix ? 1500 : 2000
                    });
                    const out = (result.choices[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
                    post({ command: isFix ? 'cwcFixed' : 'cwcPolished', rid, text: out, error: out ? undefined : 'Empty answer.' });
                } catch (error) {
                    post({ command: isFix ? 'cwcFixed' : 'cwcPolished', rid, error: errorText(error).slice(0, 200) });
                }
                return;
            }

            case 'cwcAsk': {
                const id = String(message.id || '');
                const run = Symbol('cwc');
                state.cwcRun = run;

                try {
                    if (!(await getApiKey())) {
                        post({ command: 'cwcError', id, text: 'Add your Groq API key first. Open the Command Palette and run "CodeScale AI: Set Groq API Key".' });
                        return;
                    }

                    const history = (Array.isArray(message.messages) ? message.messages : [])
                        .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
                        .slice(-24)
                        .map(m => ({ role: m.role, content: m.content.slice(0, 20000) }));

                    if (!history.length || history[history.length - 1].role !== 'user') return;

                    if (adaptive) adaptive.observe({ type: 'message', text: history[history.length - 1].content });

                    const ctx = String(message.ctx || '').slice(0, 14000);
                    const root = cwcRootOf(state);
                    const files = await cwcFileList(root);

                    const scan = await runPhase2({
                        operation: 'scan_secrets',
                        text: history.map(m => m.content).join('\n') + '\n' + ctx
                    });

                    if (scan.count > 0) {
                        const places = scan.findings.slice(0, 5)
                            .map(item => `${item.category} (${item.masked_value})`).join(', ');
                        post({ command: 'cwcError', id, text: `Possible secrets were found: ${places}. Nothing was sent to Groq. Remove them and try again.` });
                        return;
                    }

                    if (!state.cwcOk) {
                        const answer = await vscode.window.showWarningMessage(
                            'Chat with CodeScale will send your messages, your saved memory notes and the file names of your project folder to Groq. Do not continue if they contain passwords, API keys or confidential data.',
                            { modal: true },
                            'I Understand — Continue',
                            'Cancel'
                        );
                        if (answer !== 'I Understand — Continue') {
                            post({ command: 'cwcError', id, text: 'Cancelled. Nothing was sent to Groq.' });
                            return;
                        }
                        state.cwcOk = true;
                    }


                    // Pass extra context (patterns, fe tokens, schema, refPhoto) to system prompt
                    const cwcData = context.globalState.get(CWC_KEY, null) || {};
                    const extraCtx = {
                        patterns: cwcData.patterns || {},
                        fe: cwcData.fe || {},
                        schema: cwcData.schema || [],
                        refPhoto: cwcData.refPhoto || null,
                        persona: String(message.persona || '').slice(0, 700),
                        mods: Array.isArray(message.mods) ? message.mods.map(String).slice(0, 4) : [],
                        plugs: Array.isArray(message.plugs) ? message.plugs.slice(0, 12).map(p => ({ id: String(p && p.id || '').slice(0, 40), name: String(p && p.name || '').slice(0, 60), description: String(p && p.description || '').slice(0, 120) })) : []
                    };

                    // Groq counts input + the answer space you ask for against the per-minute
                    // limit (8000 on the free plan). So the request is always shrunk to fit:
                    // older messages, memory notes and optional prompt parts are cut first,
                    // and the newest message is kept as whole as possible.
                    const TOTAL = 7400;
                    const MIN_OUT = 1500;
                    const guess = list => Math.ceil(list.reduce((n, m) => n + String(m.content).length, 0) / 2.8);
                    const caps = [
                        { ctx: 6000, old: 1500, last: 20000, keep: 24 },
                        { ctx: 2000, old: 500, last: 12000, keep: 8 },
                        { ctx: 600, old: 250, last: 6000, keep: 4 }
                    ];
                    const build = level => {
                        const c = caps[level];
                        const recent = history.slice(-c.keep).map((m, i, arr) => ({
                            role: m.role,
                            content: m.content.slice(0, i === arr.length - 1 ? c.last : c.old)
                        }));
                        recent[recent.length - 1].content += '\n\n[CONTEXT]\n' + ctx.slice(0, c.ctx);
                        return [{ role: 'system', content: cwcSystem(files, Object.assign({}, extraCtx, { level })) }, ...recent];
                    };

                    let level = 0;
                    let chatMessages = build(0);
                    while (guess(chatMessages) > TOTAL - MIN_OUT && level < 2) {
                        level++;
                        chatMessages = build(level);
                    }

                    let maxOut = Math.max(500, Math.min(8000, TOTAL - guess(chatMessages)));
                    let result;

                    for (let attempt = 0; attempt < 4; attempt++) {
                        try {
                            result = await getClient().chat.completions.create(Object.assign({
                                model: MODEL,
                                messages: chatMessages,
                                max_completion_tokens: maxOut
                            }, state.cwcNoReason ? {} : { reasoning_effort: 'low' }));
                            break;
                        } catch (error) {
                            if (/reasoning_effort/i.test(String((error && error.message) || error)) && !state.cwcNoReason) { state.cwcNoReason = true; continue; }
                            const limit = /Limit (\d+), Requested (\d+)/.exec(String((error && error.message) || error));
                            if (!limit || attempt === 3) throw error;
                            const over = Number(limit[2]) - Number(limit[1]) + 200;
                            if (maxOut - over >= 500) {
                                maxOut -= over;
                            } else if (level < 2) {
                                level++;
                                chatMessages = build(level);
                                maxOut = Math.max(500, Math.min(8000, TOTAL - guess(chatMessages)));
                            } else {
                                maxOut = 500;
                            }
                        }
                    }

                    if (state.cwcRun !== run) return; // stopped meanwhile

                    let text = result.choices[0]?.message?.content?.trim();
                    if (!text) throw new Error('Groq returned an empty response.');
                    if (adaptive) {
                        const learned = adaptive.extractReport(text);
                        if (learned.report) adaptive.ingest(learned.report);
                        text = learned.clean || text;
                    }
                    post({ command: 'cwcDone', id, text });
                } catch (error) {
                    if (state.cwcRun === run) post({ command: 'cwcError', id, text: errorText(error) });
                }
                return;
            }

            case 'cwcMemorize': {
                try {
                    if (!(await getApiKey()) || !state.cwcOk) return;
                    const user = String(message.user || '').slice(0, 2000);
                    if (user.length < 25) return;
                    const known = (Array.isArray(message.known) ? message.known : []).slice(-60).join('; ').slice(0, 3000);
                    const result = await getClient().chat.completions.create({
                        model: MODEL,
                        messages: [{
                            role: 'user',
                            content: 'From this exchange extract durable facts worth remembering about the user (name, goals, preferences, tech stack, project decisions). Return ONLY a JSON array of up to 3 short strings, or [] if nothing.\nUser: ' + user + '\nAssistant: ' + String(message.assistant || '').slice(0, 1500) + '\nAlready known: ' + known
                        }],
                        max_completion_tokens: 1000
                    });
                    const raw = result.choices[0]?.message?.content || '';
                    const m = raw.match(/\[[\s\S]*\]/);
                    const facts = m ? JSON.parse(m[0]) : [];
                    post({ command: 'cwcFacts', facts: facts.filter(f => typeof f === 'string' && f.length < 200).slice(0, 3) });
                } catch {
                    // memory is a bonus, never an error
                }
                return;
            }

            case 'cwcWrite': {
                try {
                    let root = cwcRootOf(state);

                    if (!root) {
                        const pick = await vscode.window.showOpenDialog({
                            canSelectFolders: true,
                            canSelectFiles: false,
                            canSelectMany: false,
                            openLabel: 'Create files here'
                        });
                        if (!pick || !pick[0]) { post({ command: 'cwcWritten', cancelled: true }); return; }
                        root = pick[0].fsPath;
                    }

                    const files = (Array.isArray(message.files) ? message.files : [])
                        .slice(0, 60)
                        .map(f => ({ rel: cwcSafe(f && f.path), content: String((f && f.content) || '').slice(0, 400000) }))
                        .filter(f => f.rel);

                    if (!files.length) { post({ command: 'cwcWritten', cancelled: true }); return; }

                    state.cwcRoot = root;
                    const existing = files.filter(f => fs.existsSync(path.join(root, f.rel))).length;
                    const answer = await vscode.window.showWarningMessage(
                        `Create ${files.length} file${files.length === 1 ? '' : 's'} in ${root}?` + (existing ? ` ${existing} existing file${existing === 1 ? ' is' : 's are'} overwritten.` : ''),
                        { modal: true, detail: files.slice(0, 15).map(f => f.rel).join('\n') + (files.length > 15 ? '\n…' : '') },
                        'Create files'
                    );

                    if (answer !== 'Create files') { post({ command: 'cwcWritten', cancelled: true }); return; }

                    const written = [];
                    const failed = [];

                    for (const f of files) {
                        const abs = path.resolve(root, f.rel);
                        if (!abs.startsWith(path.resolve(root) + path.sep)) { failed.push(f.rel); continue; }
                        try {
                            await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(abs)));
                            await vscode.workspace.fs.writeFile(vscode.Uri.file(abs), Buffer.from(f.content, 'utf8'));
                            written.push(f.rel);
                        } catch {
                            failed.push(f.rel);
                        }
                    }

                    post({ command: 'cwcWritten', root, written, failed });
                } catch (error) {
                    post({ command: 'cwcError', id: '', text: errorText(error) });
                }
                return;
            }

            case 'cwcOpen': {
                try {
                    const root = String(message.root || '');
                    const rel = cwcSafe(message.path);
                    if (!root || !rel) return;
                    const abs = path.resolve(root, rel);
                    if (!abs.startsWith(path.resolve(root) + path.sep)) return;
                    await vscode.window.showTextDocument(vscode.Uri.file(abs), { preview: false });
                } catch {
                    // file may have been moved
                }
                return;
            }

            case 'cwcProjectCreated': {
                // Sync workspace: add the new folder as a project entry
                try {
                    const root = String(message.root || '');
                    const projectName = String(message.projectName || path.basename(root) || 'AI Project');
                    if (!root) return;

                    // Load current workspace data
                    const WS_KEY = 'codescale-ai.workspace';
                    let wsData = context.globalState.get(WS_KEY, { P: [], L: [] }) || { P: [], L: [] };
                    if (!wsData.P) wsData.P = [];
                    if (!wsData.L) wsData.L = [];

                    // Check if this root is already a project
                    const existing = wsData.P.find(p => p.folder === root);
                    if (!existing) {
                        // Add as a new project
                        const newProject = {
                            id: Date.now(),
                            name: projectName,
                            desc: 'Created by Chat with CodeScale',
                            instr: '',
                            folder: root,
                            upd: Date.now(),
                            tree: []
                        };
                        wsData.P.push(newProject);
                        await context.globalState.update(WS_KEY, wsData);

                        // Notify webview to refresh workspace
                        post({ command: 'wsData', data: wsData });
                        // Also trigger a tree load for the new project
                        post({ command: 'cwcProjectAdded', projectId: newProject.id, root, projectName });
                    } else {
                        // Already exists — just notify
                        post({ command: 'cwcProjectAdded', projectId: existing.id, root, projectName: existing.name });
                    }
                } catch {
                    // non-critical
                }
                return;
            }
        }
    }

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.openChat', async () => {
            await auth.ready;
            const nonce = crypto.randomBytes(16).toString('base64');

            const panel = vscode.window.createWebviewPanel(
                'codescaleAIChat',
                'CodeScale AI',
                vscode.ViewColumn.Beside,
                {
                    enableScripts: true,
                    localResourceRoots: []
                }
            );
            // CodeScale bunny on the tab. Put icon.png next to extension.js (the extension folder).
            try { panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'icon.png'); } catch { /* tab keeps the default icon */ }

            const state = {
                target: vscode.window.activeTextEditor?.document.uri || null,
                targetIsFolder: false
            };

            panel.onDidDispose(() => {
                ozCleanup(state);
                cxCleanup(state);
                state.cwcRun = null;

                for (const child of state.children || []) {
                    try {
                        child.kill();
                    } catch {
                        // already finished
                    }
                }
            });

            let resolveWebviewReady;
            let webviewReady;
            const resetWebviewReady = () => {
                webviewReady = new Promise(resolve => {
                    resolveWebviewReady = resolve;
                });
            };
            resetWebviewReady();

            panelBridge = {
                waitUntilReady: () => webviewReady,
                openOptimizer: () => panel.webview.postMessage({ command: 'openOptimizer' }),
                panel,
                post: message => panel.webview.postMessage(message),
                setTarget(uri, isFolder, el) {
                    state.target = uri;
                    state.targetIsFolder = isFolder;
                    updateChat();
                    panel.webview.postMessage({ command: 'targetFromExt', uri: el.uri });
                }
            };

            panel.onDidDispose(() => {
                if (panelBridge && panelBridge.panel === panel) panelBridge = null;
            });


            // A target arrives either as a full uri (quick files and folders)
            // or as project folder + relative path (inside a project).
            function uriFromMessage(message) {
                if (message.uri) return vscode.Uri.parse(message.uri);

                if (message.folder && path.isAbsolute(message.folder)) {
                    return vscode.Uri.file(path.join(message.folder, message.path || ''));
                }

                return null;
            }

            const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.idea']);

            // Folder contents as [name, children?] pairs: folders first, capped so a huge
            // project cannot freeze the panel.
            async function readTree(uri, depth = 0, budget = { left: 800 }) {
                if (depth > 6) return [];

                let entries;

                try {
                    entries = await vscode.workspace.fs.readDirectory(uri);
                } catch {
                    return [];
                }

                const isDir = type => !!(type & vscode.FileType.Directory);

                entries.sort((a, b) =>
                    (isDir(b[1]) - isDir(a[1])) || a[0].localeCompare(b[0])
                );

                const out = [];

                for (const [name, type] of entries) {
                    if (budget.left <= 0) break;

                    if (isDir(type)) {
                        if (SKIP_DIRS.has(name)) continue;
                        budget.left--;
                        out.push([name, await readTree(vscode.Uri.joinPath(uri, name), depth + 1, budget)]);
                    } else {
                        budget.left--;
                        out.push([name]);
                    }
                }

                return out;
            }

            async function sendTree(folder, extra) {
                panel.webview.postMessage({
                    command: 'wsTree',
                    folder,
                    tree: await readTree(vscode.Uri.file(folder)),
                    ...(extra || {})
                });
            }

            // ---- bring files and folders from the computer into CodeScale ----

            async function resolveDest(dest) {
                if (!dest || !path.isAbsolute(String(dest.folder || ''))) return null;

                const base = path.resolve(String(dest.folder));
                const full = path.resolve(path.join(base, String(dest.path || '')));

                if (full !== base && !full.startsWith(base + path.sep)) return null;

                let dir = vscode.Uri.file(full);

                try {
                    const st = await vscode.workspace.fs.stat(dir);
                    if (!(st.type & vscode.FileType.Directory)) dir = vscode.Uri.file(path.dirname(full));
                } catch {
                    return null;
                }

                return { base, dir, folder: String(dest.folder) };
            }

            async function copyEntry(src, destDir, counts, depth = 0) {
                if (depth > 12) return;

                const name = path.basename(src.fsPath);
                let info;

                try {
                    info = await vscode.workspace.fs.stat(src);
                } catch {
                    counts.failed++;
                    return;
                }

                const target = vscode.Uri.joinPath(destDir, name);

                if (info.type & vscode.FileType.Directory) {
                    if (SKIP_DIRS.has(name)) {
                        counts.skipped++;
                        return;
                    }

                    await vscode.workspace.fs.createDirectory(target);

                    for (const [child] of await vscode.workspace.fs.readDirectory(src)) {
                        await copyEntry(vscode.Uri.joinPath(src, child), target, counts, depth + 1);
                    }

                    return;
                }

                if (counts.copied >= 2000 || (await exists(target))) {
                    counts.skipped++;
                    return;
                }

                await vscode.workspace.fs.copy(src, target, { overwrite: false });
                counts.copied++;
            }

            function copyNote(counts) {
                return `Added ${counts.copied} file(s) to the project` +
                    (counts.skipped ? `; left ${counts.skipped} that already exist or are not needed` : '') +
                    (counts.failed ? `; ${counts.failed} could not be copied` : '') + '.';
            }

            // Copy real files or folders into a project folder (never overwrites).
            async function copyIntoProject(uris, dest) {
                const d = await resolveDest(dest);
                if (!d) return false;

                const counts = { copied: 0, skipped: 0, failed: 0 };

                for (const src of uris) {
                    if (d.dir.fsPath === src.fsPath || d.dir.fsPath.startsWith(src.fsPath + path.sep)) {
                        counts.skipped++;
                        continue;
                    }

                    try {
                        await copyEntry(src, d.dir, counts);
                    } catch {
                        counts.failed++;
                    }
                }

                await sendTree(d.folder, { note: copyNote(counts) });
                return true;
            }

            function targetName() {
                if (!state.target) return 'No target selected';

                return state.targetIsFolder
                    ? `${fileName(state.target)} (folder)`
                    : fileName(state.target);
            }

            function updateChat() {
                if (
                    state.inspectedUri &&
                    state.target &&
                    state.target.toString() !== state.inspectedUri.toString()
                ) {
                    state.inspectedUri = null;
                }

                panel.webview.postMessage({
                    command: 'state',
                    target: targetName()
                });
            }

            // After Inspect, re-check the file whenever it is saved, so a
            // highlighted tool returns to normal once the problem is fixed.
            let recheckTimer = null;

            const saveListener = vscode.workspace.onDidSaveTextDocument(document => {
                if (
                    !state.inspectedUri ||
                    document.uri.toString() !== state.inspectedUri.toString()
                ) {
                    return;
                }

                clearTimeout(recheckTimer);

                recheckTimer = setTimeout(async () => {
                    try {
                        const { needs, analysis } = await computeNeeds(state.inspectedUri);

                        if (analysis) publishAnalysisDiagnostics(state.inspectedUri, analysis);

                        panel.webview.postMessage({
                            command: 'needs',
                            needs,
                            silent: true
                        });
                    } catch {
                        // Leave the highlights as they were if the re-check fails.
                    }
                }, 600);
            });

            panel.onDidDispose(() => {
                clearTimeout(recheckTimer);
                saveListener.dispose();
            });

            const htmlPath = path.join(
                context.extensionPath,
                'webview',
                'chat.html'
            );

            const attr = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            const renderHtml = () => {
                const freshNonce = crypto.randomBytes(16).toString('base64');
                return fs.readFileSync(htmlPath, 'utf8')
                    .replace(/\{\{NONCE\}\}/g, () => freshNonce)
                    .replace(/\{\{CSP_SOURCE\}\}/g, () => panel.webview.cspSource);
            };

            panel.webview.html = renderHtml();


            panel.webview.onDidReceiveMessage(async message => {
                try {
                    if (adaptive && message && typeof message.command === 'string') adaptive.observe({ type: 'tool', name: message.command });
                    if (message.command === 'chatReady') {
                        if (resolveWebviewReady) {
                            resolveWebviewReady();
                            resolveWebviewReady = null;
                        }
                        return;
                    }
                    if (typeof message.command === 'string' && message.command.startsWith('cwc')) {
                        await handleChatMessage(message, panel, state);
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('sdi')) {
                        if (!sdi) {
                            panel.webview.postMessage({ command: 'sdiError', text: 'System Design could not load: ' + (sdiLoadError ? (sdiLoadError.message || String(sdiLoadError)).split('\n')[0] : 'unknown error') + '. Check that the sdi folder sits next to extension.js, then reload VS Code.' });
                            return;
                        }
                        await sdi.handle(message, {
                            post: msg => panel.webview.postMessage(msg),
                            getRoot: () => (state.target && state.targetIsFolder
                                ? state.target.fsPath
                                : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || null)
                        });
                        return;
                    }

                    if (message.command === 'getSettings') {
                        panel.webview.postMessage({
                            command: 'settings',
                            settings: getSettings()
                        });
                        return;
                    }

                    if (message.command === 'saveSettings') {
                        await saveSettings(message.settings);
                        return;
                    }

                    if (message.command === 'histGet') {
                        panel.webview.postMessage(activityForView());
                        return;
                    }

                    if (message.command === 'histLog') {
                        logFromPanel(message);
                        return;
                    }

                    if (message.command === 'histRestore') {
                        let outcome;

                        try {
                            outcome = await restoreFromHistory(String(message.id || ''));
                        } catch (error) {
                            outcome = { ok: false, message: errorText(error) };
                        }

                        const { folder: restoredFolder, ...reply } = outcome;
                        panel.webview.postMessage({ command: 'histRestored', ...reply });

                        if (outcome.ok && restoredFolder) await sendTree(restoredFolder);

                        panel.webview.postMessage(activityForView());
                        return;
                    }

                    if (message.command === 'histClearAll') {
                        await clearActivity();
                        panel.webview.postMessage({ command: 'histCleared' });
                        panel.webview.postMessage(activityForView());
                        return;
                    }

                    // Prompt Forge: the page sends a ready-made rewrite request; we only run it on the model.
                    if (message.command === 'pfPolish') {
                        try {
                            const result = await getClient().chat.completions.create({
                                model: MODEL,
                                messages: [{ role: 'user', content: String(message.prompt || '').slice(0, 6000) }],
                                temperature: 0.3,
                                max_completion_tokens: 2000
                            });
                            const text = (result.choices[0]?.message?.content || '')
                                .replace(/<think>[\s\S]*?<\/think>/gi, '')
                                .trim();
                            panel.webview.postMessage({ command: 'pfResult', text, error: text ? undefined : 'The AI gave an empty answer.' });
                        } catch (error) {
                            panel.webview.postMessage({ command: 'pfResult', error: errorText(error).slice(0, 200) });
                        }
                        return;
                    }

                    if (message.command === 'inspectCode') {
                        try {
                            if (state.target && state.targetIsFolder) {
                                const { needs, count } = await inspectFolder(state.target);

                                state.inspectedUri = null;

                                panel.webview.postMessage({
                                    command: 'inspectResult',
                                    text: `Checked ${count} Python file(s) in ${fileName(state.target)}. ` +
                                        (needs.length
                                            ? 'The tools that need attention are highlighted.'
                                            : 'Nothing needs attention.')
                                });

                                panel.webview.postMessage({
                                    command: 'needs',
                                    needs,
                                    silent: false
                                });

                                return;
                            }

                            const uri =
                                state.target && !state.targetIsFolder
                                    ? state.target
                                    : vscode.window.activeTextEditor?.document.uri;

                            // Not a Python file: use the built-in checks and point to Optimize with AI.
                            if (uri && uri.scheme === 'file' && !uri.fsPath.toLowerCase().endsWith('.py')) {
                                const otherNeeds = await ozInspectUris([uri]);

                                state.inspectedUri = null;

                                panel.webview.postMessage({
                                    command: 'inspectResult',
                                    text: otherNeeds.length
                                        ? 'Done. Optimize with AI can improve this file.'
                                        : 'Done. Nothing needs attention.'
                                });

                                panel.webview.postMessage({
                                    command: 'needs',
                                    needs: otherNeeds,
                                    silent: false
                                });

                                return;
                            }

                            const data = await analyzeFile(uri);

                            publishAnalysisDiagnostics(uri, data);

                            reportAnalysis(fileName(uri), data);

                            const { needs } = await computeNeeds(uri, data);

                            state.inspectedUri = uri;

                            panel.webview.postMessage({
                                command: 'inspectResult',
                                text: needs.length
                                    ? 'Done. The tools that need attention are highlighted.'
                                    : 'Done. Nothing needs attention.'
                            });

                            panel.webview.postMessage({
                                command: 'needs',
                                needs,
                                silent: false
                            });
                        } catch (error) {
                            output.appendLine(errorText(error));

                            panel.webview.postMessage({
                                command: 'inspectResult',
                                text: 'Error: ' + errorText(error)
                            });
                        }

                        return;
                    }

                    if (typeof message.command === 'string' && /^dc[A-Z]/.test(message.command)) {
                        if (!dataClean) {
                            panel.webview.postMessage({ command: 'dcError', text: 'Clean Data could not load: ' + (dcLoadError ? (dcLoadError.message || String(dcLoadError)).split('\n')[0] : 'unknown error') + '. Check that the dataclean folder sits next to extension.js.' });
                            return;
                        }
                        await dataClean.handle(message, {
                            post: msg => panel.webview.postMessage(msg),
                            getTarget: () => state.target || null,
                            targetIsFolder: () => !!state.targetIsFolder,
                            setTarget: (uri, isFolder) => {
                                state.target = uri;
                                state.targetIsFolder = isFolder;
                                updateChat();
                            }
                        });
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('cx')) {
                        await handleCrossoverMessage(message, panel, state, (uri, isFolder) => {
                            state.target = uri;
                            state.targetIsFolder = isFolder;
                            updateChat();
                        });
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('shd')) {
                        if (!securityShield) {
                            panel.webview.postMessage({ command: 'shdToast', note: 'Security Shield could not start: ' + (shdLoadError ? errorText(shdLoadError) : 'security-shield.js is missing.') });
                            return;
                        }
                        await securityShield.handle(message, {
                            post: msg => panel.webview.postMessage(msg),
                            getTarget: () => state.target || null,
                            targetIsFolder: () => !!state.targetIsFolder
                        });
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('apk')) {
                        if (!apiGateway) {
                            panel.webview.postMessage({ command: 'apkToast', note: 'API Keys could not start: ' + (gwLoadError ? errorText(gwLoadError) : 'api-gateway.js is missing.') });
                            return;
                        }
                        await apiGateway.handle(message, { post: msg => panel.webview.postMessage(msg) });
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('aud')) {
                        if (!apiAuditor) {
                            panel.webview.postMessage({ command: 'audToast', note: 'API Security Auditor could not start: ' + (audLoadError ? errorText(audLoadError) : 'api-auditor.js is missing.') });
                            return;
                        }
                        await apiAuditor.handle(message, {
                            post: msg => panel.webview.postMessage(msg),
                            getTarget: () => state.target || null
                        });
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('aie')) {
                        if (!aiStudio) {
                            panel.webview.postMessage({ command: 'aieToast', note: 'AI Engineering Studio could not start: ' + errorText(aieStartError || aieLoadError || new Error('ai-studio.js is missing.')) });
                            return;
                        }
                        await aiStudio.handle(message, { post: msg => panel.webview.postMessage(msg) });
                        return;
                    }

                    if (typeof message.command === 'string' && /^fix[A-Z]/.test(message.command)) {
                        if (!errorFixer) {
                            panel.webview.postMessage({ command: 'fixError', text: 'Error Solver could not start: ' + (efLoadError ? errorText(efLoadError) : 'error-fixer.js is missing.') });
                            return;
                        }
                        await errorFixer.handle(message, { post: msg => panel.webview.postMessage(msg) });
                        return;
                    }

                    if (typeof message.command === 'string' && /^sk[A-Z]/.test(message.command)) {
                        if (!sketchStudio) {
                            panel.webview.postMessage({ command: 'skToast', note: 'Sketch to Web could not start: ' + (skLoadError ? errorText(skLoadError) : 'sketch-studio.js is missing.') });
                            return;
                        }
                        await sketchStudio.handle(message, {
                            post: msg => panel.webview.postMessage(msg),
                            getTarget: () => state.target || null,
                            targetIsFolder: () => !!state.targetIsFolder
                        });
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('pov')) {
                        if (!petOverlay) { vscode.window.showWarningMessage('Pet in editor could not start: pet-overlay.js is missing.'); return; }
                        await petOverlay.handle(message);
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('pet')) {
                        if (!petStudio) {
                            panel.webview.postMessage({ command: 'petToast', note: 'Pet Studio could not start: ' + (petLoadError ? errorText(petLoadError) : 'pet-studio.js is missing.') });
                            return;
                        }
                        await petStudio.handle(message, { post: msg => panel.webview.postMessage(msg) });
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('plg')) {
                        if (!pluginStudio) {
                            panel.webview.postMessage({ command: 'plgToast', note: 'Plugin Studio could not start: ' + (plgLoadError ? errorText(plgLoadError) : 'plugin-studio.js is missing.') });
                            return;
                        }
                        await pluginStudio.handle(message, {
                            post: msg => panel.webview.postMessage(msg),
                            getTarget: () => state.target || null,
                            targetIsFolder: () => !!state.targetIsFolder
                        });
                        return;
                    }

                    if (typeof message.command === 'string' && message.command.startsWith('optz')) {
                        await handleOptimizeMessage(message, panel, state, (uri, isFolder) => {
                            state.target = uri;
                            state.targetIsFolder = isFolder;
                            updateChat();
                        });
                        return;
                    }

                    if (message.command === 'phase2') {
                        await handlePhase2PanelRequest(
                            message.operation,
                            panel,
                            state
                        );
                        return;
                    }

                    if (message.command === 'runCommand') {
                        await runPanelCommand(message.id, panel, state);
                        return;
                    }

                    if (message.command === 'scanSecretsRun') {
                        await handleSecretsScan(panel, state);
                        return;
                    }

                    if (message.command === 'revealLine') {
                        await handleRevealLine(message, state);
                        return;
                    }

                    if (message.command === 'benchmarkStart') {
                        await handleBenchmarkStart(panel, state);
                        return;
                    }

                    if (message.command === 'benchmarkRun') {
                        await handleBenchmarkRun(message, panel, state);
                        return;
                    }

                    if (message.command === 'testsStart') {
                        await handleTestsStart(panel, state, message);
                        return;
                    }

                    if (message.command === 'testsRun') {
                        await handleTestsRun(message, panel, state);
                        return;
                    }

                    if (message.command === 'worstStart') {
                        await handleWorstStart(panel, state);
                        return;
                    }

                    if (message.command === 'worstRun') {
                        await handleWorstRun(panel, state);
                        return;
                    }

                    if (message.command === 'movieStart') {
                        await handleMovieStart(panel, state);
                        return;
                    }

                    if (message.command === 'movieRun') {
                        await handleMovieRun(message, panel, state);
                        return;
                    }

                    if (message.command === 'setTarget') {
                        const uri = uriFromMessage(message);

                        state.target = message.clear ? null : uri;
                        state.targetIsFolder = !!uri && !message.clear && !!message.isFolder;

                        updateChat();
                        return;
                    }

                    if (message.command === 'pickLoose') {
                        const isFolder = message.kind === 'folder';

                        const picked = await vscode.window.showOpenDialog({
                            canSelectFiles: !isFolder,
                            canSelectFolders: isFolder,
                            canSelectMany: true,
                            openLabel: isFolder ? 'Add folder' : 'Add file'
                        });

                        if (picked?.length && message.dest && await copyIntoProject(picked, message.dest)) {
                            return;
                        }

                        if (picked?.length) {
                            panel.webview.postMessage({
                                command: 'looseAdded',
                                items: picked.map(uri => ({
                                    uri: uri.toString(),
                                    name: fileName(uri),
                                    isF: isFolder
                                }))
                            });
                        }

                        return;
                    }

                    if (message.command === 'openFile') {
                        const uri = uriFromMessage(message);

                        if (uri) {
                            await vscode.window.showTextDocument(
                                await vscode.workspace.openTextDocument(uri),
                                { viewColumn: vscode.ViewColumn.One, preview: false }
                            );
                        }

                        return;
                    }

                    if (message.command === 'wsSave') {
                        await context.globalState.update(WORKSPACE_KEY, message.data || {});
                        quickTree.refresh();
                        return;
                    }

                    if (message.command === 'wsLoad') {
                        panel.webview.postMessage({
                            command: 'wsData',
                            data: context.globalState.get(WORKSPACE_KEY, null)
                        });
                        return;
                    }

                    if (message.command === 'pickProjectFolder') {
                        const picked = await vscode.window.showOpenDialog({
                            canSelectFiles: false,
                            canSelectFolders: true,
                            canSelectMany: false,
                            openLabel: 'Choose project folder'
                        });

                        if (picked?.[0]) {
                            panel.webview.postMessage({
                                command: 'projectFolder',
                                path: picked[0].fsPath
                            });
                        }

                        return;
                    }

                    if (message.command === 'wsTree') {
                        if (path.isAbsolute(message.folder || '')) await sendTree(message.folder);
                        return;
                    }

                    if (['wsCreate', 'wsRename', 'wsDelete'].includes(message.command)) {
                        const folder = message.folder || '';
                        if (!path.isAbsolute(folder)) return;

                        const rel = String(message.path || '');
                        const target = vscode.Uri.file(path.join(folder, rel));
                        const inside = p => p.fsPath.startsWith(path.resolve(folder) + path.sep);
                        const goodName = n =>
                            typeof n === 'string' && n.trim() && !/[\\/]/.test(n) && n !== '..' && n !== '.';
                        const extra = {};
                        const projectName = cleanText(message.project, 120);
                        let logged = null;

                        try {
                            if (message.command === 'wsCreate') {
                                if (!goodName(message.name)) throw new Error('That name is not allowed.');
                                const uri = vscode.Uri.file(path.join(target.fsPath, message.name));
                                if (!inside(uri)) throw new Error('That location is outside the project.');
                                if (await exists(uri)) throw new Error(`${message.name} already exists.`);

                                if (message.isFolder) await vscode.workspace.fs.createDirectory(uri);
                                else await vscode.workspace.fs.writeFile(uri, new Uint8Array());

                                logged = { entry: { kind: message.isFolder ? 'folder' : 'file', action: 'created', name: message.name, project: projectName } };
                            } else {
                                if (!rel || !inside(target)) throw new Error('Choose a file or folder inside the project.');

                                if (message.command === 'wsRename') {
                                    if (!goodName(message.name)) throw new Error('That name is not allowed.');
                                    const dest = vscode.Uri.file(path.join(path.dirname(target.fsPath), message.name));
                                    if (await exists(dest)) throw new Error(`${message.name} already exists.`);
                                    const renamedFolder = !!((await vscode.workspace.fs.stat(target)).type & vscode.FileType.Directory);
                                    await vscode.workspace.fs.rename(target, dest);
                                    logged = { entry: { kind: renamedFolder ? 'folder' : 'file', action: 'renamed', name: message.name, from: path.basename(target.fsPath), project: projectName } };
                                } else {
                                    const deletedFolder = !!((await vscode.workspace.fs.stat(target)).type & vscode.FileType.Directory);
                                    const keptId = await keepCopy(target);
                                    await vscode.workspace.fs.delete(target, { recursive: true, useTrash: true });
                                    extra.deleted = rel;
                                    logged = {
                                        entry: { kind: deletedFolder ? 'folder' : 'file', action: 'deleted', name: path.basename(target.fsPath), project: projectName },
                                        trash: keptId ? { id: keptId, folder, rel } : null
                                    };
                                }
                            }
                        } catch (error) {
                            extra.error = errorText(error);
                        }

                        if (logged && !extra.error) logActivity(logged.entry, logged.trash);

                        await sendTree(folder, extra);
                        return;
                    }

                    if (message.command === 'dropPaths') {
                        const uris = [
                            ...(message.uris || []).map(u => {
                                try { return vscode.Uri.parse(String(u)); } catch { return null; }
                            }),
                            ...(message.paths || []).map(p => vscode.Uri.file(String(p)))
                        ].filter(u => u && u.scheme === 'file');

                        if (message.dest && uris.length && await copyIntoProject(uris, message.dest)) {
                            return;
                        }

                        const items = [];

                        for (const uri of uris) {
                            try {
                                const info = await vscode.workspace.fs.stat(uri);
                                items.push({
                                    uri: uri.toString(),
                                    name: fileName(uri),
                                    isF: !!(info.type & vscode.FileType.Directory)
                                });
                            } catch {
                                // not readable: skip it
                            }
                        }

                        panel.webview.postMessage({ command: 'looseAdded', items });
                        return;
                    }

                    if (message.command === 'dropFiles') {
                        const roots = (Array.isArray(message.roots) ? message.roots : [])
                            .map(r => ({ name: String((r && r.name) || ''), isDir: !!(r && r.isDir) }))
                            .filter(r => r.name);
                        const files = (Array.isArray(message.files) ? message.files : []).slice(0, 400);
                        const dirs = (Array.isArray(message.dirs) ? message.dirs : []).slice(0, 400);

                        const cleanName = n => String(n).replace(/[\\/:*?"<>|\0]/g, '_').trim();
                        const safeParts = rel => {
                            const parts = String(rel).split('/').filter(Boolean);
                            return !parts.length || parts.some(p => p === '..' || p === '.' || /[\\:*?"<>|\0]/.test(p)) ? null : parts;
                        };

                        const d = message.dest ? await resolveDest(message.dest) : null;
                        let baseUri;

                        if (d) {
                            baseUri = d.dir;
                        } else {
                            baseUri = vscode.Uri.joinPath(context.globalStorageUri, 'imports');
                            await vscode.workspace.fs.createDirectory(baseUri);
                        }

                        // Where each dropped item lands (loose items never overwrite an earlier import).
                        const mapped = new Map();

                        for (const r of roots) {
                            let name = cleanName(r.name) || 'dropped';

                            if (!d) {
                                let n = name;
                                let i = 2;
                                while (await exists(vscode.Uri.joinPath(baseUri, n))) n = `${name}-${i++}`;
                                name = n;
                            }

                            mapped.set(r.name, name);
                        }

                        let written = 0;
                        let skipped = 0;

                        for (const rel of dirs) {
                            const parts = safeParts(rel);
                            if (!parts) continue;
                            parts[0] = mapped.get(parts[0]) || parts[0];
                            await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(baseUri, ...parts));
                        }

                        for (const f of files) {
                            const parts = safeParts(f && f.rel);

                            if (!parts) {
                                skipped++;
                                continue;
                            }

                            parts[0] = mapped.get(parts[0]) || parts[0];
                            const target = vscode.Uri.joinPath(baseUri, ...parts);

                            if (d && (await exists(target))) {
                                skipped++;
                                continue;
                            }

                            await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(target.fsPath)));
                            await vscode.workspace.fs.writeFile(target, Buffer.from(String((f && f.b64) || ''), 'base64'));
                            written++;
                        }

                        const note = `Added ${written} file(s)` + (skipped ? `; left ${skipped} that already exist` : '') + '.';

                        if (d) {
                            await sendTree(d.folder, { note });
                        } else {
                            panel.webview.postMessage({
                                command: 'looseAdded',
                                items: roots.map(r => {
                                    const uri = vscode.Uri.joinPath(baseUri, mapped.get(r.name));
                                    return { uri: uri.toString(), name: r.name, isF: r.isDir };
                                })
                            });
                            panel.webview.postMessage({ command: 'dropNote', note });
                        }

                        return;
                    }

                    if (message.command === 'chooseTarget') {
                        const choices = [
                            {
                                label: '$(file-plus) Create a new file',
                                kind: 'newFile'
                            },
                            {
                                label: '$(folder-opened) Select a folder',
                                kind: 'folder'
                            }
                        ];

                        const seen = new Set();

                        for (const document of vscode.workspace.textDocuments) {
                            if (document.uri.scheme !== 'file') continue;

                            const key = document.uri.toString();

                            if (seen.has(key)) continue;

                            seen.add(key);

                            choices.push({
                                label: fileName(document.uri),
                                description: vscode.workspace.asRelativePath(
                                    document.uri
                                ),
                                kind: 'file',
                                uri: document.uri
                            });
                        }

                        for (const folder of vscode.workspace.workspaceFolders || []) {
                            const files = await vscode.workspace.findFiles(
                                new vscode.RelativePattern(folder, '**/*'),
                                '**/{node_modules,.git,.venv}/**',
                                200
                            );

                            for (const uri of files) {
                                const key = uri.toString();

                                if (seen.has(key)) continue;

                                seen.add(key);

                                choices.push({
                                    label: fileName(uri),
                                    description: vscode.workspace.asRelativePath(uri),
                                    kind: 'file',
                                    uri
                                });
                            }
                        }

                        const picked = await vscode.window.showQuickPick(
                            choices,
                            {
                                title: 'Choose CodeScale AI target',
                                placeHolder:
                                    'Select an existing file, create a file, or select a folder'
                            }
                        );

                        if (!picked) return;

                        if (picked.kind === 'newFile') {
                            const saveUri = await vscode.window.showSaveDialog({
                                title: 'Choose the new target file name and location',
                                saveLabel: 'Set target file'
                            });

                            if (!saveUri) return;

                            if (await exists(saveUri)) {
                                const answer =
                                    await vscode.window.showWarningMessage(
                                        `${fileName(saveUri)} already exists. Use it as the target?`,
                                        { modal: true },
                                        'Use Existing File'
                                    );

                                if (answer !== 'Use Existing File') return;
                            } else {
                                await vscode.workspace.fs.writeFile(
                                    saveUri,
                                    Buffer.from('')
                                );
                            }

                            state.target = saveUri;
                            state.targetIsFolder = false;
                        } else if (picked.kind === 'folder') {
                            const folders = await vscode.window.showOpenDialog({
                                title: 'Select target folder',
                                canSelectFiles: false,
                                canSelectFolders: true,
                                canSelectMany: false
                            });

                            if (!folders?.[0]) return;

                            state.target = folders[0];
                            state.targetIsFolder = true;
                        } else {
                            state.target = picked.uri;
                            state.targetIsFolder = false;
                        }

                        updateChat();
                        return;
                    }

                    if (message.command === 'newLooseNamed') {
                        try {
                            const isFolder = message.kind === 'folder';
                            const name = String(message.name || '').trim();

                            if (!name || /[\\/]/.test(name) || name === '.' || name === '..') {
                                throw new Error('That name is not allowed.');
                            }

                            const picked = await vscode.window.showOpenDialog({
                                canSelectFiles: false,
                                canSelectFolders: true,
                                canSelectMany: false,
                                openLabel: 'Create here',
                                title: `Where should "${name}" be created?`,
                                defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri
                            });

                            if (!picked?.[0]) return;

                            const uri = vscode.Uri.file(path.join(picked[0].fsPath, name));

                            if (await exists(uri)) throw new Error(`${name} already exists there.`);

                            if (isFolder) await vscode.workspace.fs.createDirectory(uri);
                            else await vscode.workspace.fs.writeFile(uri, new Uint8Array());

                            panel.webview.postMessage({
                                command: 'looseAdded',
                                items: [{ uri: uri.toString(), name, isF: isFolder }]
                            });
                        } catch (error) {
                            panel.webview.postMessage({ command: 'dropNote', note: errorText(error) });
                        }

                        return;
                    }

                    // ── GitHub panel commands ──────────────────────────
                    if (message.command && message.command.startsWith('gh')) {
                        await handleGitHubMessage(message, panel, state);
                        return;
                    }
                } catch (error) {
                    const messageText = errorText(error);

                    output.appendLine(messageText);

                    vscode.window.showErrorMessage(
                        'CodeScale AI: ' + messageText
                    );
                }
            });

            updateChat();
        })
    );

    // ---------------------------------------------------------------
    // Quick Targets sidebar: accepts files and folders dropped from the
    // file manager (VS Code gives a tree view real paths on drop).
    // ---------------------------------------------------------------

    const WORKSPACE_KEY = 'codescale-ai.workspace';
    let panelBridge = null;

    function readWorkspaceData() {
        return context.globalState.get(WORKSPACE_KEY, null) || {};
    }

    const quickTree = {
        _emitter: new vscode.EventEmitter(),
        dropMimeTypes: ['text/uri-list', 'files'],
        dragMimeTypes: [],
        refresh() { this._emitter.fire(); },
        getTreeItem(el) {
            const item = new vscode.TreeItem(el.name, vscode.TreeItemCollapsibleState.None);
            item.resourceUri = vscode.Uri.parse(el.uri);
            item.iconPath = el.isF ? vscode.ThemeIcon.Folder : vscode.ThemeIcon.File;
            item.contextValue = 'quick';
            item.tooltip = vscode.Uri.parse(el.uri).fsPath;
            item.command = {
                command: 'codescale-ai.setTargetFromTree',
                title: 'Set as Target',
                arguments: [el]
            };
            return item;
        },
        getChildren() {
            return (readWorkspaceData().L || []).filter(item => item.uri);
        },
        async handleDrop(_target, dataTransfer) {
            const uris = [];

            for (const [mime, item] of dataTransfer) {
                if (mime === 'files') {
                    const file = item.asFile();
                    if (file?.uri) uris.push(file.uri);
                } else if (mime === 'text/uri-list') {
                    const text = await item.asString();

                    for (const line of text.split(/\r?\n/)) {
                        if (!line || line.startsWith('#')) continue;
                        try { uris.push(vscode.Uri.parse(line)); } catch { /* skip */ }
                    }
                }
            }

            const items = [];

            for (const uri of uris) {
                if (uri.scheme !== 'file') continue;

                try {
                    const info = await vscode.workspace.fs.stat(uri);
                    items.push({
                        uri: uri.toString(),
                        name: fileName(uri),
                        isF: !!(info.type & vscode.FileType.Directory)
                    });
                } catch {
                    // unreadable: skip
                }
            }

            addQuick(items);
        }
    };

    function addQuick(items) {
        if (!items.length) return;

        if (panelBridge) {
            // The open panel owns the list: it adds the items and saves.
            panelBridge.post({ command: 'looseAdded', items });
            return;
        }

        const data = readWorkspaceData();
        const list = data.L || [];

        for (const item of items) {
            if (list.some(x => x.uri === item.uri)) continue;
            list.push({ ...item, id: list.reduce((m, x) => Math.max(m, x.id || 0), 0) + 1 });
        }

        context.globalState.update(WORKSPACE_KEY, { ...data, L: list });
        quickTree.refresh();
    }

    quickTree.onDidChangeTreeData = quickTree._emitter.event;

    context.subscriptions.push(
        vscode.window.createTreeView('codescale-ai.quickTargets', {
            treeDataProvider: quickTree,
            dragAndDropController: quickTree
        }),
        vscode.commands.registerCommand('codescale-ai.setTargetFromTree', async el => {
            if (!el) return;

            if (!panelBridge) {
                await vscode.commands.executeCommand('codescale-ai.openChat');
                await new Promise(resolve => setTimeout(resolve, 700));
            }

            panelBridge?.setTarget(vscode.Uri.parse(el.uri), !!el.isF, el);
        }),
        vscode.commands.registerCommand('codescale-ai.removeQuick', el => {
            if (!el) return;

            if (panelBridge) {
                panelBridge.post({ command: 'looseRemoved', uri: el.uri });
                return;
            }

            const data = readWorkspaceData();
            context.globalState.update(WORKSPACE_KEY, {
                ...data,
                L: (data.L || []).filter(x => x.uri !== el.uri)
            });
            quickTree.refresh();
        })
    );

    function panelPythonTarget(state) {
        if (state.target) {
            const fp = state.target.fsPath || '';

            return !state.targetIsFolder && fp.toLowerCase().endsWith('.py')
                ? state.target
                : null;
        }

        const active = vscode.window.activeTextEditor?.document.uri;

        if (active?.fsPath?.toLowerCase().endsWith('.py')) return active;

        return null;
    }

    async function saveIfDirty(uri) {
        const doc = vscode.workspace.textDocuments.find(
            item => item.uri.toString() === uri.toString()
        );

        if (doc?.isDirty) {
            return doc.save();
        }

        return true;
    }

    async function handleSecretsScan(panel, state) {
        try {
            const uri = panelPythonTarget(state);

            if (!uri) {
                throw new Error('No Python file selected. Double-tap a .py file to make it the target.');
            }

            if (!(await saveIfDirty(uri))) {
                throw new Error('Save the file before scanning it.');
            }

            state.secretsUri = uri;

            const result = await runPhase2({
                operation: 'scan_secrets_report',
                file: uri.fsPath
            });

            panel.webview.postMessage({ command: 'secretsResult', result });
        } catch (error) {
            panel.webview.postMessage({
                command: 'secretsResult',
                error: errorText(error)
            });
        }
    }

    async function handleRevealLine(message, state) {
        const uri = state.secretsUri;
        const line = Number(message.line);

        if (!uri || !Number.isInteger(line) || line < 1) return;

        const document = await vscode.workspace.openTextDocument(uri);
        const index = Math.min(line, document.lineCount) - 1;
        const range = document.lineAt(index).range;

        await vscode.window.showTextDocument(document, {
            selection: range,
            preserveFocus: false
        });
    }

    // Code Movie: the engine runs one function from the file on small
    // sample data and records every step; the panel replays the recording.
    async function handleMovieStart(panel, state) {
        try {
            const uri = panelPythonTarget(state);

            if (!uri) {
                throw new Error('No Python file selected. Double-tap a .py file to make it the target.');
            }

            if (!(await saveIfDirty(uri))) {
                throw new Error('Save the file before playing the movie.');
            }

            state.movieUri = uri;

            const listing = await runPhase2({
                operation: 'movie_list',
                file: uri.fsPath,
                ui_timeout_ms: 30000
            });

            panel.webview.postMessage({
                command: 'movieReady',
                file: fileName(uri),
                functions: listing.functions || [],
                syntax_error: listing.syntax_error
            });
        } catch (error) {
            panel.webview.postMessage({
                command: 'movieReady',
                error: errorText(error)
            });
        }
    }

    async function handleMovieRun(message, panel, state) {
        try {
            const uri = state.movieUri || panelPythonTarget(state);

            if (!uri) {
                throw new Error('No Python file selected.');
            }

            if (!(await saveIfDirty(uri))) {
                throw new Error('Save the file before playing the movie.');
            }

            const result = await runPhase2({
                operation: 'movie_trace',
                file: uri.fsPath,
                function: String(message.name || ''),
                ui_timeout_ms: 30000
            });

            panel.webview.postMessage({ command: 'movieTrace', result });
        } catch (error) {
            panel.webview.postMessage({
                command: 'movieTrace',
                error: errorText(error)
            });
        }
    }

    async function handleBenchmarkStart(panel, state) {
        try {
            const target = resolveTarget(state);
            const problem = targetProblem(target);

            if (problem) {
                panel.webview.postMessage({ command: 'benchmarkFunctions', error: problem });
                return;
            }

            if (target.kind === 'file') {
                if (!(await saveIfDirty(target.uri))) {
                    panel.webview.postMessage({
                        command: 'benchmarkFunctions',
                        error: 'Save the file before running a benchmark.'
                    });
                    return;
                }
            } else {
                await vscode.workspace.saveAll(false);
            }

            const found = await collectBenchmarkEntries(target);

            state.benchmarkEntries = new Map(found.entries.map(entry => [entry.id, entry]));
            state.benchmarkUri = target.kind === 'file' ? target.uri : null;

            panel.webview.postMessage({
                command: 'benchmarkFunctions',
                file: found.label,
                folder: target.kind === 'folder',
                note: found.note,
                functions: found.entries.map(entry => {
                    const plain = { ...entry };

                    delete plain.uri;

                    return plain;
                })
            });
        } catch (error) {
            panel.webview.postMessage({
                command: 'benchmarkFunctions',
                error: errorText(error)
            });
        }
    }

    async function handleBenchmarkRun(message, panel, state) {
        try {
            const entry = state.benchmarkEntries
                ? state.benchmarkEntries.get(String(message.id || ''))
                : undefined;

            const uri = (entry && entry.uri) || state.benchmarkUri || panelPythonTarget(state);

            if (!uri) {
                throw new Error('No Python file selected.');
            }

            if (!(await saveIfDirty(uri))) {
                throw new Error('Save the file before running a benchmark.');
            }

            const onProgress = (step, sizes) => panel.webview.postMessage({
                command: 'benchmarkProgress',
                step: step + 1,
                sizes
            });

            let summary;

            if (entry) {
                if (!entry.ok) {
                    throw new Error(entry.note || 'That item cannot be timed.');
                }

                summary = await runBenchmarkEntry(
                    { ...entry, scales: message.scales === undefined ? entry.scales : message.scales },
                    onProgress
                );
            } else {
                const kind = ['list', 'number', 'text', 'words', 'dict', 'matrix'].includes(message.kind)
                    ? message.kind
                    : 'auto';

                summary = await runBenchmarkFlow(
                    uri,
                    String(message.name || ''),
                    kind,
                    onProgress,
                    message.scales
                );
            }

            if (entry) summary.entry_id = entry.id;

            if (!summary.failed) {
                recordHistory(vscode, {
                    type: 'benchmark',
                    file: fileName(uri),
                    summary: benchmarkSummaryText(summary),
                    evidence: 'measured'
                });
            }

            panel.webview.postMessage({
                command: 'benchmarkResult',
                summary
            });
        } catch (error) {
            panel.webview.postMessage({
                command: 'benchmarkResult',
                summary: {
                    failed: true,
                    function: String(message.name || 'function'),
                    entry_id: String(message.id || ''),
                    friendly: errorText(error),
                    technical: ''
                }
            });
        }
    }

    // ---------------------------------------------------------------
    // Run Tests and Find Worst-Case Input (chat panel views)
    // ---------------------------------------------------------------

    function projectRootFor(uri) {
        const folder =
            vscode.workspace.getWorkspaceFolder(uri) ||
            vscode.workspace.workspaceFolders?.[0];

        return folder ? folder.uri.fsPath : undefined;
    }

    async function handleTestsStart(panel, state, message) {
        try {
            const target = resolveTarget(state);
            const problem = targetProblem(target);

            if (problem) {
                panel.webview.postMessage({ command: 'testsReady', error: problem });
                return;
            }

            await vscode.workspace.saveAll(false);

            const wholeProject = Boolean(message && message.scope === 'project');
            const hint = projectRootFor(target.uri);
            let discoverPath = target.uri.fsPath;
            let label = fileName(target.uri);

            if (wholeProject) {
                discoverPath = hint || (target.kind === 'folder'
                    ? target.uri.fsPath
                    : path.dirname(target.uri.fsPath));
                label = `${path.basename(discoverPath)} (whole project)`;
            } else if (target.kind === 'folder') {
                label = `${label} (folder)`;
            }

            const found = await runTargets({
                operation: 'tests_discover',
                file: discoverPath,
                root: hint,
                ui_timeout_ms: 90000
            });

            state.testsPlan = {
                root: found.root,
                files: found.files,
                count: found.count,
                pytest: found.pytest,
                file: label
            };
            state.lastFailedIds = [];
            state.canRerunFailed = false;

            panel.webview.postMessage({
                command: 'testsReady',
                file: label,
                scope: wholeProject ? 'project' : '',
                found
            });
        } catch (error) {
            panel.webview.postMessage({
                command: 'testsReady',
                error: errorText(error)
            });
        }
    }

    async function handleTestsRun(message, panel, state) {
        try {
            const plan = state.testsPlan;

            if (!plan || !plan.files.length) {
                throw new Error('Check for tests first.');
            }

            const rerun = message.mode === 'failed' && state.canRerunFailed && state.lastFailedIds.length > 0;
            const total = rerun ? state.lastFailedIds.length : plan.count;

            await vscode.workspace.saveAll(false);

            const result = await runTools({
                operation: 'tests_run',
                root: plan.root,
                files: plan.files,
                nodeids: rerun ? state.lastFailedIds : undefined,
                total,
                timeout_seconds: 100,
                ui_timeout_ms: 130000
            }, event => {
                if (event.event === 'progress') {
                    panel.webview.postMessage({
                        command: 'testsProgress',
                        done: event.done,
                        total: Math.max(event.total || 0, event.done || 0, total)
                    });
                }
            }, state);

            const problems = result.problems || [];

            state.lastFailedIds = result.failed_ids || [];
            state.canRerunFailed = problems.length > 0 && problems.every(item => item.nodeid);

            if (!result.no_tests && !result.timed_out) {
                recordHistory(vscode, {
                    type: 'run_tests',
                    file: plan.file,
                    summary: `${result.passed} passed, ${result.failed + result.errors} failed of ${result.total}`,
                    evidence: 'tested'
                });
            }

            panel.webview.postMessage({
                command: 'testsResult',
                result,
                file: plan.file,
                canRerunFailed: state.canRerunFailed
            });
        } catch (error) {
            panel.webview.postMessage({
                command: 'testsResult',
                error: errorText(error)
            });
        }
    }

    async function handleWorstStart(panel, state) {
        try {
            const uri = panelPythonTarget(state);

            if (!uri) {
                panel.webview.postMessage({
                    command: 'worstReady',
                    error: 'No Python file selected. Double-tap a .py file to make it the target.'
                });
                return;
            }

            if (!(await saveIfDirty(uri))) {
                panel.webview.postMessage({
                    command: 'worstReady',
                    error: 'Save the file before checking it.'
                });
                return;
            }

            state.worstUri = uri;

            const listing = await runTools({
                operation: 'worst_list',
                file: uri.fsPath,
                ui_timeout_ms: 60000
            }, null, state);

            panel.webview.postMessage({
                command: 'worstReady',
                file: fileName(uri),
                listing
            });
        } catch (error) {
            panel.webview.postMessage({
                command: 'worstReady',
                error: errorText(error)
            });
        }
    }

    async function handleWorstRun(panel, state) {
        try {
            const uri = state.worstUri || panelPythonTarget(state);

            if (!uri) {
                throw new Error('No Python file selected.');
            }

            if (!(await saveIfDirty(uri))) {
                throw new Error('Save the file before checking it.');
            }

            const result = await runTools({
                operation: 'worst_run',
                file: uri.fsPath,
                ui_timeout_ms: 300000
            }, event => {
                if (event.event === 'prepare' || event.event === 'plan' || event.event === 'progress') {
                    panel.webview.postMessage({
                        command: 'worstProgress',
                        phase: event.event,
                        done: event.done || 0,
                        total: event.total || 0
                    });
                }
            }, state);

            if (!result.load_error) {
                const count = (result.findings || []).length;

                recordHistory(vscode, {
                    type: 'worst_case',
                    file: fileName(uri),
                    summary: count
                        ? `${count} problem(s) found in ${result.functions_checked} function(s)`
                        : `No problems found in ${result.inputs_tried} input(s)`,
                    evidence: 'measured'
                });
            }

            panel.webview.postMessage({
                command: 'worstResult',
                result
            });
        } catch (error) {
            panel.webview.postMessage({
                command: 'worstResult',
                error: errorText(error)
            });
        }
    }

    async function handlePhase2PanelRequest(operation, panel, state) {
        const labels = {
            suggest_tests: 'Suggest Tests',
            recommend_dsa: 'Suggest Data Structures',
            benchmark: 'Benchmark Function',
            analyze: 'Analyze Complexity'
        };

        const label = labels[operation] || operation;

        try {
            if (operation === 'suggest_tests') {
                const target = resolveTarget(state);
                const problem = targetProblem(target);

                if (problem) {
                    panel.webview.postMessage({ command: 'phase2Result', label, text: problem });
                    return;
                }

                if (target.kind === 'file') {
                    if (!(await saveIfDirty(target.uri))) {
                        panel.webview.postMessage({
                            command: 'phase2Result',
                            label,
                            text: 'Save the file before running analysis.'
                        });
                        return;
                    }
                } else {
                    await vscode.workspace.saveAll(false);
                }

                const suggestions = await suggestTestsForTarget(target);

                recordHistory(vscode, {
                    type: 'suggest_tests',
                    file: fileName(target.uri),
                    summary: `${countSuggestions(suggestions)} suggestion(s)`,
                    evidence: 'static'
                });

                panel.webview.postMessage({
                    command: 'phase2Result',
                    label,
                    text: formatSuggestTests(suggestions),
                    result: suggestions
                });
                return;
            }

            const uri = panelPythonTarget(state);

            if (!uri) {
                panel.webview.postMessage({
                    command: 'phase2Result',
                    label,
                    text: 'No Python file selected. Double-tap a .py file to make it the target.'
                });
                return;
            }

            const doc = vscode.workspace.textDocuments.find(
                d => d.uri.toString() === uri.toString()
            );

            if (doc?.isDirty) {
                const saved = await doc.save();

                if (!saved) {
                    panel.webview.postMessage({
                        command: 'phase2Result',
                        label,
                        text: 'Save the file before running analysis.'
                    });
                    return;
                }
            }

            if (operation === 'benchmark') {
                const functionName = await vscode.window.showInputBox({
                    title: 'Benchmark Python Function',
                    prompt: 'Enter the exact function name to benchmark',
                    placeHolder: 'function_name',
                    ignoreFocusOut: true
                });

                if (!functionName?.trim()) {
                    panel.webview.postMessage({
                        command: 'phase2Result',
                        label,
                        text: 'Cancelled — no function name entered.'
                    });
                    return;
                }

                const result = await runPhase2({
                    operation: 'benchmark',
                    file: uri.fsPath,
                    function: functionName.trim()
                });

                recordHistory(vscode, {
                    type: 'benchmark',
                    file: fileName(uri),
                    summary: benchmarkSummary(functionName.trim(), result),
                    evidence: 'measured'
                });

                panel.webview.postMessage({
                    command: 'phase2Result',
                    label,
                    text: formatBenchmark(result)
                });
                return;
            }

            if (operation === 'analyze') {
                const data = await analyzeFile(uri);

                publishAnalysisDiagnostics(uri, data);

                recordHistory(vscode, {
                    type: 'analyze',
                    file: fileName(uri),
                    summary: `${countFindings(data)} finding(s) in ${(data.functions || []).length} function(s)`,
                    evidence: 'static'
                });

                panel.webview.postMessage({
                    command: 'phase2Result',
                    label,
                    text: formatAnalyze(data),
                    result: data
                });
                return;
            }

            const result = await runPhase2({
                operation,
                file: uri.fsPath
            });

            const text = operation === 'suggest_tests'
                ? formatSuggestTests(result)
                : formatRecommendDSA(result);

            recordHistory(vscode, {
                type: operation === 'suggest_tests' ? 'suggest_tests' : 'suggest_dsa',
                file: fileName(uri),
                summary: operation === 'suggest_tests'
                    ? `${(result.suggestions || []).length} suggestion(s)`
                    : `${(result.recommendations || []).length} recommendation(s)`,
                evidence: 'static'
            });

            panel.webview.postMessage({
                command: 'phase2Result',
                label,
                text,
                result: operation === 'suggest_tests' || operation === 'recommend_dsa'
                    ? result
                    : undefined
            });
        } catch (error) {
            panel.webview.postMessage({
                command: 'phase2Result',
                label,
                text: 'Error: ' + errorText(error)
            });
        }
    }

    async function focusPythonEditor(state) {
        const isPython = uri =>
            uri.scheme === 'file' && uri.fsPath.toLowerCase().endsWith('.py');

        const wanted =
            state.target && !state.targetIsFolder && isPython(state.target)
                ? state.target
                : null;

        const visible = vscode.window.visibleTextEditors;

        const editor =
            visible.find(item =>
                wanted && item.document.uri.toString() === wanted.toString()
            ) ||
            visible.find(item => isPython(item.document.uri));

        if (editor) {
            await vscode.window.showTextDocument(editor.document, {
                viewColumn: editor.viewColumn,
                preserveFocus: false
            });
            return true;
        }

        if (wanted) {
            await vscode.window.showTextDocument(wanted, {
                viewColumn: vscode.ViewColumn.One
            });
            return true;
        }

        return false;
    }

    // ---------------------------------------------------------------
    // Find Crossover
    //
    // Races two or more Python functions on growing inputs and shows where
    // the winner changes. The Python side only measures (one function, one
    // size per request). The sweep, the narrowing and every judgement live
    // in crossover-core.js, the same file the panel uses. Nothing is changed
    // in the user's files unless they press "My file" or "New file" and
    // confirm.
    // ---------------------------------------------------------------

    const CX_MAX_N = 32768;
    const CX_BUDGET_MS = 60000;
    const CX_CALL_LIMIT_MS = 30000;
    const CX_STOP_WORDS = new Set(['get', 'set', 'the', 'and', 'for', 'with', 'from', 'run', 'new', 'old', 'list', 'array', 'arr', 'test', 'make', 'find', 'check', 'calc']);

    const CX_PY_SCAN = String.raw`
import sys, json, ast
req = json.loads(sys.stdin.read())
res = []
for f in req["files"]:
    item = {"id": f["id"], "rel": f["rel"], "lines": 0, "funcs": []}
    try:
        src = open(f["path"], encoding="utf-8", errors="replace").read()
        item["lines"] = src.count("\n") + 1
        tree = ast.parse(src)
        for node in tree.body:
            if not isinstance(node, ast.FunctionDef) or node.name.startswith("__"):
                continue
            a = node.args
            pos = list(a.posonlyargs) + list(a.args)
            required = len(pos) - len(a.defaults)
            if required < 1 or any(d is None for d in a.kw_defaults):
                continue
            ann = []
            for p in pos[:required]:
                try:
                    ann.append(ast.unparse(p.annotation) if p.annotation is not None else "")
                except Exception:
                    ann.append("")
            rec = any(isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == node.name for n in ast.walk(node))
            doc = (ast.get_docstring(node) or "").strip().split("\n")[0][:80]
            item["funcs"].append({"name": node.name, "line": node.lineno, "end": getattr(node, "end_lineno", node.lineno),
                                  "params": [p.arg for p in pos[:required]], "ann": ann, "doc": doc, "rec": rec})
    except SyntaxError as e:
        item["error"] = "syntax error on line %s" % e.lineno
    except Exception as e:
        item["error"] = str(e)[:80]
    res.append(item)
sys.stdout.write(json.dumps({"files": res}))
`;

    const CX_PY_HOST = String.raw`
import sys, os, json, time, math, gc, random, hashlib, inspect, tracemalloc, importlib.util
sys.setrecursionlimit(30000)
REAL = sys.stdout
sys.stdout = open(os.devnull, "w")
def out(o):
    REAL.write(json.dumps(o) + "\n")
    REAL.flush()
FN = {}
META = {}
INTS = ("n", "num", "count", "size", "length", "limit", "k", "number", "steps", "depth", "m", "terms", "upto", "times")
STRS = ("s", "text", "string", "word", "sentence", "line", "st", "txt", "phrase")
DICTS = ("d", "dic", "dict", "dictionary", "mapping", "data")
VALS = ("target", "key", "needle", "item", "value", "val", "x", "elem", "element")
def kind_of(name, ann):
    a = (ann or "").lower().replace(" ", "")
    ln = name.lower()
    if "str" in a and "list" not in a:
        return "str"
    if "dict" in a:
        return "dict"
    if a in ("int", "float"):
        return "int"
    if a.startswith(("list", "set", "tuple", "sequence", "iterable")):
        return "list"
    if ln in INTS:
        return "int"
    if ln in STRS:
        return "str"
    if ln in DICTS:
        return "dict"
    if ln in VALS:
        return "val"
    return "list"
def make(meta, n):
    rnd = random.Random(n * 7919 + 13)
    args = []
    first = None
    for kd in meta["kinds"]:
        if kd == "int":
            args.append(n)
        elif kd == "str":
            args.append("".join(rnd.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(n)))
        elif kd == "dict":
            args.append({i: i for i in range(n)})
        elif kd == "val":
            args.append(None)
        else:
            if meta["dupes"]:
                a = list(range(n))
                rnd.shuffle(a)
            else:
                a = [rnd.randrange(n * 10 + 1) for _ in range(n)]
            if meta["binary"]:
                a.sort()
            args.append(a)
            if first is None:
                first = a
    for i, kd in enumerate(meta["kinds"]):
        if kd == "val":
            args[i] = first[(2 * len(first)) // 3] if first else n
    return args
def clone(args):
    r = []
    for a in args:
        if isinstance(a, list):
            r.append(a[:])
        elif isinstance(a, dict):
            r.append(dict(a))
        else:
            r.append(a)
    return r
def digest(res, args, idx):
    v = args[idx] if res is None else res
    if hasattr(v, "__next__"):
        v = list(v)
    try:
        s = repr(v)
    except Exception:
        s = str(type(v))
    return hashlib.md5(s[:300000].encode("utf-8", "ignore")).hexdigest()[:10]
def measure(key, n):
    fn = FN[key]
    meta = META[key]
    try:
        base = make(meta, n)
        a = clone(base)
        t0 = time.perf_counter()
        res = fn(*a)
        first = time.perf_counter() - t0
        dg = digest(res, a, meta["sizeIdx"])
        d = max(first, 5e-6)
        single = d > 0.08
        times = []
        if single:
            times = [d]
        else:
            num = max(1, min(4000, int(math.ceil(0.005 / d))))
            num = min(num, max(1, 600000 // max(n, 1)))
            gc.collect()
            for _ in range(5):
                cp = [clone(base) for _ in range(num)]
                t1 = time.perf_counter()
                for c in cp:
                    fn(*c)
                times.append((time.perf_counter() - t1) / num)
        times.sort()
        mem = None
        if first < 0.05:
            tracemalloc.start()
            fn(*clone(base))
            mem = tracemalloc.get_traced_memory()[1]
            tracemalloc.stop()
        return {"ok": True, "n": n, "t_med": times[len(times) // 2], "t_min": times[0], "t_max": times[-1],
                "mem": mem or None, "digest": dg, "single": single, "samples": len(times)}
    except BaseException as e:
        try:
            tracemalloc.stop()
        except Exception:
            pass
        return {"ok": False, "n": n, "err": (type(e).__name__ + ": " + str(e))[:120]}
def load(picks):
    mods = {}
    metas = {}
    for i, p in enumerate(picks):
        path = p["path"]
        if path not in mods:
            d = os.path.dirname(path)
            if d not in sys.path:
                sys.path.insert(0, d)
            spec = importlib.util.spec_from_file_location("cx_mod_%d" % i, path)
            mod = importlib.util.module_from_spec(spec)
            sys.modules["cx_mod_%d" % i] = mod
            spec.loader.exec_module(mod)
            mods[path] = mod
        fn = getattr(mods[path], p["name"])
        sig = inspect.signature(fn)
        req = [q for q in sig.parameters.values() if q.default is inspect._empty and q.kind in (q.POSITIONAL_ONLY, q.POSITIONAL_OR_KEYWORD)]
        kinds = []
        for q in req:
            an = q.annotation
            an = "" if an is inspect._empty else (an if isinstance(an, str) else getattr(an, "__name__", str(an)))
            kinds.append(kind_of(q.name, an))
        size_idx = None
        for j, kd in enumerate(kinds):
            if kd in ("list", "str", "dict", "int"):
                size_idx = j
                break
        if size_idx is None:
            raise ValueError(p["name"] + " needs a list, text, dict or number input")
        nm = p["name"].lower()
        FN[p["key"]] = fn
        META[p["key"]] = {"kinds": kinds, "sizeIdx": size_idx,
                          "dupes": any(w in nm for w in ("dupe", "duplicate", "unique", "distinct")),
                          "binary": ("binary" in nm or "bisect" in nm)}
        metas[p["key"]] = {"kind": "func", "name": p["name"], "label": p["name"], "params": [{"name": q.name} for q in req],
                           "sizeParam": req[size_idx].name, "sizeKind": "int_n" if kinds[size_idx] == "int" else "len"}
    return metas
for line in sys.stdin:
    try:
        req = json.loads(line)
    except Exception:
        continue
    c = req.get("cmd")
    if c == "load":
        try:
            out({"id": req["id"], "ok": True, "metas": load(req["picks"])})
        except BaseException as e:
            out({"id": req["id"], "ok": False, "error": (type(e).__name__ + ": " + str(e))[:200]})
    elif c == "measure":
        out({"id": req["id"], "p": measure(req["key"], int(req["n"]))})
    elif c == "quit":
        break
`;

    function cxState(state) {
        if (!state.cx) state.cx = { files: [], rivals: new Map(), lastRun: null, host: null, cancel: false, running: false, tmp: null, root: null, aiAbort: null };
        return state.cx;
    }

    function cxCleanup(state) {
        const cx = state.cx;
        if (!cx) return;
        cx.cancel = true;
        try { cx.aiAbort && cx.aiAbort.abort(); } catch { /* ignore */ }
        try { cx.host && cx.host.kill(); } catch { /* ignore */ }
        if (cx.tmp) {
            try { fs.rmSync(cx.tmp, { recursive: true, force: true }); } catch { /* ignore */ }
            cx.tmp = null;
        }
    }

    function cxTmp(cx) {
        if (!cx.tmp) {
            cx.tmp = path.join(os.tmpdir(), 'codescale-crossover-' + crypto.randomBytes(6).toString('hex'));
            fs.mkdirSync(cx.tmp, { recursive: true });
        }
        return cx.tmp;
    }

    // One-shot Python helper: sends JSON on stdin, expects JSON on stdout.
    function cxPyOnce(code, input, cwd) {
        const engine = enginePython();
        return new Promise((resolve, reject) => {
            const child = cp.spawn(engine.command, [...engine.args, '-c', code], { cwd, windowsHide: true });
            let out = '';
            let err = '';
            const timer = setTimeout(() => { child.kill(); reject(new Error('Reading the files took too long.')); }, 30000);
            child.stdout.setEncoding('utf8');
            child.stderr.setEncoding('utf8');
            child.stdout.on('data', c => { out += c; });
            child.stderr.on('data', c => { err = (err + c).slice(-3000); });
            child.on('error', e => { clearTimeout(timer); reject(new Error('Could not start Python: ' + e.message)); });
            child.on('close', () => {
                clearTimeout(timer);
                try { resolve(JSON.parse(out)); } catch { reject(new Error((err.trim().split('\n').pop()) || 'Python did not answer.')); }
            });
            child.stdin.end(JSON.stringify(input));
        });
    }

    // Long-lived Python process that measures one function at one size per request.
    function cxStartHost(cwd) {
        const engine = enginePython();
        const child = cp.spawn(engine.command, [...engine.args, '-u', '-c', CX_PY_HOST], { cwd, windowsHide: true });
        const pending = new Map();
        let nextId = 1;
        let buf = '';
        let errText = '';
        let dead = false;

        const failAll = why => {
            dead = true;
            pending.forEach(w => w.reject(new Error(why)));
            pending.clear();
        };

        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            buf += chunk;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i);
                buf = buf.slice(i + 1);
                let msg;
                try { msg = JSON.parse(line); } catch { continue; }
                const w = pending.get(msg.id);
                if (w) { pending.delete(msg.id); w.resolve(msg); }
            }
        });
        child.stderr.on('data', c => { errText = (errText + c).slice(-4000); });
        child.on('error', e => failAll('Could not start Python: ' + e.message));
        child.on('close', () => failAll(errText.trim().split('\n').pop() || 'The race stopped.'));

        return {
            call(cmd, limitMs) {
                return new Promise((resolve, reject) => {
                    if (dead) { reject(new Error('The race stopped.')); return; }
                    const id = nextId++;
                    const timer = limitMs ? setTimeout(() => {
                        pending.delete(id);
                        try { child.kill(); } catch { /* ignore */ }
                        reject(new Error('timeout'));
                    }, limitMs) : null;
                    pending.set(id, {
                        resolve: m => { if (timer) clearTimeout(timer); resolve(m); },
                        reject: e => { if (timer) clearTimeout(timer); reject(e); }
                    });
                    child.stdin.write(JSON.stringify({ ...cmd, id }) + '\n');
                });
            },
            kill() { try { child.kill(); } catch { /* ignore */ } }
        };
    }

    function cxTokens(name) {
        return String(name).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split('_').filter(t => t.length >= 3 && !CX_STOP_WORDS.has(t));
    }

    // Functions that probably do the same job: same word in the name and the same number of inputs.
    function cxGroups(files) {
        const all = [];
        files.forEach(f => f.funcs.forEach(x => all.push({ id: x.id, name: x.name, arity: x.params.length, tokens: Array.from(new Set(cxTokens(x.name))) })));
        const byToken = new Map();
        all.forEach(x => x.tokens.forEach(t => { if (!byToken.has(t)) byToken.set(t, []); byToken.get(t).push(x); }));
        const tokens = Array.from(byToken.keys()).filter(t => byToken.get(t).length >= 2)
            .sort((a, b) => byToken.get(b).length - byToken.get(a).length || b.length - a.length);
        const used = new Set();
        const groups = [];
        for (const t of tokens) {
            const free = byToken.get(t).filter(x => !used.has(x.id));
            const arities = new Map();
            free.forEach(x => arities.set(x.arity, (arities.get(x.arity) || []).concat(x)));
            const best = Array.from(arities.values()).sort((a, b) => b.length - a.length)[0];
            if (!best || best.length < 2) continue;
            best.forEach(x => used.add(x.id));
            groups.push({ label: t + ' (' + best.length + ' versions)', ids: best.map(x => x.id) });
        }
        return groups;
    }

    function cxLookup(cx, id) {
        if (String(id).startsWith('ai:')) {
            const r = cx.rivals.get(id);
            return r && r.verified ? { id, name: r.name, path: r.path, rel: 'AI rival', tmp: true, code: r.code, line: 1 } : null;
        }
        for (const f of cx.files) {
            const fn = f.funcs.find(x => x.id === id);
            if (fn) return { id, name: fn.name, path: f.uri.fsPath, rel: f.rel, line: fn.line, end: fn.end, file: f };
        }
        return null;
    }

    async function cxScan(message, panel, state, setTarget) {
        const cx = cxState(state);
        const post = m => panel.webview.postMessage(m);

        try {
            if (message.pick) {
                const folder = message.pick === 'folder';
                const picked = await vscode.window.showOpenDialog({
                    canSelectFiles: !folder, canSelectFolders: folder, canSelectMany: false,
                    openLabel: folder ? 'Choose folder' : 'Choose file',
                    filters: folder ? undefined : { Python: ['py'] }
                });
                if (picked && picked[0]) setTarget(picked[0], folder);
            }

            let uri = state.target;
            let isFolder = !!state.targetIsFolder;

            if (!uri) {
                const active = vscode.window.activeTextEditor?.document.uri;
                if (active && active.scheme === 'file') { uri = active; isFolder = false; }
            }

            const hasKey = !!(await getApiKey());

            if (!uri) { post({ command: 'cxScanned', target: null, files: [], groups: [], hasKey }); return; }
            if (uri.scheme !== 'file') throw new Error('Save the file first, then try again.');

            if (!isFolder) {
                if (!uri.fsPath.toLowerCase().endsWith('.py')) {
                    post({ command: 'cxScanned', target: { name: fileName(uri), kind: 'file' }, files: [], groups: [], hasKey, error: 'This is not a Python file. Pick a .py file or a folder.' });
                    return;
                }
                await saveIfDirty(uri);
            }

            const found = await ozCollect(uri, isFolder);
            const pyFiles = found.files.filter(f => f.uri.fsPath.toLowerCase().endsWith('.py'));
            cx.root = isFolder ? uri.fsPath : path.dirname(uri.fsPath);

            let scanned = { files: [] };
            if (pyFiles.length) {
                scanned = await cxPyOnce(CX_PY_SCAN, { files: pyFiles.map((f, i) => ({ id: 'f' + i, path: f.uri.fsPath, rel: f.rel })) }, cx.root);
            }

            cx.files = [];
            const files = [];
            scanned.files.forEach((s, i) => {
                s.funcs.forEach(x => { x.id = s.id + ':' + x.name; });
                cx.files.push({ id: s.id, uri: pyFiles[i].uri, rel: s.rel, funcs: s.funcs });
                files.push({
                    id: s.id, rel: s.rel, lines: s.lines, error: s.error || '',
                    funcs: s.funcs.map(x => ({ id: x.id, name: x.name, line: x.line, params: x.params.join(', '), rec: x.rec, doc: x.doc }))
                });
            });

            let kind = 'file';
            if (isFolder) {
                kind = 'folder';
                for (const marker of ['pyproject.toml', 'requirements.txt', '.git', 'setup.py', 'package.json']) {
                    if (await exists(vscode.Uri.joinPath(uri, marker))) { kind = 'project'; break; }
                }
            }

            post({
                command: 'cxScanned',
                target: { name: fileName(uri), kind },
                files,
                groups: cxGroups(cx.files),
                hasKey
            });
        } catch (error) {
            post({ command: 'cxScanned', target: null, files: [], groups: [], hasKey: false, error: errorText(error) });
        }
    }

    async function cxRun(message, panel, state) {
        const cx = cxState(state);
        const post = m => panel.webview.postMessage(m);
        if (cx.running) return;

        if (!CXCore) { post({ command: 'cxError', text: 'The crossover engine file (crossover-core.js) is missing.' }); return; }

        const ids = (Array.isArray(message.picks) ? message.picks : []).slice(0, 6);
        const defs = ids.map(id => cxLookup(cx, id));
        if (defs.length < 2 || defs.some(d => !d)) { post({ command: 'cxError', text: 'Pick at least 2 functions, then try again.' }); return; }

        cx.running = true;
        cx.cancel = false;
        const t0 = Date.now();

        try {
            for (const d of defs) { if (!d.tmp) await saveIfDirty(vscode.Uri.file(d.path)); }

            const keys = defs.map((d, i) => 'a' + i);
            const labels = {};
            keys.forEach((k, i) => {
                const dupe = defs.filter(d => d.name === defs[i].name).length > 1;
                labels[k] = dupe ? defs[i].name + ' (' + path.basename(defs[i].path) + ')' : defs[i].name;
            });

            cx.host = cxStartHost(cx.root || path.dirname(defs[0].path));
            const loaded = await cx.host.call({ cmd: 'load', picks: defs.map((d, i) => ({ key: keys[i], path: d.path, name: d.name })) }, 20000);
            if (!loaded.ok) throw new Error(loaded.error || 'Could not load the code.');

            const metas = loaded.metas;
            cx.lastRun = { keys, defs: {} };
            keys.forEach((k, i) => { cx.lastRun.defs[k] = defs[i]; });

            const K = CXCore;
            const pts = {};
            const retired = [];
            keys.forEach(k => { pts[k] = []; });
            let act = keys.slice();
            let forced = false;

            post({ command: 'cxStarted', keys, labels, metas, dist: 'random', maxN: CX_MAX_N });

            const go = async (k, n, phase) => {
                let reply;
                try {
                    reply = await cx.host.call({ cmd: 'measure', key: k, n }, CX_CALL_LIMIT_MS);
                } catch (error) {
                    if (cx.cancel) return null;
                    if (error.message === 'timeout') {
                        forced = true;
                        retired.push({ key: k, n, why: 'ran too long and was stopped' });
                        act = [];
                        return null;
                    }
                    throw error;
                }
                const p = reply.p;
                if (!p || !p.ok) {
                    act = act.filter(x => x !== k);
                    retired.push({ key: k, n, why: 'crashed: ' + ((p && p.err) || 'unknown error') });
                    return null;
                }
                p.phase = phase;
                pts[k].push(p);
                post({ command: 'cxPoint', key: k, p });
                return p;
            };

            let since = -1;
            for (let n = 4; n <= CX_MAX_N && !cx.cancel && !forced; n *= 2) {
                if (Date.now() - t0 > CX_BUDGET_MS) break;
                post({ command: 'cxProgress', pct: Math.min(85, 5 + Math.log2(n) * 5.5), msg: 'Racing with ' + K.fmtN(n) + ' items' });
                for (const k of act.slice()) {
                    // Do not start a call that would probably take forever (for example a function that doubles its work every step).
                    const own = pts[k];
                    if (own.length >= 2) {
                        const last = own[own.length - 1];
                        const prev = own[own.length - 2];
                        const guess = last.t_med * Math.max(1, last.t_med / prev.t_med);
                        if (guess > 3) {
                            act = act.filter(x => x !== k);
                            retired.push({ key: k, n, why: 'would be too slow (about ' + K.fmtT(guess) + ' per call)' });
                            continue;
                        }
                    }
                    const r = await go(k, n, 'sweep');
                    if (r && r.t_med > 0.25) {
                        act = act.filter(x => x !== k);
                        retired.push({ key: k, n, why: 'too slow (' + K.fmtT(r.t_med) + ' per call)' });
                    }
                }
                if (act.length < 2) break;
                if (K.brackets(keys, pts).length || since >= 0) since++;
                if (since >= 3) break;
            }

            if (!forced) {
                for (const b of K.brackets(keys, pts)) {
                    let lo = b.lo;
                    let hi = b.hi;
                    for (let s = 0; s < 5 && !cx.cancel; s++) {
                        const mid = Math.round(Math.sqrt(lo * hi));
                        if (mid <= lo || mid >= hi || (hi - lo) / lo < 0.04) break;
                        post({ command: 'cxProgress', pct: 90, msg: 'Finding the switch point near ' + K.fmtN(mid) + ' items' });
                        const ra = await go(b.a, mid, 'refine');
                        const rb = await go(b.b, mid, 'refine');
                        if (!ra || !rb) break;
                        if (ra.t_med <= rb.t_med) lo = mid; else hi = mid;
                    }
                }
            }

            post({ command: 'cxDone', stop: cx.cancel ? 'cancel' : 'complete', elapsed: (Date.now() - t0) / 1000, retired, dist: 'random' });
        } catch (error) {
            post({ command: 'cxError', text: cx.cancel ? 'Stopped.' : errorText(error) });
        } finally {
            try { cx.host && cx.host.kill(); } catch { /* ignore */ }
            cx.host = null;
            cx.running = false;
        }
    }

    const CX_AI_SYSTEM = `You write rival Python versions of ONE function so a speed race can compare them.
Rules:
- Each rival must give exactly the same result as the original for the same inputs, including the same return type and the same in-place changes.
- Each rival must use a clearly different idea (different algorithm or data structure), not just a rename.
- Standard library only. No printing, no input(), no files, no network.
- Each rival is one self-contained function. Helper imports go inside the function.
- Name them BASE_ai1 and BASE_ai2, where BASE is the original function name.
Answer with JSON only, no Markdown fences:
{"rivals":[{"idea":"a few plain words","code":"def BASE_ai1(...):\\n    ..."},{"idea":"...","code":"..."}]}`;

    async function cxAiRivals(message, panel, state) {
        const cx = cxState(state);
        const post = m => panel.webview.postMessage(m);

        try {
            const apiKey = await getApiKey();
            if (!apiKey) { post({ command: 'cxRivals', error: 'Add your API key first.', needKey: true }); return; }

            const def = cxLookup(cx, message.id);
            if (!def || def.tmp) { post({ command: 'cxRivals', error: 'Pick one of your own functions.' }); return; }

            const text = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(def.path))).toString('utf8').split(/\r?\n/);
            const source = text.slice(def.line - 1, def.end).join('\n');
            if (!source.trim() || source.length > 8000) { post({ command: 'cxRivals', error: 'This function is too long for AI rivals.' }); return; }

            const answer = await vscode.window.showInformationMessage(
                'Send the code of ' + def.name + '() to the AI to write rival versions?',
                { modal: true }, 'Send'
            );
            if (answer !== 'Send') { post({ command: 'cxRivals', cancelled: true }); return; }

            const client = getClient(apiKey);
            const controller = new AbortController();
            cx.aiAbort = controller;
            const timer = setTimeout(() => controller.abort(), 90000);
            let content;
            try {
                const response = await client.chat.completions.create({
                    model: MODEL,
                    messages: [
                        { role: 'system', content: CX_AI_SYSTEM },
                        { role: 'user', content: 'BASE = ' + def.name + '\n\n' + source }
                    ],
                    max_completion_tokens: 4000,
                    temperature: 0.3
                }, { signal: controller.signal });
                content = response.choices[0]?.message?.content || '';
            } finally {
                clearTimeout(timer);
                cx.aiAbort = null;
            }

            const start = content.indexOf('{');
            const end = content.lastIndexOf('}');
            let parsed;
            try { parsed = JSON.parse(content.slice(start, end + 1)); } catch { throw new Error('The AI answer was not readable. Try again.'); }

            const dir = cxTmp(cx);
            const made = [];
            (parsed.rivals || []).slice(0, 2).forEach((r, i) => {
                const name = def.name + '_ai' + (i + 1);
                const code = String(r.code || '').replace(/\r\n?/g, '\n').trim();
                if (!new RegExp('^def ' + name + '\\(', 'm').test(code) || code.length > 6000) return;
                const file = path.join(dir, 'cx_rival_' + def.name.replace(/\W/g, '_') + '_' + (i + 1) + '.py');
                fs.writeFileSync(file, code + '\n', 'utf8');
                made.push({ id: 'ai:' + (i + 1), name, path: file, code, idea: String(r.idea || '').slice(0, 80), verified: false, note: '' });
            });
            if (!made.length) throw new Error('The AI did not give usable code. Try again.');

            // Check: same answers as the original on a few sizes.
            for (let i = 0; i < made.length; i++) {
                const probe = cxStartHost(dir);
                try {
                    const loaded = await probe.call({ cmd: 'load', picks: [{ key: 'o', path: def.path, name: def.name }, { key: 'r', path: made[i].path, name: made[i].name }] }, 20000);
                    if (!loaded.ok) { made[i].note = loaded.error; continue; }
                    let same = true;
                    for (const n of [8, 40, 200]) {
                        const a = await probe.call({ cmd: 'measure', key: 'o', n }, 15000);
                        const b = await probe.call({ cmd: 'measure', key: 'r', n }, 15000);
                        if (!a.p.ok || !b.p.ok || a.p.digest !== b.p.digest) { same = false; made[i].note = 'different answers at ' + n + ' items'; break; }
                    }
                    made[i].verified = same;
                } catch (error) {
                    made[i].note = errorText(error);
                } finally {
                    probe.kill();
                }
            }

            cx.rivals = new Map(made.map(r => [r.id, r]));
            post({ command: 'cxRivals', items: made.map(r => ({ id: r.id, name: r.name, idea: r.idea, verified: r.verified, note: r.note })) });
        } catch (error) {
            post({ command: 'cxRivals', error: errorText(error) });
        }
    }

    function cxModule(fromFile, toFile, root) {
        const fromDir = path.dirname(fromFile);
        const toDir = path.dirname(toFile);
        const stem = path.basename(toFile, '.py');
        if (fromDir === toDir) return stem;
        if (root && toFile.startsWith(root + path.sep) && fromFile.startsWith(root + path.sep)) {
            return path.relative(root, toFile).slice(0, -3).split(path.sep).join('.');
        }
        return null;
    }

    async function cxApply(message, panel, state) {
        const cx = cxState(state);
        const post = m => panel.webview.postMessage(m);

        try {
            const run = cx.lastRun;
            const uses = (Array.isArray(message.uses) ? message.uses : []).map(k => run && run.defs[k]);
            if (!run || uses.length < 2 || uses.some(d => !d)) throw new Error('Race first, then try again.');

            let code = String(message.code || '').replace(/\r\n?/g, '\n').trim();
            if (!/^def best_\w+\(/.test(code) || code.length > 4000) throw new Error('There is no code to add.');

            const real = uses.filter(d => !d.tmp);
            if (!real.length) throw new Error('Both versions are AI code that lives only in memory. Use Copy.');

            const newMode = message.mode === 'new';
            const target = newMode
                ? path.join(path.dirname(real[0].path), 'best.py')
                : real[0].path;

            const lines = [];
            const inline = [];
            for (const d of uses) {
                if (d.tmp) { inline.push(d.code); continue; }
                if (d.path === target) continue;
                const mod = cxModule(target, d.path, cx.root);
                if (!mod) throw new Error('CodeScale cannot import ' + d.name + ' from there. Use Copy and place it yourself.');
                lines.push('from ' + mod + ' import ' + d.name);
            }

            let fnName = (/^def (best_\w+)\(/.exec(code) || [])[1];

            if (newMode) {
                const dir = path.dirname(real[0].path);
                let file = path.join(dir, fnName + '.py');
                let i = 2;
                while (fs.existsSync(file)) { file = path.join(dir, fnName + '_' + i + '.py'); i++; }
                const uri = vscode.Uri.file(file);
                const body = '# Made by CodeScale Find Crossover.\n' + (lines.length ? lines.join('\n') + '\n' : '') + '\n' +
                    (inline.length ? inline.join('\n\n') + '\n\n' : '') + '\n' + code + '\n';
                await vscode.workspace.fs.writeFile(uri, Buffer.from(body, 'utf8'));
                const doc = await vscode.workspace.openTextDocument(uri);
                await vscode.window.showTextDocument(doc, { preview: false });
                post({ command: 'cxSaved', note: 'Made ' + path.basename(file) + ' next to your code.' });
                return;
            }

            const uri = vscode.Uri.file(target);
            const doc = await vscode.workspace.openTextDocument(uri);
            const existing = doc.getText();
            let i = 2;
            const base = fnName;
            while (new RegExp('def ' + fnName + '\\(').test(existing)) { fnName = base + '_' + i; i++; }
            if (fnName !== base) code = code.split(base).join(fnName);

            const confirm = await vscode.window.showWarningMessage(
                'Add ' + fnName + '() at the end of ' + path.basename(target) + '? You can undo with Ctrl+Z.',
                { modal: true }, 'Add'
            );
            if (confirm !== 'Add') { post({ command: 'cxSaved', note: 'Nothing changed.' }); return; }

            const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
            const block = ['', '', '# Added by CodeScale Find Crossover.']
                .concat(lines).concat(inline.length ? ['', inline.join('\n\n')] : []).concat(['', code, ''])
                .join('\n').replace(/\n/g, eol);
            const edit = new vscode.WorkspaceEdit();
            edit.insert(uri, doc.positionAt(existing.length), (existing.endsWith('\n') ? '' : eol) + block);
            await vscode.workspace.applyEdit(edit);
            await doc.save();
            const shown = await vscode.window.showTextDocument(doc, { preview: false });
            const last = Math.max(0, doc.lineCount - 1);
            shown.revealRange(new vscode.Range(last, 0, last, 0), vscode.TextEditorRevealType.InCenter);
            post({ command: 'cxSaved', note: 'Added ' + fnName + '() to ' + path.basename(target) + '.' });
        } catch (error) {
            post({ command: 'cxSaved', note: errorText(error) });
        }
    }

    async function handleCrossoverMessage(message, panel, state, setTarget) {
        const cx = cxState(state);
        const post = m => panel.webview.postMessage(m);

        try {
            switch (message.command) {
                case 'cxScan':
                    await cxScan(message, panel, state, setTarget);
                    break;
                case 'cxRun':
                    await cxRun(message, panel, state);
                    break;
                case 'cxCancel':
                    cx.cancel = true;
                    break;
                case 'cxAiRivals':
                    await cxAiRivals(message, panel, state);
                    break;
                case 'cxApply':
                    await cxApply(message, panel, state);
                    break;
                case 'cxCopy':
                    await vscode.env.clipboard.writeText(String(message.code || ''));
                    post({ command: 'cxSaved', note: 'Copied. Paste it where you want it.' });
                    break;
                case 'cxOpenFn': {
                    const def = cxLookup(cx, message.id);
                    if (def && !def.tmp) {
                        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(def.path));
                        const at = new vscode.Position(Math.max(0, def.line - 1), 0);
                        await vscode.window.showTextDocument(doc, { selection: new vscode.Range(at, at), preview: false });
                    }
                    break;
                }
                case 'cxOpenRival': {
                    const r = cx.rivals.get(message.id);
                    if (r) {
                        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(r.path));
                        await vscode.window.showTextDocument(doc, { preview: true });
                    }
                    break;
                }
                case 'cxSetKey':
                    await vscode.commands.executeCommand('codescale-ai.setApiKey');
                    post({ command: 'cxKey', hasKey: !!(await getApiKey()) });
                    break;
                default:
                    break;
            }
        } catch (error) {
            post({ command: 'cxError', text: errorText(error) });
        }
    }

    // ---------------------------------------------------------------
    // Optimize with AI
    //
    // One flow for any file, folder or project, with or without functions.
    // 1. collect the files   2. run every CodeScale tool on each file
    // 3. ask the AI for a better version, using what the tools found
    // 4. check the result, then show before/after so the user decides.
    // Nothing is written until the user presses Apply or Download.
    // ---------------------------------------------------------------

    const OZ_SKIP_DIRS = new Set([
        'node_modules', '.git', '.hg', '.svn', '.venv', 'venv', 'env', '__pycache__', '.idea', '.vscode',
        'dist', 'build', 'out', 'target', 'coverage', '.next', '.nuxt', '.cache', '.pytest_cache', '.mypy_cache', 'vendor', 'bin', 'obj'
    ]);
    const OZ_LANGS = {
        py: 'Python', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript',
        java: 'Java', kt: 'Kotlin', scala: 'Scala', c: 'C', h: 'C', cpp: 'C++', cc: 'C++', hpp: 'C++', cs: 'C#', go: 'Go', rs: 'Rust',
        rb: 'Ruby', php: 'PHP', swift: 'Swift', dart: 'Dart', lua: 'Lua', r: 'R', sh: 'Shell', bash: 'Shell', ps1: 'PowerShell',
        html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', sass: 'Sass', less: 'Less', vue: 'Vue', svelte: 'Svelte',
        sql: 'SQL', json: 'JSON', yml: 'YAML', yaml: 'YAML', toml: 'TOML', ini: 'Config', xml: 'XML', md: 'Markdown', txt: 'Text'
    };
    const OZ_NAMES = { dockerfile: 'Docker', makefile: 'Make' };
    const OZ_MAX_FILES = 40;
    const OZ_MAX_BYTES = 48000;
    const OZ_SOURCES = ['Complexity', 'Data structures', 'Tests', 'Secrets', 'Code health', 'AI'];
    const OZ_TOOL_KEYS = ['complexity', 'dsa', 'tests', 'secrets', 'health'];

    function ozState(state) {
        if (!state.oz) state.oz = { files: [], items: new Map(), applied: [], tmp: null, cancel: false, running: false, abort: null };
        return state.oz;
    }

    function ozExt(name) {
        const base = String(name).split(/[\\/]/).pop().toLowerCase();
        if (OZ_NAMES[base]) return base;
        const i = base.lastIndexOf('.');
        return i > 0 ? base.slice(i + 1) : '';
    }

    function ozLang(name) {
        const ext = ozExt(name);
        return OZ_LANGS[ext] || OZ_NAMES[ext] || '';
    }

    async function ozCollect(uri, isFolder) {
        const files = [];
        const skipped = [];
        const base = isFolder ? uri.fsPath : path.dirname(uri.fsPath);
        const rel = u => path.relative(base, u.fsPath).split(path.sep).join('/');

        const consider = async (u, size, explicit) => {
            const name = path.basename(u.fsPath);
            const lang = ozLang(name);
            if (!explicit && !lang) return;
            if (/\.min\.(js|css)$/i.test(name) || /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock)$/i.test(name)) {
                skipped.push({ rel: rel(u), reason: 'generated file' });
                return;
            }
            if (!size) { skipped.push({ rel: rel(u), reason: 'empty file' }); return; }
            if (size > OZ_MAX_BYTES) { skipped.push({ rel: rel(u), reason: 'file over ' + Math.round(OZ_MAX_BYTES / 1000) + ' KB' }); return; }
            if (explicit && !lang) {
                const head = Buffer.from(await vscode.workspace.fs.readFile(u)).subarray(0, 4096);
                if (head.includes(0)) { skipped.push({ rel: rel(u), reason: 'not a text file' }); return; }
            }
            if (files.length >= OZ_MAX_FILES) { skipped.push({ rel: rel(u), reason: 'over the ' + OZ_MAX_FILES + '-file limit' }); return; }
            files.push({ uri: u, rel: rel(u), size, lang: lang || 'Text' });
        };

        if (!isFolder) {
            const st = await vscode.workspace.fs.stat(uri);
            await consider(uri, st.size, true);
            return { files, skipped };
        }

        let visited = 0;
        const walk = async (dir, depth) => {
            if (depth > 8 || visited > 4000) return;
            let entries;
            try { entries = await vscode.workspace.fs.readDirectory(dir); } catch { return; }
            entries.sort((a, b) => a[0].localeCompare(b[0]));
            for (const [name, type] of entries) {
                visited++;
                const child = vscode.Uri.joinPath(dir, name);
                if (type & vscode.FileType.Directory) {
                    if (!OZ_SKIP_DIRS.has(name) && !name.startsWith('.')) await walk(child, depth + 1);
                } else if (type & vscode.FileType.File) {
                    if (!ozLang(name)) continue;
                    let size = 0;
                    try { size = (await vscode.workspace.fs.stat(child)).size; } catch { continue; }
                    await consider(child, size, false);
                }
            }
        };
        await walk(uri, 0);
        return { files, skipped };
    }

    // Quick built-in checks that work for every language and for files without functions.
    function ozHealth(ext, text) {
        const lines = String(text).split(/\r?\n/);
        const out = [];
        const add = (line, title, tip, w = 1) => out.push({ line, title, tip, w });
        const isCode = !['md', 'txt', 'json', 'yml', 'yaml', 'toml', 'ini', 'xml'].includes(ext);
        const loopRe = ext === 'py'
            ? /^\s*(for|while)\b.*:\s*(#.*)?$/
            : /^\s*(for\s*\(|for\s+\w|while\s*\(|do\s*\{|foreach\s*\(|.*\.(forEach|map|filter|reduce)\()/;
        let trailing = 0, firstTrailing = 0, long = 0, firstLong = 0, tabs = 0, spaces = 0, todo = 0, firstTodo = 0;
        let nested = 0, firstNested = 0, deep = 0, firstDeep = 0, blankRun = 0, blankHit = 0;
        let loose = 0, firstLoose = 0, vars = 0, firstVar = 0, logs = 0, firstLog = 0, prints = 0, firstPrint = 0, awaitLoop = 0, firstAwait = 0;
        const loops = [];
        const seen = new Map();
        const unit = (() => {
            for (const ln of lines) { const m = ln.match(/^( +)\S/); if (m) return m[1].length >= 4 ? 4 : 2; }
            return 4;
        })();

        lines.forEach((ln, i) => {
            const n = i + 1;
            const trimmed = ln.trim();
            if (/[ \t]+$/.test(ln) && trimmed) { trailing++; if (!firstTrailing) firstTrailing = n; }
            if (ln.length > 140 && !/https?:\/\//.test(ln)) { long++; if (!firstLong) firstLong = n; }
            if (/^\t/.test(ln)) tabs++; else if (/^ {2,}\S/.test(ln)) spaces++;
            if (/\b(TODO|FIXME|HACK|XXX)\b/.test(ln)) { todo++; if (!firstTodo) firstTodo = n; }
            if (!trimmed) { blankRun++; if (blankRun === 3) blankHit++; } else blankRun = 0;
            if (!isCode) return;

            const lead = ln.match(/^[ \t]*/)[0];
            const indent = lead.replace(/\t/g, '    ').length;
            const level = Math.floor(indent / unit);
            if (trimmed && level >= 6 && !deep) { deep = 1; firstDeep = n; }

            while (loops.length && trimmed && indent <= loops[loops.length - 1]) loops.pop();
            if (trimmed && loopRe.test(ln)) {
                if (loops.length) { nested++; if (!firstNested) firstNested = n; }
                loops.push(indent);
            }
            if (loops.length && /\bawait\b/.test(ln) && ext !== 'py') { awaitLoop++; if (!firstAwait) firstAwait = n; }

            if (trimmed.length >= 30 && !/^(#|\/\/|\*|\/\*|<!--)/.test(trimmed)) seen.set(trimmed, (seen.get(trimmed) || 0) + 1);

            if (ext === 'py') {
                if (/^\s*except\s*:/.test(ln)) add(n, 'Bare except hides real errors', 'Catch the specific error you expect.', 1);
                if (/\bdef\s+\w+\(.*=\s*(\[\]|\{\}|set\(\))/.test(ln)) add(n, 'Mutable default argument', 'A list or dict default is shared between calls. Use None and create it inside.', 2);
                if (/[=!]=\s*None\b/.test(ln)) add(n, 'Compare with None using is', 'Use "is None" or "is not None".', 1);
                if (/\bfor\s+\w+\s+in\s+range\(len\(/.test(ln)) add(n, 'range(len(...)) loop', 'Loop over the items directly, or use enumerate.', 1);
                if (/^\s*from\s+\S+\s+import\s+\*/.test(ln)) add(n, 'Star import', 'Import only the names you use.', 1);
                if (/^\s*print\(/.test(ln)) { prints++; if (!firstPrint) firstPrint = n; }
            } else if (['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'vue', 'svelte'].includes(ext)) {
                if (/\bvar\s+\w/.test(ln)) { vars++; if (!firstVar) firstVar = n; }
                if (/[^=!<>]==[^=]|!=[^=]/.test(ln.replace(/(['"`]).*?\1/g, '""'))) { loose++; if (!firstLoose) firstLoose = n; }
                if (/\bconsole\.log\(/.test(ln)) { logs++; if (!firstLog) firstLog = n; }
                if (/catch\s*(\([^)]*\))?\s*\{\s*\}/.test(ln)) add(n, 'Empty catch block', 'Handle or log the error so problems are not hidden.', 1);
                if (/innerHTML\s*\+=/.test(ln)) add(n, 'innerHTML += in code', 'Rebuilding HTML again and again is slow and can be unsafe.', 2);
                if (/\beval\(/.test(ln)) add(n, 'eval is risky', 'Avoid eval; it runs any text as code.', 2);
            } else if (ext === 'css' || ext === 'scss' || ext === 'less' || ext === 'sass') {
                if (/!important/.test(ln)) add(n, '!important in styles', 'Fix the selector order instead of forcing a rule.', 1);
            } else if (ext === 'sql') {
                if (/select\s+\*/i.test(ln)) add(n, 'SELECT *', 'Ask only for the columns you need.', 1);
                if (/like\s+'%/i.test(ln)) add(n, 'LIKE with a leading %', 'A leading wildcard cannot use an index.', 1);
            } else if (['java', 'kt', 'cs', 'scala'].includes(ext)) {
                if (/System\.out\.println\(|Console\.WriteLine\(/.test(ln)) add(n, 'Console print left in code', 'Use a logger.', 1);
                if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(ln)) add(n, 'Empty catch block', 'Handle or log the error.', 1);
            }
        });

        if (trailing) add(firstTrailing, 'Trailing spaces on ' + trailing + ' line(s)', 'Remove spaces at the end of lines.', Math.min(trailing, 3));
        if (long) add(firstLong, long + ' very long line(s)', 'Break long lines so they are easier to read.', Math.min(long, 4));
        if (tabs && spaces) add(1, 'Tabs and spaces are mixed', 'Use one style for indentation.', 1);
        if (todo) add(firstTodo, todo + ' TODO or FIXME note(s)', 'Finish or track the open notes.', 1);
        if (blankHit) add(1, 'Extra blank lines', 'Keep at most two blank lines in a row.', 1);
        if (lines.length && lines[lines.length - 1] !== '' && lines.length > 1) add(lines.length, 'No newline at the end of the file', 'End the file with one newline.', 1);
        if (isCode && lines.length > 600) add(1, 'Very long file (' + lines.length + ' lines)', 'Split it into smaller files.', 1);
        if (nested) add(firstNested, 'Nested loops (' + nested + ')', 'A loop inside a loop gets slow when the input grows. Try a lookup table (dict or set).', Math.min(nested, 4) + 1);
        if (deep) add(firstDeep, 'Deeply nested code', 'Use early returns or small helper functions.', 2);
        if (awaitLoop) add(firstAwait, 'await inside a loop (' + awaitLoop + ')', 'Run independent work together with Promise.all.', 2);
        if (vars) add(firstVar, 'var used ' + vars + ' time(s)', 'Use const or let.', Math.min(vars, 3));
        if (loose) add(firstLoose, 'Loose equality (==) ' + loose + ' time(s)', 'Use === and !==.', Math.min(loose, 3));
        if (logs > 3) add(firstLog, logs + ' console.log calls', 'Remove debug logs before shipping.', 1);
        if (prints > 5) add(firstPrint, prints + ' print calls', 'Use logging instead of print.', 1);
        let rep = 0;
        for (const c of seen.values()) if (c >= 4) rep++;
        if (rep) add(1, 'Repeated lines (' + rep + ' kinds)', 'Move repeated code into one helper.', Math.min(rep, 3));
        if (ext === 'html' || ext === 'htm') {
            const html = lines.join('\n');
            const noAlt = (html.match(/<img\b(?![^>]*\balt=)[^>]*>/gi) || []).length;
            if (noAlt) add(1, noAlt + ' image(s) without alt text', 'Add alt text for accessibility.', Math.min(noAlt, 3));
            if (/<html\b/i.test(html) && !/<html\b[^>]*\blang=/i.test(html)) add(1, 'Missing lang on <html>', 'Add lang="en" (or your language).', 1);
            if (/<head\b/i.test(html) && !/name=["']viewport["']/i.test(html)) add(1, 'No viewport meta tag', 'Add it so the page works on phones.', 1);
            const inl = (html.match(/\sstyle=["']/gi) || []).length;
            if (inl > 5) add(1, inl + ' inline styles', 'Move styles into a stylesheet.', 1);
        }
        if (ext === 'css' || ext === 'scss' || ext === 'less') {
            const css = lines.join('\n');
            const empty = (css.match(/[^{}]+\{\s*\}/g) || []).length;
            if (empty) add(1, empty + ' empty rule(s)', 'Delete rules with no declarations.', 1);
            const sel = new Map();
            (css.match(/^[^{}@\n][^{}\n]*(?=\s*\{)/gm) || []).forEach(s => sel.set(s.trim(), (sel.get(s.trim()) || 0) + 1));
            let dup = 0;
            for (const c of sel.values()) if (c > 1) dup++;
            if (dup) add(1, dup + ' selector(s) written more than once', 'Merge rules that share a selector.', Math.min(dup, 3));
        }
        if (ext === 'json') {
            try { JSON.parse(text); } catch { add(1, 'Invalid JSON', 'Fix the syntax error.', 3); }
        }
        return {
            issues: out,
            weight: out.reduce((s, x) => s + x.w, 0),
            slow: nested
        };
    }

    function ozPickSlow(analysis) {
        return ((analysis && analysis.functions) || []).filter(fn => SLOW_ESTIMATE.test(String(fn.time_complexity_estimate || '')));
    }

    function ozShort(value, max) {
        let s;
        try { s = typeof value === 'string' ? value : JSON.stringify(value); } catch { s = String(value); }
        s = String(s || '').replace(/\s+/g, ' ').trim();
        return s.length > max ? s.slice(0, max - 1) + '\u2026' : s;
    }

    // Run every tool on one file and turn the results into plain notes for the AI.
    async function ozGather(file, text) {
        const ext = ozExt(file.rel);
        const isPy = ext === 'py';
        const quiet = { ui_timeout_ms: 40000 };
        const [analysis, dsa, tests, secrets] = await Promise.all([
            isPy ? runEngine(file.uri.fsPath).catch(() => null) : null,
            isPy ? runPhase2({ operation: 'recommend_dsa', file: file.uri.fsPath, ...quiet }).catch(() => null) : null,
            isPy ? runPhase2({ operation: 'suggest_tests', file: file.uri.fsPath, ...quiet }).catch(() => null) : null,
            runPhase2({ operation: 'scan_secrets', text, ...quiet }).catch(() => null)
        ]);

        const usable = analysis && analysis.status === 'success' ? analysis : null;
        const health = ozHealth(ext, text);
        const notes = [];
        const found = { complexity: 0, dsa: 0, tests: 0, secrets: 0, health: health.issues.length };

        if (usable) {
            for (const fn of usable.functions || []) {
                const slow = SLOW_ESTIMATE.test(String(fn.time_complexity_estimate || ''));
                if (slow) found.complexity++;
                if (slow || (fn.findings || []).length) {
                    notes.push(`[Complexity] ${fn.function}() line ${fn.line}: time ${fn.time_complexity_estimate}, space ${fn.auxiliary_space_estimate}`);
                    for (const f of (fn.findings || []).slice(0, 4)) {
                        notes.push(`[Complexity]   ${String(f.severity).toUpperCase()} line ${f.line}: ${f.category}: ${ozShort(f.message, 160)} Suggestion: ${ozShort(f.suggestion, 160)}`);
                    }
                }
            }
        }
        const recs = (dsa && dsa.recommendations) || [];
        found.dsa = recs.length;
        recs.slice(0, 6).forEach(r => notes.push('[Data structures] ' + ozShort(r, 300)));

        let issueCount = 0;
        for (const fn of (tests && tests.functions) || []) {
            for (const issue of fn.potential_issues || []) {
                issueCount++;
                if (issueCount <= 8) notes.push(`[Tests] ${fn.function || fn.name || 'function'}: ${ozShort(issue, 220)}`);
            }
        }
        found.tests = issueCount;
        found.secrets = secrets && secrets.count ? secrets.count : 0;
        health.issues.slice(0, 14).forEach(h => notes.push(`[Code health] line ${h.line}: ${h.title}. ${h.tip}`));

        const engineIssues = usable ? (usable.functions || []).reduce((s, fn) => s + (fn.findings || []).length, 0) : null;
        return {
            analysis: usable, notes, found, health, engineIssues,
            slowFns: usable ? ozPickSlow(usable).length : null,
            blocked: found.secrets > 0,
            secretPlaces: secrets && secrets.findings ? secrets.findings.slice(0, 3).map(f => f.category || f.title || 'secret').join(', ') : ''
        };
    }

    const OZ_SYSTEM = `You are CodeScale AI's optimizer. You rewrite ONE file so it is better, using findings from analysis tools.
Rules:
- Keep behavior identical: same public names, signatures, exports, inputs and outputs. Change behavior only to fix a clear bug or crash that the findings point at, and say so in the change list.
- Make real improvements: better algorithms, better data structures, fewer passes, less memory, safer code, clearer structure. Fix the findings that are real. Ignore a finding that is a false alarm.
- Keep every existing comment unless it is now wrong. Keep the language, naming style, indentation and quote style of the file.
- Do not add new dependencies, new files or new features. Do not remove features. Do not reformat the whole file without a reason.
- Files may have no functions (HTML, CSS, config, scripts, text). Improve them in the way that fits their type.
- If the file is already good, answer with exactly: NO_CHANGE
- Never invent secrets, URLs or paths. Never use Markdown fences.
Answer in exactly this format and nothing else:
===CHANGES===
[{"title":"one change in a few words","why":"one plain sentence a beginner can follow","source":"Complexity|Data structures|Tests|Secrets|Code health|AI","impact":"high|medium|low"}]
===CODE===
<the complete new file>`;

    function ozGoalsText(goals) {
        const map = {
            speed: 'make it faster (algorithms, lookups, fewer passes)',
            memory: 'use less memory',
            clean: 'make it cleaner and easier to read',
            bugs: 'fix crashes, bugs and unsafe code',
            modern: 'use current style and idioms for the language'
        };
        const on = Object.keys(map).filter(k => goals && goals[k]);
        return on.length ? on.map(k => map[k]).join('; ') : 'make it better overall';
    }

    function ozParse(raw) {
        const text = String(raw || '').replace(/\r/g, '');
        const ci = text.indexOf('===CHANGES===');
        const di = text.indexOf('===CODE===');
        if (di < 0) {
            if (/^\s*NO_CHANGE\b/.test(text)) return { same: true, changes: [] };
            throw new Error('The AI answer had no code block.');
        }
        let changes = [];
        if (ci >= 0 && ci < di) {
            let json = text.slice(ci + 13, di).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
            try { const parsed = JSON.parse(json); if (Array.isArray(parsed)) changes = parsed; } catch { /* reasons are optional */ }
        }
        let code = text.slice(di + 10).replace(/^\n/, '');
        code = code.replace(/^```[a-zA-Z0-9_+-]*\s*\n/, '').replace(/\n```\s*(===END===)?\s*$/, '\n').replace(/\n?===END===\s*$/, '\n');
        changes = changes.filter(c => c && typeof c.title === 'string').slice(0, 20).map(c => ({
            title: String(c.title).slice(0, 140),
            why: String(c.why || '').slice(0, 260),
            source: OZ_SOURCES.includes(c.source) ? c.source : 'AI',
            impact: ['high', 'medium', 'low'].includes(c.impact) ? c.impact : 'medium'
        }));
        return { same: false, code, changes };
    }

    async function ozAsk(oz, apiKey, user) {
        const client = getClient(apiKey);
        let lastError;
        for (let attempt = 0; attempt < 2; attempt++) {
            const controller = new AbortController();
            oz.abort = controller;
            const timer = setTimeout(() => controller.abort(), 150000);
            try {
                const response = await client.chat.completions.create({
                    model: MODEL,
                    messages: [{ role: 'system', content: OZ_SYSTEM }, { role: 'user', content: user }],
                    max_completion_tokens: 16000,
                    temperature: 0.2
                }, { signal: controller.signal });
                const content = response.choices[0]?.message?.content;
                if (!content || !content.trim()) throw new Error('The model returned an empty response.');
                return content;
            } catch (error) {
                lastError = error;
                if (oz.cancel) throw new Error('cancelled');
                const status = error && (error.status || error.statusCode);
                if (attempt === 0 && (status === 429 || status >= 500 || /abort|timed? ?out/i.test(String(error && error.message)))) {
                    await new Promise(r => setTimeout(r, 4000));
                    continue;
                }
                throw error;
            } finally {
                clearTimeout(timer);
            }
        }
        throw lastError;
    }

    function ozTmp(oz) {
        if (!oz.tmp) {
            oz.tmp = path.join(os.tmpdir(), 'codescale-optimize-' + crypto.randomBytes(6).toString('hex'));
            fs.mkdirSync(oz.tmp, { recursive: true });
        }
        return oz.tmp;
    }

    function ozCleanup(state) {
        const oz = state.oz;
        if (!oz) return;
        try { oz.abort && oz.abort.abort(); } catch { /* ignore */ }
        if (oz.tmp) {
            try { fs.rmSync(oz.tmp, { recursive: true, force: true }); } catch { /* ignore */ }
            oz.tmp = null;
        }
    }

    function ozKeepEol(text, eol, endsWithNewline) {
        let out = String(text).replace(/\r\n?/g, '\n');
        if (endsWithNewline && !out.endsWith('\n')) out += '\n';
        if (!endsWithNewline) out = out.replace(/\n+$/, '');
        return eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out;
    }

    async function ozScan(message, panel, state, setTarget) {
        const oz = ozState(state);
        const post = m => panel.webview.postMessage(m);

        try {
            if (message.pick) {
                const folder = message.pick === 'folder';
                const picked = await vscode.window.showOpenDialog({
                    canSelectFiles: !folder, canSelectFolders: folder, canSelectMany: false,
                    openLabel: folder ? 'Choose folder' : 'Choose file'
                });
                if (picked && picked[0]) setTarget(picked[0], folder);
            }

            let uri = state.target;
            let isFolder = !!state.targetIsFolder;

            if (!uri) {
                const active = vscode.window.activeTextEditor?.document.uri;
                if (active && active.scheme === 'file') { uri = active; isFolder = false; }
            }

            const hasKey = !!(await getApiKey());

            if (!uri) { post({ command: 'optzScanned', target: null, files: [], skipped: [], hasKey }); return; }
            if (uri.scheme !== 'file') throw new Error('Save the file first, then try again.');

            const { files, skipped } = await ozCollect(uri, isFolder);
            oz.files = files.map((f, i) => ({ ...f, id: 'f' + i }));
            oz.root = isFolder ? uri.fsPath : path.dirname(uri.fsPath);
            oz.isFolder = isFolder;
            oz.targetName = fileName(uri);

            let kind = 'file';
            if (isFolder) {
                kind = 'folder';
                for (const marker of ['package.json', 'pyproject.toml', 'requirements.txt', '.git', 'pom.xml', 'Cargo.toml', 'go.mod']) {
                    if (await exists(vscode.Uri.joinPath(uri, marker))) { kind = 'project'; break; }
                }
            }
            oz.kind = kind;

            post({
                command: 'optzScanned',
                target: { name: oz.targetName, kind },
                files: oz.files.map(f => ({ id: f.id, rel: f.rel, size: f.size, lang: f.lang })),
                skipped,
                hasKey
            });
        } catch (error) {
            post({ command: 'optzScanned', target: null, files: [], skipped: [], error: errorText(error), hasKey: true });
        }
    }

    async function ozRun(message, panel, state) {
        const oz = ozState(state);
        const post = m => panel.webview.postMessage(m);
        if (oz.running) return;

        const finishWith = (m) => { oz.running = false; post(m); };

        try {
            const apiKey = await getApiKey();
            if (!apiKey) { post({ command: 'optzError', text: 'Add your Groq API key first.', needKey: true }); return; }

            const wanted = new Set(Array.isArray(message.ids) ? message.ids : []);
            const picked = oz.files.filter(f => wanted.has(f.id));
            if (!picked.length) { post({ command: 'optzError', text: 'Pick at least one file.' }); return; }

            oz.running = true; oz.cancel = false; oz.items = new Map(); oz.applied = []; oz.aiDone = 0;
            await vscode.workspace.saveAll(false);

            const goals = message.goals || {};
            const note = String(message.note || '').slice(0, 600);
            const tools = {};
            for (const k of [...OZ_TOOL_KEYS, 'ai']) tools[k] = { s: 'wait', n: 0 };
            for (const k of OZ_TOOL_KEYS) tools[k].s = 'run';

            const progress = (extra) => post({ command: 'optzProgress', tools, ...extra });
            progress({ phase: 'tools', done: 0, total: picked.length, current: 'Reading files\u2026' });

            // ---- read every file ----
            const records = [];
            for (const f of picked) {
                const bytes = await vscode.workspace.fs.readFile(f.uri);
                const raw = Buffer.from(bytes).toString('utf8');
                const eol = (raw.match(/\r\n/g) || []).length > (raw.match(/(?<!\r)\n/g) || []).length ? '\r\n' : '\n';
                records.push({ f, raw, eol, text: raw.replace(/\r\n?/g, '\n'), endsNl: /\n$/.test(raw) });
            }

            // ---- step 1: every tool reads every file ----
            let done = 0;
            const queue = records.slice();
            const worker = async () => {
                while (queue.length && !oz.cancel) {
                    const rec = queue.shift();
                    progress({ done, total: picked.length, current: rec.f.rel, phase: 'tools' });
                    try {
                        rec.ev = await ozGather(rec.f, rec.text);
                    } catch (error) {
                        rec.ev = { notes: [], found: { complexity: 0, dsa: 0, tests: 0, secrets: 0, health: 0 }, health: { issues: [], weight: 0, slow: 0 }, engineIssues: null, slowFns: null, analysis: null, blocked: false };
                    }
                    for (const k of OZ_TOOL_KEYS) tools[k].n += rec.ev.found[k] || 0;
                    done++;
                    const bits = [];
                    if (rec.ev.found.complexity) bits.push(rec.ev.found.complexity + ' slow');
                    if (rec.ev.found.health) bits.push(rec.ev.found.health + ' health');
                    if (rec.ev.found.secrets) bits.push('SECRET');
                    progress({ done, total: picked.length, current: rec.f.rel, feed: 'Checked ' + rec.f.rel + (bits.length ? ' (' + bits.join(', ') + ')' : ' (clean)') });
                }
            };
            await Promise.all([worker(), worker(), worker()]);
            if (oz.cancel) { finishWith({ command: 'optzCancelled', text: 'Cancelled. Nothing was changed.' }); return; }
            for (const k of OZ_TOOL_KEYS) tools[k].s = 'done';

            const sendable = records.filter(r => !r.ev.blocked);
            const blockedRecs = records.filter(r => r.ev.blocked);

            // ---- consent before any code leaves the computer ----
            if (sendable.length) {
                progress({ phase: 'consent', done: 0, total: sendable.length, current: 'Waiting for your OK\u2026' });
                const approved = await confirmCodeSharing();
                if (!approved) { finishWith({ command: 'optzCancelled', text: 'Cancelled. No code was sent to Groq.' }); return; }
            }

            // ---- step 2: the AI writes a better version of each file ----
            tools.ai.s = 'run';
            progress({ phase: 'ai', done: 0, total: sendable.length, current: sendable[0] ? sendable[0].f.rel : '' });
            const results = new Map();
            let aiDone = 0;
            const aiQueue = sendable.slice();
            const tmp = ozTmp(oz);

            const optimizeOne = async rec => {
                const ext = ozExt(rec.f.rel);
                const evidence = rec.ev.notes.length ? rec.ev.notes.join('\n').slice(0, 6000) : '(the tools found nothing special)';
                const baseUser =
                    `FILE: ${rec.f.rel}\nLANGUAGE: ${rec.f.lang}\nGOALS: ${ozGoalsText(goals)}\n` +
                    (note ? `USER NOTE: ${note}\n` : '') +
                    `\nTOOL FINDINGS:\n${evidence}\n\nCURRENT FILE:\n${rec.text}`;
                let user = baseUser;
                let lastProblem = '';

                for (let attempt = 0; attempt < 2; attempt++) {
                    if (oz.cancel) throw new Error('cancelled');
                    const raw = await ozAsk(oz, apiKey, user);
                    let parsed;
                    try { parsed = ozParse(raw); } catch (error) { lastProblem = errorText(error); user = baseUser + `\n\nYour last answer could not be read (${lastProblem}). Follow the exact output format.`; continue; }
                    if (parsed.same) return { same: true, changes: [] };

                    const optimized = parsed.code;
                    if (optimized.replace(/\s+/g, '') === rec.text.replace(/\s+/g, '')) return { same: true, changes: [] };

                    // check the new version before the user ever sees it
                    let afterEngine = null;
                    let problem = '';
                    if (ext === 'py') {
                        const checkPath = path.join(tmp, rec.f.id + '.py');
                        fs.writeFileSync(checkPath, optimized, 'utf8');
                        try {
                            const check = await runEngine(checkPath);
                            if (check.status === 'success') afterEngine = check;
                            else problem = `Python could not read your new code: ${check.error || 'syntax error'}${check.line ? ' (line ' + check.line + ')' : ''}`;
                        } catch { /* engine busy: skip the check, keep going */ }
                    } else if (ext === 'json') {
                        try { JSON.parse(optimized); } catch (error) { problem = 'The new JSON is not valid: ' + errorText(error); }
                    }
                    if (problem) {
                        lastProblem = problem;
                        user = baseUser + `\n\nYour last answer failed this check: ${problem}\nFix it and return the full file again.`;
                        continue;
                    }
                    return { same: false, optimized, changes: parsed.changes, afterEngine };
                }
                return { failed: true, reason: lastProblem || 'The AI answer could not be used.' };
            };

            const aiWorker = async () => {
                while (aiQueue.length && !oz.cancel) {
                    const rec = aiQueue.shift();
                    progress({ phase: 'ai', done: aiDone, total: sendable.length, current: rec.f.rel });
                    try {
                        results.set(rec.f.id, await optimizeOne(rec));
                    } catch (error) {
                        if (oz.cancel) return;
                        results.set(rec.f.id, { failed: true, reason: 'AI request failed: ' + String(errorText(error)).slice(0, 200) });
                    }
                    aiDone++;
                    const r = results.get(rec.f.id);
                    progress({ phase: 'ai', done: aiDone, total: sendable.length, current: rec.f.rel, feed: (r.same ? 'Already good: ' : r.failed ? 'Skipped: ' : 'Improved: ') + rec.f.rel });
                }
            };
            await Promise.all([aiWorker(), aiWorker()]);
            if (oz.cancel) { finishWith({ command: 'optzCancelled', text: 'Cancelled. Nothing was changed.' }); return; }
            tools.ai.s = 'done';
            tools.ai.n = [...results.values()].reduce((s, r) => s + ((r.changes || []).length), 0);
            progress({ phase: 'ai', done: sendable.length, total: sendable.length, current: 'Building your before and after\u2026' });

            // ---- step 3: build the review list ----
            const items = [];
            for (const rec of records) {
                const base = { id: rec.f.id, rel: rec.f.rel, lang: rec.f.lang };
                if (rec.ev.blocked) {
                    items.push({ ...base, status: 'blocked', reason: 'A possible secret was found' + (rec.ev.secretPlaces ? ' (' + rec.ev.secretPlaces + ')' : '') + '. This file was not sent to the AI. Move the secret into an environment variable, then run again.', changes: [] });
                    continue;
                }
                const r = results.get(rec.f.id);
                if (!r) { items.push({ ...base, status: 'skipped', reason: 'Not processed.', changes: [] }); continue; }
                if (r.failed) { items.push({ ...base, status: 'failed', reason: r.reason + ' Your file was left as it is.', changes: [] }); continue; }
                if (r.same) { items.push({ ...base, status: 'same', reason: 'Every tool and the AI found this file already in good shape.', changes: [] }); continue; }

                const optimizedRaw = ozKeepEol(r.optimized, rec.eol, rec.endsNl);
                const optimizedText = optimizedRaw.replace(/\r\n?/g, '\n');
                const ext = ozExt(rec.f.rel);
                const hAfter = ozHealth(ext, optimizedText);
                const useEngine = rec.ev.engineIssues != null && r.afterEngine;
                const before = {
                    issues: rec.ev.health.weight + (useEngine ? rec.ev.engineIssues : 0),
                    slow: useEngine ? rec.ev.slowFns : rec.ev.health.slow,
                    lines: rec.text.split('\n').length
                };
                const after = {
                    issues: hAfter.weight + (useEngine ? (r.afterEngine.functions || []).reduce((s, fn) => s + (fn.findings || []).length, 0) : 0),
                    slow: useEngine ? ozPickSlow(r.afterEngine).length : hAfter.slow,
                    lines: optimizedText.split('\n').length
                };
                let warn = '';
                if (rec.text.length > 400 && optimizedText.length < rec.text.length * 0.4) warn = 'The new file is much shorter than the old one. Read the diff carefully before you apply it.';
                else if (after.issues > before.issues + 1) warn = 'The tools still see more issues in the new version. Review it before you apply it.';

                oz.items.set(rec.f.id, { rec, optimizedRaw });
                items.push({
                    ...base, status: 'improved', original: rec.text, optimized: optimizedText,
                    changes: r.changes.length ? r.changes : [{ title: 'Improved the file', why: 'The AI rewrote parts of this file using the tool findings.', source: 'AI', impact: 'medium' }],
                    before, after, warn
                });
            }

            try {
                const improved = items.filter(i => i.status === 'improved').length;
                recordHistory(vscode, {
                    type: 'optimize_ai',
                    file: oz.targetName || 'target',
                    summary: `${improved} of ${items.length} file(s) improved`,
                    evidence: 'ai'
                });
            } catch { /* history is optional */ }

            oz.running = false;
            post({ command: 'optzDone', items });
        } catch (error) {
            oz.running = false;
            if (oz.cancel) { post({ command: 'optzCancelled', text: 'Cancelled. Nothing was changed.' }); return; }
            post({ command: 'optzError', text: errorText(error) });
        }
    }

    async function ozReadDoc(uri) {
        const doc = await vscode.workspace.openTextDocument(uri);
        return doc;
    }

    async function ozWriteWhole(uri, text) {
        const doc = await ozReadDoc(uri);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), text);
        const ok = await vscode.workspace.applyEdit(edit);
        if (!ok) return false;
        return doc.save();
    }

    async function ozApply(message, panel, state) {
        const oz = ozState(state);
        const post = m => panel.webview.postMessage(m);
        try {
            const ids = (Array.isArray(message.ids) ? message.ids : []).filter(id => oz.items.has(id));
            if (!ids.length) { post({ command: 'optzApplied', ok: false, note: 'Nothing selected.' }); return; }
            const applied = [];
            const stale = [];
            for (const id of ids) {
                const { rec, optimizedRaw } = oz.items.get(id);
                const doc = await ozReadDoc(rec.f.uri);
                if (doc.getText() !== rec.raw) { stale.push(rec.f.rel); continue; }
                if (await ozWriteWhole(rec.f.uri, optimizedRaw)) applied.push({ uri: rec.f.uri, before: rec.raw, after: optimizedRaw, rel: rec.f.rel });
            }
            oz.applied = applied;
            const note = applied.length
                ? `Applied to ${applied.length} file(s).` + (stale.length ? ` Skipped ${stale.length} that changed since the run.` : '') + ' Ctrl+Z in an editor also undoes it.'
                : 'No file was changed. ' + (stale.length ? 'The files changed after the run. Run again.' : '');
            post({ command: 'optzApplied', ok: applied.length > 0, canUndo: applied.length > 0, note });
        } catch (error) {
            post({ command: 'optzApplied', ok: false, note: errorText(error) });
        }
    }

    async function ozUndo(panel, state) {
        const oz = ozState(state);
        try {
            let count = 0;
            for (const item of oz.applied) {
                const doc = await ozReadDoc(item.uri);
                if (doc.getText() !== item.after) continue;
                if (await ozWriteWhole(item.uri, item.before)) count++;
            }
            oz.applied = [];
            panel.webview.postMessage({ command: 'optzUndone', note: count ? `Restored ${count} file(s) to the original.` : 'Nothing to undo. The files were edited after Apply.' });
        } catch (error) {
            panel.webview.postMessage({ command: 'optzError', text: errorText(error) });
        }
    }

    async function ozUniqueDir(parent, name) {
        let candidate = vscode.Uri.joinPath(parent, name);
        let n = 2;
        while (await exists(candidate)) candidate = vscode.Uri.joinPath(parent, `${name}-${n++}`);
        return candidate;
    }

    async function ozCopyTree(src, dest, replace, counts, depth = 0) {
        if (depth > 12 || counts.total > 4000) return;
        let entries;
        try { entries = await vscode.workspace.fs.readDirectory(src); } catch { return; }
        await vscode.workspace.fs.createDirectory(dest);
        for (const [name, type] of entries) {
            const from = vscode.Uri.joinPath(src, name);
            const to = vscode.Uri.joinPath(dest, name);
            if (type & vscode.FileType.Directory) {
                if (OZ_SKIP_DIRS.has(name)) continue;
                await ozCopyTree(from, to, replace, counts, depth + 1);
            } else if (type & vscode.FileType.File) {
                counts.total++;
                const text = replace.get(from.fsPath);
                if (text !== undefined) { await vscode.workspace.fs.writeFile(to, Buffer.from(text, 'utf8')); counts.changed++; }
                else { await vscode.workspace.fs.copy(from, to, { overwrite: true }); counts.copied++; }
            }
        }
    }

    async function ozDownload(message, panel, state) {
        const oz = ozState(state);
        const post = m => panel.webview.postMessage(m);
        try {
            const chosen = (Array.isArray(message.ids) ? message.ids : []).filter(id => oz.items.has(id)).map(id => oz.items.get(id));
            if (!chosen.length) { post({ command: 'optzSaved', note: 'Nothing selected.' }); return; }

            if (!oz.isFolder) {
                const { rec, optimizedRaw } = chosen[0];
                const ext = path.extname(rec.f.rel);
                const stem = path.basename(rec.f.rel, ext);
                const target = await vscode.window.showSaveDialog({
                    title: 'Save the optimized file',
                    defaultUri: vscode.Uri.file(path.join(path.dirname(rec.f.uri.fsPath), `${stem}.optimized${ext}`)),
                    saveLabel: 'Save optimized file'
                });
                if (!target) return;
                await vscode.workspace.fs.writeFile(target, Buffer.from(optimizedRaw, 'utf8'));
                oz.lastSaved = target;
                post({ command: 'optzSaved', note: 'Saved ' + path.basename(target.fsPath) + '. Your original is untouched.', reveal: true });
                return;
            }

            const parent = await vscode.window.showOpenDialog({
                canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
                openLabel: 'Save here', title: 'Where should the optimized version go?',
                defaultUri: vscode.Uri.file(path.dirname(oz.root))
            });
            if (!parent || !parent[0]) return;

            const base = path.basename(oz.root) || 'project';
            const counts = { total: 0, copied: 0, changed: 0 };

            if (message.mode === 'changed') {
                const dest = await ozUniqueDir(parent[0], base + '-optimized-files');
                await vscode.workspace.fs.createDirectory(dest);
                for (const { rec, optimizedRaw } of chosen) {
                    const out = vscode.Uri.file(path.join(dest.fsPath, ...rec.f.rel.split('/')));
                    await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(out.fsPath)));
                    await vscode.workspace.fs.writeFile(out, Buffer.from(optimizedRaw, 'utf8'));
                    counts.changed++;
                }
                oz.lastSaved = dest;
                post({ command: 'optzSaved', note: `Saved ${counts.changed} improved file(s) in ${path.basename(dest.fsPath)}.`, reveal: true });
                return;
            }

            const replace = new Map();
            for (const { rec, optimizedRaw } of chosen) replace.set(rec.f.uri.fsPath, optimizedRaw);
            const dest = await ozUniqueDir(parent[0], base + '-optimized');
            await ozCopyTree(vscode.Uri.file(oz.root), dest, replace, counts);
            oz.lastSaved = dest;
            post({ command: 'optzSaved', note: `Saved ${path.basename(dest.fsPath)}: ${counts.changed} improved, ${counts.copied} copied unchanged. Originals are untouched.`, reveal: true });
        } catch (error) {
            post({ command: 'optzSaved', note: 'Could not save: ' + errorText(error) });
        }
    }

    async function ozPatch(message, panel, state) {
        const oz = ozState(state);
        try {
            const text = String(message.text || '');
            if (!text.trim()) { panel.webview.postMessage({ command: 'optzSaved', note: 'There is nothing to put in a patch.' }); return; }
            const target = await vscode.window.showSaveDialog({
                title: 'Save the patch',
                defaultUri: vscode.Uri.file(path.join(oz.root || os.homedir(), 'codescale-optimization.patch')),
                filters: { Patch: ['patch', 'diff'] },
                saveLabel: 'Save patch'
            });
            if (!target) return;
            await vscode.workspace.fs.writeFile(target, Buffer.from(text, 'utf8'));
            oz.lastSaved = target;
            panel.webview.postMessage({ command: 'optzSaved', note: 'Saved ' + path.basename(target.fsPath) + '. Apply it with: git apply ' + path.basename(target.fsPath), reveal: true });
        } catch (error) {
            panel.webview.postMessage({ command: 'optzSaved', note: 'Could not save: ' + errorText(error) });
        }
    }

    async function ozOpenDiff(message, panel, state) {
        const oz = ozState(state);
        const entry = oz.items.get(message.id);
        if (!entry) return;
        try {
            const tmp = ozTmp(oz);
            const rel = entry.rec.f.rel.split('/');
            const left = path.join(tmp, 'before', ...rel);
            const right = path.join(tmp, 'after', ...rel);
            fs.mkdirSync(path.dirname(left), { recursive: true });
            fs.mkdirSync(path.dirname(right), { recursive: true });
            fs.writeFileSync(left, entry.rec.raw, 'utf8');
            fs.writeFileSync(right, entry.optimizedRaw, 'utf8');
            await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(left), vscode.Uri.file(right), `${entry.rec.f.rel}: before \u2194 after`, { viewColumn: vscode.ViewColumn.One, preview: true });
        } catch (error) {
            vscode.window.showErrorMessage('CodeScale AI: ' + errorText(error));
        }
    }

    async function handleOptimizeMessage(message, panel, state, setTarget) {
        const oz = ozState(state);
        switch (message.command) {
            case 'optzScan': return ozScan(message, panel, state, setTarget);
            case 'optzRun': return ozRun(message, panel, state);
            case 'optzCancel':
                oz.cancel = true;
                try { oz.abort && oz.abort.abort(); } catch { /* ignore */ }
                return undefined;
            case 'optzApply': return ozApply(message, panel, state);
            case 'optzUndo': return ozUndo(panel, state);
            case 'optzDownload': return ozDownload(message, panel, state);
            case 'optzPatch': return ozPatch(message, panel, state);
            case 'optzDiff': return ozOpenDiff(message, panel, state);
            case 'optzCopy': {
                const entry = oz.items.get(message.id);
                if (entry) {
                    await vscode.env.clipboard.writeText(entry.optimizedRaw);
                    panel.webview.postMessage({ command: 'optzSaved', note: 'Copied the optimized code.' });
                }
                return undefined;
            }
            case 'optzReveal':
                if (oz.lastSaved) await vscode.commands.executeCommand('revealFileInOS', oz.lastSaved);
                return undefined;
            case 'optzSetKey':
                await vscode.commands.executeCommand('codescale-ai.setApiKey');
                panel.webview.postMessage({ command: 'optzKey', hasKey: !!(await getApiKey()) });
                return undefined;
            default: return undefined;
        }
    }

    // Inspect for files and folders that have no Python: use the built-in checks
    // and the secret scan, then point the user to Optimize with AI.
    async function ozInspectUris(uris) {
        let weight = 0;
        let secretsFound = 0;

        for (const uri of uris) {
            try {
                const bytes = await vscode.workspace.fs.readFile(uri);
                if (bytes.byteLength > OZ_MAX_BYTES * 2) continue;
                const text = Buffer.from(bytes).toString('utf8');
                weight += ozHealth(ozExt(uri.fsPath), text).weight;
                const scan = await runPhase2({ operation: 'scan_secrets', text, ui_timeout_ms: 30000 }).catch(() => null);
                if (scan && scan.count) secretsFound += scan.count;
            } catch { /* skip unreadable files */ }
        }

        const needs = [];
        if (secretsFound) needs.push({ tool: 'secrets', reason: 'A possible secret was found' });
        if (weight >= 2) needs.push({ tool: 'optimize', reason: 'Optimize with AI can improve this' });
        return needs;
    }

    async function ozInspectFolder(folder) {
        const { files } = await ozCollect(folder, true);
        if (!files.length) throw new Error('No code or text files found in the target.');
        const needs = await ozInspectUris(files.slice(0, 25).map(f => f.uri));
        return { needs, count: files.length };
    }

    async function runPanelCommand(commandId, panel, state) {
        const label = PANEL_COMMANDS[commandId];

        function report(text) {
            panel.webview.postMessage({
                command: 'toolResult',
                label: label || 'Tool',
                text
            });
        }

        if (!label) {
            report('Unknown tool.');
            return;
        }

        try {
            if (PYTHON_REQUIRED.has(commandId)) {
                const focused = await focusPythonEditor(state);

                if (!focused) {
                    report('Open a Python (.py) file in the editor first, then try again.');
                    return;
                }
            } else if (commandId === 'codescale-ai.runTests') {
                await focusPythonEditor(state);
            }

            await vscode.commands.executeCommand(commandId);

            report(
                'Finished. Results are in the CodeScale AI output panel or in a new editor tab. If you cancelled a prompt, nothing was run.'
            );
        } catch (error) {
            report('Error: ' + errorText(error));
        }
    }

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.optimizeWithAI', async () => {
            if (!panelBridge) {
                await vscode.commands.executeCommand('codescale-ai.openChat');
            }
            const bridge = panelBridge;
            if (!bridge) throw new Error('Could not open the CodeScale AI chat panel.');
            bridge.panel.reveal(vscode.ViewColumn.Beside);
            await bridge.waitUntilReady();
            const delivered = await bridge.openOptimizer();
            if (!delivered) throw new Error('The optimizer could not be opened in the chat panel.');
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.readWorkspace', async () => {
            const folders = vscode.workspace.workspaceFolders || [];

            if (!folders.length) {
                vscode.window.showWarningMessage(
                    'Open a workspace folder first.'
                );
                return;
            }

            const files = await vscode.workspace.findFiles(
                new vscode.RelativePattern(folders[0], '**/*'),
                '**/{node_modules,.git,.venv}/**',
                100
            );

            vscode.window.showInformationMessage(
                `Found ${files.length} files in ${folders[0].name}.`
            );
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.analyzeCurrentFile', async () => {
            try {
                const editor = vscode.window.activeTextEditor;

                if (!editor) {
                    throw new Error('Open a Python file in the editor first.');
                }

                const uri = editor.document.uri;

                const data = await vscode.window.withProgress(
                    {
                        location: vscode.ProgressLocation.Notification,
                        title: 'CodeScale AI is analyzing your file...',
                        cancellable: false
                    },
                    () => analyzeFile(uri)
                );

                publishAnalysisDiagnostics(uri, data);

                const summary = reportAnalysis(fileName(uri), data);

                recordHistory(vscode, {
                    type: 'analyze',
                    file: fileName(uri),
                    summary,
                    evidence: 'static'
                });

                output.show(true);

                vscode.window.showInformationMessage(
                    'CodeScale AI: ' + summary
                );
            } catch (error) {
                output.appendLine(errorText(error));
                output.show(true);

                vscode.window.showErrorMessage(
                    'CodeScale AI: ' + errorText(error)
                );
            }
        })
    );

    context.subscriptions.push(
        vscode.workspace.onDidCloseTextDocument(document => {
            diagnosticCollection.delete(document.uri);
        })
    );
}

function deactivate() {}

module.exports = { activate, deactivate, deriveNeeds };
return module.exports;
})();
} catch (e) { __CodeScaleFullError = e; }

(function () {
    const baseActivate = module.exports.activate;
    const baseDeactivate = module.exports.deactivate;
    module.exports.activate = function (context) {
        baseActivate(context);
        if (!__CodeScaleFull) {
            const msg = __CodeScaleFullError && __CodeScaleFullError.message ? __CodeScaleFullError.message.split('\n')[0] : 'unknown error';
            console.error('CodeScale AI (added features not loaded):', __CodeScaleFullError);
            vscode.window.showWarningMessage('CodeScale AI: the added features were skipped because a file is missing or broken: ' + msg);
            return;
        }
        try {
            __CodeScaleFull.activate(context);
        } catch (e) {
            console.error('CodeScale AI (added features):', e);
            vscode.window.showWarningMessage('CodeScale AI: some added features could not start: ' + (e && e.message ? e.message : e));
        }
    };
    module.exports.deactivate = function () {
        try { baseDeactivate(); } catch (e) { /* ignore */ }
        try { if (__CodeScaleFull) __CodeScaleFull.deactivate(); } catch (e) { /* ignore */ }
    };
    if (__CodeScaleFull) module.exports._internals = Object.assign({}, module.exports._internals, { deriveNeeds: __CodeScaleFull.deriveNeeds });
})();
