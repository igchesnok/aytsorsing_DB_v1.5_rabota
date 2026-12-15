// ============================================================
// [ПОСТАВКА 004] public/js/modules/productionDashboard.js
// МОДУЛЬ «ДАШБОРД ПРОИЗВОДСТВА» — производная страницы
// «График изготовления»: две таблицы (трудоёмкость, тыс. н·ч и
// стоимость, млн руб.) со строками «план / факт / в работе»
// по месяцам планового года + накопительный результат года,
// и две столбчатые диаграммы (накопительная группа + по месяцам).
// Данные считает сервер: GET /api/production-dashboard?god=ГГГГ&godOt=ГГГГ&godDo=ГГГГ
// [T127] god — год показа (январь..декабрь); godOt/godDo — период планов для
// фильтра (по умолчанию сервер берёт god−1 … god); поля периода — .filter-group
// «План от … до» в тулбаре (интерфейс «Запросов на КП»).
// [T128] год показа живёт в ШАПКЕ (.app-header) сразу после заголовка и НЕ
// может быть больше текущего; «в работе» — только по наступившим месяцам;
// факт считает сервер по лучшему предложению из КП; диаграммы подписаны.
// [T129] 3D-круговые диаграммы «Фактически сдано по фирмам» (наклон 25°):
// разрез ФАКТА расчётного месяца по фирмам; месяц — селектор «Месяц:»
// в панели (по умолчанию текущий — на текущую дату; выбранный — на
// последний день месяца); фирмы с нулевым показателем не отрисовываются.
// [ПОСТАВКА 005 / T130] те же 3D-диаграммы для «В РАБОТЕ»: разрез
// НЕЗАВЕРШЁННЫХ работ ([ПОСТАВКА 040] отправлено минус завершённое —
// принято без брака И оплачено) на конец расчётного месяца по фирмам
// (текущий месяц — на текущую дату, выбранный —
// на последний день месяца; за ненаступивший месяц данных нет [T128]);
// [ПОСТАВКА 039] трудоёмкость — по ПТО (как строка «в работе» столбчатых
// диаграмм), стоимость — по лучшему КП (как факт); тот же
// селектор «Месяц:» и та же палитра секторов.
// [ПОСТАВКА 020] круговые «Фактически сдано по фирмам» — НАКОПИТЕЛЬНО
// С НАЧАЛА ГОДА по расчётный месяц (faktMes.byFirmaGod — тот же разрез,
// что у больших круговых слайда презентации [ПОСТАВКА 007]; раньше брался
// только факт месяца byFirma [T129]); «В работе» — без изменений (остаток
// расчётного месяца). Селектор «Месяц:» задаёт КОНЕЦ периода накопления,
// дата расчёта прежняя: текущий месяц — на текущую дату, выбранный —
// на последний день месяца.
// [ПОСТАВКА 006] кнопка «Экспорт в PowerPoint»: сервер строит .pptx
// (src/pptxService.js) по ТЕМ ЖЕ данным и параметрам, что видит страница
// (god/godOt/godDo/mes), сохраняет в public/Экспорт/ и возвращает ссылку —
// как экспорт «Графика изготовления» [ПОСТАВКА 001].
// (методика — в шапке productionDashboardRoutes.js).
// [ПОСТАВКА 021] UX-улучшения:
//   1) период планов СВЯЗАН с годом показа (clampPlanPeriod): «до»
//      не больше года показа и не меньше «от», «от» не больше «до»;
//      границы дублируются атрибутами min/max для спиннеров;
//   2) страница разделена на ДВЕ ПАНЕЛИ (раскладка «Приёмки ОТК»):
//      слева трудоёмкость (.table-panel), справа стоимость (.form-panel),
//      вертикальный ресайз — общий common/resizer.js (initResizers /
//      resetResizerStylesOnResize), старт 50/50 (CSS страницы);
//   3) «Методика расчёта» — СКРЫВАЕМАЯ кнопкой «?» (.kp-lg-q — класс
//      легенды «Внесения КП»): по умолчанию скрыта, состояние —
//      в localStorage (dash_metodika).
// [ПОСТАВКА 022] связка периода планов и года показа — ДВУСТОРОННЯЯ:
// «до» (dPlanGodDo) и год показа (dYear) — ОДИН И ТОТ ЖЕ ГОД, правка
// любого из двух правит второй (в 021 связка была односторонней: год
// показа двигал «до», но правка «до» оставляла год показа прежним —
// отчёт расходился, план выбирался по периоду планов, а исторические
// данные/факт оставались по старому году показа). «От» (dPlanGodOt)
// не больше «до»: план прошлого года может выполняться в году показа
// (пример: план 2025, а сделали/сдали в 2026).
// [ПОСТАВКА 023] круговые «Фактически сдано с начала года — OPEX/CAPEX»
// (трудоёмкость и стоимость): тот же факт с начала года по расчётный
// месяц (faktMes.opexCapexGod — новый разрез сервера), что и у круговых
// «по фирмам», но категории затрат — OPEX (заказ ПТО ШПЗ 230520220,
// колонка ШПЗ «Деталей груза») и CAPEX (все остальные); Σ категорий =
// Σ фирм; рисуются тем же renderPie — строки-«фирмы» OPEX/CAPEX с
// ФИКСИРОВАННЫМ цветом категории (не по порядку секторов).
// ============================================================
import { api, toast } from '../common/utils.js';
import { initResizers, resetResizerStylesOnResize } from '../common/resizer.js'; // [ПОСТАВКА 021]

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
                'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

// Цвета серий — в палитре проекта:
// план — синий (как бары «Графика изготовления»), факт — зелёный
// («выполнено»), в работе — оранжевый («в процессе»)
const SERIES = [
    { key: 'plan',    label: 'План',     color: '#4a90d9' },
    { key: 'fact',    label: 'Факт',     color: '#2e9e44' },
    { key: 'vrabote', label: 'В работе', color: '#e08a00' }
];

// [T129] Палитра секторов 3D-круговых диаграмм (по фирмам; при большем
// числе фирм цвета повторяются циклически)
const PIE_COLORS = [
    '#4a90d9', '#2e9e44', '#e08a00', '#c0504d', '#8064a2', '#4bacc6',
    '#9bbb59', '#f79646', '#7f7f7f', '#31859b', '#c1558f', '#6eaa3c'
];

// [ПОСТАВКА 023] фиксированные цвета категорий OPEX/CAPEX круговых
// «Фактически сдано — OPEX/CAPEX» (палитра проекта; цвет привязан
// к категории, а не к порядку сектора)
const OPEX_CAPEX_COLORS = { OPEX: '#8064a2', CAPEX: '#4bacc6' };

export const ProductionDashboard = {

    god: new Date().getFullYear(),

    async init() {
        document.getElementById('dYearDown').onclick = () => ProductionDashboard.changeYear(-1);
        document.getElementById('dYearUp').onclick   = () => ProductionDashboard.changeYear(1);
        document.getElementById('dYear').textContent = ProductionDashboard.god;
        document.getElementById('dRefresh').onclick  = () => ProductionDashboard.load();
        // [ПОСТАВКА 006] экспорт страницы в презентацию PowerPoint (.pptx)
        document.getElementById('dExportPptx').onclick = () => ProductionDashboard.exportPptx();

        // [T128] год показа не может быть больше текущего: «▶» неактивна,
        // пока показывается текущий год
        ProductionDashboard.syncYearUp();

        // [T127] Период планов (.filter-group, как на «Запросах на КП»):
        // по умолчанию выводится из года показа (год −1 … год); правка полей
        // сразу перезагружает дашборд, «×» возвращает значения по умолчанию.
        // [ПОСТАВКА 022] правка полей сначала ПРОХОДИТ ЧЕРЕЗ СВЯЗКУ
        // (clampPlanPeriod): «до» = год показа ВСЕГДА (связка двусторонняя —
        // правка любого из двух правит второй), «от» не больше «до» — план
        // и история/факт всегда считаются за один и тот же год.
        ProductionDashboard.syncPlanPeriod();
        for (const id of ['dPlanGodOt', 'dPlanGodDo']) {
            document.getElementById(id).addEventListener('change', () => {
                ProductionDashboard.clampPlanPeriod(); // [ПОСТАВКА 021]
                ProductionDashboard.load();
            });
        }
        document.getElementById('dPlanReset').onclick = () => {
            ProductionDashboard.syncPlanPeriod();
            ProductionDashboard.load();
        };

        // [T129] Расчётный месяц 3D-круговых диаграмм «Фактически сдано
        // по фирмам»: по умолчанию — текущий месяц; смена месяца сразу
        // перезагружает дашборд, «×» возвращает текущий месяц
        ProductionDashboard.syncMes();
        document.getElementById('dMes').addEventListener('change', () => ProductionDashboard.load());
        document.getElementById('dMesReset').onclick = () => {
            ProductionDashboard.syncMes();
            ProductionDashboard.load();
        };

        await ProductionDashboard.load();

        // [ПОСТАВКА 021] вертикальный ресайз панелей — общий, как на
        // странице «Приемка ОТК» (.resizer между .table-panel и .form-panel)
        initResizers();
        resetResizerStylesOnResize();

        // [ПОСТАВКА 021] «Методика расчёта» — СКРЫВАЕМАЯ (кнопка «?», класс
        // .kp-lg-q легенды «Внесения КП»): по умолчанию СКРЫТА, состояние —
        // в localStorage (dash_metodika), чтобы не занимать место
        const mBtn = document.getElementById('dMetodikaBtn');
        const mBox = document.getElementById('dMetodika');
        if (mBtn && mBox) {
            let want = false;
            try { want = localStorage.getItem('dash_metodika') === '1'; } catch (e) { /* ignore */ }
            mBox.style.display = want ? '' : 'none';
            mBtn.classList.toggle('on', want);
            mBtn.addEventListener('click', () => {
                const on = mBox.style.display === 'none';
                mBox.style.display = on ? '' : 'none';
                mBtn.classList.toggle('on', on);
                try { localStorage.setItem('dash_metodika', on ? '1' : '0'); } catch (e) { /* ignore */ }
            });
        }
    },

    // [T127] Период планов по умолчанию: год показа −1 … год показа
    syncPlanPeriod() {
        document.getElementById('dPlanGodOt').value = ProductionDashboard.god - 1;
        document.getElementById('dPlanGodDo').value = ProductionDashboard.god;
        ProductionDashboard.clampPlanPeriod(); // [ПОСТАВКА 021] атрибуты min/max — за годом показа
    },

    // [ПОСТАВКА 022] СВЯЗКА ПЕРИОДА ПЛАНОВ С ГОДОМ ПОКАЗА —
    // ДВУСТОРОННЯЯ: «до» (dPlanGodDo) и год показа (dYear) — ОДИН И ТОТ ЖЕ
    // ГОД (dPlanGodDo = dYear всегда):
    //   • правка «до» → правит год показа (шапка dYear, кнопка «▶»,
    //     последующий load() берёт историю/факт уже за новый год);
    //   • правка года показа (◀/▶) → правит «до» (syncPlanPeriod);
    //   • «до» не бывает больше текущего года [T128];
    //   • «от» (dPlanGodOt) — НЕ БОЛЬШЕ «до» (= года показа): план прошлого
    //     года может выполняться в году показа (план 2025 — сдача в 2026).
    // Значения правятся на месте (клампинг), пустые/некорректные не
    // трогаются — сервер сам подставит умолчания (год −1 … год);
    // границы дублируются атрибутами min/max (спиннеры, валидация браузера).
    clampPlanPeriod() {
        const ot = document.getElementById('dPlanGodOt');
        const dop = document.getElementById('dPlanGodDo');
        const num = el => (/^\d{4}$/.test((el.value || '').trim()) ? Number(el.value) : null);
        const curY = new Date().getFullYear();

        // 1) «до» — ЕДИН с годом показа: правка «до» правит год показа
        let vDo = num(dop);
        if (vDo !== null) {
            if (vDo > curY) { vDo = curY; dop.value = String(vDo); } // [T128]
            if (vDo !== ProductionDashboard.god) {
                ProductionDashboard.god = vDo;
                document.getElementById('dYear').textContent = String(vDo);
                ProductionDashboard.syncYearUp(); // «▶» — по новому году показа
            }
        }
        const god = ProductionDashboard.god;

        // 2) «от» не больше «до» (= года показа)
        let vOt = num(ot);
        if (vOt !== null && vOt > god) { vOt = god; ot.value = String(vOt); }
        // 3) атрибуты min/max — для спиннеров и встроенной валидации
        ot.max = dop.value || String(god);
        dop.min = ot.value || '1990';
        dop.max = String(curY); // «до» = год показа, он не больше текущего [T128]
    },

    // [T127] Параметры периода планов для запроса (пустые/некорректные поля
    // не передаются — сервер сам подставит значения по умолчанию год−1 … год)
    planPeriodParams() {
        const gOt = (document.getElementById('dPlanGodOt').value || '').trim();
        const gDo = (document.getElementById('dPlanGodDo').value || '').trim();
        const ok = v => /^\d{4}$/.test(v);
        if (ok(gOt) && ok(gDo)) return `&godOt=${gOt}&godDo=${gDo}`;
        return '';
    },

    // [T129] Селектор расчётного месяца: 12 месяцев года показа;
    // по умолчанию выбран текущий месяц
    syncMes() {
        const sel = document.getElementById('dMes');
        if (!sel.options.length) {
            MONTHS.forEach((mn, i) => {
                const opt = document.createElement('option');
                opt.value = String(i + 1);
                opt.textContent = mn;
                sel.appendChild(opt);
            });
        }
        sel.value = String(new Date().getMonth() + 1);
    },

    // [T129] Параметр расчётного месяца для запроса (пустой не передаётся —
    // сервер подставит текущий месяц)
    mesParam() {
        const v = (document.getElementById('dMes').value || '').trim();
        return /^\d{1,2}$/.test(v) ? v : '';
    },

    // [T128] «▶» неактивна, когда год показа равен текущему (больше — нельзя)
    syncYearUp() {
        document.getElementById('dYearUp').disabled =
            ProductionDashboard.god >= new Date().getFullYear();
    },

    changeYear(delta) {
        // [T128] год показа не может быть больше текущего
        if (delta > 0 && ProductionDashboard.god >= new Date().getFullYear()) return;
        ProductionDashboard.god += delta;
        document.getElementById('dYear').textContent = ProductionDashboard.god;
        ProductionDashboard.syncYearUp(); // [T128] «▶» снова активна, если ушли вниз
        ProductionDashboard.syncPlanPeriod(); // [T127] период планов следует за годом показа
        ProductionDashboard.load();
    },

    // ===== ЗАГРУЗКА ДАННЫХ И ОТРИСОВКА ==============================
    async load() {
        try {
            // [T127] + период планов godOt/godDo из .filter-group тулбара;
            // [T129] + расчётный месяц круговых диаграмм (mes)
            const d = await api('GET', `/api/production-dashboard?god=${ProductionDashboard.god}${ProductionDashboard.planPeriodParams()}&mes=${ProductionDashboard.mesParam()}`);
            if (d.error) {
                toast('Ошибка: ' + d.error, 'error');
                return;
            }
            ProductionDashboard.data = d;
            ProductionDashboard.renderTables(d);
            // [T128] подпись каждой диаграммы: где трудоёмкость, где стоимость
            ProductionDashboard.renderChart('chartTrud',  d.trudoemkost, 'тыс. н·ч', 1000, 2, 'Трудоёмкость, тыс. нормо-часов');
            ProductionDashboard.renderChart('chartStoim', d.stoimost,    'млн руб',  1e6,  3, 'Стоимость, млн руб.');
            // [T129] 3D-круговые диаграммы «Фактически сдано по фирмам».
            // [ПОСТАВКА 020] — НАКОПИТЕЛЬНО с начала года по расчётный месяц
            // (faktMes.byFirmaGod — все объёмы года, выполненные к дате
            // расчёта; раньше брался только факт месяца byFirma [T129]);
            // сектора — только фирмы с ненулевым показателем
            ProductionDashboard.renderPie('pieTrud',  d.faktMes, 'trud',  'тыс. н·ч', 1000, 2, 'Фактически сдано с начала года — трудоёмкость, по фирмам', 'byFirmaGod');
            ProductionDashboard.renderPie('pieStoim', d.faktMes, 'stoim', 'млн руб',  1e6,  3, 'Фактически сдано с начала года — стоимость, по фирмам', 'byFirmaGod');
            // [ПОСТАВКА 023] круговые «Фактически сдано с начала года —
            // OPEX/CAPEX»: тот же период (накопительно с начала года по
            // расчётный месяц) и тот же расчёт, что у разреза по фирмам,
            // но категории затрат — OPEX/CAPEX; Σ категорий = Σ фирм.
            // Рисуются тем же renderPie — строки-«фирмы» OPEX/CAPEX с
            // фиксированным цветом категории; метка 'byFirmaGod' даёт
            // накопительный подзаголовок и текст пустого разреза
            const oc = (d.faktMes && d.faktMes.opexCapexGod) ||
                { opex: { trud: 0, stoim: 0 }, capex: { trud: 0, stoim: 0 } };
            const ocRows = [
                { firma: 'OPEX',  trud: oc.opex.trud  || 0, stoim: oc.opex.stoim  || 0, color: OPEX_CAPEX_COLORS.OPEX  },
                { firma: 'CAPEX', trud: oc.capex.trud || 0, stoim: oc.capex.stoim || 0, color: OPEX_CAPEX_COLORS.CAPEX }
            ];
            const ocGod = { mes: d.faktMes.mes, naDate: d.faktMes.naDate, byFirmaGod: ocRows };
            ProductionDashboard.renderPie('pieTrudOC',  ocGod, 'trud',  'тыс. н·ч', 1000, 2, 'Фактически сдано с начала года — OPEX/CAPEX, трудоёмкость', 'byFirmaGod');
            ProductionDashboard.renderPie('pieStoimOC', ocGod, 'stoim', 'млн руб',  1e6,  3, 'Фактически сдано с начала года — OPEX/CAPEX, стоимость',   'byFirmaGod');
            // [ПОСТАВКА 005 / T130] те же диаграммы для «В РАБОТЕ» расчётного
            // месяца: незавершённые работы ([ПОСТАВКА 040] отправлено минус
            // завершённое) на конец месяца (текущий — на
            // текущую дату); [ПОСТАВКА 039] трудоёмкость по ПТО,
            // стоимость — по лучшему КП (как факт)
            ProductionDashboard.renderPie('pieTrudVrab',  d.vraboteMes, 'trud',  'тыс. н·ч', 1000, 2, 'В работе — трудоёмкость, по фирмам');
            ProductionDashboard.renderPie('pieStoimVrab', d.vraboteMes, 'stoim', 'млн руб',  1e6,  3, 'В работе — стоимость, по фирмам');
        } catch (e) {
            console.error('[ProductionDashboard.load]', e);
            toast('Ошибка загрузки данных дашборда', 'error');
        }
    },

    // ===== ЭКСПОРТ В POWERPOINT (.pptx) =============================
    // [ПОСТАВКА 006] — новая функция ProductionDashboard.exportPptx.
    // Передаём те же параметры, что при загрузке страницы (god, период
    // планов godOt/godDo, расчётный месяц mes) — презентация повторяет
    // текущее состояние экрана. Сервер считает данные, строит .pptx
    // (8 слайдов: титул, обе таблицы, две столбчатые, круговые «по
    // фирмам» факта и «в работе», методика), сохраняет его в
    // public/Экспорт/ и возвращает { path, relativePath, fileName };
    // файл открывается в новой вкладке — как в экспорте «Графика
    // изготовления» [ПОСТАВКА 001].
    async exportPptx() {
        toast('Генерация PowerPoint-файла...', 'info');
        try {
            const r = await api('GET', `/api/production-dashboard/export-pptx?god=${ProductionDashboard.god}${ProductionDashboard.planPeriodParams()}&mes=${ProductionDashboard.mesParam()}`);
            if (r.error) {
                toast('Ошибка экспорта: ' + r.error, 'error');
                return;
            }
            toast('Файл создан: ' + r.fileName, 'success');
            // Сервер вернул relativePath — открываем файл в новой вкладке
            if (r.relativePath) window.open(r.relativePath, '_blank');
        } catch (e) {
            console.error('[ProductionDashboard.exportPptx]', e);
            toast('Ошибка сети при экспорте', 'error');
        }
    },

    // ===== ФОРМАТИРОВАНИЕ ===========================================
    // тыс. н·ч: value/1000, 2 знака; млн руб: value/1e6, 3 знака.
    // 0 → «—» (пустая ячейка, как в образце заказчика)
    fmt(value, divisor, frac) {
        const v = (value || 0) / divisor;
        if (!v) return '—';
        return v.toLocaleString('ru-RU', {
            minimumFractionDigits: frac, maximumFractionDigits: frac
        });
    },

    // [T129] '2026-11-01…' → '01.11.2026' (дата расчёта в подзаголовке)
    fmtDate(dateStr) {
        const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
    },

    // ===== ТАБЛИЦЫ ==================================================
    // Структура по образцу заказчика:
    //   | строка | {год} (плановый год накопительный результат) | январь … декабрь |
    renderTables(d) {
        const blocks = [
            { tableId: 'tblTrud',  cap: `${d.god} (плановый год накопительный результат)`,
              data: d.trudoemkost, divisor: 1000, frac: 2,
              caption: 'Таблица 1. Трудоёмкость, тыс. нормо-часов' },
            { tableId: 'tblStoim', cap: `${d.god} (плановый год накопительный результат)`,
              data: d.stoimost, divisor: 1e6, frac: 3,
              caption: 'Таблица 2. Стоимость, млн руб.' }
        ];

        for (const b of blocks) {
            const tbl = document.getElementById(b.tableId);
            const thead = document.createElement('thead');
            const hr = document.createElement('tr');
            const th0 = document.createElement('th');
            th0.className = 'dash-corner';
            hr.appendChild(th0);
            const thYear = document.createElement('th');
            thYear.className = 'dash-year-col';
            thYear.textContent = b.cap;
            hr.appendChild(thYear);
            for (const mn of MONTHS) {
                const th = document.createElement('th');
                th.textContent = mn;
                hr.appendChild(th);
            }
            thead.appendChild(hr);

            const tbody = document.createElement('tbody');
            const rows = [
                { label: 'План',     months: b.data.plan,    year: b.data.planYear },
                { label: 'Факт',     months: b.data.fact,    year: b.data.factYear },
                { label: 'В работе', months: b.data.vrabote, year: b.data.vraboteRest }
            ];
            for (const row of rows) {
                const tr = document.createElement('tr');
                const th = document.createElement('th');
                th.className = 'dash-row-label ' + row.label.toLowerCase().replace(' ', '-');
                th.textContent = row.label;
                tr.appendChild(th);
                const tdYear = document.createElement('td');
                tdYear.className = 'dash-year-val';
                tdYear.textContent = ProductionDashboard.fmt(row.year, b.divisor, b.frac);
                tr.appendChild(tdYear);
                for (let m = 0; m < 12; m++) {
                    const td = document.createElement('td');
                    td.textContent = ProductionDashboard.fmt(row.months[m], b.divisor, b.frac);
                    tr.appendChild(td);
                }
                tbody.appendChild(tr);
            }

            tbl.innerHTML = '';
            const caption = document.createElement('caption');
            caption.textContent = b.caption;
            tbl.appendChild(caption);
            tbl.appendChild(thead);
            tbl.appendChild(tbody);
        }
    },

    // ===== СТОЛБЧАТАЯ ДИАГРАММА (чистый SVG, без библиотек) =========
    // Группы: «Накопительно» (результат года) + 12 месяцев;
    // в каждой группе 3 столбца: план / факт / в работе.
    renderChart(containerId, data, unitLabel, divisor, frac, chartTitle) {
        const box = document.getElementById(containerId);
        box.innerHTML = '';

        // [T128] подпись диаграммы — что показано: трудоёмкость или стоимость
        if (chartTitle) {
            const title = document.createElement('div');
            title.className = 'dash-chart-title';
            title.textContent = chartTitle;
            box.appendChild(title);
        }

        // значения диаграммы (в единицах таблицы)
        const groups = [];
        groups.push({ label: 'Накопительно', plan: data.planYear, fact: data.factYear, vrabote: data.vraboteRest });
        for (let m = 0; m < 12; m++) {
            groups.push({
                label: MONTHS[m],
                plan: data.plan[m] || 0,
                fact: data.fact[m] || 0,
                vrabote: data.vrabote[m] || 0
            });
        }
        const all = [];
        for (const g of groups) for (const s of SERIES) all.push((g[s.key] || 0) / divisor);
        const maxV = Math.max(...all, 0);

        // геометрия SVG (viewBox — диаграмма растягивается по ширине)
        const W = 1300, H = 280;
        const PAD_L = 70, PAD_R = 16, PAD_T = 18, PAD_B = 30;
        const plotW = W - PAD_L - PAD_R, plotH = H - PAD_T - PAD_B;
        const groupW = plotW / groups.length;
        const barW = Math.min(20, (groupW - 10) / SERIES.length);
        const fmtVal = v => ProductionDashboard.fmt(v, divisor, frac);

        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.setAttribute('class', 'dash-chart-svg');
        const el = (name, attrs = {}, text) => {
            const e = document.createElementNS(NS, name);
            for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]);
            if (text !== undefined) e.textContent = text;
            return e;
        };

        // сетка + подписи оси Y (4 деления; maxV уже в единицах отображения)
        const steps = 4;
        const fmtAxis = v => v.toLocaleString('ru-RU', {
            minimumFractionDigits: frac, maximumFractionDigits: frac
        });
        for (let i = 0; i <= steps; i++) {
            const v = maxV * (i / steps);
            const y = PAD_T + plotH - (maxV ? (v / maxV) * plotH : 0);
            svg.appendChild(el('line', {
                x1: PAD_L, y1: y, x2: W - PAD_R, y2: y,
                stroke: i === 0 ? '#9aa2ad' : '#e3e8ee', 'stroke-width': 1
            }));
            svg.appendChild(el('text', {
                x: PAD_L - 6, y: y + 4, 'text-anchor': 'end',
                'font-size': 10, fill: '#5b6773'
            }, fmtAxis(v)));
        }

        // столбцы групп
        groups.forEach((g, gi) => {
            const gx = PAD_L + gi * groupW;
            // разделитель групп месяцев (после «Накопительно»)
            if (gi === 1) {
                svg.appendChild(el('line', {
                    x1: gx - 4, y1: PAD_T, x2: gx - 4, y2: PAD_T + plotH,
                    stroke: '#b8c2cc', 'stroke-dasharray': '4 3', 'stroke-width': 1
                }));
            }
            SERIES.forEach((s, si) => {
                const v = (g[s.key] || 0) / divisor;
                const x = gx + 5 + si * (barW + 2);
                const h = maxV ? (v / maxV) * plotH : 0;
                const y = PAD_T + plotH - h;
                const rect = el('rect', {
                    x, y: h > 0 ? y : PAD_T + plotH - 2,
                    width: barW, height: h > 0 ? Math.max(h, 2) : 2,
                    fill: s.color, rx: 1.5
                });
                const title = el('title');
                title.textContent = `${g.label} — ${s.label}: ${fmtVal(g[s.key] || 0)} ${unitLabel}`;
                rect.appendChild(title);
                svg.appendChild(rect);
            });
            // подпись группы (каждый месяц — не влезает, поворачиваем)
            const lbl = el('text', {
                x: gx + groupW / 2, y: H - 10,
                'text-anchor': gi === 0 ? 'middle' : 'middle',
                'font-size': gi === 0 ? 10 : 9,
                fill: gi === 0 ? '#14304f' : '#5b6773',
                'font-weight': gi === 0 ? 700 : 400
            }, gi === 0 ? g.label : g.label.slice(0, 3));
            svg.appendChild(lbl);
        });

        // подпись «по месяцам» над месячными группами
        svg.appendChild(el('text', {
            x: PAD_L + groupW + (plotW - groupW) / 2, y: 11,
            'text-anchor': 'middle', 'font-size': 10, fill: '#8a93a0'
        }, 'по месяцам ' + ProductionDashboard.god + ' года'));

        box.appendChild(svg);

        // легенда
        const legend = document.createElement('div');
        legend.className = 'dash-legend';
        for (const s of SERIES) {
            const item = document.createElement('span');
            item.className = 'dash-legend-item';
            const sw = document.createElement('i');
            sw.style.background = s.color;
            item.appendChild(sw);
            item.appendChild(document.createTextNode(s.label));
            legend.appendChild(item);
        }
        box.appendChild(legend);
    },

    // ===== 3D-КРУГОВАЯ ДИАГРАММА (чистый SVG, без библиотек) ========
    // [T129] «Фактически сдано по фирмам» за расчётный месяц: наклон
    // (перспектива) 25° — эллипс с вертикальным сжатием sin 25° ≈ 0.423
    // и «толщиной» (боковая стенка) у видимой, нижней половины;
    // сектора — по убыванию значения, фирмы с нулевым показателем
    // не берутся в отрисовку.
    // [ПОСТАВКА 005 / T130] та же функция рисует «В работе по фирмам» —
    // данные vraboteMes (незавершённые работы на конец месяца по фирмам
    // [ПОСТАВКА 040]; [ПОСТАВКА 039] трудоёмкость — по ПТО, стоимость —
    // по лучшему КП).
    // [ПОСТАВКА 020] listKey — какой разрез по фирмам взять из переданного
    // объекта: 'byFirmaGod' — НАКОПИТЕЛЬНО с начала года по расчётный месяц
    // («Фактически сдано»); не передан — 'byFirma', разрез расчётного
    // месяца («В работе» — без изменений).
    renderPie(containerId, faktMes, metric, unitLabel, divisor, frac, pieTitle, listKey) {
        const cumulative = listKey === 'byFirmaGod'; // [ПОСТАВКА 020]
        const box = document.getElementById(containerId);
        box.innerHTML = '';

        // подпись диаграммы — что показано (трудоёмкость / стоимость)
        const title = document.createElement('div');
        title.className = 'dash-chart-title';
        title.textContent = pieTitle;
        box.appendChild(title);

        // подзаголовок: расчётный месяц и дата, на которую посчитан факт
        // [ПОСТАВКА 020] для накопительного разреза — период «январь — месяц»
        const sub = document.createElement('div');
        sub.className = 'dash-pie-sub';
        const mesN = ((faktMes && faktMes.mes) || 1);
        sub.textContent = (cumulative
            ? `январь — ${MONTHS[mesN - 1]}`
            : MONTHS[mesN - 1]) + ` ${ProductionDashboard.god}`
            + (cumulative ? ' · накопительно с начала года' : '')
            + (faktMes && faktMes.naDate ? ` · данные на ${ProductionDashboard.fmtDate(faktMes.naDate)}` : '');
        box.appendChild(sub);

        // сектора: только фирмы с НЕнулевым показателем (нули не берутся
        // в отрисовку), по убыванию значения; [ПОСТАВКА 020] разрез —
        // listKey ('byFirmaGod' — накопительно с начала года; по умолчанию
        // 'byFirma' — расчётный месяц); [ПОСТАВКА 023] color — фиксированный
        // цвет категории (OPEX/CAPEX), без него — по порядку сектора
        const rows = ((faktMes && faktMes[listKey || 'byFirma']) || [])
            .map(v => ({ firma: v.firma, val: v[metric] || 0, color: v.color }))
            .filter(v => v.val > 0)
            .sort((a, b) => b.val - a.val);
        const total = rows.reduce((s, v) => s + v.val, 0);
        if (!rows.length || !total) {
            const empty = document.createElement('div');
            empty.className = 'dash-pie-empty';
            // [ПОСТАВКА 020] текст пустого разреза — по типу диаграммы
            empty.textContent = cumulative
                ? 'Нет данных с начала года по расчётный месяц'
                : 'Нет данных за расчётный месяц';
            box.appendChild(empty);
            return;
        }
        const pct = v => (v / total * 100)
            .toLocaleString('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
        const fmtVal = v => ProductionDashboard.fmt(v, divisor, frac);

        // геометрия: наклон 25°, «толщина» пирога, верхняя грань — эллипс
        const TILT = 25 * Math.PI / 180;      // угол наклона (перспективы) к зрителю
        const K = Math.sin(TILT);             // сжатие эллипса по вертикали
        const W = 560, H = 330;
        const CX = W / 2, CY = 148;           // центр ВЕРХНЕЙ грани
        const R = 122, DEPTH = 40;            // радиус и «толщина» 3D-пирога
        const PT = (a, k) => [
            CX + (k || 1) * R * Math.cos(a),
            CY + (k || 1) * R * K * Math.sin(a)
        ];

        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.setAttribute('class', 'dash-pie-svg');
        const el = (name, attrs = {}, text) => {
            const e = document.createElementNS(NS, name);
            for (const kk of Object.keys(attrs)) e.setAttribute(kk, attrs[kk]);
            if (text !== undefined) e.textContent = text;
            return e;
        };

        // сектора: старт сверху (-90°), по часовой стрелке
        let a1 = -Math.PI / 2;
        rows.forEach((row, i) => {
            const a2 = a1 + (row.val / total) * Math.PI * 2;
            const color = row.color || PIE_COLORS[i % PIE_COLORS.length]; // [ПОСТАВКА 023]
            const tip = `${row.firma}: ${fmtVal(row.val)} ${unitLabel} (${pct(row.val)}%)`;

            // боковая стенка («3D»): видимая часть дуги сектора — нижняя
            // половина эллипса (0..180° в экранных координатах)
            const b1 = Math.max(a1, 0), b2 = Math.min(a2, Math.PI);
            if (b2 > b1) {
                const [x1, y1] = PT(b1), [x2, y2] = PT(b2);
                const wall = el('path', {
                    d: `M ${x1} ${y1} L ${x1} ${y1 + DEPTH} `
                       + `A ${R} ${R * K} 0 0 1 ${x2} ${y2 + DEPTH} `
                       + `L ${x2} ${y2} A ${R} ${R * K} 0 0 0 ${x1} ${y1} Z`,
                    fill: ProductionDashboard.shade(color, 0.68),
                    stroke: '#ffffff', 'stroke-width': 0.6
                });
                wall.appendChild(el('title', {}, tip));
                svg.appendChild(wall);
            }

            // верхняя грань сектора (сектор 360° — одним контуром)
            const [sx, sy] = PT(a1), [ex, ey] = PT(a2);
            const span = a2 - a1;
            const face = el('path', {
                d: span >= Math.PI * 2 - 1e-9
                    ? `M ${CX} ${CY - R * K} A ${R} ${R * K} 0 1 1 ${CX} ${CY + R * K} `
                      + `A ${R} ${R * K} 0 1 1 ${CX} ${CY - R * K} Z`
                    : `M ${CX} ${CY} L ${sx} ${sy} A ${R} ${R * K} 0 ${span > Math.PI ? 1 : 0} 1 ${ex} ${ey} Z`,
                fill: color, stroke: '#ffffff', 'stroke-width': 1
            });
            face.appendChild(el('title', {}, tip));
            svg.appendChild(face);

            // процент на секторе — только если он крупный (>= 20°)
            if (span >= 20 * Math.PI / 180) {
                const [lx, ly] = PT((a1 + a2) / 2, 0.62);
                svg.appendChild(el('text', {
                    x: lx, y: ly + 4, 'text-anchor': 'middle',
                    'font-size': 11, 'font-weight': 700, fill: '#ffffff',
                    'paint-order': 'stroke', stroke: 'rgba(0,0,0,0.35)', 'stroke-width': 2
                }, pct(row.val) + '%'));
            }
            a1 = a2;
        });

        box.appendChild(svg);

        // легенда: фирма — значение (в единицах таблицы) и доля
        const legend = document.createElement('div');
        legend.className = 'dash-legend';
        rows.forEach((row, i) => {
            const item = document.createElement('span');
            item.className = 'dash-legend-item';
            const sw = document.createElement('i');
            sw.style.background = row.color || PIE_COLORS[i % PIE_COLORS.length]; // [ПОСТАВКА 023]
            item.appendChild(sw);
            item.appendChild(document.createTextNode(
                `${row.firma} — ${fmtVal(row.val)} ${unitLabel} (${pct(row.val)}%)`));
            legend.appendChild(item);
        });
        box.appendChild(legend);
    },

    // [T129] затемнение цвета (боковая стенка «3D»): множитель 0..1
    shade(hex, k) {
        const m = String(hex).match(/^#([0-9a-f]{6})$/i);
        if (!m) return hex;
        const n = parseInt(m[1], 16);
        return '#' + [n >> 16 & 255, n >> 8 & 255, n & 255]
            .map(v => Math.round(v * k).toString(16).padStart(2, '0')).join('');
    }
};
