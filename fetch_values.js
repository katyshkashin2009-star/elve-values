const fs = require('fs');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  console.log('Открываю Elvebredd...');
  await page.goto('https://elvebredd.com', {
    waitUntil: 'networkidle',
    timeout: 60000
  });

  await page.waitForTimeout(6000);

  const catalogData = await page.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('elvebredd-live-catalog-v1');
      req.onerror = () => reject('Ошибка открытия IndexedDB');
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('catalog', 'readonly');
        const store = tx.objectStore('catalog');
        const getAll = store.getAll();
        getAll.onsuccess = () => resolve(getAll.result);
        getAll.onerror = () => reject('Ошибка чтения таблицы catalog');
      };
    });
  });

  await browser.close();

  if (!catalogData || !catalogData[0] || !catalogData[0].pets) {
    throw new Error('База питомцев не найдена в IndexedDB');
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
  console.log(`Готово! Версия: ${compact.version}, предметов: ${Object.keys(compact.pets).length}`);
})();
