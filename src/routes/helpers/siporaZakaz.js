// ============================================================
// src/routes/helpers/siporaZakaz.js
// ==== [ПОСТАВКА 052] ПОЛУЧЕНИЕ ДАННЫХ ПО ЗАКАЗУ (SIPORA zr34n) ====
// Описание запроса — «получение данных по заказу.xlsx» (от заказчика):
//   GET https://tportal.vaz.ru/sipora/zr34n/load/mask/A
//       ?NOMZAK=<заказ ПТО> [&_sc[DATAZAK]=%3D &DATAZAK=<ДД.ММ.ГГГГ>]
// Достаточно параметров NOMZAK + _sc[DATAZAK] + DATAZAK (дата создания
// заказа — из плана производства, пары «заказ + дата» [ПОСТАВКА 051]).
// Ответ — jqGrid JSON: {"total":1,"page":1,"records":"1",
//   "rows":[{"id":1,"cell":[ ... ]}]}
// КИРИЛЛИЦА в cell приходит \uXXXX — парсеры siporaNaklad (ParseCells/
// ParseApiRows) это разворачивают.
//
// ВАЖНО (из описания): для правильной работы с сайтом нужно передать
// куки, полученные при авторизации, иначе сайт заблочит пользователя.
// Как и во всех обращениях к SIPORA (накладные М-15, T38), аутентификация
// выполняется Basic-заголовком (edo.sendGetRequest, учётные данные —
// config/edo.json, те же, что у ЭДО) — http-сессия с куками устанавливается
// сервером автоматически в рамках одного соединения.
//
// НУМЕРАЦИЯ CELL (0-базная в JS; в описании заказчика 1-базная по строкам
// примера, где одна строка текста содержит 2 элемента — поэтому индексы
// отличаются от авторских на 1 после 8-го элемента):
//   cell[1]  — код изделия        (автор: cell 2)
//   cell[2]  — цех изготовитель   (автор: cell 3) — ПО НЕМУ берём передел
//              (справочник cex_zatrat.ceh → peredel, как на странице плана);
//   cell[4]  — наименование изделия (автор: cell 5);
//   cell[22] — состояние заказа   (автор: cell 22; «2» ИЛИ «0» = ОТКРЫТ,
//              ✅ [ПОСТАВКА 240] условие заказчика: открытые заказы ещё
//              равны 0);
//   cell[24] — количество в заказе (автор: cell 24).
// ============================================================
'use strict';

const { parseApiRows } = require('./siporaNaklad');

// База подсистемы «заказы» SIPORA (как sipora_url для ou38, но zr34n)
function getZakazBaseUrl(cfg) {
  const u = cfg && cfg.sipora_zak_url ? String(cfg.sipora_zak_url).replace(/\/+$/, '') : '';
  return u || 'https://tportal.vaz.ru/sipora/zr34n';
}

// cell-индексы ответа (см. шапку файла)
const ZAKAZ_FIELD_MAP = { KODIZD: 1, IZGOT: 2, NAIM: 4, SOST: 22, KOLVO: 24 };

// <BR> / <FONT COLOR = BLUE>…</FONT> — HTML разметка в cell не нужна
function stripHtml(s) {
  return String(s == null ? '' : s)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// YYYY-MM-DD → ДД.ММ.ГГГГ (дата заказа в параметре DATAZAK)
function toRuDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '').trim());
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

/**
 * Данные заказа из SIPORA (tportal.vaz.ru/sipora/zr34n).
 * @param {Object} cfg  — loadEdoConfig() (username/password/reject_unauthorized
 *                        [+ опц. sipora_zak_url]);
 * @param {string} zak  — номер заказа ПТО;
 * @param {string} dataZak — дата заказа 'YYYY-MM-DD' (необязательно: если
 *                        известна — передаётся в DATAZAK).
 * @returns {Promise<{found:boolean, nomzak:string, kod_izdeliya:string,
 *                    ceh_izgot:string, naimenovanie:string, sostoyanie:string,
 *                    kolvo:string, error:string}>}
 */
async function getZakazData(cfg, zak, dataZak) {
  const out = { found: false, nomzak: String(zak || '').trim(), kod_izdeliya: '',
    ceh_izgot: '', naimenovanie: '', sostoyanie: '', kolvo: '', error: '' };
  const nom = String(zak || '').trim();
  if (!nom) { out.error = 'не указан номер заказа'; return out; }

  // ✅ [ПОСТАВКА 239] МОК-РЕЖИМ (cfg.sipora_mock = true, config/edo.json):
  // портал АВТОВАЗа доступен ТОЛЬКО из внутренней сети предприятия —
  // снаружи любой запрос получает страницу «доступа нет»/таймаут, и
  // проверить раскраску заказов ПТО (серый/красный/зелёный) по реальному
  // ответу невозможно. Мок ВОЗВРАЩАЕТ СИНТЕТИЧЕСКИЙ jqGrid-ответ того же
  // формата, что отдаёт портал ({"total","page","records","rows":[{"id",
  // "cell":[…]}]}, кириллица \uXXXX — как настоящий), БЕЗ обращения к
  // сети: состояние заказа детерминировано по номеру (последняя цифра):
  //   0/1/2 → «2» открыт  (зелёный), 3 → «0» тоже ОТКРЫТ (✅ [ПОСТАВКА
  //   240] условие заказчика: открытые заказы ещё равны 0 — состояние
  //   «0» должно краситься зелёным), 4/5 → «9» закрыт (красный),
  //   6/7 → строк нет («заказ не найден на портале»), 8/9 → HTML-страница
  //   «сайт недоступен» (серый — проверка классификации [ПОСТАВКА 222]).
  // ВАЖНО: мок НЕ подменяет parseApiRows — синтетический ответ проходит
  // через ТУ ЖЕ цепочку парсинга/классификации, что и реальный.
  if (cfg && cfg.sipora_mock) {
    const lastDigit = parseInt(nom.slice(-1), 10) || 0;
    const kod = '851041' + nom.slice(-4).padStart(4, '0');
    if (lastDigit === 8 || lastDigit === 9) {
      // страница-заглушка портала (как реальная при недоступности сайта)
      return Object.assign(out, {
        error: 'портал вернул страницу вместо данных — сайт недоступен («Доступ запрещен»)'
      });
    }
    if (lastDigit === 6 || lastDigit === 7) {
      // корректный jqGrid JSON без строк: заказа нет
      return Object.assign(out, { error: 'заказ не найден на портале (NOMZAK=' + nom + ')' });
    }
    // ✅ [240]: 0/1/2 → «2», 3 → «0» (открытые — тоже зелёный), 4/5 → «9»
    const sostoyanie = (lastDigit <= 2) ? '2' : (lastDigit === 3 ? '0' : '9');
    // cell-массив jqGrid: индексы по ZAKAZ_FIELD_MAP — cell[1] KODIZD,
    // cell[2] IZGOT, cell[4] NAIM, cell[22] SOST, cell[24] KOLVO
    const cell = [
      '0',                           // cell[0] — прочее (см. карту индексов)
      kod,                           // cell[1] — код изделия (KODIZD)
      '\u041c\u0421\u0420-2',        // cell[2] — цех-изготовитель (IZGOT)
      '',
      '\u0421\u0442\u043e\u0439\u043a\u0430 \u043c\u043e\u043d\u0442\u0430\u0436\u043d\u0430\u044f', // cell[4] — наименование (NAIM)
      '', '', '', '', '', '',        // cell[5..10]
      '', '', '', '', '', '',        // cell[11..16]
      '', '', '', '', '',            // cell[17..21]
      sostoyanie,                    // cell[22] — состояние (SOST); «2»/«0» = ОТКРЫТ ([240])
      '',                            // cell[23]
      '10'                           // cell[24] — количество (KOLVO)
    ];
    // jqGrid-ответ портала: тот же формат, что разбирает parseApiRows
    // (кириллица \uXXXX — как в реальных ответах портала)
    const mockResponse = JSON.stringify({
      total: 1, page: 1, records: '1',
      rows: [{ id: 1, cell }]
    });
    const rows = parseApiRows(mockResponse, ZAKAZ_FIELD_MAP);
    if (!rows.length) {
      out.error = 'заказ не найден на портале (NOMZAK=' + nom + ')';
      return out;
    }
    const r = rows[0];
    out.kod_izdeliya = stripHtml(r.KODIZD);
    out.ceh_izgot = stripHtml(r.IZGOT);
    out.naimenovanie = stripHtml(r.NAIM);
    out.sostoyanie = stripHtml(r.SOST);
    out.kolvo = stripHtml(r.KOLVO);
    out.found = true;
    return out;
  }

  const ru = toRuDate(dataZak);
  const url = getZakazBaseUrl(cfg) + '/load/mask/A' +
    '?NOMZAK=' + encodeURIComponent(nom) +
    (ru ? '&_sc%5BDATAZAK%5D=%3D&DATAZAK=' + encodeURIComponent(ru) : '');

  const edo = require('./edoPortal');
  let response = '';
  try {
    response = await edo.sendGetRequest(cfg.username, cfg.password, url, {
      rejectUnauthorized: cfg.reject_unauthorized,
      timeoutMs: 30000
    });
  } catch (e) {
    out.error = 'ошибка соединения с порталом: ' + (e.message || e);
    return out;
  }
  // ошибка API ({"oper":"ERR",...}) или HTTP-статус не 200
  // (sendGetRequest при HTTP-статусе ≠ 200 отдаёт {"oper":"ERR",...})
  if (!response || response.indexOf('"ERR"') >= 0) {
    out.error = 'портал вернул ошибку: ' + String(response || 'пустой ответ').slice(0, 160);
    return out;
  }

  // ✅ [ПОСТАВКА 222] КЛАССИФИКАЦИЯ ОТВЕТА ПО СОДЕРЖИМОМУ (правило
  // заказчика): РАБОЧИЙ сайт отвечает JSON (jqGrid); если пришла
  // HTML-СТРАНИЦА — это ИНФОРМАЦИЯ ПОРТАЛА «сайт недоступен»
  // (страница-заглушка), а НЕ данные заказа. Раньше такая страница
  // проваливалась в parseApiRows → «заказ не найден на портале» —
  // экспорт продолжал формироваться, будто заказ реально отсутствует.
  // Полного отсутствия ответа (таймаут, отказ соединения) здесь нет —
  // это catch «ошибка соединения с порталом» выше.
  if (/^\s*</.test(response) || /<html[\s>]/i.test(response)) {
    const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(response);
    out.error = 'портал вернул страницу вместо данных — сайт недоступен' +
      (t && stripHtml(t[1]) ? ' («' + stripHtml(t[1]).slice(0, 120) + '»)' : '');
    return out;
  }

  const rows = parseApiRows(response, ZAKAZ_FIELD_MAP);
  if (!rows.length) {
    // корректный JSON без строк — ДЕФИНИТИВНЫЙ ответ портала: заказа нет
    out.error = 'заказ не найден на портале (NOMZAK=' + nom + ')';
    return out;
  }
  const r = rows[0];
  out.kod_izdeliya = stripHtml(r.KODIZD);
  out.ceh_izgot = stripHtml(r.IZGOT);
  out.naimenovanie = stripHtml(r.NAIM);
  out.sostoyanie = stripHtml(r.SOST);
  out.kolvo = stripHtml(r.KOLVO);
  out.found = true;
  return out;
}

// Передел по цеху изготовителю (справочник cex_zatrat: ceh → peredel,
// тот же справочник, что на странице плана «Цех затрат → Передел»)
async function peredelByCeh(db, ceh) {
  const v = String(ceh || '').trim();
  if (!v) return null;
  return await db.get(
    `SELECT ceh, peredel, nazvanie FROM cex_zatrat
      WHERE UPPER(TRIM(CAST(ceh AS TEXT))) = UPPER(TRIM(?)) LIMIT 1`, [v]);
}

module.exports = { getZakazBaseUrl, getZakazData, peredelByCeh, ZAKAZ_FIELD_MAP };
