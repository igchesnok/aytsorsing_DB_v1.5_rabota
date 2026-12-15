// ============================================================
// src/routes/reportRoutes.js
// ОТЧЁТЫ: кнопка «Таблица движения оснастки Аутсорсинг» (блок «Отчеты» главной страницы)
//   GET /api/reports/flat-table-filters — годы плана + фирмы для фильтров
//   GET /api/reports/flat-table         — выборка + Excel + HTML-предпросмотр
//
// Структура отчёта (t115 — агрегация по позиции плана):
//   1 строка = 1 ПОЗИЦИЯ ПЛАНА; движение по всем её грузовым позициям
//   (gryz_poz) агрегируется в событийных колонках одной строки;
//   УХОД (отправка)    = шаг №1 маршрута (сейчас тип OUT_BL «Отправка заготовки»);
//   ПРИХОД             = ПОСЛЕДНИЙ шаг маршрута (сейчас тип IN_GOOD «Получение
//                        готовой продукции»);
//   промежуточные шаги (полуфабрикаты IN_PF/OUT_PF, ТО IN_TO/OUT_TO,
//   доработка брака OUT_REW) в плоскую таблицу НЕ попадают;
//   текстовые события — ПЕРЕЧИСЛЕНИЕМ «;» + перенос строки (хронологически):
//     • «Дата отправки» — все даты отправок грузовых позиций (20 шт, 30, 50...);
//     • «Дата прихода»  — все даты приёмок готовой продукции (50, 50 или 100);
//     • «№ УПД/акта» и «Дата УПД/АКТА» — документы оплаты позиции
//       (один документ по нескольким грузовым позициям выводится 1 раз);
//   числовые показатели — СУММОЙ по грузовым позициям:
//     • «Кол-во отправки» = Σ kolvo_no_br отправок (20+30+50 = 100);
//     • «Кол-во прихода»  = Σ kolvo_no_br приёмок (50+50 = 100);
//     • «Сумма по УПД/АКТУ, ₽» = Σ summa_k_oplate всех платежек позиции
//       (аванс и окончательный расчёт — t104);
//     • «Кол-во по УПД» = Σ количеств ПРИХОДОВ, закрытых УПД/актом
//       (УПД закрывает приход готовой продукции — t60);
//     • «Стоимость отправки» = Стоимость фирмы (₽ за 1 деталь из КП) ×
//       × «Кол-во отправки»;
//   позиция плана без событий → одна строка с пустыми событийными колонками;
//   Трудоёмкости и стоимости — в расчёте НА 1 ДЕТАЛЬ (шт.):
//     • Трудоёмкость ПТО = osnastka.trudoemkost_pto, н/ч на 1 деталь;
//     • Трудоёмкость фирмы = kp.trudoemkost_postavshika, н/ч на 1 деталь;
//     • Стоимость ПТО = трудоёмкость ПТО × plan.cena_pto (ставка ₽/нч) —
//       ₽ за 1 деталь (вычисляемая);
//     • Стоимость фирмы = kp.cena_postavshika — цена фирмы из КП
//       за 1 деталь без НДС;
//   приход отражается по количеству БЕЗ брака (gryz_poz.kolvo_no_br).
// [ПОСТАВКА 027] + колонка «Проект» (plan.proekt) — 5-й столбец, после
//   «Наименования» (порядок как на странице «Формирование плана производства»);
//   попадает в SQL-выборку, шапку и строки Excel; предпросмотр строится
//   из самого xlsx, поэтому новая колонка видна и в нём.
// ============================================================
const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');
const { send } = require('../utils');
const { displayDate } = require('./helpers/dateHelpers');
const { generatePreviewHTML } = require('../excelService');

const OUTPUT_DIR = path.join(__dirname, '..', '..', 'public', 'Отчеты');

// ---------- вспомогательные преобразователи ----------
function num(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = parseFloat(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
}

function round2(n) {
    return Math.round(n * 100) / 100;
}

// 'YYYY-MM-DD…' → 'DD.MM.YYYY' БЕЗ сдвига часового пояса (регэксп, не new Date)
function dt(v) {
    if (v === null || v === undefined || v === '') return '';
    const s = String(v).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}.${m[2]}.${m[1]}`;
    return s; // дата уже в другом формате — отдаём как есть
}

// Классификация события маршрута: 'send' | 'recv' | null (промежуточное)
function classifyEvent(ev) {
    const maxn = Number(ev.maxn) || 1;
    const nom = Number(ev.nom_shag) || 1;
    if (maxn > 1) {
        if (nom === 1) return 'send';        // первый шаг  = уход
        if (nom === maxn) return 'recv';     // последний шаг = приход
        return null;                          // промежуточное движение
    }
    // маршрут из одного шага — классифицируем по типу перевозки
    const tip = String(ev.id_tipa_perevozki || '').toUpperCase();
    return tip.startsWith('IN') ? 'recv' : 'send';
}

// Пустые событийные колонки (позиция плана без движения)
// [ПОСТАВКА 208] + stoim_otpravki_pto (Стоимость отправки ПТО)
// [ПОСТАВКА 213] + avans_nomer/avans_summa (№ счёта аванса, Сумма аванса)
const EMPTY_EV = {
    data_otpravki: '', kolvo_otpravki: null, stoim_otpravki: null,
    stoim_otpravki_pto: null,
    data_prihoda: '',  kolvo_prihoda: null,
    upd_nomer: '', upd_data: '', upd_summa: null, upd_kolvo: null,
    avans_nomer: '', avans_summa: null
};

module.exports = (db, wsManager) => ({

    // ====================================================================
    // GET /api/reports/flat-table-filters — значения для фильтров страницы
    // ====================================================================
    async GET_FLAT_TABLE_FILTERS(req, res) {
        try {
            const gody = (await db.all(
                'SELECT DISTINCT god FROM plan ORDER BY CAST(god AS INTEGER)'
            )).map(r => r.god);

            // Фирмы-поставщики, встречающиеся среди позиций плана (через выбранное КП)
            const firmy = await db.all(`
                SELECT DISTINCT f.id_firmy, f.naimenovanie
                FROM plan p
                JOIN kp    ON kp.id = p.id_kp
                JOIN firmy f ON f.id_firmy = kp.id_firma
                ORDER BY f.naimenovanie`);

            send(res, 200, { gody, firmy });
        } catch (e) {
            console.error('[reportRoutes.GET_FLAT_TABLE_FILTERS] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // GET /api/reports/flat-table?god=&id_firma=
    // Формирование «Таблица движения оснастки Аутсорсинг»: выборка БД → Excel → HTML-предпросмотр
    // ====================================================================
    async GET_FLAT_TABLE(req, res, url) {
        try {
            const god = (url.searchParams.get('god') || '').trim();
            const idFirma = (url.searchParams.get('id_firma') || '').trim();
            // ✅ [ПОСТАВКА 210] режим отображения: all / work / paid / plan
            const modeRaw = (url.searchParams.get('mode') || 'all').trim();
            const MODES = ['all', 'work', 'paid', 'plan'];
            const mode = MODES.includes(modeRaw) ? modeRaw : 'all';

            // ---------- 1. Позиции плана: статические колонки 1–14 ----------
            // [ПОСТАВКА 027] + p.proekt — колонка «Проект» отчёта
            let posSql = `
                SELECT p.id AS plan_id, p.god, p.plan_god_kolvo, p.cena_pto, p.zak_pto,
                       o.nomer_chertezha, o.naimenovanie, o.trudoemkost_pto,
                       p.proekt,
                       kp.id_firma, f.naimenovanie AS firma_name,
                       kp.trudoemkost_postavshika, kp.cena_postavshika,
                       d.nom_dogovor, zk.n_zaprosa
                FROM plan p
                LEFT JOIN osnastka o   ON o.id  = p.id_osnastka
                LEFT JOIN kp           ON kp.id = p.id_kp
                LEFT JOIN firmy f      ON f.id_firmy = kp.id_firma
                LEFT JOIN dogovor d    ON d.id_dogovor = kp.id_dogovor
                LEFT JOIN zapros_kp zk ON zk.id = COALESCE(kp.id_zaprosa_kp, p.zapros_kp_id)
                WHERE 1 = 1`;
            const posParams = [];
            if (god)     { posSql += ' AND TRIM(p.god) = ?'; posParams.push(god); }
            if (idFirma) { posSql += ' AND kp.id_firma = ?'; posParams.push(idFirma); }
            posSql += ' ORDER BY CAST(p.god AS INTEGER), f.naimenovanie, o.nomer_chertezha, p.id';
            const positions = await db.all(posSql, posParams);

            // «Заказ к договору» — отдельной картой (защита от дублей строк
            // при аномальном повторении позиции в заказах)
            const zdRows = await db.all(`
                SELECT pzd.id_plana, MIN(zd.nomer_zakaza) AS nomer_zakaza
                FROM poz_zakaz_dogovora pzd
                JOIN zakaz_po_dogovoru zd ON zd.id = pzd.id_zakaza_po_dogovoru
                GROUP BY pzd.id_plana`);
            const zdMap = new Map(zdRows.map(r => [r.id_plana, r.nomer_zakaza || '']));

            // ---------- 2. События: отправки/приходы ----------
            let evSql = `
                SELECT pp.id_plana, gp.id AS gp_id, gp.kolvo_no_br, gp.kolvo_yes_br,
                       sm.nom_shag, sm.id_tipa_perevozki, mx.maxn,
                       t.napravlenie, t.otgruzka_data, t.pribytie_data, t.nomer_reisa
                FROM gryz_poz gp
                JOIN plan_perevozok  pp ON pp.id = gp.id_plana
                JOIN shagi_marshruta sm ON sm.id_shag = pp.id_shag
                JOIN transport_oper  t  ON t.id = gp.id_transporta
                JOIN plan p             ON p.id = pp.id_plana
                LEFT JOIN kp            ON kp.id = p.id_kp
                JOIN (SELECT id_det, MAX(nom_shag) AS maxn
                      FROM shagi_marshruta GROUP BY id_det) mx ON mx.id_det = sm.id_det
                WHERE 1 = 1`;
            const evParams = [];
            if (god)     { evSql += ' AND TRIM(p.god) = ?'; evParams.push(god); }
            if (idFirma) { evSql += ' AND kp.id_firma = ?'; evParams.push(idFirma); }
            evSql += ' ORDER BY pp.id_plana';
            const events = await db.all(evSql, evParams);

            // ---------- 3. Оплаты (УПД/акты + авансы) ----------
            // ✅ T104: связь М:М — oplata_poz (позиция в нескольких платежках;
            // summa_k_oplate = часть суммы платежки, отнесённая позиции)
            // ✅ [ПОСТАВКА 213] авансы (tip_oplaty='avans') больше НЕ смешиваются
            // с УПД/актами: для них отдельные колонки «№ счёта аванса» и
            // «Сумма аванса» (суммирование УПД+аванс в одной колонке давало
            // задвоение аванса). Номер счёта аванса хранится в
            // oplata_rabot.nomer_akta_upd (у авансов это счёт, не УПД).
            const oplRows = await db.all(`
                SELECT opz.id_gryz_poz AS id_gryz_poz, op.id AS op_id,
                       op.tip_oplaty, op.nomer_akta_upd, op.data_sogl_akta,
                       opz.summa AS summa_k_oplate
                FROM oplata_poz opz
                JOIN oplata_rabot op ON op.id = opz.id_oplata_rabot`);
            const oplMap = new Map();
            for (const o of oplRows) {
                if (!oplMap.has(o.id_gryz_poz)) oplMap.set(o.id_gryz_poz, []);
                oplMap.get(o.id_gryz_poz).push(o);
            }

            // события по позициям (промежуточные шаги отбрасываются)
            const evByPlan = new Map();
            for (const ev of events) {
                const kind = classifyEvent(ev);
                if (!kind) continue;
                if (!evByPlan.has(ev.id_plana)) evByPlan.set(ev.id_plana, []);
                evByPlan.get(ev.id_plana).push({ ...ev, kind });
            }

            // сортировка событий внутри позиции: по дате события, отправка раньше прихода
            // (t115: сравнение по СЫРОЙ дате 'YYYY-MM-DD' — dt() даёт 'DD.MM.YYYY',
            // строковое сравнение которого ломает хронологию перечислений в ячейках)
            const evDate = ev => String((ev.kind === 'send' ? ev.otgruzka_data : ev.pribytie_data) || '');
            for (const list of evByPlan.values()) {
                list.sort((a, b) => {
                    const da = evDate(a), dbb = evDate(b);
                    if (da !== dbb) return da < dbb ? -1 : 1;
                    if (a.kind !== b.kind) return a.kind === 'send' ? -1 : 1;
                    return String(a.gp_id) < String(b.gp_id) ? -1 : 1;
                });
            }

            // ---------- 4. Сборка строк отчёта (t115: 1 строка = 1 позиция плана) ----------
            const rows = [];
            // перечисление «;» + перенос строки — даты/номера документов (t115)
            const joinEnum = arr => arr.join(';\n');
            // сумма чисел (null, если ни одного числа не было)
            const sumOf = arr => {
                let s = null;
                for (const v of arr) if (v !== null) s = (s || 0) + v;
                return s;
            };
            for (const p of positions) {
                const trudPto  = num(p.trudoemkost_pto);
                const cenaPto  = num(p.cena_pto);
                const stoimPto = (trudPto !== null && cenaPto !== null) ? round2(trudPto * cenaPto) : null;

                const base = {
                    // ✅ [ПОСТАВКА 209] id строки = id позиции плана: VirtualTable
                    // предпросмотра выделяет строки по idKey='id'; без поля все
                    // строки имели id === undefined и при клике подсвечивались ВСЕ
                    id: p.plan_id,
                    god: p.god || '',
                    firma: p.firma_name || '',
                    nomer_chertezha: p.nomer_chertezha || '',
                    naimenovanie: p.naimenovanie || '',
                    proekt: p.proekt || '', // [ПОСТАВКА 027] «Проект» (plan.proekt)
                    plan_kolvo: num(p.plan_god_kolvo),
                    trud_pto: trudPto,
                    trud_firma: num(p.trudoemkost_postavshika),
                    stoim_pto: stoimPto,
                    stoim_firma: num(p.cena_postavshika),
                    zak_pto: p.zak_pto || '',
                    nom_dogovor: p.nom_dogovor || '',
                    zakaz_dog: zdMap.get(p.plan_id) || '',
                    n_zaprosa: p.n_zaprosa || ''
                };

                const evList = evByPlan.get(p.plan_id) || [];
                if (!evList.length) {
                    // позиция без событий — одна строка с пустыми событийными колонками
                    rows.push({ ...base, ...EMPTY_EV });
                    continue;
                }

                const sendList = evList.filter(e => e.kind === 'send');
                const recvList = evList.filter(e => e.kind === 'recv');

                // --- отправки: даты перечислением, количество суммой (t115) ---
                const sendDates = sendList.map(e => dt(e.otgruzka_data)).filter(Boolean);
                const kolvoOtp  = sumOf(sendList.map(e => num(e.kolvo_no_br)));

                // --- приходы: даты перечислением, количество суммой (t115) ---
                const recvDates = recvList.map(e => dt(e.pribytie_data)).filter(Boolean);
                const kolvoPrh  = sumOf(recvList.map(e => num(e.kolvo_no_br)));

                // Стоимость отправки = Стоимость фирмы (₽ за 1 деталь) × Кол-во отправки
                const stoimOtp = (base.stoim_firma !== null && kolvoOtp !== null)
                    ? round2(base.stoim_firma * kolvoOtp) : null;

                // ✅ [ПОСТАВКА 208] Стоимость отправки ПТО = Стоимость ПТО
                // (₽ за 1 деталь) × Кол-во отправки. Считается ТОЛЬКО для строк,
                // имеющих отправку (kolvoOtp не null и > 0) — чтобы сопоставление
                // с «Стоимостью отправки» фирмы шло на одном множестве строк.
                // Итог в подвале (Excel + предпросмотр) тоже только по этим строкам.
                const stoimOtpPto = (stoimPto !== null && kolvoOtp !== null && kolvoOtp > 0)
                    ? round2(stoimPto * kolvoOtp) : null;

                // --- оплаты (УПД/акты и авансы) по всем грузовым позициям
                //     этой позиции плана ---
                // ✅ [ПОСТАВКА 213] авансы (tip_oplaty='avans') идут в ОТДЕЛЬНЫЕ
                // колонки: номер счёта аванса перечислением, сумма аванса —
                // суммой по всем связкам oplata_poz; УПД/акты
                // (okonchatelny_raschet и прочие) — как раньше, без авансов.
                const gpIds = new Set(evList.map(e => String(e.gp_id)));
                const oplAll = [];
                for (const [gid, list] of oplMap) {
                    if (gpIds.has(String(gid))) oplAll.push(...list);
                }
                const isAvans = o => String(o.tip_oplaty || '').trim().toLowerCase() === 'avans';
                const oplUpd = oplAll.filter(o => !isAvans(o));
                const oplAv  = oplAll.filter(o => isAvans(o));

                // хронология документов: по дате согласования акта, затем по id
                const byDoc = (a, b) => {
                    const da = String(a.data_sogl_akta || ''), dbb = String(b.data_sogl_akta || '');
                    if (da !== dbb) return da < dbb ? -1 : 1;
                    return Number(a.op_id) - Number(b.op_id);
                };
                oplUpd.sort(byDoc);
                oplAv.sort(byDoc);
                // документы перечислением (один документ по нескольким грузовым
                // позициям выводится один раз), суммы — по всем связкам oplata_poz (t104)
                const enumDocs = list => {
                    const seenDoc = new Set(), nomers = [], datas = [];
                    for (const o of list) {
                        if (seenDoc.has(o.op_id)) continue;
                        seenDoc.add(o.op_id);
                        const n = String(o.nomer_akta_upd || '').trim();
                        const d = dt(o.data_sogl_akta);
                        if (n) nomers.push(n);
                        if (d) datas.push(d);
                    }
                    return { nomers, datas };
                };
                const updDocs = enumDocs(oplUpd);
                const avDocs  = enumDocs(oplAv); // ✅ [ПОСТАВКА 213] счета авансов
                const updNomers = updDocs.nomers, updDatas = updDocs.datas;
                const avNomers  = avDocs.nomers;
                const updSumma = sumOf(oplUpd.map(o => num(o.summa_k_oplate)));
                const avSumma  = sumOf(oplAv.map(o => num(o.summa_k_oplate))); // сумма авансов

                // «Кол-во по УПД» = Σ количеств ПРИХОДОВ, закрытых УПД/актом
                // (УПД закрывает приход готовой продукции, а не отправку — t60)
                const updKolvo = sumOf(recvList
                    .filter(e => (oplMap.get(e.gp_id) || []).length)
                    .map(e => num(e.kolvo_no_br)));

                rows.push({
                    ...base,
                    data_otpravki:  joinEnum(sendDates),
                    kolvo_otpravki: kolvoOtp,
                    stoim_otpravki: stoimOtp,
                    stoim_otpravki_pto: stoimOtpPto, // [ПОСТАВКА 208] только для строк с отправкой
                    data_prihoda:   joinEnum(recvDates),
                    kolvo_prihoda:  kolvoPrh,
                    upd_nomer: joinEnum(updNomers),
                    upd_data:  joinEnum(updDatas),
                    upd_summa: updSumma,
                    upd_kolvo: updKolvo,
                    // ✅ [ПОСТАВКА 213] аванс отдельно от УПД/акта
                    avans_nomer: joinEnum(avNomers),
                    avans_summa: avSumma
                });
            }

            // ---------- 5. [ПОСТАВКА 210] статус позиции и фильтр по режиму ----------
            // Правила заказчика:
            //   «в плане»    — Кол-во отправки = 0 (пусто): позиция ещё не
            //                  отгружалась;
            //   «в работе»   — (Кол-во отправки − Кол-во по УПД) > 0: есть
            //                  отправка, но УПД закрыл ещё не всё отправленное;
            //   «оплачено (выполнено)» — разница = 0 (отправлено столько же,
            //                  сколько закрыто УПД; в т.ч. когда оба пусты —
            //                  0 − 0 = 0).
            // Статус кладётся в каждую строку (клиент может показывать
            // счётчики), Excel-колонок для него нет — в файл он не пишется.
            const nOr0 = v => (v === null || v === undefined || v === '' || !isFinite(Number(v))) ? 0 : Number(v);
            for (const r of rows) {
                const otp = nOr0(r.kolvo_otpravki);
                const upd = nOr0(r.upd_kolvo);
                const diff = otp - upd;
                r._status = (otp === 0) ? 'plan' : (diff > 0 ? 'work' : 'paid');
            }
            // счётчики по статусам до фильтрации (для клиента)
            const statusCounts = { all: rows.length, work: 0, paid: 0, plan: 0 };
            for (const r of rows) statusCounts[r._status]++;
            if (mode !== 'all') {
                for (let i = rows.length - 1; i >= 0; i--) {
                    if (rows[i]._status !== mode) rows.splice(i, 1);
                }
            }

            // ---------- 6. Excel ----------
            const wb = new ExcelJS.Workbook();
            wb.creator = 'Система управления производством';
            wb.created = new Date();
            const ws = wb.addWorksheet('Таблица движения оснастки Аутсорсинг', {
                views: [{ state: 'frozen', ySplit: 1 }]
            });

            // Шапка: у трудоёмкостей/стоимостей уточнено «что это за штуки» —
            // все четыре показателя считаются НА 1 ДЕТАЛЬ (t60);
            // с t115: 1 строка = 1 позиция плана, добавлена «Стоимость отправки»;
            // «Кол-во по УПД» = сумма количеств приходов, закрытых УПД/актом
            // [ПОСТАВКА 027] + колонка «Проект» — после «Наименования» (как на
            // странице плана), все последующие столбцы сдвинулись на +1
            // [ПОСТАВКА 208] + колонка «Стоимость отправки ПТО, ₽» — после
            // «Стоимости отправки, ₽» (рядом, для сопоставления фирма/ПТО);
            // колонки после 17-й сдвинулись на +1 (24 колонки)
            // ✅ [ПОСТАВКА 213] + 2 колонки аванса после «Суммы по УПД/АКТУ»:
            // «№ счёта аванса» и «Сумма аванса, ₽» — аванс больше не
            // смешивается с УПД в общих колонках (26 колонок). Пары
            // «№ документа / сумма» для УПД и аванса идут рядом.
            const HEADERS = [
                'Год плана', 'Фирма', '№ чертежа', 'Наименование', 'Проект', 'Кол-во по плану',
                'Трудоёмкость ПТО, н/ч\n(на 1 деталь)', 'Трудоёмкость фирмы, н/ч\n(на 1 деталь)',
                'Стоимость ПТО, ₽\n(на 1 деталь = трудоёмкость × ставка)', 'Стоимость фирмы, ₽\n(на 1 деталь, без НДС, из КП)',
                'Заказ ПТО', '№ договора', 'Заказ к договору', '№ запроса КП',
                'Дата отправки', 'Кол-во отправки',
                'Стоимость отправки, ₽\n(= Стоимость фирмы × Кол-во отправки)',
                'Стоимость отправки ПТО, ₽\n(= Стоимость ПТО × Кол-во отправки)',
                'Дата прихода готовой продукции', 'Кол-во прихода готовой продукции',
                '№ УПД/акта на оплату', 'Дата УПД/АКТА', 'Сумма по УПД/АКТУ, ₽',
                '№ счёта аванса', 'Сумма аванса, ₽', 'Кол-во по УПД\n(= кол-ву прихода)'
            ];
            const COLS = HEADERS.length; // 26 ([ПОСТАВКА 213] + колонки аванса)

            const thin = { style: 'thin', color: { argb: 'FFB0B0B0' } };
            const border = { top: thin, left: thin, bottom: thin, right: thin };

            const hRow = ws.getRow(1);
            hRow.values = HEADERS;
            hRow.height = 48;
            hRow.eachCell(c => {
                c.font = { bold: true, size: 10 };
                c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
                c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
                c.border = border;
            });
            ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLS } };

            // [ПОСТАВКА 027] + ширина колонки «Проект» (18), остальные — как были
            // [ПОСТАВКА 208] + ширина колонки «Стоимость отправки ПТО, ₽» (14)
            // [ПОСТАВКА 213] + ширины колонок «№ счёта аванса» (16) и
            // «Сумма аванса, ₽» (14)
            const WIDTHS = [9, 24, 17, 32, 18, 11, 12, 12, 12, 12, 18, 11, 14, 10,
                            20, 11, 14, 14, 20, 14, 18, 16, 14, 16, 14, 10];
            WIDTHS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

            // ✅ [ПОСТАВКА 213] форматы чисел: разделители тысяч показываем
            // ВСЕГДА, а дробную часть — только когда есть дробь: у целых чисел
            // хвостовой разделитель («23,» / «4,») недопустим. В Excel это
            // условный формат: [целая часть с разделителями] [;fraction] —
            // ExcelJS требует ЛИТЕРАЛЬНУЮ точку с запятой, строкой нельзя.
            //   NUM_FMT_QTY:   '#,##0.##' → '1 234' / '1 234.5' (запятая-разделитель
            //                  в отрисовке Excel рус.)
            //   NUM_FMT_HOURS: '0.###'    → '1234' / '1234.567'
            //   NUM_FMT_MONEY: '#,##0.00' → '1 234' / '1 234.56' (про копейки:
            //                  целые ₽ без «,00», но 1 234.50 → '1 234.5' —
            //                  копейки не теряются, только убран хвост
            //                  разделителя у целых)
            const NUM_FMT_QTY   = '#,##0.##';
            const NUM_FMT_HOURS = '0.###';
            const NUM_FMT_MONEY = '#,##0.##';
            // [ПОСТАВКА 027] номера колонок сдвинуты на +1 с 5-й (вставлена
            // «Проект»): кол-ва [6,16,19,23], трудоёмкости [7,8], стоимости
            // [9,10,17,22], перечисления [15,18,20,21]
            // [ПОСТАВКА 208] вставлена «Стоимость отправки ПТО, ₽» на позицию 18:
            // кол-ва [6,16,20,24], трудоёмкости [7,8], стоимости [9,10,17,18,23],
            // перечисления [15,19,21,22]
            // [ПОСТАВКА 213] «Кол-во по УПД» сдвинулась на 26; вставлены
            // «№ счёта аванса» (24, перечисление) и «Сумма аванса, ₽» (25, ₽):
            const COL_QTY  = [6, 16, 20, 26];
            const COL_HRS  = [7, 8];
            const COL_MONEY = [9, 10, 17, 18, 23, 25];
            const COL_ENUM  = [15, 19, 21, 22, 24]; // перечисления — многострочный текст

            rows.forEach((r, idx) => {
                const row = ws.getRow(idx + 2);
                row.values = [
                    r.god, r.firma, r.nomer_chertezha, r.naimenovanie,
                    r.proekt, // [ПОСТАВКА 027] «Проект»
                    r.plan_kolvo,
                    r.trud_pto, r.trud_firma, r.stoim_pto, r.stoim_firma,
                    r.zak_pto, r.nom_dogovor, r.zakaz_dog, r.n_zaprosa,
                    r.data_otpravki, r.kolvo_otpravki, r.stoim_otpravki,
                    r.stoim_otpravki_pto, // [ПОСТАВКА 208] Стоимость отправки ПТО
                    r.data_prihoda, r.kolvo_prihoda,
                    r.upd_nomer, r.upd_data, r.upd_summa,
                    r.avans_nomer, r.avans_summa, // ✅ [ПОСТАВКА 213] № счёта аванса, Сумма аванса
                    r.upd_kolvo
                ];
                row.eachCell({ includeEmpty: false }, (c, col) => {
                    c.font = { size: 10 };
                    c.border = border;
                    if (COL_QTY.includes(col))   c.numFmt = NUM_FMT_QTY;
                    if (COL_HRS.includes(col))   c.numFmt = NUM_FMT_HOURS;
                    if (COL_MONEY.includes(col)) c.numFmt = NUM_FMT_MONEY;
                    if (col === 1) c.alignment = { horizontal: 'center' };
                    if (COL_ENUM.includes(col)) c.alignment = { horizontal: 'left', vertical: 'top', wrapText: true };
                });
            });

            // ---------- [ПОСТАВКА 208] строка «ИТОГО» в Excel ----------
            // Подвал с итогами числовых колонок; для отправочных колонок
            // («Кол-во отправки», «Стоимость отправки» фирмы и ПТО) итог
            // считается ТОЛЬКО по строкам, которые имеют отправку
            // (kolvo_otpravki > 0) — чтобы сопоставление фирма/ПТО шло на
            // одном множестве строк. Остальные — по всем строкам отчёта.
            const hasShipment = r => r.kolvo_otpravki !== null && Number(r.kolvo_otpravki) > 0;
            const totalOf = (key, onlyWithShipment) => {
                let s = null;
                for (const r of rows) {
                    if (onlyWithShipment && !hasShipment(r)) continue;
                    const v = r[key];
                    if (v !== null && v !== undefined && isFinite(Number(v))) {
                        s = (s || 0) + Number(v);
                    }
                }
                return s;
            };
            const IT = {
                plan_kolvo:         totalOf('plan_kolvo', false),
                kolvo_otpravki:     totalOf('kolvo_otpravki', true),
                stoim_otpravki:     totalOf('stoim_otpravki', true),
                stoim_otpravki_pto: totalOf('stoim_otpravki_pto', true),
                kolvo_prihoda:      totalOf('kolvo_prihoda', false),
                upd_summa:          totalOf('upd_summa', false),
                avans_summa:        totalOf('avans_summa', false), // ✅ [ПОСТАВКА 213] итог авансов
                upd_kolvo:          totalOf('upd_kolvo', false)
            };
            const itRow = ws.getRow(rows.length + 2);
            itRow.values = [
                'ИТОГО', '', '', '', '',
                IT.plan_kolvo,
                null, null, null, null,
                '', '', '', '',
                '', IT.kolvo_otpravki, IT.stoim_otpravki,
                IT.stoim_otpravki_pto,
                '', IT.kolvo_prihoda,
                '', '', IT.upd_summa,
                '', IT.avans_summa, // ✅ [ПОСТАВКА 213] итог «Сумма аванса, ₽»
                IT.upd_kolvo
            ];
            itRow.eachCell({ includeEmpty: false }, (c, col) => {
                c.font = { bold: true, size: 10 };
                c.border = border;
                c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EFDA' } };
                if (COL_QTY.includes(col))   c.numFmt = NUM_FMT_QTY;
                if (COL_MONEY.includes(col)) c.numFmt = NUM_FMT_MONEY;
                if (col === 1) c.alignment = { horizontal: 'left' };
            });

            if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
            const parts = [];
            if (god) parts.push(`${god} год`);
            parts.push(`от ${displayDate()}`);
            const fileName = `Таблица движения оснастки Аутсорсинг (${parts.join(', ')}).xlsx`;
            const filePath = path.join(OUTPUT_DIR, fileName);
            await wb.xlsx.writeFile(filePath);

            const preview = await generatePreviewHTML(filePath);

            // ✅ [ПОСТАВКА 207] предпросмотр «Таблица движения оснастки Аутсорсинг» рисуется КЛИЕНТОМ
            // в виртуальной таблице (VirtualTable, как «Сводная таблица КП» на
            // странице «Внесение коммерческих предложений»), поэтому вместе с
            // HTML-версией (preview — остаётся для совместимости) отдаём
            // колонки и строки данных:
            //   • COLUMN_KEYS — ключи строк в порядке row.values / HEADERS;
            //   • fmt — тип для клиентского форматирования (как numFmt Excel:
            //     qty='#,##0.##', hrs='0.###', money='#,##0.00'; enum —
            //     многострочный текст-перечисление)
            const COLUMN_KEYS = [
                'god', 'firma', 'nomer_chertezha', 'naimenovanie', 'proekt', 'plan_kolvo',
                'trud_pto', 'trud_firma', 'stoim_pto', 'stoim_firma',
                'zak_pto', 'nom_dogovor', 'zakaz_dog', 'n_zaprosa',
                'data_otpravki', 'kolvo_otpravki', 'stoim_otpravki',
                'stoim_otpravki_pto', // [ПОСТАВКА 208] Стоимость отправки ПТО
                'data_prihoda', 'kolvo_prihoda',
                'upd_nomer', 'upd_data', 'upd_summa',
                'avans_nomer', 'avans_summa', // ✅ [ПОСТАВКА 213] № счёта аванса, Сумма аванса
                'upd_kolvo'
            ];
            // [ПОСТАВКА 213] индексы fmt — как COL_QTY/HRS/MONEY/ENUM выше
            // («Кол-во по УПД» сдвинулась на 26; № счёта аванса — 24-е
            // перечисление, Сумма аванса — 25-я колонка ₽)
            const COLUMN_FMT = {};
            [6, 16, 20, 26].forEach(c => { COLUMN_FMT[c] = 'qty'; });    // NUM_FMT_QTY
            [7, 8].forEach(c => { COLUMN_FMT[c] = 'hrs'; });             // NUM_FMT_HOURS
            [9, 10, 17, 18, 23, 25].forEach(c => { COLUMN_FMT[c] = 'money'; }); // NUM_FMT_MONEY
            [15, 19, 21, 22, 24].forEach(c => { COLUMN_FMT[c] = 'enum'; });  // перечисления

            send(res, 200, {
                path: '/Отчеты/' + encodeURIComponent(fileName),
                fileName,
                rowCount: rows.length,
                filters: { god, id_firma: idFirma },
                mode,           // ✅ [ПОСТАВКА 210] применённый режим
                statusCounts,   // ✅ [ПОСТАВКА 210] счётчики all/work/paid/plan
                preview,
                columns: HEADERS.map((h, i) => ({
                    key: COLUMN_KEYS[i],
                    label: h,
                    width: WIDTHS[i],
                    fmt: COLUMN_FMT[i + 1] || 'text'
                })),
                rows
            });
        } catch (e) {
            console.error('[reportRoutes.GET_FLAT_TABLE] Error:', e.message);
            console.error(e.stack);
            send(res, 500, { error: e.message });
        }
    }
});
