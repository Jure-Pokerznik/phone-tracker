'use strict';

// Runs INSIDE the browser (page.evaluate), so it must stay self-contained.
// Also used by the tests against a jsdom document.
function extractInPage() {
  const text = (el) => (el ? (el.textContent || '').trim() : '');
  return Array.from(document.querySelectorAll('article[data-deviceid]')).map((a) => {
    const link = a.querySelector('a[href*="/simpa-mobitel/"]') || a.querySelector('a[href]');
    const img = a.querySelector('.photo img');
    const price = a.querySelector('.price2025--regular p') || a.querySelector('.price2025 p');
    return {
      deviceId: a.getAttribute('data-deviceid'),
      title: text(a.querySelector('.title h2, h2')),
      href: link ? link.getAttribute('href') : null,
      image: img ? img.getAttribute('src') : null,
      priceText: text(price),
      basePriceText: text(a.querySelector('.base-price p')),
    };
  });
}

module.exports = { extractInPage };
