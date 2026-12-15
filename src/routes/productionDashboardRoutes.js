// ============================================================
// [ПОСТАВКА 004] src/routes/productionDashboardRoutes.js
// [ПОСТАВКА 005] + разрез «В работе» расчётного месяца по фирмам
//   (vraboteMes.byFirma — секция 5а; маркеры — у каждого изменённого блока)
// [ПОСТАВКА 006] + экспорт страницы в презентацию PowerPoint (.pptx):
//   GET /api/production-dashboard/export-pptx (вычисления вынесены в
//   computeDashboard(), общий для GET и GET_EXPORT_PPTX; сама презентация
//   строится в src/pptxService.js — там же методика слайдов)
// [ПОСТАВКА 007] + разрезы для презентации «Выполнение услуг по
//   аутсорсингу» (вид — фирменный образец заказчика):
//   • opexCapex.vrabote — «В работе» на дату расчёта в разрезе OPEX/CAPEX
//     (колонка ШПЗ «Деталей груза»: opex = 230520220, иначе capex);
//   • opexCapex.faktGod — факт года (накопительно) в разрезе OPEX/CAPEX —
//     круговые слайда «по годам»;
//   • faktMes.byFirmaGod — факт С НАЧАЛА ГОДА на дату расчёта по фирмам
//     (большие круговые сводного слайда презентации);
//   • GET_EXPORT_PPTX дополнительно считает computeDashboard() за 3
//     предыдущих года (god-3..god-1) — годовые ряды столбчатых и круговые
//     «по годам».
// [ПОСТАВКА 016] + ИСТОРИЧЕСКИЕ ДАННЫЕ (таблицы dash_hist / dash_hist_firma,
//   БЛОК 14 src/Database.js): ручные показатели для месяцев, которых нет в
//   БД (программа введена в 2026 году — данные БД заносятся только с
//   августа): прошедшие годы целиком + добор текущего года по месяцам.
//   Ввод — страница «Исторические данные — Презентация по Аутсорсингу»
//   (public/pages/production-dashboard-hist.html). computeDashboard()
//   СКЛАДЫВАЕТ ввод с расчётом по БД (итог = БД + ввод), поэтому данные БД
//   добавляются к историческим НАКОПИТЕЛЬНО по мере занесения; слияние
//   действует во всех разрезах — столбчатые диаграммы, круговые «по
//   фирмам», OPEX/CAPEX, презентация (экспорт за прошлые годы строится из
//   исторических данных автоматически).
//   • opts.hist !== false (по умолчанию включено) — слияние:
//     ПЛАН — прибавляется к плану БД (без ограничения по месяцам — план
//     известен на год вперёд); ФАКТ и «В РАБОТЕ» — прибавляются ТОЛЬКО
//     по наступившим месяцам (m ≤ lastM — как у данных БД [T128]:
//     введённое заранее значение будущего месяца появится на дашборде,
//     когда месяц наступит); OPEX — из ввода, CAPEX = «факт − OPEX»
//     (как в БД: неопределённые считаются CAPEX);
//   • opts.ref — дополнительно вернуть dbRef: СЫРЫЕ значения расчёта
//     ПО БД (без исторических) помесячно и в разрезе фирм — справка
//     страницы ввода (серые подписи «БД:» под полями);
//   • новые обработчики GET_HIST / POST_HIST / DELETE_HIST
//     (/api/production-dashboard/hist) — чтение года, сохранение года
//     ЦЕЛИКОМ (замена) и очистка года.
// [ПОСТАВКА 023] + faktMes.opexCapexGod — факт С НАЧАЛА ГОДА ПО РАСЧЁТНЫЙ
//   МЕСЯЦ (на дату расчёта mesCut) в разрезе OPEX/CAPEX — круговые
//   диаграммы страницы «Презентация по Аутсорсингу»; период тот же, что у
//   разреза по фирмам faktMes.byFirmaGod [ПОСТАВКА 020], Σ категорий =
//   Σ фирм; opexCapex.faktGod ([ПОСТАВКА 007] — факт ВСЕГО года, слайд
//   презентации «по годам») — БЕЗ изменений.
// [ПОСТАВКА 024] ИСПРАВЛЕНИЕ «В РАБОТЕ»: исторический ввод — ОСТАТОК
//   на конец СВОЕГО месяца, БЕЗ переноса (carry-forward) на следующие
//   месяцы. Остаток «в работе» — физическое состояние у контрагентов
//   на последний день конкретного месяца: если остаток месяца не
//   введён, у этого месяца НЕТ исторической составляющей (0), значение
//   последнего введённого месяца НЕ наследуется. Перенос убран из
//   строки «в работе» столбчатых диаграмм и таблиц (vrabote[]), из
//   круговых «В работе по фирмам» (vraboteMes.byFirma) и из
//   opexCapex.vrabote (слайд презентации). Расчёт по БД (Σ отправок −
//   Σ приходов — баланс на конец месяца) — БЕЗ изменений.
// ДАШБОРД ПРОИЗВОДСТВА (производная страницы «График изготовления»)
//   GET /api/production-dashboard?god=2026[&godOt=2025&godDo=2026][&mes=1..12]
//   [T127] god — год ПОКАЗА (январь..декабрь); godOt..godDo — период
//   [T129/T130] mes — расчётный месяц круговых диаграмм «по фирмам»
//   («Фактически сдано» [T129] и «В работе» [ПОСТАВКА 005]; не передан —
//   текущий месяц).
//   ПЛАНОВ для фильтра (по умолчанию god-1 … god): план года может
//   выполняться и в следующем году (план 2026: июнь 2026 … июнь 2027),
//   поэтому в год показа попадают позиции планов периода, а не только
//   плана god; в году показа может быть несколько планов.
// Возвращает две матрицы показателей по месяцам планового года
// (и накопительный результат года) для строк «план / факт / в работе»:
//   1) ТРУДОЁМКОСТЬ, н·ч  — на клиенте показывается в тыс. н·ч;
//   2) СТОИМОСТЬ, руб.    — на клиенте показывается в млн руб.
//
// МЕТОДИКА (согласована с заказчиком):
//   • ПЛАН — плановые количества помесячно из «Графика изготовления»
//     (grafik.plan_kolvo, этапы 1..12 планового года) × трудоёмкость
//     позиции (osnastka.trudoemkost_pto, н·ч/деталь);
//   • В РАБОТЕ — сколько находится у контрагентов: накопительно
//     отправлено заготовок (шаг №1 маршрута, «Отправка заготовки»,
//     дата = transport_oper.otgruzka_data) минус накопительно
//     ЗАВЕРШЁННЫЕ работы [ПОСТАВКА 040]: деталь ПРИНЯТА без брака
//     И ОПЛАЧЕНА (заполнена дата занесения в 1С
//     oplata_rabot.data_vneseniya_1s — тот же критерий, что у ФАКТА;
//     месяц события — ЭТА дата, не дата прибытия). Пока деталь не
//     принята или не оплачена, работа продолжается: приход без оплаты
//     и брак остаются «в работе». Значение месяца = остаток
//     на конец месяца; «накопительный результат» = текущий остаток;
//   • ФАКТ — готовая, принятая ПТО (приход «Получение готовой
//     продукции», количество = gryz_poz.kolvo_no_br, без брака), по
//     которой на странице «Оплата работ» заполнена дата занесения в
//     1С (oplata_rabot.data_vneseniya_1s); количество относится к
//     месяцу ЭТОЙ даты (при нескольких платёжках позиции берётся
//     последняя заполненная дата);
//   • СТОИМОСТЬ [T128]: ПЛАН — трудоёмкость ПТО × plan.cena_pto (ставка
//     ₽/н·ч) × количество («Стоимость ПТО» «Таблица движения оснастки Аутсорсинг»);
//     ФАКТ — трудоёмкость и стоимость НА ДЕТАЛЬ по ЛУЧШЕМУ ПРЕДЛОЖЕНИЮ
//     ИЗ КП (plan.id_kp → kp.trudoemkost_postavshika, н·ч/деталь;
//     kp.cena_postavshika, ₽/деталь — «Стоимость фирмы» «Таблица движения оснастки Аутсорсинг»);
//     лучшее КП не выбрано / значения пусты -> значения ПТО (факт не
//     теряется); [ПОСТАВКА 039] В РАБОТЕ — СТОИМОСТЬ по лучшему КП
//     (как факт; без выбранного/непустого КП — по ПТО), ТРУДОЁМКОСТЬ
//     «в работе» — по-прежнему по ПТО (как план);
//   • В РАБОТЕ — только по НАСТУПИВШИМ месяцам [T128]: месяцы года показа
//     после текущего (месяц ещё не наступил) не заполняются;
//     «накопительный результат» — остаток на конец последнего наступившего
//     месяца (для прошлого года — на конец декабря).
//   • КРУГОВЫЕ ДИАГРАММЫ «Фактически сдано по фирмам» [T129] — разрез
//     ФАКТА расчётного месяца по фирмам (3D-диаграммы с наклоном 25°
//     рисует клиент): mes (1..12; не передан — ТЕКУЩИЙ месяц) и дата
//     расчёта naDate — текущий месяц считается НА ТЕКУЩУЮ ДАТУ, любой
//     другой выбранный месяц — НА ПОСЛЕДНИЙ ДЕНЬ этого месяца (даты 1С
//     позднее naDate в разрез не попадают); фирма позиции — лучшее КП
//     (plan.id_kp -> kp.id_firma -> firmy.naimenovanie), без выбранного
//     КП — группа «Без лучшего КП» (значения по ПТО, как во всём факте);
//     расчёт — тот же ФАКТ, что у столбчатых диаграмм (приход «Получение
//     готовой продукции» без брака, месяц — дата занесения в 1С,
//     стоимость/трудоёмкость — по лучшему предложению из КП); фирмы с
//     нулевым показателем месяца клиент в отрисовку не берёт.
//   • КРУГОВЫЕ ДИАГРАММЫ «В работе по фирмам» [ПОСТАВКА 005 / T130] —
//     разрез «В РАБОТЕ» расчётного месяца по тем же фирмам: ОСТАТОК
//     у контрагентов на конец расчётного месяца (для текущего месяца —
//     на ТЕКУЩУЮ ДАТУ, как у факта [T129]; для выбранного — на последний
//     день месяца; события с датой позднее даты расчёта не попадают):
//     накопительно «Отправка заготовки» − ЗАВЕРШЁННЫЕ работы
//     [ПОСТАВКА 040] (принято без брака И оплачено — дата занесения
//     в 1С заполнена; месяц события — эта дата) за месяцы 1..mes;
//     [ПОСТАВКА 039] трудоёмкость — по ПТО (как строка
//     «в работе» столбчатых диаграмм), СТОИМОСТЬ — по лучшему КП
//     (как факт [T128]; без выбранного/непустого КП — по ПТО); фирма позиции —
//     лучшее КП (plan.id_kp -> kp.id_firma -> firmy.naimenovanie), без
//     выбранного КП — группа «Без лучшего КП» (по ПТО); [T128] за
//     ненаступивший месяц года показа данных нет (пустой разрез); фирмы
//     с нулевым показателем месяца клиент в отрисовку не берёт.
//   • РАЗРЕЗ OPEX/CAPEX [ПОСТАВКА 007 / T133] — по колонке ШПЗ страницы
//     «Редактор транспортных операций» (вкладка «Детали груза», таблица
//     «Список позиций на отправку»): ШПЗ позиции вычисляется из
//     plan.zak_pto (3-я..5-я цифра заказа, VBA Mid(zak,3,3)); OPEX —
//     ШПЗ 230520220 (список кодов «о» из transportOperRoutes.js),
//     ИНАЧЕ — CAPEX (в т.ч. «с» = 230510220 и неопределённые). Разрез
//     считается для «В работе» (остаток на дату расчёта, значения по
//     ПТО — как вся строка «в работе») и для ФАКТА года (накопительно,
//     значения по лучшему КП — как весь факт).
//
// Классификация событий маршрута — по образцу reportRoutes.js
// («Таблица движения оснастки Аутсорсинг»): send = шаг №1, recv = последний шаг
// (промежуточные полуфабрикаты/ТО в расчёт не попадают).
// Связь таблиц: gryz_poz.id_plana → plan_perevozok.id →
// → plan_perevozok.id_plana → plan.id (проверено на данных БД).
// ============================================================
const { parseBody, send } = require('../utils'); // [ПОСТАВКА 016] + parseBody для POST_HIST
const pptxService = require('../pptxService'); // [ПОСТАВКА 006] экспорт в PowerPoint

// '1 686,5' | '1686' | 1686 → число (0 для пустых/некорректных)
function num(v) {
    if (v === null || v === undefined || v === '') return 0;
    const n = parseFloat(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
}

// 'YYYY-MM-DD…' → месяц 1..12 ТОЛЬКО если год совпадает с ожидаемым
function monthOf(dateStr, expectYear) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})/);
    if (!m) return 0;
    if (m[1] !== String(expectYear)) return 0;
    const mm = parseInt(m[2], 10);
    return (mm >= 1 && mm <= 12) ? mm : 0;
}

// Первый месяц планового года, на конец которого событие уже случилось:
//   дата до планового года  → 1 (влияет на все месяцы года);
//   дата в плановом году    → номер месяца;
//   дата после года / пустая → 0 (не влияет).
function firstAffectedMonth(dateStr, god) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})/);
    if (!m) return 0;
    const y = parseInt(m[1], 10);
    if (y < Number(god)) return 1;
    if (y > Number(god)) return 0;
    const mm = parseInt(m[2], 10);
    return (mm >= 1 && mm <= 12) ? mm : 0;
}

// ============================================================
// [ПОСТАВКА 007 / T133] OPEX/CAPEX по колонке ШПЗ «Деталей груза»
// («Редактор транспортных операций»): ШПЗ позиции — 3-я..5-я цифра
// заказа ПТО (plan.zak_pto, VBA Mid(zak,3,3)); OPEX — ШПЗ 230520220,
// ИНАЧЕ — CAPEX. Список кодов «о» — копия ZAK_SHZ_LISTS.o из
// transportOperRoutes.js (методика VBA modSHPZ_Peredel): при правке
// списков синхронизировать ОБА места.
// ============================================================
const ZAK_OPEX_LIST = ['204', '205', '214', '224', '225', '229', '365', '367',
                       '419', '421', '422', '428', '519', '521', '901', '902',
                       '903', '905', '908', '911', '918'];
// true → OPEX (ШПЗ 230520220), false → CAPEX (любой иной/пустой заказ)
function isOpexZak(zak) {
    const s = String(zak == null ? '' : zak).trim();
    return s.length >= 5 && ZAK_OPEX_LIST.includes(s.slice(2, 5));
}

module.exports = (db, wsManager) => { // [ПОСТАВКА 006] было: (db, wsManager) => ({ async GET... })

// [ПОСТАВКА 006] ВЫЧИСЛЕНИЕ ДАННЫХ ДАШБОРДА — общее для GET (JSON)
// и GET_EXPORT_PPTX (экспорт в PowerPoint): параметры берутся из URL,
// при ошибке параметров бросается исключение со свойством status (= 400).
// Возвращает объект данных в СЫРЫХ единицах (н·ч и руб.) — тот же,
// что отдаётся странице.
async function computeDashboard(url, opts = {}) { // [ПОСТАВКА 016] + opts: { hist, ref }
    const god = (url.searchParams.get('god') || '').trim();
    if (!/^\d{4}$/.test(god)) {
        const e = new Error('Не указан год (god) в формате ГГГГ');
        e.status = 400; throw e; // [ПОСТАВКА 006] было: return send(400)
    }

        // [T127] ПЕРИОД ПЛАНОВ ДЛЯ ФИЛЬТРА (интерфейс .filter-group, как на
        // странице «Запросы на коммерческие предложения»): по умолчанию —
        // выбранный год показа минус 1 … выбранный год. Позиции планов этого
        // периода показываются в месяцах ГОДА ПОКАЗА.
        let godOt = (url.searchParams.get('godOt') || '').trim();
        let godDo = (url.searchParams.get('godDo') || '').trim();
        if (!/^\d{4}$/.test(godOt)) godOt = String(Number(god) - 1);
        if (!/^\d{4}$/.test(godDo)) godDo = god;
        if (Number(godOt) > Number(godDo)) {
            const e = new Error('Период планов неверен: godOt больше godDo');
            e.status = 400; throw e; // [ПОСТАВКА 006] было: return send(400)
        }

        // [T129] РАСЧЁТНЫЙ МЕСЯЦ круговых диаграмм «Фактически сдано по
        // фирмам»: по умолчанию (mes не передан) — ТЕКУЩИЙ месяц; иначе
        // число 1..12 — номер месяца года показа.
        let mes = (url.searchParams.get('mes') || '').trim();
        if (!mes) {
            mes = String(new Date().getMonth() + 1);
        } else if (!/^\d{1,2}$/.test(mes) || !(Number(mes) >= 1 && Number(mes) <= 12)) {
            const e = new Error('Неверный месяц (mes): ожидается число 1..12');
            e.status = 400; throw e; // [ПОСТАВКА 006] было: return send(400)
        }
        const mesNum = Number(mes);

        // [ПОСТАВКА 006] блок без try/catch — ошибки параметров и БД
        // уходят обработчикам GET / GET_EXPORT_PPTX (они сами решают,
        // какой статус и текст ответа отдать).
        {
            // ---------- 1. Позиции плана года: трудоёмкость и ставка ----------
            // Стоимость единицы (₽/деталь) = трудоёмкость (н·ч/дет) ×
            // × plan.cena_pto (₽/н·ч) — как «Стоимость ПТО» в «Таблица движения оснастки Аутсорсинг»;
            // [T128] для ФАКТА — лучшее предложение из КП (plan.id_kp):
            // kp.trudoemkost_postavshika (н·ч/деталь) и kp.cena_postavshika
            // (₽/деталь — «Стоимость фирмы» «Таблица движения оснастки Аутсорсинг»).
            // [ПОСТАВКА 007] + p.zak_pto — заказ ПТО для разреза OPEX/CAPEX
            const positions = await db.all(`
                SELECT p.id, p.cena_pto, p.zak_pto, o.trudoemkost_pto,
                       k.trudoemkost_postavshika, k.cena_postavshika,
                       k.id_firma, f.naimenovanie AS firma_name
                  FROM plan p
                  LEFT JOIN osnastka o ON o.id = p.id_osnastka
                  LEFT JOIN kp k       ON k.id = p.id_kp
                  LEFT JOIN firmy f    ON f.id_firmy = k.id_firma
                 WHERE TRIM(p.god) BETWEEN ? AND ?`, [godOt, godDo]); // [T127]
            // [T128] trud/stoim — по ПТО (план; trud — и «в работе»);
            // [ПОСТАВКА 039] trudF/stoimF — по лучшему предложению из КП
            // (факт и СТОИМОСТЬ «в работе»); при невыбранном/пустом
            // лучшем КП — значения ПТО, чтобы значения не терялись.
            const unit = new Map(); // id позиции → { trud, stoim, trudF, stoimF, firma }
            for (const p of positions) {
                const trud = num(p.trudoemkost_pto);
                const stoim = trud * num(p.cena_pto);
                const trudKp = num(p.trudoemkost_postavshika);
                const stoimKp = num(p.cena_postavshika);
                unit.set(p.id, {
                    trud, stoim,
                    trudF:  trudKp  > 0 ? trudKp  : trud,
                    stoimF: stoimKp > 0 ? stoimKp : stoim,
                    // [T129] фирма позиции — лучшее КП (как в «Таблице движения
                    // оснастки Аутсорсинг»); без выбранного КП — общая группа, чтобы
                    // факт не терялся
                    firma: p.firma_name || 'Без лучшего КП',
                    // [ПОСТАВКА 007] категория затрат позиции: opex — ШПЗ
                    // 230520220 (заказ ПТО), иначе capex
                    opex: isOpexZak(p.zak_pto)
                });
            }

            // ---------- 2. ПЛАН по месяцам — из «Графика изготовления» ----------
            const planT = new Array(13).fill(0); // индексы 1..12
            const planS = new Array(13).fill(0);
            const grafikRows = await db.all(`
                SELECT g.id_plana, g.etap_nomer, g.plan_kolvo, TRIM(p.god) AS plan_god
                  FROM grafik g
                  JOIN plan p ON p.id = g.id_plana
                 WHERE TRIM(p.god) BETWEEN ? AND ?`, [godOt, godDo]);
            for (const g of grafikRows) {
                const u = unit.get(g.id_plana);
                if (!u) continue;
                // [T127] Этап stage плана god_плана попадает в год показа как
                // месяц stage + 12*(god_плана - god): план года god даёт этапы
                // 1..12 (январь..декабрь года показа); план god-1 — этапы 13..24,
                // это месяцы СЛЕДУЮЩЕГО после него года, т.е. года показа
                // (этап 13 плана 2026 = январь 2027). Вне 1..12 — мимо года показа.
                const stage = parseInt(g.etap_nomer, 10);
                const m = stage + 12 * (parseInt(g.plan_god, 10) - Number(god));
                if (!(m >= 1 && m <= 12)) continue;
                const qty = num(g.plan_kolvo);
                planT[m] += qty * u.trud;
                planS[m] += qty * u.stoim;
            }

            // ---------- 3. События маршрута: отправки/приходы ----------
            // Выборка — та же, что в «Таблица движения оснастки Аутсорсинг» (reportRoutes.js):
            // первый шаг = уход заготовки контрагенту, последний = приход готовой.
            const events = await db.all(`
                SELECT pp.id_plana, gp.id AS gp_id, gp.kolvo_no_br,
                       sm.nom_shag, sm.id_tipa_perevozki, mx.maxn,
                       t.otgruzka_data, t.pribytie_data
                  FROM gryz_poz gp
                  JOIN plan_perevozok  pp ON pp.id = gp.id_plana
                  JOIN shagi_marshruta sm ON sm.id_shag = pp.id_shag
                  JOIN transport_oper  t  ON t.id = gp.id_transporta
                  JOIN plan p             ON p.id = pp.id_plana
                  JOIN (SELECT id_det, MAX(nom_shag) AS maxn
                          FROM shagi_marshruta GROUP BY id_det) mx
                         ON mx.id_det = sm.id_det
                 WHERE TRIM(p.god) BETWEEN ? AND ?`, [godOt, godDo]); // [T127]

            const sends = []; // { date, qty, u }
            const recvs = []; // { date, qty, gpId, u }
            for (const ev of events) {
                const u = unit.get(ev.id_plana);
                if (!u) continue;
                const maxn = Number(ev.maxn) || 1;
                const nom = Number(ev.nom_shag) || 1;
                let kind;
                if (maxn > 1) {
                    kind = (nom === 1) ? 'send' : (nom === maxn ? 'recv' : null);
                } else {
                    // маршрут из одного шага — по типу перевозки
                    kind = String(ev.id_tipa_perevozki || '').toUpperCase().startsWith('IN')
                        ? 'recv' : 'send';
                }
                if (!kind) continue; // промежуточные шаги (полуфабрикаты, ТО)
                const qty = num(ev.kolvo_no_br); // количество без брака
                if (kind === 'send') sends.push({ date: ev.otgruzka_data, qty, u });
                else recvs.push({ date: ev.pribytie_data, qty, gpId: ev.gp_id, u });
            }

            // Для каждой грузовой позиции — последняя заполненная дата занесения
            // в 1С среди всех её платёжек («Оплата работ», связь М:М oplata_poz).
            // [ПОСТАВКА 040] opl1c вычисляется ДО блока 4: нужна и факту
            // (блок 5), и «в работе» (вычитаются только завершённые работы).
            const oplRows = await db.all(`
                SELECT opz.id_gryz_poz, MAX(op.data_vneseniya_1s) AS d1s
                  FROM oplata_poz opz
                  JOIN oplata_rabot op ON op.id = opz.id_oplata_rabot
                 WHERE TRIM(COALESCE(op.data_vneseniya_1s, '')) != ''
                 GROUP BY opz.id_gryz_poz`);
            const opl1c = new Map(oplRows.map(r => [String(r.id_gryz_poz), r.d1s]));

            // ---------- 4. В РАБОТЕ: незавершённые работы на конец месяца ----------
            // [ПОСТАВКА 040] остаток(m) = Σ отправок с датой ≤ конец месяца m
            //            − Σ ЗАВЕРШЁННЫХ работ с датой ≤ конец месяца m.
            // Завершённая работа — деталь ПРИНЯТА без брака И ОПЛАЧЕНА
            // (заполнена дата занесения в 1С oplata_rabot.data_vneseniya_1s —
            // тот же критерий, что у ФАКТА); месяц события — ЭТА дата, а не
            // дата прибытия. Приход без оплаты и брак работу не завершают —
            // остаются «в работе» (раньше вычитались ВСЕ приходы по дате
            // прибытия). Завершения ДО планового года учитываются (первый
            // затронутый месяц = 1 — вычитаются из всех месяцев); ПОСЛЕ
            // года показа — нет.
            // [ПОСТАВКА 039] трудоёмкость — по ПТО (unit.trud, как план),
            // СТОИМОСТЬ — по лучшему КП (unit.stoimF, как факт [T128]).
            // Реализация через разностные массивы: событие первого затронутого
            // месяца f прибавляется ко всем месяцам f..12.
            const dT = new Array(14).fill(0), dS = new Array(14).fill(0); // отправки
            const cT = new Array(14).fill(0), cS = new Array(14).fill(0); // завершённые [ПОСТАВКА 040]
            for (const s of sends) {
                const f = firstAffectedMonth(s.date, god);
                if (!f) continue;
                dT[f] += s.qty * s.u.trud; dS[f] += s.qty * s.u.stoimF; // [ПОСТАВКА 039] стоимость — по КП
            }
            for (const r of recvs) {
                const d1s = opl1c.get(String(r.gpId));
                if (!d1s) continue; // [ПОСТАВКА 040] не оплачено — работа продолжается
                const f = firstAffectedMonth(d1s, god);
                if (!f) continue;
                cT[f] += r.qty * r.u.trud; cS[f] += r.qty * r.u.stoimF; // [ПОСТАВКА 039] стоимость — по КП
            }
            const vRabT = new Array(13).fill(0), vRabS = new Array(13).fill(0);
            let cumT = 0, cumS = 0, cumCT = 0, cumCS = 0;
            for (let m = 1; m <= 12; m++) {
                cumT += dT[m]; cumS += dS[m];
                cumCT += cT[m]; cumCS += cS[m];
                vRabT[m] = cumT - cumCT;
                vRabS[m] = cumS - cumCS;
            }
            // [T128] «В РАБОТЕ» заполняется только по НАСТУПИВШИМ месяцам:
            // месяцы года показа ПОСЛЕ текущего не заполняются (месяц ещё
            // не наступил); прошлый год — все 12 месяцев, будущий — ни одного.
            const now = new Date();
            const curY = now.getFullYear(), curM = now.getMonth() + 1;
            let lastM = 12;
            if (Number(god) === curY) lastM = curM;
            else if (Number(god) > curY) lastM = 0;
            for (let m = lastM + 1; m <= 12; m++) { vRabT[m] = 0; vRabS[m] = 0; }

            // ---------- 5. ФАКТ: приход готовой + дата занесения в 1С ----------
            // (opl1c — последняя заполненная дата 1С по грузовой позиции —
            // вычислена ВЫШЕ, перед блоком 4 [ПОСТАВКА 040]: она нужна
            // и «в работе», и факту)

            const factT = new Array(13).fill(0), factS = new Array(13).fill(0);
            // [T129] Дата, НА КОТОРУЮ считается факт расчётного месяца
            // круговых диаграмм: текущий месяц — НА ТЕКУЩУЮ ДАТУ, любой
            // другой выбранный месяц — НА ПОСЛЕДНИЙ ДЕНЬ этого месяца
            // (now/curY/curM вычислены выше для строки «в работе»).
            const pad2 = n => String(n).padStart(2, '0');
            const mesCut = (Number(god) === curY && mesNum === curM)
                ? `${curY}-${pad2(curM)}-${pad2(now.getDate())}`
                : `${god}-${pad2(mesNum)}-${pad2(new Date(Date.UTC(Number(god), mesNum, 0)).getUTCDate())}`;
            // [T129] разрез факта расчётного месяца по ФИРМАМ: фирма позиции —
            // лучшее КП (plan.id_kp -> kp.id_firma), без выбранного — «Без
            // лучшего КП»; расчёт тот же, что у столбчатых диаграмм (значения
            // лучшего предложения из КП); фирмы с нулевым показателем месяца
            // клиент в отрисовку не берёт.
            const fMap = new Map(); // фирма → { trud, stoim }
            // [ПОСТАВКА 007] накопители разреза OPEX/CAPEX факта года
            // (ocFT/ocFS — opex, ccFT/ccFS — capex) и факта с начала года
            // по фирмам (fyMap)
            let ocFT = 0, ocFS = 0, ccFT = 0, ccFS = 0;
            // [ПОСТАВКА 023] накопители факта С НАЧАЛА ГОДА ПО РАСЧЁТНЫЙ
            // МЕСЯЦ (на дату расчёта mesCut) в разрезе OPEX/CAPEX — круговые
            // страницы; период тот же, что у разреза по фирмам fyMap
            // [ПОСТАВКА 020] (opexCapex.faktGod — факт ВСЕГО года, слайд
            // презентации «по годам»)
            let ocFTg = 0, ocFSg = 0, ccFTg = 0, ccFSg = 0;
            // [ПОСТАВКА 016] помесячные накопители разреза OPEX/CAPEX факта —
            // для dbRef (справка страницы исторических данных); накопители
            // ГОДА — выше [ПОСТАВКА 007]
            const ocFTm = new Array(13).fill(0), ocFSm = new Array(13).fill(0);
            const ccFTm = new Array(13).fill(0), ccFSm = new Array(13).fill(0);
            // [ПОСТАВКА 016] факт месяца по фирмам (БД) для dbRef
            const firmFactDb = new Map(); // фирма → [13] { trud, stoim }
            const fyMap = new Map(); // фирма → { trud, stoim }
            for (const r of recvs) {
                const d1s = opl1c.get(String(r.gpId));
                if (!d1s) continue;                       // дата 1С не заполнена
                const m = monthOf(d1s, god);
                if (!m) continue;                          // дата вне планового года
                // [T129] круговые диаграммы: только расчётный месяц и только
                // даты 1С не позднее даты расчёта (текущий месяц — на текущую
                // дату; другой выбранный месяц — на последний день месяца)
                if (m === mesNum && String(d1s).slice(0, 10) <= mesCut) {
                    let rec = fMap.get(r.u.firma);
                    if (!rec) { rec = { trud: 0, stoim: 0 }; fMap.set(r.u.firma, rec); }
                    rec.trud  += r.qty * r.u.trudF;
                    rec.stoim += r.qty * r.u.stoimF;
                }
                // [T128] факт — по лучшему предложению из КП (unit.trudF/stoimF)
                factT[m] += r.qty * r.u.trudF;
                factS[m] += r.qty * r.u.stoimF;
                // [ПОСТАВКА 007] факт года в разрезе OPEX/CAPEX (накопительно
                // за год; Σ категорий = factYear; значения по лучшему КП —
                // как весь факт); [ПОСТАВКА 016] + помесячные накопители
                if (r.u.opex) { ocFT += r.qty * r.u.trudF; ocFS += r.qty * r.u.stoimF;
                                ocFTm[m] += r.qty * r.u.trudF; ocFSm[m] += r.qty * r.u.stoimF; }
                else          { ccFT += r.qty * r.u.trudF; ccFS += r.qty * r.u.stoimF;
                                ccFTm[m] += r.qty * r.u.trudF; ccFSm[m] += r.qty * r.u.stoimF; }
                // [ПОСТАВКА 016] факт месяца по фирмам (БД) — dbRef
                {
                    let rec = firmFactDb.get(r.u.firma);
                    if (!rec) { rec = Array.from({ length: 13 }, () => ({ trud: 0, stoim: 0 })); firmFactDb.set(r.u.firma, rec); }
                    rec[m].trud  += r.qty * r.u.trudF;
                    rec[m].stoim += r.qty * r.u.stoimF;
                }
                // [ПОСТАВКА 007] факт С НАЧАЛА ГОДА по фирмам на дату расчёта
                // (большие круговые сводного слайда презентации): даты 1С
                // не позднее mesCut — месяцы 1..mes года показа
                if (String(d1s).slice(0, 10) <= mesCut) {
                    // [ПОСТАВКА 023] тот же период в разрезе OPEX/CAPEX —
                    // круговые страницы (Σ категорий = Σ фирм fyMap)
                    if (r.u.opex) { ocFTg += r.qty * r.u.trudF; ocFSg += r.qty * r.u.stoimF; }
                    else          { ccFTg += r.qty * r.u.trudF; ccFSg += r.qty * r.u.stoimF; }
                    let rec = fyMap.get(r.u.firma);
                    if (!rec) { rec = { trud: 0, stoim: 0 }; fyMap.set(r.u.firma, rec); }
                    rec.trud  += r.qty * r.u.trudF;
                    rec.stoim += r.qty * r.u.stoimF;
                }
            }
            // [T129] списки фирм расчётного месяца (byFirma — факт месяца;
            // byFirmaGod — факт с начала года [ПОСТАВКА 007]) строятся ПОСЛЕ
            // слияния исторических данных [ПОСТАВКА 016] — см. блок 5г ниже

            // ---------- 5а. [ПОСТАВКА 005 / T130] В РАБОТЕ расчётного месяца
            // по ФИРМАМ: незавершённые работы на конец расчётного месяца
            // (текущий месяц — на ТЕКУЩУЮ ДАТУ, как у факта; события с датой
            // позднее даты расчёта mesCut не попадают). Разностные массивы
            // по фирме — как dT/cT выше (вычитаемое — завершённые работы
            // [ПОСТАВКА 040]), но в разрезе фирм;
            // [ПОСТАВКА 039] трудоёмкость — ПО ПТО (unit.trud), стоимость —
            // ПО ЛУЧШЕМУ КП (unit.stoimF), как факт [T128].
            const vMap = new Map(); // фирма → { dT, dS, cT, cS } (индексы 1..12)
            const firmKey = s => {
                let rec = vMap.get(s.u.firma);
                if (!rec) {
                    rec = { dT: new Array(13).fill(0), dS: new Array(13).fill(0),
                            cT: new Array(13).fill(0), cS: new Array(13).fill(0) }; // c — завершённые [ПОСТАВКА 040]
                    vMap.set(s.u.firma, rec);
                }
                return rec;
            };
            // [ПОСТАВКА 007] те же разностные массивы в разрезе OPEX/CAPEX
            // (категория позиции — по колонке ШПЗ, см. isOpexZak выше)
            const oRec = { dT: new Array(13).fill(0), dS: new Array(13).fill(0),
                           cT: new Array(13).fill(0), cS: new Array(13).fill(0) }; // opex
            const cRec = { dT: new Array(13).fill(0), dS: new Array(13).fill(0),
                           cT: new Array(13).fill(0), cS: new Array(13).fill(0) }; // capex
            for (const s of sends) {
                if (String(s.date || '').slice(0, 10) > mesCut) continue; // на дату расчёта
                const f = firstAffectedMonth(s.date, god);
                if (!f) continue;
                const rec = firmKey(s);
                rec.dT[f] += s.qty * s.u.trud;
                rec.dS[f] += s.qty * s.u.stoimF; // [ПОСТАВКА 039] стоимость — по КП
                const oc = s.u.opex ? oRec : cRec; // [ПОСТАВКА 007]
                oc.dT[f] += s.qty * s.u.trud;
                oc.dS[f] += s.qty * s.u.stoimF; // [ПОСТАВКА 039]
            }
            // [ПОСТАВКА 040] вычитаются ЗАВЕРШЁННЫЕ работы: деталь принята
            // без брака И оплачена (дата 1С заполнена; месяц события — дата
            // 1С, не дата прибытия; дата 1С не позднее даты расчёта mesCut).
            // Приход без оплаты и брак остаются «в работе».
            for (const r of recvs) {
                const d1s = opl1c.get(String(r.gpId));
                if (!d1s) continue; // не оплачено — работа продолжается
                if (String(d1s).slice(0, 10) > mesCut) continue; // на дату расчёта
                const f = firstAffectedMonth(d1s, god);
                if (!f) continue;
                const rec = firmKey(r);
                rec.cT[f] += r.qty * r.u.trud;
                rec.cS[f] += r.qty * r.u.stoimF; // [ПОСТАВКА 039] стоимость — по КП
                const oc = r.u.opex ? oRec : cRec; // [ПОСТАВКА 007]
                oc.cT[f] += r.qty * r.u.trud;
                oc.cS[f] += r.qty * r.u.stoimF; // [ПОСТАВКА 039]
            }
            // ---------- 5б. [ПОСТАВКА 016] dbRef — СЫРЫЕ значения расчёта ПО
            // БД (БЕЗ исторических данных — массивы ещё не изменены) для
            // страницы «Исторические данные»: показываются серым под полями
            // ввода, чтобы пользователь не вносил значения, уже учтённые в БД.
            // Формируется только при opts.ref (GET /api/production-dashboard/hist)
            let dbRef = null;
            if (opts.ref) {
                const balOf = rec => { // остатки по месяцам из разностных массивов
                    let t = 0, st = 0;
                    const bT = new Array(13).fill(0), bS = new Array(13).fill(0);
                    for (let m = 1; m <= 12; m++) {
                        t += rec.dT[m] - rec.cT[m]; st += rec.dS[m] - rec.cS[m]; // c — завершённые [ПОСТАВКА 040]
                        bT[m] = t; bS[m] = st;
                    }
                    return { bT, bS };
                };
                const ob = balOf(oRec), cb = balOf(cRec); // opex / capex «в работе»
                const months = [];
                for (let m = 1; m <= 12; m++) {
                    months.push({
                        mes: m,
                        plan_t: planT[m], plan_s: planS[m],
                        fact_t: factT[m], fact_s: factS[m],
                        vrabote_t: vRabT[m], vrabote_s: vRabS[m],
                        fact_opex_t: ocFTm[m], fact_opex_s: ocFSm[m],
                        vrabote_opex_t: ob.bT[m], vrabote_opex_s: ob.bS[m],
                        vrabote_capex_t: cb.bT[m], vrabote_capex_s: cb.bS[m],
                        fact_capex_t: ccFTm[m], fact_capex_s: ccFSm[m]
                    });
                }
                // фирмы: факт месяца (firmFactDb) + остатки «в работе» (vMap)
                const firmVrDb = new Map();
                for (const [firma, rec] of vMap) firmVrDb.set(firma, balOf(rec));
                const firms = [];
                const names = new Set([...firmFactDb.keys(), ...firmVrDb.keys()]);
                for (const firma of names) {
                    const ff = firmFactDb.get(firma);
                    const fv = firmVrDb.get(firma);
                    const m12 = [];
                    for (let m = 1; m <= 12; m++) {
                        m12.push({
                            mes: m,
                            fact_t:    ff ? ff[m].trud    : 0,
                            fact_s:    ff ? ff[m].stoim   : 0,
                            vrabote_t: fv ? fv.bT[m]      : 0,
                            vrabote_s: fv ? fv.bS[m]      : 0
                        });
                    }
                    firms.push({ firma, months: m12 });
                }
                firms.sort((a, b) => a.firma.localeCompare(b.firma, 'ru'));
                dbRef = { months, firms };
            }

            // ---------- 5в. [ПОСТАВКА 016] СЛИЯНИЕ ИСТОРИЧЕСКИХ ДАННЫХ
            // (dash_hist / dash_hist_firma, БЛОК 14 src/Database.js):
            // значения СКЛАДЫВАЮТСЯ с расчётом по БД (итог = БД + ввод).
            // ПЛАН — без ограничения по месяцам; ФАКТ и «В РАБОТЕ» — только
            // наступившие месяцы (m ≤ lastM — как у данных БД [T128]):
            // заранее введённое значение будущего месяца появится на дашборде,
            // когда месяц наступит.
            let histMonths = [], histFirms = [];
            // [ПОСТАВКА 016] исторические ОСТАТКИ «в работе» — по месяцу ввода;
            // значение месяца = ОСТАТОК на конец месяца (как у БД).
            // [ПОСТАВКА 024] переноса (carry-forward) последнего введённого
            // остатка НЕТ: остаток — физическое состояние у контрагентов на
            // последний день СВОЕГО месяца; если остаток месяца не введён,
            // исторической составляющей у этого месяца нет (0) — значение
            // прошлого введённого месяца НЕ наследуется
            const hT = new Array(13).fill(0), hS = new Array(13).fill(0);
            const hOT = new Array(13).fill(0), hOS = new Array(13).fill(0);
            if (opts.hist !== false) {
                try {
                    histMonths = await db.all(
                        `SELECT * FROM dash_hist WHERE god = ? ORDER BY mes`, [Number(god)]);
                    histFirms  = await db.all(
                        `SELECT * FROM dash_hist_firma WHERE god = ? ORDER BY firma, mes`, [Number(god)]);
                } catch (e) {
                    console.error('[ПОСТАВКА 016] dash_hist недоступна (таблицы создаются при старте сервера):', e.message);
                }
                for (const h of histMonths) {
                    const m = Number(h.mes);
                    if (!(m >= 1 && m <= 12)) continue;
                    // план месяца — прибавляется всегда
                    planT[m] += num(h.plan_t);
                    planS[m] += num(h.plan_s);
                    // [ПОСТАВКА 024] исторические остатки месяца — остаток
                    // на конец СВОЕГО месяца (переноса на другие месяцы нет)
                    hT[m] = num(h.vrabote_t);
                    hS[m] = num(h.vrabote_s);
                    hOT[m] = num(h.vrabote_opex_t);
                    hOS[m] = num(h.vrabote_opex_s);
                    // факт месяца — только наступивший
                    if (m <= lastM) {
                        factT[m] += num(h.fact_t);
                        factS[m] += num(h.fact_s);
                        // [ПОСТАВКА 007] накопители OPEX/CAPEX: OPEX — из
                        // ввода, CAPEX = факт − OPEX (как в БД: неопределённые
                        // считаются CAPEX)
                        ocFT += num(h.fact_opex_t); ocFS += num(h.fact_opex_s);
                        ccFT += num(h.fact_t) - num(h.fact_opex_t);
                        ccFS += num(h.fact_s) - num(h.fact_opex_s);
                        // [ПОСТАВКА 023] + с начала года ПО РАСЧЁТНЫЙ МЕСЯЦ:
                        // Σ месяцев 1..min(mesNum, lastM) — как у разреза по
                        // фирмам fyMap [ПОСТАВКА 016]
                        if (m <= mesNum) {
                            ocFTg += num(h.fact_opex_t); ocFSg += num(h.fact_opex_s);
                            ccFTg += num(h.fact_t) - num(h.fact_opex_t);
                            ccFSg += num(h.fact_s) - num(h.fact_opex_s);
                        }
                        ocFTm[m] += num(h.fact_opex_t); ocFSm[m] += num(h.fact_opex_s);
                        ccFTm[m] += num(h.fact_t) - num(h.fact_opex_t);
                        ccFSm[m] += num(h.fact_s) - num(h.fact_opex_s);
                    }
                }
                // [ПОСТАВКА 024] переноса последнего введённого остатка
                // (carry-forward) БОЛЬШЕ НЕТ: остаток ввода прибавляется
                // ТОЛЬКО к своему месяцу (см. комментарий перед hT/hS)
                // остаток исторический прибавляется к остатку БД
                // (только наступившие месяцы, только введённые)
                for (let m = 1; m <= lastM; m++) {
                    vRabT[m] += hT[m];
                    vRabS[m] += hS[m];
                }
            }
            // [ПОСТАВКА 016] разрез по фирмам из dash_hist_firma: факт месяца
            // (круговые «Фактически сдано»), факт с начала года на дату
            // расчёта (Σ месяцев 1..mes) и остаток «в работе» на конец
            // расчётного месяца (histBal — вливается в vByFirma ниже)
            const histBal = new Map(); // фирма → { trud, stoim }
            // [ПОСТАВКА 024] исторический остаток фирмы берётся ТОЛЬКО из
            // ячейки расчётного месяца (переноса последнего введённого нет)
            if (opts.hist !== false && histFirms.length) {
                const hFMap = new Map(); // фирма → { factT, factS, vT, vS } [13]
                for (const hf of histFirms) {
                    const m = Number(hf.mes);
                    if (!(m >= 1 && m <= 12)) continue;
                    let rec = hFMap.get(hf.firma);
                    if (!rec) {
                        rec = { factT: new Array(13).fill(0), factS: new Array(13).fill(0),
                                vT:    new Array(13).fill(0), vS:    new Array(13).fill(0) };
                        hFMap.set(hf.firma, rec);
                    }
                    rec.factT[m] += num(hf.fact_t);
                    rec.factS[m] += num(hf.fact_s);
                    rec.vT[m]    += num(hf.vrabote_t);
                    rec.vS[m]    += num(hf.vrabote_s);
                }
                for (const [firma, rec] of hFMap) {
                    // факт расчётного месяца по фирме (только наступивший — как у БД)
                    if (mesNum <= lastM && (rec.factT[mesNum] !== 0 || rec.factS[mesNum] !== 0)) {
                        let r = fMap.get(firma);
                        if (!r) { r = { trud: 0, stoim: 0 }; fMap.set(firma, r); }
                        r.trud  += rec.factT[mesNum];
                        r.stoim += rec.factS[mesNum];
                    }
                    // факт с начала года по фирме на дату расчёта: Σ месяцев 1..min(mes, lastM)
                    const mm = Math.min(mesNum, Math.max(lastM, 0));
                    let t = 0, s = 0;
                    for (let k = 1; k <= mm; k++) { t += rec.factT[k]; s += rec.factS[k]; }
                    if (t !== 0 || s !== 0) {
                        let r = fyMap.get(firma);
                        if (!r) { r = { trud: 0, stoim: 0 }; fyMap.set(firma, r); }
                        r.trud += t; r.stoim += s;
                    }
                    // остаток «в работе» на конец расчётного месяца:
                    // ТОЛЬКО введённый за ЭТОТ месяц [ПОСТАВКА 024]; месяц
                    // не введён — исторической составляющей у фирмы нет
                    if (mesNum <= lastM) {
                        const vT = rec.vT[mesNum], vS = rec.vS[mesNum];
                        if (vT !== 0 || vS !== 0) histBal.set(firma, { trud: vT, stoim: vS });
                    }
                }
            }

            // ---------- 5г. [ПОСТАВКА 016] списки фирм для круговых диаграмм —
            // строятся ПОСЛЕ слияния исторических данных (fMap/fyMap уже
            // содержат и БД, и историю)
            // [T129] список фирм расчётного месяца (с любым ненулевым
            // показателем); отбор нулей под конкретную диаграмму и сортировку
            // по значению делает клиент
            const byFirma = [...fMap.entries()]
                .map(([firma, v]) => ({ firma, trud: v.trud, stoim: v.stoim }))
                .sort((a, b) => a.firma.localeCompare(b.firma, 'ru'));

            // [ПОСТАВКА 007] разрез факта С НАЧАЛА ГОДА по фирмам (на дату
            // расчёта mesCut; Σ по фирмам = factYear)
            const byFirmaGod = [...fyMap.entries()]
                .map(([firma, v]) => ({ firma, trud: v.trud, stoim: v.stoim }))
                .sort((a, b) => a.firma.localeCompare(b.firma, 'ru'));

            // остаток на конец расчётного месяца по фирме: Σ отправок −
            // Σ ЗАВЕРШЁННЫХ работ [ПОСТАВКА 040] за месяцы 1..mes; [T128]
            // за ненаступивший месяц года показа данных
            // нет (пустой разрез — клиент покажет «Нет данных»); фирмы, у которых
            // оба показателя нулевые, в разрез не попадают (нулевые показатели
            // конкретной диаграммы отсеивает клиент)
            let vByFirma = [];
            if (!(Number(god) === curY && mesNum > curM)) {
                for (const [firma, rec] of vMap) {
                    let t = 0, st = 0;
                    for (let m = 1; m <= mesNum; m++) {
                        t  += rec.dT[m] - rec.cT[m]; // c — завершённые [ПОСТАВКА 040]
                        st += rec.dS[m] - rec.cS[m];
                    }
                    // [ПОСТАВКА 016] + исторический остаток фирмы на конец месяца
                    const hb = histBal.get(firma);
                    if (hb) { t += hb.trud; st += hb.stoim; histBal.delete(firma); }
                    if (t !== 0 || st !== 0) vByFirma.push({ firma, trud: t, stoim: st });
                }
                // [ПОСТАВКА 016] фирмы, у которых остаток ТОЛЬКО исторический
                for (const [firma, hb] of histBal) {
                    if (hb.trud !== 0 || hb.stoim !== 0) vByFirma.push({ firma, trud: hb.trud, stoim: hb.stoim });
                }
                vByFirma.sort((a, b) => a.firma.localeCompare(b.firma, 'ru'));
            }


            // [ПОСТАВКА 007] «В работе» на дату расчёта в разрезе OPEX/CAPEX:
            // Σ отправок − Σ ЗАВЕРШЁННЫХ работ [ПОСТАВКА 040] за месяцы
            // 1..mes по каждой категории
            // ([ПОСТАВКА 039] трудоёмкость по ПТО, стоимость — по лучшему
            // КП — как вся строка «в работе»); [T128] за
            // ненаступивший месяц года показа данных нет (null — презентация
            // покажет «Нет данных»)
            let vraboteOpexCapex = null;
            if (!(Number(god) === curY && mesNum > curM)) {
                const calc = rec => {
                    let t = 0, st = 0;
                    for (let m = 1; m <= mesNum; m++) {
                        t  += rec.dT[m] - rec.cT[m]; // c — завершённые [ПОСТАВКА 040]
                        st += rec.dS[m] - rec.cS[m];
                    }
                    return { trud: t, stoim: st };
                };
                vraboteOpexCapex = { opex: calc(oRec), capex: calc(cRec) };
                // [ПОСТАВКА 016] + исторические остатки OPEX/CAPEX РАСЧЁТНОГО
                // месяца ([ПОСТАВКА 024] — без переноса: месяц не введён —
                // добавляется 0); CAPEX = остаток − OPEX — как в БД
                if (opts.hist !== false) {
                    vraboteOpexCapex.opex.trud  += hOT[mesNum] || 0;
                    vraboteOpexCapex.opex.stoim += hOS[mesNum] || 0;
                    vraboteOpexCapex.capex.trud  += (hT[mesNum]  || 0) - (hOT[mesNum] || 0);
                    vraboteOpexCapex.capex.stoim += (hS[mesNum]  || 0) - (hOS[mesNum] || 0);
                }
            }

            // ---------- 6. Ответ (сырые единицы: н·ч и руб.) ----------
            const sum12 = a => a.slice(1).reduce((s, v) => s + v, 0);
            const out = { // [ПОСТАВКА 006] было: send(res, 200, {...})
                god,
                godOt,   // [T127] период планов, по которому выбраны позиции
                godDo,   // [T127]
                trudoemkost: {
                    plan:    planT.slice(1),  planYear:    sum12(planT),
                    fact:    factT.slice(1),  factYear:    sum12(factT),
                    vrabote: vRabT.slice(1),  vraboteRest: vRabT[lastM] // [T128]
                },
                stoimost: {
                    plan:    planS.slice(1),  planYear:    sum12(planS),
                    fact:    factS.slice(1),  factYear:    sum12(factS),
                    vrabote: vRabS.slice(1),  vraboteRest: vRabS[lastM] // [T128]
                },
                faktMes: { // [T129] расчётный месяц круговых диаграмм «по фирмам»
                    mes: mesNum,    // номер месяца (1..12)
                    naDate: mesCut, // дата, на которую посчитан факт месяца
                    byFirma,        // разрез факта месяца по фирмам
                    // [ПОСТАВКА 007] факт С НАЧАЛА ГОДА на ту же дату по
                    // фирмам (большие круговые сводного слайда презентации)
                    byFirmaGod,
                    // [ПОСТАВКА 023] факт С НАЧАЛА ГОДА ПО РАСЧЁТНЫЙ МЕСЯЦ
                    // в разрезе OPEX/CAPEX — круговые страницы; период и
                    // расчёт те же, что у byFirmaGod (даты 1С не позднее
                    // mesCut + история Σ месяцев 1..min(mesNum, lastM)),
                    // поэтому Σ категорий = Σ фирм byFirmaGod
                    opexCapexGod: {
                        opex:  { trud: ocFTg, stoim: ocFSg },
                        capex: { trud: ccFTg, stoim: ccFSg }
                    }
                },
                vraboteMes: { // [ПОСТАВКА 005 / T130] тот же расчётный месяц —
                    mes: mesNum,    // разрез «В РАБОТЕ» месяца по фирмам
                    naDate: mesCut, // дата, на которую посчитан остаток
                    byFirma: vByFirma
                },
                // [ПОСТАВКА 007] разрезы OPEX/CAPEX (колонка ШПЗ «Деталей
                // груза»: opex = 230520220, иначе capex)
                opexCapex: {
                    vrabote: vraboteOpexCapex, // «В работе» на дату расчёта
                    faktGod: {                 // факт года накопительно
                        opex:  { trud: ocFT, stoim: ocFS },
                        capex: { trud: ccFT, stoim: ccFS }
                    }
                },
                // [ПОСТАВКА 016] сведения о слиянии исторических данных
                // (dash_hist / dash_hist_firma): used — слияние выполнено
                // (opts.hist !== false); months/firms — число строк года
                hist: {
                    used: opts.hist !== false,
                    months: histMonths.length,
                    firms: histFirms.length
                }
            };
            if (dbRef) out.dbRef = dbRef; // [ПОСТАВКА 016] справка страницы ввода (opts.ref)
            return out;
    } // [ПОСТАВКА 006] конец блока вычислений

    } // [ПОСТАВКА 006] конец computeDashboard

    return { // [ПОСТАВКА 006] обработчики: GET (JSON) и GET_EXPORT_PPTX (.pptx); [ПОСТАВКА 016] + GET_HIST/POST_HIST/DELETE_HIST

        // ====================================================================
        // GET /api/production-dashboard?god=2026[&godOt=][&godDo=][&mes=1..12]
        // ====================================================================
        async GET(req, res, url) {
            try {
                send(res, 200, await computeDashboard(url)); // [ПОСТАВКА 006]
            } catch (e) {
                console.error('[productionDashboard.GET] Ошибка:', e.message);
                send(res, e.status || 500, { error: e.message });
            }
        },

        // ====================================================================
        // ЭКСПОРТ СТРАНИЦЫ «ДАШБОРД ПРОИЗВОДСТВА» В POWERPOINT (.pptx)
        // [ПОСТАВКА 006] — новый обработчик
        // GET /api/production-dashboard/export-pptx?god=2026[&godOt=][&godDo=][&mes=]
        // Параметры — те же, что у GET (кнопка передаёт те же значения,
        // что видит страница). Сервер считает ТЕ ЖЕ данные
        // (computeDashboard), строит презентацию
        // (pptxService.exportDashboardToPptx — 8 слайдов: титул, две
        // таблицы, две столбчатые, круговые «Фактически сдано» и
        // «В работе» по фирмам, методика), сохраняет файл в
        // public/Экспорт/ и возвращает { path, relativePath, fileName }
        // — как экспорт «Графика изготовления» [ПОСТАВКА 001].
        // ====================================================================
        async GET_EXPORT_PPTX(req, res, url) {
            try {
                const data = await computeDashboard(url);
                // [ПОСТАВКА 007] ГОДОВЫЕ РЯДЫ презентации: computeDashboard()
                // за 3 предыдущих года (god-3..god-1, период планов — по
                // умолчанию) — годовые план/факт для столбчатых «План / факт»
                // и факт года в разрезе OPEX/CAPEX для круговых «по годам»
                const years = [];
                for (let y = Number(data.god) - 3; y < Number(data.god); y++) {
                    const u = new URL(url.toString());
                    u.searchParams.set('god', String(y));
                    const d = await computeDashboard(u);
                    years.push({
                        god: String(y),
                        planYearT: d.trudoemkost.planYear, factYearT: d.trudoemkost.factYear,
                        planYearS: d.stoimost.planYear,    factYearS: d.stoimost.factYear,
                        opex:  d.opexCapex.faktGod.opex,
                        capex: d.opexCapex.faktGod.capex
                    });
                }
                const result = await pptxService.exportDashboardToPptx(data, years);
                send(res, 200, result);
            } catch (e) {
                console.error('[productionDashboard.GET_EXPORT_PPTX] Ошибка:', e.message);
                send(res, e.status || 500, { error: 'Ошибка генерации PowerPoint: ' + e.message });
            }
        },

        // ====================================================================
        // [ПОСТАВКА 016] ИСТОРИЧЕСКИЕ ДАННЫЕ «ДАШБОРДА ПРОИЗВОДСТВА»
        //
        // GET /api/production-dashboard/hist?god=YYYY
        //   значения года (dash_hist / dash_hist_firma — СЫРЫЕ единицы:
        //   н·ч и руб.) + справочник фирм (firmy.naimenovanie — подсказки
        //   ввода, «Без лучшего КП» добавляется клиентом) + db — dbRef
        //   computeDashboard({ hist:false, ref:true }): СЫРЫЕ значения
        //   расчёта ПО БД (без исторических) помесячно и по фирмам —
        //   серые подписи «БД:» под полями ввода на странице.
        //
        // POST /api/production-dashboard/hist  тело: { god, months:[…], firms:[…] }
        //   сохранить ГОД ЦЕЛИКОМ (замена): строки года обеих таблиц
        //   удаляются, записываются строки с ненулевыми значениями
        //   (месяцев: до 12; firms: фирма + 12 месяцев). Значения — СЫРЫЕ
        //   (н·ч и руб.): страница передаёт тыс. н·ч × 1000 и млн руб × 1e6.
        //   После сохранения — wsManager.notifyDataChange('dash_hist') —
        //   дашборд перезагружает данные автоматически.
        //
        // DELETE /api/production-dashboard/hist?god=YYYY — очистить год.
        // ====================================================================
        async GET_HIST(req, res, url) {
            try {
                const god = (url.searchParams.get('god') || '').trim();
                if (!/^\d{4}$/.test(god)) {
                    const e = new Error('Не указан год (god) в формате ГГГГ');
                    e.status = 400; throw e;
                }
                let months = [], firms = [], firmy = [];
                try {
                    months = await db.all(
                        `SELECT * FROM dash_hist WHERE god = ? ORDER BY mes`, [Number(god)]);
                    firms = await db.all(
                        `SELECT * FROM dash_hist_firma WHERE god = ? ORDER BY firma, mes`, [Number(god)]);
                    firmy = (await db.all(
                        `SELECT naimenovanie FROM firmy ORDER BY naimenovanie`)).map(r => r.naimenovanie);
                } catch (e) {
                    console.error('[productionDashboard.GET_HIST] Таблицы истории недоступны:', e.message);
                }
                let dbValues = null;
                try {
                    const u = new URL(`http://localhost/api/production-dashboard?god=${god}`);
                    dbValues = (await computeDashboard(u, { hist: false, ref: true })).dbRef;
                } catch (e) {
                    console.error('[productionDashboard.GET_HIST] Справка по БД недоступна:', e.message);
                }
                send(res, 200, { god, months, firms, firmy, db: dbValues });
            } catch (e) {
                console.error('[productionDashboard.GET_HIST] Ошибка:', e.message);
                send(res, e.status || 500, { error: e.message });
            }
        },

        async POST_HIST(req, res) {
            try {
                const d = await parseBody(req);
                const god = String(d.god || '').trim();
                if (!/^\d{4}$/.test(god)) {
                    return send(res, 400, { error: 'Не указан год (god) в формате ГГГГ' });
                }
                // число: '1 686,5' | '1686' | 1686 → конечное число, |v| ≤ 1e15
                const n = v => {
                    if (v === null || v === undefined || v === '') return 0;
                    const x = parseFloat(String(v).replace(',', '.'));
                    if (!Number.isFinite(x)) return 0;
                    return Math.max(-1e15, Math.min(1e15, x));
                };
                const months = Array.isArray(d.months) ? d.months : [];
                const firms  = Array.isArray(d.firms)  ? d.firms  : [];
                const now = new Date().toISOString();
                let mCnt = 0, fCnt = 0;
                await db.run('BEGIN');
                try {
                    await db.run(`DELETE FROM dash_hist WHERE god = ?`, [Number(god)]);
                    await db.run(`DELETE FROM dash_hist_firma WHERE god = ?`, [Number(god)]);
                    for (const m of months) {
                        const mes = parseInt(m.mes, 10);
                        if (!(mes >= 1 && mes <= 12)) continue;
                        const vals = {
                            plan_t: n(m.plan_t), plan_s: n(m.plan_s),
                            fact_t: n(m.fact_t), fact_s: n(m.fact_s),
                            vrabote_t: n(m.vrabote_t), vrabote_s: n(m.vrabote_s),
                            fact_opex_t: n(m.fact_opex_t), fact_opex_s: n(m.fact_opex_s),
                            vrabote_opex_t: n(m.vrabote_opex_t), vrabote_opex_s: n(m.vrabote_opex_s)
                        };
                        if (Object.values(vals).every(v => v === 0)) continue;
                        await db.run(`INSERT INTO dash_hist
                            (god, mes, plan_t, plan_s, fact_t, fact_s, vrabote_t, vrabote_s,
                             fact_opex_t, fact_opex_s, vrabote_opex_t, vrabote_opex_s, updated_at)
                            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                            [Number(god), mes, vals.plan_t, vals.plan_s, vals.fact_t, vals.fact_s,
                             vals.vrabote_t, vals.vrabote_s, vals.fact_opex_t, vals.fact_opex_s,
                             vals.vrabote_opex_t, vals.vrabote_opex_s, now]);
                        mCnt++;
                    }
                    for (const f of firms) {
                        const name = String(f.firma || '').trim();
                        if (!name) continue;
                        for (const m of (Array.isArray(f.months) ? f.months : [])) {
                            const mes = parseInt(m.mes, 10);
                            if (!(mes >= 1 && mes <= 12)) continue;
                            const vals = {
                                fact_t: n(m.fact_t), fact_s: n(m.fact_s),
                                vrabote_t: n(m.vrabote_t), vrabote_s: n(m.vrabote_s)
                            };
                            if (Object.values(vals).every(v => v === 0)) continue;
                            await db.run(`INSERT INTO dash_hist_firma
                                (god, mes, firma, fact_t, fact_s, vrabote_t, vrabote_s, updated_at)
                                VALUES (?,?,?,?,?,?,?,?)`,
                                [Number(god), mes, name, vals.fact_t, vals.fact_s,
                                 vals.vrabote_t, vals.vrabote_s, now]);
                            fCnt++;
                        }
                    }
                    await db.run('COMMIT');
                } catch (eT) {
                    try { await db.run('ROLLBACK'); } catch (_) { /* уже откатилось */ }
                    throw eT;
                }
                wsManager.notifyDataChange('dash_hist', 'update', god);
                console.log(`[ПОСТАВКА 016] dash_hist: год ${god} сохранён (месяцев: ${mCnt}, строк фирм: ${fCnt})`);
                send(res, 200, { ok: true, god, months: mCnt, firmRows: fCnt });
            } catch (e) {
                console.error('[productionDashboard.POST_HIST] Ошибка:', e.message);
                send(res, 500, { error: e.message });
            }
        },

        async DELETE_HIST(req, res, url) {
            try {
                const god = (url.searchParams.get('god') || '').trim();
                if (!/^\d{4}$/.test(god)) {
                    const e = new Error('Не указан год (god) в формате ГГГГ');
                    e.status = 400; throw e;
                }
                await db.run(`DELETE FROM dash_hist WHERE god = ?`, [Number(god)]);
                await db.run(`DELETE FROM dash_hist_firma WHERE god = ?`, [Number(god)]);
                wsManager.notifyDataChange('dash_hist', 'delete', god);
                console.log(`[ПОСТАВКА 016] dash_hist: год ${god} очищен`);
                send(res, 200, { ok: true, god });
            } catch (e) {
                console.error('[productionDashboard.DELETE_HIST] Ошибка:', e.message);
                send(res, e.status || 500, { error: e.message });
            }
        }
    };
};
