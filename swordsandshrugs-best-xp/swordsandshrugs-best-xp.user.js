// ==UserScript==
// @name         Swords and Shrugs : meilleure offre XP
// @namespace    https://swordsandshrugs.com/
// @version      1.2
// @description  Met en évidence, à la taverne, l'offre qui rapporte le plus d'expérience par point de Motivation
// @match        https://swordsandshrugs.com/*
// @grant        none
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/Menencia/scripts/main/swordsandshrugs-best-xp/swordsandshrugs-best-xp.user.js
// @downloadURL  https://raw.githubusercontent.com/Menencia/scripts/main/swordsandshrugs-best-xp/swordsandshrugs-best-xp.user.js
// ==/UserScript==

(function () {
  'use strict';

  // Le site est une application monopage : on surveille le DOM plutôt que l'URL,
  // et on (re)calcule dès que des offres apparaissent ou changent.
  const OFFER_SELECTOR = '.offers article.offer';
  const BEST_CLASS = 'tm-best-xp';
  const BADGE_CLASS = 'tm-best-xp-badge';
  const POPUP_CLASS = 'tm-offer-popup';

  const style = document.createElement('style');
  style.textContent = `
    .${BEST_CLASS} {
      outline: 4px solid #3fbf5f !important;
      outline-offset: 4px;
      box-shadow: 0 0 24px 6px rgba(63, 191, 95, .55) !important;
      position: relative;
    }
    .${BADGE_CLASS} {
      position: absolute; top: -14px; left: 50%; transform: translateX(-50%);
      z-index: 10; padding: 3px 10px; border-radius: 999px;
      background: #3fbf5f; color: #fff; font: bold 13px/1.4 sans-serif;
      white-space: nowrap; pointer-events: none; box-shadow: 0 2px 6px rgba(0,0,0,.35);
    }
    .${POPUP_CLASS} {
      position: fixed; z-index: 99999; display: none; pointer-events: none;
      min-width: 190px; padding: 8px 12px; border-radius: 8px;
      background: #24160f; color: #f5e9d4; font: 13px/1.5 sans-serif;
      box-shadow: 0 4px 14px rgba(0,0,0,.45); border: 1px solid #6a4426;
    }
    .${POPUP_CLASS} h4 { margin: 0 0 4px; font-size: 12px; opacity: .7; font-weight: normal; }
    .${POPUP_CLASS} .row { display: flex; justify-content: space-between; gap: 12px; }
    .${POPUP_CLASS} .val { font-weight: bold; }
    .${POPUP_CLASS} .best { color: #6fe08a; }
    .${POPUP_CLASS} .yes { color: #c37bff; }
    .${POPUP_CLASS} .short { color: #ff7a6b; }
    .${POPUP_CLASS} .item { font-size: 12px; opacity: .85; }
  `;
  document.head.appendChild(style);

  // "2 809" (espaces, espaces insécables…) → 2809
  function toNumber(text) {
    const n = parseInt(String(text).replace(/[^\d]/g, ''), 10);
    return Number.isNaN(n) ? null : n;
  }

  // Valeur d'une statistique, repérée par l'aria-label de son icône (Or, Expérience, Durée…)
  function stat(offer, label) {
    for (const row of offer.querySelectorAll('.offer-stats > div')) {
      const icon = row.querySelector('dt [aria-label]');
      if (icon && icon.getAttribute('aria-label').trim() === label) {
        return row.querySelector('dd');
      }
    }
    return null;
  }

  // Motivation actuelle : <li class="resource-chip is-stamina"><span class="num">19<small>/150</small></span>
  // → 19 (on lit le texte avant le <small> du maximum). null si l'indicateur est introuvable.
  function currentMotivation() {
    const num = document.querySelector('.resource-chip.is-stamina .num');
    if (!num) return null;
    const own = [...num.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('');
    return toNumber(own);
  }

  const affordable = (cost, motivation) => motivation == null || cost == null || cost <= motivation;

  let lastKey = '';

  function update() {
    const offers = [...document.querySelectorAll(OFFER_SELECTOR)];
    if (!offers.length) return;

    const data = offers.map((offer) => {
      const costEl = stat(offer, 'Coût en Motivation');
      return {
        offer,
        xp: toNumber(stat(offer, 'Expérience')?.textContent),
        cost: costEl ? toNumber(costEl.textContent) : null,
      };
    });

    // Évite de retoucher le DOM (et de reboucler sur le MutationObserver) si rien n'a changé
    const motivation = currentMotivation();
    const key = data.map((d) => `${d.xp}/${d.cost}`).join('|') + '#' + offers.length + '@' + motivation;
    const alreadyMarked = offers.some((o) => o.classList.contains(BEST_CLASS));
    if (key === lastKey && alreadyMarked) return;
    lastKey = key;

    // Critère : XP par point de Motivation (une offre longue rapporte plus au total
    // mais consomme d'autant plus de Motivation)
    for (const d of data) d.ratio = d.xp != null && d.cost ? d.xp / d.cost : null;
    // Seules les offres payables avec la Motivation actuelle comptent ; si aucune ne l'est,
    // on désigne quand même la meilleure en le signalant dans le badge.
    const payable = data.filter((d) => affordable(d.cost, motivation));
    const pool = payable.length ? payable : data;
    const maxRatio = Math.max(...pool.map((d) => d.ratio ?? -1));

    for (const d of data) {
      d.offer.classList.remove(BEST_CLASS);
      d.offer.querySelector(`.${BADGE_CLASS}`)?.remove();

      if (pool.includes(d) && d.ratio != null && d.ratio === maxRatio) {
        d.offer.classList.add(BEST_CLASS);
        const badge = document.createElement('span');
        badge.className = BADGE_CLASS;
        badge.textContent = `★ Meilleur XP / motiv. : ${Math.round(d.ratio).toLocaleString('fr-FR')}`
          + (payable.length ? '' : ' (Motivation insuffisante)');
        d.offer.appendChild(badge);
      }
    }
  }

  // --- Popup au survol du bouton « Accepter » : ratios par point de Motivation ---

  function ratios(offer) {
    const xp = toNumber(stat(offer, 'Expérience')?.textContent);
    const gold = toNumber(stat(offer, 'Or')?.textContent);
    const cost = toNumber(stat(offer, 'Coût en Motivation')?.textContent);
    const itemEl = offer.querySelector('.offer-prizes strong');
    // Rareté : <span class="item-frame" data-rarity="epic">, à défaut la classe offer-loot--epic
    const loot = offer.querySelector('.offer-prizes .offer-loot');
    const rarity = loot?.querySelector('[data-rarity]')?.dataset.rarity
      || [...(loot?.classList || [])].find((c) => c.startsWith('offer-loot--'))?.slice('offer-loot--'.length)
      || null;
    return {
      cost,
      xpPerMotiv: xp != null && cost ? xp / cost : null,
      goldPerMotiv: gold != null && cost ? gold / cost : null,
      item: itemEl ? itemEl.textContent.trim() : null,
      rarity,
    };
  }

  const popup = document.createElement('div');
  popup.className = POPUP_CLASS;
  document.body.appendChild(popup);

  // Seule « epic » (#c37bff) est confirmée par le HTML du site ; les autres noms et couleurs
  // sont supposés. Une rareté inconnue s'affiche telle quelle, en blanc.
  const RARITIES = {
    common: ['Commun', '#d8d0c0'],
    uncommon: ['Peu commun', '#6fe08a'],
    rare: ['Rare', '#5fa8ff'],
    epic: ['Épique', '#c37bff'],
    legendary: ['Légendaire', '#ffb340'],
  };

  const fmt = (n) => (n == null ? '?' : Math.round(n).toLocaleString('fr-FR'));

  function addRow(label, value, valueClass) {
    const row = document.createElement('div');
    row.className = 'row';
    const l = document.createElement('span');
    l.textContent = label;
    const v = document.createElement('span');
    v.className = 'val' + (valueClass ? ' ' + valueClass : '');
    v.textContent = value;
    row.append(l, v);
    popup.appendChild(row);
  }

  function showPopup(button) {
    const offer = button.closest('article.offer');
    if (!offer) return;
    const r = ratios(offer);
    // Comparaison avec les autres offres : ★ = meilleur ratio parmi celles affichées
    const all = [...document.querySelectorAll(OFFER_SELECTOR)].map(ratios);
    const isBest = (key) => r[key] != null && r[key] === Math.max(...all.map((o) => o[key] ?? -1));

    popup.replaceChildren();
    const title = document.createElement('h4');
    title.textContent = 'Par point de Motivation';
    popup.appendChild(title);
    addRow('XP / motiv.', fmt(r.xpPerMotiv) + (isBest('xpPerMotiv') ? ' ★' : ''), isBest('xpPerMotiv') && 'best');
    addRow('Or / motiv.', fmt(r.goldPerMotiv) + (isBest('goldPerMotiv') ? ' ★' : ''), isBest('goldPerMotiv') && 'best');
    const motivation = currentMotivation();
    if (motivation != null && r.cost != null) {
      const left = motivation - r.cost;
      if (left >= 0) addRow('Motivation après', `${left}`);
      else addRow('Motivation', `insuffisante (${motivation}/${r.cost})`, 'short');
    }
    addRow('Objet', r.item ? 'Oui' : 'Non', r.item && 'yes');
    if (r.item) {
      const [label, color] = RARITIES[r.rarity] || [r.rarity, null];
      if (label) {
        addRow('Rareté', label);
        if (color) popup.lastChild.querySelector('.val').style.color = color;
      }
      const item = document.createElement('div');
      item.className = 'item';
      item.textContent = r.item;
      if (color) item.style.color = color;
      popup.appendChild(item);
    }

    // Au-dessus du bouton, ou en dessous s'il n'y a pas la place
    popup.style.display = 'block';
    const b = button.getBoundingClientRect();
    const p = popup.getBoundingClientRect();
    const left = Math.min(Math.max(8, b.left + b.width / 2 - p.width / 2), innerWidth - p.width - 8);
    const top = b.top - p.height - 8 >= 0 ? b.top - p.height - 8 : b.bottom + 8;
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }

  document.addEventListener('mouseover', (e) => {
    const button = e.target.closest?.('.offers .offer-accept');
    if (button) showPopup(button);
  });
  document.addEventListener('mouseout', (e) => {
    const button = e.target.closest?.('.offers .offer-accept');
    if (button && !button.contains(e.relatedTarget)) popup.style.display = 'none';
  });
  // Après « Accepter », le bouton peut disparaître sans déclencher de mouseout
  document.addEventListener('click', () => { popup.style.display = 'none'; }, true);

  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; update(); });
  }).observe(document.body, { childList: true, subtree: true, characterData: true });

  update();
})();
