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

  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });

  const page = await context.newPage();

  const baseUrl = ['https:/', 'elvebredd.com', 'adopt-me-calculator'].join('/');
  console.log('Открываю:', baseUrl);

  await page.goto(baseUrl, {
    waitUntil: 'domcontentloaded',
    timeout: 45000
  });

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

  const num = (a, b) => {
    const v1 = parseFloat(a);
    if (!isNaN(v1) && v1 > 0) return v1;
    const v2 = parseFloat(b);
    if (!isNaN(v2) && v2 > 0) return v2;
    return 0;
  };

  for (const item of raw.pets) {
    const name = (item.name || item[' '] || '').trim();
    if (!name) continue;
    compact.pets[name] = {
      r_np: num(item['rvalue - nopotion'], item.rvalue),
      r_r:  num(item['rvalue - ride'], item.rvalue),
      r_f:  num(item['rvalue - fly'], item.rvalue),
      r_fr: num(item['rvalue - fly&ride'], item.rvalue),
      n_np: num(item['nvalue - nopotion'], item.nvalue),
      n_r:  num(item['nvalue - ride'], item.nvalue),
      n_f:  num(item['nvalue - fly'], item.nvalue),
      n_fr: num(item['nvalue - fly&ride'], item.nvalue),
      m_np: num(item['mvalue - nopotion'], item.mvalue),
      m_r:  num(item['mvalue - ride'], item.mvalue),
      m_f:  num(item['mvalue - fly'], item.mvalue),
      m_fr: num(item['mvalue - fly&ride'], item.mvalue)
    };
  }

  fs.writeFileSync('values.json', JSON.stringify(compact));
  console.log(`Готово! Версия: ${compact.version}, сохранено предметов: ${Object.keys(compact.pets).length}`);
})();
