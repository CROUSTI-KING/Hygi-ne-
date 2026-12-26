// Repère une main qui va vers une poche, ou qui garde quelque chose après la caisse. Ne connaît ni l'écran ni la caméra : seulement des points et des heures (ms).
// Points MediaPipe : 11/12 épaules, 13/14 coudes, 15/16 poignets, 19/20 index, 23/24 hanches.
const SENS = { faible: .28, normale: .38, forte: .5 };
const HOLD = 300, HOLD_STRICT = 400, LOOKS = 12, TILL_WINDOW = 8000, COOLDOWN = 4000, HELD = 5000, DIRECT = 5000;
const inside = (z, p) => !!z && p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h;

function createDetector() {
  let tracks = [];
  const reset = () => { tracks = []; };
  // poses : tableau de 33 points normalisés ; asp = largeur / hauteur ; opt = {sens, zone, client, closed} ; zones = {x,y,w,h}|null
  // closed(poignet, coude, torse) : true si la main est fermée, false si ouverte, null si on ne la voit pas
  function step(poses, t, asp, opt) {
    const out = { alert: null, sur: false, hands: [] };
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
        if (inTill) { H.till = t; H.held = null; H.armed = true; H.look = { n: 0, seen: 0, shut: 0 }; H.vrai = opt.tiroir === true || !!opt.sansTiroir; }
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
            if (t - k.last > COOLDOWN) { k.last = t; out.alert = 'poche'; out.sur ||= !!H.vrai && t - H.till < DIRECT && !!L && L.shut >= 1 && L.shut / L.seen >= .5; } // sûr : tiroir vu ouvert, main vue fermée, droit vers la poche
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
            if (held && H.held.seen >= 4 && t - k.last > COOLDOWN) { k.last = t; out.alert ??= 'main'; out.sur ||= !!H.vrai; }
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
// Écart entre une case et sa référence, tolérant aux ombres et à la lumière : un simple changement de luminosité compte peu
function ecartOmbre(a, ref, i, gain) {
  const r = [0, 1, 2].map(c => ref[i + c] * gain[c]), n = r[0] ** 2 + r[1] ** 2 + r[2] ** 2 || 1, s = Math.max(.7, Math.min(1.4, (a[i] * r[0] + a[i + 1] * r[1] + a[i + 2] * r[2]) / n));
  return Math.hypot(a[i] - s * r[0], a[i + 1] - s * r[1], a[i + 2] - s * r[2]) + .4 * Math.abs(s - 1) * Math.sqrt(n);
}
// fermes : une ou plusieurs images du tiroir fermé (la première, puis les corrections). cache(i) : true si une personne couvre cette case.
// avant : la même zone il y a environ une demi-seconde. Un peu ouvert suffit, si le changement ne bouge pas.
// Réponse : true ouvert, false fermé, null zone trop cachée, undefined ça bouge.
function lireTiroir(cur, fermes, ouvert, cache, avant) {
  const ferme = fermes[0], voit = i => !cache?.(i / 3), gains = ref => [0, 1, 2].map(c => { const v = []; for (let i = 0; i < ref.length; i += 3) if (voit(i) && ref[i + c] > 12 && ecartRVB(ferme, ouvert, i) < 18) v.push(cur[i + c] / ref[i + c]); return v.length < 30 ? 1 : Math.max(.6, Math.min(1.6, v.sort((a, b) => a - b)[v.length >> 1])); });
  const u = casesUtiles(ferme, ouvert), g = fermes.map(gains), go = gains(ouvert); let vues = 0, change = 0, grand = 0, fixe = 0;
  for (const i of u) {
    if (!voit(i)) continue; vues++;
    const D = ecartRVB(ferme, ouvert, i), a = Math.min(...fermes.map((f, k) => ecartOmbre(cur, f, i, g[k]))); if (a < Math.max(38, .4 * D)) continue;
    change++; if (ecartOmbre(cur, ouvert, i, go) < Math.min(a, .45 * D)) grand++; if (avant && ecartRVB(cur, avant, i) < 25) fixe++;
  }
  if (vues < Math.max(6, u.length * .3)) return null;
  if (grand >= vues * .4 || fixe >= Math.max(6, vues * .09)) return true;
  return change <= Math.max(4, vues * .06) ? false : undefined;
}
// Les deux photos ont été prises dans le mauvais ordre : l'image, tiroir fermé, ressemble à celle du tiroir ouvert
function inverse(cur, ferme, ouvert) { const u = casesUtiles(ferme, ouvert); return u.filter(i => ecartRVB(cur, ouvert, i) < ecartRVB(cur, ferme, i)).length > u.length * .7; }
// Cases de la zone couvertes par une personne : tête, buste, bras et mains, un peu élargis
function couvert(poses, z, asp, n) {
  const traits = [];
  for (const p of poses) {
    const t = Math.hypot((p[11].x + p[12].x - p[23].x - p[24].x) / 2 * asp, (p[11].y + p[12].y - p[23].y - p[24].y) / 2), l = (a, b, r) => traits.push([a.x * asp, a.y, b.x * asp, b.y, r * t]);
    for (const [e, c, w, d] of [[11, 13, 15, 19], [12, 14, 16, 20]]) { l(p[e], p[c], .2); l(p[c], p[w], .2); l(p[w], { x: p[d].x * 1.6 - p[w].x * .6, y: p[d].y * 1.6 - p[w].y * .6 }, .2); }
    l(p[11], p[24], .35); l(p[12], p[23], .35); l(p[0], p[0], .35);
  }
  return i => { const x = (z.x + (i % n + .5) / n * z.w) * asp, y = z.y + ((i / n | 0) + .5) / n * z.h;
    return traits.some(([a, b, c, d, r]) => { const X = c - a, Y = d - b, k = Math.max(0, Math.min(1, ((x - a) * X + (y - b) * Y) / (X * X + Y * Y || 1))); return Math.hypot(x - a - k * X, y - b - k * Y) < r; }); };
}
if (typeof module !== 'undefined') module.exports = { createDetector, lireTiroir, tiroirLisible, couvert, inverse };
