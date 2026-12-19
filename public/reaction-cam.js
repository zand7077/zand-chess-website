/* Full-body animated reaction-cam scene (see reaction-cam.css). */
window.ReactionCam = { markup: () => `<svg class="rcs" viewBox="0 0 320 220" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<defs>
  <linearGradient id="rcWall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9c0b2"/><stop offset="1" stop-color="#a99f8f"/></linearGradient>
  <radialGradient id="rcLamp"><stop offset="0" stop-color="#ffe49a" stop-opacity=".95"/><stop offset="1" stop-color="#ffcf5e" stop-opacity="0"/></radialGradient>
  <linearGradient id="rcBeam" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff6d6" stop-opacity=".55"/><stop offset="1" stop-color="#fff6d6" stop-opacity="0"/></linearGradient>
</defs>
<g class="rc-bg">
  <rect width="320" height="190" fill="url(#rcWall)"/>
  <g class="rc-window"><rect x="196" y="22" width="86" height="76" rx="3" fill="#8fb7d9"/><path d="M239 22 v76 M196 60 h86" stroke="#f4f1ea" stroke-width="4"/><rect x="196" y="22" width="86" height="76" rx="3" fill="none" stroke="#f4f1ea" stroke-width="5"/>
    <path class="rc-beam" d="M200 98 L282 98 L250 190 L150 190z" fill="url(#rcBeam)"/></g>
  <g class="rc-curtain"><path d="M180 18 q10 40 0 84 h14 q8 -42 0 -84z" fill="#7d4f55"/><path d="M290 18 q-10 40 0 84 h-14 q-8 -42 0 -84z" fill="#7d4f55"/></g>
  <g class="rc-poster"><rect x="26" y="26" width="46" height="58" rx="2" fill="#f1ead8" stroke="#6a5a48" stroke-width="2"/><path d="M36 74 l10 -34 l10 34z M42 74 v-30 h8" fill="#2d3a55" opacity=".85"/><rect x="34" y="34" width="30" height="4" fill="#b8473f"/></g>
  <circle class="rc-lampglow" cx="104" cy="52" r="48" fill="url(#rcLamp)"/>
  <g class="rc-lamp"><rect x="94" y="48" width="20" height="26" rx="4" fill="#ffd86b"/><rect x="100" y="74" width="8" height="26" fill="#4a3a30"/><rect x="92" y="98" width="24" height="5" rx="2" fill="#4a3a30"/></g>
  <g class="rc-shelfgroup"><rect x="236" y="116" width="74" height="6" fill="#5b4636"/>
    <g class="rc-king1"><rect x="244" y="92" width="10" height="24" rx="3" fill="#1d1b1b"/><circle cx="249" cy="88" r="5" fill="#1d1b1b"/><rect x="247.5" y="78" width="3" height="8" fill="#1d1b1b"/></g>
    <g class="rc-king2"><rect x="268" y="98" width="10" height="18" rx="3" fill="#2a2a2a"/><circle cx="273" cy="94" r="4.5" fill="#2a2a2a"/></g>
    <g class="rc-king3"><rect x="290" y="100" width="9" height="16" rx="3" fill="#f0ebdd" stroke="#bdb6a4"/><circle cx="294.5" cy="96" r="4" fill="#f0ebdd" stroke="#bdb6a4"/></g></g>
  <rect y="186" width="320" height="34" fill="#7b6a58"/><rect y="186" width="320" height="4" fill="#65564a"/>
  <ellipse class="rc-rug" cx="160" cy="205" rx="110" ry="12" fill="#5d3a40" opacity=".65"/>
</g>
<g class="rc-chair"><g class="rc-chairroll">
  <rect x="136" y="84" width="48" height="50" rx="12" fill="#25272c"/>
  <rect x="127" y="130" width="66" height="12" rx="6" fill="#2e3036"/>
  <rect x="157" y="142" width="6" height="30" fill="#4a4d55"/>
  <path d="M126 180 h68 M160 172 l-34 8 M160 172 l34 8" stroke="#4a4d55" stroke-width="5" stroke-linecap="round"/>
  <circle cx="126" cy="183" r="4" fill="#15161a"/><circle cx="194" cy="183" r="4" fill="#15161a"/><circle cx="160" cy="183" r="4" fill="#15161a"/>
</g></g>
<ellipse class="rc-shadow" cx="160" cy="188" rx="34" ry="5" fill="#000" opacity=".25"/>
<g class="rc-all"><g class="rc-legs">
  <g class="rc-legL"><rect x="139" y="104" width="15" height="76" rx="7" fill="#2f3646"/><path d="M134 178 q10 -6 21 0 v6 h-21z" fill="#f2f2f0"/><rect x="133" y="182" width="23" height="5" rx="2.5" fill="#d9d9d6"/></g>
  <g class="rc-legR"><rect x="166" y="104" width="15" height="76" rx="7" fill="#2f3646"/><path d="M165 178 q10 -6 21 0 v6 h-21z" fill="#f2f2f0"/><rect x="164" y="182" width="23" height="5" rx="2.5" fill="#d9d9d6"/></g>
</g>
<g class="rc-up">
  <g class="rc-torso"><path d="M127 66 q33 -8 66 0 q8 22 5 46 q-38 6 -76 0 q-3 -24 5 -46z" fill="#8a1c24"/><path d="M143 66 q17 14 34 0 q-5 18 -17 20 q-12 -2 -17 -20z" fill="#6e141b"/><path d="M152 80 l1 20 M168 80 l-1 20" stroke="#3b0a0e" stroke-width="2.4" stroke-linecap="round"/><rect x="152" y="104" width="16" height="5" rx="2.5" fill="#6e141b" opacity=".0"/></g>
  <g class="rc-armL"><g class="rc-uarmL"><path d="M129 68 q-10 4 -11 22 l-1 8 h14 l1 -8 q0 -14 4 -20z" fill="#8a1c24"/></g>
    <g class="rc-forearmL"><path d="M117 96 h14 l-1 20 h-12z" fill="#8a1c24"/><circle cx="124" cy="121" r="7.5" fill="#efc9a8"/></g></g>
  <g class="rc-armR"><g class="rc-uarmR"><path d="M191 68 q10 4 11 22 l1 8 h-14 l-1 -8 q0 -14 -4 -20z" fill="#8a1c24"/></g>
    <g class="rc-forearmR"><path d="M189 96 h14 l1 20 h-12z" fill="#8a1c24"/><circle cx="196" cy="121" r="7.5" fill="#efc9a8"/></g></g>
  <rect x="152" y="54" width="16" height="16" rx="6" fill="#e3b995"/>
  <g class="rc-head">
    <g class="rc-backhead"><ellipse cx="160" cy="42" rx="21" ry="25" fill="#2b2220"/><ellipse cx="140" cy="46" rx="4" ry="6" fill="#e3b995"/><ellipse cx="180" cy="46" rx="4" ry="6" fill="#e3b995"/><path d="M146 66 q14 10 28 0 l0 -6 q-14 6 -28 0z" fill="#e3b995"/></g>
    <g class="rc-face">
    <ellipse cx="140" cy="44" rx="4.2" ry="6.5" fill="#e3b995"/><ellipse cx="180" cy="44" rx="4.2" ry="6.5" fill="#e3b995"/>
    <ellipse cx="160" cy="43" rx="20" ry="24" fill="#efc9a8"/>
    <path d="M139.500 41 q-3.500 -24 20.500 -25 q24 1 20.500 25 q-1 -9 -5 -13 q-4 -5 -15.500 -5 q-11.500 0 -15.500 5 q-4 4 -5 13z" fill="#2b2220"/>
    <path d="M142 24 q2 -14 18 -14 q18 -1 18 14 q-8 -8 -18 -7 q-12 0 -18 7z" fill="#2b2220"/>
    <path d="M146 15 q6 -11 17 -9 q-8 2 -12 9z M163 6 q11 -3 17 7 q-8 -4 -17 -3z" fill="#3a2d29"/>
    <path d="M139.500 40 q-1 -8 2 -14 l3 2 q-3 6 -2 12z M180.500 40 q1 -8 -2 -14 l-3 2 q3 6 2 12z" fill="#2b2220"/>
    <g class="rc-brows"><path d="M146 36 q6 -3 12 0 M163 36 q6 -3 12 0" stroke="#2b2220" stroke-width="2.6" fill="none" stroke-linecap="round"/></g>
    <g class="rc-eyes"><g class="rc-eyeL"><ellipse cx="152" cy="43" rx="4.6" ry="3.2" fill="#fff"/><circle class="rc-pupil" cx="152" cy="43" r="2" fill="#3a2418"/></g>
      <g class="rc-eyeR"><ellipse cx="168" cy="43" rx="4.6" ry="3.2" fill="#fff"/><circle class="rc-pupil" cx="168" cy="43" r="2" fill="#3a2418"/></g></g>
    <g fill="#ffffff2a" stroke="#f2f0ea" stroke-width="1.8"><rect x="143" y="37" width="17" height="11" rx="3.5"/><rect x="160" y="37" width="17" height="11" rx="3.5"/><path d="M160 41 h0" /><path d="M143 40 l-4 -1 M177 40 l4 -1" fill="none"/></g>
    <path d="M160 44 q-2 6 -3 8 q3 2 6 0" stroke="#c9996f" stroke-width="1.6" fill="none" stroke-linecap="round"/>
    <g class="rc-mouth-smile"><path d="M153 60.500 q7 1.500 14 0" stroke="#7a4338" stroke-width="2" fill="none" stroke-linecap="round"/></g>
    <g class="rc-mouth-open"><ellipse cx="160" cy="61" rx="8" ry="9" fill="#5a1d22"/><path d="M153 55 q7 5 14 0 q-7 -1 -14 0z" fill="#fff"/><ellipse cx="160" cy="66" rx="4.5" ry="2.8" fill="#c55a5a"/></g>
    <path d="M150 55 q10 -5 20 0 q-3 3 -7 2 q-3 -2 -6 0 q-4 1 -7 -2z" fill="#2b2220"/>
    <path d="M154 66 q6 9 12 0 q-1 8 -6 9 q-5 -1 -6 -9z" fill="#2b2220"/>
    </g>
  </g>
</g></g>
<g class="rc-desk">
  <rect x="92" y="132" width="136" height="55" fill="#7a5539"/><rect x="92" y="132" width="136" height="5" fill="#5f4129"/>
  <rect x="100" y="142" width="56" height="38" rx="3" fill="#86603f" stroke="#5f4129" stroke-width="2"/><rect x="164" y="142" width="56" height="38" rx="3" fill="#86603f" stroke="#5f4129" stroke-width="2"/><rect x="120" y="158" width="16" height="4" rx="2" fill="#d9c7a3"/><rect x="184" y="158" width="16" height="4" rx="2" fill="#d9c7a3"/>
  <rect x="88" y="124" width="144" height="10" rx="3" fill="#8a6244"/><rect x="88" y="124" width="144" height="3" rx="1.500" fill="#a37652"/>
  <g class="rc-monitor"><rect x="100" y="88" width="46" height="30" rx="3" fill="#1b1c20"/><rect x="119" y="118" width="8" height="6" fill="#3a3c44"/><circle cx="123" cy="103" r="3" fill="#2b2d33"/></g>
  <rect x="150" y="119" width="30" height="5" rx="2" fill="#2a2c32"/>
  <g class="rc-mug"><rect x="200" y="112" width="11" height="12" rx="2" fill="#f1ead8"/><path d="M211 115 q5 2 0 6" stroke="#f1ead8" stroke-width="2" fill="none"/></g>
  <g class="rc-minboard"><rect x="184" y="118" width="14" height="6" fill="#b58863"/><rect x="187" y="116" width="3" height="3" fill="#222"/></g>
</g>
</svg>` };
