// Repère une main qui va vers une poche, ou qui garde quelque chose après la caisse. Ne connaît ni l'écran ni la caméra : seulement des points et des heures (ms).
// Points MediaPipe : 11/12 épaules, 13/14 coudes, 15/16 poignets, 19/20 index, 23/24 hanches.
const SENS = { faible: .28, normale: .38, forte: .5 };
const HOLD = 300, HOLD_STRICT = 400, LOOKS = 12, TILL_WINDOW = 8000, COOLDOWN = 4000, HELD = 3000;
const inside = (z, p) => !!z && p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h;

function createDetector() {
  let tracks = [];
  const reset = () => { tracks = []; };
  // poses : tableau de 33 points normalisés ; asp = largeur / hauteur ; opt = {sens, zone, client, closed} ; zones = {x,y,w,h}|null
  // closed(poignet, coude, torse) : true si la main est fermée, false si ouverte, null si on ne la voit pas
  function step(poses, t, asp, opt) {
    const out = { alert: null, hands: [] };
    const d = (a, b) => Math.hypot((a.x - b.x) * asp, a.y - b.y);
    tracks = tracks.filter(k => t - k.t < 2000);
    const free = new Set(tracks);
    for (const p of poses) {
      const hip = { x: (p[23].x + p[24].x) / 2, y: (p[23].y + p[24].y) / 2 };
      const sh = { x: (p[11].x + p[12].x) / 2, y: (p[11].y + p[12].y) / 2 };
      const torso = d(hip, sh);
      if (torso < .05) continue;
      let k = null, best = torso * 1.2;
      for (const c of free) { const q = d(c.hip, hip); if (q < best) { best = q; k = c; } }
      if (k) free.delete(k); else { k = { h: [{}, {}], last: -1e9 }; tracks.push(k); }
      k.hip = hip; k.t = t;
      [[13, 15], [14, 16]].forEach(([e, w], i) => {
        const E = p[e], W = p[w], H = k.h[i], S = p[11 + i], z = opt.zone;
        const seen = q => (q.visibility ?? 1);
        if (seen(W) < .4) { H.since = null; return; }
        const inTill = opt.tiroir !== false && (inside(z, W) || inside(z, p[19 + i])); // tiroir fermé : rien n'a pu être pris
        if (inTill) { H.till = t; H.held = null; H.armed = true; H.look = { n: 0, seen: 0, shut: 0 }; }
        else if (inside(opt.client, W) || inside(opt.client, p[19 + i])) { H.held = null; H.armed = false; H.look = { n: 0, seen: 0, shut: 0 }; } // argent rendu au client : on regarde de nouveau la main après
        const hips = [p[23], p[24]].filter(q => seen(q) >= .3);
        const near = hips.length > 0 && Math.min(...hips.map(q => Math.min(d(W, q), d(p[19 + i], q)))) < SENS[opt.sens] * torso;
        // Bras ballant : le coude est presque droit, la main n'est pas dans la poche.
        const a = [(S.x - E.x) * asp, S.y - E.y], b = [(W.x - E.x) * asp, W.y - E.y];
        const ang = Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b) || 1)))) * 180 / Math.PI;
        const pocket = near && ang < 155;
        const afterTill = !z || (H.till != null && t - H.till < TILL_WINDOW);
        // Dans le doute on alerte : en « normale », seule une main vue ouverte plusieurs fois de suite est écartée (un billet se tient souvent du bout des doigts). En « faible », il faut l'avoir vue fermée.
        const strict = opt.sens !== 'forte' && !!z && !!opt.closed, L = H.look;
        const vide = strict && !!L && (opt.sens === 'faible' ? !L.seen || L.shut / L.seen < .5 : L.seen >= 3 && L.shut / L.seen < .25);
        if (!pocket) { H.since = null; H.done = false; }
        else {
          H.since ??= t;
          if (afterTill && !vide && !H.done && t - H.since >= (strict ? HOLD_STRICT : HOLD)) {
            H.done = true;
            if (t - k.last > COOLDOWN) { k.last = t; out.alert = 'poche'; }
          }
        }
        // Main sortie de la caisse et restée fermée, sans passer par le client
        let held = false, c = null;
        const regarde = strict && L && !inTill && !pocket && afterTill && L.n < LOOKS, tenue = z && H.armed && !inTill && opt.closed;
        if (regarde || tenue) c = opt.closed(W, E, torso);
        if (regarde) { L.n++; if (c != null) { L.seen++; if (c) L.shut++; } }
        if (z && H.armed && !inTill && opt.closed) {
          H.held ??= { t, seen: 0, shut: 0 };
          if (c != null) { H.held.seen++; if (c) H.held.shut++; }
          held = H.held.shut >= 2 && H.held.shut / H.held.seen >= .7;
          if (t - H.held.t >= HELD) {
            H.armed = false;
            if (held && H.held.seen >= 4 && t - k.last > COOLDOWN) { k.last = t; out.alert ??= 'main'; }
          }
        }
        out.hands.push({ x: W.x, y: W.y, pocket: pocket && afterTill && !vide, held, till: !!z && afterTill });
      });
    }
    return out;
  }
  return { step, reset };
}

// Tiroir ouvert ou fermé : on compare la zone à deux images de référence prises sur place (tableaux R,V,B de même taille).
// Seules les cases qui changent entre les deux comptent ; une case cachée par une main ne ressemble à aucune des deux et ne vote pas.
const ecartRVB = (a, b, i, o) => Math.hypot(a[i] - b[i] - (o ? o[0] : 0), a[i + 1] - b[i + 1] - (o ? o[1] : 0), a[i + 2] - b[i + 2] - (o ? o[2] : 0));
function casesUtiles(ferme, ouvert) { const l = []; for (let i = 0; i < ferme.length; i += 3) if (ecartRVB(ferme, ouvert, i) >= 45) l.push(i); return l; }
const tiroirLisible = (ferme, ouvert) => casesUtiles(ferme, ouvert).length >= ferme.length / 3 * .06;
function lireTiroir(cur, ferme, ouvert) {
  const lum = [0, 1, 2].map(c => { const v = []; for (let i = 0; i < ferme.length; i += 3) if (ecartRVB(ferme, ouvert, i) < 18) v.push(cur[i + c] - ferme[i + c]); return v.length < 30 ? 0 : Math.max(-40, Math.min(40, v.sort((a, b) => a - b)[v.length >> 1])); });
  const u = casesUtiles(ferme, ouvert); let o = 0, f = 0;
  for (const i of u) { const a = ecartRVB(cur, ferme, i, lum), b = ecartRVB(cur, ouvert, i, lum); if (Math.min(a, b) > .6 * ecartRVB(ferme, ouvert, i)) continue; if (b < a) o++; else f++; }
  const n = o + f; if (n < Math.max(6, u.length * .3)) return null;
  return o / n >= .65 ? true : o / n <= .35 ? false : null;
}
if (typeof module !== 'undefined') module.exports = { createDetector, lireTiroir, tiroirLisible };
