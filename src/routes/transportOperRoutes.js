// ============================================================
// src/routes/transportOperRoutes.js
// API: ТРАНСПОРТНЫЕ ОПЕРАЦИИ
// ВСЕ GET через buildSyntheticQuery, мутации через notifyWithDependencies
// [ПОСТАВКА 203] ПЕЧАТЬ ТАЛОНОВ КАЧЕСТВА: GET quality-certs-data + POST quality-certs
//   (кнопка «Печать талонов качества» вкладки «Документы»; Excel по шаблону «Талон
//   качества.xlsx», отдельный талон на каждый заказ ПТО грузовых позиций)
// [ПОСТАВКА 034] ПАРАЛЛЕЛЬНЫЕ ШАГИ: computePositionFlow возвращает
//   availableSteps — ВСЕ одновременно доступные шаги позиции; GET_AVAILABLE
//   предлагает заявки любого доступного шага, checkPlanPozForTrip принимает
//   партию по заявке любого доступного шага
// [ПОСТАВКА 038] М-15 (SIPORA): ПРОВЕРКА НОМЕНКЛАТУРЫ ПОЗИЦИИ — ПО ЦЕХУ
//   САМОЙ ПОЗИЦИИ ПЛАНА. При добавлении позиции в созданную накладную М-15
//   lookup номенклатуры (KMPN, getProductInfo) выполняется по «Цех изг.»
//   ГРУЗОВОЙ ПОЗИЦИИ — COALESCE(NULLIF(cz.ceh,''), p.cex_zatrat), ровно
//   как колонка «Цех изг.» таблицы «Список позиций на отправку» вкладки
//   «Детали груза»; пусто у позиции — прежний цех операции (toCexIzgot).
//   ЗАГОЛОВОК накладной (отправитель/получатель, поиск и удаление
//   существующих) — по-прежнему цех операции id="toCexIzgot".
// ============================================================
// [ПОСТАВКА 026] РЕЖИМ «РАБОТЫ НА ТЕРРИТОРИИ ЗАКАЗЧИКА (АВТОВАЗ)»:
//   • POST/PUT принимают и хранят rabota_na_territorii_vaz (1/0) —
//     колонка transport_oper.rabota_na_territorii_vaz (CREATE TABLE +
//     ensureCol в src/Database.js); список операций отдаёт её в toper.*;
//   • чекбокс и переключение видимости блоков вкладок — на клиенте
//     (transport-ops.html, transportOpsReceiver.js, transport-ops.css);
//   • блок «СЗ о пропуске транспорта» на вкладке «Документы» — ЗАГЛУШКА
//     (disabled): реализация (ЭДО АВТОВАЗ, «Настройки ЭДО») — в
//     следующей поставке.
// ============================================================

const { parseBody, send, generateId } = require('../utils');
const {
  normalizeFk,
  validateFk,
  validateFkArray,
  safeNum,
  safeStr
} = require('./helpers/fkHelpers');
const { buildSyntheticQuery, getDependencies } = require('./helpers/syntheticTables');
// ✅ Кир→Лат: JS-сравнение через общий хелпер гомоглифов
const { matches: hgMatches } = require('./helpers/homoglyphs');
// ✅ T37-B: СЗ в ЭДО АВТОВАЗа (tportal.vaz.ru) — порт VBA modEDO
// (Create_doc/KartEdit/DocumentSave/filesave) и modExcelZavkaOtgryz
// (файл заявки из шаблона; исправление порчи shared-формул/calcChain)
const edo = require('./helpers/edoPortal');
// ✅ [ПОСТАВКА 198]: единый класс создания СЗ в ЭДО — все СЗ (СБ, ответ.
// хранение, пропуск, согласование КП, письмо оборудования) создаются им
const { SzEdoCreator } = require('./helpers/szEdoCreator');
const szExcel = require('./helpers/szExcel');
// ✅ T57: движок расчёта тарных мест по трём типам груза
const tarnCalc = require('./helpers/tarnCalc');
const sipora = require('./helpers/siporaNaklad'); // ✅ T38: накладные М-15 в системе ВАЗ (SIPORA tportal.vaz.ru/sipora/ou38)
const browserLauncher = require('./helpers/browserLauncher'); // ✅ T44: открытие документа в браузере по умолчанию (Яндекс Браузер, референс nak_M_15)
// ✅ T59: конвертер xlsx -> HTML для предпросмотра СЗ в браузере
const { generatePreviewHTML, exportTarnPozToExcel, exportQualityCerts } = require('../excelService'); // ✅ T131; ✅ [ПОСТАВКА 203] талоны качества

const fs = require('fs');
const path = require('path');

// ================================================================
// ✅ ЗАТРАТЫ (перенос логики VBA frmTransportOper + modSHPZ_Peredel):
// - ШПЗ позиции вычисляется из plan.zak_pto: 3-я..5-я цифры заказа
//   (VBA Mid(zak,3,3)) ищутся в списках «с»/«о», иначе «ошибка»;
// - «с»/«о» подменяются полными наименованиями (cmdAvtozapPar_Click);
// - Сч/Б — параллельный список (cbShPZ_Change: cbSB.ListIndex =
//   cbShPZ.ListIndex), ровно ДВА значения. Значения в коде VBA не
//   хранятся (заданы в дизайнере формы) — при расхождении править
//   ТОЛЬКО список SHPZ_SB_LIST ниже;
// - Передел автоназначается по цеху-изготовителю (txtCexIzgot_Change);
//   цех в веб-БД хранится КОДОМ cex_zatrat.ceh (НЕ id).
// ================================================================
// [ПОСТАВКА 028] ШПЗ-справочники (ZAK_SHZ_LISTS/SHPZ_NAME) и zakToShz вынесены
// в helpers/shpz.js — ЕДИНЫЙ источник определения ШПЗ со страницей
// «Оплата работ» (там ШПЗ показывается рядом с каждым заказом ПТО)
const { zakToShz, SHPZ_NAME } = require('./helpers/shpz');
// ✅ [ПОСТАВКА 199] состояние заказов ПТО (SIPORA zr34n) — как на странице
// «Оплата работ» (диалог «Распределение суммы платежки» / экспорт в 1С)
const siporaZakaz = require('./helpers/siporaZakaz');
const { loadEdoConfig } = require('./helpers/edoPortal');
const SHPZ_SB_LIST = [
  { shpz: 'ШПЗ - 230510220', sb: '230510220' },
  { shpz: 'ШПЗ - 230520220', sb: '230520220' }
];

// ================================================================
// ✅ ТИПЫ ГРУЗА (виды заготовок) — бизнес-логика пользователя:
// - «Детали на деревянной таре» — VBA CalculatePalletCountByOrder
//   (поддон 1200x800, негабарит = штука/поддон);
// - «Заготовки в листах» — гильотинный раскрой листа, припуск 4 мм;
// - «Заготовки в прутках» — резка прутка по длине детали, припуск 5 мм.
// - «Смешанный груз» (T56) — тип каждой позиции по её параметрам:
//   лист -> раскрой листа, пруток -> связка, иначе штучная (поддоны);
//   места с листами ограничены высотой 1000 мм (штабель делится).
// Параметры листа/прутка хранятся в plan (list_dlina/list_shirina/
// list_tolshina/prutok_dlina); пусто = деталь/заготовка ШТУЧНЫЕ.
// ================================================================
const LIST_PRIPUSK_MM = 0;     // T56-f/T57-d: припуск на рез (0 = ВСТЫК, как в ручном раскрое цеха)
const PRUTOK_PRIPUSK_MM = 5;   // припуск на рез при резке прутка
const PALLET_W_MM = 1200, PALLET_H_MM = 800; // поддон (VBA CalculatePalletCountByOrder)
const STEEL_DENSITY_KG_MM3 = 7.85e-6;        // fallback плотности (сталь 7850 кг/м3)
const VID_GRUZA_LIST = ['tara', 'listy', 'prutki'];
const LIST_STACK_LIMIT_MM = 1000; // T56: лимит высоты стопки листов на тарное место

// [ПОСТАВКА 028] zakToShz определена в helpers/shpz.js (см. require выше)

// числа бывают строками с запятой ('40,9') — как в SafeConvertToDouble VBA
function safeNumRu(v) {
  const n = parseFloat(String(v == null ? '' : v).replace(',', '.'));
  return isNaN(n) ? 0 : n;
}

function round3(v) { return Math.round(v * 1000) / 1000; }

// ✅ T57: производные ОБЩИЕ поля операции из таблицы тарных мест
// (кол-во мест = Σ, вес = Σ, габариты = макс, объём = Σ Д×Ш×В×кол-во,
//  штабелируемость = «да» если есть штабелируемые места; в UI общих
//  полей больше нет — источник истина tarn_mesta из модального диалога)
function tarnMestaDerived(tm) {
  let arr = tm;
  if (typeof tm === 'string') { try { arr = JSON.parse(tm); } catch { return null; } }
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const n = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(x) ? 0 : x; };
  let mest = 0, ves = 0, L = 0, W = 0, H = 0, obem = 0, shtabil = 'нет';
  const tips = new Set();
  for (const g of arr) {
    mest += Math.round(n(g.kolvo));
    ves += n(g.ves_kg);
    L = Math.max(L, n(g.dlina_m)); W = Math.max(W, n(g.shirina_m)); H = Math.max(H, n(g.vysota_m));
    obem += n(g.dlina_m) * n(g.shirina_m) * n(g.vysota_m) * n(g.kolvo);
    if (String(g.shtabil) === 'да') shtabil = 'да';
    if (g.tip) tips.add(String(g.tip));
  }
  return {
    tarn_places: String(mest),
    brutto_ves_kg: String(Math.round(ves * 100) / 100),
    dlina_m: L ? String(Math.round(L * 1000) / 1000) : '',
    shirina_m: W ? String(Math.round(W * 1000) / 1000) : '',
    vysota_m: H ? String(Math.round(H * 1000) / 1000) : '',
    obem_m3: String(Math.round(obem * 1000) / 1000),
    shtabil_gryz: shtabil,
    vid_gruza: tips.size === 1 ? [...tips][0] : (tips.size > 1 ? 'smesh' : '')
  };
}

// T56-b: конструкторская марка материала для партии плана (оснастка позиции)
async function osnMarkaForPlan(db, planPerevozokId) {
  if (!planPerevozokId) return '';
  const r = await db.get(`
    SELECT o.marka_materiala AS m
    FROM plan_perevozok pp
    JOIN plan p ON pp.id_plana = p.id
    JOIN osnastka o ON p.id_osnastka = o.id
    WHERE pp.id = ?
  `, [planPerevozokId]);
  return (r && r.m != null) ? String(r.m).trim() : '';
}

// T56-b: марка-факт грузовой позиции: из запроса, иначе конструкторская
function pozMarkaFact(v, osnMarka) {
  const s = String(v == null ? '' : v).trim();
  return s || String(osnMarka || '').trim() || '';
}

// Построчные параметры позиции (BuildTransportArray): итоговые веса
// (вес единицы x количество), объём позиции, ШПЗ и его наименование
function enrichPozRow(r, qty) {
  const q = safeNumRu(qty);
  r.ves_det_tot = safeNumRu(r.ves_det) * q;
  r.ves_zag_tot = safeNumRu(r.ves_zag) * q;
  const v = round3((safeNumRu(r.dlina) * safeNumRu(r.shirina) * safeNumRu(r.vysota)) / 1000000000);
  r.obem_poz = round3(v * q);
  r.shpz = zakToShz(r.zak_pto);
  r.shpz_name = SHPZ_NAME[r.shpz] || '';
  // ✅ ТИПЫ ГРУЗА: строка «Лист Д×Ш×Т» для колонки таблицы (1500×6000×3)
  const lD = safeNumRu(r.list_dlina), lW = safeNumRu(r.list_shirina), lT = safeNumRu(r.list_tolshina);
  r.list_params = (lD > 0 && lW > 0 && lT > 0) ? `${lD}×${lW}×${lT}` : '';
  // T56-b: марка материала — факт (грузовая позиция) или конструкторская (оснастка)
  r.marka_eff = String(r.marka_materiala || '').trim() || String(r.marka_materiala_osn || '').trim();
  return r;
}

// ================================================================
// НОВЫЙ АЛГОРИТМ ПРОДВИЖЕНИЯ ПО МАРШРУТУ (фактическое перемещение):
// физическое состояние позиции плана (сколько на ПТО, сколько у контрагента,
// какой шаг готов к перемещению) вычисляется ТОЛЬКО по факту —
// партиям gryz_poz, размещённым в рейсах transport_oper.
// Рейс доставлен: transport_oper.status = 'Выполнена' (канон статусов:
// Новая -> Ожидает отправки -> В пути -> Выполнена) либо заполнена pribytie_data.
// Если партии позиции нет в transport_oper/gryz_poz и есть КП — она на ПТО,
// готовая к 1-му шагу маршрута.
// Заявки plan_perevozok физику НЕ двигают — только резервируют количество.
// Шаг закрывается ТОЛЬКО доставкой (доставлено >= запланировано).
// Незавершёнка (запланировано/в пути без доставки) делает шаг АКТИВНЫМ
// с available = 0 (blockedStep) — заявки этого шага видны для загрузки
// партиями в рейсы, а следующий шаг не наступил.
// ГОТОВНОСТЬ К ОТПРАВКЕ (бизнес-правило) — доставка рейса НЕ равна готовности:
// - 1-й шаг (отправка заготовки с ПТО) доступен, только если в позиции плана
//   заполнена дата готовности заготовки (plan.data_yes_zagot);
// - следующий шаг доступен, когда шаг-поставщик ЗАВЕРШЁН на стороне получателя:
//   последняя (по порядку добавления) операция шага имеет фактическую дату
//   окончания в fakt_marshruta (data_fakt_end) для доставленной партии;
//   строки факта создаются автоматически при добавлении партии в рейс
//   (createFaktForPoz ниже);
// - шаг без операций или партия без строк факта (легаси-данные) —
//   готовность принимается по факту доставки рейса.
// v8 (пул по последней операции): готовое количество партии = ВЫПОЛНЕННОЕ
// КОЛИЧЕСТВО ПОСЛЕДНЕЙ операции шага (kolvo_vypolneno по rowid; NULL/легаси
// = полное количество партии) — только оно попадает в доступные перевозки;
// количества промежуточных операций пул не ограничивают.
// v12 (ДРОБЛЕНИЕ ПАРТИИ): частично выполненная партия больше не ждёт
// закрытия всего объёма — выполненное количество последней операции
// шага (например 40 из 80) уже попадает в пул доступных перевозок,
// партия при этом остаётся «В работе» до полного закрытия объёма.
// v15 (КОМПЕНСАЦИЯ БРАКА, [ПОСТАВКА 042/043]): фирма может изготовить
// НОВЫЕ шт взамен брака (выполненное количество шага может превышать
// объём партии: лимит «Выполнено, шт.» = план + брак, [ПОСТАВКА 041]).
// Пул перевозок учитывает компенсацию: готовое партии ограничено
// «годные + брак в её вернувшемся объёме» (brakSpread — раскладка брака
// входящих поставок на партии-отправители по порядку создания), и
// компенсация попадает в пул только когда отмечена выполнением.
// В 042 v13 доработка была ошибочно отключена — [ПОСТАВКА 043] ВОССТАНОВЛЕНА:
// брак физически на ПТО и доступен на отправку контрагенту (Исходящая,
// отдельная строка «доработка брака»), компенсационные новые шт — во
// Входящих доступных; оба пула показываются независимо.
// v14 (ПАРАЛЛЕЛЬНЫЕ ШАГИ, [ПОСТАВКА 034]): одна и та же позиция плана
// может несколько раз ходить с ПТО на фирму и обратно — партии движутся
// НЕЗАВИСИМО, поэтому у позиции бывает НЕСКОЛЬКО одновременно доступных
// шагов (например: половина заготовок ещё не отправлена — доступен шаг 1
// «Исходящая», а уже отправленные и выполненные контрагентом шт. ждут
// получения — доступен и шаг 2 «Входящая»). Прерывание прохода на первом
// доступном шаге скрывало второй: строка «доступных позиций» появлялась
// только в одном направлении. Теперь проход собирает ВСЕ шаги с
// available > 0 в availableSteps; currentStep/available сохранены
// (первый доступный шаг) для обратной совместимости.
// ВАЖНО: копия хелпера дублируется в planPerevozokRoutes.js и
// transportOperRoutes.js — при изменении алгоритма править в ОБОИХ.
// ================================================================
async function computePositionFlow(db, idPlana, planQty) {
  const steps = await db.all(`
    SELECT sm.id_shag, sm.nom_shag, tp.id_tipa, tp.nazvanie_operatsii, tp.napravlenie
    FROM shagi_marshruta sm
    JOIN transport_types tp ON sm.id_tipa_perevozki = tp.id_tipa
    WHERE sm.id_det = ?
    ORDER BY sm.nom_shag
  `, [idPlana]);

  // ФАКТ перемещения: партии позиции, размещённые в рейсах
  // (шаг известен через заявку: gryz_poz.id_plana -> plan_perevozok.id_shag)
  // + ГОТОВНОСТЬ партии к следующему шагу:
  //   ops_total        — сколько операций в шаге партии;
  //   fakt_cnt         — сколько строк факта (fakt_marshruta) заведено партии по шагу;
  //   last_op_fakt_end — фактическая дата окончания ПОСЛЕДНЕЙ операции шага
  //                      (по порядку добавления, rowid) для этой партии.
  const moves = await db.all(`
    SELECT gp.id as id,                                               -- [ПОСТАВКА 042] id партии для раскладки брака
           gp.created_at as created_at,                               -- [ПОСТАВКА 042] порядок создания (раскладка брака)
           ppr.id_shag,
           COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0) as qty,
           COALESCE(gp.kolvo_no_br, 0) as qty_godn,          -- [ПОСТАВКА 030] годные
           COALESCE(gp.kolvo_yes_br, 0) as qty_brak,         -- [ПОСТАВКА 030] брак
           TRIM(COALESCE(t.napravlenie, '')) as napravlenie, -- [ПОСТАВКА 030] где партия
           CASE WHEN t.status = 'Выполнена'
                  OR (t.pribytie_data IS NOT NULL AND TRIM(t.pribytie_data) != '')
                THEN 1 ELSE 0 END as delivered,
           (SELECT COUNT(*) FROM operatsii_marshruta om
             WHERE om.id_shag = ppr.id_shag) as ops_total,
           (SELECT COUNT(*) FROM fakt_marshruta fm
             JOIN operatsii_marshruta om2 ON om2.id_oper = fm.id_oper
             WHERE fm.id_gryz_poz = gp.id AND om2.id_shag = ppr.id_shag) as fakt_cnt,
           (SELECT fm3.data_fakt_end
             FROM operatsii_marshruta om3
             LEFT JOIN fakt_marshruta fm3
               ON fm3.id_oper = om3.id_oper AND fm3.id_gryz_poz = gp.id
             WHERE om3.id_shag = ppr.id_shag
             ORDER BY om3.rowid DESC LIMIT 1) as last_op_fakt_end,
           (SELECT fm5.kolvo_vypolneno
             FROM operatsii_marshruta om5
             LEFT JOIN fakt_marshruta fm5
               ON fm5.id_oper = om5.id_oper AND fm5.id_gryz_poz = gp.id
            WHERE om5.id_shag = ppr.id_shag
            ORDER BY om5.rowid DESC LIMIT 1) as done_qty
    FROM gryz_poz gp
    JOIN transport_oper t ON gp.id_transporta = t.id
    JOIN plan_perevozok ppr ON gp.id_plana = ppr.id
    WHERE ppr.id_plana = ?
  `, [idPlana]);

  // Резерв: заявки плана (в т.ч. без партий — рейс ещё не сформирован)
  // [ПОСТАВКА 033] kolvo_yes_br отдельно — резерв брака на доработку
  const orders = await db.all(`
    SELECT id_shag,
           COALESCE(kolvo_no_br, 0) + COALESCE(kolvo_yes_br, 0) as qty,
           COALESCE(kolvo_yes_br, 0) as qty_yes_br
    FROM plan_perevozok
    WHERE id_plana = ?
  `, [idPlana]);

  // ГОТОВНОСТЬ ЗАГОТОВКИ на ПТО: дата готовности заготовки (plan.data_yes_zagot).
  // Не заполнена — отправлять нечего: первая Исходящая недоступна.
  const planExt = await db.get('SELECT data_yes_zagot FROM plan WHERE id = ?', [idPlana]);
  const zagotovkaReady = !!(planExt && planExt.data_yes_zagot && String(planExt.data_yes_zagot).trim() !== '');

  // ================================================================
  // [ПОСТАВКА 042] КОМПЕНСАЦИЯ БРАКА: сколько брака выявлено в объёме,
  // ВЕРНУВШЕМСЯ от каждой партии-отправителя. Брак во входящих поставках
  // на ПТО (braki по доставленным Входящая партиям) раскладывается на
  // партии Исходящих шагов ПО ПОРЯДКУ СОЗДАНИЯ (gp.created_at): объём
  // каждой доставленной Входящей партии расходуется на партии-отправители
  // по порядку; брак партии-поставщика привязывается к партии-потребителю
  // при полном расходе её объёма (частично израсходованный объём мог
  // принадлежать другой партии). ДВИЖЕНИЕ БРАКА НЕ ОТСЛЕЖИВАЕТСЯ —
  // фирма компенсирует брак новыми годными шт: выполненное количество
  // шага может превышать объём партии (лимит «Выполнено, шт.» = план +
  // брак [ПОСТАВКА 041] в Протоколе совещаний), поэтому пул перевозок
  // должен учитывать компенсацию, а не срезать её объёмом партии.
  // ================================================================
  const brakSpread = new Map(); // id партии -> брак в её вернувшемся объёме
  {
    const EPS = 1e-6;
    const suppliers = moves
      .filter(m => m.napravlenie === 'Входящая' && m.delivered)
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const consumers = moves
      .filter(m => m.napravlenie === 'Исходящая')
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    let si = 0;
    for (const c of consumers) {
      let need = parseFloat(c.qty) || 0;
      while (need > EPS && si < suppliers.length) {
        const v = suppliers[si];
        const vQty = parseFloat(v.qty) || 0;
        const rest = Math.max(vQty - (v.used || 0), 0);
        const take = Math.min(need, rest);
        need -= take;
        v.used = (v.used || 0) + take;
        if (v.used >= vQty - EPS) {
          brakSpread.set(c.id, (brakSpread.get(c.id) || 0) + (parseFloat(v.qty_brak) || 0));
          si++;
        }
      }
    }
  }

  // v12 (ДРОБЛЕНИЕ ПАРТИИ): готовое к отправке количество партии по шагу.
  //   - рейс не доставлен -> 0;
  //   - шаг без операций ИЛИ у партии нет строк факта (легаси) ->
  //     полное количество партии (готовность по доставке, как раньше);
  //   - учёт количества не ведётся (kolvo_vypolneno NULL) -> полное
  //     количество при закрытом факте последней операции, иначе 0 (v4/v9);
  //   - учёт ведётся -> ВЫПОЛНЕННОЕ КОЛИЧЕСТВО ПОСЛЕДНЕЙ операции шага
  //     (по rowid), ЧАСТИЧНОЕ ТОЖЕ (не больше объёма партии): как только
  //     выполнена последняя операция для части деталей, это количество
  //     уже доступно для заявки на следующий шаг; партия остаётся
  //     «В работе» до полного закрытия объёма.
  // [ПОСТАВКА 030] ЧЕСТНЫЙ УЧЁТ БРАКА: готовое к отправке количество партии
  // не может превышать ГОДНЫЕ (kolvo_no_br) — брак (kolvo_yes_br) из пула
  // перевозок исключается: он ждёт решения технолога на ПТО (переделка,
  // возврат контрагенту, списание) и дальше по маршруту не движется,
  // поэтому контрагенту отправляется только годное количество.
  // [ПОСТАВКА 042] КОМПЕНСАЦИЯ БРАКА: выполненное количество ведётся до
  // «план + брак» (компенсация [ПОСТАВКА 041]), поэтому пул партии учитывает
  // брак, выявленный в её вернувшемся объёме (brakSpread): лимит
  // limitFull = ГОДНЫЕ + привязанный брак. Компенсация попадает в пул
  // ТОЛЬКО когда она отмечена выполнением (учёт ведётся): без учёта
  // количества готовое ограничено годными (godn), как раньше. Брак
  // (kolvo_yes_br) по-прежнему не готов к отправке — едут годные
  // + компенсационные шт.
  const batchReadyQty = m => {
    if (!m.delivered) return 0;
    const qty = parseFloat(m.qty) || 0;
    const godn = parseFloat(m.qty_godn) || 0;
    // [ПОСТАВКА 033] ПАРТИЯ-ДОРАБОТКА: везёт брак контрагенту (Исходящая,
    // qty_brak > 0) — ограничение по годным к ней не применяется (годных
    // в ней нет): после закрытия факта доработки партия возвращается
    // в пул перевозок целиком (обратная заявка Входящая)
    const isReworkBatch = (parseFloat(m.qty_brak) || 0) > 0
      && m.napravlenie === 'Исходящая';
    const lastFilled = m.last_op_fakt_end != null && String(m.last_op_fakt_end).trim() !== '';
    if (isReworkBatch) {
      if (m.ops_total === 0 || (m.fakt_cnt || 0) === 0) return qty;
      if (m.done_qty == null) return lastFilled ? qty : 0;
      return Math.min(parseFloat(m.done_qty) || 0, qty);
    }
    // [ПОСТАВКА 042] лимит с компенсацией: годные + брак, выявленный в
    // вернувшемся объёме этой партии
    const brakT = brakSpread.get(m.id) || 0;
    const limitFull = godn + brakT;
    if (m.ops_total === 0 || (m.fakt_cnt || 0) === 0) return limitFull;
    if (m.done_qty == null) return lastFilled ? godn : 0;
    return Math.min(parseFloat(m.done_qty) || 0, limitFull);
  };

  let naPto = parseFloat(planQty) || 0;   // физически на ПТО
  let uKontr = 0;                          // физически у контрагента
  let readyPto = zagotovkaReady ? (parseFloat(planQty) || 0) : 0; // ГОТОВО к отправке с ПТО
  let readyKontr = 0;                      // ГОТОВО к отправке от контрагента
  let moved = false;                       // было ли первое перемещение партий
  let notReadyReason = null;               // причина, почему доступного количества нет

  // v12: ГОТОВОЕ количество по шагу = сумма batchReadyQty партий шага.
  // Частично выполненная партия остаётся «В работе», но её выполненная
  // часть уже попадает в пул доступных перевозок (дробление плановой
  // позиции); количества промежуточных операций пул не ограничивают.
  const countReady = idShag => moves
    .filter(m => m.id_shag === idShag)
    .reduce((s, m) => s + batchReadyQty(m), 0);

  // [ПОСТАВКА 030] брак партии позиции по местонахождению — система ВИДИТ
  // сколько брака на ПТО (ждёт решения/переделки), у контрагента и в пути:
  // при формировании плана перевозок решают, что отправлять контрагенту,
  // брак в пул отправки не входит
  const brakSht = moves.reduce((s, m) => s + (parseFloat(m.qty_brak) || 0), 0);
  const brakNaPto = moves
    .filter(m => m.napravlenie === 'Входящая' && m.delivered)
    .reduce((s, m) => s + (parseFloat(m.qty_brak) || 0), 0);
  const brakUKontr = moves
    .filter(m => m.napravlenie === 'Исходящая' && m.delivered)
    .reduce((s, m) => s + (parseFloat(m.qty_brak) || 0), 0);
  const brakVputi = moves
    .filter(m => !m.delivered)
    .reduce((s, m) => s + (parseFloat(m.qty_brak) || 0), 0);
  const brakInfo = () => ({ brakSht, brakNaPto, brakUKontr, brakVputi });

  // [ПОСТАВКА 042 → 043] ДОРАБОТКА БРАКА ВОССТАНОВЛЕНА (v13, [ПОСТАВКА 033]):
  // брак, выявленный во входящих поставках, ФИЗИЧЕСКИ ЛЕЖИТ НА ПТО и
  // ДОСТУПЕН НА ОТПРАВКУ КОНТРАГЕНТУ — отдельной строкой «доработка брака»
  // на ПОСЛЕДНЕМ Исходящая шаге маршрута (даже когда обычные шаги не дают
  // доступного). Одновременно [ПОСТАВКА 042] КОМПЕНСАЦИЯ РАБОТАЕТ: фирма
  // может изготовить новые шт взамен брака (выполненное до «план + брак»,
  // [ПОСТАВКА 041]) — они идут во Входящие доступные; оба пула показываются
  // независимо (брак на Исходящей, новые шт на Входящей). Детальный учёт
  // движения брака не ведётся — достаточно суммы выявленного брака:
  // доступно на доработку = брак на ПТО (доставленные Входящая партии)
  // минус уже запланированное на доработку (kolvo_yes_br заявок rework-шага).
  // Существующие партии-доработки (Исходящая с qty_brak > 0) не ограничены
  // годными (isReworkBatch в batchReadyQty) — после закрытия факта
  // переработки возвращаются в пул целиком (обратная заявка Входящая).
  const ishodSteps = steps.filter(s => s.napravlenie === 'Исходящая');
  const reworkStep = ishodSteps.length ? ishodSteps[ishodSteps.length - 1] : null;
  const reworkPlanned = reworkStep
    ? orders
        .filter(r => r.id_shag === reworkStep.id_shag)
        .reduce((s, r) => s + (parseFloat(r.qty_yes_br) || 0), 0)
    : 0;
  const reworkAvailable = reworkStep
    ? Math.max(brakNaPto - reworkPlanned, 0)
    : 0;
  const reworkInfo = () => ({ reworkStep, reworkAvailable });

  // [ПОСТАВКА 034] ПАРАЛЛЕЛЬНЫЕ ШАГИ: проход НЕ прерывается на первом
  // доступном шаге — собираются ВСЕ шаги с available > 0 (партии позиции
  // ходят независимо, разные шаги могут быть доступны одновременно);
  // blockedStep — первый шаг, запланированный, но не закрытый доставкой
  const availableSteps = [];
  let blockedStep = null;
  const stepPools = [];

  // ✅ [ПОСТАВКА 220] ПРЕЕМСТВЕННОСТЬ ШАГОВ: этапы маршрута не могут
  // «перепрыгивать» друг через друга — доступен ТОЛЬКО следующий этап после
  // исполненного. Шаг (кроме первого в маршруте) попадает в availableSteps,
  // только если ПРЕДЫДУЩИЙ шаг маршрута уже исполнен — есть доставленные
  // партии (рейс «Выполнена» либо заполнена дата прибытия; шаг закрывается
  // ТОЛЬКО доставкой). Без проверки пул «у контрагента» (readyKontr),
  // не поглощённый неисполненным промежуточным шагом, доезжал до дальних
  // Входящих шагов: одна и та же деталь предлагалась в «Доступных позициях»
  // СРАЗУ НА НЕСКОЛЬКИХ этапах (шаг 2 «Получение на ТО» и шаг 4 «Получение
  // готовой продукции» при исполненном только шаге 1 — пул контрагента
  // оставался готовым после шага 2 и снова предлагался на шаге 4).
  // Смежные шаги ([ПОСТАВКА 034]) не страдают: у параллельных шагов
  // предшественник исполнен (частичная доставка — тоже исполнение).
  // Копия хелпера — править в planPerevozokRoutes.js И transportOperRoutes.js
  const EPS = 1e-9;
  const deliveredByStep = new Map();
  for (const m of moves) {
    if (m.delivered) {
      deliveredByStep.set(m.id_shag,
        (deliveredByStep.get(m.id_shag) || 0) + (parseFloat(m.qty) || 0));
    }
  }
  // шаги, отсечённые преемственностью (пул есть, предыдущий этап не исполнен)
  const skippedSteps = [];

  let si = 0;
  for (const step of steps) {
    const prevStep = si > 0 ? steps[si - 1] : null;   // ✅ [ПОСТАВКА 220]
    si++;
    const reserved = orders
      .filter(r => r.id_shag === step.id_shag)
      .reduce((s, r) => s + (parseFloat(r.qty) || 0), 0);
    const delivered = moves
      .filter(m => m.id_shag === step.id_shag && m.delivered)
      .reduce((s, m) => s + (parseFloat(m.qty) || 0), 0);
    // [ПОСТАВКА 030] доставлено ГОДНЫХ: сравнение «готово vs доставлено»
    // ведётся по годным — брак партии готовым быть не может
    const deliveredGodn = moves
      .filter(m => m.id_shag === step.id_shag && m.delivered)
      .reduce((s, m) => s + (parseFloat(m.qty_godn) || 0), 0);
    const ready = countReady(step.id_shag);

    // ✅ [ПОСТАВКА 220] преемственность: у первого шага маршрута
    // предшественника нет — доступен как раньше; у остальных предыдущий
    // шаг должен быть исполнен (есть доставка партий)
    const prevDone = !prevStep
      || (deliveredByStep.get(prevStep.id_shag) || 0) > EPS;

    // [ПОСТАВКА 034] снимок физического пула шага и резерва заявками:
    // pool — готовое к отправке количество на начало шага, reserved —
    // сколько из него уже зарезервировано заявками. Используется при
    // загрузке партий в рейсы: остаток заявки должен помещаться в пул
    // минус резерв ДРУГИХ заявок этого шага (свои партии пул не
    // освобождают — они едут по нему)
    stepPools.push({
      id_shag: step.id_shag, nom_shag: step.nom_shag,
      napravlenie: step.napravlenie,
      pool: step.napravlenie === 'Исходящая' ? readyPto : readyKontr,
      reserved
    });

    // ГОТОВНОСТЬ != НАЛИЧИЕ: объясняем корневую причину отсутствия доступного
    if (!notReadyReason) {
      if (!moved && step.napravlenie === 'Исходящая' && !zagotovkaReady) {
        notReadyReason = 'Заготовка не готова к отправке: в позиции плана не заполнена дата готовности заготовки (data_yes_zagot)';
      } else if (ready < deliveredGodn) {
        notReadyReason = 'Партии доставлены, но шаг завершён не полностью на стороне получателя: не у всего количества закрыта дата факта последней операции (fakt_marshruta.data_fakt_end) и/или выполненное количество (kolvo_vypolneno) меньше количества партии';
      }
    }

    if (step.napravlenie === 'Исходящая') {
      // точка отправления — ПТО: доступно ГОТОВОЕ к отправке минус резерв заявками
      const available = readyPto - reserved;
      // ✅ [ПОСТАВКА 220] шаг собирается ТОЛЬКО при исполненном предыдущем
      // (преемственность этапов — и для Исходящей, и для Входящей)
      if (available > 0 && prevDone) {
        // [ПОСТАВКА 034] шаг собирается, проход продолжается — следующие
        // шаги тоже могут быть доступны (другие партии позиции)
        availableSteps.push({ ...step, available });
      } else if (available > 0 && !prevDone) {
        // пул есть, но предыдущий этап маршрута не исполнен — этап
        // «перепрыгнул»: в availableSteps не попадает
        skippedSteps.push({
          id_shag: step.id_shag, nom_shag: step.nom_shag,
          nazvanie: step.nazvanie_operatsii,
          prev_nom_shag: prevStep.nom_shag,
          prev_nazvanie: prevStep.nazvanie_operatsii
        });
      }
      if (delivered > 0) {
        naPto -= delivered;   // ФАКТ: доставлено контрагенту
        uKontr += delivered;
      }
      // ГОТОВО: с ПТО уходят ВСЕ доставленные (готовые и нет),
      // к контрагенту готовы только завершённые шагом партии
      readyPto -= Math.min(readyPto, delivered);
      readyKontr += ready;
      if (!blockedStep && reserved - delivered > 0) {
        // запланировано/в пути без доставки: шаг активен, но доступного нет
        blockedStep = step;
      }
      moved = moved || delivered > 0 || ready > 0;
    } else {
      // точка отправления — контрагент
      const available = readyKontr - reserved;
      // ✅ [ПОСТАВКА 220] преемственность этапов — и для Входящей
      if (available > 0 && prevDone) {
        // [ПОСТАВКА 034] шаг собирается, проход продолжается
        availableSteps.push({ ...step, available });
      } else if (available > 0 && !prevDone) {
        skippedSteps.push({
          id_shag: step.id_shag, nom_shag: step.nom_shag,
          nazvanie: step.nazvanie_operatsii,
          prev_nom_shag: prevStep.nom_shag,
          prev_nazvanie: prevStep.nazvanie_operatsii
        });
      }
      if (delivered > 0) {
        uKontr -= delivered;  // ФАКТ: доставлено на ПТО
        naPto += delivered;
      }
      // ГОТОВО: от контрагента уходят ВСЕ доставленные, на ПТО возвращаются
      // готовые (завершённые шагом) партии
      readyKontr -= Math.min(readyKontr, delivered);
      readyPto += ready;
      if (!blockedStep && reserved - delivered > 0) {
        blockedStep = step;
      }
      moved = moved || delivered > 0 || ready > 0;
    }
  }
  // [ПОСТАВКА 034] первый доступный шаг — в currentStep/available для
  // обратной совместимости (сообщения проверок, клиенты прошлых поставок)
  if (availableSteps.length > 0) {
    const first = availableSteps[0];
    return { naPto, uKontr, readyPto, readyKontr, ...brakInfo(), ...reworkInfo(), availableSteps, stepPools, skippedSteps, currentStep: first, available: first.available, blockedStep: null, notReadyReason: null };
  }
  // [ПОСТАВКА 043] v13 доработка восстановлена: маршрут завершён/не даёт
  // доступного, но брак на ПТО ждёт отправки контрагенту — отдаём последний
  // Исходящая шаг как currentStep (GET_AVAILABLE/checkStepReady предложат
  // доработку отдельной строкой)
  if (reworkStep && reworkAvailable > 0) {
    return { naPto, uKontr, readyPto, readyKontr, ...brakInfo(), ...reworkInfo(), availableSteps, stepPools, skippedSteps, currentStep: reworkStep, available: 0, blockedStep, notReadyReason };
  }
  return { naPto, uKontr, readyPto, readyKontr, ...brakInfo(), ...reworkInfo(), availableSteps, stepPools, skippedSteps, currentStep: null, blockedStep, notReadyReason };
}

// ================================================================
// АВТОСОЗДАНИЕ СТРОК ФАКТА (fakt_marshruta) для новой партии:
// при добавлении партии в рейс для каждой операции шага заявки
// (operatsii_marshruta.id_shag = plan_perevozok.id_shag) создаётся
// строка факта со статусом 'ожидание'. По этим строкам цех/ОТК
// заполняют плановые/фактические даты; data_fakt_end ПОСЛЕДНЕЙ
// операции шага — признак завершения шага на стороне получателя
// и готовности партии к следующему шагу (см. computePositionFlow).
// Повторный вызов не дублирует строки (защита id_gryz_poz + id_oper);
// при удалении партии строки факта удаляются FK ON DELETE CASCADE.
// ================================================================
async function createFaktForPoz(db, pozId, planPerevozokId) {
  const ops = await db.all(`
    SELECT om.id_oper
    FROM operatsii_marshruta om
    JOIN plan_perevozok pp ON pp.id_shag = om.id_shag
    WHERE pp.id = ?
    ORDER BY om.rowid
  `, [planPerevozokId]);
  for (const op of ops) {
    const exists = await db.get(
      'SELECT id FROM fakt_marshruta WHERE id_gryz_poz = ? AND id_oper = ?',
      [pozId, op.id_oper]
    );
    if (!exists) {
      await db.run(
        `INSERT INTO fakt_marshruta (id, id_gryz_poz, id_oper, status_operatsii)
         VALUES (?, ?, ?, 'ожидание')`,
        [generateId('FM'), pozId, op.id_oper]
      );
    }
  }
}

// Проверка заявки плана перевозок при добавлении партии в рейс:
// остаток заявки (заявка минус партии других рейсов) + направление шага =
// направлению рейса; для обычных заявок — КП позиции плана и заявка на
// активном шаге позиции (по факту рейсов). Заявки брака (id_plana пуст)
// проверяются только на остаток и направление.
async function checkPlanPozForTrip(db, pozId, addNo, addYes, excludeTripId, tripDirection) {
  const ppr = await db.get(`
    SELECT id, id_plana, id_brak, id_shag,
           COALESCE(kolvo_no_br, 0) as kolvo_no_br,
           COALESCE(kolvo_yes_br, 0) as kolvo_yes_br
    FROM plan_perevozok WHERE id = ?
  `, [pozId]);
  if (!ppr) return 'Заявка плана перевозок не найдена';

  const addQty = (parseFloat(addNo) || 0) + (parseFloat(addYes) || 0);
  if (addQty <= 0) return 'Количество партии должно быть больше 0';

  const qtyPlan = (parseFloat(ppr.kolvo_no_br) || 0) + (parseFloat(ppr.kolvo_yes_br) || 0);
  const loadedRow = await db.get(`
    SELECT COALESCE(SUM(gp.kolvo_no_br), 0) + COALESCE(SUM(gp.kolvo_yes_br), 0) as loaded
    FROM gryz_poz gp
    WHERE gp.id_plana = ? AND gp.id_transporta != ?
  `, [pozId, excludeTripId || '']);
  const loaded = parseFloat(loadedRow?.loaded) || 0;
  if (addQty > qtyPlan - loaded) {
    return `Остаток заявки ${qtyPlan - loaded} шт. (заявка на ${qtyPlan} шт., в рейсах уже ${loaded} шт.) — нельзя добавить ${addQty} шт.`;
  }

  // Направление шага заявки должно совпадать с направлением рейса
  const dir = await db.get(`
    SELECT tp.napravlenie
    FROM shagi_marshruta sm
    JOIN transport_types tp ON sm.id_tipa_perevozki = tp.id_tipa
    WHERE sm.id_shag = ?
  `, [ppr.id_shag]);
  if (dir && tripDirection && dir.napravlenie !== tripDirection) {
    return `Шаг заявки имеет направление «${dir.napravlenie}», а рейс — «${tripDirection}»`;
  }

  // Обычная заявка: позиция плана с КП и заявка на активном шаге позиции
  if (ppr.id_plana) {
    const planRow = await db.get('SELECT id_kp, is_no_kp_plan, plan_god_kolvo FROM plan WHERE id = ?', [ppr.id_plana]);
    if (!planRow) return 'Позиция плана не найдена';
    if (!planRow.id_kp || planRow.is_no_kp_plan === 1) {
      return 'Позиция плана не имеет КП (подрядчика) — перевозка не планируется';
    }
    const flow = await computePositionFlow(db, ppr.id_plana, planRow.plan_god_kolvo);
    // [ПОСТАВКА 034] ПАРАЛЛЕЛЬНЫЕ ШАГИ: заявка допустима, когда физический
    // пул её шага (flow.stepPools) покрывает остаток заявки минус резерв
    // ДРУГИХ заявок этого шага — свой резерв пул не освобождает;
    // [ПОСТАВКА 033] ДОРАБОТКА БРАКА: заявка на последнем Исходящая шаге
    // с браком (kolvo_yes_br > 0) — перевозка брака контрагенту на
    // доработку; допустима, когда доработка доступна (reworkAvailable)
    const sp = (flow.stepPools || []).find(p => p.id_shag === ppr.id_shag);
    const onCurrent = !!sp
      && (sp.pool - Math.max((parseFloat(sp.reserved) || 0) - qtyPlan, 0))
         >= (qtyPlan - loaded) - 1e-9;
    const onRework = flow.reworkStep && flow.reworkStep.id_shag === ppr.id_shag
      && (parseFloat(ppr.kolvo_yes_br) || 0) > 0;
    if (!onCurrent && !onRework) {
      if (flow.notReadyReason) return flow.notReadyReason;
      return `Заявка не на активном шаге маршрута позиции${flow.currentStep ? ` (активный шаг — №${flow.currentStep.nom_shag} (${flow.currentStep.nazvanie_operatsii}))` : ''} — добавление в рейс запрещено`;
    }
    // ✅ [ПОСТАВКА 058] ДОРАБОТКА БРАКА — лимит загрузки по ПАРТИЙНОМУ браку:
    // известный системе брак на ПТО (brakNaPto — брак в доставленных
    // Входящих партиях) минус брак, уже размещённый партиями заявок этого
    // шага в ДРУГИХ рейсах (reworkLoaded). Резерв САМОЙ заявки не вычитается
    // — его закрывает добавляемая партия (прежняя проверка вычитала
    // reworkPlanned со всеми резервами заявок rework-шага: даже корректная
    // заявка не загружалась — «доступно 0 шт. брака на ПТО, нельзя
    // добавить 2 шт.»). Если партийного брака нет (brakNaPto = 0) —
    // заявленный в заявке брак заготовок, выявленный ОТК на ПТО до
    // перевозок (в партиях не отражён; партии могли быть и удалены из
    // рейсов вместе с браком), не ограничивается.
    if (onRework && !onCurrent && addYes > 0 && (flow.brakNaPto || 0) > 0) {
      const reworkLoadedRow = await db.get(`
        SELECT COALESCE(SUM(gp.kolvo_yes_br), 0) as br
        FROM gryz_poz gp
        JOIN plan_perevozok pp ON pp.id = gp.id_plana
        WHERE pp.id_plana = ? AND pp.id_shag = ? AND gp.id_transporta != ?
      `, [ppr.id_plana, ppr.id_shag, excludeTripId || '']);
      const reworkAvail = (flow.brakNaPto || 0) - (parseFloat(reworkLoadedRow?.br) || 0);
      if (addYes > reworkAvail) {
        return `Доработка брака: доступно ${reworkAvail} шт. брака на ПТО, нельзя добавить ${addYes} шт.`;
      }
    }
  }
  return null;
}

// ================================================================
// ✅ T43: хелперы письма «СЗ в СБ об отгрузке» (шаблон ЭДО 65133697) —
// общие для POST_SZ_SB_PREVIEW (предпросмотр в модальном окне) и
// POST_CREATE_SZ_SB (создание письма на портале).
// ================================================================

// Выборка заказов по транспортным позициям: gryz_poz -> plan_perevozok ->
// plan -> poz_zakaz_dogovora -> zakaz_po_dogovoru -> dogovor -> firmy.
// У заказа свой договор; ssylka_reshenie — файл ПОДПИСАННОГО заказа
// (страница «Заказы по договорам», шаг 2 «Решение контрагента») — именно
// он прикрепляется к письму (T43; генерация Excel отменена).
// ✅ T111: firma_gorod (firmy.gorod) — город фирмы для текста письма
// «… с производственной площадки ПТО АО "АВТОВАЗ" в <gorod> <фирма> …»
// (раньше город был захардкожен как «г. Ульяновск»). В gorod город
// хранится уже с префиксом «г. » — пишем в письмо КАК ЗАПИСАНО.
function szSbCollectRows(db, transId) {
  return db.all(`
    SELECT DISTINCT f.naimenovanie AS firma_name,
           f.gorod AS firma_gorod,
           z.id AS zakaz_id, z.nomer_zakaza, z.data_zakaza,
           z.ssylka_reshenie,
           d.nom_dogovor, d.data_dogovor
    FROM gryz_poz gp
    JOIN plan_perevozok pp ON pp.id = gp.id_plana
    JOIN plan p ON p.id = pp.id_plana
    JOIN poz_zakaz_dogovora pzd ON pzd.id_plana = p.id
    JOIN zakaz_po_dogovoru z ON z.id = pzd.id_zakaza_po_dogovoru
    JOIN dogovor d ON d.id_dogovor = z.id_dogovora
    JOIN firmy f ON f.id_firmy = d.id_firmy
    WHERE gp.id_transporta = ?
    ORDER BY f.naimenovanie, z.data_zakaza, z.nomer_zakaza
  `, [transId]);
}

// Группировка: Map «фирма» -> её заказы (порядок вставки = порядок фирм)
function szSbGroupRows(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.firma_name)) groups.set(r.firma_name, []);
    groups.get(r.firma_name).push(r);
  }
  return groups;
}

// Файл подписанного заказа по ssylka_reshenie. В БД — ОТНОСИТЕЛЬНЫЙ путь
// от директории работы скрипта: «/uploads/zakaz/<имя>» (от каталога
// public), возможны варианты «public/uploads/...»/«uploads/...» от корня.
// Возвращаем абсолютный путь первого существующего файла или null.
function szSbResolveFile(appRoot, rel) {
  const s = String(rel || '').trim();
  if (!s) return null;
  let dec = s;
  try { dec = decodeURIComponent(s); } catch (e) { /* оставляем как есть */ }
  const pub = path.join(appRoot, 'public');
  const clean = dec.replace(/^\/+/, '');
  const cands = [
    path.normalize(path.join(pub, clean)),     // /uploads/zakaz/x — от public
    path.normalize(path.join(appRoot, clean))  // public/... или uploads/... — от корня приложения
  ];
  for (const c of cands) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    } catch (e) { /* пробуем следующий вариант */ }
  }
  return null;
}

// HTML-текст письма (разметка как в письмах портала): приветствие
// «Уважаемый …!» — ПО ЦЕНТРУ, у абзацев первая строка — отступ 10
// пробелов (&nbsp; × 10).
const SZ_SB_INDENT = '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;';
function szSbBuildLetter(rows, groups, vidGruza) {
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const toRuDate = (v) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
    return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
  };
  const vid = String(vidGruza || '').trim().toLowerCase();
  const fraza = vid === 'listy'
    ? 'заготовок в листах проложенных деревянным брусом из подручных материалов'
    : (vid === 'prutki'
      ? 'заготовок в прутках проложенных деревянным брусом из подручных материалов'
      : 'заготовок на деревянной таре изготовленной из подручных материалов');
  const AVTOVAZ_NAME = 'АО "АВТОВАЗ"';
  const parts = [];
  parts.push('<div align="center" style="text-align: center;">Уважаемый Александр Викторович!</div>');
  parts.push('<div><br /></div>');
  for (const [firmaName, orders] of groups) {
    // у фирмы несколько заказов — каждый со своим договором, «, а также»
    const seg = orders.map((o, i) => {
      const t = `на основании договора № ${esc(o.nom_dogovor)} от ${esc(toRuDate(o.data_dogovor))}` +
        ` и оформленного заказа № ${esc(o.nomer_zakaza)} от ${esc(toRuDate(o.data_zakaza))}`;
      return i === 0 ? t : ' , а также ' + t;
    }).join(' ');
    // ✅ T111: город получателя — из firmy.gorod данной фирмы (одна фирма =
    // одна строка firmy, поэтому gorod у всех заказов группы одинаковый;
    // берём из первой строки группы). В gorod уже лежит «г. Название» —
    // подставляем КАК ЗАПИСАНО (схлопываем только лишние пробелы).
    // Пустой gorod — сегмент города просто не пишем («… ПТО АО "АВТОВАЗ"
    // в <Фирма> …»), старый захардкоженный «г. Ульяновск» не возвращаем.
    const gorod = String((orders[0] && orders[0].firma_gorod) || '').replace(/\s+/g, ' ').trim();
    const destPart = gorod ? ` в ${esc(gorod)}` : '';
    parts.push(`<div>${SZ_SB_INDENT}Прошу Вас, разрешить отгрузку с производственной площадки ПТО ${esc(AVTOVAZ_NAME)}` +
      `${destPart} ${esc(firmaName)} ${fraza} для выполнения механической обработки` +
      ` и возврата готовых деталей после выполнения работ ${seg} .</div>`);
  }
  parts.push('<div><br /></div>');
  const pril = rows.map((o) =>
    `заказ № ${esc(o.nomer_zakaza)} от ${esc(toRuDate(o.data_zakaza))} к договору ${esc(o.nom_dogovor)}`
  ).join(', ');
  parts.push(`<div>${SZ_SB_INDENT}Приложение:  ${pril}.</div>`);
  return parts.join('\r\n');
}

// ================================================================
// ✅ [ПОСТАВКА 056]: хелперы письма «СЗ на О передаче на ответ. хранение»
// (шаблон ЭДО 66036963, направление «ПТО получатель» — Входящая).
// Подставляемые данные (по требованиям заказчика):
//   - срок хранения: с ТЕКУЩЕЙ даты (дата создания СЗ) до текущей + 1 год;
//   - перечень грузовых позиции операции: строка на каждую партию
//     «заказ ПТО № …, деталь … - наименование, … шт., изгот. цех …».
// ================================================================

// Выборка грузовых позиций операции для перечня: gryz_poz -> plan_perevozok
// -> plan -> osnastka (+ cex_zatrat): заказ ПТО (plan.zak_pto, несколько
// заказов через «;»), чертёж/наименование (оснастка), количество партии
// (годные + брак — на хранение передаётся весь привезённый объём),
// цех изготовления (cz.ceh, откат на plan.cex_zatrat — как в
// syntheticTables 'transportOps.available' поле ceh_izg)
function szHrCollectRows(db, transId) {
  return db.all(`
    SELECT gz.id,
           COALESCE(gz.kolvo_no_br, 0) AS kolvo_no_br,
           COALESCE(gz.kolvo_yes_br, 0) AS kolvo_yes_br,
           o.nomer_chertezha,
           o.naimenovanie,
           COALESCE(p.zak_pto, '') AS zak_pto,
           COALESCE(NULLIF(cz.ceh, ''), COALESCE(p.cex_zatrat, '')) AS ceh_izg
    FROM gryz_poz gz
    JOIN plan_perevozok pp ON pp.id = gz.id_plana
    LEFT JOIN plan p ON p.id = pp.id_plana
    LEFT JOIN osnastka o ON o.id = p.id_osnastka
    LEFT JOIN cex_zatrat cz ON cz.id = p.cex_zatrat
    WHERE gz.id_transporta = ?
    ORDER BY o.nomer_chertezha, gz.created_at
  `, [transId]);
}

// Срок хранения «с … по …»: с текущей даты до текущей + 1 год
// (29.02 -> 01.03 следующего года — стандартная нормализация Date).
function szHrSrok(now) {
  const ru = (d) =>
    String(d.getDate()).padStart(2, '0') + '.' +
    String(d.getMonth() + 1).padStart(2, '0') + '.' + d.getFullYear();
  const s = now || new Date();
  const po = new Date(s.getFullYear() + 1, s.getMonth(), s.getDate());
  return { s: ru(s), po: ru(po) };
}

// ================================================================
// ✅ [ПОСТАВКА 203] ПЕЧАТЬ ТАЛОНОВ КАЧЕСТВА — данные грузовых позиций
// операции (кнопка «Печать талонов качества» вкладки «Документы»).
// ================================================================
// Выборка КАК у перечня СЗ на ответ. хранение (szHrCollectRows):
// gryz_poz -> plan_perevozok -> plan -> osnastka (+ cex_zatrat):
// заказы ПТО (plan.zak_pto, «;»-список — РАСПРЕДЕЛЕНИЕ идёт по ним),
// чертёж/наименование (оснастка), пришедшее количество (годные
// kolvo_no_br — талоны качества печатаются на годную продукцию), цех
// изготовления (cz.ceh, откат plan.cex_zatrat). Для талона добавлены:
// фирма-изготовитель (позиции: plan.id_kp -> kp.id_firma -> firmy; если
// КП нет — фирма операции transport_oper.id_firma) и дата операции
// (pribytie_data -> otgruzka_data — дата изготовления/приёмки в талоне).
function qcCollectRows(db, transId) {
  return db.all(`
    SELECT gz.id,
           COALESCE(gz.kolvo_no_br, 0) AS kolvo_no_br,
           o.nomer_chertezha,
           o.naimenovanie,
           COALESCE(p.zak_pto, '') AS zak_pto,
           COALESCE(NULLIF(cz.ceh, ''), COALESCE(p.cex_zatrat, '')) AS ceh_izg,
           COALESCE(f1.naimenovanie, f2.naimenovanie, '') AS firma,
           COALESCE(to_.pribytie_data, to_.otgruzka_data, '') AS data_oper
    FROM gryz_poz gz
    JOIN plan_perevozok pp ON pp.id = gz.id_plana
    LEFT JOIN plan p ON p.id = pp.id_plana
    LEFT JOIN osnastka o ON o.id = p.id_osnastka
    LEFT JOIN cex_zatrat cz ON cz.id = p.cex_zatrat
    LEFT JOIN kp ON kp.id = p.id_kp
    LEFT JOIN firmy f1 ON f1.id_firmy = kp.id_firma
    JOIN transport_oper to_ ON to_.id = gz.id_transporta
    LEFT JOIN firmy f2 ON f2.id_firmy = to_.id_firma
    WHERE gz.id_transporta = ?
    ORDER BY o.nomer_chertezha, gz.created_at
  `, [transId]);
}

// «ЗАО "ФОРШ"» -> { form: 'ЗАО', name: '"ФОРШ"' } — колонки C/D талона
// («ооо» / «название»); без формы в начале — form пусто, name = целиком
function qcSplitFirma(naimenovanie) {
  const s = String(naimenovanie || '').trim();
  const m = /^(ООО|ЗАО|АО|ОАО|ПАО)\s+(.+)$/.exec(s);
  if (m) return { form: m[1], name: m[2].trim() };
  return { form: '', name: s };
}

// цех для талона: «1F311» -> «311» — печатная форма склеивает «1F» + цех
// (D8 «1F» + E8 =Заполнить!I4, как в шаблоне «1F310»); без префикса — как есть
function qcStripCeh(ceh) {
  return String(ceh || '').replace(/^1F/i, '').trim();
}

// дата операции «YYYY-MM-DD» / «DD.MM.YYYY» -> Date (полночь); иначе null
function qcParseDate(s) {
  const str = String(s || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (m) return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
  m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(str);
  if (m) return new Date(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10));
  return null;
}

// допуск суммы распределения (дробные количества — листы/метры)
const QC_QTY_EPS = 0.001;

// Текст письма (LETTER) для saveTemplateToPortal — HTML в духе
// szSbBuildLetter. Приветствие «Уважаемый …!» в автосборке отсутствует —
// адресат подставляется ШАБЛОНОМ 66036963 на портале (T53-подмена имени
// не нужна).
// ✅ [ПОСТАВКА 057 → 059]: текст письма — ПО ФОРМАТУ ЗАКАЗЧИКА:
//   «Прошу разрешения разместить на склад 1F964 для ответ. хранение
//    с 25.11.2026 по 25.11.2027. следующие позиции:
//    1. заказ ПТО № …, деталь … - наименование, … шт., изгот. цех ….
//    2. заказ ПТО № …, …»
// ✅ [ПОСТАВКА 059] корректировка 1-й строки (по образцу заказчика,
// подставляемые части он указал в {}): «ответ.хранение» → «ответ.
// хранение» (пробел после точки) и ДВА пробела после «хранение» перед
// датами — как в образце «…для ответ. хранение  с 25.11.2026 по
// 25.11.2027. следующие позиции:». Письмо — HTML (как и шаблон на
// портале): два обычных пробела браузер схлопывает, поэтому двойной
// пробел — неразрывные &nbsp;&nbsp; (при копировании из карточки в
// Word вставляются как два видимых пробела).
// «склад 1F964» — код ПТО АО "АВТОВАЗ" (firmy.kod 1F964, константа);
// срок хранения (с … по …) подставляется; перечень НУМЕРОВАННЫЙ
// (1., 2., 3. …), каждая позиция — с точкой в конце.
// ✅ [ПОСТАВКА 196]: строка приветствия «Уважаемый …!» — ПО ЦЕНТРУ, как
// у СЗ в СБ об отгрузке (szSbBuildLetter). Раньше письмо начиналось сразу
// с «Прошу разрешения…» — строки «Уважаемый ИО!» не было вовсе. Имя в
// автосборке — «Александр Викторович» (адресат шаблона 66036963, тот же,
// что у шаблона СЗ в СБ 65133697); при создании СЗ письмо идёт на портал,
// портал собирает СВОЙ LETTER из шаблона, и T53-подмена (в маршруте
// POST_CREATE_SZ_HR) заменит имя на адресата КОНКРЕТНОГО документа.
function szHrBuildLetter(rows, srok) {
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const parts = [];
  // ✅ [ПОСТАВКА 196]: приветствие по центру — как у СЗ в СБ об отгрузке
  parts.push('<div align="center" style="text-align: center;">Уважаемый Александр Викторович!</div>');
  parts.push('<div><br /></div>');
  parts.push(`<div>${SZ_SB_INDENT}Прошу разрешения разместить на склад 1F964 для ответ. хранения&nbsp;&nbsp;` +
    `с ${esc(srok.s)} по ${esc(srok.po)}. следующие позиции:</div>`);
  let n = 0;
  for (const r of rows) {
    n++;
    const zak = String(r.zak_pto || '').split(';').map(x => x.trim()).filter(Boolean).join(', ');
    const kolvo = (parseFloat(r.kolvo_no_br) || 0) + (parseFloat(r.kolvo_yes_br) || 0);
    const det = `${esc(r.nomer_chertezha || '')} - ${esc(r.naimenovanie || '')}`;
    parts.push(`<div>${SZ_SB_INDENT}${n}. заказ ПТО № ${esc(zak)}, деталь ${det}, ` +
      `${kolvo} шт., изгот. цех ${esc(r.ceh_izg || '')}.</div>`);
  }
  return parts.join('\r\n');
}

// ==================================================================
// ✅ [ПОСТАВКА 062] «СЗ о пропуске лег. трансп.» — данные письма и
// сборка. Текст — ПО ОБРАЗЦУ ЗАКАЗЧИКА:
//   «Прошу 26.11.2026г. разрешить въезд легкового автомобиля
//    LADA XRAY GAB110 г/н В199РС 763 на погрузку деталей в цех 1F310,
//    для доработки ООО "Техспецсварка" (код поставщика C8009,
//    договор №529089, деталь 85104107014031 CTOЙKA 2 шт.).
//    Водитель Бажин Владимир Иванович в/у 9905815109»
// Источники (transport_oper операции):
//   {дата}        — otgruzka_data (fallback pribytie_data, текущая дата);
//   автомобиль    — perevozchik по id_perevozchik: marka_tc + gos_n;
//   цех           — цех изготовления позиций (cz.ceh / plan.cex_zatrat,
//                   как «изгот. цех» в СЗ на отв. хранение), fallback
//                   oper.cex_izgot;
//   фирма/код     — firmy по id_firma: naimenovanie + kod
//                   («код поставщика»);
//   договор       — позиции -> план -> заказ -> dogovor (nom_dogovor,
//                   первый непустой);
//   детали        — позиции: osnastka.nomer_chertezha + naimenovanie +
//                   кол-во партии (годные + брак), «… шт.»;
//   водитель      — perevozchik: fio_vodit + vodit_ud.
// Отсутствующие данные НЕ роняют письмо — в warn (модалка покажет).
// ==================================================================
function szPropuskCollectData(db, oper) {
  return (async () => {
    const warn = [];
    const firma = oper.id_firma
      ? await db.get('SELECT naimenovanie, kod FROM firmy WHERE id_firmy = ?', [oper.id_firma])
      : null;
    if (!firma || !String(firma.naimenovanie || '').trim()) warn.push('не выбрана фирма операции');
    const tc = oper.id_perevozchik
      ? await db.get('SELECT marka_tc, gos_n, fio_vodit, vodit_ud FROM perevozchik WHERE id = ?', [oper.id_perevozchik])
      : null;
    if (!tc || !String(tc.marka_tc || '').trim() || !String(tc.gos_n || '').trim()) {
      warn.push('не выбрано транспортное средство (легковой автомобиль)');
    }
    // позиции: деталь (оснастка), цех изготовления, договор (через заказ)
    const poz = await db.all(`
      SELECT gz.id,
             COALESCE(gz.kolvo_no_br, 0) AS kolvo_no_br,
             COALESCE(gz.kolvo_yes_br, 0) AS kolvo_yes_br,
             o.nomer_chertezha,
             o.naimenovanie,
             COALESCE(NULLIF(cz.ceh, ''), COALESCE(p.cex_zatrat, '')) AS ceh_izg,
             COALESCE(dg.nom_dogovor, '') AS nom_dogovor
      FROM gryz_poz gz
      JOIN plan_perevozok pp ON pp.id = gz.id_plana
      LEFT JOIN plan p ON p.id = pp.id_plana
      LEFT JOIN osnastka o ON o.id = p.id_osnastka
      LEFT JOIN cex_zatrat cz ON cz.id = p.cex_zatrat
      LEFT JOIN poz_zakaz_dogovora pzd ON pzd.id_plana = p.id
      LEFT JOIN zakaz_po_dogovoru z ON z.id = pzd.id_zakaza_po_dogovoru
      LEFT JOIN dogovor dg ON dg.id_dogovor = z.id_dogovora
      WHERE gz.id_transporta = ?
      ORDER BY gz.created_at
    `, [oper.id]);
    // уникальные позиции (заказ у плана может дать дубли строк)
    const seen = new Set();
    const uniq = [];
    for (const r of poz) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      uniq.push(r);
    }
    const ceh = (uniq.map((r) => String(r.ceh_izg || '').trim()).find(Boolean)) ||
      String(oper.cex_izgot || '').trim();
    if (!ceh) warn.push('не определён цех погрузки (позиции/операция)');
    const dogovor = uniq.map((r) => String(r.nom_dogovor || '').trim()).find(Boolean) || '';
    if (!dogovor) warn.push('по позициям операции не найден договор');
    const detali = uniq
      .filter((r) => String(r.nomer_chertezha || '').trim() !== '')
      .map((r) => {
        const kolvo = (parseFloat(r.kolvo_no_br) || 0) + (parseFloat(r.kolvo_yes_br) || 0);
        return { det: String(r.nomer_chertezha).trim(), name: String(r.naimenovanie || '').trim(), kolvo };
      });
    if (!detali.length) warn.push('по позициям операции не найдены детали');
    const toRuDate = (v) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
      return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
    };
    const sDate = toRuDate(oper.otgruzka_data) || toRuDate(oper.pribytie_data) ||
      toRuDate(new Date().toISOString().slice(0, 10));
    return {
      sDate,
      marka: String((tc && tc.marka_tc) || '').trim(),
      gosN: String((tc && tc.gos_n) || '').trim(),
      fio: String((tc && tc.fio_vodit) || '').trim(),
      vu: String((tc && tc.vodit_ud) || '').trim(),
      firmaName: String((firma && firma.naimenovanie) || '').trim(),
      firmaKod: String((firma && firma.kod) || '').trim(),
      ceh,
      dogovor,
      detali,
      warn: warn.join('; ')
    };
  })();
}

// ================================================================
// ✅ [ПОСТАВКА 196]: хелперы письма «СЗ на транс. по дост. оборуд.»
// (tip:'oborud' маршрута POST_CREATE_SZ — та же кнопка «Создать СЗ в
// системе», направление инвертируется: заказчик ПТО = получатель
// оборудования, контрагент = отправитель). Формирование текста —
// КАК У «СЗ в СБ об отгрузке» (szSbBuildLetter):
//   - строка «Уважаемый Имя Отчество!» — ПО ЦЕНТРУ (адресат подменяется
//     T53-механизмом из LETTER шаблона при создании документа);
//   - абзац с отступом первой строки 10 неразрывных пробелов
//     (SZ_SB_INDENT), «Прошу …» по позициям операции;
//   - «Приложение: …» — перечень позиций (чертёж - наименование, шт.).
// Данные: позиции gryz_poz -> plan_perevozok -> plan -> osnastka
// (чертёж/наименование/количество партии = годные + брак), заказы ПТО
// (plan.zak_pto) и договоры (plan -> zakaz -> dogovor) — по образцу
// выборки szSbCollectRows/szHrCollectRows.
// ================================================================

// Выборка позиций операции для письма о доставке оборудования
function szOborudCollectRows(db, transId) {
  return db.all(`
    SELECT o.nomer_chertezha,
           o.naimenovanie,
           COALESCE(gz.kolvo_no_br, 0) AS kolvo_no_br,
           COALESCE(gz.kolvo_yes_br, 0) AS kolvo_yes_br,
           COALESCE(p.zak_pto, '') AS zak_pto,
           d.nom_dogovor,
           d.data_dogovor
    FROM gryz_poz gz
    JOIN plan_perevozok pp ON pp.id = gz.id_plana
    JOIN plan p ON p.id = pp.id_plana
    LEFT JOIN osnastka o ON o.id = p.id_osnastka
    LEFT JOIN poz_zakaz_dogovora pzd ON pzd.id_plana = p.id
    LEFT JOIN zakaz_po_dogovoru z ON z.id = pzd.id_zakaza_po_dogovoru
    LEFT JOIN dogovor d ON d.id_dogovor = z.id_dogovora
    WHERE gz.id_transporta = ?
    ORDER BY o.nomer_chertezha, gz.created_at
  `, [transId]);
}

// HTML письма (разметка как у szSbBuildLetter: приветствие по центру,
// абзацы с отступом 10 &nbsp;, приложение в конце)
function szOborudBuildLetter(rows, d) {
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const toRuDate = (v) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
    return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
  };
  const parts = [];
  // ✅ [ПОСТАВКА 196]: приветствие — как у СЗ в СБ об отгрузке (по центру);
  // имя-отчество подменяется на адресата конкретного письма при создании
  // (extractGreetingName/applyGreetingName из LETTER шаблона — ниже в
  // маршруте POST_CREATE_SZ)
  parts.push('<div align="center" style="text-align: center;">Уважаемый Александр Викторович!</div>');
  parts.push('<div><br /></div>');
  const firmaName = d.firmaName || '';
  const gorod = d.firmaGorod ? ` в ${esc(d.firmaGorod)}` : '';
  // дата отгрузки операции (как в теме: otgruzka_data, fallback pribytie_data)
  const sDate = d.sDate || '';
  parts.push(`<div>${SZ_SB_INDENT}Прошу Вас, разрешить доставку оборудования с производственной площадки ${esc(firmaName)}${gorod}` +
    ` на ПТО АО "АВТОВАЗ" ${sDate ? esc(sDate) + 'г. ' : ''}для выполнения работ${d.seg ? ' ' + esc(d.seg) : ''}.</div>`);
  parts.push('<div><br /></div>');
  // Приложение: перечень позиций «чертёж - наименование, N шт.»
  const pril = rows.map((r) => {
    const kolvo = (parseFloat(r.kolvo_no_br) || 0) + (parseFloat(r.kolvo_yes_br) || 0);
    const det = `${esc(r.nomer_chertezha || '')} - ${esc(r.naimenovanie || '')}`;
    const zak = String(r.zak_pto || '').split(';').map(x => x.trim()).filter(Boolean).join(', ');
    const seg = [];
    if (zak) seg.push(`заказ ПТО № ${esc(zak)}`);
    if (r.nom_dogovor) seg.push(`договор № ${esc(r.nom_dogovor)}` +
      (r.data_dogovor ? ` от ${esc(toRuDate(r.data_dogovor))}` : ''));
    return `деталь ${det}, ${kolvo} шт.` + (seg.length ? ` (${seg.join(', ')})` : '');
  }).join(', ');
  parts.push(`<div>${SZ_SB_INDENT}Приложение:  ${pril}.</div>`);
  return parts.join('\r\n');
}

// HTML письма (разметка в духе szSbBuildLetter: абзац с отступом первой
// строки 10 неразрывных пробелов).
// ✅ [ПОСТАВКА 197]: строка приветствия «Уважаемый Александр Викторович!» —
// ПО ЦЕНТРУ, как у СЗ в СБ об отгрузке (szSbBuildLetter). Раньше письмо
// начиналось сразу с «Прошу …» — при сохранении на портал автосборка
// ЗАТИРАЛА LETTER шаблона вместе со строкой «Уважаемый …!» (шапка шаблона
// терялась). Имя — адресат шаблона СЗ (66039591); при создании СЗ
// T53-подмена (в маршруте POST_CREATE_SZ_PROPUSK) заменит его на адресата
// КОНКРЕТНОГО письма из LETTER, собранного порталом.
function szPropuskBuildLetter(d) {
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const detParts = d.detali.map((x) =>
    'деталь ' + esc(x.det) + (x.name ? ' ' + esc(x.name) : '') + ' ' + x.kolvo + ' шт.');
  const paren = [
    d.firmaKod ? 'код поставщика ' + esc(d.firmaKod) : '',
    d.dogovor ? 'договор №' + esc(d.dogovor) : '',
    detParts.join(', ')
  ].filter(Boolean).join(', ');
  const text =
    'Прошу ' + esc(d.sDate) + 'г. разрешить въезд легкового автомобиля ' +
    (d.marka ? esc(d.marka) : '________') +
    ' г/н ' + (d.gosN ? esc(d.gosN) : '________') +
    ' на погрузку деталей в цех ' + (d.ceh ? esc(d.ceh) : '________') +
    ', для доработки ' + (d.firmaName ? esc(d.firmaName) : '________') +
    ' (' + (paren || '…') + '). ' +
    'Водитель ' + (d.fio ? esc(d.fio) : '________') +
    ' в/у ' + (d.vu ? esc(d.vu) : '________');
  // ✅ [ПОСТАВКА 197]: приветствие по центру — как у СЗ в СБ об отгрузке
  return '<div align="center" style="text-align: center;">Уважаемый Александр Викторович!</div>\r\n' +
    '<div><br /></div>\r\n' +
    '<div>' + SZ_SB_INDENT + text + '</div>';
}

module.exports = (db, wsManager) => ({

  // ========================================================================
  // GET — список операций (ИСПОЛЬЗУЕТ buildSyntheticQuery).
  // ✅ СТАТУС — ВЫЧИСЛЯЕМОЕ ПОЛЕ по датам отправки/прибытия от текущей
  // даты (TRANSPORT_STATUS_SQL в syntheticTables.js); фильтр по статусу
  // идёт в SQL по тому же выражению.
  // ========================================================================
  async GET(req, res, url) {
    try {
      const { sql, params } = buildSyntheticQuery('transportOps.list', {
        napravlenie: url.searchParams.get('napravlenie'),
        idFirma: url.searchParams.get('id_firma'),
        status: url.searchParams.get('status'),
        // ✅ [ПОСТАВКА 192] диапазон лет «Договора от/до» фильтрует и список
        // операций: показываются отгрузки, дата которых попадает в указанные
        // годы (otgruzka_data — ISO 'ГГГГ-ММ-ДД')
        yearFrom: url.searchParams.get('yearFrom'),
        yearTo: url.searchParams.get('yearTo')
      });

      const result = await db.all(sql, params);
      send(res, 200, result);
    } catch (e) {
      console.error('[transportOperRoutes.GET] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 238] GET_PAYMENT_REPORT — ОТЧЁТ «ОПЛАТА ПЕРЕВОЗОК»
  // (страница pages/transport-payment.html, блок «Отчеты» главной).
  // Только ПРОСМОТР и ФИЛЬТРАЦИЯ — никаких изменений данных.
  //
  // Назначение: собрать перевозки ОБОИХ направлений (Исходящая + Входящая),
  // сгруппировать их по ДАТЕ ОТГРУЗКИ и ГОСНОМЕРУ машины. Операции одной
  // даты с одним гос. номером — одна машина возила в разные фирмы в этот
  // день. Стоимости таких операций НЕ СУММИРУЮТСЯ (машина платится один
  // раз) и ДОЛЖНЫ совпадать: совпадают — выводится одно значение,
  // НЕ совпадают — выводится СПИСОК ЦЕН (признак возможной ошибки данных).
  //
  // Фильтры (query, все необязательные):
  //   szNomer        — фрагмент № СЗ на транспорт (LIKE, sz_transport_nomer)
  //   firma          — ✅ [ПОСТАВКА 239] фирма-контрагент перевозки
  //                    (точное совпадение наименования firmy.naimenovanie
  //                    по JOIN toper.id_firma; список для комбо —
  //                    /api/transport-oper/payment-filter-lists)
  //   firmaPerevozki — фирма перевозчик (точное совпадение
  //                    transport_oper.id_firma_perevozki — свободный текст,
  //                    [ПОСТАВКА 190/191]; подсказки —
  //                    /api/transport-oper/payment-filter-lists)
  //   stoimost      — стоимость перевозки: число → числовое равенство
  //                    (запятая/пробелы нормализуются), иначе LIKE
  //   dateFrom/dateTo — ДИАПАЗОН дат отгрузки (otgruzka_data, ISO)
  //
  // Ответ — МАССИВ групп (для FilterableTable):
  //   id, otgruzka_data (дата отгрузки — ключ группы), napravlenie,
  //   gos_n, fio_vodit, firmy (перечень фирм-контрагентов), detali
  //   (перечень «чертёж — наименование» всех позиций группы), firma_perevozki,
  //   stoimost_display (одно значение или список цен через «, »),
  //   stoimost_mismatch (1 — цены в группе РАЗНЫЕ), shpz, peredel
  //   (из zatrata_prisvoenie «ШПЗ;Передел;СБ»), zak_pto (перечень заказов
  //   ПТО позиций), zak_pto_dates (✅ [239] даты заказов — ПАРАЛЛЕЛЬНО
  //   заказам, plan.data_zak: для запроса состояний SIPORA на клиенте),
  //   sz_transport (перечень № СЗ на транспорт), ops_json — детали каждой
  //   операции группы (для формы справа).
  // Операции БЕЗ гос. номера НЕ объединяются (нечего группировать —
  // «одна машина» не доказана): каждая идёт отдельной строкой.
  // ========================================================================
  async GET_PAYMENT_REPORT(req, res, url) {
    try {
      const szNomer = String(url.searchParams.get('szNomer') || '').trim();
      const firma = String(url.searchParams.get('firma') || '').trim();
      const firmaPerevozki = String(url.searchParams.get('firmaPerevozki') || '').trim();
      const stoimost = String(url.searchParams.get('stoimost') || '').trim();
      const dateFrom = String(url.searchParams.get('dateFrom') || '').trim();
      const dateTo = String(url.searchParams.get('dateTo') || '').trim();

      // --- 1. Операции ОБОИХ направлений (JOIN'ы как transportOps.list) ---
      const conditions = ['1=1'];
      const params = [];
      if (szNomer) {
        conditions.push('toper.sz_transport_nomer LIKE ?');
        params.push(`%${szNomer}%`);
      }
      // ✅ [ПОСТАВКА 239] фильтр по фирме-контрагенту перевозки: точное
      // совпадение наименования (в комбо выбора нет «похожих» — ввод
      // фильтруется списком; LIKE не нужен)
      if (firma) {
        conditions.push("TRIM(COALESCE(f.naimenovanie, '')) = ?");
        params.push(firma);
      }
      if (firmaPerevozki) {
        conditions.push("TRIM(COALESCE(toper.id_firma_perevozki, '')) = ?");
        params.push(firmaPerevozki);
      }
      if (stoimost) {
        // число (допустимы запятая и пробелы) → числовое равенство по
        // нормализованной стоимости; текст → LIKE по строке
        const num = parseFloat(stoimost.replace(/\s+/g, '').replace(',', '.'));
        if (!Number.isNaN(num)) {
          conditions.push(
            "CAST(REPLACE(REPLACE(REPLACE(COALESCE(toper.stoimost_perovozki, ''), ' ', ''), CHAR(160), ''), ',', '.') AS REAL) = ?"
          );
          params.push(num);
        } else {
          conditions.push('toper.stoimost_perovozki LIKE ?');
          params.push(`%${stoimost}%`);
        }
      }
      if (dateFrom) {
        conditions.push('toper.otgruzka_data >= ?');
        params.push(dateFrom);
      }
      if (dateTo) {
        conditions.push('toper.otgruzka_data <= ?');
        params.push(dateTo);
      }

      const opers = await db.all(`
        SELECT
          toper.*,
          f.naimenovanie AS firma_nazvanie,
          p.gos_n,
          p.fio_vodit,
          p.marka_tc
        FROM transport_oper toper
        LEFT JOIN firmy f ON toper.id_firma = f.id_firmy
        LEFT JOIN perevozchik p ON toper.id_perevozchik = p.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY toper.otgruzka_data DESC, toper.id DESC
      `, params);

      // --- 2. Позиции (детали) всех операций выборки: чертёж, наименование,
      //        заказы ПТО + ДАТЫ заказов (✅ [239] plan.data_zak — для
      //        запроса состояний SIPORA на клиенте; JOIN'ы как positions) ---
      const detaliByOper = new Map();   // id_transporta -> [{chertezh, naimenovanie, zak_pto, zak_pto_dates}]
      if (opers.length > 0) {
        const ph = opers.map(() => '?').join(',');
        const pozRows = await db.all(`
          SELECT
            gp.id_transporta,
            o.nomer_chertezha,
            o.naimenovanie,
            p.zak_pto,
            p.data_zak
          FROM gryz_poz gp
          LEFT JOIN plan_perevozok pp ON gp.id_plana = pp.id
          LEFT JOIN plan p ON pp.id_plana = p.id
          LEFT JOIN osnastka o ON p.id_osnastka = o.id
          WHERE gp.id_transporta IN (${ph})
          ORDER BY gp.id_transporta, gp.id
        `, opers.map(o => o.id));
        for (const r of pozRows) {
          if (!detaliByOper.has(r.id_transporta)) detaliByOper.set(r.id_transporta, []);
          detaliByOper.get(r.id_transporta).push({
            chertezh: String(r.nomer_chertezha || '').trim(),
            naimenovanie: String(r.naimenovanie || '').trim(),
            zak_pto: String(r.zak_pto || '').trim(),
            zak_pto_dates: String(r.data_zak || '').trim()
          });
        }
      }

      // --- 3. Группировка: (дата отгрузки, гос. номер) обеих направлений ---
      const uniqPush = (arr, v) => {
        const s = String(v || '').trim();
        if (s && !arr.includes(s)) arr.push(s);
        return arr;
      };
      // сравнение цен без пробелов/запятой-точки: '5 000' == '5000' == '5,0'
      const priceNum = (v) => {
        const s = String(v || '').replace(/[\s\u00A0]/g, '').replace(',', '.');
        const n = parseFloat(s);
        return Number.isNaN(n) ? null : n;
      };
      const parseZatrata = (v) => {
        const parts = String(v || '').split(';');
        return { shpz: String(parts[0] || '').trim(), peredel: String(parts[1] || '').trim() };
      };

      const groups = new Map();        // key -> group
      const indivSeq = [];             // операции без гос. номера — по порядку
      for (const op of opers) {
        const data = String(op.otgruzka_data || '').trim();
        const gos = String(op.gos_n || '').trim();
        const key = gos ? `d:${data}|g:${gos.toUpperCase()}` : null;
        if (!key) {
          indivSeq.push(op);
          continue;
        }
        if (!groups.has(key)) {
          groups.set(key, {
            id: key,
            otgruzka_data: data,
            gos_n: gos,
            marka_tc: String(op.marka_tc || '').trim(),
            napravlenie: [],
            fio_vodit: [],
            firmy: [],
            firma_perevozki: [],
            detali: [],
            zak_pto: [],
            zak_pto_dates: [],
            shpz: [],
            peredel: [],
            sz_transport: [],
            _prices: [],
            _datesZaks: new Map(),   // zak → дата заказа (первая встреченная)
            ops: []
          });
        }
        const g = groups.get(key);
        uniqPush(g.napravlenie, op.napravlenie);
        uniqPush(g.fio_vodit, op.fio_vodit);
        uniqPush(g.firmy, op.firma_nazvanie);
        uniqPush(g.firma_perevozki, op.id_firma_perevozki);
        const z = parseZatrata(op.zatrata_prisvoenie);
        uniqPush(g.shpz, z.shpz);
        uniqPush(g.peredel, z.peredel);
        uniqPush(g.sz_transport, op.sz_transport_nomer);
        if (priceNum(op.stoimost_perovozki) !== null) {
          g._prices.push(String(op.stoimost_perovozki).trim());
        }
        const detali = detaliByOper.get(op.id) || [];
        for (const d of detali) {
          const label = d.chertezh
            ? (d.naimenovanie ? `${d.chertezh} — ${d.naimenovanie}` : d.chertezh)
            : d.naimenovanie;
          uniqPush(g.detali, label);
          // ✅ [239] заказы ПТО позиции + дата каждого заказа (параллельно)
          const zaks = d.zak_pto.split(';').map(s => s.trim()).filter(Boolean);
          const zakDates = d.zak_pto_dates.split(';').map(s => s.trim());
          for (let i = 0; i < zaks.length; i++) {
            uniqPush(g.zak_pto, zaks[i]);
            if (!g._datesZaks.has(zaks[i]) && (zakDates[i] || (zakDates.length === 1 ? zakDates[0] : ''))) {
              g._datesZaks.set(zaks[i], zakDates[i] || zakDates[0] || '');
            }
          }
        }
        g.ops.push({
          id: op.id,
          otgruzka_data: data,
          pribytie_data: String(op.pribytie_data || ''),
          napravlenie: String(op.napravlenie || ''),
          firma: String(op.firma_nazvanie || ''),
          firma_perevozki: String(op.id_firma_perevozki || '').trim(),
          fio_vodit: String(op.fio_vodit || ''),
          gos_n: gos,
          marka_tc: String(op.marka_tc || '').trim(),
          stoimost: String(op.stoimost_perovozki || '').trim(),
          shpz: z.shpz,
          peredel: z.peredel,
          sz_transport_nomer: String(op.sz_transport_nomer || '').trim(),
          sz_transport_data: String(op.sz_transport_data || ''),
          detali
        });
      }

      // --- 4. Строки отчёта: стоимости НЕ суммируются ---
      const rows = [];
      const groupToRow = (g) => {
        // совпадают ли цены (по нормализованному числу): одна непустая цена
        // или все непустые равны → показываем одно значение; иначе список цен
        const nums = [...new Set(g._prices.map(priceNum))];
        const mismatch = nums.length > 1;
        const stoimostDisplay = nums.length === 0
          ? ''
          : (mismatch ? [...new Set(g._prices)].join(', ') : g._prices[0]);
        const datRu = (iso) => {
          const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
          return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso || '');
        };
        return {
          id: g.id,
          otgruzka_data: datRu(g.otgruzka_data),
          napravlenie: g.napravlenie.join(', '),
          gos_n: g.gos_n,
          marka_tc: g.marka_tc,
          fio_vodit: g.fio_vodit.join(', '),
          firmy: g.firmy.join(', '),
          detali: g.detali.join(', '),
          firma_perevozki: g.firma_perevozki.join(', '),
          stoimost_display: stoimostDisplay,
          stoimost_mismatch: mismatch ? 1 : 0,
          shpz: g.shpz.join(', '),
          peredel: g.peredel.join(', '),
          zak_pto: g.zak_pto.join(', '),
          // ✅ [239] даты заказов ПТО — ПАРАЛЛЕЛЬНО заказам zak_pto
          // (plan.data_zak): клиент передаёт их в /pto-zakazy, как
          // «Редактор транспортных операций» (даты повышают точность
          // запроса NOMZAK+DATAZAK на портале)
          zak_pto_dates: g.zak_pto.map(z => (g._datesZaks && g._datesZaks.get(z)) || '').join(';'),
          sz_transport: g.sz_transport.join(', '),
          ops_count: g.ops.length,
          ops_json: JSON.stringify(g.ops),
          _ops: g.ops,
          _dates: g.ops.map(o => o.otgruzka_data)
        };
      };
      for (const g of groups.values()) rows.push(groupToRow(g));
      // операции без гос. номера — отдельные строки (объединения нет)
      for (const op of indivSeq) {
        const z = parseZatrata(op.zatrata_prisvoenie);
        const detali = detaliByOper.get(op.id) || [];
        const g = {
          id: `op:${op.id}`,
          otgruzka_data: String(op.otgruzka_data || '').trim(),
          gos_n: '',
          marka_tc: String(op.marka_tc || '').trim(),
          napravlenie: [String(op.napravlenie || '').trim()].filter(Boolean),
          fio_vodit: [String(op.fio_vodit || '').trim()].filter(Boolean),
          firmy: [String(op.firma_nazvanie || '').trim()].filter(Boolean),
          firma_perevozki: [String(op.id_firma_perevozki || '').trim()].filter(Boolean),
          detali: [],
          zak_pto: [],
          zak_pto_dates: [],
          shpz: [z.shpz].filter(Boolean),
          peredel: [z.peredel].filter(Boolean),
          sz_transport: [String(op.sz_transport_nomer || '').trim()].filter(Boolean),
          _prices: priceNum(op.stoimost_perovozki) !== null ? [String(op.stoimost_perovozki).trim()] : [],
          _datesZaks: new Map(),
          ops: [{
            id: op.id,
            otgruzka_data: String(op.otgruzka_data || '').trim(),
            pribytie_data: String(op.pribytie_data || ''),
            napravlenie: String(op.napravlenie || ''),
            firma: String(op.firma_nazvanie || ''),
            firma_perevozki: String(op.id_firma_perevozki || '').trim(),
            fio_vodit: String(op.fio_vodit || ''),
            gos_n: '',
            marka_tc: String(op.marka_tc || '').trim(),
            stoimost: String(op.stoimost_perovozki || '').trim(),
            shpz: z.shpz,
            peredel: z.peredel,
            sz_transport_nomer: String(op.sz_transport_nomer || '').trim(),
            sz_transport_data: String(op.sz_transport_data || ''),
            detali
          }]
        };
        for (const d of detali) {
          const label = d.chertezh
            ? (d.naimenovanie ? `${d.chertezh} — ${d.naimenovanie}` : d.chertezh)
            : d.naimenovanie;
          uniqPush(g.detali, label);
          // ✅ [239] заказы ПТО позиции + дата каждого заказа (параллельно)
          const zaks = d.zak_pto.split(';').map(s => s.trim()).filter(Boolean);
          const zakDates = d.zak_pto_dates.split(';').map(s => s.trim());
          for (let i = 0; i < zaks.length; i++) {
            uniqPush(g.zak_pto, zaks[i]);
            if (!g._datesZaks.has(zaks[i]) && (zakDates[i] || (zakDates.length === 1 ? zakDates[0] : ''))) {
              g._datesZaks.set(zaks[i], zakDates[i] || zakDates[0] || '');
            }
          }
        }
        rows.push(groupToRow(g));
      }

      send(res, 200, rows);
    } catch (e) {
      console.error('[transportOperRoutes.GET_PAYMENT_REPORT] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // GET_POZ — позиции операции (ИСПОЛЬЗУЕТ buildSyntheticQuery).
  // ✅ НОВАЯ СХЕМА: выборка описана в syntheticTables.js ->
  // 'transportOps.positions': tip_perevozki и nom_shag берутся через
  // заявку -> shagi_marshruta -> transport_types, detal_status_pto удалена.
  // ========================================================================
  async GET_POZ(req, res, url) {
    try {
      const transId = url.searchParams.get('transId');
      if (!transId) return send(res, 400, { error: 'transId не указан' });

      const { sql, params } = buildSyntheticQuery('transportOps.positions', { transId });
      const rows = await db.all(sql, params);
      // ✅ ЗАТРАТЫ: построчные параметры (VBA BuildTransportArray)
      rows.forEach(r => enrichPozRow(r, safeNumRu(r.kolvo_no_br) + safeNumRu(r.kolvo_yes_br)));
      send(res, 200, rows);
    } catch (e) {
      console.error('[transportOperRoutes.GET_POZ] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // GET_AVAILABLE — доступные позиции (ИСПОЛЬЗУЕТ buildSyntheticQuery).
  // Базовая выборка — syntheticTables.js -> 'transportOps.available'
  // (НОВАЯ СХЕМА: тип/№ этапа через shagi_marshruta; только позиции с КП;
  // остаток = заявка минус партии, уже загруженные в рейсы).
  // В роуте остаётся то, что SQL не умеет:
  // - ДОСТУПНЫЕ ШАГИ позиции по факту рейсов (computePositionFlow):
  //   [ПОСТАВКА 034] предлагаются заявки ЛЮБОГО одновременно доступного
  //   шага (партии ходят независимо — доступных шагов может быть
  //   несколько), не наступившие шаги скрыты;
  // - текстовые фильтры в JS: SQLite LIKE регистрозависим для кириллицы.
  // Заявки брака (id_plana пуст) — без требований КП/шага.
  // ========================================================================
  async GET_AVAILABLE(req, res, url) {
    try {
      const direction = url.searchParams.get('direction');
      if (!direction) {
        return send(res, 400, { error: 'direction обязателен' });
      }

      const { sql, params } = buildSyntheticQuery('transportOps.available', { direction });
      const rows = await db.all(sql, params);

      const idFirma = url.searchParams.get('id_firma') || '';
      const nomerChertezha = (url.searchParams.get('nomer_chertezha') || '').toLowerCase();
      const naimenovanie = (url.searchParams.get('naimenovanie') || '').toLowerCase();
      const nomDogovor = (url.searchParams.get('nom_dogovor') || '').toLowerCase();

      const flowCache = {};
      const result = [];
      for (const r of rows) {
        // [ПОСТАВКА 055] остаток заявки считаем по ОБЪЁМУ (сумма годных +
        // брака), как в checkPlanPozForTrip и как в «Плане перевозок»
        // (computePositionFlow: доступное = физический пул − резерв).
        // Приёмка ОТК переводит привезённый объём партии в брак
        // (kolvo_no_br → 0, kolvo_yes_br → 2, СУММА партии не меняется):
        // остаток «по годным» остаётся положительным (заявлено 2, загружено
        // годных 0), «по браку» — отрицательным (перегруз −2). Прежняя
        // страховка `availNo <= 0 && availYes <= 0` сравнивала КОМПОНЕНТЫ и
        // пропускала заявку с суммарным остатком 0: у заявки «Получение
        // готовой продукции» позиции 85104107014031 (СТОЙКА) остаток был
        // 2/−2 при полностью отработанном объёме (партия уже везёт всё
        // браком), и строка появлялась в «доступных» редактора транспортных
        // операций, хотя в «Плане перевозок» её не было. Объём заявки уже
        // весь в рейсах — заявка отработана, повторная привозка по ней
        // задублировала бы перевозку брака.
        const availNo = (parseFloat(r.plan_kolvo_no_br) || 0) - (parseFloat(r.loaded_no_br) || 0);
        const availYes = (parseFloat(r.plan_kolvo_yes_br) || 0) - (parseFloat(r.loaded_yes_br) || 0);
        const availSum = availNo + availYes;
        if (availSum <= 0) continue;                   // страховка поверх SQL-фильтра остатка

        if (r.id_plana) {
          // обычная заявка: у КП должна быть фирма-подрядчик
          if (!r.plan_id || !r.id_firma) continue;
          // шаг заявки должен быть активным шагом позиции (по факту рейсов)
          if (!(r.id_plana in flowCache)) {
            const planRow = await db.get('SELECT plan_god_kolvo FROM plan WHERE id = ?', [r.id_plana]);
            flowCache[r.id_plana] = planRow
              ? await computePositionFlow(db, r.id_plana, planRow.plan_god_kolvo)
              : null;
          }
          const flow = flowCache[r.id_plana];
          // [ПОСТАВКА 034] ПАРАЛЛЕЛЬНЫЕ ШАГИ: заявка предлагается, когда
          // физический пул её шага (flow.stepPools) покрывает остаток
          // заявки минус резерв ДРУГИХ заявок этого шага — свой резерв
          // пул не освобождает (партии уже едут по нему); [ПОСТАВКА 033]
          // заявка доработки брака — на последнем Исходящая шаге
          const sp = flow && (flow.stepPools || [])
            .find(p => p.id_shag === r.id_shag);
          const ownQty = (parseFloat(r.plan_kolvo_no_br) || 0)
            + (parseFloat(r.plan_kolvo_yes_br) || 0);
          // [ПОСТАВКА 055] пул покрывает СУММАРНЫЙ остаток заявки
          // (годные + брак): перегруз брака (отрицательный availYes) больше
          // не снижает порог — пул 0 «покрывал» остаток 2 + (−2) = 0
          const onCurrent = !!(flow && sp
            && (sp.pool - Math.max((parseFloat(sp.reserved) || 0) - ownQty, 0))
               >= availSum - 1e-9);
          const onRework = flow && flow.reworkStep
            && flow.reworkStep.id_shag === r.id_shag
            && (parseFloat(r.plan_kolvo_yes_br) || 0) > 0;
          if (!onCurrent && !onRework) continue;
        }

        if (idFirma && r.id_firma !== idFirma) continue;
        // ✅ Кир→Лат: гомоглифы через общий хелпер (homoglyphs.js)
        if (nomerChertezha && !hgMatches(r.nomer_chertezha, nomerChertezha)) continue;
        if (naimenovanie && !hgMatches(r.osn_naimenovanie, naimenovanie)) continue;
        if (nomDogovor && !hgMatches(r.nom_dogovor, nomDogovor)) continue;

        // ✅ ЗАТРАТЫ: построчные параметры по ОСТАТКУ заявки (VBA BuildTransportArray)
        // [ПОСТАВКА 055] отрицательные компоненты остатка (перегруз брака)
        // в ответ не отдаём — клиент грузит их в форму добавления партии
        // (kolvo_yes_br = −2), сервер потом отклоняет добавление
        // («Остаток заявки 0 шт.»)
        enrichPozRow(r, availSum);
        result.push({
          ...r,
          available_no_br: Math.max(availNo, 0),
          available_yes_br: Math.max(availYes, 0)
        });
      }

      send(res, 200, result);
    } catch (e) {
      console.error('[transportOperRoutes.GET_AVAILABLE] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // POST — создание операции (транзакция + notifyWithDependencies)
  // ========================================================================
  async POST(req, res) {
    try {
      const d = await parseBody(req);

      if (!d.napravlenie || !d.otgruzka_data) {
        return send(res, 400, { error: 'Обязательные поля: направление, дата отгрузки' });
      }
      if (!d.positions || !Array.isArray(d.positions) || d.positions.length === 0) {
        return send(res, 400, { error: 'Добавьте хотя бы одну позицию' });
      }

      const idFirma = normalizeFk(d.id_firma);
      const idPerevozchik = normalizeFk(d.id_perevozchik);
      // ✅ [ПОСТАВКА 190] фирма перевозки (блок «Организация», вкладка
      // «Параметры перевозки») — СВОБОДНЫЙ ТЕКСТ: наименование фирмы
      // — наименование фирмы-перевозчика, водитель может возить от разных фирм.
      // НЕ id контрагента из firmy и НЕ FK (ошибка поставки 189)
      const firmaPerevozki = safeStr(d.id_firma_perevozki);

      const firmaCheck = await validateFk(db, 'firmy', 'id_firmy', idFirma, 'Фирма');
      if (!firmaCheck.ok) return send(res, 400, { error: firmaCheck.error });

      const pervozCheck = await validateFk(db, 'perevozchik', 'id', idPerevozchik, 'Перевозчик');
      if (!pervozCheck.ok) return send(res, 400, { error: pervozCheck.error });

      // ✅ T57: tarn_mesta — производные общие поля вычисляются ДО сборки
      // параметров INSERT (в UI общих полей нет; tarn_places/brutto/габариты/
      // объём/штабелируемость/vid_gruza выводятся из групп тарных мест)
      const tarnDerivedPost = tarnMestaDerived(d.tarn_mesta);
      if (tarnDerivedPost) {
        d.tarn_places = tarnDerivedPost.tarn_places;
        d.brutto_ves_kg = tarnDerivedPost.brutto_ves_kg;
        d.dlina_m = tarnDerivedPost.dlina_m;
        d.shirina_m = tarnDerivedPost.shirina_m;
        d.vysota_m = tarnDerivedPost.vysota_m;
        d.obem_m3 = tarnDerivedPost.obem_m3;
        d.shtabil_gryz = tarnDerivedPost.shtabil_gryz;
        if (tarnDerivedPost.vid_gruza) d.vid_gruza = tarnDerivedPost.vid_gruza;
      }

      // ✅ ИСПРАВЛЕНО: проверяем FK в plan_perevozok, а не в plan!
      const planPerevozokIds = d.positions.map(p => p.id_plana).filter(id => id);
      const plansCheck = await validateFkArray(db, 'plan_perevozok', 'id', planPerevozokIds, 'Позиции плана перевозок');
      if (!plansCheck.ok) return send(res, 400, { error: plansCheck.error });

      // ✅ НОВЫЙ АЛГОРИТМ: каждая позиция — заявка на активном шаге позиции
      // плана, с КП и в пределах остатка; направление шага = направлению рейса
      for (const pos of d.positions) {
        const errPoz = await checkPlanPozForTrip(
          db, pos.id_plana,
          parseFloat(pos.kolvo_no_br) || 0, parseFloat(pos.kolvo_yes_br) || 0,
          null, d.napravlenie
        );
        if (errPoz) return send(res, 400, { error: errPoz });
      }

      await db.run('BEGIN TRANSACTION');
      let operId;
      try {
        operId = generateId('TO');
        await db.run(`
          INSERT INTO transport_oper (
            id, napravlenie, id_firma, gruz_name, opasnost_class, tarn_places,
            dlina_m, shirina_m, vysota_m, obem_m3, shtabil_gryz, brutto_ves_kg,
            otgruzka_data, otgruzka_vremya, pribytie_data, pribytie_vremya,
            nomer_reisa, transport_tip, zagruzka_sposob, temp_rezhim, tn_oformlenie,
            kommentariy, platelshchik, stoimost_perovozki, form_m15upd,
            tn_nomer, id_perevozchik, zatrata_prisvoenie,
            sz_transport_nomer, sz_transport_data, sz_sb_otgruzka, sz_sb_otgruzka_data,
            status, otv_pto_fio, otv_pog_pto_fio, otv_pog_firm_fio,
            adres_pog_firm, cex_izgot, vid_gruza, rabota_na_territorii_vaz, tarn_mesta,
            id_firma_perevozki
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
          operId, d.napravlenie, idFirma, d.gruz_name || '', d.opasnost_class || '',
          d.tarn_places || '', d.dlina_m || '', d.shirina_m || '', d.vysota_m || '',
          d.obem_m3 || '', d.shtabil_gryz || '', d.brutto_ves_kg || '',
          d.otgruzka_data || '', d.otgruzka_vremya || '', d.pribytie_data || '',
          d.pribytie_vremya || '', d.nomer_reisa || '', d.transport_tip || '',
          d.zagruzka_sposob || '', d.temp_rezhim || '', d.tn_oformlenie || '',
          d.kommentariy || '', d.platelshchik || '', d.stoimost_perovozki || '',
          d.form_m15upd || '', d.tn_nomer || '', idPerevozchik,
          d.zatrata_prisvoenie || '', d.sz_transport_nomer || '',
          d.sz_transport_data || '', d.sz_sb_otgruzka || '', d.sz_sb_otgruzka_data || '',
          d.status || 'Новая', d.otv_pto_fio || '', d.otv_pog_pto_fio || '',
          d.otv_pog_firm_fio || '', d.adres_pog_firm || '', d.cex_izgot || '',
          d.vid_gruza || '',
          // [ПОСТАВКА 026] работы на территории заказчика (АВТОВАЗ): 1/0
          d.rabota_na_territorii_vaz ? 1 : 0,
          // ✅ T57: tarn_mesta (производные уже вычислены выше, до INSERT)
          typeof d.tarn_mesta === 'string' ? d.tarn_mesta
            : (Array.isArray(d.tarn_mesta) ? JSON.stringify(d.tarn_mesta) : ''),
          // ✅ [ПОСТАВКА 190] наименование фирмы перевозки (блок «Организация»):
          // свободный текст — наименование фирмы-перевозчика
          firmaPerevozki || ''
        ]);

        const addedPozIds = [];
        for (const pos of d.positions) {
          if (!pos.id_plana) throw new Error(`Позиция без id_plana`);
          const pozId = generateId('GP');
          // T56-b: марка-факт — из запроса, иначе конструкторская из оснастки
          const markaFact = pozMarkaFact(pos.marka_materiala, await osnMarkaForPlan(db, pos.id_plana));
          await db.run(`
            INSERT INTO gryz_poz (id, id_transporta, id_plana, kolvo_no_br, kolvo_yes_br, primechanie, kolvo_zagotovok, marka_materiala, tip_gruza, prutok_diametr, tara_dlina, tara_shirina, tara_vysota, ukladka)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          `, [
            pozId, operId, pos.id_plana,
            parseFloat(pos.kolvo_no_br) || 0,
            parseFloat(pos.kolvo_yes_br) || 0,
            pos.primechanie || '',
            String(pos.kolvo_zagotovok || '').trim(), // T24B: кол-во заготовок грузовой позиции ('' = авто)
            markaFact, // T56-b: марка материала (факт)
            // ✅ T57: тип груза позиции (listy/prutki/zagotovki) + параметры типа
            String(pos.tip_gruza || '').trim(),
            String(pos.prutok_diametr == null ? '' : pos.prutok_diametr).trim(),
            String(pos.tara_dlina == null ? '' : pos.tara_dlina).trim(),
            String(pos.tara_shirina == null ? '' : pos.tara_shirina).trim(),
            String(pos.tara_vysota == null ? '' : pos.tara_vysota).trim(),
            String(pos.ukladka || '').trim()
          ]);
          // ✅ СТРОКИ ФАКТА: операции шага заявки -> fakt_marshruta ('ожидание')
          await createFaktForPoz(db, pozId, pos.id_plana);

          addedPozIds.push(pozId);
        }

        await db.run('COMMIT');

        // ✅ ИСПОЛЬЗУЕМ notifyWithDependencies
        const deps = new Set([
          ...getDependencies('transportOps.list'),
          ...getDependencies('transportOps.positions'),
          ...getDependencies('transportOps.available')
        ]);
        wsManager.notifyWithDependencies(deps, 'add', operId);

        send(res, 201, {
          id: operId,
          positionsCount: addedPozIds.length,
          message: `Операция создана. Позиций: ${addedPozIds.length}`
        });
      } catch (innerErr) {
        await db.run('ROLLBACK');
        send(res, 500, { error: `Ошибка создания: ${innerErr.message}`, rolledBack: true });
      }
    } catch (e) {
      console.error('[transportOperRoutes.POST] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // PUT — обновление операции (транзакция + notifyWithDependencies)
  // ========================================================================
  async PUT(req, res, url) {
    try {
      const transId = url.pathname.split('/')[3];
      if (!transId) return send(res, 400, { error: 'ID не указан' });

      const existing = await db.get('SELECT id, napravlenie FROM transport_oper WHERE id = ?', [transId]);
      if (!existing) return send(res, 404, { error: 'Операция не найдена' });

      const d = await parseBody(req);
      const idFirma = normalizeFk(d.id_firma);
      const idPerevozchik = normalizeFk(d.id_perevozchik);
      // ✅ [ПОСТАВКА 190] фирма перевозки (блок «Организация», вкладка
      // «Параметры перевозки») — СВОБОДНЫЙ ТЕКСТ: наименование фирмы
      // — наименование фирмы-перевозчика, водитель может возить от разных фирм.
      // НЕ id контрагента из firmy и НЕ FK (ошибка поставки 189)
      const firmaPerevozki = safeStr(d.id_firma_perevozki);

      const firmaCheck = await validateFk(db, 'firmy', 'id_firmy', idFirma, 'Фирма');
      if (!firmaCheck.ok) return send(res, 400, { error: firmaCheck.error });

      const pervozCheck = await validateFk(db, 'perevozchik', 'id', idPerevozchik, 'Перевозчик');
      if (!pervozCheck.ok) return send(res, 400, { error: pervozCheck.error });

      // ✅ T57: tarn_mesta — производные общие поля ДО сборки параметров UPDATE
      const tarnDerivedPut = tarnMestaDerived(d.tarn_mesta);
      if (tarnDerivedPut) {
        d.tarn_places = tarnDerivedPut.tarn_places;
        d.brutto_ves_kg = tarnDerivedPut.brutto_ves_kg;
        d.dlina_m = tarnDerivedPut.dlina_m;
        d.shirina_m = tarnDerivedPut.shirina_m;
        d.vysota_m = tarnDerivedPut.vysota_m;
        d.obem_m3 = tarnDerivedPut.obem_m3;
        d.shtabil_gryz = tarnDerivedPut.shtabil_gryz;
        if (tarnDerivedPut.vid_gruza) d.vid_gruza = tarnDerivedPut.vid_gruza;
      }

      if (d.positions && Array.isArray(d.positions)) {
        if (d.positions.length === 0) {
          return send(res, 400, { error: 'Нельзя сохранить без позиций' });
        }
        // ✅ ИСПРАВЛЕНО: проверяем FK в plan_perevozok
        const planPerevozokIds = d.positions.map(p => p.id_plana).filter(id => id);
        const plansCheck = await validateFkArray(db, 'plan_perevozok', 'id', planPerevozokIds, 'Позиции плана перевозок');
        if (!plansCheck.ok) return send(res, 400, { error: plansCheck.error });

        // ✅ НОВЫЙ АЛГОРИТМ: заявки — на активном шаге, с КП, в пределах остатка
        // (партии самого рейса исключаются из расчёта: они пересоздаются)
        for (const pos of d.positions) {
          const errPoz = await checkPlanPozForTrip(
            db, pos.id_plana,
            parseFloat(pos.kolvo_no_br) || 0, parseFloat(pos.kolvo_yes_br) || 0,
            transId, d.napravlenie || existing.napravlenie
          );
          if (errPoz) return send(res, 400, { error: errPoz });
        }
      }

      await db.run('BEGIN TRANSACTION');
      try {
        // ✅ СТАТУС НЕ ПИШЕМ: transport_oper.status — вычисляемое поле по
        // датам отправки/прибытия от текущей даты (TRANSPORT_STATUS_SQL в
        // syntheticTables.js). Прежний код при КАЖДОМ сохранении записывал
        // d.status || 'Изменена' — статуса «Изменена» нет в бизнес-логике
        // (его нет в комбобоксе фильтра статуса), и он ломал фильтрацию
        // списка. Хранимая колонка при правке не перезаписывается.
        await db.run(`
          UPDATE transport_oper SET
            id_firma=?, gruz_name=?, opasnost_class=?, tarn_places=?,
            dlina_m=?, shirina_m=?, vysota_m=?, obem_m3=?, shtabil_gryz=?,
            brutto_ves_kg=?, otgruzka_data=?, otgruzka_vremya=?,
            pribytie_data=?, pribytie_vremya=?, nomer_reisa=?,
            transport_tip=?, zagruzka_sposob=?, temp_rezhim=?, tn_oformlenie=?,
            kommentariy=?, platelshchik=?, stoimost_perovozki=?, form_m15upd=?,
            tn_nomer=?, id_perevozchik=?, zatrata_prisvoenie=?,
            sz_transport_nomer=?, sz_transport_data=?, sz_sb_otgruzka=?, sz_sb_otgruzka_data=?,
            sz_transport_id=?, sz_sb_id=?,
            sz_hr_nomer=?, sz_hr_data=?, sz_hr_id=?,
            sz_oborud_nomer=?, sz_oborud_data=?, sz_oborud_id=?,
            sz_propusk_nomer=?, sz_propusk_data=?, sz_propusk_id=?,
            otv_pto_fio=?, otv_pog_pto_fio=?, otv_pog_firm_fio=?,
            adres_pog_firm=?, cex_izgot=?, vid_gruza=?,
            rabota_na_territorii_vaz=?, tarn_mesta=?,
            id_firma_perevozki=?
          WHERE id=?
        `, [
          idFirma, d.gruz_name || '', d.opasnost_class || '', d.tarn_places || '',
          d.dlina_m || '', d.shirina_m || '', d.vysota_m || '', d.obem_m3 || '',
          d.shtabil_gryz || '', d.brutto_ves_kg || '', d.otgruzka_data || '',
          d.otgruzka_vremya || '', d.pribytie_data || '', d.pribytie_vremya || '',
          d.nomer_reisa || '', d.transport_tip || '', d.zagruzka_sposob || '',
          d.temp_rezhim || '', d.tn_oformlenie || '', d.kommentariy || '',
          d.platelshchik || '', d.stoimost_perovozki || '', d.form_m15upd || '',
          d.tn_nomer || '', idPerevozchik, d.zatrata_prisvoenie || '',
          d.sz_transport_nomer || '', d.sz_transport_data || '', d.sz_sb_otgruzka || '', d.sz_sb_otgruzka_data || '',
          // ✅ T86: ID документов — trim(), случайный пробел не ломает
          // ссылку портала tportal.vaz.ru/kisp/main.aspx?d_kod=
          String(d.sz_transport_id || '').trim(), String(d.sz_sb_id || '').trim(),
          // ✅ [ПОСТАВКА 056]: СЗ на передачу на ответственное хранение —
          // номер письма/дата/ID (sz_hr_*), ID — trim() как у остальных
          d.sz_hr_nomer || '', d.sz_hr_data || '', String(d.sz_hr_id || '').trim(),
          // ✅ [ПОСТАВКА 062]: блок «СЗ по транспорту» — СЗ на транс. по
          // дост. оборуд. (sz_oborud_*) и СЗ о пропуске лег. трансп.
          // (sz_propusk_*); ID — trim() как у остальных
          d.sz_oborud_nomer || '', d.sz_oborud_data || '', String(d.sz_oborud_id || '').trim(),
          d.sz_propusk_nomer || '', d.sz_propusk_data || '', String(d.sz_propusk_id || '').trim(),
          d.otv_pto_fio || '', d.otv_pog_pto_fio || '',
          d.otv_pog_firm_fio || '', d.adres_pog_firm || '', d.cex_izgot || '',
          d.vid_gruza || '',
          // [ПОСТАВКА 026] работы на территории заказчика (АВТОВАЗ): 1/0
          d.rabota_na_territorii_vaz ? 1 : 0,
          // ✅ T57: tarn_mesta (производные уже вычислены выше, до UPDATE)
          typeof d.tarn_mesta === 'string' ? d.tarn_mesta
            : (Array.isArray(d.tarn_mesta) ? JSON.stringify(d.tarn_mesta) : ''),
          // ✅ [ПОСТАВКА 190] наименование фирмы перевозки (блок «Организация»):
          // свободный текст — наименование фирмы-перевозчика
          firmaPerevozki || '',
          transId
        ]);

        let addedPozIds = [];
        if (d.positions) {
          await db.run('DELETE FROM gryz_poz WHERE id_transporta = ?', [transId]);
          for (const pos of d.positions) {
            const pozId = generateId('GP');
            // T56-b: марка-факт — из запроса, иначе конструкторская из оснастки
            const markaFact = pozMarkaFact(pos.marka_materiala, await osnMarkaForPlan(db, pos.id_plana));
            await db.run(`
              INSERT INTO gryz_poz (id, id_transporta, id_plana, kolvo_no_br, kolvo_yes_br, primechanie, kolvo_zagotovok, marka_materiala)
              VALUES (?,?,?,?,?,?,?,?)
            `, [
              pozId, transId, pos.id_plana,
              parseFloat(pos.kolvo_no_br) || 0,
              parseFloat(pos.kolvo_yes_br) || 0,
              pos.primechanie || '',
              String(pos.kolvo_zagotovok || '').trim(), // T24B: кол-во заготовок грузовой позиции ('' = авто)
              markaFact // T56-b: марка материала (факт)
            ]);
            // ✅ СТРОКИ ФАКТА: партии пересозданы -> fakt_marshruta заново
            await createFaktForPoz(db, pozId, pos.id_plana);

            addedPozIds.push(pozId);
          }
        }

        await db.run('COMMIT');

        // ✅ ИСПОЛЬЗУЕМ notifyWithDependencies
        const deps = new Set([
          ...getDependencies('transportOps.list'),
          ...getDependencies('transportOps.positions'),
          ...getDependencies('transportOps.available')
        ]);
        wsManager.notifyWithDependencies(deps, 'update', transId);

        send(res, 200, { ok: true, positionsCount: addedPozIds.length });
      } catch (innerErr) {
        await db.run('ROLLBACK');
        send(res, 500, { error: `Ошибка сохранения: ${innerErr.message}`, rolledBack: true });
      }
    } catch (e) {
      console.error('[transportOperRoutes.PUT] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // DELETE — удаление с каскадом + notifyWithDependencies
  // ========================================================================
  async DELETE(req, res, url) {
    try {
      const transId = url.pathname.split('/')[3];
      if (!transId) return send(res, 400, { error: 'ID не указан' });

      await db.run('BEGIN TRANSACTION');
      await db.run('DELETE FROM transport_oper WHERE id = ?', [transId]);
      await db.run('COMMIT');

      // ✅ ИСПОЛЬЗУЕМ notifyWithDependencies
      const deps = new Set([
        ...getDependencies('transportOps.list'),
        ...getDependencies('transportOps.positions'),
        ...getDependencies('transportOps.available')
      ]);
      wsManager.notifyWithDependencies(deps, 'delete', transId);

      send(res, 200, { ok: true });
    } catch (e) {
      await db.run('ROLLBACK').catch(() => {});
      console.error('[transportOperRoutes.DELETE] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ ТИПЫ ГРУЗА: GET_GRUZ_NAMES — ранее введённые значения «Наименование»
  // (VBA cbGruzName: fmStyleDropDownCombo — свободный ввод не заблокирован;
  // список наполняется из СОХРАНЁННЫХ операций, фильтр «по содержимому» —
  // на клиенте). Новое введённое значение попадает в список после записи.
  // ========================================================================
  async GET_GRUZ_NAMES(req, res) {
    try {
      const rows = await db.all(`
        SELECT DISTINCT gruz_name
        FROM transport_oper
        WHERE TRIM(COALESCE(gruz_name, '')) != ''
        ORDER BY gruz_name
        LIMIT 200
      `);
      send(res, 200, { names: rows.map(r => r.gruz_name) });
    } catch (e) {
      console.error('[transportOperRoutes.GET_GRUZ_NAMES] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 190→191] ОРГАНИЗАЦИЯ: GET_FIRMY_PEREVOZKI — подсказки для
  // текстового поля «Фирма» (блок «Организация», вкладка «Параметры
  // перевозки»). Значение — свободный текст (наименование фирмы, как было
  // фирмы-перевозчика), пользователь может ввести любое; для удобства в
  // комбобокс загружаются ранее введённые названия:
  //   list — уникальные transport_oper.id_firma_perevozki (история операций).
  // ✅ [ПОСТАВКА 191] источник ОДИН — transport_oper.id_firma_perevozki:
  // колонка perevozchik.firma удалена из БД (полная миграция выполнена).
  // Фирма-контрагент текущей перевозки (toFirmaSpr) добавляется на клиенте:
  // сама фирма тоже может осуществлять перевозку.
  // ========================================================================
  async GET_FIRMY_PEREVOZKI(req, res) {
    try {
      const rows = await db.all(`
        SELECT DISTINCT id_firma_perevozki
        FROM transport_oper
        WHERE TRIM(COALESCE(id_firma_perevozki, '')) != ''
        ORDER BY id_firma_perevozki
        LIMIT 200
      `);
      // Совместимость формата поставки 190: spr/hist оставлены в ответе
      // (оба = история transport_oper), Клиент 191 читает list
      const list = rows.map(r => r.id_firma_perevozki);
      send(res, 200, { list, spr: list, hist: list });
    } catch (e) {
      console.error('[transportOperRoutes.GET_FIRMY_PEREVOZKI] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 239] ОТЧЁТ «ОПЛАТА ПЕРЕВОЗОК»: GET_PAYMENT_FILTER_LISTS —
  // СПИСКИ ФИРМ ДЛЯ ФИЛЬТРОВ-КОМБОБОКСОВ. Требование заказчика: селекты
  // «Фирма» и «Фирма перевозчик» должны содержать ВСЕ фирмы, которые
  // есть в базе данных ТАБЛИЦЫ ТРАНСПОРТНЫХ ОПЕРАЦИЙ (transport_oper):
  //   firmy          — фирмы-контрагенты перевозок (toper.id_firma →
  //                    firmy.naimenovanie);
  //   firmyPerevozki — фирмы-перевозчики (transport_oper.id_firma_perevozki,
  //                    свободный текст — [ПОСТАВКА 191]).
  // Отчёт группирует перевозки по датам и гос. номерам ОБОИХ направлений,
  // поэтому источник обоих списков — сама таблица transport_oper (а НЕ
  // справочник firmy: там есть фирмы БЕЗ единой перевозки — они в отчёте
  // всё равно ничего не выберут; и наоборот, в transport_oper есть
  // «исторические» написания, которых нет в справочнике).
  // GET /api/transport-oper/payment-filter-lists
  //   → { firmy: [...], firmyPerevozki: [...] }
  // ========================================================================
  async GET_PAYMENT_FILTER_LISTS(req, res) {
    try {
      // фирмы-контрагенты перевозок (наименования по JOIN на справочник —
      // фильтр отчёта принимает наименование, см. GET_PAYMENT_REPORT)
      const firmyRows = await db.all(`
        SELECT DISTINCT f.naimenovanie AS firma
        FROM transport_oper toper
        JOIN firmy f ON toper.id_firma = f.id_firmy
        WHERE TRIM(COALESCE(f.naimenovanie, '')) != ''
        ORDER BY f.naimenovanie
        LIMIT 500
      `);
      // фирмы-перевозчики: свободный текст transport_oper.id_firma_perevozki
      const perevRows = await db.all(`
        SELECT DISTINCT id_firma_perevozki
        FROM transport_oper
        WHERE TRIM(COALESCE(id_firma_perevozki, '')) != ''
        ORDER BY id_firma_perevozki
        LIMIT 500
      `);
      send(res, 200, {
        firmy: firmyRows.map(r => r.firma),
        firmyPerevozki: perevRows.map(r => r.id_firma_perevozki)
      });
    } catch (e) {
      console.error('[transportOperRoutes.GET_PAYMENT_FILTER_LISTS] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ ПАРАМЕТРЫ ПЕРЕВОЗКИ: GET_SELECT_LISTS — ранее введённые значения
  // «Тип транспорта», «Способ загрузки» и ФРАГМЕНТЫ «Комментария»
  // (VBA cbTransportTip / cbZagruzkaSposob / cbListKomment: списки дизайнера
  // формы невосстановимы — источник два: базовые значения из кода VBA на
  // клиенте + история СОХРАНЁННЫХ операций здесь; комментарий хранится
  // строкой «треб1;треб2;...» — разбирается на фрагменты, как Split в
  // cmdDelTreb). Свободный ввод не заблокирован (fmStyleDropDownCombo).
  // ========================================================================
  async GET_SELECT_LISTS(req, res) {
    try {
      const tips = await db.all(`
        SELECT DISTINCT transport_tip AS v
        FROM transport_oper
        WHERE TRIM(COALESCE(transport_tip, '')) != ''
        ORDER BY v
        LIMIT 200
      `);
      const sposoby = await db.all(`
        SELECT DISTINCT zagruzka_sposob AS v
        FROM transport_oper
        WHERE TRIM(COALESCE(zagruzka_sposob, '')) != ''
        ORDER BY v
        LIMIT 200
      `);
      const rawKomments = await db.all(`
        SELECT DISTINCT kommentariy AS v
        FROM transport_oper
        WHERE TRIM(COALESCE(kommentariy, '')) != ''
        LIMIT 500
      `);
      // комментарий = комбинация требований через «;» (VBA: Split/join)
      const seen = new Set();
      const komments = [];
      rawKomments.forEach(r => {
        String(r.v || '').split(';').forEach(frag => {
          const tr = frag.trim();
          if (!tr || seen.has(tr.toLowerCase())) return;
          seen.add(tr.toLowerCase());
          komments.push(tr);
        });
      });
      komments.sort((a, b) => a.localeCompare(b, 'ru'));
      send(res, 200, {
        transport_tips: tips.map(r => r.v),
        zagruzka_sposoby: sposoby.map(r => r.v),
        komments
      });
    } catch (e) {
      console.error('[transportOperRoutes.GET_SELECT_LISTS] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ ТИПЫ ГРУЗА: POST_POZ_PARAMS — параметры раскроя заготовки по позиции
  // плана (лист: длина/ширина/толщина, мм; пруток: длина, мм).
  // T24B: kolvo_zagotovok — ручное кол-во заготовок ГРУЗОВОЙ ПОЗИЦИИ
  // (gryz_poz, поле id_poz запроса; у каждой части партии/рейса своё);
  // пусто = авто по раскрою; для ШТУЧНЫХ равно кол-ву отправляемых деталей.
  // Размеры заготовки (лист/пруток) — свойство позиции плана, общее для рейсов.
  // Пустые поля = деталь/заготовка ШТУЧНЫЕ (расчёт на поддонах).
  // ========================================================================
  async POST_POZ_PARAMS(req, res) {
    try {
      const d = await parseBody(req);
      const planId = String(d.id_plana || '').trim();
      if (!planId) return send(res, 400, { error: 'id_plana не указан' });

      const planRow = await db.get('SELECT id FROM plan WHERE id = ?', [planId]);
      if (!planRow) return send(res, 404, { error: 'Позиция плана не найдена: ' + planId });

      // T24B: «Кол-во заготовок» — атрибут ГРУЗОВОЙ ПОЗИЦИИ (gryz_poz), не плана:
      // партию плана возят частями (несколько рейсов), и у каждой части своё
      // количество заготовок — иначе значения рейсов затирают друг друга.
      // Валидация id_poz ДО записи: 404 не должен частично применить запрос.
      const pozId = String(d.id_poz || '').trim();
      if (pozId) {
        const pozRow = await db.get(`
          SELECT gp.id FROM gryz_poz gp
          JOIN plan_perevozok pp ON pp.id = gp.id_plana
          WHERE gp.id = ? AND pp.id_plana = ?
        `, [pozId, planId]);
        if (!pozRow) return send(res, 404, { error: 'Грузовая позиция не найдена: ' + pozId });
      }

      await db.run(`
        UPDATE plan SET
          list_dlina = ?, list_shirina = ?, list_tolshina = ?, prutok_dlina = ?
        WHERE id = ?
      `, [
        String(d.list_dlina || '').trim(),
        String(d.list_shirina || '').trim(),
        String(d.list_tolshina || '').trim(),
        String(d.prutok_dlina || '').trim(),
        planId
      ]);

      if (pozId) {
        // T56-b: марка материала — факт (что везём); пусто = как в оснастке
        await db.run('UPDATE gryz_poz SET kolvo_zagotovok = ?, marka_materiala = ? WHERE id = ?', [
          String(d.kolvo_zagotovok || '').trim(), // '' = авто по раскрою
          String(d.marka_materiala == null ? '' : d.marka_materiala).trim(),
          pozId
        ]);
      }

      const deps = new Set([
        ...getDependencies('transportOps.available'),
        ...getDependencies('transportOps.positions')
      ]);
      wsManager.notifyWithDependencies(deps, 'update', pozId || planId);

      send(res, 200, { ok: true, id_plana: planId, id_poz: pozId || '' });
    } catch (e) {
      console.error('[transportOperRoutes.POST_POZ_PARAMS] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ ТИПЫ ГРУЗА: POST_CALC_TARA — расчёт тарных мест по виду груза.
  // tara: VBA CalculatePalletCountByOrder (поддон 1200x800; основание =
  //       грань с макс. площадью; негабарит = штука/поддон); габариты и вес
  //       НЕ трогаем (как в VBA).
  // listy: гильотинный раскрой (припуск LIST_PRIPUSK_MM на деталь):
  //       штук на листе = max двух ориентаций равномерной сетки;
  //       T56-b: позиции с ОДИНАКОВЫМ листом (Д×Ш×Т + марка материала)
  //       режутся ОБЩИМ раскроем: сортировка от крупной детали к мелкой,
  //       каждая позиция сначала добирает обрезки уже разрезанных листов
  //       группы (свободные прямоугольники после сетки), затем открывает
  //       новые листы; «листов» = фактически разрезанных;
  //       экономия = Σ(ceil по позициям без обмена) − разрезанных листов;
  //       места = ceil(Σ высоты стопок / LIST_STACK_LIMIT_MM) — листы
  //       штабелируются, лимит высоты места 1000 мм;
  //       вес листа = Д×Ш×Т×плотность (плотность из ves_zag оснастки,
  //       fallback — сталь).
  // prutki: резка прутка (припуск PRUTOK_PRIPUSK_MM):
  //       штук в прутке = floor(длина_прутка / (длина_детали + припуск));
  //       прутков = ceil(кол-во / штук-в-прутке); длина = макс. пруток,
  //       сечение = квадрат со стороной sqrt(Σ сечений прутков);
  //       вес прутка = (ves_zag / длина_детали) × длина_прутка.
  // T24B: ручное кол-во заготовок ГРУЗОВОЙ позиции (gryz_poz.kolvo_zagotovok > 0)
  //      перекрывает авторасчёт раскроя (листов/прутков).
  // Позиции БЕЗ параметров листа/прутка считаются ШТУЧНЫМИ (поддоны)
  // и добавляются к тарным местам операции (бизнес-правило).
  // T56 «Смешанный груз» (smesh): тип каждой позиции — по её параметрам
  // (лист -> листовая, пруток -> прутковая, иначе штучная); итог =
  // поддоны + места с листами (лимит 1000 мм) + 1 связка прутков.
  // ========================================================================
  async POST_CALC_TARA(req, res) {
    // ✅ T57: расчёт тарных мест НОВОГО модального диалога — по ТИПУ ГРУЗА
    // каждой позиции (listy / prutki / zagotovki). Движок — helpers/tarnCalc.js:
    //   listy     — групповой раскрой листов (T56-b) + ОДНО место «Пачки
    //               листов» (листы разных типоразмеров штабелируются:
    //               габарит = МАКС длина × МАКС ширина, лимит высоты стопки);
    //   prutki    — связки по Ø (prutok_diametr) — «Связки прутков» (штабел. да);
    //   zagotovki — деревянная тара: укладка (sloy/piramida/stoyma) — ручной
    //               параметр, КАЖДЫЙ типоразмер тары = ОТДЕЛЬНОЕ место (штабел. нет);
    //   правило нулей — лист из остатка приписывается позиции, режущей остаток.
    // Правило «больше N деталей → ящик» отменено (укладку задаёт пользователь).
    try {
      const d = await parseBody(req);
      const positions = Array.isArray(d.positions) ? d.positions : [];
      if (positions.length === 0) return send(res, 400, { error: 'Нет позиций для расчёта' });
      const r = tarnCalc.calcTarnMesta(positions);
      send(res, 200, r);
    } catch (e) {
      console.error('[transportOperRoutes.POST_CALC_TARA] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T131: POST_TARN_POZ_EXPORT — экспорт таблицы «1. Грузовые позиции»
  // модалки «Расчёт тарных мест» в Excel.
  // POST /api/transport-oper/tarn-poz-export
  // Тело: { info, rows } — rows формирует КЛИЕНТ из TransportOpsTarn
  // (_pozRowOf + тип груза из формы): в файл попадает ровно то, что
  // видно в таблице, включая несохранённые правки формы.
  // Сервер строит .xlsx (excelService.exportTarnPozToExcel), сохраняет
  // в public/Экспорт/ и возвращает { path, relativePath, fileName }.
  // ========================================================================
  async POST_TARN_POZ_EXPORT(req, res) {
    try {
      const body = await parseBody(req);
      const result = await exportTarnPozToExcel({ info: body.info, rows: body.rows });
      send(res, 200, result);
    } catch (e) {
      console.error('[transportOperRoutes.POST_TARN_POZ_EXPORT] Error:', e.message);
      const status = String(e.message).includes('Нет данных') ? 400 : 500;
      send(res, status, { error: 'Ошибка генерации Excel: ' + e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 203] ПЕЧАТЬ ТАЛОНОВ КАЧЕСТВА (кнопка «Печать талонов
  // качества» вкладки «Документы», бывшая «Отправить письмо»).
  // ========================================================================
  // GET /api/transport-oper/quality-certs-data?id_transporta=…
  // Данные для модалки распределения (интерфейс по образцу «Экспорт в 1С»
  // страницы оплаты работ): грузовые позиции операции + заказы ПТО
  // (plan.zak_pto через «;») + пришедшее количество (kolvo_no_br).
  async GET_QUALITY_CERTS_DATA(req, res, url) {
    try {
      const transId = String(url.searchParams.get('id_transporta') || '').trim();
      if (!transId) { send(res, 400, { error: 'Не указана транспортная операция' }); return; }
      const oper = await db.get('SELECT id, nomer_reisa, pribytie_data FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) { send(res, 404, { error: 'Транспортная операция не найдена' }); return; }
      const rows = await qcCollectRows(db, transId);
      const pozicii = rows.map(r => ({
        id: r.id,
        nomer_chertezha: r.nomer_chertezha || '',
        naimenovanie: r.naimenovanie || '',
        kolvo: parseFloat(r.kolvo_no_br) || 0,
        zaks: String(r.zak_pto || '').split(';').map(x => x.trim()).filter(Boolean),
        ceh: r.ceh_izg || '',
        firma: r.firma || '',
        data: r.data_oper || ''
      }));
      send(res, 200, { id_transporta: transId, nomer_reisa: oper.nomer_reisa || '', pozicii });
    } catch (e) {
      console.error('[transportOperRoutes.GET_QUALITY_CERTS_DATA] Error:', e.message);
      send(res, 500, { error: 'Ошибка выборки позиций: ' + e.message });
    }
  },

  // POST /api/transport-oper/quality-certs
  // Тело: { id_transporta, pozicii: [{ id, zakazi: [заказ…], rasp: [кол-во…] }] }
  // — позиции с распределением количества по заказам из модалки
  // (по умолчанию равномерное, с ручной корректировкой). Сервер
  // валидирует: заказы ⊆ plan.zak_pto позиции, Σ rasp = пришедшему
  // количеству, и строит Excel по шаблону «Талон качества.xlsx»
  // (exportQualityCerts — отдельный талон на каждый заказ).
  async POST_QUALITY_CERTS(req, res) {
    try {
      const body = await parseBody(req);
      const transId = String(body.id_transporta || '').trim();
      const incoming = Array.isArray(body.pozicii) ? body.pozicii : [];
      if (!transId) { send(res, 400, { error: 'Не указана транспортная операция' }); return; }
      if (!incoming.length) { send(res, 400, { error: 'Нет позиций для печати талонов' }); return; }

      const rows = await qcCollectRows(db, transId);
      const byId = new Map(rows.map(r => [r.id, r]));

      const talony = [];
      const warnings = [];
      let n = 0;
      for (const p of incoming) {
        const row = byId.get(String(p.id || '').trim());
        if (!row) throw new Error('Грузовая позиция не найдена в операции: ' + p.id);
        const zaksPoz = String(row.zak_pto || '').split(';').map(x => x.trim()).filter(Boolean);
        const zakazi = Array.isArray(p.zakazi) ? p.zakazi.map(x => String(x).trim()).filter(Boolean) : [];
        const rasp = Array.isArray(p.rasp) ? p.rasp.map(x => parseFloat(String(x).replace(',', '.')) || 0) : [];
        const kolvo = parseFloat(row.kolvo_no_br) || 0;

        if (!zaksPoz.length) { warnings.push('Позиция ' + (row.nomer_chertezha || p.id) + ': нет заказов ПТО — талон не создан'); continue; }
        if (!zakazi.length) throw new Error('Позиция ' + (row.nomer_chertezha || p.id) + ': не выбран ни один заказ');
        for (const z of zakazi) {
          if (!zaksPoz.includes(z)) throw new Error('Позиция ' + (row.nomer_chertezha || p.id) + ': заказ ' + z + ' не относится к позиции');
        }
        if (rasp.length !== zakazi.length) throw new Error('Позиция ' + (row.nomer_chertezha || p.id) + ': количество распределено не по всем заказам');
        const sumRasp = rasp.reduce((a, b) => a + b, 0);
        if (Math.abs(sumRasp - kolvo) > QC_QTY_EPS) {
          throw new Error('Позиция ' + (row.nomer_chertezha || p.id) +
            ': распределено ' + sumRasp + ' из ' + kolvo + ' шт — сумма должна совпадать с пришедшим количеством');
        }

        // строка талона на КАЖДЫЙ заказ (дата — дата операции)
        const { form, name } = qcSplitFirma(row.firma);
        const date = qcParseDate(row.data_oper) || new Date();
        zakazi.forEach((z, i) => {
          n++;
          talony.push({
            n,
            data: date,
            cForm: form,
            cName: name,
            zak: z,
            naim: row.naimenovanie || '',
            chertezh: row.nomer_chertezha || '',
            kolvo: rasp[i],
            ceh: qcStripCeh(row.ceh_izg)
          });
        });
      }
      if (!talony.length) {
        send(res, 400, { error: 'Нет талонов для печати: у позиций операции нет заказов ПТО', warnings });
        return;
      }

      // год папки — год даты талона; хвост id операции — для уникальности имени
      const year = (talony[0].data instanceof Date) ? talony[0].data.getFullYear() : new Date().getFullYear();
      const operTail = (String(transId).split('_').pop() || '').replace(/\D/g, '').slice(-6);
      talony.forEach(t => { t.operTail = operTail; t.year = year; });

      const result = await exportQualityCerts({ talony });
      send(res, 200, {
        relativePath: result.relativePath,
        fileName: result.fileName,
        total: talony.length,
        warnings,
        talony: talony.map(t => ({
          n: t.n, zak: String(t.zak), chertezh: t.chertezh, kolvo: t.kolvo, ceh: t.ceh
        }))
      });
    } catch (e) {
      console.error('[transportOperRoutes.POST_QUALITY_CERTS] Error:', e.message);
      send(res, 400, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T57: POST_TARN_APPLY — «Применить и закрыть» модального диалога
  // «Расчёт тарных мест». Сохраняет в транзакции:
  //   1) transport_oper.tarn_mesta = JSON групп тарных мест;
  //   2) ПРОИЗВОДНЫЕ общие поля операции (в UI их больше нет):
  //      tarn_places = Σ мест, brutto_ves_kg = Σ вес, габариты = макс,
  //      объём = Σ (Д×Ш×В×кол-во), штабелируемость = «да» если есть
  //      штабелируемые места (нужно для строки 6 СЗ и совместимости);
  //   3) параметры позиций: tip_gruza / prutok_diametr / tara_* / ukladka /
  //      kolvo_zagotovok (авто-расчёт листов/прутков — пишется в «Заготовки»);
  //   4) параметры раскроя ПЛАНА (list_dlina/list_shirina/list_tolshina/
  //      prutok_dlina) — общие для рейсов, обновляются по id_plana.
  // Без id_transporta (режим создания) — только план-параметры; остальное
  // уйдёт с POST операции (pending позиции + tarn_mesta).
  // ========================================================================
  async POST_TARN_APPLY(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      const positions = Array.isArray(d.positions) ? d.positions : [];
      const tm = d.tarn_mesta;
      let tmJson = '';
      if (Array.isArray(tm)) tmJson = JSON.stringify(tm);
      else if (typeof tm === 'string' && tm.trim().startsWith('[')) tmJson = tm.trim();

      await db.run('BEGIN TRANSACTION');
      try {
        // --- 1+2: операция (если сохранена)
        if (transId) {
          const oper = await db.get('SELECT id FROM transport_oper WHERE id = ?', [transId]);
          if (!oper) throw new Error('Операция не найдена');
          const derived = tarnMestaDerived(tmJson || []);
          await db.run(
            `UPDATE transport_oper SET tarn_mesta = ?, gruz_name = ?,
              tarn_places = ?, brutto_ves_kg = ?, dlina_m = ?, shirina_m = ?,
              vysota_m = ?, obem_m3 = ?, shtabil_gryz = ?, vid_gruza = ?
             WHERE id = ?`,
            [
              tmJson,
              String(d.gruz_name == null ? '' : d.gruz_name),
              derived ? derived.tarn_places : '',
              derived ? derived.brutto_ves_kg : '',
              derived ? derived.dlina_m : '',
              derived ? derived.shirina_m : '',
              derived ? derived.vysota_m : '',
              derived ? derived.obem_m3 : '',
              derived ? derived.shtabil_gryz : '',
              derived ? derived.vid_gruza : '',
              transId
            ]);
        }

        // --- 3+4: позиции
        for (const pos of positions) {
          const gpId = String(pos.id || '').trim();
          const planPozId = String(pos.id_plana || '').trim();
          // 4) план-параметры раскроя (лист/пруток) — общие для рейсов
          const planParams = {};
          ['list_dlina', 'list_shirina', 'list_tolshina', 'prutok_dlina'].forEach(k => {
            if (pos[k] !== undefined && pos[k] !== null) planParams[k] = String(pos[k]).trim();
          });
          const planKeys = Object.keys(planParams);
          if (planPozId && planKeys.length) {
            await db.run(
              `UPDATE plan SET ${planKeys.map(k => `${k} = ?`).join(', ')}
                WHERE id = (SELECT id_plana FROM plan_perevozok WHERE id = ?)`,
              [...planKeys.map(k => planParams[k]), planPozId]);
          }
          // 3) параметры грузовой позиции
          if (gpId && transId) {
            const exists = await db.get('SELECT id FROM gryz_poz WHERE id = ?', [gpId]);
            if (exists) {
              await db.run(
                `UPDATE gryz_poz SET tip_gruza = ?, prutok_diametr = ?,
                   tara_dlina = ?, tara_shirina = ?, tara_vysota = ?,
                   ukladka = ?, kolvo_zagotovok = ?, marka_materiala = ?
                 WHERE id = ?`,
                [
                  String(pos.tip_gruza || '').trim(),
                  String(pos.prutok_diametr == null ? '' : pos.prutok_diametr).trim(),
                  String(pos.tara_dlina == null ? '' : pos.tara_dlina).trim(),
                  String(pos.tara_shirina == null ? '' : pos.tara_shirina).trim(),
                  String(pos.tara_vysota == null ? '' : pos.tara_vysota).trim(),
                  String(pos.ukladka || '').trim(),
                  String(pos.kolvo_zagotovok == null ? '' : pos.kolvo_zagotovok).trim(),
                  String(pos.marka_materiala == null ? '' : pos.marka_materiala).trim(),
                  gpId
                ]);
            }
          }
        }

        await db.run('COMMIT');

        // --- WS: обновить списки операций/позиций/плана у всех клиентов
        const deps = new Set([
          ...getDependencies('transportOps.list'),
          ...getDependencies('transportOps.positions'),
          ...getDependencies('transportOps.available')
        ]);
        if (transId) wsManager.notifyWithDependencies(deps, 'update', transId);

        send(res, 200, {
          ok: true,
          tarn_mesta: tmJson,
          message: transId ? 'Тарные места сохранены' : 'Параметры позиций сохранены'
        });
      } catch (innerErr) {
        await db.run('ROLLBACK');
        send(res, 500, { error: `Ошибка сохранения тарных мест: ${innerErr.message}` });
      }
    } catch (e) {
      console.error('[transportOperRoutes.POST_TARN_APPLY] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // GET_ZATRAT_LISTS — справочники блока «Затраты» (ШПЗ/СБ пары, переделы,
  // цехи cex_zatrat). ЕДИНЫЙ источник для селектов вкладки «Параметры».
  // ========================================================================
  async GET_ZATRAT_LISTS(req, res) {
    try {
      const rows = await db.all('SELECT ceh, peredel, nazvanie FROM cex_zatrat ORDER BY ceh');
      const peredel = [];
      for (const r of rows) {
        const v = String(r.peredel || '').trim();
        if (v && !peredel.includes(v)) peredel.push(v);
      }
      send(res, 200, {
        shpz_sb: SHPZ_SB_LIST,
        peredel: peredel,
        ceh: rows.map(r => ({ ceh: r.ceh, peredel: r.peredel, nazvanie: r.nazvanie }))
      });
    } catch (e) {
      console.error('[GET_ZATRAT_LISTS] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 199] GET_PTO_ZAKAZY — СОСТОЯНИЕ ЗАКАЗОВ ПТО (SIPORA zr34n).
  // Единый источник для ОБОИХ мест страницы «Редактор транспортных операций»:
  //   1) вкладка «Детали груза» — колонка «Заказы ПТО» рядом с ШПЗ;
  //   2) вкладка «Параметры перевозки», блок «Затраты» — перечень заказов,
  //      подходящих под выбранные toShPZ/toPeredel.
  // Состояние заказа — как на странице «Оплата работ» (экспорт в 1С):
  // запрос «получение данных по заказу» (helpers/siporaZakaz.js),
  // cell[22]. ✅ [ПОСТАВКА 240] ОТКРЫТЫЙ заказ — состояние «2» ИЛИ «0»
  // (условие заказчика: открытые заказы ещё равны 0); всё остальное
  // (в т.ч. «закрыт») — не открыт.
  // GET /api/transport-oper/pto-zakazy?zaks=<заказ;заказ...>[&dates=д;д...]
  //   → { list: [{ zak, data_zak, sostoyanie, open }] }
  // Ответ ПОСЛЕДОВАТЕЛЬНЫЙ (запросы к порталу не параллелятся осознанно —
  // как в экспорте 1С); уникальные заказы — по одному запросу.
  // ========================================================================
  async GET_PTO_ZAKAZY(req, res, url) {
    try {
      const zaks = String(url.searchParams.get('zaks') || '')
        .split(';').map(s => s.trim()).filter(Boolean);
      // даты заказов плана (plan.data_zak, [ПОСТАВКА 051]): 'д1;д2' —
      // ПАРАЛЛЕЛЬНО заказам (';'-раздельные форматы совпадают)
      const dates = String(url.searchParams.get('dates') || '')
        .split(';').map(s => s.trim());
      if (!zaks.length) return send(res, 200, { list: [] });

      const cfg = loadEdoConfig();
      const seen = new Set();      // дедуп заказов (несколько позиций → один запрос)
      const list = [];
      for (let i = 0; i < zaks.length; i++) {
        const zak = zaks[i];
        if (seen.has(zak)) continue;
        seen.add(zak);
        const dataZak = dates[i] || '';
        const zd = await siporaZakaz.getZakazData(cfg, zak, dataZak);
        // ✅ [ПОСТАВКА 240] cell[22] «2» ИЛИ «0» = открыт (открытые заказы
        // ещё равны 0 — условие заказчика; как проверка «заказ не имеет
        // статус открытого» на «Оплате работ», где условие зеркально !==)
        const SOST_OPEN = ['2', '0'];
        const sost = String(zd.sostoyanie).trim();
        list.push({
          zak,
          data_zak: dataZak,
          sostoyanie: zd.found ? String(zd.sostoyanie || '') : '',
          open: !!(zd.found && SOST_OPEN.includes(sost)),
          error: zd.error || ''
        });
      }
      send(res, 200, { list });
    } catch (e) {
      console.error('[GET_PTO_ZAKAZY] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // POST_AUTO_FILL — автозаполнение из позиций
  // ========================================================================
  async POST_AUTO_FILL(req, res) {
    try {
      const d = await parseBody(req);
      if (!d.positions || d.positions.length === 0) {
        return send(res, 400, { error: 'Нет позиций для расчёта' });
      }

      // ✅ АЛГОРИТМ VBA GetTransportSummary (modSHPZ_Peredel):
      // тип веса — по типу перевозки ПЕРВОЙ строки («Отправка заготовки» ->
      // вес заготовки, иначе вес детали); доминирующие ШПЗ/Передел/Цех —
      // по суммарной массе; общие масса и объём по всем позициям.
      const positions = d.positions;
      const weightType = String(positions[0].tip_perevozki || '').trim() === 'Отправка заготовки' ? 'zag' : 'det';
      const qtyOf = p => safeNumRu(p.kolvo_no_br) + safeNumRu(p.kolvo_yes_br);
      // ✅ T64 (баг 1): ШПЗ pending-позиций режима создания приходит в
      // поле shpz ('с'/'о'), у позиций редактирования — по заказу ПТО
      // (zak_pto). Принимаем ОБА источника — раньше только zak_pto,
      // и в режиме создания было «ШПЗ не определен».
      const shzOf = p => {
        const s = String(p.shpz == null ? '' : p.shpz).trim();
        return (s === 'с' || s === 'о') ? s : zakToShz(p.zak_pto);
      };
      // ✅ T64 (баг 1): масса — по единичному весу; если его нет
      // (pending старых сборок), берём уже посчитанный суммарный
      // вес ves_det_tot/ves_zag_tot (= единичный × кол-во).
      const massOf = p => {
        const unit = safeNumRu(weightType === 'det' ? p.ves_det : p.ves_zag);
        if (unit > 0) return unit * qtyOf(p);
        return safeNumRu(weightType === 'det' ? p.ves_det_tot : p.ves_zag_tot);
      };
      const volOf = p => round3(round3((safeNumRu(p.dlina) * safeNumRu(p.shirina) * safeNumRu(p.vysota)) / 1000000000) * qtyOf(p));

      let totalMass = 0;
      let totalVolume = 0;
      const shzMass = {};
      for (const p of positions) {
        totalMass += massOf(p);
        totalVolume += volOf(p);
        const shz = shzOf(p);   // ✅ T64: + shpz pending-позиций
        if (shz && shz !== 'ошибка') shzMass[shz] = (shzMass[shz] || 0) + massOf(p);
      }

      const argmax = dict => {
        let best = '', bestV = -1;
        for (const k of Object.keys(dict)) {
          if (dict[k] > bestV) { bestV = dict[k]; best = k; }
        }
        return best;
      };

      const dominantShz = argmax(shzMass);
      let dominantPeredel = '';
      let dominantCex = '';
      let noData = false;
      if (!dominantShz) {
        // VBA: если ни у одной позиции нет ШПЗ — результат пустой, суммы нулевые
        totalMass = 0;
        totalVolume = 0;
        noData = true;
      } else {
        const peredelMass = {};
        const cexMass = {};
        for (const p of positions) {
          if (shzOf(p) !== dominantShz) continue;   // ✅ T64
          const m = massOf(p);
          const per = String(p.peredel_poz || '').trim();
          const cex = String(p.ceh_izg || '').trim();
          if (per) peredelMass[per] = (peredelMass[per] || 0) + m;
          if (cex) cexMass[cex] = (cexMass[cex] || 0) + m;
        }
        dominantPeredel = argmax(peredelMass);
        dominantCex = argmax(cexMass);   // КОД цеха (ceh), не id!
      }

      const shpzName = SHPZ_NAME[dominantShz] || '';
      const sbPair = SHPZ_SB_LIST.find(x => x.shpz === shpzName);
      const sb = sbPair ? sbPair.sb : '';
      // VBA: zatrataPrisvoenie = ШПЗ ; Передел ; СБ
      const zatrata = [shpzName, dominantPeredel, sb].map(x => String(x || '').trim()).join(';');

      // VBA GetUniqueFromThirdColumn: уникальные НАИМЕНОВАНИЯ позиций
      const uniqueNaim = [];
      for (const p of positions) {
        const v = String(p.osn_naimenovanie || '').trim();
        if (v && !uniqueNaim.includes(v)) uniqueNaim.push(v);
      }

      send(res, 200, {
        no_data: noData,
        ves_type: weightType === 'zag' ? 'Заготовка' : 'Деталь',
        // ✅ T64 (баг 4): «Детали на деревянной таре» — как в VBA
        // CalculatePalletCountByOrder (комментарий в шапке файла),
        // а не «Детали на поддонах»
        gruz_name: `Детали на деревянной таре: ${uniqueNaim.join('; ')}`,
        shpz: shpzName,
        peredel: dominantPeredel,
        sb: sb,
        zatrata_prisvoenie: zatrata,
        cex_izgot: dominantCex,
        brutto_ves_kg: totalMass.toFixed(2),
        obem_m3: totalVolume.toFixed(3),
        nomer_reisa: 'FLEX',
        opasnost_class: 'нет',
        shtabil_gryz: 'нет',
        temp_rezhim: 'нет',
        platelshchik: 'АВТОВАЗ',
        tn_oformlenie: 'ТН оформляет Экспедитор/Перевозчик',
        transport_tip: 'Тентованный',
        zagruzka_sposob: 'Задняя/Боковая',
        kommentariy: (String(d.napravlenie || '').trim() === 'Входящая')
          ? 'Наличие перетяжки для креплений ТМЦ. ;Перевозчику предоставить: доверенность,ТН. '
          : 'Наличие перетяжки для креплений ТМЦ. ;Перевозчику предоставить: ТН. '
      });
    } catch (e) {
      console.error('[POST_AUTO_FILL] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // POST_POZ — добавление позиции + notifyWithDependencies
  // ========================================================================
  async POST_POZ(req, res) {
    try {
      const d = await parseBody(req);
      if (!d.id_transporta || !d.id_plana) {
        return send(res, 400, { error: 'id_transporta и id_plana обязательны' });
      }

      const oper = await db.get('SELECT id, napravlenie FROM transport_oper WHERE id = ?', [d.id_transporta]);
      if (!oper) return send(res, 404, { error: 'Операция не найдена' });

      // ✅ ИСПРАВЛЕНО: проверяем FK в plan_perevozok
      const planPerevozokCheck = await validateFk(db, 'plan_perevozok', 'id', d.id_plana, 'Позиция плана перевозок');
      if (!planPerevozokCheck.ok) return send(res, 400, { error: planPerevozokCheck.error });

      // ✅ НОВЫЙ АЛГОРИТМ: заявка — на активном шаге позиции, с КП, в пределах остатка
      // [ПОСТАВКА 055] остаток считаем по ВСЕМ партиям заявки, ВКЛЮЧАЯ
      // партии рейса-получателя: добавляемая партия — НОВАЯ (существующие
      // не пересоздаются, как при сохранении операции PUT), и исключение
      // рейса из расчёта позволяло задвоить объём заявки в одном рейсе —
      // у СТОЙКИ 85104107014031 добавлялись 2 шт. по заявке, весь объём
      // которой уже привезён браком (остаток 0)
      const errPoz = await checkPlanPozForTrip(
        db, d.id_plana,
        parseFloat(d.kolvo_no_br) || 0, parseFloat(d.kolvo_yes_br) || 0,
        '', oper.napravlenie
      );
      if (errPoz) return send(res, 400, { error: errPoz });

      const pozId = generateId('GP');
      // T56-b: марка-факт — из запроса, иначе конструкторская из оснастки
      const markaFact = pozMarkaFact(d.marka_materiala, await osnMarkaForPlan(db, d.id_plana));
      await db.run(`
        INSERT INTO gryz_poz (id, id_transporta, id_plana, kolvo_no_br, kolvo_yes_br, primechanie, kolvo_zagotovok, marka_materiala)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        pozId, d.id_transporta, d.id_plana,
        parseFloat(d.kolvo_no_br) || 0,
        parseFloat(d.kolvo_yes_br) || 0,
        d.primechanie || '',
        String(d.kolvo_zagotovok || '').trim(), // T24B: кол-во заготовок грузовой позиции ('' = авто)
        markaFact // T56-b: марка материала (факт)
      ]);

      // ✅ СТРОКИ ФАКТА: операции шага заявки -> fakt_marshruta ('ожидание')
      await createFaktForPoz(db, pozId, d.id_plana);

      // ✅ ИСПОЛЬЗУЕМ notifyWithDependencies
      const deps = new Set([
        ...getDependencies('transportOps.positions'),
        ...getDependencies('transportOps.available')
      ]);
      wsManager.notifyWithDependencies(deps, 'add', pozId);

      send(res, 201, { id: pozId });
    } catch (e) {
      console.error('[POST_POZ] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // DELETE_POZ — удаление позиции + notifyWithDependencies
  // ========================================================================
  async DELETE_POZ(req, res, url) {
    try {
      const pozId = url.pathname.split('/')[4];
      if (!pozId) return send(res, 400, { error: 'ID позиции не указан' });

      const poz = await db.get('SELECT id_transporta FROM gryz_poz WHERE id = ?', [pozId]);
      if (!poz) return send(res, 404, { error: 'Позиция не найдена' });

      await db.run('DELETE FROM gryz_poz WHERE id = ?', [pozId]);

      // ✅ ИСПОЛЬЗУЕМ notifyWithDependencies
      const deps = new Set([
        ...getDependencies('transportOps.positions'),
        ...getDependencies('transportOps.available')
      ]);
      wsManager.notifyWithDependencies(deps, 'delete', pozId);

      send(res, 200, { ok: true });
    } catch (e) {
      console.error('[DELETE_POZ] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T37-B: POST_CREATE_SZ — «Создать СЗ в системе» (кнопка btnCreateDokSB
  // вкладки «Документы»). ПОЛНЫЙ ПОРТ VBA CommandButton12_Click
  // (frmTransportOper): «система» = ЭДО АВТОВАЗа на tportal.vaz.ru.
  // Алгоритм 1:1 как в VBA (изменён только транспорт: WinHttp -> Node):
  //   1) guard-и VBA: операция не выбрана; «Письмо уже было создано»
  //      (transOp.szTransportID <> "");
  //   2) krat_sod = "Срочная заявка на " & sDate & sSender & " - " & sReceiver
  //      (sSender/sReceiver по opbSender: Исходящая = АО "АВТОВАЗ" отправляет);
  //   3) POST /kisp/Create_doc_on_template.aspx (win1251, Basic-аутент.) ->
  //      kod = Split(Split(response, "d_kod=")(1), "'")(0);
  //   4) KartEdit: GET /kisp/KartEdit.aspx?d_kod -> карточка заполняется из
  //      HTML-полей, SetDefaults (подписант «Ломакин А.Н.» код 4663,
  //      O_OTV_ISP «Начальник отдела», PRIVACY D), POST
  //      /kisp/ajax/DocumentSave.aspx (ответ должен содержать "Error":null);
  //   5) D_NOM/DATE_DOC карточки -> поля операции (VBA: txtSzTransportNomer /
  //      txtSzTransportData);
  //   6) SaveZavkaOtgryz -> SaveShipmentFile: файл из шаблона «Заявка на
  //      отгрузку.XLSX», лист «Заявка NEW!»: B6:Z6 = DataArray1(1..25),
  //      AG6:BD6 = DataArray2(32..55) (элемент 56 «+», как и в VBA, НЕ
  //      вставляется); DataArray2(53) = номер & " от " & дата; имя файла
  //      «Заявка на отгрузку (S-R от D).xlsx»; папка «отгрузка» =
  //      public/uploads/sz/ (веб-аналог <база>\отгрузка\);
  //   7) TestUploadProduction -> POST /kisp/filesave.aspx?doc_id=<kod>
  //      (multipart/form-data, поле files, имя файла в windows-1251);
  //      неудача загрузки НЕ прерывает цепочку (в VBA — MsgBox «Ошибка при
  //      загрузке файла», затем всё равно UpdateIDTrOp);
  //   8) UpdateIDTrOp: sz_transport_id = kod (d_kod, для перехода в ИДО
  //      tportal.vaz.ru/kisp/main.aspx?d_kod=kod), sz_transport_nomer = D_NOM
  //      (записывается в шаблон), sz_transport_data = DATE_DOC (в шаблон).
  // Учётные данные портала: config/edo.json (в VBA — лист «настройки» E4/E5).
  // Таблица dok_sz из ошибочной T37 НЕ используется — служебная записка
  // живёт в ЭДО АВТОВАЗа, в БД только три поля transport_oper.
  // ========================================================================
  async POST_CREATE_SZ(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get('SELECT * FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });
      // ✅ [ПОСТАВКА 062]: tip:'oborud' — «СЗ на транс. по дост. оборуд.»:
      // тот же алгоритм, но guard/запись — в колонки sz_oborud_* и
      // НАПРАВЛЕНИЕ МЕНЯЕТСЯ МЕСТАМИ (см. isSending ниже). Ответ по-прежнему
      // возвращает sz_transport_* ключи (клиент кладёт их в свои поля).
      const isOborud = String(d.tip || '').trim() === 'oborud';
      const curSzId = isOborud ? oper.sz_oborud_id : oper.sz_transport_id;
      // VBA: If transOp.szTransportID <> "" Then «Письмо уже было создано»
      if (String(curSzId || '').trim() !== '') {
        return send(res, 400, { error: isOborud
          ? 'СЗ на транс. по дост. оборуд. уже была создана'
          : 'Письмо уже было создано' });
      }

      // --- Учётные данные портала (VBA: лист «настройки», E4/E5) ---
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      const edoOpts = { cfg, rejectUnauthorized: cfg.reject_unauthorized };

      // --- VBA: даты в форме — текст ДД.ММ.ГГГГ; в веб-БД — ISO ---
      const toRuDate = (v) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
        return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
      };
      // ✅ T37-C: дата портала ВАЗ — ДД.ММ.ГГГГ (возможен хвост времени —
      // берём дату в начале строки); уже-ISO yyyy-mm-dd проходит как есть
      const toIsoDate = (v) => {
        const s = String(v || '').trim();
        const ru = /(\d{2})\.(\d{2})\.(\d{4})/.exec(s);
        if (ru) return `${ru[3]}-${ru[2]}-${ru[1]}`;
        const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
        return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : '';
      };
      // ✅ T47: русский Excel — десятичный разделитель ЗАПЯТАЯ (как в VBA,
      // где габариты/вес приходили из текстовых полей формы с запятой).
      // В БД числа хранятся с ТОЧКОЙ — в шаблон «Заявка на отгрузку»
      // отдаём текст с запятой; формулы шаблона (объём AM) и русский
      // Excel интерпретируют такой текст как число корректно.
      const toRuNumber = (v) => {
        const s = String(v == null ? '' : v).trim();
        if (s === '') return '';
        // только «настоящие» числа (10 / 10.5 / 10,5) — остальное как есть
        return /^\d+([.,]\d+)?$/.test(s) ? s.replace('.', ',') : s;
      };

      // --- Фирмы/контакты (VBA: cbFioOtvets из контактов кода 1F964,
      //     tfSupplier* из фирмы поставщика, ShowContactFioOtvets) ---
      const firma = oper.id_firma
        ? await db.get('SELECT id_firmy, kod, naimenovanie, inn, ur_adres FROM firmy WHERE id_firmy = ?', [oper.id_firma])
        : null;
      const ptoFirma = await db.get(`SELECT id_firmy FROM firmy WHERE TRIM(kod) = '1F964' LIMIT 1`);
      const ptoId = ptoFirma ? ptoFirma.id_firmy : '';
      // В VBA комбобоксы контактов хранили ФИО; в веб-версии transport_oper
      // хранит id_kont — резолвим ФИО/телефон по справочнику.
      const kontInfo = async (idFirma, idKont) => {
        if (!idFirma || !idKont) return { fio: '', tel: 'нет данных' };
        const k = await db.get('SELECT fio, tel FROM kont WHERE id_kont = ?', [idKont]);
        if (!k) return { fio: '', tel: 'нет данных' };
        return { fio: k.fio || '', tel: (k.tel && String(k.tel).trim() !== '') ? k.tel : 'нет данных' };
      };
      const otvPTO    = await kontInfo(ptoId, oper.otv_pto_fio);       // cbFioOtvets / tfOtvetstTel
      const otvPogPTO = await kontInfo(ptoId, oper.otv_pog_pto_fio);   // cbFioOtvetsPog / tfOtvetstPogTel
      const otvFirm   = await kontInfo(oper.id_firma, oper.otv_pog_firm_fio); // cbContact / tfContactPhone

      // --- Направление (VBA opbSender: Исходящая = «МЫ ОТПРАВЛЯЕМ») ---
      // ✅ [ПОСТАВКА 062]: tip:'oborud' — НАПРАВЛЕНИЕ МЕНЯЕТСЯ МЕСТАМИ:
      // операция «ПТО отправитель» (Исходящая) отрабатывает КАК БУДТО
      // «ПТО получатель» (Входящая) — заказчик ПТО (вкладка «Заказчик»)
      // = получатель, фирма вкладки «Получатель/Отправитель» = отправитель
      // (sSender/sReceiver и блоки Грузоотправитель/Грузополучатель файла
      // заявки меняются местами). Инверсия XOR: Исходящая+oborud → Входящая,
      // Входящая+oborud → Исходящая (симметрично).
      const isSending = (String(oper.napravlenie || '').trim() === 'Исходящая') !== isOborud;
      const AVTOVAZ = {
        code: '1F964',
        name: 'АО "АВТОВАЗ"',
        inn: '6320002223',
        addr: 'Россия, Самарская область, Тольятти, Южное шоссе, 36'
      };
      const sSender = isSending ? AVTOVAZ.name : (firma ? (firma.naimenovanie || '') : '');
      const sReceiver = isSending ? (firma ? (firma.naimenovanie || '') : '') : AVTOVAZ.name;
      const sDate = toRuDate(oper.otgruzka_data);
      // VBA CommandButton12: krat_sod = "Срочная заявка на " & sDate & sSender & " - " & sReceiver
      // (пример результата из комментария VBA: «Срочная заявка на 04.06.2026 НЬЮВЭЛД - ПТО»)
      const kratSod =
        // ✅ T52: тема — из настроек (config/edo.json → tema.sz_transport)
        // с подстановками {дата}/{отправитель}/{получатель}; пример VBA:
        // «Срочная заявка на 04.06.2026 НЬЮВЭЛД - ПТО»
        edo.applyTema(
          (cfg.tema && cfg.tema.sz_transport) || 'Срочная заявка на {дата} {отправитель} - {получатель}',
          { 'дата': sDate, 'отправитель': sSender, 'получатель': sReceiver });

      // --- ШАГ 3 (VBA): POST Create_doc_on_template.aspx -> kod = d_kod ---
      // ✅ T51: идентификатор шаблона — из настроек (config/edo.json →
      // shablon.sz_transport; дефолт — прежний захардкоженный 65555751)
      const SZ_TRANSPORT_TEMPLATE_ID = String(
        cfg.shablon && cfg.shablon.sz_transport ? cfg.shablon.sz_transport : '65555751');
      const postData = 'krat_sod=' + edo.urlEncodeWin1251(kratSod) +
        '&rd=1&data_doc=&DELO=1F010-00&privacy=D&d_kod=' + SZ_TRANSPORT_TEMPLATE_ID + '&d_type=V01&ch_txt=1&ch_otl=1&ch_rez=0&ch_ree=1&ch_mrsh=1';
      const response = await edo.sendPostRequest(cfg.username, cfg.password, cfg.url + '/kisp/Create_doc_on_template.aspx', postData, edoOpts);
      // VBA: kod = Split(Split(response, "d_kod=")(1), "'")(0)
      let kod;
      try { kod = edo.parseDkodFromResponse(response); }
      catch (e) {
        return send(res, 502, { error: 'Создание документа в ЭДО не удалось: ' + e.message });
      }

      // --- ШАГ 4 (VBA): KartEdit — карточка документа, подписант Ломакин ---
      const card = edo.createCardParams();
      try { await edo.kartEdit(cfg.username, cfg.password, kod, card, edoOpts); }
      catch (e) {
        return send(res, 502, { error: 'Ошибка сохранения карточки ЭДО: ' + e.message });
      }
      // VBA: txtSzTransportNomer.text = card("D_NOM"); txtSzTransportData.text = card("DATE_DOC")
      const szNomer = String(card.D_NOM == null ? '' : card.D_NOM).trim();
      const szDataRaw = String(card.DATE_DOC == null ? '' : card.DATE_DOC).trim(); // как вернул портал — уходит в шаблон (VBA)
      const szDataIso = toIsoDate(szDataRaw) || szDataRaw;                          // для поля даты вкладки (веб-БД — ISO)

      // --- DataArray1 (B6:Z6) — VBA SaveZavkaOtgryz ---
      const a1 = new Array(26).fill('');
      a1[1] = 'ПТО';
      a1[2] = otvPTO.fio;
      a1[3] = otvPTO.tel;
      if (isSending) {
        // МЫ ОТПРАВЛЯЕМ (АВТОВАЗ — Грузоотправитель)
        a1[4] = AVTOVAZ.code; a1[5] = AVTOVAZ.name; a1[6] = AVTOVAZ.inn;
        a1[7] = AVTOVAZ.addr; a1[8] = AVTOVAZ.addr;
        a1[9] = otvPogPTO.fio; a1[10] = otvPogPTO.tel;
        // Данные клиента в блок Грузополучателя
        a1[15] = firma ? (firma.kod || '') : '';
        a1[16] = firma ? (firma.naimenovanie || '') : '';
        a1[17] = firma ? (firma.inn || '') : '';
        a1[18] = firma ? (firma.ur_adres || '') : '';
        a1[19] = String(oper.adres_pog_firm || '');
        a1[20] = otvFirm.fio;
        a1[21] = otvFirm.tel;
      } else {
        // МЫ ПОЛУЧАЕМ (АВТОВАЗ — Грузополучатель)
        a1[15] = AVTOVAZ.code; a1[16] = AVTOVAZ.name; a1[17] = AVTOVAZ.inn;
        a1[18] = AVTOVAZ.addr; a1[19] = AVTOVAZ.addr;
        a1[20] = otvPogPTO.fio; a1[21] = otvPogPTO.tel;
        // Данные клиента в блок Грузоотправителя
        a1[4] = firma ? (firma.kod || '') : '';
        a1[5] = firma ? (firma.naimenovanie || '') : '';
        a1[6] = firma ? (firma.inn || '') : '';
        a1[7] = firma ? (firma.ur_adres || '') : '';
        a1[8] = String(oper.adres_pog_firm || '');
        a1[9] = otvFirm.fio;
        a1[10] = otvFirm.tel;
      }
      // 11-14, 22-25 остаются пустыми (как в VBA)

      // --- DataArray2 (AG6:BD6) — VBA SaveZavkaOtgryz ---
      const a2 = {};
      a2[32] = String(oper.gruz_name || '');
      a2[33] = String(oper.opasnost_class || '');
      // ✅ T47: запятая вместо точки (русский Excel)
      a2[34] = toRuNumber(oper.tarn_places);
      a2[35] = toRuNumber(oper.dlina_m);
      a2[36] = toRuNumber(oper.shirina_m);
      a2[37] = toRuNumber(oper.vysota_m);
      // ✅ T37-D: объём в колонку AM НЕ пишем — в шаблоне там формула,
      // Excel посчитает объём сам (ячейка AM6 шаблона не трогается)
      a2[39] = String(oper.shtabil_gryz || '');
      a2[40] = toRuNumber(oper.brutto_ves_kg); // ✅ T47: запятая
      a2[41] = sDate;
      a2[42] = String(oper.otgruzka_vremya || '');
      a2[43] = toRuDate(oper.pribytie_data);
      a2[44] = String(oper.pribytie_vremya || '');
      a2[45] = String(oper.nomer_reisa || '');
      a2[46] = String(oper.transport_tip || '');
      a2[47] = String(oper.zagruzka_sposob || '');
      a2[48] = String(oper.temp_rezhim || '');
      a2[49] = String(oper.tn_oformlenie || '');
      a2[50] = String(oper.kommentariy || '');
      a2[51] = String(oper.platelshchik || '');
      // VBA: cbShPZ.Value & "; " & cbPeredel.Value & "; " & cbSB.Value
      // (в БД zatrata_prisvoenie = "ШПЗ;Передел;СБ")
      a2[52] = String(oper.zatrata_prisvoenie || '').split(';').map(x => x.trim()).join('; ');
      // VBA: DataArray2(53) = txtSzTransportNomer.text & " от " & txtSzTransportData.text
      // (номер и дата — из карточки ЭДО, шаг 4-5)
      a2[53] = `${szNomer} от ${szDataRaw}`;
      a2[54] = '';
      a2[55] = '';
      // a2[56] = '+' — как и в VBA НЕ вставляется (Resize(1, 24) из AG6)

      // --- ШАГ 6 (VBA): SaveZavkaOtgryz -> SaveShipmentFile ---
      // (имя файла — VBA: sSender=DataArray1(5), sReceiver=DataArray1(16),
      //  sDate=DataArray2(41); кавычки удалены, «/» -> «-»)
      const templatePath = path.join(__dirname, '..', '..', 'templates', 'Заявка на отгрузку.XLSX');
      const outDir = path.join(__dirname, '..', '..', 'public', 'uploads', 'sz');
      // ✅ T57-f: СЗ на транспорт — СТРОКА НА КАЖДЫЙ ТИП ТАРНОГО МЕСТА,
      // «просто следующая строка»: ПЕРВЫЙ тип — строка 6 (через DataArray2,
      // как в VBA: AI=кол-во, AJ/AK/AL=длина/ширина/высота, AN=штабелируемость,
      // AO=вес), каждый СЛЕДУЮЩИЙ тип — следующая строка 7, 8, 9…, пока не
      // кончатся типы (в шаблоне строки 7..32 скрыты — раскрываются, примеры
      // очищаются, пишутся данные). Объём каждой строки считает ФОРМУЛА
      // шаблона AM (Д×Ш×В×места) — общий объём в AM6 НЕ пишется (T37-D).
      // Пустой tarn_mesta — прежнее поведение 1:1 (одна строка).
      const tarnRows = [];
      let hasTarn = false;
      try {
        const tmArr = JSON.parse(oper.tarn_mesta || '[]');
        if (Array.isArray(tmArr) && tmArr.length) {
          hasTarn = true;
          // ✅ T57-e: ДОЗАПОЛНЕНИЕ групп с пустыми габаритом/весом по составу
          // позиций (габарит = МАКС по позициям места, вес = Σ деталей) —
          // строка СЗ каждого типа тарного места должна быть полной.
          try {
            const pozRows = await db.all(`
              SELECT gz.id, gz.tip_gruza,
                     COALESCE(gz.kolvo_no_br, 0) AS kolvo_no_br,
                     COALESCE(gz.kolvo_yes_br, 0) AS kolvo_yes_br,
                     gz.tara_dlina, gz.tara_shirina, gz.tara_vysota, gz.prutok_diametr,
                     p.list_dlina, p.list_shirina, p.list_tolshina, p.prutok_dlina,
                     os.dlina, os.shirina, os.vysota, os.ves_zag
              FROM gryz_poz gz
              LEFT JOIN plan_perevozok pp ON gz.id_plana = pp.id
              LEFT JOIN plan p ON pp.id_plana = p.id
              LEFT JOIN osnastka os ON p.id_osnastka = os.id
              WHERE gz.id_transporta = ?`, [transId]);
            tarnCalc.fillTarnGroups(tmArr, pozRows);
          } catch (fillErr) {
            console.error('[POST_CREATE_SZ] tarn fill:', fillErr.message);
          }
          // ✅ T57-f: раскладка «строка 6 = первый тип, далее 7, 8, 9…»
          const szMap = tarnCalc.szRows(tmArr, oper, toRuNumber, a1, a2);
          Object.keys(szMap.a2Updates).forEach(k => { a2[k] = szMap.a2Updates[k]; });
          szMap.tarnRows.forEach(r => tarnRows.push(r));
        }
      } catch (tmErr) {
        console.error('[POST_CREATE_SZ] tarn_mesta parse:', tmErr.message);
      }
      let gen;
      try {
        gen = await szExcel.generateShipmentFile(a1, a2, templatePath, outDir, tarnRows);
      } catch (e) {
        return send(res, 500, { error: 'Ошибка создания файла заявки: ' + e.message });
      }

      // ✅ [ПОСТАВКА 196→198]: «СЗ на транс. по дост. оборуд.» (tip:'oborud') —
      // ТЕКСТ ПИСЬМА на портал через единый класс SzEdoCreator (шаги письма:
      // ViewShablon с ретраями T112, KOMY пусто, T53-подмена имени,
      // SaveShablon, финальный KartEdit). Документ создан выше (шаг 3),
      // поэтому класс вызывается в режиме «только письмо» (onlyLetter) —
      // Create_doc_on_template/KartEdit №1 не повторяются. Формирование
      // строки «Уважаемый Имя Отчество!» — szOborudBuildLetter (по центру,
      // как у СЗ в СБ), имя подменяется T53-механизмом из LETTER шаблона.
      // Письмо уходит ДО предпросмотра файла заявки — документ уже создан
      // (шаг 3), тело письма сохраняется сразу; ошибки НЕ прерывают
      // создание (файл заявки важнее, как при загрузке файла в VBA).
      let oborudLetterSaved = false, oborudLetterErr = '';
      if (isOborud) {
        try {
          const oborudRows = await szOborudCollectRows(db, transId);
          const gorodRow = firma ? await db.get(
            'SELECT gorod FROM firmy WHERE id_firmy = ?', [firma.id_firmy]) : null;
          // договоры позиций «на основании договора № … и оформленного
          // заказа № …» (как seg в szSbBuildLetter — несколько через
          // «, а также»); берём уникальные пары договор+заказ
          const segParts = [];
          const seen = new Set();
          for (const r of oborudRows) {
            if (!r.nom_dogovor) continue;
            const key = r.nom_dogovor + '|' + (r.zak_pto || '');
            if (seen.has(key)) continue;
            seen.add(key);
            const t = r.zak_pto
              ? `на основании договора № ${r.nom_dogovor} и заказов ПТО № ${String(r.zak_pto).split(';').map(x => x.trim()).filter(Boolean).join(', ')}`
              : `на основании договора № ${r.nom_dogovor}`;
            segParts.push(t);
          }
          const oborudLetter = szOborudBuildLetter(oborudRows, {
            firmaName: firma ? (firma.naimenovanie || '') : '',
            firmaGorod: gorodRow ? String(gorodRow.gorod || '').replace(/\s+/g, ' ').trim() : '',
            sDate: sDate,
            seg: segParts.join(' , а также ')
          });
          // подписант — как у СЗ в СБ (podpisant.sz_sb; документ создан
          // шагом 3 с этими же defaults — письмо шлёт те же значения)
          const podpOb = (cfg.podpisant && cfg.podpisant.sz_sb) || {};
          const oborudSign = {
            PODP: podpOb.PODP !== undefined ? podpOb.PODP : 'Савченко В.М.',
            PODP_KOD: podpOb.PODP_KOD !== undefined ? podpOb.PODP_KOD : '16385',
            O_OTV_ISP: podpOb.O_OTV_ISP !== undefined ? podpOb.O_OTV_ISP : 'Заместитель директора по производству'
          };
          const oborudRes = await new SzEdoCreator({
            cfg, logName: 'oborud', logTag: '[POST_CREATE_SZ]'
          }).saveLetterOnly(kod, {
            letter: oborudLetter,
            signPost: oborudSign
          });
          oborudLetterSaved = oborudRes.letterSaved;
          oborudLetterErr = oborudRes.letterErr;
        } catch (e) {
          oborudLetterErr = oborudLetterErr || e.message;
        }
        if (!oborudLetterSaved) {
          console.error('[POST_CREATE_SZ] oborud letter:', oborudLetterErr);
        }
      }

      // ✅ T59: РЕЖИМ ПРЕДПРОСМОТРА (клиент передаёт preview:true). Шаги 3-6
      // VBA выполнены (документ в ЭДО создан, файл заявки сформирован), но
      // ШАГИ 7-8 НЕ выполняются: файл НЕ грузится на портал, sz_transport_*
      // НЕ пишутся в БД. Клиенту возвращаются HTML-предпросмотр листа
      // «Заявка NEW!» и жетоны (kod/номер/дата/имя файла) — файл показывается
      // в браузере с запросом дальнейших действий, как «Отправить заказы
      // контрагентам» на странице «Заказы по договорам». Подтверждение ->
      // POST_SZ_CONFIRM (create-sz-confirm: шаги 7-8), отмена -> удаление
      // локального файла (документ в ЭДО остаётся черновиком — как при
      // неудаче загрузки в VBA/старом потоке).
      if (d.preview === true) {
        let previewHtml = null;
        try {
          // кэш формул шаблона снят, объём AM пересчитан -> честный предпросмотр
          const pvBuf = await szExcel.buildPreviewBuffer(gen.filePath);
          previewHtml = await generatePreviewHTML(pvBuf, { sheet: 'Заявка NEW!' });
        } catch (pvErr) {
          console.error('[POST_CREATE_SZ] preview:', pvErr.message);
        }
        return send(res, 200, {
          preview: true,
          id_sz: kod,                      // d_kod документа в ЭДО
          sz_transport_nomer: szNomer,     // D_NOM карточки
          sz_transport_data: szDataIso,    // ISO
          sz_transport_data_ru: toRuDate(szDataIso) || szDataRaw,
          krat_sod: kratSod,
          file_name: gen.fileName,
          file_url: '/uploads/sz/' + encodeURIComponent(gen.fileName),
          preview_html: previewHtml,
          // ✅ [ПОСТАВКА 196]: письмо «СЗ на транс. по дост. оборуд.»
          letter_saved: isOborud ? oborudLetterSaved : undefined,
          letter_error: isOborud ? (oborudLetterErr || '') : ''
        });
      }

      // --- ШАГ 7 (VBA): TestUploadProduction -> filesave.aspx?doc_id=<kod> ---
      let uploadOk = false, uploadErr = '';
      try {
        uploadOk = await edo.uploadFileToPortal(gen.filePath, kod, cfg.username, cfg.password, edoOpts);
        if (!uploadOk) uploadErr = 'Портал вернул статус, отличный от 200';
      } catch (e) {
        uploadErr = e.message;
      }

      // --- ШАГ 8 (VBA): UpdateIDTrOp — sz_transport_* (или sz_oborud_* для
      //     «СЗ на транс. по дост. оборуд.» — ✅ [ПОСТАВКА 062]) в transport_oper ---
      try {
        if (isOborud) {
          await db.run(`
            UPDATE transport_oper
            SET sz_oborud_id = ?, sz_oborud_nomer = ?, sz_oborud_data = ?
            WHERE id = ?
          `, [kod, szNomer, szDataIso, transId]);
        } else {
          await db.run(`
            UPDATE transport_oper
            SET sz_transport_id = ?, sz_transport_nomer = ?, sz_transport_data = ?
            WHERE id = ?
          `, [kod, szNomer, szDataIso, transId]);
        }
      } catch (dbErr) {
        return send(res, 500, { error: 'Ошибка при сохранении индификатора письма. ' + dbErr.message });
      }

      // WS: список операций (sz_transport_*) обновится у всех клиентов
      const deps = new Set(getDependencies('transportOps.list'));
      wsManager.notifyWithDependencies(deps, 'update', transId);

      send(res, 200, {
        ok: true,
        id_sz: kod,                      // d_kod документа в ЭДО
        sz_transport_nomer: szNomer,     // D_NOM карточки
        sz_transport_data: szDataIso,    // ISO — для input type=date
        sz_transport_data_ru: toRuDate(szDataIso) || szDataRaw,
        krat_sod: kratSod,
        file_name: gen.fileName,
        file_url: '/uploads/sz/' + encodeURIComponent(gen.fileName),
        upload_ok: uploadOk,
        upload_error: uploadErr,
        // ✅ [ПОСТАВКА 196]: письмо «СЗ на транс. по дост. оборуд.»
        letter_saved: isOborud ? oborudLetterSaved : undefined,
        letter_error: isOborud ? (oborudLetterErr || '') : ''
      });
    } catch (e) {
      console.error('[POST_CREATE_SZ] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T59: POST_SZ_CONFIRM — второй шаг «Создать СЗ в системе». После
  // предпросмотра (create-sz с preview:true — выполнены шаги 3-6 VBA:
  // документ в ЭДО создан, файл заявки сформирован, но на портал НЕ
  // загружен и в БД НЕ записан) клиент вызывает ЭТОТ эндпоинт:
  //   cancel:false -> ШАГ 7 (TestUploadProduction: файл -> портал) +
  //                   ШАГ 8 (UpdateIDTrOp: sz_transport_* в transport_oper);
  //   cancel:true  -> отмена: локальный файл заявки удаляется; документ в
  //                   ЭДО остаётся черновиком (как при неудаче загрузки),
  //                   sz_transport_* в БД НЕ пишутся — СЗ можно создать
  //                   заново (новый документ в ЭДО).
  // ========================================================================
  async POST_SZ_CONFIRM(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get('SELECT * FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });

      const outDir = path.join(__dirname, '..', '..', 'public', 'uploads', 'sz');
      // имя файла — только basename (без перехода пути)
      const reqName = String(d.file_name || '').trim();
      const safeName = path.basename(reqName);
      const filePath = safeName ? path.join(outDir, safeName) : '';

      // --- ОТМЕНА: файл заявки удалить, БД и портал не трогать ---
      if (d.cancel === true) {
        if (safeName && safeName === reqName && fs.existsSync(filePath)) {
          try { fs.unlinkSync(filePath); } catch (e) { /* уже удалён */ }
        }
        return send(res, 200, { ok: true, cancelled: true });
      }

      // guard «Письмо уже было создано» — как в POST_CREATE_SZ
      // ✅ [ПОСТАВКА 062]: tip:'oborud' — guard/запись по колонкам sz_oborud_*
      const isOborud = String(d.tip || '').trim() === 'oborud';
      const curSzId = isOborud ? oper.sz_oborud_id : oper.sz_transport_id;
      if (String(curSzId || '').trim() !== '') {
        return send(res, 400, { error: isOborud
          ? 'СЗ на транс. по дост. оборуд. уже была создана'
          : 'Письмо уже было создано' });
      }
      const kod = String(d.kod || '').trim();
      if (!kod) return send(res, 400, { error: 'Нет идентификатора документа ЭДО — создайте СЗ заново' });
      if (!safeName || safeName !== reqName) {
        return send(res, 400, { error: 'Некорректное имя файла заявки' });
      }
      if (!fs.existsSync(filePath)) {
        return send(res, 500, { error: 'Файл заявки не найден — создайте СЗ заново' });
      }
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      const edoOpts = { cfg, rejectUnauthorized: cfg.reject_unauthorized };

      // --- ШАГ 7 (VBA): TestUploadProduction -> filesave.aspx?doc_id=<kod> ---
      let uploadOk = false, uploadErr = '';
      try {
        uploadOk = await edo.uploadFileToPortal(filePath, kod, cfg.username, cfg.password, edoOpts);
        if (!uploadOk) uploadErr = 'Портал вернул статус, отличный от 200';
      } catch (e) {
        uploadErr = e.message;
      }

      // ✅ [ПОСТАВКА 196]: «СЗ на транс. по дост. оборуд.» (tip:'oborud') —
      // страховка тела письма: если при предпросмотре (POST_CREATE_SZ с
      // preview:true) письмо не сохранилось (пустая страница портала и
      // т.п.), сохраняем его ЗДЕСЬ — перед ШАГОМ 8, чтобы документ в ЭДО
      // остался с текстом письма. Ошибки НЕ прерывают подтверждение —
      // файл заявки и sz_oborud_* важнее (текст потом можно править
      // кнопкой «Ред.» — POST_SAVE_SZ_TEMPLATE по d_kod).
      let confirmLetterSaved = false, confirmLetterErr = '';
      if (isOborud) {
        try {
          const oborudRows = await szOborudCollectRows(db, transId);
          const firmaRow = oper.id_firma
            ? await db.get('SELECT naimenovanie, gorod FROM firmy WHERE id_firmy = ?', [oper.id_firma])
            : null;
          const segParts = [];
          const seen = new Set();
          for (const r of oborudRows) {
            if (!r.nom_dogovor) continue;
            const key = r.nom_dogovor + '|' + (r.zak_pto || '');
            if (seen.has(key)) continue;
            seen.add(key);
            const t = r.zak_pto
              ? `на основании договора № ${r.nom_dogovor} и заказов ПТО № ${String(r.zak_pto).split(';').map(x => x.trim()).filter(Boolean).join(', ')}`
              : `на основании договора № ${r.nom_dogovor}`;
            segParts.push(t);
          }
          const toRuDateC = (v) => {
            const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
            return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
          };
          const confirmLetter = szOborudBuildLetter(oborudRows, {
            firmaName: firmaRow ? (firmaRow.naimenovanie || '') : '',
            firmaGorod: firmaRow ? String(firmaRow.gorod || '').replace(/\s+/g, ' ').trim() : '',
            sDate: toRuDateC(oper.otgruzka_data),
            seg: segParts.join(' , а также ')
          });
          let confirmHtml = '';
          const confirmAttempts = 5;
          for (let attempt = 1; attempt <= confirmAttempts; attempt++) {
            confirmHtml = await edo.sendGetRequest(cfg.username, cfg.password,
              cfg.url + '/kisp/ViewShablon.aspx?mode=edit&d_kod=' + encodeURIComponent(kod), edoOpts);
            if (String(confirmHtml).startsWith('{"oper": ')) break;
            if (!String(confirmHtml).trim() || String(confirmHtml).indexOf('<') < 0) continue;
            const confirmPf = edo.collectShablonFormFields(confirmHtml);
            const hasField = (nm) => confirmPf.some((p) => String(p[0]).toUpperCase() === nm);
            if (confirmPf.length && hasField('FIO') && hasField('DOLGN') && hasField('KOMY')) break;
          }
          const confirmPageFields = edo.collectShablonFormFields(confirmHtml);
          if (!confirmPageFields.length) {
            confirmLetterErr = 'ViewShablon: портал вернул пустую страницу после ' + confirmAttempts + ' запросов (баг портала ВАЗ)';
          } else {
            for (const p of confirmPageFields) {
              if (String(p[0]).toUpperCase() === 'KOMY') p[1] = '';
            }
            // ✅ T53: имя-отчество адресата — из строки «Уважаемый …!» LETTER
            const confirmLetterPair = confirmPageFields.find((p) => String(p[0]).toUpperCase() === 'LETTER');
            const confirmUvazhaemyi = edo.extractGreetingName(confirmLetterPair ? confirmLetterPair[1] : '');
            const confirmLetterFinal = confirmUvazhaemyi
              ? edo.applyGreetingName(confirmLetter, confirmUvazhaemyi) : confirmLetter;
            confirmLetterSaved = await edo.saveTemplateToPortal(
              kod, confirmLetterFinal, cfg.username, cfg.password,
              Object.assign({}, edoOpts, { fields: confirmPageFields }));
            if (!confirmLetterSaved) confirmLetterErr = confirmLetterErr || 'Портал вернул статус, отличный от 200';
          }
        } catch (e) {
          confirmLetterErr = confirmLetterErr || e.message;
        }
        if (!confirmLetterSaved) {
          console.error('[POST_SZ_CONFIRM] oborud letter:', confirmLetterErr);
        }
      }

      // --- ШАГ 8 (VBA): UpdateIDTrOp — sz_transport_* (или sz_oborud_* —
      //     ✅ [ПОСТАВКА 062]) в transport_oper ---
      const szNomer = String(d.sz_nomer || '').trim();
      const szDataIso = String(d.sz_data || '').trim();
      try {
        if (isOborud) {
          await db.run(`
            UPDATE transport_oper
            SET sz_oborud_id = ?, sz_oborud_nomer = ?, sz_oborud_data = ?
            WHERE id = ?
          `, [kod, szNomer, szDataIso, transId]);
        } else {
          await db.run(`
            UPDATE transport_oper
            SET sz_transport_id = ?, sz_transport_nomer = ?, sz_transport_data = ?
            WHERE id = ?
          `, [kod, szNomer, szDataIso, transId]);
        }
      } catch (dbErr) {
        return send(res, 500, { error: 'Ошибка при сохранении индификатора письма. ' + dbErr.message });
      }

      // WS: список операций (sz_transport_*) обновится у всех клиентов
      const deps = new Set(getDependencies('transportOps.list'));
      wsManager.notifyWithDependencies(deps, 'update', transId);

      send(res, 200, {
        ok: true,
        id_sz: kod,                      // d_kod документа в ЭДО
        sz_transport_nomer: szNomer,     // D_NOM карточки
        sz_transport_data: szDataIso,    // ISO — для input type=date
        sz_transport_data_ru: String(d.sz_data_ru || '').trim(),
        krat_sod: String(d.krat_sod || '').trim(),
        file_name: safeName,
        file_url: '/uploads/sz/' + encodeURIComponent(safeName),
        upload_ok: uploadOk,
        upload_error: uploadErr,
        // ✅ [ПОСТАВКА 196]: письмо «СЗ на транс. по дост. оборуд.»
        // (страховка после предпросмотра)
        letter_saved: isOborud ? confirmLetterSaved : undefined,
        letter_error: isOborud ? (confirmLetterErr || '') : ''
      });
    } catch (e) {
      console.error('[POST_SZ_CONFIRM] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 056]: POST_CREATE_SZ_HR — «Создать СЗ в ЭДО» блока «Шаги
  // выполнения» вкладки «Документы» (направление «ПТО получатель» = Входящая,
  // модуль показывается ТОЛЬКО там). Создание СЗ аналогично btnCreateDokSB
  // (POST_CREATE_SZ), текст письма — механизмом СЗ в СБ (T39-B/T112):
  // шаблон «СЗ на О передаче на ответ. хранение» (config/edo.json →
  // shablon.sz_hr, дефолт 66036963), подписант/исполнитель —
  // podpisant.sz_hr (PODP_KOD = D_ISPOLN_KOD = 42074; ФИО/должность
  // остаются СО СТРАНИЦЫ ШАБЛОНА), тема — tema.sz_hr, режим присвоения
  // номера — sz_nomer.sz_hr ('avto' дефолт | 'otlozh').
  // Текст письма (LETTER): срок хранения с текущей даты до + 1 год и
  // перечень грузовых позиций «заказ ПТО № …, деталь … - наименование,
  // … шт., изгот. цех …». Результат: sz_hr_id (d_kod — идентификатор ЭДО),
  // sz_hr_nomer (D_NOM — номер письма), sz_hr_data (DATE_DOC, ISO) —
  // колонки transport_oper (миграция Database.js).
  // ========================================================================
  async POST_CREATE_SZ_HR(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get('SELECT * FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });
      // модуль с шагами показывается ТОЛЬКО для направления «ПТО получатель»
      if (String(oper.napravlenie || '').trim() !== 'Входящая') {
        return send(res, 400, { error: 'СЗ на передачу на ответственное хранение создаётся только для направления «ПТО получатель» (Входящая)' });
      }
      // аналог VBA «Письмо уже было создано» — свой идентификатор
      if (String(oper.sz_hr_id || '').trim() !== '') {
        return send(res, 400, { error: 'СЗ на передачу на ответственное хранение уже была создана' });
      }

      // --- Учётные данные портала (VBA: лист «настройки», E4/E5) ---
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      const edoOpts = { cfg, rejectUnauthorized: cfg.reject_unauthorized };

      const toRuDate = (v) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
        return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
      };

      // --- Фирма операции (направление «ПТО получатель»: отправитель —
      //     контрагент, получатель — АО "АВТОВАЗ" / ПТО) ---
      const firma = oper.id_firma
        ? await db.get('SELECT id_firmy, kod, naimenovanie FROM firmy WHERE id_firmy = ?', [oper.id_firma])
        : null;
      const AVTOVAZ_NAME = 'АО "АВТОВАЗ"';
      const sSender = firma ? (firma.naimenovanie || '') : '';
      const sReceiver = AVTOVAZ_NAME;
      const sDate = toRuDate(oper.otgruzka_data);
      const kratSod = edo.applyTema(
        (cfg.tema && cfg.tema.sz_hr) || 'О передаче на ответственное хранение',
        { 'дата': sDate, 'отправитель': sSender, 'получатель': sReceiver });

      // --- Перечень позиций + срок хранения (текст письма) ---
      const rows = await szHrCollectRows(db, transId);
      if (!rows.length) {
        return send(res, 400, { error: 'По операции нет грузовых позиций (детали не привезены) — СЗ на передачу на ответственное хранение создать нельзя' });
      }
      const srok = szHrSrok(new Date());
      const letter = szHrBuildLetter(rows, srok);

      // --- ШАГ: единый механизм [ПОСТАВКА 198] (Create_doc_on_template ->
      //     KartEdit -> ViewShablon -> LETTER+T53 -> финальный KartEdit);
      //     шаблон sz_hr, режим номера — «автосоздание» (T55, как у СЗ на
      //     транспорт); подписант/исполнитель — только КОДЫ из настроек,
      //     ФИО и должность остаются со страницы шаблона (спец-режим HR) ---
      // ✅ T55: режим присвоения номера — config/edo.json → sz_nomer.sz_hr;
      // дефолт 'avto' (rd=1, ch_otl=1) — как у СЗ на транспорт (btnCreateDokSB)
      const szNomerMode = SzEdoCreator.nomerMode(cfg, 'sz_hr', null, 'avto');
      // подписант/исполнитель — ИЗ НАСТРОЕК (podpisant.sz_hr): в signPost
      // (шаг 3, поверх полей страницы) уходят ТОЛЬКО заданные коды
      // (PODP_KOD/D_ISPOLN_KOD = 42074); ФИО подписанта и должность остаются
      // СО СТРАНИЦЫ ШАБЛОНА 66036963; в cardDefaults (шаг 2) и finalDefaults
      // (шаг 6) — то же + PRIVACY
      const podpHr = (cfg.podpisant && cfg.podpisant.sz_hr) || {};
      const signPost = {};
      if (podpHr.PODP !== undefined && String(podpHr.PODP).trim() !== '') signPost.PODP = podpHr.PODP;
      if (podpHr.PODP_KOD !== undefined && String(podpHr.PODP_KOD).trim() !== '') signPost.PODP_KOD = podpHr.PODP_KOD;
      if (podpHr.O_OTV_ISP !== undefined && String(podpHr.O_OTV_ISP).trim() !== '') signPost.O_OTV_ISP = podpHr.O_OTV_ISP;
      if (podpHr.D_ISPOLN_KOD !== undefined && String(podpHr.D_ISPOLN_KOD).trim() !== '') signPost.D_ISPOLN_KOD = podpHr.D_ISPOLN_KOD;
      const result = await new SzEdoCreator({
        cfg, logName: 'hr', logTag: '[POST_CREATE_SZ_HR]'
      }).create({
        kratSod,
        letter,
        cfgKey: 'sz_hr',
        shablonId: String(cfg.shablon && cfg.shablon.sz_hr ? cfg.shablon.sz_hr : '66036963'),
        nomerMode: szNomerMode,
        // шаг 2 (KartEdit №1) — без жёстких ФИО/должности: keepSignatory
        // в классе оставляет подписанта со страницы шаблона; из настроек
        // только коды, если заданы
        cardDefaults: Object.assign({ PRIVACY: 'D' }, signPost),
        signPost,
        // шаг 6 (финальный KartEdit) — те же коды поверх карточки (T112)
        finalDefaults: Object.assign({ PRIVACY: 'D' }, signPost)
      });
      const kod = result.kod;
      const szHrNomer = result.szNomer;
      const szHrDataIso = result.szDataIso;
      const letterFinalHr = result.letterFinal;
      const letterSaved = result.letterSaved;
      const letterErr = result.letterErr;

      // --- Финал (VBA UpdateIDTrOp): sz_hr_* в transport_oper ---
      try {
        await db.run(
          'UPDATE transport_oper SET sz_hr_id = ?, sz_hr_nomer = ?, sz_hr_data = ? WHERE id = ?',
          [kod, szHrNomer, szHrDataIso, transId]
        );
      } catch (dbErr) {
        return send(res, 500, { error: 'Ошибка при сохранении идентификатора СЗ (ответ. хранение). ' + dbErr.message });
      }

      // WS: список операций (sz_hr_*) обновится у всех клиентов
      const deps = new Set(getDependencies('transportOps.list'));
      wsManager.notifyWithDependencies(deps, 'update', transId);

      send(res, 200, {
        ok: true,
        id_sz_hr: kod,                   // d_kod СЗ в ЭДО (идентификатор)
        sz_hr_nomer: szHrNomer,          // D_NOM карточки (номер письма)
        sz_hr_data: szHrDataIso,         // ISO — для input type=date
        sz_hr_data_ru: toRuDate(szHrDataIso),
        podp_kod: signPost.PODP_KOD || '',
        d_ispoln_kod: signPost.D_ISPOLN_KOD || '',
        krat_sod: kratSod,
        srok_s: srok.s,
        srok_po: srok.po,
        sz_nomer_mode: szNomerMode,
        // ✅ [ПОСТАВКА 196]: письмо с подменённым именем (как ушло на портал)
        letter: letterFinalHr || letter,
        letter_saved: letterSaved,
        letter_error: letterErr,
        positions: rows.map((r) => ({
          nomer_chertezha: r.nomer_chertezha,
          naimenovanie: r.naimenovanie,
          kolvo: (parseFloat(r.kolvo_no_br) || 0) + (parseFloat(r.kolvo_yes_br) || 0),
          zak_pto: r.zak_pto,
          ceh_izg: r.ceh_izg
        }))
      });
    } catch (e) {
      console.error('[POST_CREATE_SZ_HR] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T43: POST_SZ_SB_PREVIEW — предпросмотр текста письма «СЗ в СБ об
  // отгрузке» БЕЗ обращения к порталу ЭДО. Кнопка «Создать СЗ в СБ об
  // отгрузке» сначала вызывает ЭТОТ эндпоинт: сервер собирает текст из БД
  // (фирмы/заказы/договоры транспортных позиций, фраза по vid_gruza) и
  // список файлов подписанных заказов (zakaz_po_dogovoru.ssylka_reshenie,
  // страница «Заказы по договорам», шаг 2 «Решение контрагента»); текст
  // открывается в модальном окне WYSIWYG (T39-C), пользователь правит его
  // и кнопкой «Создать СЗ в СБ» отправляет в POST_CREATE_SZ_SB (letter).
  // ========================================================================
  async POST_SZ_SB_PREVIEW(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get('SELECT * FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });
      // аналог VBA «Письмо уже было создано» — у СБ-письма свой идентификатор
      if (String(oper.sz_sb_id || '').trim() !== '') {
        return send(res, 400, { error: 'СЗ в СБ уже была создана' });
      }
      const rows = await szSbCollectRows(db, transId);
      if (!rows.length) {
        return send(res, 400, { error: 'По позициям операции не найдено заказов (нет связки позиция -> заказ -> договор)' });
      }
      const groups = szSbGroupRows(rows);
      const letter = szSbBuildLetter(rows, groups, oper.vid_gruza);
      // ✅ T52: тема письма — из настроек (config/edo.json → tema.sz_sb),
      // те же подстановки, что в POST_CREATE_SZ_SB, чтобы пользователь
      // видел в модалке РЕАЛЬНУЮ тему создаваемого письма
      const cfgPreview = edo.loadEdoConfig();
      const toRuDatePrev = (v) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
        return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
      };
      const isSendingPrev = String(oper.napravlenie || '').trim() === 'Исходящая';
      const AVTOVAZ_NAME_PREV = 'АО "АВТОВАЗ"';
      const firmaPrev = oper.id_firma
        ? await db.get('SELECT naimenovanie FROM firmy WHERE id_firmy = ?', [oper.id_firma])
        : null;
      const temaSb = edo.applyTema(
        (cfgPreview.tema && cfgPreview.tema.sz_sb) || 'об отгрузке {дата} {отправитель} - {получатель}',
        {
          'дата': toRuDatePrev(oper.otgruzka_data),
          'отправитель': isSendingPrev ? AVTOVAZ_NAME_PREV : (firmaPrev ? (firmaPrev.naimenovanie || '') : ''),
          'получатель': isSendingPrev ? (firmaPrev ? (firmaPrev.naimenovanie || '') : '') : AVTOVAZ_NAME_PREV
        });
      // файлы подписанных заказов: есть/нет на диске (проверка ДО создания СЗ)
      const appRoot = path.join(__dirname, '..', '..');
      const files = rows.map((r) => {
        const f = { zakaz_id: r.zakaz_id, nomer_zakaza: r.nomer_zakaza,
                    file_url: String(r.ssylka_reshenie || ''), file_name: '', exists: false, error: '' };
        if (!f.file_url.trim()) {
          f.error = 'Нет файла подписанного заказа (Заказы по договорам, шаг 2 «Решение контрагента»)';
          return f;
        }
        const abs = szSbResolveFile(appRoot, r.ssylka_reshenie);
        if (!abs) { f.error = 'Файл не найден: ' + f.file_url; return f; }
        f.file_name = path.basename(abs);
        f.exists = true;
        return f;
      });
      send(res, 200, {
        ok: true,
        letter: letter,
        tema: temaSb,
        firms: Array.from(groups.keys()),
        orders: rows.map((r) => ({ nomer_zakaza: r.nomer_zakaza, nom_dogovor: r.nom_dogovor })),
        files: files
      });
    } catch (e) {
      console.error('[POST_SZ_SB_PREVIEW] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T42: POST_CREATE_SZ_SB — «Создать СЗ в СБ об отгрузке» (кнопка
  // btnCreateSzSb вкладки «Документы»). Аналог POST_CREATE_SZ (VBA
  // CommandButton12_Click), но по ДРУГОМУ шаблону ЭДО — d_kod=65133697.
  // Подписант письма — «Савченко В.М.» — устанавливается ЖЁСТКО (код
  // 16385, O_OTV_ISP «Заместитель директора по производству», PRIVACY
  // 'D'): порт VBA setDefaultsOtgryz — значения ПОДМЕНЯЮТ то, что отдала
  // страница карточки (там мог остаться исполнитель Чесноков И.И.);
  // kartEdit (opts.defaults) применяет их ПОСЛЕ разбора страницы.
  // SetDefaults с «Ломакиным А.Н.» (код 4663) НЕ применяется.
  // Отличия от «СЗ на транспорт»:
  //   - krat_sod = «СЗ в СБ об отгрузке <дата> <отправитель> - <получатель>»
  //     (формула VBA CommandButton12 с названием из поля вкладки);
  //   - текст письма (LETTER) формируется АВТОМАТИЧЕСКИ из БД по
  //     транспортным позициям операции: gryz_poz -> plan_perevozok ->
  //     plan -> poz_zakaz_dogovora -> zakaz_po_dogovoru -> dogovor ->
  //     firmy; позиции группируются по фирмам, внутри фирмы — по заказам
  //     (у заказа свой договор; несколько заказов фирмы — «, а также»);
  //     фраза о таре — по vid_gruza операции:
  //       listy  -> «заготовок в листах проложенных деревянным брусом из
  //                  подручных материалов»;
  //       prutki -> «заготовок в прутках проложенных деревянным брусом из
  //                  подручных материалов»;
  //       иначе  -> «заготовок на деревянной таре изготовленной из
  //                  подручных материалов» (текст шаблона);
  //   - текст письма собирается на сервере (POST sz-sb-preview, БЕЗ
  //     обращения к порталу) и открывается в модальном окне WYSIWYG
  //     (T39-C): пользователь правит текст, кнопка «Создать СЗ в СБ»
  //     отправляет его в create-sz-sb (поле letter; пустой -> автосборка
  //     szSbBuildLetter); разметка: «Уважаемый …!» по центру, у абзацев
  //     первая строка — отступ 10 пробелов (&nbsp; × 10);
  //   - текст сохраняется на портал через ViewShablon.aspx/SaveShablon.aspx
  //     (механизм T39-B: ВСЕ поля страницы + LETTER, multipart, win1251);
  //   - к письму прикрепляются файлы ПОДПИСАННЫХ заказов со страницы
  //     «Заказы по договорам», шаг 2 «Решение контрагента» (поле
  //     zakaz_po_dogovoru.ssylka_reshenie, относительный путь; Excel
  //     больше НЕ генерируется; неудача загрузки одного файла не
  //     прерывает цепочку);
  //   - результат: sz_sb_id (d_kod письма), sz_sb_otgruzka (номер),
  //     sz_sb_otgruzka_data (дата) в transport_oper.
  // ========================================================================
  async POST_CREATE_SZ_SB(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get('SELECT * FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });
      // аналог VBA «Письмо уже было создано» — у СБ-письма свой идентификатор
      if (String(oper.sz_sb_id || '').trim() !== '') {
        return send(res, 400, { error: 'СЗ в СБ уже была создана' });
      }

      // --- Учётные данные портала (VBA: лист «настройки», E4/E5) ---
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      const edoOpts = { cfg, rejectUnauthorized: cfg.reject_unauthorized };

      const toRuDate = (v) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
        return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
      };

      // --- Фирма операции (VBA: cbFirm; направление opbSender) ---
      const firma = oper.id_firma
        ? await db.get('SELECT id_firmy, kod, naimenovanie FROM firmy WHERE id_firmy = ?', [oper.id_firma])
        : null;
      const isSending = String(oper.napravlenie || '').trim() === 'Исходящая';
      const AVTOVAZ_NAME = 'АО "АВТОВАЗ"';
      const sSender = isSending ? AVTOVAZ_NAME : (firma ? (firma.naimenovanie || '') : '');
      const sReceiver = isSending ? (firma ? (firma.naimenovanie || '') : '') : AVTOVAZ_NAME;
      const sDate = toRuDate(oper.otgruzka_data);
      // Формула VBA CommandButton12 с названием документа из поля
      // «№ СЗ в СБ об отгрузке» вкладки.
      // ✅ T51: из темы письма убрана аббревиатура «СЗ в СБ» —
      // осталось «об отгрузке <дата> <отправитель> - <получатель>»
      const kratSod =
        // ✅ T52: тема — из настроек (config/edo.json → tema.sz_sb)
        // с подстановками {дата}/{отправитель}/{получатель}
        edo.applyTema(
          (cfg.tema && cfg.tema.sz_sb) || 'об отгрузке {дата} {отправитель} - {получатель}',
          { 'дата': sDate, 'отправитель': sSender, 'получатель': sReceiver });

      // --- Позиции -> фирмы -> заказы (у заказа свой договор; ✅ T43:
      //     выборка/группировка вынесены в хелперы szSbCollectRows/
      //     szSbGroupRows — общий код с POST_SZ_SB_PREVIEW) ---
      const rows = await szSbCollectRows(db, transId);
      if (!rows.length) {
        return send(res, 400, { error: 'По позициям операции не найдено заказов (нет связки позиция -> заказ -> договор)' });
      }
      const groups = szSbGroupRows(rows);

      // --- Текст письма: ✅ T43 — ИЗ МОДАЛЬНОГО ОКНА (пользователь правит
      //     предпросмотр и отправляет отредактированный текст); пустой ->
      //     автосборка из БД (szSbBuildLetter: «Уважаемый …!» по центру,
      //     у абзацев отступ первой строки 10 пробелов) ---
      const letter = String(d.letter || '').trim() !== ''
        ? String(d.letter)
        : szSbBuildLetter(rows, groups, oper.vid_gruza);

      // --- ШАГ: единый механизм [ПОСТАВКА 198] (Create_doc_on_template ->
      //     KartEdit -> ViewShablon -> LETTER+T53 -> финальный KartEdit) ---
      // ✅ T51: идентификатор шаблона — из настроек (config/edo.json →
      // shablon.sz_sb; дефолт — прежний захардкоженный 65133697)
      // ✅ T55: тип присвоения номера — из настроек (config/edo.json → блок
      // sz_nomer, ключ sz_sb; редактируется на странице «Настройки ЭДО»):
      //   'otlozh' (дефолт) — ОТЛОЖЕННОЕ присвоение номера: rd=2, ch_otl=2;
      //   'avto'            — автосоздание (прежнее поведение): rd=1, ch_otl=1.
      const szNomerMode = SzEdoCreator.nomerMode(cfg, 'sz_sb', null, 'otlozh');
      // ✅ T43/T112: подписант — ЖЁСТКО из настроек (podpisant.sz_sb;
      // дефолт «Савченко В.М.» — порт VBA setDefaultsOtgryz: PRIVACY/PODP/
      // PODP_KOD/O_OTV_ISP подменяют то, что отдала страница карточки —
      // там мог остаться исполнитель Чесноков И.И.)
      const podpSb = (cfg.podpisant && cfg.podpisant.sz_sb) || {};
      const signPost = {
        PODP: podpSb.PODP !== undefined ? podpSb.PODP : 'Савченко В.М.',
        PODP_KOD: podpSb.PODP_KOD !== undefined ? podpSb.PODP_KOD : '16385',
        O_OTV_ISP: podpSb.O_OTV_ISP !== undefined ? podpSb.O_OTV_ISP : 'Заместитель директора по производству'
      };
      const result = await new SzEdoCreator({
        cfg, logName: 'sb', logTag: '[POST_CREATE_SZ_SB]'
      }).create({
        kratSod,
        letter,
        cfgKey: 'sz_sb',
        shablonId: String(cfg.shablon && cfg.shablon.sz_sb ? cfg.shablon.sz_sb : '65133697'),
        nomerMode: szNomerMode,
        cardDefaults: Object.assign({ PRIVACY: 'D' }, signPost),
        signPost
      });
      const kod = result.kod;
      const card = result.card;
      const szSbNomer = result.szNomer;
      const szSbDataIso = result.szDataIso;
      const letterFinal = result.letterFinal;
      const uvazhaemyi = result.uvazhaemyi;
      const letterSaved = result.letterSaved;
      const letterErr = result.letterErr;
      // (шаги письма — ViewShablon с ретраями T112, подписант поверх полей
      // страницы, KOMY пусто, T53-подмена имени, SaveShablon и финальный
      // KartEdit — выполняются внутри SzEdoCreator; см. helpers/szEdoCreator.js)

      // --- Вложения: файлы ПОДПИСАННЫХ заказов (✅ T43: поле
      //     zakaz_po_dogovoru.ssylka_reshenie — страница «Заказы по
      //     договорам», шаг 2 «Решение контрагента»; относительный путь
      //     от директории работы скрипта; генерация Excel отменена).
      //     Неудача одного файла не прерывает цепочку — как в VBA:
      //     MsgBox об ошибке, затем UpdateIDTrOp
      const appRoot = path.join(__dirname, '..', '..');
      const uploads = [];
      for (const r of rows) {
        const u = { zakaz_id: r.zakaz_id, nomer_zakaza: r.nomer_zakaza,
                    file_name: '', file_url: String(r.ssylka_reshenie || ''), ok: false, error: '' };
        const abs = szSbResolveFile(appRoot, r.ssylka_reshenie);
        if (!String(r.ssylka_reshenie || '').trim()) {
          u.error = 'Нет файла подписанного заказа (Заказы по договорам, шаг 2 «Решение контрагента»)';
        } else if (!abs) {
          u.error = 'Файл не найден: ' + r.ssylka_reshenie;
        } else {
          u.file_name = path.basename(abs);
          try {
            u.ok = await edo.uploadFileToPortal(abs, kod, cfg.username, cfg.password, edoOpts);
            if (!u.ok) u.error = 'Портал вернул статус, отличный от 200';
          } catch (e) {
            u.error = e.message;
          }
        }
        uploads.push(u);
      }

      // --- Финал (VBA UpdateIDTrOp): sz_sb_* в transport_oper ---
      try {
        await db.run(
          'UPDATE transport_oper SET sz_sb_id = ?, sz_sb_otgruzka = ?, sz_sb_otgruzka_data = ? WHERE id = ?',
          [kod, szSbNomer, szSbDataIso, transId]
        );
      } catch (dbErr) {
        return send(res, 500, { error: 'Ошибка при сохранении идентификатора письма СБ. ' + dbErr.message });
      }

      // WS: список операций (sz_sb_*) обновится у всех клиентов
      const deps = new Set(getDependencies('transportOps.list'));
      wsManager.notifyWithDependencies(deps, 'update', transId);

      send(res, 200, {
        ok: true,
        id_sz_sb: kod,                   // d_kod СЗ в СБ в ЭДО
        sz_sb_nomer: szSbNomer,          // D_NOM карточки
        sz_sb_data: szSbDataIso,         // ISO — для input type=date
        sz_sb_data_ru: result.szDataRu,
        podp: card.PODP || '',           // подписант: Савченко В.М. (defaults T43)
        podp_kod: card.PODP_KOD || '',
        krat_sod: kratSod,
        sz_nomer_mode: szNomerMode,      // ✅ T55: 'otlozh' | 'avto'
        letter: letterFinal,             // ✅ T53: текст с персональным приветствием
        uvazhaemyi: uvazhaemyi || '',    // ✅ T53: имя-отчество, взятое из шаблона
        firms: Array.from(groups.keys()),
        orders: rows.map((r) => ({ nomer_zakaza: r.nomer_zakaza, nom_dogovor: r.nom_dogovor })),
        letter_saved: letterSaved,
        letter_error: letterErr,
        uploads: uploads
      });
    } catch (e) {
      console.error('[POST_CREATE_SZ_SB] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 062] POST_SZ_PROPUSK_PREVIEW — предпросмотр текста письма
  // «СЗ о пропуске лег. трансп.» (строка «СЗ о пропуске лег. трансп:» блока
  // «СЗ по транспорту»). БЕЗ обращения к порталу: данные из БД операции
  // (szPropuskCollectData) -> HTML письма (szPropuskBuildLetter, по образцу
  // заказчика) -> модальное окно WYSIWYG (общее с СЗ в СБ). Тема —
  // tema.sz_propusk (дефолт «О въезде легкового ТС на погрузку деталей
  // {дата}») с подстановками {дата}/{отправитель}/{получатель}.
  // ========================================================================
  async POST_SZ_PROPUSK_PREVIEW(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get('SELECT * FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });
      if (String(oper.sz_propusk_id || '').trim() !== '') {
        return send(res, 400, { error: 'СЗ о пропуске лег. транспорта уже была создана' });
      }
      const cfg = edo.loadEdoConfig();
      const data = await szPropuskCollectData(db, oper);
      const tema = edo.applyTema(
        (cfg.tema && cfg.tema.sz_propusk) || 'О въезде легкового ТС на погрузку деталей {дата}',
        { 'дата': data.sDate, 'отправитель': data.firmaName, 'получатель': 'АО "АВТОВАЗ"' });
      send(res, 200, {
        ok: true,
        letter: szPropuskBuildLetter(data),
        tema: tema,
        warn: data.warn
      });
    } catch (e) {
      console.error('[POST_SZ_PROPUSK_PREVIEW] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 062] POST_CREATE_SZ_PROPUSK — «Создать СЗ» строки
  // «СЗ о пропуске лег. трансп:» (блок «СЗ по транспорту»). ПАРАМЕТРЫ
  // СОЗДАНИЯ КАК У «СЗ в СБ об отгрузке» (POST_CREATE_SZ_SB):
  //   - шаблон ЭДО — shablon.sz_propusk (дефолт 66039591, d_kod заказчика);
  //   - подписант — podpisant.sz_propusk (fallback podpisant.sz_sb, дефолт
  //     «Савченко В.М.» 16385) — жёстко в карточке и на странице письма;
  //   - режим присвоения номера — sz_nomer.sz_propusk (fallback sz_nomer.sz_sb,
  //     дефолт 'otlozh' — rd=2/ch_otl=2);
  //   - текст письма — из модалки (letter) или автосборка из БД
  //     (szPropuskBuildLetter); сохраняется на портал через
  //     ViewShablon.aspx/SaveShablon.aspx (T39-B, T112 — страница готова,
  //     когда есть FIO/DOLGN/KOMY; KOMY уходит пустым; финальный KartEdit);
  //   - вложений нет (письмо без файлов заказов);
  //   - результат: sz_propusk_id (d_kod), sz_propusk_nomer (D_NOM),
  //     sz_propusk_data (DATE_DOC, ISO) в transport_oper.
  // ========================================================================
  async POST_CREATE_SZ_PROPUSK(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get('SELECT * FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });
      if (String(oper.sz_propusk_id || '').trim() !== '') {
        return send(res, 400, { error: 'СЗ о пропуске лег. транспорта уже была создана' });
      }

      // --- Учётные данные портала (VBA: лист «настройки», E4/E5) ---
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      const edoOpts = { cfg, rejectUnauthorized: cfg.reject_unauthorized };

      const toRuDate = (v) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
        return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
      };

      // --- Тема: как у СЗ в СБ (T52 — из настроек, подстановки) ---
      const data = await szPropuskCollectData(db, oper);
      const sDate = toRuDate(oper.otgruzka_data) || toRuDate(oper.pribytie_data) || data.sDate;
      const kratSod = edo.applyTema(
        (cfg.tema && cfg.tema.sz_propusk) || 'О въезде легкового ТС на погрузку деталей {дата}',
        { 'дата': sDate, 'отправитель': data.firmaName, 'получатель': 'АО "АВТОВАЗ"' });

      // --- Текст письма: из модалки, пустой -> автосборка из БД ---
      const letter = String(d.letter || '').trim() !== ''
        ? String(d.letter)
        : szPropuskBuildLetter(data);

      // ✅ [ПОСТАВКА 198]: единый механизм создания СЗ — класс SzEdoCreator
      // (Create_doc_on_template -> KartEdit -> ViewShablon -> LETTER+T53 ->
      // финальный KartEdit). Различия потока — только настройки (шаблон/
      // тема/подписант/режим номера — «Настройки ЭДО») и текст письма.
      const podp = (cfg.podpisant && (cfg.podpisant.sz_propusk || cfg.podpisant.sz_sb)) || {};
      const signDefaults = {
        PRIVACY: 'D',
        PODP: podp.PODP !== undefined ? podp.PODP : 'Савченко В.М.',
        PODP_KOD: podp.PODP_KOD !== undefined ? podp.PODP_KOD : '16385',
        O_OTV_ISP: podp.O_OTV_ISP !== undefined ? podp.O_OTV_ISP : 'Заместитель директора по производству'
      };
      const szNomerMode = SzEdoCreator.nomerMode(cfg, 'sz_propusk', 'sz_sb', 'otlozh');
      const result = await new SzEdoCreator({
        cfg, logName: 'propusk', logTag: '[POST_CREATE_SZ_PROPUSK]'
      }).create({
        kratSod,
        letter,
        cfgKey: 'sz_propusk',
        shablonId: String(cfg.shablon && cfg.shablon.sz_propusk ? cfg.shablon.sz_propusk : '66039591'),
        nomerMode: szNomerMode,
        cardDefaults: signDefaults,
        signPost: { PODP: signDefaults.PODP, PODP_KOD: signDefaults.PODP_KOD, O_OTV_ISP: signDefaults.O_OTV_ISP }
      });
      const kod = result.kod;
      const szNomer = result.szNomer;
      const szDataIso = result.szDataIso;
      const letterFinal = result.letterFinal;
      const uvazhaemyi = result.uvazhaemyi;
      const card = result.card;

      // --- Финал: sz_propusk_* в transport_oper ---
      try {
        await db.run(
          'UPDATE transport_oper SET sz_propusk_id = ?, sz_propusk_nomer = ?, sz_propusk_data = ? WHERE id = ?',
          [kod, szNomer, szDataIso, transId]
        );
      } catch (dbErr) {
        return send(res, 500, { error: 'Ошибка при сохранении идентификатора письма СЗ о пропуске. ' + dbErr.message });
      }

      // WS: список операций (sz_propusk_*) обновится у всех клиентов
      const deps = new Set(getDependencies('transportOps.list'));
      wsManager.notifyWithDependencies(deps, 'update', transId);

      send(res, 200, {
        ok: true,
        id_sz_propusk: kod,              // d_kod СЗ о пропуске в ЭДО
        sz_propusk_nomer: szNomer,       // D_NOM карточки
        sz_propusk_data: szDataIso,      // ISO — для input type=date
        sz_propusk_data_ru: result.szDataRu,
        podp: card.PODP || '',
        podp_kod: card.PODP_KOD || '',
        krat_sod: kratSod,
        tema: kratSod,
        sz_nomer_mode: szNomerMode,
        letter: letterFinal,
        warn: data.warn,
        letter_saved: result.letterSaved,
        letter_error: result.letterErr
      });
    } catch (e) {
      console.error('[POST_CREATE_SZ_PROPUSK] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T39: GET_SZ_LETTER — текст тела СЗ (LETTER) для модального окна
  // «Редактировать текст СЗ» (вкладка «Документы»). Загрузка с портала —
  // GET /kisp/ViewShablon.aspx?mode=edit&d_kod=<kod>: закомментированная
  // строка VBA frmTransportOper (SendGetRequest(...ViewShablon.aspx?mode=edit
  // &d_kod=...) + Call ParseHTMLPage(response)) — здесь доведена до рабочей:
  // значения полей читаются FillFromHTML (✅ T37-C токенайзер, TEXTAREA ->
  // .value). ✅ T37-C: первый GET портал отвечает пустой страницей (баг
  // портала ВАЗ) — запрос повторяется, пока не придёт HTML с полем LETTER
  // (та же логика, что в kartEdit); последний HTML сохраняется в
  // logs/edo_viewshablon_last.html (диагностика). D_NOM/DATE_DOC/D_NAME —
  // с той же страницы; если поля на ней нет — из transport_oper (D_NAME —
  // krat_sod, формула VBA CommandButton12).
  // ========================================================================
  async GET_SZ_LETTER(req, res, url) {
    try {
      // ✅ T44: параметр d_kod — загрузка текста ЛЮБОГО письма по
      // идентификатору портала (кнопка «Редактировать» строки «СЗ в СБ
      // об отгрузке»). Без d_kod — прежний поток T39 (id_transporta ->
      // sz_transport_id операции).
      const dkodParam = String(url.searchParams.get('d_kod') || '').trim();
      let oper = null;
      let kod = '';
      if (dkodParam) {
        kod = dkodParam;
      } else {
      const transId = url.searchParams.get('id_transporta');
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      oper = await db.get(`
        SELECT t.id, t.napravlenie, t.id_firma, t.otgruzka_data,
               t.sz_transport_id, t.sz_transport_nomer, t.sz_transport_data,
               f.naimenovanie AS firma_name
        FROM transport_oper t
        LEFT JOIN firmy f ON f.id_firmy = t.id_firma
        WHERE t.id = ?
      `, [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });
      // VBA (CommandButton9): If transOp.szTransportID = "" Then «Письмо не создано»
      if (String(oper.sz_transport_id || '').trim() === '') {
        return send(res, 400, { error: 'Письмо не создано' });
      }
      kod = String(oper.sz_transport_id).trim();
      } // ✅ T44: конец ветки id_transporta

      // --- Учётные данные портала (VBA: лист «настройки», E4/E5) ---
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      const edoOpts = { cfg, rejectUnauthorized: cfg.reject_unauthorized };

      // --- GET ViewShablon.aspx?mode=edit&d_kod=<kod>; ✅ T37-C: пустой
      //     ответ — повторить запрос (до 3 раз), как в kartEdit ---
      const letterCard = { LETTER: undefined, D_NOM: '', DATE_DOC: '', D_NAME: '' };
      let html = '';
      const maxAttempts = 3;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        html = await edo.sendGetRequest(cfg.username, cfg.password,
          cfg.url + '/kisp/ViewShablon.aspx?mode=edit&d_kod=' + encodeURIComponent(kod), edoOpts);
        if (String(html).startsWith('{"oper": ')) {
          return send(res, 502, { error: 'ViewShablon: ' + html });
        }
        // пустая страница или не HTML — повторить (первый GET портала всегда пуст)
        if (!String(html).trim() || String(html).indexOf('<') < 0) continue;
        edo.fillFromHTML(letterCard, html);
        // ✅ T39-B: LETTER — RCDATA-извлечение из ИСХОДНИКА страницы
        // (extractTextareaRaw): тело письма — HTML-разметка, теги и
        // сущности не должны разбираться (fillFromHTML терял <div>/<br />
        // — разметка слетала). Поля нет на странице — страница-заглушка,
        // повторить запрос (баг портала ВАЗ)
        const rawLetter = edo.extractTextareaRaw(html, 'LETTER');
        if (rawLetter !== null) letterCard.LETTER = rawLetter;
        if (letterCard.LETTER !== undefined) break;
      }
      // ✅ T37-C: диагностика — последний HTML страницы текста СЗ
      try {
        const logsDir = path.join(__dirname, '..', '..', 'logs');
        fs.mkdirSync(logsDir, { recursive: true });
        fs.writeFileSync(path.join(logsDir, 'edo_viewshablon_last.html'), String(html), 'utf8');
      } catch (e) { /* диагностика не должна ломать алгоритм */ }
      if (letterCard.LETTER === undefined) {
        // ✅ T61: поля LETTER на странице нет. Но если портал вернул
        // <div id="LetterDiv"> с текстом — документ ПОДПИСАН на портале:
        // редактируемой формы больше нет, тело письма отдаётся только на
        // просмотр. Отдаём клиенту письмо с признаком signed=true — модалка
        // откроется в режиме «Только просмотр» (без кнопки сохранения).
        const signedHTML = edo.extractLetterDivHTML(html);
        if (signedHTML) {
          return send(res, 200, {
            id_sz: kod,
            letter: signedHTML,
            d_nom: String(letterCard.D_NOM || '').trim(),
            date_doc: String(letterCard.DATE_DOC || '').trim(),
            d_name: String(letterCard.D_NAME || '').trim(),
            signed: true
          });
        }
        return send(res, 502, { error: 'ViewShablon: портал вернул пустую страницу после ' + maxAttempts + ' запросов (баг портала ВАЗ). Повторите позже' });
      }

      // --- D_NOM/DATE_DOC/D_NAME: со страницы, иначе из transport_oper ---
      const toRuDate = (v) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
        return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
      };
      // krat_sod — формула VBA CommandButton12:
      // «Срочная заявка на " & sDate & sSender & " - " & sReceiver»
      // ✅ T44: при прямом d_kod (СЗ в СБ) операция может не выбираться
      const isSending = oper && String(oper.napravlenie || '').trim() === 'Исходящая';
      const AVTOVAZ = 'АО "АВТОВАЗ"';
      const sSender = isSending ? AVTOVAZ : ((oper && oper.firma_name) || '');
      const sReceiver = isSending ? ((oper && oper.firma_name) || '') : AVTOVAZ;
      const kratSod = oper
        ? `Срочная заявка на ${toRuDate(oper.otgruzka_data)} ${sSender} - ${sReceiver}`
        : '';

      const dNom = String(letterCard.D_NOM || '').trim() ||
        (oper ? String(oper.sz_transport_nomer || '').trim() : '');
      const dateDoc = String(letterCard.DATE_DOC || '').trim() ||
        (oper ? toRuDate(oper.sz_transport_data) : '');
      const dName = String(letterCard.D_NAME || '').trim() || kratSod;

      send(res, 200, {
        id_sz: kod,
        letter: String(letterCard.LETTER == null ? '' : letterCard.LETTER),
        d_nom: dNom,
        date_doc: dateDoc,
        d_name: dName
      });
    } catch (e) {
      console.error('[GET_SZ_LETTER] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T39-B: POST_SAVE_SZ_TEMPLATE — сохранение ОТРЕДАКТИРОВАННОГО текста
  // СЗ на портал (SaveShablon.aspx). Эталон — захват POST браузера со
  // страницы ViewShablon.aspx?mode=edit&d_kod=: multipart/form-data в
  // windows-1251 (разделители ------WebKitFormBoundary…), Basic-аутент.,
  // результат = HTTP 200 (VBA: SaveTemplateToPortal = (status = 200)).
  // d_kod = sz_transport_id (VBA transOp.szTransportID); ВСЕ параметры
  // POST — значения именованных полей СТРАНИЦЫ (collectShablonFormFields):
  // подписант PODP/PODP_KOD, исполнитель D_ISPOLN/D_ISPOLN_KOD/TEL_ISP,
  // должность O_OTV_ISP, адресаты DESTINATION_LIST, категория PRIVACY,
  // DATE_DOC/D_NOM/D_NAME — уходят со страницы и порталом не затираются
  // (раньше пустые умолчания VBA затирали их). LETTER — отредактированный
  // текст из модального окна (HTML-разметка тела, RCDATA-извлечение).
  // ========================================================================
  async POST_SAVE_SZ_TEMPLATE(req, res) {
    try {
      const d = await parseBody(req);
      const letter = String(d.letter == null ? '' : d.letter);
      // ✅ T44: d_kod в теле — сохранение текста ЛЮБОГО письма (кнопка
      // «Редактировать» строки «СЗ в СБ об отгрузке»). Без d_kod —
      // прежний поток T39-B (id_transporta -> sz_transport_id операции).
      const dkodBody = String(d.d_kod || '').trim();
      let kod = '';
      if (dkodBody) {
        kod = dkodBody;
      } else {
      const transId = String(d.id_transporta || '').trim();
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get(`
        SELECT t.id, t.napravlenie, t.id_firma, t.otgruzka_data,
               t.sz_transport_id, t.sz_transport_nomer, t.sz_transport_data,
               f.naimenovanie AS firma_name
        FROM transport_oper t
        LEFT JOIN firmy f ON f.id_firmy = t.id_firma
        WHERE t.id = ?
      `, [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });
      // VBA (CommandButton9): If transOp.szTransportID = "" Then «Письмо не создано»
      if (String(oper.sz_transport_id || '').trim() === '') {
        return send(res, 400, { error: 'Письмо не создано' });
      }
      kod = String(oper.sz_transport_id).trim();
      } // ✅ T44: конец ветки id_transporta

      // --- Учётные данные портала (VBA: лист «настройки», E4/E5) ---
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      const edoOpts = { cfg, rejectUnauthorized: cfg.reject_unauthorized };

      // --- ✅ T39-B: POST формируется из ВСЕХ полей страницы
      // ViewShablon.aspx?mode=edit&d_kod= (эталон — захват POST
      // SaveShablon.aspx браузера, multipart): GET страницы (с ретраем
      // пустого первого GET, ✅ T37-C) -> collectShablonFormFields -> все
      // именованные поля (d_kod, kod_proizv, kod_podr, prinadl,
      // registrator, IS_DEST_LIST, DATE_DOC, D_NOM, NA_NOM, OT, D_NAME,
      // DESTINATION_LIST, DOLGN, KOMY, FIO, LETTER, O_OTV_ISP, PODP,
      // PODP_KOD, D_ISPOLN, D_ISPOLN_KOD, TEL_ISP, PRIVACY) уходят СО
      // СТРАНИЦЫ -> LETTER заменяется отредактированным текстом из
      // модального окна. Пустых умолчаний VBA (PODP="", D_ISPOLN="" и
      // т.д.) больше нет — подписант/исполнитель не затираются.
      let html = '';
      const maxAttempts = 3;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        html = await edo.sendGetRequest(cfg.username, cfg.password,
          cfg.url + '/kisp/ViewShablon.aspx?mode=edit&d_kod=' + encodeURIComponent(kod), edoOpts);
        if (String(html).startsWith('{"oper": ')) {
          return send(res, 502, { error: 'ViewShablon: ' + html });
        }
        // пустая страница или не HTML — повторить (первый GET портала всегда пуст)
        if (!String(html).trim() || String(html).indexOf('<') < 0) continue;
        if (edo.collectShablonFormFields(html).length) break;
      }
      // ✅ T37-C: диагностика — последний HTML страницы перед сохранением
      try {
        const logsDir = path.join(__dirname, '..', '..', 'logs');
        fs.mkdirSync(logsDir, { recursive: true });
        fs.writeFileSync(path.join(logsDir, 'edo_viewshablon_save_last.html'), String(html), 'utf8');
      } catch (e) { /* диагностика не должна ломать алгоритм */ }
      const pageFields = edo.collectShablonFormFields(html);
      if (!pageFields.length) {
        return send(res, 502, { error: 'ViewShablon: портал вернул пустую страницу после ' + maxAttempts + ' запросов (баг портала ВАЗ). Повторите позже' });
      }

      // ✅ T112 (v2): KOMY — скрытое поле адресата; портал возвращает его с
      // ФАМИЛИЕЙ ТЕКСТОМ, а принимает ПУСТЫМ (= «адресат не менять») или
      // ЧИСЛОВЫМ КОДОМ (справочник addr_frm_persons). Текст фамилии кодом
      // не разрешается — портал затирает «кому адресовано». Здесь правится
      // только текст письма — адресат не меняется, KOMY уходит пустым
      // (как в захвате POST браузера), остальные поля — со страницы.
      for (const p of pageFields) {
        if (String(p[0]).toUpperCase() === 'KOMY') p[1] = '';
      }
      // --- VBA: SaveTemplateToPortal(d_kod, LETTER_content, username, password, ...) ---
      let okSaved = false;
      try {
        okSaved = await edo.saveTemplateToPortal(
          kod,                                                          // d_kod
          letter,                                                       // LETTER_content (из модала)
          cfg.username, cfg.password,
          Object.assign({}, edoOpts, { fields: pageFields })
        );
      } catch (e) {
        return send(res, 502, { error: 'Ошибка сохранения текста СЗ: ' + e.message });
      }
      // VBA: SaveTemplateToPortal = (HttpReq.status = 200)
      if (!okSaved) {
        return send(res, 502, { error: 'Портал вернул статус, отличный от 200' });
      }
      send(res, 200, { ok: true });
    } catch (e) {
      console.error('[POST_SAVE_SZ_TEMPLATE] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T44 → [ПОСТАВКА 194]: POST_OPEN_SZ_BROWSER — «Открыть сайт с
  // документом» (СЗ). Раньше документ открывался на СЕРВЕРЕ через
  // puppeteer-core (browser.exe --app=URL + Basic-аутентификация через
  // page.authenticate) — это ДОРОГО по ресурсам (запуск отдельного
  // экземпляра браузера с собственным профилем на каждый клик «Откр.»).
  // Теперь маршрут ТОЛЬКО строит ссылку и отдаёт её клиенту: карточку
  // документа открывает БРАУЗЕР ПО УМОЛЧАНИЮ на машине пользователя
  // (window.open на клиенте — обычная вкладка, авторизация браузера
  // стандартная). Браузер автоматизации остался ТОЛЬКО у накладной М-15
  // (POST_OPEN_NAKL_BROWSER — там нужен автопоиск по номеру).
  // VBA-прототип CommandButton9_Click:
  //   targetUrl = "https://tportal.vaz.ru/kisp/main.aspx?d_kod=" & szTransportID
  //   ie.Navigate targetUrl (+ AuthPopup)
  // d_kod = toSzTransportID (СЗ на транспорт) или toSzSbId (СЗ в СБ).
  // ========================================================================
  async POST_OPEN_SZ_BROWSER(req, res) {
    try {
      const d = await parseBody(req);
      const kod = String(d.d_kod || '').trim();
      // VBA (CommandButton9): If transOp.szTransportID = "" Then «Письмо не создано»
      if (!kod) return send(res, 400, { error: 'Документ не создан' });
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      // ✅ [ПОСТАВКА 194]: docs_url — ПУБЛИЧНЫЙ адрес просмотра (дефолт
      // tportal.vaz.ru/kisp/main.aspx?d_kod=; прежний docs.vaz.ru наружу
      // не публикуется). Учётные данные НЕ нужны самой ссылке: портал
      // запросит Basic-аутентификацию в открывшемся браузере — сервер
      // за пользователя логин/пароль больше не подставляет (браузер по
      // умолчанию сам хранит учётные данные в своей связке).
      const targetUrl = String(cfg.docs_url || 'https://tportal.vaz.ru/kisp/main.aspx?d_kod=') +
        encodeURIComponent(kod);
      send(res, 200, { ok: true, url: targetUrl });
    } catch (e) {
      console.error('[POST_OPEN_SZ_BROWSER] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T44: POST_OPEN_NAKL_BROWSER — «Открыть сайт с документом» (М-15).
  // ПОЛНЫЙ АНАЛОГ референса nak_M_15 POST /api/open-in-yandex: портал
  // SIPORA (tportal.vaz.ru/sipora/ou38) открывается в Яндекс Браузере,
  // номер накладной вводится в поле A-F-SB01_NOMWB, клик по кнопке
  // поиска _findsub. Номера на форме через «, » (или «0») — для поиска
  // берётся первый; пусто/«0» — сайт открывается без поиска.
  // ========================================================================
  async POST_OPEN_NAKL_BROWSER(req, res) {
    try {
      const d = await parseBody(req);
      const raw = String(d.nomer || '').trim();
      const first = raw.split(',')[0].trim();
      const nomer = (first && first !== '0') ? first : '';
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      const targetUrl = sipora.getBaseUrl(cfg);
      // Референс: waitForSelector('#A-F-SB01_NOMWB') -> click(clickCount:3)
      // -> type(waybillNumber) -> click('#_findsub')
      const fill = nomer
        ? { selector: '#A-F-SB01_NOMWB', value: nomer, searchButton: '#_findsub' }
        : null;
      const out = await browserLauncher.openDocument(targetUrl, {
        username: cfg.username,
        password: cfg.password,
        fill
      });
      // ✅ T46: warning (нет связи с сайтом / окно закрыто) — в ответ
      // клиенту с кодом 200, НЕ исключение: сервер продолжает работу
      const resp = { ok: true, url: targetUrl, searched: !!fill, nomer: nomer };
      if (out.warning) resp.warning = out.warning;
      send(res, 200, resp);
    } catch (e) {
      console.error('[POST_OPEN_NAKL_BROWSER] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },
  // ========================================================================
  // ✅ T47: POST_DELETE_SZ — «Удалить СЗ» (красный крестик у строк СЗ).
  // Алгоритм (по пользователю): 1) простой GET-запрос в систему ВАЗ
  //   https://tportal.vaz.ru/kisp/document_delete.aspx?d_kod=<id>
  // (Basic-аутентификация, как во всех запросах к порталу);
  // ✅ [ПОСТАВКА 193]: прежде удаление шло на https://docs.vaz.ru/
  // document_delete.aspx?d_kod= — хост docs.vaz.ru НЕ публикуется наружу
  // (существует только во внутренней сети АВТОВАЗа), из внешнего
  // интернета удаление не проходило. Рабочий публичный эндпоинт — тот же
  // хост tportal.vaz.ru, что у создания/редактирования СЗ; адрес вынесен
  // в настройки (config/edo.json → delete_url, см. edoPortal.getDeleteUrl).
  // Пустое delete_url в файле = откат на адрес от docs_url (внутри сети ВАЗ).
  // 2) при успехе — очистка полей СЗ в transport_oper:
  //    СЗ на транспорт: sz_transport_id / sz_transport_nomer / sz_transport_data;
  //    СЗ в СБ:         sz_sb_id / sz_sb_otgruzka / sz_sb_otgruzka_data;
  //    ✅ [ПОСТАВКА 056] СЗ на отв. хранение: sz_hr_id / sz_hr_nomer / sz_hr_data;
  // 3) интерфейс обновляется через WS; поля строки очищает клиент.
  // ВАЖНО: при ошибке портала БД НЕ очищается (документ остаётся и в
  // системе ВАЗ, и в базе — можно повторить попытку после восстановления
  // связи). id СЗ берётся из БД, а не из тела запроса — защита от
  // рассинхрона интерфейса.
  // ========================================================================
  async POST_DELETE_SZ(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      // ✅ [ПОСТАВКА 056]: tip 'hr' — СЗ на передачу на ответственное хранение
      // ✅ [ПОСТАВКА 062]: tip 'oborud' — СЗ на транс. по дост. оборуд.;
      // tip 'propusk' — СЗ о пропуске лег. транспорта
      const tipRaw = String(d.tip || 'transport').trim();
      const tip = tipRaw === 'sb' ? 'sb'
        : (tipRaw === 'hr' ? 'hr'
          : (tipRaw === 'oborud' ? 'oborud'
            : (tipRaw === 'propusk' ? 'propusk' : 'transport')));
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get('SELECT * FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });
      const fieldId = tip === 'sb' ? oper.sz_sb_id
        : (tip === 'hr' ? oper.sz_hr_id
          : (tip === 'oborud' ? oper.sz_oborud_id
            : (tip === 'propusk' ? oper.sz_propusk_id : oper.sz_transport_id)));
      if (String(fieldId || '').trim() === '') {
        return send(res, 400, { error: tip === 'sb' ? 'СЗ в СБ об отгрузке не создана'
          : (tip === 'hr' ? 'СЗ на передачу на ответственное хранение не создана'
            : (tip === 'oborud' ? 'СЗ на транс. по дост. оборуд. не создана'
              : (tip === 'propusk' ? 'СЗ о пропуске лег. транспорта не создана'
                : 'Письмо не создана'))) });
      }
      const kod = String(fieldId).trim();
      // ID из интерфейса, если передан, должен совпадать с базой
      if (d.d_kod && String(d.d_kod).trim() !== kod) {
        return send(res, 409, { error: 'ID СЗ в интерфейсе не совпадает с базой — обновите операцию (F5) и повторите' });
      }
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }
      // ✅ [ПОСТАВКА 193]: адрес удаления — edo.getDeleteUrl(cfg):
      // дефолт tportal.vaz.ru/kisp/document_delete.aspx?d_kod= (публичный
      // эндпоинт — docs.vaz.ru наружу не публикуется); пустой delete_url
      // в файле = прежний адрес от docs_url (внутри сети ВАЗ)
      const delUrl = edo.getDeleteUrl(cfg) + encodeURIComponent(kod);
      let body;
      try {
        body = await edo.sendGetRequest(cfg.username, cfg.password, delUrl,
          { rejectUnauthorized: cfg.reject_unauthorized });
      } catch (e) {
        return send(res, 502, { error: 'Ошибка соединения с системой ВАЗ: ' + e.message });
      }
      // sendGetRequest при статусе != 200 возвращает {"oper":"ERR","message":"HTTP Status N"}
      const head = String(body).slice(0, 200);
      if (/"oper":\s*"ERR"/.test(head)) {
        const st = (/HTTP Status (\d+)/.exec(head) || [])[1] || '?';
        return send(res, 502, { error: 'Система ВАЗ отказала в удалении (HTTP ' + st + '). СЗ не удалена, база не очищена' });
      }
      // ✅ [ПОСТАВКА 193]: портал отвечает HTTP 200 даже при ОТКАЗЕ удаления
      // — в теле window.alert("Удалить запись не удалось!<причина>"; реальный
      // кейс: документ подписан цифровой подписью, ORA-20013). Успехом
      // считается только «Запись удалена.»; при отказе БД НЕ очищается
      // (документ остаётся в системе ВАЗ — синхрон с базой сохраняется).
      const parsed = edo.parseDeleteResponse(body);
      if (!parsed.ok) {
        return send(res, 502, { error: 'Система ВАЗ отказала в удалении: ' + parsed.message + '. СЗ не удалена, база не очищена' });
      }
      try {
        const logsDir = path.join(__dirname, '..', '..', 'logs');
        fs.mkdirSync(logsDir, { recursive: true });
        fs.writeFileSync(path.join(logsDir, 'edo_document_delete_last.html'), String(body), 'utf8');
      } catch (e) { /* диагностика не должна ломать алгоритм */ }
      // Очистка полей СЗ в БД (как до создания письма)
      if (tip === 'sb') {
        await db.run('UPDATE transport_oper SET sz_sb_id = \'\', sz_sb_otgruzka = \'\', sz_sb_otgruzka_data = \'\' WHERE id = ?', [transId]);
      } else if (tip === 'hr') {
        await db.run('UPDATE transport_oper SET sz_hr_id = \'\', sz_hr_nomer = \'\', sz_hr_data = \'\' WHERE id = ?', [transId]);
      } else if (tip === 'oborud') {
        // ✅ [ПОСТАВКА 062]: СЗ на транс. по дост. оборуд.
        await db.run('UPDATE transport_oper SET sz_oborud_id = \'\', sz_oborud_nomer = \'\', sz_oborud_data = \'\' WHERE id = ?', [transId]);
      } else if (tip === 'propusk') {
        // ✅ [ПОСТАВКА 062]: СЗ о пропуске лег. транспорта
        await db.run('UPDATE transport_oper SET sz_propusk_id = \'\', sz_propusk_nomer = \'\', sz_propusk_data = \'\' WHERE id = ?', [transId]);
      } else {
        await db.run('UPDATE transport_oper SET sz_transport_id = \'\', sz_transport_nomer = \'\', sz_transport_data = \'\' WHERE id = ?', [transId]);
      }
      // WS: список операций (sz_*) обновится у всех клиентов
      const deps = new Set(getDependencies('transportOps.list'));
      wsManager.notifyWithDependencies(deps, 'update', transId);
      send(res, 200, { ok: true, d_kod: kod, tip });
    } catch (e) {
      console.error('[POST_DELETE_SZ] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },


  // ========================================================================
  // ✅ T37-B: GET_SZ_INFO — данные СЗ выбранной операции для вкладки
  // «Документы»: sz_transport_id/nomer/data из transport_oper (как в VBA —
  // хранятся в записи Транспортные_операции), ссылка на файл заявки в папке
  // «отгрузка» (public/uploads/sz, имя вычисляется по VBA) и адрес карточки
  // документа в ИДО (tportal.vaz.ru/kisp/main.aspx?d_kod=ID, VBA CommandButton9; ✅ [ПОСТАВКА 194]).
  // ========================================================================
  async GET_SZ_INFO(req, res, url) {
    try {
      const transId = url.searchParams.get('id_transporta');
      if (!transId) return send(res, 400, { error: 'id_transporta не указан' });

      const oper = await db.get(`
        SELECT t.id, t.napravlenie, t.id_firma, t.otgruzka_data,
               t.sz_transport_id, t.sz_transport_nomer, t.sz_transport_data,
               f.naimenovanie AS firma_name
        FROM transport_oper t
        LEFT JOIN firmy f ON f.id_firmy = t.id_firma
        WHERE t.id = ?
      `, [transId]);
      if (!oper) return send(res, 200, null);

      const toRuDate = (v) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
        return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '').trim();
      };
      const isSending = String(oper.napravlenie || '').trim() === 'Исходящая';
      const AVTOVAZ = 'АО "АВТОВАЗ"';
      const sSender = isSending ? AVTOVAZ : (oper.firma_name || '');
      const sReceiver = isSending ? (oper.firma_name || '') : AVTOVAZ;
      const sDate = toRuDate(oper.otgruzka_data);
      const fileName = szExcel.buildFileName(sSender, sReceiver, sDate);

      const cfg = edo.loadEdoConfig();
      let fileUrl = '';
      if (oper.sz_transport_id) {
        try {
          const p = path.join(__dirname, '..', '..', 'public', 'uploads', 'sz', fileName);
          if (fs.existsSync(p)) fileUrl = '/uploads/sz/' + encodeURIComponent(fileName);
        } catch (e) { /* нет доступа к диску — без ссылки на файл */ }
      }

      send(res, 200, {
        id_sz: oper.sz_transport_id || '',
        d_nom: oper.sz_transport_nomer || '',
        date_doc: oper.sz_transport_data || '',
        file_name: oper.sz_transport_id ? fileName : '',
        file_url: fileUrl,
        edo_url: oper.sz_transport_id ? (cfg.docs_url + encodeURIComponent(oper.sz_transport_id)) : ''
      });
    } catch (e) {
      console.error('[GET_SZ_INFO] Error:', e.message);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ T38: СОЗДАНИЕ НАКЛАДНЫХ М-15 В СИСТЕМЕ ВАЗ (SIPORA tportal.vaz.ru)
  // ПОЛНЫЙ ПОРТ VBA cmdAddNakl_M15_Click (frmTransportOper) + modNaklad.Add:
  //   1) guard-и: цех-изготовитель (txtCexIzgot); код получателя
  //      (tfSupplierCode, «нет данных» = не указан); дата отгрузки
  //      (txtOtgruzkaData); наличие позиций (ListCount <= 1);
  //   2) группировка позиций по основанию (договору, col 18 = DogOsnov):
  //      без основания — в список пропущенных; нулевое количество — мимо;
  //      оснастка с «/» РАЗДЕЛЯЕТСЯ на ДВЕ позиции с полным количеством
  //      (VBA: art1 = слева от «/»; art2 = Left(левая, Len(левая) -
  //      Len(правая)) & правая, а если правая длиннее — она целиком);
  //   3) по каждой группе (порядок словаря = порядок вставки, как VBA
  //      dict.Keys) — sipora.add: lookup отправителя/получателя/поставщика
  //      (1F010)/основания + номенклатуры артикулов; удаление существующих
  //      накладных (дата+отпр+получ); /ins/mask/A; повторная загрузка
  //      (SB01_NOMWB + SB01_RECID); /ins/mask/B на каждую позицию;
  //      [ПОСТАВКА 038] проверка номенклатуры артикула (lookup KMPN) —
  //      по ПЕРСОНАЛЬНОМУ цеху позиции плана (колонка «Цех изг.» таблицы
  //      «Список позиций на отправку», COALESCE(NULLIF(cz.ceh,''),
  //      p.cex_zatrat)); пусто у позиции — цех операции (toCexIzgot).
  //      ЗАГОЛОВОК накладной — по-прежнему цех операции (toCexIzgot);
  //   4) поля формы: номера через «, » (или «0») + дата отгрузки —
  //      в VBA кнопка заполняет txtFormM15UPD/_D, а в таблицу пишет
  //      СОХРАНЕНИЕ ФОРМЫ; в веб-версии поля заполняет клиент из ответа,
  //      запись в transport_oper.form_m15upd — при сохранении операции
  //      (клиент собирает композит «номера от дата» как VBA).
  // Учётные данные: config/edo.json (те же E4/E5, что у ЭДО);
  // адрес SIPORA — cfg.sipora_url (по умолчанию
  // https://tportal.vaz.ru/sipora/ou38 — Const BASE_URL из VBA).
  // ========================================================================
  async POST_CREATE_M15(req, res) {
    try {
      const d = await parseBody(req);
      const transId = String(d.id_transporta || '').trim();
      // VBA: выбор операции проверяется на форме; в веб — id_transporta
      if (!transId) return send(res, 400, { error: 'Транспортная операция не выбрана' });
      const oper = await db.get('SELECT * FROM transport_oper WHERE id = ?', [transId]);
      if (!oper) return send(res, 404, { error: 'Транспортная операция не выбрана' });

      // --- Учётные данные портала (VBA: лист «настройки», E4/E5) ---
      const cfg = edo.loadEdoConfig();
      if (!cfg.username || !cfg.password) {
        return send(res, 500, { error: 'Не заданы учётные данные портала ЭДО (config/edo.json: username, password)' });
      }

      // --- 1. Общие параметры (VBA: senderCode/receiverCode/shippingDate) ---
      // VBA: senderCode = Me.txtCexIzgot.text
      const senderCode = String(oper.cex_izgot || '').trim();
      if (!senderCode) {
        return send(res, 400, { error: 'Не указан цех-изготовитель' });
      }
      // VBA: receiverCode = Me.tfSupplierCode.Caption (код фирмы-поставщика)
      const firmaRow = oper.id_firma
        ? await db.get('SELECT kod FROM firmy WHERE id_firmy = ?', [oper.id_firma])
        : null;
      const receiverCode = firmaRow ? String(firmaRow.kod || '').trim() : '';
      if (!receiverCode || receiverCode === 'нет данных') {
        return send(res, 400, { error: 'Не указан код получателя' });
      }
      // VBA: shippingDate = Me.txtOtgruzkaData.text (текст ДД.ММ.ГГГГ)
      const toRuDate = (v) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
        return m ? m[3] + '.' + m[2] + '.' + m[1] : String(v || '').trim();
      };
      const shippingDate = toRuDate(oper.otgruzka_data);
      if (!shippingDate) {
        return send(res, 400, { error: 'Не указана дата отгрузки' });
      }
      // ISO для input type=date на вкладке (веб-БД — ISO)
      const toIsoDate = (v) => {
        const s = String(v || '').trim();
        const ru = /(\d{2})\.(\d{2})\.(\d{4})/.exec(s);
        if (ru) return ru[3] + '-' + ru[2] + '-' + ru[1];
        const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
        return iso ? iso[1] + '-' + iso[2] + '-' + iso[3] : '';
      };
      const dataIso = toIsoDate(oper.otgruzka_data) || shippingDate;

      // VBA: throughWhom = cbFIO_Vodit; transNum = cblblGosN (перевозчик операции)
      let throughWhom = '', transNum = '';
      if (oper.id_perevozchik) {
        const pv = await db.get('SELECT fio_vodit, gos_n FROM perevozchik WHERE id = ?', [oper.id_perevozchik]);
        if (pv) { throughWhom = String(pv.fio_vodit || ''); transNum = String(pv.gos_n || ''); }
      }
      const postCode = '1F010';   // VBA Const postCode = "1F010"
      const typeMove = '1';       // VBA typeMove = "1"
      const trailNum = '';        // VBA trailNum = ""

      // --- 3. Проверка наличия позиций (VBA ListCount <= 1) ---
      // VBA-колонки списка: 1 = № чертежа (osnastka), 5 = Годн,шт (no_br),
      // 6 = Брак,шт (yes_br), 18 = Док. осн. (DogOsnov) — BuildTransportArray.
      // ✅ T55: добавлены os.naimenovanie (наименование из БД — уйдёт в М-15
      // вместо имени из справочника SIPORA), gz.kolvo_zagotovok («Кол-во
      // заготовок», T24B) и параметры раскроя плана (лист/пруток).
      // [ПОСТАВКА 038] добавлен ПЕРСОНАЛЬНЫЙ цех позиции ceh_izg — та же
      // формула и тот же JOIN, что в таблице «Список позиций на отправку»
      // вкладки «Детали груза» (syntheticTables transportOps.poz):
      //   COALESCE(NULLIF(cz.ceh, ''), p.cex_zatrat)  — КОД цеха (ceh, не id),
      //   откат на plan.cex_zatrat, если в справочнике cex_zatrat нет строки
      const poz = await db.all(
        'SELECT os.nomer_chertezha, os.naimenovanie, ' +
        'COALESCE(gz.kolvo_no_br, 0) AS kolvo_no_br, ' +
        'COALESCE(gz.kolvo_yes_br, 0) AS kolvo_yes_br, gz.kolvo_zagotovok, ' +
        'gz.tip_gruza, ' + // ✅ T57: персональный тип груза позиции
        'pp.dog_osnov, ' +
        'p.list_dlina, p.list_shirina, p.list_tolshina, p.prutok_dlina, ' +
        'os.dlina, os.shirina, os.vysota, os.ves_zag, ' +
        'COALESCE(NULLIF(cz.ceh, \'\'), p.cex_zatrat) AS ceh_izg ' + // [ПОСТАВКА 038]
        'FROM gryz_poz gz ' +
        'JOIN plan_perevozok pp ON gz.id_plana = pp.id ' +
        'LEFT JOIN plan p ON pp.id_plana = p.id ' +
        'LEFT JOIN osnastka os ON p.id_osnastka = os.id ' +
        'LEFT JOIN cex_zatrat cz ON p.cex_zatrat = cz.id ' + // [ПОСТАВКА 038]
        'WHERE gz.id_transporta = ?',
        [transId]
      );
      if (!poz.length) {
        return send(res, 400, { error: 'Нет позиций в списке транспортной операции!' });
      }

      // VBA SafeConvertToDouble: текст в число, пусто/ошибка -> 0
      const safeDouble = (v) => {
        if (v == null) return 0;
        const s = String(v).trim();
        if (s === '') return 0;
        const n = parseFloat(s.replace(',', '.'));
        return isNaN(n) ? 0 : n;
      };

      // ✅ T55: КОЛИЧЕСТВО позиции М-15 — по типу груза операции:
      //   'tara' (отдельные заготовки) — годн + брак (как в VBA);
      //   'listy' / 'prutki'           — «Кол-во заготовок»: ручное
      //       gz.kolvo_zagotovok (>0), иначе АВТО-раскрой теми же формулами,
      //       что POST_CALC_TARA (лист — гильотина, припуск 4 мм; пруток —
      //       припуск 5 мм); параметры раскроя не заданы -> штучная
      //       (годн + брак) + предупреждение в итоговом сообщении.
      // T56: 'smesh' — тип каждой позиции по её параметрам (лист > пруток > штучная).
      const vidRaw = String(oper.vid_gruza || '').trim();
      // T56: 'smesh' (смешанный) — тип каждой позиции определяется в m15QtyFor
      const vidGruza = (vidRaw === 'smesh' || VID_GRUZA_LIST.includes(vidRaw)) ? vidRaw : 'tara';
      const m15Warnings = [];
      const m15QtyFor = (row) => {
        const pieces = safeDouble(row.kolvo_no_br) + safeDouble(row.kolvo_yes_br);
        // ✅ T57: тип позиции — ПЕРСОНАЛЬНЫЙ (gryz_poz.tip_gruza, 3 типа);
        // пусто — совместимость: старая логика по vid_gruza операции/параметрам
        let vidRow = String(row.tip_gruza || '').trim();
        if (!['listy', 'prutki', 'zagotovki'].includes(vidRow)) {
          vidRow = vidGruza;
          if (vidRow === 'smesh') {
            const hasListPoz = safeDouble(row.list_dlina) > 0 && safeDouble(row.list_shirina) > 0 && safeDouble(row.list_tolshina) > 0;
            vidRow = hasListPoz ? 'listy' : (safeDouble(row.prutok_dlina) > 0 ? 'prutki' : 'tara');
          }
        }
        // zagotovki (отдельные заготовки) = прежний 'tara': годн + брак
        if (vidRow === 'tara' || vidRow === 'zagotovki') return pieces;
        const manual = safeDouble(row.kolvo_zagotovok);   // T24B: ручное «Кол-во заготовок»
        if (manual > 0) return manual;
        if (vidRow === 'listy') {
          const SL = safeDouble(row.list_dlina), SW = safeDouble(row.list_shirina), ST = safeDouble(row.list_tolshina);
          const DL = safeDouble(row.dlina), DW = safeDouble(row.shirina);
          if (SL > 0 && SW > 0 && ST > 0 && DL > 0 && DW > 0) {
            const pa = DL + LIST_PRIPUSK_MM, pb = DW + LIST_PRIPUSK_MM;
            const nA = Math.floor(SL / pa) * Math.floor(SW / pb);   // ориентация 1
            const nB = Math.floor(SL / pb) * Math.floor(SW / pa);   // ориентация 2
            const perSheet = Math.max(nA, nB);
            if (perSheet > 0) return Math.ceil(pieces / perSheet);
          }
          m15Warnings.push((row.nomer_chertezha || 'Позиция') + ': нет параметров листа — количество = годн+брак');
          return pieces;
        }
        const BL = safeDouble(row.prutok_dlina), DLp = safeDouble(row.dlina);
        if (BL > 0 && DLp > 0) {
          const perBar = Math.floor(BL / (DLp + PRUTOK_PRIPUSK_MM));
          if (perBar > 0) return Math.ceil(pieces / perBar);
        }
        m15Warnings.push((row.nomer_chertezha || 'Позиция') + ': нет параметров прутка — количество = годн+брак');
        return pieces;
      };

      // --- 4. Группировка по basisNum + сбор пропущенных (VBA 1:1) ---
      const groups = new Map();          // basisPos -> [{art, qty, name}]
      let missingBasisList = '';
      for (const row of poz) {
        const artRaw = String(row.nomer_chertezha == null ? '' : row.nomer_chertezha);
        // ✅ T55: количество — по типу груза (см. m15QtyFor)
        const totalQty = m15QtyFor(row);
        if (totalQty <= 0) continue;     // VBA GoTo nextRow
        const basisPos = String(row.dog_osnov == null ? '' : row.dog_osnov);
        if (!basisPos) {
          // Запоминаем пропущенные артикулы для отчёта (VBA 1:1)
          missingBasisList = missingBasisList ? missingBasisList + ', ' + artRaw : artRaw;
          continue;
        }
        if (!groups.has(basisPos)) groups.set(basisPos, []);
        const colPos = groups.get(basisPos);
        // ✅ T55: наименование детали — из БД (osnastka.naimenovanie по
        // чертёжному номеру грузовой позиции); пустое — в М-15 уйдёт имя
        // из справочника номенклатуры SIPORA (прежнее поведение)
        const posName = String(row.naimenovanie == null ? '' : row.naimenovanie).trim();
        // [ПОСТАВКА 038] персональный цех позиции для ПРОВЕРКИ номенклатуры
        // (lookup KMPN при добавлении позиции в созданную накладную) —
        // «Цех изг.» этой грузовой позиции в плане; пусто — цех операции
        // (toCexIzgot), прежнее поведение. Обе половины оснастки с «/» —
        // одна и та же позиция плана, цех у них общий.
        const posCex = String(row.ceh_izg == null ? '' : row.ceh_izg).trim() || senderCode;
        // VBA: slashPos = InStr(artRaw, "/") — InStr 1-базная, 0 = не найдено
        const slashPos = artRaw.indexOf('/');
        if (slashPos !== -1) {
          const leftPart = artRaw.slice(0, slashPos);
          const rightPart = artRaw.slice(slashPos + 1);
          const art1 = leftPart;
          // VBA: If Len(leftPart) >= Len(rightPart) Then
          //        art2 = Left(leftPart, Len(leftPart) - Len(rightPart)) & rightPart
          //      Else art2 = rightPart
          let art2;
          if (leftPart.length >= rightPart.length) {
            art2 = leftPart.slice(0, leftPart.length - rightPart.length) + rightPart;
          } else {
            art2 = rightPart;
          }
          const qty = String(totalQty);  // VBA CStr(totalQty) — обе позиции с ПОЛНЫМ количеством
          colPos.push({ art: art1, qty, name: posName, cex: posCex });
          colPos.push({ art: art2, qty, name: posName, cex: posCex });
        } else {
          colPos.push({ art: artRaw, qty: String(totalQty), name: posName, cex: posCex });
        }
      }

      // --- 5. Если нет ни одной группы (VBA 1:1) ---
      if (groups.size === 0) {
        const msgNoBasis = missingBasisList
          ? 'Нет позиций с указанным основанием (basisNum).\nПропущенные артикулы: ' + missingBasisList
          : 'Нет позиций с ненулевым количеством!';
        return send(res, 400, { error: msgNoBasis });
      }

      // --- 6. Создание накладных по группам (VBA: For Each vKey In dict.Keys) ---
      const resultNaklNumbers = [];
      const errorsList = [];
      for (const [basisNumGroup, colGroup] of groups) {
        const arts = colGroup.map(x => x.art);
        const qtys = colGroup.map(x => x.qty);
        const r = await sipora.add(cfg, {
          senderCode, receiverCode, postCode, basisNum: basisNumGroup,
          shippingDate, throughWhom, typeMove, transNum, trailNum,
          pozArticuls: arts, pozQuantities: qtys,
          pozNames: colGroup.map((x) => x.name || ''),  // ✅ T55: наименования из БД
          // [ПОСТАВКА 038] персональные цехи позиций (проверка номенклатуры
          // KMPN при добавлении позиции в накладную — по «Цех изг.» позиции
          // плана); заголовок накладной — по-прежнему senderCode (toCexIzgot)
          pozCexes: colGroup.map((x) => x.cex || '')
        });
        if (r.number) resultNaklNumbers.push(r.number);
        else errorsList.push('Основание «' + basisNumGroup + '»: ' + (r.error || ''));
      }

      // --- 7. Поля формы (VBA: только успешные; иначе «0») ---
      const numbers = resultNaklNumbers.join(', ');

      // --- 8. Итоговое сообщение с полными причинами (VBA finalMsg) ---
      const successCount = resultNaklNumbers.length;
      let finalMsg = 'Создано накладных: ' + successCount + ' из ' + groups.size;
      if (numbers) finalMsg += '. Номера: ' + numbers;
      if (missingBasisList) finalMsg += '. Позиции пропущены из-за отсутствия основания (basisNum): ' + missingBasisList;
      // ✅ T55: предупреждения о количестве (listy/prutki без параметров раскроя)
      if (m15Warnings.length) finalMsg += '. Количество: ' + [...new Set(m15Warnings)].join('; ');
      if (errorsList.length) finalMsg += '. Ошибки при создании накладных: ' + errorsList.join('\n');
      // VBA: ok, если нет ошибок и пропущенных; иначе warning
      const msgType = (errorsList.length === 0 && !missingBasisList) ? 'success' : 'warning';

      return send(res, 200, {
        numbers,                       // '' если ни одной — клиент ставит «0»
        data_ru: shippingDate,         // ДД.ММ.ГГГГ — для композита «номера от дата»
        data_iso: dataIso,             // для input type=date
        created: successCount,
        total: groups.size,
        missing: missingBasisList,
        errors: errorsList,
        warnings: [...new Set(m15Warnings)],   // ✅ T55
        message: finalMsg,
        message_type: msgType
      });
    } catch (e) {
      console.error('[POST_CREATE_M15] Error:', e.message);
      return send(res, 500, { error: e.message });
    }
  }
});