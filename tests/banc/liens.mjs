// Adresse de chaque épisode chez chaque lecteur, par la fonction du site lui-même.
//   node tests/banc/liens.mjs sortie.json my-hero-academia/saison2:1-4,16 frieren/saison1:1-3
// --par-numero : les épisodes sont cherchés par leur nom (« Episode 12 »), pas par leur place ; un hors-série décale la liste
import fs from 'node:fs';
import { ouvrirHelium, attendre } from './helium.mjs';

const parNumero = process.argv.includes('--par-numero');
const [sortie, ...demandes] = process.argv.slice(2).filter((x) => x !== '--par-numero');
const resultat = fs.existsSync(sortie) ? JSON.parse(fs.readFileSync(sortie, 'utf8')) : {};
const h = await ouvrirHelium({ limiteSec: 55 + demandes.length * 12 });

function etendre(liste) {
  return liste.split(',').flatMap((x) => {
    const [a, b = a] = x.split('-').map(Number);
    return Array.from({ length: b - a + 1 }, (_, i) => a + i);
  });
}

try {
  for (const demande of demandes) {
    const [chemin, liste] = demande.split(':');
    const [serie, saison, langue = 'vostfr'] = chemin.split('/');
    const cle = `${serie}/${saison}/${langue}`;
    await h.aller(`https://anime-sama.tv/catalogue/${cle}/`);
    let pret = false;
    for (let i = 0; i < 60 && !pret; i++) {
      await attendre(500);
      pret = await h.js(h.page, `typeof resoudreLien === 'function' && Array.isArray(window.eps1) && document.getElementById('selectEpisodes')?.options.length > 0`);
    }
    if (!pret) {
      console.log(cle, '| page pas prête :', await h.js(h.page, 'document.title'));
      continue;
    }
    const r = await h.js(h.page, `(async () => {
      const demandes = ${JSON.stringify(etendre(liste))};
      const lecteurs = [...document.querySelectorAll('#selectLecteurs option')].map((o) => o.textContent.replace(/^.*·\\s*/, '').trim());
      const episodes = {};
      const noms = [...document.getElementById('selectEpisodes').options].map((o) => Number(o.text.trim().match(/^[ÉE]pisode 0*(\\d+)$/i)?.[1]));
      for (const e of demandes) {
        const place = ${parNumero} ? (noms.filter((n) => n === e).length === 1 ? noms.indexOf(e) : -1) : e - 1;
        if (place < 0) continue;
        episodes[e] = {};
        await Promise.all(lecteurs.map((nom, k) => new Promise((fini) => {
          const brut = window['eps' + (k + 1)]?.[place];
          if (!brut) return fini();
          setTimeout(fini, 8000);
          const garder = (u) => { if (u) episodes[e][nom] = u; fini(); };
          brut.startsWith('lien:') ? resoudreLien(brut, garder) : garder(brut);
        })));
      }
      return {
        titre: document.getElementById('titreOeuvre')?.textContent.trim(),
        total: document.getElementById('selectEpisodes').options.length,
        noms: [...document.getElementById('selectEpisodes').options].map((o) => o.text).filter((x) => !/^[ÉE]pisode \\d+$/i.test(x)).slice(0, 5),
        suivante: window.ctSaisonSuivante?.url || null,
        lecteurs, episodes
      };
    })()`, 60000);
    if (!r) { console.log(cle, '| rien'); continue; }
    const avant = resultat[cle]?.episodes || {};
    resultat[cle] = { ...r, episodes: { ...avant, ...r.episodes } };
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    console.log(cle, '|', r.titre, '|', r.total, 'épisodes |', r.lecteurs.join(', '), r.noms.length ? `| noms ${r.noms}` : '');
  }
} finally {
  h.fermer();
}
process.exit(0);
