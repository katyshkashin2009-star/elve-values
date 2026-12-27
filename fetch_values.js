const fs = require('fs');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled'
    ]
  });

  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 }
  });

  // Скрываем признак автоматизации для Cloudflare
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });

  const page = await context.newPage();

  // Блокируем только тяжелые картинки и рекламу (скрипты и стили оставляем)
  await page.route('**/*', (route) => {
    const type = route.request().resourceType();
    const url = route.request().url();
    if (type === 'image' || type === 'media' || url.includes('playwire') || url.includes('googlesyndication')) {
      return route.abort();
    }
    return route.continue();
  });

  console.log('Открываю страницу калькулятора Elvebredd...');
  await page.goto('https://elvebredd.com', {
    waitUntil: 'domcontentloaded',
    timeout: 45000
  });

  console.log('Заголовок страницы:', await page.title());
  console.log('Жду запись каталога в IndexedDB...');
  let catalogData = null;

  for (let attempt = 1; attempt <= 20; attempt++) {
    await page.waitForTimeout(1500);
    catalogData = await page.evaluate(async () => {
      return new Promise((resolve) => {
        try {
          const req = indexedDB.open('elvebredd-live-catalog-v1');
          req.onerror = () => resolve(null);
          req.onsuccess = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('catalog')) {
              db.close();
              return resolve(null);
            }
            const tx = db.transaction('catalog', 'readonly');
            const store = tx.objectStore('catalog');
            const getAll = store.getAll();
            getAll.onsuccess = () => {
              db.close();
              resolve(getAll.result);
            };
            getAll.onerror = () => {
              db.close();
              resolve(null);
            };
          };
        } catch (e) {
          resolve(null);
        }
      });
    });

    if (catalogData && catalogData[0] && catalogData[0].pets && catalogData[0].pets.length > 0) {
      console.log(`База получена на попытке #${attempt}!`);
      break;
    }
  }

  await browser.close();

  if (!catalogData || !catalogData[0] || !catalogData[0].pets) {
    throw new Error('Не удалось дождаться заполнения IndexedDB на Elvebredd');
  }

  const raw = catalogData[0];
  const compact = {
    version: raw.version,
    updatedAt: new Date().toISOString(),
    pets: {}
  };

  for (const item of raw.pets) {
    const name = item.name || item[' '];
    if (!name) continue;
    compact.pets[name] = {
      r_np: item['rvalue - nopotion'] ?? item.rvalue ?? 0,
      r_r:  item['rvalue - ride'] ?? item.rvalue ?? 0,
      r_f:  item['rvalue - fly'] ?? item.rvalue ?? 0,
      r_fr: item['rvalue - fly&ride'] ?? item.rvalue ?? 0,
      n_np: item['nvalue - nopotion'] ?? item.nvalue ?? 0,
      n_r:  item['nvalue - ride'] ?? item.nvalue ?? 0,
      n_f:  item['nvalue - fly'] ?? item.nvalue ?? 0,
      n_fr: item['nvalue - fly&ride'] ?? item.nvalue ?? 0,
      m_np: item['mvalue - nopotion'] ?? item.mvalue ?? 0,
      m_r:  item['mvalue - ride'] ?? item.mvalue ?? 0,
      m_f:  item['mvalue - fly'] ?? item.mvalue ?? 0,
      m_fr: item['mvalue - fly&ride'] ?? item.mvalue ?? 0
    };
  }

  fs.writeFileSync('values.json', JSON.stringify(compact));
  console.log(`Готово! Версия: ${compact.version}, сохранено предметов: ${Object.keys(compact.pets).length}`);
})();
