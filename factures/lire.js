// Trouve le fournisseur, les montants, les dates et les articles dans le texte lu sur une facture.
// Ne devine pas : ce qui n'est pas trouvé reste vide, l'utilisateur complète.
(function (g) {
  const MONTANT = /-?(?:\d{1,3}(?:[  .]\d{3})+|\d+)[.,]\d{2}(?![\d.,]*\d)/g;
  const sansAccent = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nombre = s => {
    s = String(s ?? '').replace(/[\s€]/g, ''); if (!s) return null;
    const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
    if (c > -1 && d > -1) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else s = s.replace(',', '.');
    if (/^-?\d{1,3}(\.\d{3})+\.\d{2}$/.test(s)) s = s.slice(0, -3).replace(/\./g, '') + s.slice(-3);
    return /^-?\d+(\.\d+)?$/.test(s) ? Math.round(s * 100) / 100 : null;
  };
  const montants = l => (l.replace(/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/g, ' ').replace(/\d+(?:[.,]\d+)?\s*%/g, ' ').match(MONTANT) || []).map(nombre).filter(x => x != null);
  const MOIS = ['janv', 'fevr', 'mars', 'avri', 'mai', 'juin', 'juil', 'aout', 'sept', 'octo', 'nove', 'dece'];
  const dates = l => {
    const r = [], t = sansAccent(l), p = n => String(n).padStart(2, '0');
    const add = (i, j, m, a) => { a = +a; if (a < 100) a += 2000; const d = new Date(a, m - 1, j); if (a > 2014 && a < 2100 && d.getMonth() === m - 1 && d.getDate() === +j) r.push([i, `${a}-${p(m)}-${p(j)}`]); };
    for (const x of t.matchAll(/(?<!\d)(\d{1,2})\s?[./-]\s?(\d{1,2})\s?[./-]\s?(\d{4}|\d{2})(?!\d)/g)) add(x.index, x[1], +x[2], x[3]);
    for (const x of t.matchAll(/(?<!\d)(\d{1,2})(?:er)?\s+([a-z]{3,9})\.?\s+(\d{4})/g)) { const m = MOIS.findIndex(k => x[2].startsWith(k) || (x[2].length === 3 && k.startsWith(x[2]))); if (m >= 0) add(x.index, x[1], m + 1, x[3]); }
    return r.sort((a, b) => a[0] - b[0]).map(x => x[1]);
  };
  // haut : seconde lecture de la page, plus sûre pour le haut, où le nom du fournisseur est écrit en grand
  function lireFacture(texte, connus, haut) {
    const couper = t => String(t || '').split(/\r?\n/).map(x => x.replace(/[|_~]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean), l = couper(texte), h = couper(haut), n = l.map(sansAccent), r = {};
    // Montant écrit sur la même ligne que le mot, sinon juste en dessous
    const pres = i => { const m = montants(l[i]); if (m.length) return m[m.length - 1]; const b = i + 1 < l.length && !/[a-z]{3}/.test(n[i + 1]) ? montants(l[i + 1]) : []; return b.length ? b[b.length - 1] : null; };
    const cherche = res => { for (const re of res) for (let i = n.length - 1; i >= 0; i--) if (re.test(n[i])) { const v = pres(i); if (v != null) return v; } return null; };
    const HT = /\b(total|montant|net)\b.*\bh\.?t\b/, ht = cherche([/\btotal\b.*\bh\.?t\b/, HT]);
    r.ttc = cherche([/net a payer/, /(total|montant)\s*(general\s*)?t\.?\s?t\.?\s?c/, /(total|montant|reste|solde)\s*(a payer|du\b)/, /\bttc\b/]);
    // « Total » seul peut être un titre de colonne : le montant doit être sur la même ligne
    if (r.ttc == null) for (let i = n.length - 1; i >= 0 && r.ttc == null; i--) if (/^total(?!.*\b(ht|tva|h\.t)\b)/.test(n[i])) r.ttc = montants(l[i]).pop() ?? null;
    const tva = cherche([/(total|montant)\s*(de la\s*)?t\.?v\.?a/]);
    if (r.ttc != null) {
      if (ht != null && Math.abs(ht) < Math.abs(r.ttc) && r.ttc / ht < 1.21) r.tva = Math.round((r.ttc - ht) * 100) / 100;
      else if (tva != null && Math.abs(tva) < Math.abs(r.ttc) * .17) r.tva = tva;
    }
    const EC = /echeance|payable|a regler|a payer (avant|le)|date limite|reglement (le|au|avant)/, AUTRE = /livraison|commande|\bbl\b|bon de|naissance|valid/;
    let i = n.findIndex((x, k) => EC.test(x) && (dates(l[k]).length || dates(l[k + 1] || '').length));
    if (i >= 0) { const d = dates(l[i].slice(Math.max(0, n[i].search(EC)))); r.echeance = d[0] || dates(l[i])[0] || dates(l[i + 1])[0]; }
    // On ignore ce qui suit « échéance » : la date de la facture peut être écrite avant, sur la même ligne
    const avant = k => { const p = n[k].search(EC); return p < 0 ? n[k] : n[k].slice(0, p); };
    for (const f of [x => /\bdate\b|facture/.test(x) && !AUTRE.test(x), x => !AUTRE.test(x)]) {
      for (let k = 0; k < l.length && !r.date; k++) if (f(avant(k)) && !(k && EC.test(n[k - 1]) && !dates(l[k - 1]).length)) r.date = dates(avant(k))[0];
      if (r.date) break;
    }
    if (r.date && r.echeance && r.echeance < r.date) delete r.echeance;
    for (const x of l) { const m = /factur\w*\s*(?:n\s?[°ºo*]\.?|num[ée]ro|nr|#|:|-)\s*:?\s*([a-z0-9][\w\/-]{2,24})/i.exec(x) || /(?:n\s?[°º]|num[ée]ro)\s*(?:de\s+)?facture\s*:?\s*([a-z0-9][\w\/-]{2,24})/i.exec(x); if (m && /\d/.test(m[1]) && !dates(m[1]).length) { r.numero = m[1]; break; } }
    const plat = ' ' + [...h.map(sansAccent), ...n].join(' ').replace(/[^a-z0-9]+/g, ' ') + ' ';
    r.fournisseur = (connus || []).filter(c => { const k = sansAccent(c).replace(/[^a-z0-9]+/g, ' ').trim(); return k.length > 2 && plat.includes(' ' + k + ' '); }).sort((a, b) => b.length - a.length)[0];
    if (!r.fournisseur) {
      const tete = [...h, ...l].slice(0, 14).filter(x => !montants(x).length && /[A-ZÀ-Ý]{3}|[A-Za-zÀ-ÿ]{4}/.test(x) && (x.match(/[a-zà-ÿ]/gi) || []).length >= 3 && !/facture|date|[ée]ch[ée]ance|r[èe]glement|d[ée]signation|montant|total|client|page|chicken|crousti|livr|adresse|avenue|\brue\b|boulevard|t[ée]l|siret|@|www|n°/i.test(x) && !/\d{5}/.test(x));
      r.fournisseur = (tete.find(x => /\b(sarl|sas|sasu|eurl|s\.a\.?s?)\b/i.test(x)) || tete[0] || '').replace(/^[^\wÀ-ÿ]+|[^\wÀ-ÿ.)]+$/g, '').slice(0, 80) || undefined;
    }
    const FIN = /\btotal\b|net a payer|\bh\.?t\b.*\btva\b.*\bttc\b/, NON = /tva|total|montant|siret|capital|iban|bic|tel|page|echeance|remise|acompte|reglement|date/, art = [];
    for (let k = 0; k < l.length; k++) {
      if (art.length && FIN.test(n[k])) break;
      if (!NON.test(n[k]) && !dates(l[k]).length && montants(l[k]).length && (l[k].match(/[a-zà-ÿ]/gi) || []).length >= 3) art.push(l[k]);
    }
    r.detail = art.join('\n').slice(0, 19000) || undefined;
    for (const k in r) if (r[k] == null) delete r[k];
    return r;
  }
  g.nombre = nombre; g.lireFacture = lireFacture;
  if (typeof module !== 'undefined') module.exports = { nombre, lireFacture };
})(typeof window !== 'undefined' ? window : globalThis);
