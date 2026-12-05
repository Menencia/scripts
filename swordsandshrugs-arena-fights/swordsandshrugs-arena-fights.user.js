// ==UserScript==
// @name         Swords & Shrugs — Suivi des combats
// @namespace    swordsandshrugs-arena-fights
// @version      3.3
// @description  Enregistre tes défis dans l'arène et leur résultat, classe les adversaires par chance de victoire, synchronise via un gist GitHub
// @match        https://swordsandshrugs.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @connect      api.github.com
// @connect      gist.githubusercontent.com
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/Menencia/scripts/main/swordsandshrugs-arena-fights/swordsandshrugs-arena-fights.user.js
// @downloadURL  https://raw.githubusercontent.com/Menencia/scripts/main/swordsandshrugs-arena-fights/swordsandshrugs-arena-fights.user.js
// ==/UserScript==

(function () {
  'use strict';

  // Fonctionnement :
  //  1. Onglet Combat de l'arène : un clic sur « Défier » enregistre l'adversaire
  //     (nom, classe, niveau, difficulté Coriace / À votre mesure / Abordable, points).
  //  2. Un bandeau reste affiché, sur toutes les pages, jusqu'à ce que tu indiques le vainqueur.
  //  3. Le rapport (bouton en bas à droite) et les badges sur les cartes d'adversaires
  //     se basent sur ces résultats.
  //  4. Synchronisation facultative entre ordinateurs via un gist GitHub privé
  //     (à activer depuis le rapport avec un jeton GitHub « gist »).

  // ===================== RÉGLAGES =====================
  const CONFIG = {
    joursConserves: 10, // les combats plus anciens sont supprimés automatiquement
    // Les 3 types de classe, d'après l'illustration de l'adversaire (/media/art/hero/<type>/…)
    nomsTypes: { warrior: 'Guerrier', mage: 'Mage', rogue: 'Voleur' },
    adversairesAffiches: 10, // dans le rapport : les N adversaires affrontés le plus récemment
  };
  // ===================================================

  const DIFFICULTES = ['Coriace', 'À votre mesure', 'Abordable'];
  const TYPES = Object.keys(CONFIG.nomsTypes);
  const nomType = (t) => CONFIG.nomsTypes[t] || '?';
  const DIFF_CLASSE = { 'is-stronger': 'Coriace', 'is-even': 'À votre mesure', 'is-weaker': 'Abordable' };

  // ---------- Utilitaires ----------
  const num = (t) => {
    const m = String(t || '').replace(/[\s  ]/g, '').match(/-?\d+(?:[.,]\d+)?/);
    return m ? parseFloat(m[0].replace(',', '.')) : NaN;
  };
  const ok = (v) => Number.isFinite(v);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pct = (x) => `${Math.round(x * 100)} %`;
  const cls = (chance) => (chance >= 0.6 ? 'pos' : chance <= 0.4 ? 'neg' : '');
  function depuis(ts) {
    const min = (Date.now() - ts) / 60000;
    if (min < 60) return `${Math.max(1, Math.round(min))} min`;
    if (min < 1440) return `${Math.round(min / 60)} h`;
    return `${Math.round(min / 1440)} j`;
  }

  // ---------- Mémoire (localStorage) ----------
  const CLE_COMBATS = 'snsr-combats-v1'; // résultats, du plus récent au plus ancien
  const CLE_DEFIS = 'snsr-defis-en-cours'; // défis lancés dont le vainqueur n'est pas encore indiqué
  // Les données issues de l'historique de l'arène ne sont plus utilisées
  for (const k of ['snsr-historique-v1', 'snsr-historique-v2', 'snsr-dedoublonne-v1', 'snsr-dedoublonne-v2']) localStorage.removeItem(k);

  // Suppressions (« c:id » combat, « d:id » défi), gardées pour les propager aux autres ordinateurs
  const CLE_SUPPR = 'snsr-supprimes';

  const lire = (cle) => { try { return JSON.parse(localStorage.getItem(cle)) || []; } catch { return []; } };
  const ecrireBrut = (cle, v) => localStorage.setItem(cle, JSON.stringify(v));
  // Toute modification locale déclenche une synchronisation (si elle est activée)
  const ecrire = (cle, v) => { ecrireBrut(cle, v); programmerSync(); };
  const nouvelId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  function supprimer(cles) {
    const s = lire(CLE_SUPPR);
    const deja = new Set(s.map((x) => x.k));
    for (const k of cles) if (!deja.has(k)) s.push({ k, ts: Date.now() });
    ecrire(CLE_SUPPR, s);
  }

  // Les combats enregistrés avant la synchronisation reçoivent un identifiant
  for (const cle of [CLE_COMBATS, CLE_DEFIS]) {
    const liste = lire(cle);
    if (liste.some((c) => !c.id)) ecrireBrut(cle, liste.map((c) => (c.id ? c : { ...c, id: `${c.ts}-${c.nom}` })));
  }

  // Ne garde que les CONFIG.joursConserves derniers jours
  const limiteConservation = () => Date.now() - CONFIG.joursConserves * 86400000;
  function purger() {
    const limite = limiteConservation();
    for (const cle of [CLE_COMBATS, CLE_DEFIS, CLE_SUPPR]) {
      const liste = lire(cle);
      const recents = liste.filter((c) => c.ts >= limite);
      if (recents.length !== liste.length) ecrireBrut(cle, recents);
    }
  }
  purger();
  // Un même adversaire rencontré dans plusieurs difficultés compte comme autant d'adversaires
  // différents (bilan, badge, rapport). Le niveau n'en fait pas partie : il change avec le temps.
  const cleAdversaire = (e) => `${e.nom} · ${e.classe} · ${e.difficulte}`;

  // ---------- Lecture d'une carte d'adversaire ----------
  function lireCarte(article) {
    const nom = article.querySelector('.opponent-name strong')?.textContent.trim() || '?';
    const meta = article.querySelector('.opponent-meta')?.textContent || '';
    const parts = meta.split('·').map((s) => s.trim());
    const classe = parts.find((p) => !/niv\./i.test(p)) || '?';
    const niveau = num(parts.find((p) => /niv\./i.test(p)));
    const tag = article.querySelector('.opponent-tag');
    const difficulte = (tag && Object.entries(DIFF_CLASSE).find(([c]) => tag.classList.contains(c))?.[1]) ||
      DIFFICULTES.find((d) => tag?.textContent.trim().toLowerCase() === d.toLowerCase()) || tag?.textContent.trim() || '?';
    const points = num(article.querySelector('.opponent-rating strong')?.textContent);
    // Type de classe : dossier de l'illustration (…/hero/mage/bust@….webp)
    const img = [...article.querySelectorAll('.opponent-portrait image')].map((i) => i.getAttribute('href') || '').find((h) => /\/hero\//.test(h));
    const type = img?.match(/\/hero\/([a-z]+)\//)?.[1] || null;
    if (type && classe !== '?') memoriserType(classe, type);
    return { nom, classe, niveau, difficulte, points, type };
  }

  // Correspondance intitulé de classe → type (ex. « Fripouille » → rogue), pour les combats
  // enregistrés avant le suivi des types ou sans illustration
  const CLE_TYPES = 'snsr-types-classes';
  function memoriserType(classe, type) {
    const m = JSON.parse(localStorage.getItem(CLE_TYPES) || '{}');
    if (m[classe] !== type) { m[classe] = type; localStorage.setItem(CLE_TYPES, JSON.stringify(m)); }
  }
  function avecTypes(combats) {
    const m = JSON.parse(localStorage.getItem(CLE_TYPES) || '{}');
    for (const c of combats) if (c.type && c.classe) m[c.classe] ??= c.type;
    return combats.map((c) => (c.type ? c : { ...c, type: m[c.classe] || null }));
  }

  // ---------- 1. Détection du défi ----------
  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest?.('article.opponent button');
    if (!btn || btn.disabled || !/défier/i.test(btn.textContent)) return;
    const adv = lireCarte(btn.closest('article.opponent'));
    const defis = lire(CLE_DEFIS);
    // Ignore un double clic sur le même adversaire
    const dernier = defis[defis.length - 1];
    if (dernier && cleAdversaire(dernier) === cleAdversaire(adv) && Date.now() - dernier.ts < 15000) return;
    defis.push({ ...adv, id: nouvelId(), ts: Date.now() });
    ecrire(CLE_DEFIS, defis);
    afficherBandeau();
  }, true);

  // ---------- 2. Bandeau « Qui a gagné ? » ----------
  const bandeau = document.createElement('div');
  bandeau.id = 'snsr-defi';
  bandeau.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-res]');
    if (!b) return;
    const i = +b.dataset.i;
    const defis = lire(CLE_DEFIS);
    const d = defis[i];
    if (!d) return;
    defis.splice(i, 1);
    ecrire(CLE_DEFIS, defis);
    supprimer([`d:${d.id}`]);
    if (b.dataset.res !== 'annuler') {
      const combats = lire(CLE_COMBATS);
      combats.unshift({ ...d, gagne: b.dataset.res === 'gagne', tsResultat: Date.now() });
      ecrire(CLE_COMBATS, combats);
    }
    afficherBandeau();
    rendre();
    annoterAdversaires();
  });

  function afficherBandeau() {
    const defis = lire(CLE_DEFIS);
    if (!bandeau.isConnected) document.body.appendChild(bandeau);
    bandeau.style.display = defis.length ? 'block' : 'none';
    bandeau.innerHTML = defis.map((d, i) => `
      <div class="snsr-defi-ligne">
        <span>⚔ <b>${esc(d.nom)}</b> <small>${esc(d.difficulte)} · ${esc(d.classe)}${ok(d.niveau) ? ` · Niv. ${d.niveau}` : ''} · il y a ${depuis(d.ts)}</small><br>Qui a gagné ?</span>
        <button data-res="gagne" data-i="${i}" class="snsr-b-gagne">Moi</button>
        <button data-res="perdu" data-i="${i}" class="snsr-b-perdu">${esc(d.nom)}</button>
        <button data-res="annuler" data-i="${i}" class="snsr-b-annuler" title="Ne pas enregistrer ce combat">Annuler</button>
      </div>`).join('');
  }

  // ---------- Statistiques ----------
  // Chance estimée de gagner le prochain combat : (V + 1) / (V + D + 2).
  // Évite qu'un seul combat gagné (100 %) passe devant 9 victoires sur 10.
  function bilan(combats) {
    const v = combats.filter((c) => c.gagne).length;
    const n = combats.length;
    return { n, v, d: n - v, taux: n ? v / n : NaN, chance: (v + 1) / (n + 2) };
  }

  function parAdversaire(combats) {
    const m = new Map();
    for (const c of combats) { // du plus récent au plus ancien : le premier donne le niveau actuel
      const k = cleAdversaire(c);
      if (!m.has(k)) m.set(k, { nom: c.nom, classe: c.classe, type: c.type, niveau: c.niveau, difficulte: c.difficulte, dernier: c.ts, combats: [] });
      m.get(k).combats.push(c);
    }
    return [...m.values()]
      .map((a) => ({ ...a, ...bilan(a.combats) }))
      .sort((x, y) => y.chance - x.chance || y.n - x.n);
  }
  const parType = (combats) => Object.fromEntries(TYPES.map((t) => [t, bilan(combats.filter((c) => c.type === t))]));
  const parDifficulte = (combats) => Object.fromEntries(DIFFICULTES.map((d) => [d, bilan(combats.filter((c) => c.difficulte === d))]));

  // ---------- 3a. Badges sur les cartes d'adversaires ----------
  function annoterAdversaires() {
    const cartes = document.querySelectorAll('article.opponent');
    if (!cartes.length) return;
    const combats = avecTypes(lire(CLE_COMBATS));
    const adv = new Map(parAdversaire(combats).map((a) => [cleAdversaire(a), a]));
    const diff = parDifficulte(combats);
    const typ = parType(combats);
    const candidats = []; // cartes avec une chance connue ou estimée, pour la recommandation
    for (const carte of cartes) {
      const nomEl = carte.querySelector('.opponent-name');
      if (!nomEl) continue;
      const c = lireCarte(carte);
      const a = adv.get(cleAdversaire(c));
      const dd = diff[c.difficulte];
      const tt = c.type ? typ[c.type] : null;
      // Croisement difficulté × type, utilisé pour l'estimation s'il y a assez de combats
      const croise = c.type ? bilan(combats.filter((x) => x.difficulte === c.difficulte && x.type === c.type)) : null;
      const ligne = (label, b) => `\n${label} : ${pct(b.chance)} (${b.v}V/${b.d}D)`;
      let texte, chance, titre;
      if (a) {
        chance = a.chance;
        texte = `${pct(chance)} · ${a.v}V/${a.d}D`;
        titre = `Chance estimée contre ${c.nom} : ${a.v} victoire(s), ${a.d} défaite(s) sur ${a.n} combat(s)`;
      } else if (croise?.n >= 3 || dd?.n) {
        const base = croise?.n >= 3 ? croise : dd;
        chance = base.chance;
        texte = `≈ ${pct(chance)}`;
        titre = `Jamais affronté. Estimation d'après les ${base === croise ? `${nomType(c.type)}s « ${c.difficulte} »` : `adversaires « ${c.difficulte} »`}`;
      } else {
        nomEl.querySelector('.snsr-badge')?.remove();
        continue;
      }
      if (dd?.n) titre += ligne(`Contre les « ${c.difficulte} »`, dd);
      if (tt?.n) titre += ligne(`Contre les ${nomType(c.type)}s`, tt);
      if (croise?.n) titre += ligne(`Contre les ${nomType(c.type)}s « ${c.difficulte} »`, croise);
      let badge = nomEl.querySelector('.snsr-badge');
      if (!badge) { badge = document.createElement('span'); nomEl.appendChild(badge); }
      const classe = `snsr-badge ${cls(chance)}${a ? '' : ' is-estime'}`;
      if (badge.className !== classe) badge.className = classe;
      if (badge.textContent !== texte) badge.textContent = texte;
      if (badge.title !== titre) badge.title = titre;
      candidats.push({ carte, chance, n: a?.n || 0 });
    }

    // Recommandation : l'adversaire avec la meilleure chance ; à égalité, celui qu'on connaît le mieux
    candidats.sort((x, y) => y.chance - x.chance || y.n - x.n);
    const reco = candidats[0];
    for (const carte of cartes) {
      const bouton = carte.querySelector('button');
      if (!bouton) continue;
      const estReco = carte === reco?.carte;
      if (bouton.classList.contains('snsr-reco') !== estReco) bouton.classList.toggle('snsr-reco', estReco);
      const titre = estReco ? `Recommandé : meilleure chance de victoire (${pct(reco.chance)})` : '';
      if ((bouton.getAttribute('title') || '') !== titre) {
        if (titre) bouton.setAttribute('title', titre); else bouton.removeAttribute('title');
      }
    }
  }

  // ---------- 3b. Rapport ----------
  if (!document.getElementById('snsr-style')) {
    const s = document.createElement('style');
    s.id = 'snsr-style';
    s.textContent = `
      #snsr-btn { position: fixed; right: 16px; bottom: 16px; z-index: 99998; padding: 8px 14px; border: 0;
                  border-radius: 20px; font: 600 14px system-ui, sans-serif; background: #24160f; color: #f3e6c8;
                  box-shadow: 0 4px 14px #0008; cursor: pointer; }
      #snsr-panel { position: fixed; right: 16px; bottom: 60px; z-index: 99999; width: min(680px, calc(100vw - 32px));
                    max-height: 75vh; overflow: auto; padding: 12px 14px; border-radius: 8px;
                    font: 13px/1.4 system-ui, sans-serif; background: #24160ff2; color: #f3e6c8;
                    box-shadow: 0 6px 24px #000a; display: none; }
      #snsr-panel h3 { margin: 0 0 8px; font-size: 15px; color: inherit; }
      #snsr-panel .snsr-kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 10px; }
      #snsr-panel .snsr-kpis-3 { grid-template-columns: repeat(3, 1fr); }
      #snsr-panel .snsr-kpi { background: #ffffff12; border-radius: 6px; padding: 6px; text-align: center; }
      #snsr-panel .snsr-kpi b { display: block; font-size: 17px; }
      #snsr-panel table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; color: inherit; }
      #snsr-panel th, #snsr-panel td { padding: 3px 6px; text-align: right; border-bottom: 1px solid #ffffff18; color: inherit; }
      #snsr-panel th:first-child, #snsr-panel td:first-child { text-align: left; }
      #snsr-panel .pos { color: #6fdc8c; } #snsr-panel .neg { color: #ff8a7a; }
      #snsr-panel small { opacity: .75; }
      #snsr-panel .snsr-note { margin-top: 8px; opacity: .8; font-size: 12px; }
      #snsr-panel .snsr-action { all: unset; display: inline-block; margin: 6px 6px 0 0; padding: 2px 10px; border-radius: 12px;
                    border: 1px solid #f3e6c888; color: #f3e6c8; font: 600 12px/1.4 system-ui, sans-serif; cursor: pointer; }
      #snsr-panel .snsr-action:hover { background: #f3e6c8; color: #24160f; }
      #snsr-panel .snsr-action.danger { border-color: #ff8a7a; color: #ff8a7a; }
      #snsr-panel .snsr-action.danger:hover { background: #ff8a7a; color: #24160f; }
      #snsr-panel .snsr-sync { margin-top: 10px; padding-top: 8px; border-top: 1px solid #ffffff22; font-size: 12px; }
      #snsr-panel #snsr-jeton { all: unset; box-sizing: border-box; width: 260px; margin-top: 6px; padding: 3px 8px;
                    border: 1px solid #f3e6c888; border-radius: 6px; background: #00000040; color: #f3e6c8; font: 12px monospace; }

      #snsr-defi { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 100000; display: none;
                   font: 13px/1.35 system-ui, sans-serif; color: #f3e6c8; }
      #snsr-defi .snsr-defi-ligne { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; padding: 8px 12px;
                   border-radius: 8px; background: #24160ff2; box-shadow: 0 4px 16px #000a; }
      #snsr-defi small { opacity: .8; }
      #snsr-defi button { all: unset; padding: 4px 12px; border-radius: 14px; font: 600 13px system-ui, sans-serif;
                   cursor: pointer; white-space: nowrap; }
      #snsr-defi .snsr-b-gagne { background: #2f8f47; color: #fff; }
      #snsr-defi .snsr-b-perdu { background: #b3402f; color: #fff; }
      #snsr-defi .snsr-b-annuler { border: 1px solid #f3e6c866; color: #f3e6c8; }

      .snsr-badge { display: inline-block; margin-left: 6px; padding: 1px 7px; border-radius: 10px; vertical-align: middle;
                    font: 600 11px/1.5 system-ui, sans-serif; background: #24160fdd; color: #f3e6c8; white-space: nowrap; }
      .snsr-badge.pos { background: #2f8f47; color: #fff; } .snsr-badge.neg { background: #b3402f; color: #fff; }
      /* Contour seul (outline) : ne touche ni à l'ombre, ni aux bordures, ni à la taille du bouton du site */
      article.opponent button.snsr-reco { outline: 3px solid #3fbf5f; outline-offset: 3px; }
      .snsr-badge.is-estime { font-style: italic; opacity: .85; }
    `;
    document.head.appendChild(s);
  }

  const btn = document.createElement('button');
  btn.id = 'snsr-btn';
  btn.textContent = '📜 Rapport des combats';
  const panel = document.createElement('div');
  panel.id = 'snsr-panel';
  document.body.append(btn, panel);

  btn.addEventListener('click', () => {
    panel.style.display = panel.style.display === 'block' ? 'none' : 'block';
    rendre();
    if (panel.style.display === 'block') synchroniser();
  });
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'snsr-jeton') connecter(e.target.value);
  });
  panel.addEventListener('click', (e) => {
    if (e.target.closest('[data-sync-connecter]')) { connecter(panel.querySelector('#snsr-jeton')?.value); return; }
    if (e.target.closest('[data-sync-maintenant]')) { synchroniser(); return; }
    if (e.target.closest('[data-sync-deconnecter]')) {
      if (confirm('Désactiver la synchronisation sur cet ordinateur ? (les combats et le gist sont conservés)')) {
        gmDel('snsr-sync');
        etatSync = { message: 'Synchronisation désactivée.' };
        rendre();
      }
      return;
    }
    if (e.target.closest('[data-annuler-dernier]')) {
      const combats = lire(CLE_COMBATS);
      const c = combats[0];
      if (c && confirm(`Supprimer le dernier résultat (${c.gagne ? 'victoire' : 'défaite'} contre ${c.nom}) ?`)) {
        combats.shift();
        ecrire(CLE_COMBATS, combats);
        supprimer([`c:${c.id}`]);
      }
    } else if (e.target.closest('[data-effacer]') && confirm('Effacer tous les combats enregistrés ?' +
        (gmGet('snsr-sync') ? '\nIls seront aussi effacés sur tes autres ordinateurs synchronisés.' : ''))) {
      const ids = lire(CLE_COMBATS).map((c) => `c:${c.id}`);
      ecrire(CLE_COMBATS, []);
      supprimer(ids);
    } else {
      return;
    }
    rendre();
    annoterAdversaires();
  });

  function rendre() {
    if (panel.style.display !== 'block') return;
    purger();
    const tous = avecTypes(lire(CLE_COMBATS));
    if (!tous.length) {
      afficherPanneau(`<h3>Rapport des combats</h3><p>Aucun combat enregistré. Défie un adversaire dans
        <a href="/arena?tab=fight" style="color:inherit">Arène › Combat</a>, puis indique le vainqueur dans le bandeau en haut de l'écran.</p>`);
      return;
    }
    const diff = parDifficulte(tous);
    const total = bilan(tous);
    const typ = parType(tous);
    let html = `<h3>Rapport des combats <small>${CONFIG.joursConserves} derniers jours</small></h3>`;

    // Bilan V / D global, par difficulté et par type de classe
    const kpi = (label, b) => `<div class="snsr-kpi"><b class="${b.n ? cls(b.chance) : ''}">${b.v} / ${b.d}</b>${label} · ${b.n ? pct(b.taux) : '—'}</div>`;
    html += `<div class="snsr-kpis">${kpi('Tous', total)}${DIFFICULTES.map((d) => kpi(d, diff[d])).join('')}</div>`;
    html += `<div class="snsr-kpis snsr-kpis-3">${TYPES.map((t) => kpi(`${nomType(t)}s`, typ[t])).join('')}</div>`;


    // Les N derniers adversaires affrontés (CONFIG.adversairesAffiches), classés par chance de victoire
    const derniers = parAdversaire(tous).sort((x, y) => y.dernier - x.dernier).slice(0, CONFIG.adversairesAffiches)
      .sort((x, y) => y.chance - x.chance || y.n - x.n);
    html += `<table><thead><tr><th>${derniers.length} dernier(s) adversaire(s)</th><th>Classe</th><th>Difficulté</th><th title="Chance estimée de gagner le prochain combat">Chance</th><th>V / D</th><th>Dernier</th></tr></thead><tbody>`;
    for (const a of derniers) {
      html += `<tr>
        <td>${esc(a.nom)}</td>
        <td><small>${esc(a.type ? nomType(a.type) : '?')}</small></td>
        <td><small>${esc(a.difficulte)}</small></td>
        <td class="${cls(a.chance)}">${pct(a.chance)}</td>
        <td>${a.v} / ${a.d} <small>(${pct(a.taux)})</small></td>
        <td><small>il y a ${depuis(a.dernier)}</small></td></tr>`;
    }
    html += `</tbody></table>`;
    html += `<div class="snsr-note">
      <button data-annuler-dernier class="snsr-action">Supprimer le dernier résultat</button>
      <button data-effacer class="snsr-action danger">Tout effacer</button></div>`;
    afficherPanneau(html);
  }

  // Ajoute la section synchronisation et garde ce qui est en cours de saisie
  function afficherPanneau(html) {
    const saisie = panel.querySelector('#snsr-jeton');
    const valeur = saisie?.value, focus = document.activeElement === saisie;
    panel.innerHTML = html + htmlSync();
    const n = panel.querySelector('#snsr-jeton');
    if (n && valeur) n.value = valeur;
    if (n && focus) n.focus();
  }

  function htmlSync() {
    const conf = gmGet('snsr-sync');
    const etat = etatSync.enCours ? 'Synchronisation…'
      : etatSync.erreur ? `<span class="neg">⚠ ${esc(etatSync.erreur)}</span>`
      : etatSync.ok ? `Synchronisé ${Date.now() - etatSync.ok < 60000 ? 'à l’instant' : `il y a ${depuis(etatSync.ok)}`}` : esc(etatSync.message || '');
    if (conf) {
      return `<div class="snsr-sync"><b>☁ Synchronisation GitHub</b> · compte ${esc(conf.login)} ·
        <a href="https://gist.github.com/${esc(conf.gistId)}" target="_blank" rel="noopener" style="color:inherit">gist</a><br>
        <small>${etat}</small><br>
        <button data-sync-maintenant class="snsr-action">Synchroniser maintenant</button>
        <button data-sync-deconnecter class="snsr-action">Désactiver sur cet ordinateur</button></div>`;
    }
    return `<div class="snsr-sync"><b>☁ Synchronisation GitHub</b> <small>(désactivée)</small><br>
      <small>Crée un <a href="https://github.com/settings/tokens/new?scopes=gist&description=Swords%20%26%20Shrugs%20%E2%80%94%20suivi%20des%20combats"
      target="_blank" rel="noopener" style="color:inherit">jeton GitHub avec uniquement la permission « gist »</a>, colle-le ici,
      puis fais de même sur tes autres ordinateurs avec le même jeton.</small><br>
      <input id="snsr-jeton" type="password" placeholder="ghp_…" autocomplete="off">
      <button data-sync-connecter class="snsr-action">Activer</button>
      ${etat ? `<br><small>${etat}</small>` : ''}</div>`;
  }

  // ---------- Mise à jour ----------
  // Ignore les changements faits par le script lui-même (badges, panneau, bandeau)
  const NOTRE = '#snsr-panel, #snsr-defi, #snsr-btn, .snsr-badge';
  const estANous = (n) => n.nodeType === 1 ? !!n.closest?.(NOTRE) || n.matches?.(NOTRE) : !!n.parentElement?.closest(NOTRE);
  let timer;
  new MutationObserver((muts) => {
    if (muts.every((m) => estANous(m.target) || [...m.addedNodes, ...m.removedNodes].every((n) => n.nodeType === 1 && n.matches?.(NOTRE)))) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      purger();
      annoterAdversaires();
      if (!bandeau.isConnected) afficherBandeau();
    }, 200);
  }).observe(document.body, { childList: true, subtree: true });

  // Synchronise les autres onglets du navigateur
  addEventListener('storage', (e) => {
    if ([CLE_DEFIS, CLE_COMBATS, CLE_SUPPR].includes(e.key)) { afficherBandeau(); rendre(); annoterAdversaires(); }
  });

  // ---------- 4. Synchronisation via un gist GitHub ----------
  // Le gist contient un fichier JSON { combats, defis, supprimes }. À chaque synchronisation :
  // lecture du gist → fusion avec les données locales (union par identifiant, moins les suppressions,
  // limitée aux CONFIG.joursConserves derniers jours) → écriture locale → mise à jour du gist si besoin.
  // Le jeton est gardé dans le stockage du gestionnaire de userscripts, inaccessible au site.
  const FICHIER_GIST = 'swords-and-shrugs-combats.json';
  const API = 'https://api.github.com';
  const gmGet = (k) => (typeof GM_getValue === 'function' ? GM_getValue(k, null) : JSON.parse(localStorage.getItem(k) || 'null'));
  const gmSet = (k, v) => (typeof GM_setValue === 'function' ? GM_setValue(k, v) : localStorage.setItem(k, JSON.stringify(v)));
  const gmDel = (k) => (typeof GM_deleteValue === 'function' ? GM_deleteValue(k) : localStorage.removeItem(k));
  let etatSync = {};

  function requete(methode, url, jeton, corps) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (jeton) headers.Authorization = `Bearer ${jeton}`;
    if (corps) headers['Content-Type'] = 'application/json';
    const data = corps ? JSON.stringify(corps) : undefined;
    const fin = (status, texte) => {
      let json = null;
      try { json = JSON.parse(texte); } catch { /* texte brut */ }
      if (status < 200 || status >= 300) {
        const err = new Error(status === 401 ? 'Jeton GitHub refusé (invalide ou expiré).'
          : status === 404 ? 'Gist introuvable, ou jeton sans la permission « gist ».'
          : `GitHub a répondu ${status}${json?.message ? ` : ${json.message}` : ''}`);
        err.status = status;
        throw err;
      }
      return json ?? texte;
    };
    if (typeof GM_xmlhttpRequest === 'function') {
      return new Promise((ok_, ko) => GM_xmlhttpRequest({
        method: methode, url, headers, data,
        onload: (r) => { try { ok_(fin(r.status, r.responseText)); } catch (e) { ko(e); } },
        onerror: () => ko(new Error('GitHub injoignable (réseau).')),
        ontimeout: () => ko(new Error('GitHub ne répond pas.')),
        timeout: 20000,
      }));
    }
    return fetch(url, { method: methode, headers, body: data }).then(async (r) => fin(r.status, await r.text()));
  }

  const donneesLocales = () => ({ combats: lire(CLE_COMBATS), defis: lire(CLE_DEFIS), supprimes: lire(CLE_SUPPR) });

  function fusionnerDonnees(a, b) {
    const limite = limiteConservation();
    const suppr = new Map();
    for (const x of [...(a.supprimes || []), ...(b.supprimes || [])]) {
      if (x.ts >= limite && (!suppr.has(x.k) || suppr.get(x.k).ts > x.ts)) suppr.set(x.k, x);
    }
    const union = (la = [], lb = [], prefixe) => {
      const m = new Map();
      for (const x of [...la, ...lb]) if (x?.id && x.ts >= limite && !suppr.has(`${prefixe}:${x.id}`)) m.set(x.id, x);
      return [...m.values()];
    };
    return {
      combats: union(a.combats, b.combats, 'c').sort((x, y) => y.ts - x.ts),
      defis: union(a.defis, b.defis, 'd').sort((x, y) => x.ts - y.ts),
      supprimes: [...suppr.values()].sort((x, y) => x.ts - y.ts),
    };
  }
  const versTexte = (d) => JSON.stringify({ version: 1, ...d }, null, 1);

  async function lireGist(conf) {
    const g = await requete('GET', `${API}/gists/${conf.gistId}`, conf.jeton);
    const f = g.files?.[FICHIER_GIST];
    if (!f) return { combats: [], defis: [], supprimes: [] };
    const texte = f.truncated ? await requete('GET', f.raw_url, conf.jeton) : f.content;
    const d = typeof texte === 'string' ? JSON.parse(texte || '{}') : texte;
    return { combats: d.combats || [], defis: d.defis || [], supprimes: d.supprimes || [] };
  }
  const ecrireGist = (conf, d) => requete('PATCH', `${API}/gists/${conf.gistId}`, conf.jeton, { files: { [FICHIER_GIST]: { content: versTexte(d) } } });

  // Active la synchronisation : vérifie le jeton, retrouve le gist (créé par un autre ordinateur) ou le crée
  async function connecter(jeton) {
    jeton = (jeton || '').trim();
    if (!jeton) { etatSync = { erreur: 'Colle d’abord ton jeton GitHub.' }; rendre(); return; }
    etatSync = { enCours: true };
    rendre();
    try {
      const moi = await requete('GET', `${API}/user`, jeton);
      let gistId = null;
      for (let page = 1; page <= 10 && !gistId; page++) {
        const gists = await requete('GET', `${API}/gists?per_page=100&page=${page}`, jeton);
        gistId = gists.find((g) => g.files?.[FICHIER_GIST])?.id;
        if (gists.length < 100) break;
      }
      if (!gistId) {
        const g = await requete('POST', `${API}/gists`, jeton, {
          description: 'Swords & Shrugs — suivi des combats (synchronisation)',
          public: false,
          files: { [FICHIER_GIST]: { content: versTexte(donneesLocales()) } },
        });
        gistId = g.id;
      }
      gmSet('snsr-sync', { jeton, gistId, login: moi.login });
      etatSync = {};
      await synchroniser();
    } catch (e) {
      etatSync = { erreur: e.message };
      rendre();
    }
  }

  let syncEnCours = null, syncARefaire = false, timerSync;
  function programmerSync() {
    if (!gmGet('snsr-sync')) return;
    clearTimeout(timerSync);
    timerSync = setTimeout(synchroniser, 2000);
  }

  async function synchroniser() {
    const conf = gmGet('snsr-sync');
    if (!conf) return;
    if (syncEnCours) { syncARefaire = true; return syncEnCours; }
    etatSync = { ...etatSync, enCours: true };
    rendre();
    syncEnCours = (async () => {
      try {
        const distant = await lireGist(conf);
        const fusion = fusionnerDonnees(donneesLocales(), distant);
        // Écriture locale sans relancer de synchronisation
        ecrireBrut(CLE_COMBATS, fusion.combats);
        ecrireBrut(CLE_DEFIS, fusion.defis);
        ecrireBrut(CLE_SUPPR, fusion.supprimes);
        if (versTexte(fusion) !== versTexte(fusionnerDonnees(distant, { combats: [], defis: [], supprimes: [] }))) {
          await ecrireGist(conf, fusion);
        }
        etatSync = { ok: Date.now() };
      } catch (e) {
        etatSync = { erreur: e.message };
      }
    })();
    await syncEnCours;
    syncEnCours = null;
    afficherBandeau();
    rendre();
    annoterAdversaires();
    if (syncARefaire) { syncARefaire = false; synchroniser(); }
  }

  // Au chargement, au retour sur l'onglet, et toutes les 5 minutes quand la page est visible
  setTimeout(synchroniser, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) synchroniser(); });
  setInterval(() => { if (!document.hidden) synchroniser(); }, 5 * 60000);

  afficherBandeau();
  annoterAdversaires();
})();
