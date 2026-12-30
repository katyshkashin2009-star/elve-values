const fs = require('fs');
const { chromium } = require('playwright');

(async () => {
  // 1. Читаем прошлый values.json из репозитория для сравнения цен
  let prevPets = {};
  try {
    if (fs.existsSync('values.json')) {
      const prevRaw = JSON.parse(fs.readFileSync('values.json', 'utf8'));
      if (prevRaw && typeof prevRaw.pets === 'object') {
        prevPets = prevRaw.pets;
        console.log(`Загружен прошлый values.json (${Object.keys(prevPets).length} шт.) для расчёта трендов.`);
      }
    }
  } catch (e) {
    console.warn('Не удалось прочитать прошлый values.json:', e.message);
  }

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

  const getScore = (obj) => {
    if (!obj || typeof obj !== 'object') return 0;
    const keys = ['r_np', 'r_r', 'r_f', 'r_fr', 'n_np', 'n_r', 'n_f', 'n_fr', 'm_np', 'm_r', 'm_f', 'm_fr'];
    let sum = 0;
    for (const k of keys) {
      const val = parseFloat(obj[k]);
      if (!isNaN(val) && val > 0) sum += val;
    }
    return sum;
  };

  let upCount = 0;
  let downCount = 0;

  const addItemsFromList = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const name = (item.name || item[' '] || item.title || '').trim();
      if (!name) continue;

      const baseVal = num(
        item['rvalue - nopotion'],
        num(item.rvalue, num(item.value, item.val))
      );

      const keys = ['r_np', 'r_r', 'r_f', 'r_fr', 'n_np', 'n_r', 'n_f', 'n_fr', 'm_np', 'm_r', 'm_f', 'm_fr'];
      const petObj = {
        r_np: baseVal,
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
        m_fr: num(item['mvalue - fly&ride'], item.mvalue),
        trends: {}
      };

      const prev = prevPets[name];
      const prevTrends = (prev && typeof prev.trends === 'object') ? prev.trends : {};
      let overallTrend = (prev && prev.trend) ? prev.trend : 'stable';

      const rawTrend = String(item.trend || item.demand || item.status || '').toLowerCase();
      if (rawTrend.includes('up') || rawTrend.includes('rise') || rawTrend.includes('overpay')) {
        overallTrend = 'up';
      } else if (rawTrend.includes('down') || rawTrend.includes('drop') || rawTrend.includes('htt') || rawTrend.includes('unstable')) {
        overallTrend = 'down';
      }

      for (const k of keys) {
        let vTrend = prevTrends[k] || overallTrend;
        if (prev && prev[k] > 0 && petObj[k] > 0) {
          if (petObj[k] > prev[k] * 1.005) {
            vTrend = 'up';
          } else if (petObj[k] < prev[k] * 0.995) {
            vTrend = 'down';
          }
        }
        petObj.trends[k] = vTrend;
      }

      if (Object.values(petObj.trends).includes('down')) {
        overallTrend = 'down';
        downCount++;
      } else if (Object.values(petObj.trends).includes('up')) {
        overallTrend = 'up';
        upCount++;
      }

      petObj.trend = overallTrend;
      compact.pets[name] = petObj;
    }
  };

  console.log('Доступные разделы в базе Elvebredd:', Object.keys(raw));
  for (const [key, val] of Object.entries(raw)) {
    if (Array.isArray(val)) {
      console.log(`Обрабатываю раздел "${key}": ${val.length} шт.`);
      addItemsFromList(val);
    }
  }

  fs.writeFileSync('values.json', JSON.stringify(compact));
  console.log(`Готово! Версия: ${compact.version}, предметов: ${Object.keys(compact.pets).length} (▲ UP: ${upCount}, ▼ DOWN: ${downCount})`);
})();
