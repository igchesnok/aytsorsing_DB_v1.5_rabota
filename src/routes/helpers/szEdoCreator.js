// ✅ [ПОСТАВКА 198] SzEdoCreator — ЕДИНЫЙ КЛАСС создания СЗ в ЭДО (портал
// АВТОВАЗА). Заменяет 5 копий одного и того же механизма в маршрутах
// (POST_CREATE_SZ_HR / POST_CREATE_SZ_SB / POST_CREATE_SZ_PROPUSK /
// POST_CREATE_SZ_SOGLAS / письмо «СЗ на транс. по дост. оборуд.» внутри
// POST_CREATE_SZ): код создания письма везде одинаковый и различается
// только НАСТРОЙКАМИ (тема, шаблон, подписант, режим номера — страница
// «Настройки ЭДО», config/edo.json через edo.loadEdoConfig) и СОДЕРЖИМЫМ
// письма (текст собирает вызывающий маршрут).
//
// ПОРЯДОК шагов (единый, как во всех 5 потоках — ничего не изменено):
//   1. POST Create_doc_on_template.aspx (krat_sod в cp1251-URL) -> d_kod;
//   2. KartEdit №1 + DocumentSave: карточка документа, подписант из
//      настроек (opts.keepSignatory=true, opts.defaults); номер/дата —
//      D_NOM/DATE_DOC карточки;
//   3. GET ViewShablon.aspx?mode=edit&d_kod= (ретраи, страница готова,
//      когда на ней есть блок адресата шапки FIO/DOLGN/KOMY — T112),
//      поля страницы -> KOMY пусто (T112 v2), подписант поверх (T112);
//   4. T53: имя-отчество адресата — из строки «Уважаемый …!» LETTER,
//      собранного порталом из шаблона; подмена в тексте письма;
//   5. LETTER -> SaveShablon.aspx (multipart со всеми полями страницы);
//   6. KartEdit №2 — финальная запись карточки (последний write;
//      не прерывает поток при ошибке);
//   7. вложения (opts.attach) — filesave.aspx, ошибка не прерывает.
//
// Все различия между СЗ передаются в конструктор/метод create():
//   cfgKey     — ключ настроек (shablon/tema/podpisant/sz_nomer.<cfgKey>);
//   kratSod    — уже собранная тема (маршрут делает applyTema сам);
//   letter     — текст письма (модалка WYSIWYG или автосборка);
//   podpisant  — { PODP, PODP_KOD, O_OTV_ISP } подписанта письма (шаги 3/6);
//   cardDefaults — поля ПОВЕРХ карточки (шаг 2); спец-режим HR: подписант
//                остаётся со страницы шаблона, из настроек только коды
//                (PODP_KOD/D_ISPOLN_KOD) — см. opts.hrCodes;
//   nomerMode  — 'avto' | 'otlozh' (rd/ch_otl); дефолт берётся из
//                cfg.sz_nomer.<cfgKey> (+fallback для propusk);
//   logName    — файл диагностики logs/edo_viewshablon_<logName>_last.html
//   и опции шагов: letterAttempts, soglasLoosePage (согласование КП
//                принимает страницу с ЛЮБЫМИ полями — прежний код),
//   attachments — [{ path, label }] файлы на портал после письма.
//
// МЕТОД create() ВОЗВРАЩАЕТ всё, что маршруты кладут в ответ клиенту
// (kod/nomer/data/letterFinal/uvazhaemyi/letterSaved/letterErr/...),
// БЕЗ записи в БД и БЕЗ WS — финальную запись (sz_*_id/nomer/data,
// notifyWithDependencies) делает маршрут: у каждого СЗ свои колонки.
'use strict';

const path = require('path');
const fs = require('fs');
const edo = require('./edoPortal.js');

// ✅ T37-C/T112: страница ViewShablon считается ГОТОВОЙ, когда на ней
// есть блок адресата шапки (FIO/DOLGN/KOMY); СЗ на транспорт при создании
// страницу не сохраняет вовсе (см._szTransportMode).
const PAGE_READY_FIELDS = ['FIO', 'DOLGN', 'KOMY'];

class SzEdoCreator {
  // opts:
  //   cfg        — конфиг ЭДО (edo.loadEdoConfig()); если нет — читается сам
  //   logName    — суффикс файла диагностики logs/edo_viewshablon_<logName>_last.html
  //   logTag     — префикс логов сервера (console.log/error)
  constructor(opts) {
    opts = opts || {};
    this.cfg = opts.cfg || edo.loadEdoConfig();
    this.logName = opts.logName || 'sz';
    this.logTag = opts.logTag || '[SzEdoCreator]';
    this.edoOpts = { cfg: this.cfg, rejectUnauthorized: this.cfg.reject_unauthorized };
  }

  // --- служебное: даты портала (ДД.ММ.ГГГГ) <-> ISO (веб-БД) ---
  static toRuDate(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
    return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
  }
  static toIsoDate(v) {
    const s = String(v || '').trim();
    const ru = /(\d{2})\.(\d{2})\.(\d{4})/.exec(s);
    if (ru) return `${ru[3]}-${ru[2]}-${ru[1]}`;
    const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : '';
  }

  // --- режим присвоения номера СЗ из настроек (✅ T55) ---
  // cfgKey — ключ в cfg.sz_nomer; fallbackKey — синоним (propusk -> sz_sb);
  // defaultMode — если в настройках пусто (различался по потокам):
  //   SB/propusk — 'otlozh', HR/soglas/transport — 'avto'.
  static nomerMode(cfg, cfgKey, fallbackKey, defaultMode) {
    const v = cfg && cfg.sz_nomer &&
      String(cfg.sz_nomer[cfgKey] !== undefined ? cfg.sz_nomer[cfgKey] : cfg.sz_nomer[fallbackKey]);
    if (v === 'avto') return 'avto';
    if (v === 'otlozh') return 'otlozh';
    return defaultMode || 'avto';
  }

  // --- диагностика: последний HTML страницы письма перед сохранением ---
  _savePageDiag(html) {
    try {
      const logsDir = path.join(__dirname, '..', '..', '..', 'logs');
      fs.mkdirSync(logsDir, { recursive: true });
      fs.writeFileSync(path.join(logsDir, 'edo_viewshablon_' + this.logName + '_last.html'),
        String(html), 'utf8');
    } catch (e) { /* диагностика не должна ломать алгоритм */ }
  }

  // =====================================================================
  // saveLetterOnly(kod, opts) — шаги 3-5 БЕЗ создания документа: письмо в
  // УЖЕ СОЗДАННЫЙ документ (kod = d_kod из Create_doc_on_template, сделан
  // вызывающим кодом ранее — как «СЗ на транс. по дост. оборуд.», где
  // между созданием и письмом формируется файл заявки). Opts:
  //   letter     — HTML тела письма;
  //   signPost   — { PODP, PODP_KOD, O_OTV_ISP } поверх полей страницы
  //                (обычно те же значения, что стояли в карточке документа);
  //   letterAttempts / soglasLoosePage — как в create().
  // Финальный KartEdit НЕ выполняется (документ сохранён вызывающим
  // кодом со своей карточкой). Возвращает { letterFinal, uvazhaemyi,
  // letterSaved, letterErr }.
  // =====================================================================
  async saveLetterOnly(kod, opts) {
    const o = opts || {};
    const cfg = this.cfg;
    if (!kod) throw new Error('SzEdoCreator.saveLetterOnly: не задан d_kod документа');
    if (!o.letter) throw new Error('SzEdoCreator.saveLetterOnly: не задан текст письма (letter)');

    // --- страница письма ViewShablon (ретраи T37-C/T112) ---
    let html = '';
    const maxAttempts = o.letterAttempts || 5;
    let badJsonPage = '';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      html = await edo.sendGetRequest(cfg.username, cfg.password,
        cfg.url + '/kisp/ViewShablon.aspx?mode=edit&d_kod=' + encodeURIComponent(kod), this.edoOpts);
      if (String(html).startsWith('{"oper": ')) { badJsonPage = String(html); html = ''; break; }
      if (!String(html).trim() || String(html).indexOf('<') < 0) continue;
      const pf = edo.collectShablonFormFields(html);
      if (!pf.length) continue;
      if (o.soglasLoosePage) break;
      const hasField = (nm) => pf.some((p) => String(p[0]).toUpperCase() === nm);
      if (PAGE_READY_FIELDS.every(hasField)) break;
    }
    if (badJsonPage) {
      const err = new Error('ViewShablon: ' + badJsonPage);
      err.statusCode = 502;
      throw err;
    }
    this._savePageDiag(html);
    const pageFields = edo.collectShablonFormFields(html);
    if (!pageFields.length) {
      const err = new Error('ViewShablon: портал вернул пустую страницу после ' + maxAttempts +
        ' запросов (баг портала ВАЗ). Повторите позже');
      err.statusCode = 502;
      throw err;
    }

    // подписант поверх полей страницы + KOMY пусто (✅ T112/T112 v2)
    const signPost = o.signPost || {};
    for (const p of pageFields) {
      const k = String(p[0]).toUpperCase();
      if (Object.prototype.hasOwnProperty.call(signPost, k)) p[1] = signPost[k];
    }
    for (const p of pageFields) {
      if (String(p[0]).toUpperCase() === 'KOMY') p[1] = '';
    }

    // --- T53: имя-отчество адресата — из «Уважаемый …!» LETTER шаблона ---
    const tplLetterPair = pageFields.find((p) => String(p[0]).toUpperCase() === 'LETTER');
    const uvazhaemyi = edo.extractGreetingName(tplLetterPair ? tplLetterPair[1] : '');
    const letterFinal = uvazhaemyi ? edo.applyGreetingName(o.letter, uvazhaemyi) : o.letter;

    // --- LETTER -> SaveShablon.aspx (multipart, поля со страницы) ---
    let letterSaved = false, letterErr = '';
    try {
      letterSaved = await edo.saveTemplateToPortal(
        kod, letterFinal, cfg.username, cfg.password,
        Object.assign({}, this.edoOpts, { fields: pageFields })
      );
    } catch (e) {
      letterErr = e.message;
    }
    if (!letterSaved) letterErr = letterErr || 'Портал вернул статус, отличный от 200';

    return { letterFinal, uvazhaemyi: uvazhaemyi || '', letterSaved, letterErr: letterErr || '' };
  }

  // =====================================================================
  // create() — единый механизм. opts:
  //   kratSod      — тема письма (обязателен; маршруты собирают applyTema);
  //   letter       — HTML тела письма (обязателен; модалка или автосборка);
  //   cfgKey       — ключ настроек потока (shablon/tema/podpisant/sz_nomer)
  //   shablonId    — идентификатор шаблона (cfg.shablon.<cfgKey> + дефолт)
  //   nomerMode    — 'avto' | 'otlozh' (rd/ch_otl; см. nomerMode())
  //   cardDefaults — объект поверх карточки шага 2 ({PRIVACY, PODP, ...})
  //   signPost     — { PODP, PODP_KOD, O_OTV_ISP } подписанта письма
  //                  (шаг 3 поверх полей страницы; обычно те же значения,
  //                  что cardDefaults — ✅ T112)
  //   letterAttempts    — попытки GET ViewShablon (дефолт 5; soglas — 3)
  //   soglasLoosePage   — true: страница готова при ЛЮБЫХ полях (согласование
  //                       КП — прежний код не требовал блока адресата)
  //   finalDefaults     — поля финального KartEdit (шаг 6); по умолчанию
  //                       {PRIVACY:'D', ...signPost} — как у всех потоков
  //   noFinalKartEdit   — true: шаг 6 пропускается (нет в некоторых потоках)
  //   attachments — [{ path, label }] — файлы на портал после письма
  //                  (label = имя файла на портале; ✅ T51-b)
  // Возвращает { kod, szNomer, szDataRaw, szDataIso, card, letterFinal,
  //   uvazhaemyi, letterSaved, letterErr, nomerMode, attachments }.
  // Ошибки портала бросаются исключениями с текстом как раньше (маршрут
  // отдаёт их клиенту с прежним кодом статуса через err.statusCode).
  // =====================================================================
  async create(opts) {
    const o = opts || {};
    if (!o.kratSod) throw new Error('SzEdoCreator: не задана тема письма (kratSod)');
    if (!o.letter) throw new Error('SzEdoCreator: не задан текст письма (letter)');
    const cfg = this.cfg;
    if (!cfg.username || !cfg.password) {
      const e = new Error('Не заданы учётные данные портала ЭДО (config/edo.json: username, password)');
      e.statusCode = 500;
      throw e;
    }

    // --- ШАГ 1: POST Create_doc_on_template.aspx -> kod = d_kod ---
    const shablonId = String(o.shablonId ||
      (cfg.shablon && cfg.shablon[o.cfgKey]) || '');
    if (!shablonId) {
      const e = new Error('SzEdoCreator: не задан идентификатор шаблона СЗ (Настройки ЭДО → «Идентификатор шаблона»)');
      e.statusCode = 500;
      throw e;
    }
    const nomerMode = o.nomerMode || 'avto';
    const szRd = nomerMode === 'avto' ? '1' : '2';
    const szOtl = nomerMode === 'avto' ? '1' : '2';
    const postData = 'krat_sod=' + edo.urlEncodeWin1251(o.kratSod) +
      '&rd=' + szRd + '&data_doc=&DELO=1F010-00&privacy=D&d_kod=' + shablonId +
      '&d_type=V01&ch_txt=1&ch_otl=' + szOtl + '&ch_rez=0&ch_ree=1&ch_mrsh=1';
    const response = await edo.sendPostRequest(cfg.username, cfg.password,
      cfg.url + '/kisp/Create_doc_on_template.aspx', postData, this.edoOpts);
    let kod;
    try { kod = edo.parseDkodFromResponse(response); }
    catch (e) {
      const err = new Error('Создание документа в ЭДО не удалось: ' + e.message);
      err.statusCode = 502;
      throw err;
    }

    // --- ШАГ 2: KartEdit №1 — карточка документа (подписант из настроек) ---
    const card = edo.createCardParams();
    const cardDefaults = Object.assign({ PRIVACY: 'D' }, o.cardDefaults || {});
    try {
      await edo.kartEdit(cfg.username, cfg.password, kod, card,
        Object.assign({}, this.edoOpts, { keepSignatory: true, defaults: cardDefaults }));
    } catch (e) {
      const err = new Error('Ошибка сохранения карточки ЭДО: ' + e.message);
      err.statusCode = 502;
      throw err;
    }
    const szNomer = String(card.D_NOM == null ? '' : card.D_NOM).trim();
    const szDataRaw = String(card.DATE_DOC == null ? '' : card.DATE_DOC).trim();
    const szDataIso = SzEdoCreator.toIsoDate(szDataRaw) || szDataRaw;

    // --- ШАГ 3: страница письма ViewShablon (ретраи T37-C/T112) ---
    let html = '';
    const maxAttempts = o.letterAttempts || 5;
    let badJsonPage = '';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      html = await edo.sendGetRequest(cfg.username, cfg.password,
        cfg.url + '/kisp/ViewShablon.aspx?mode=edit&d_kod=' + encodeURIComponent(kod), this.edoOpts);
      if (String(html).startsWith('{"oper": ')) { badJsonPage = String(html); html = ''; break; }
      if (!String(html).trim() || String(html).indexOf('<') < 0) continue;
      const pf = edo.collectShablonFormFields(html);
      if (!pf.length) continue;
      if (o.soglasLoosePage) break; // КП: страница с любыми полями (прежний код)
      const hasField = (nm) => pf.some((p) => String(p[0]).toUpperCase() === nm);
      if (PAGE_READY_FIELDS.every(hasField)) break;
    }
    if (badJsonPage) {
      const err = new Error('ViewShablon: ' + badJsonPage);
      err.statusCode = 502;
      throw err;
    }
    this._savePageDiag(html);
    const pageFields = edo.collectShablonFormFields(html);
    if (!pageFields.length) {
      const err = new Error('ViewShablon: портал вернул пустую страницу после ' + maxAttempts +
        ' запросов (баг портала ВАЗ). Повторите позже');
      err.statusCode = 502;
      throw err;
    }

    // подписант письма — ЖЁСТКО поверх полей страницы (✅ T112: страница
    // свежесозданного документа может показать подписанта/исполнителя
    // шаблона — SaveShablon перезаписывает поля POST-значениями)
    const signPost = o.signPost || {};
    for (const p of pageFields) {
      const k = String(p[0]).toUpperCase();
      if (Object.prototype.hasOwnProperty.call(signPost, k)) p[1] = signPost[k];
    }
    // KOMY — пусто: скрытое поле адресата; портал кладёт туда ФАМИЛИЮ
    // ТЕКСТОМ, а принимает пусто («не менять») или код справочника —
    // фамилия текстом затирает «кому адресовано» (✅ T112 v2)
    for (const p of pageFields) {
      if (String(p[0]).toUpperCase() === 'KOMY') p[1] = '';
    }

    // --- ШАГ 4 (T53): имя-отчество адресата — из «Уважаемый …!» LETTER
    //     шаблона (портал собрал письмо из шаблона для ЭТОГО документа) ---
    const tplLetterPair = pageFields.find((p) => String(p[0]).toUpperCase() === 'LETTER');
    const uvazhaemyi = edo.extractGreetingName(tplLetterPair ? tplLetterPair[1] : '');
    const letterFinal = uvazhaemyi ? edo.applyGreetingName(o.letter, uvazhaemyi) : o.letter;

    // --- ШАГ 5: LETTER -> SaveShablon.aspx (multipart, поля со страницы) ---
    let letterSaved = false, letterErr = '';
    try {
      letterSaved = await edo.saveTemplateToPortal(
        kod, letterFinal, cfg.username, cfg.password,
        Object.assign({}, this.edoOpts, { fields: pageFields })
      );
    } catch (e) {
      letterErr = e.message;
    }
    if (!letterSaved) letterErr = letterErr || 'Портал вернул статус, отличный от 200';

    // --- ШАГ 6: KartEdit №2 — финальная запись карточки (✅ T112: последний
    //     write в документ — KartEdit+DocumentSave; ошибка не прерывает) ---
    let finalCard = null;
    if (!o.noFinalKartEdit) {
      const finalDefaults = o.finalDefaults ||
        Object.assign({ PRIVACY: 'D' }, signPost);
      try {
        finalCard = await edo.kartEdit(cfg.username, cfg.password, kod, edo.createCardParams(),
          Object.assign({}, this.edoOpts, { keepSignatory: true, defaults: finalDefaults }));
        console.log(this.logTag + ' финальная карточка: PODP=' + (finalCard.PODP || '') +
          ' PODP_KOD=' + (finalCard.PODP_KOD || '') + ' D_NOM=' + (finalCard.D_NOM || ''));
      } catch (e) {
        console.error(this.logTag + ' финальный KartEdit карточки:', e.message);
      }
    }

    // --- ШАГ 7: вложения (filesave.aspx; ошибка не прерывает — как VBA) ---
    const attachments = [];
    if (Array.isArray(o.attachments) && o.attachments.length) {
      for (const f of o.attachments) {
        const r = { file: f.label, ok: false, error: '' };
        try {
          const okUp = await edo.uploadFileToPortal(f.path, kod, cfg.username, cfg.password,
            Object.assign({}, this.edoOpts, { fileName: f.label }));
          r.ok = !!okUp;
          if (!r.ok) r.error = 'портал вернул статус, отличный от 200';
        } catch (e) {
          r.error = e.message;
        }
        attachments.push(r);
      }
    }

    return {
      kod,                 // d_kod документа в ЭДО
      szNomer,             // D_NOM карточки (№ письма)
      szDataRaw,           // дата как вернул портал (уходит в шаблоны VBA)
      szDataIso,           // ISO — для input type=date
      szDataRu: SzEdoCreator.toRuDate(szDataIso) || szDataRaw,
      card,                // карточка шага 2 (PODP/PODP_KOD для ответа)
      finalCard,           // финальная карточка шага 6 (может быть null)
      letterFinal,         // ✅ T53: текст с персональным приветствием
      uvazhaemyi: uvazhaemyi || '',
      letterSaved,         // письмо сохранено на портал
      letterErr: letterErr || '',
      nomerMode,
      attachments          // итог вложений (пусто, если не было)
    };
  }
}

module.exports = { SzEdoCreator, PAGE_READY_FIELDS };
