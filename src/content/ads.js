// Dans les lecteurs d'Anime-Sama, une pub n'ouvre ni onglet ni fenêtre. Mettre le cadre en « sandbox » suffirait, mais les
// lecteurs s'en aperçoivent et refusent de jouer. Leurs scripts, eux, sont arrêtés avant par ads.json.
(() => {
  'use strict';
  const origins = location.ancestorOrigins;
  if (!/^https?:\/\/([^/]+\.)?anime-sama\.[a-z]+$/i.test(origins?.[origins.length - 1] || '')) return;

  const leaves = (a) => a instanceof HTMLAnchorElement && /^https?:$/.test(a.protocol) && a.host !== location.host && a.target && a.target !== '_self';
  const refuse = () => null;
  Object.defineProperty(window, 'open', { get: () => refuse, set() {} });

  const { dispatchEvent } = EventTarget.prototype;
  EventTarget.prototype.dispatchEvent = function (e) {
    return e?.type === 'click' && leaves(this) ? false : dispatchEvent.call(this, e);
  };
  const { click } = HTMLElement.prototype;
  HTMLElement.prototype.click = function () { if (!leaves(this)) click.call(this); };
  window.addEventListener('click', (e) => { if (leaves(e.target.closest?.('a[href]'))) e.preventDefault(); }, true);
})();
