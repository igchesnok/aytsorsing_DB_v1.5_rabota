// ============================================================
// [ПОСТАВКА 016] public/js/app-production-dashboard-hist.js
// ТОЧКА ВХОДА: СТРАНИЦА «ИСТОРИЧЕСКИЕ ДАННЫЕ — ДАШБОРД ПРОИЗВОДСТВА»
// ============================================================
// Ручной ввод показателей «Презентации по Аутсорсингу» для месяцев, которых
// нет в БД (программа введена в 2026 году — данные БД заносятся только
// с августа): прошедшие годы целиком + добор текущего года по месяцам.
// Значения СКЛАДЫВАЮТСЯ с расчётом по БД (итог = БД + ввод) — сервер,
// src/routes/productionDashboardRoutes.js (computeDashboard, opts.hist).
//
// Единицы: на странице — как на дашборде (тыс. н·ч и млн руб.), в БД —
// СЫРЫЕ (н·ч и руб.): трудоёмкость ×1000, стоимость ×1 000 000.
// «В работе» — ОСТАТОК на КОНЕЦ месяца (как на дашборде).
//
// [ПОСТАВКА 017] Исправления:
// 1) Год в поле «hGod» — ИСТОРИЧЕСКИЕ данные: max = ТЕКУЩИЙ год (ставится
//    скриптом; статичный max="2100" из HTML 016 убран), значения вне
//    диапазона 1990–текущий отклоняются, поле восстанавливает прежний год.
// 2) Смена года в поле «hGod» ОБНОВЛЯЕТ ИНТЕРФЕЙС АВТОМАТИЧЕСКИ; несохранённые
//    правки прежнего года перед переключением СОХРАНЯЮТСЯ (автосохранение;
//    при ошибке сохранения переключение отменяется, правки остаются).
//    Явная перезагрузка ТОГО ЖЕ года с несохранёнными правками — только
//    после подтверждения (правки нельзя потерять молча).
//
// [ПОСТАВКА 018] Устранено дублирование ввода (одно значение — один ввод):
// 1) ФАКТ и «В РАБОТЕ» (трудоёмкость и стоимость) месячной таблицы больше
//    НЕ вводятся — они ВСЕГДА равны Σ из «Разреза по фирмам» и пересчитываются
//    при каждом изменении фирм. Старые данные 016, где факт месяца ≠ Σ фирм,
//    при загрузке помечаются ⚠ и при сохранении приводятся к Σ фирм.
// 2) В группе OPEX/CAPEX вводится только CAPEX (факт и остаток «в работе»,
//    трудоёмкость и стоимость); OPEX — РАСЧЁТ: OPEX = Факт − CAPEX
//    (для остатка: OPEX = В работе − CAPEX). В БД хранится OPEX (как и
//    раньше), CAPEX дашборда = факт − OPEX — значения сходятся.
//    Подпись «OPEX:» под полем CAPEX — расчётное значение; «БД:» — CAPEX
//    базы месяца (dbRef: fact_capex_* / vrabote_capex_*).
// Сервер и БД не менялись.
// ============================================================
import { auth } from './common/auth.js';
import { api, toast, esc } from './common/utils.js';
import { connectWs, setHandlers } from './common/websocket.js';

// Проверка авторизации (как на других страницах)
if (!auth.isAuthenticated()) {
    window.location.href = '/pages/login.html';
}

// ---------- Константы ----------
const MONTHS_RU = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн',
                   'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
const MONTHS_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
                     'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
// [ПОСТАВКА 018] строки месячной таблицы:
//   src: 'months' — поле dash_hist (сохраняется в БД);
//   src: 'capex'  — поле ввода CAPEX (в БД НЕ хранится: OPEX = база − CAPEX);
//   edit: 'input' — поле ввода; 'derived' — расчётное (только чтение);
//   base/opex — для строк CAPEX: база (Факт/В работе) и поле OPEX в dash_hist;
//   db — имя поля CAPEX в справке БД (dbRef, productionDashboardRoutes.js).
const ROWS = [
    { key: 'plan_t',         label: 'План (ввод)',                sub: 'трудоёмкость',                    unit: 'тыс. н·ч', div: 1000, frac: 2, kind: 'sum',  src: 'months', edit: 'input' },
    { key: 'plan_s',         label: 'План (ввод)',                sub: 'стоимость',                       unit: 'млн руб',  div: 1e6,  frac: 3, kind: 'sum',  src: 'months', edit: 'input' },
    { key: 'fact_t',         label: 'Факт = Σ фирм (авто)',       sub: 'трудоёмкость',                    unit: 'тыс. н·ч', div: 1000, frac: 2, kind: 'sum',  src: 'months', edit: 'derived' },
    { key: 'fact_s',         label: 'Факт = Σ фирм (авто)',       sub: 'стоимость',                       unit: 'млн руб',  div: 1e6,  frac: 3, kind: 'sum',  src: 'months', edit: 'derived' },
    { key: 'vrabote_t',      label: 'В работе = Σ фирм (авто)',   sub: 'остаток на конец месяца, трудоёмкость', unit: 'тыс. н·ч', div: 1000, frac: 2, kind: 'rest', src: 'months', edit: 'derived' },
    { key: 'vrabote_s',      label: 'В работе = Σ фирм (авто)',   sub: 'остаток на конец месяца, стоимость',    unit: 'млн руб',  div: 1e6,  frac: 3, kind: 'rest', src: 'months', edit: 'derived' },
    { key: 'capex_fact_t',   label: 'CAPEX (ввод)',               sub: 'OPEX = Факт − CAPEX, трудоёмкость',     unit: 'тыс. н·ч', div: 1000, frac: 2, kind: 'sum',  src: 'capex', edit: 'input', base: 'fact_t',    opex: 'fact_opex_t',    db: 'fact_capex_t' },
    { key: 'capex_fact_s',   label: 'CAPEX (ввод)',               sub: 'OPEX = Факт − CAPEX, стоимость',        unit: 'млн руб',  div: 1e6,  frac: 3, kind: 'sum',  src: 'capex', edit: 'input', base: 'fact_s',    opex: 'fact_opex_s',    db: 'fact_capex_s' },
    { key: 'fact_opex_t',    label: 'OPEX (расчёт)',              sub: '= Факт − CAPEX, трудоёмкость',          unit: 'тыс. н·ч', div: 1000, frac: 2, kind: 'sum',  src: 'months', edit: 'derived' },
    { key: 'fact_opex_s',    label: 'OPEX (расчёт)',              sub: '= Факт − CAPEX, стоимость',             unit: 'млн руб',  div: 1e6,  frac: 3, kind: 'sum',  src: 'months', edit: 'derived' },
    { key: 'capex_vr_t',     label: 'CAPEX (ввод)',               sub: 'OPEX = В работе − CAPEX, трудоёмкость', unit: 'тыс. н·ч', div: 1000, frac: 2, kind: 'rest', src: 'capex', edit: 'input', base: 'vrabote_t', opex: 'vrabote_opex_t', db: 'vrabote_capex_t' },
    { key: 'capex_vr_s',     label: 'CAPEX (ввод)',               sub: 'OPEX = В работе − CAPEX, стоимость',    unit: 'млн руб',  div: 1e6,  frac: 3, kind: 'rest', src: 'capex', edit: 'input', base: 'vrabote_s', opex: 'vrabote_opex_s', db: 'vrabote_capex_s' },
    { key: 'vrabote_opex_t', label: 'OPEX (расчёт)',              sub: '= В работе − CAPEX, трудоёмкость',      unit: 'тыс. н·ч', div: 1000, frac: 2, kind: 'rest', src: 'months', edit: 'derived' },
    { key: 'vrabote_opex_s', label: 'OPEX (расчёт)',              sub: '= В работе − CAPEX, стоимость',         unit: 'млн руб',  div: 1e6,  frac: 3, kind: 'rest', src: 'months', edit: 'derived' }
];
const CAPEX_ROWS = ROWS.filter(r => r.src === 'capex'); // [ПОСТАВКА 018]
const GROUPS = ['ПЛАН (ввод)', 'ФАКТ = Σ фирм (авто)', 'В РАБОТЕ = Σ фирм (авто)', 'OPEX / CAPEX ФАКТА', 'OPEX / CAPEX «В РАБОТЕ»']; // [ПОСТАВКА 018]
const GROUP_OF = {
    plan_t: 0, plan_s: 0,
    fact_t: 1, fact_s: 1,
    vrabote_t: 2, vrabote_s: 2,
    capex_fact_t: 3, capex_fact_s: 3, fact_opex_t: 3, fact_opex_s: 3,
    capex_vr_t: 4, capex_vr_s: 4, vrabote_opex_t: 4, vrabote_opex_s: 4
};
// строки фирменной таблицы (поля dash_hist_firma)
const FIRMA_ROWS = [
    { key: 'fact_t',    label: 'Факт',                               sub: 'трудоёмкость', unit: 'тыс. н·ч', div: 1000, frac: 2, kind: 'sum' },
    { key: 'fact_s',    label: 'Факт',                               sub: 'стоимость',    unit: 'млн руб',  div: 1e6,  frac: 3, kind: 'sum' },
    { key: 'vrabote_t', label: 'В работе (остаток на конец месяца)', sub: 'трудоёмкость', unit: 'тыс. н·ч', div: 1000, frac: 2, kind: 'rest' },
    { key: 'vrabote_s', label: 'В работе (остаток на конец месяца)', sub: 'стоимость',    unit: 'млн руб',  div: 1e6,  frac: 3, kind: 'rest' }
];
const NO_KP = 'Без лучшего КП';

// ---------- Состояние ----------
// месяцы: [12] { plan_t, plan_s, … vrabote_opex_s } — СЫРЫЕ единицы, поля dash_hist
//         (факт/в работе/OPEX — расчётные, держатся актуальными recomputeMonth)
// capex:  [12] { capex_fact_t, capex_fact_s, capex_vr_t, capex_vr_s } — ввод CAPEX (сырые)
// фирмы:  [{ firma, months: [12] { fact_t, fact_s, vrabote_t, vrabote_s } }]
// stale:  [{ mes, msgs }] — расхождения старых данных 016 (факт месяца ≠ Σ фирм)
let state = { god: null, months: [], capex: [], firms: [], db: null, firmyNames: [], stale: [] };
let dirty = false; // несохранённые правки (для WebSocket-подсказки)
let reloadTimer = null;
let loadingYear = false; // [ПОСТАВКА 017] защита от двойной загрузки (Enter + change)

const $ = id => document.getElementById(id);
const zeroMonth = () => {
    const o = {};
    ROWS.forEach(r => { if (r.src === 'months') o[r.key] = 0; });
    return o;
};
const zeroCapex = () => { // [ПОСТАВКА 018]
    const o = {};
    CAPEX_ROWS.forEach(r => { o[r.key] = 0; });
    return o;
};
const zeroFirmaMonth = () => {
    const o = {};
    FIRMA_ROWS.forEach(r => { o[r.key] = 0; });
    return o;
};

// ввод «1 686,5» → 1686.5 (пустое/некорректное → 0)
function parseNum(v) {
    if (v === null || v === undefined) return 0;
    const s = String(v).replace(/\s/g, '').replace(',', '.').trim();
    if (!s) return 0;
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : 0;
}
// значение ввода в СЫРЫХ единицах → текст поля (тыс./млн, запятая, без хвостовых нулей)
function fmtInput(raw, div) {
    if (!raw) return '';
    let s = (raw / div).toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
    return s.replace('.', ',');
}
// сырые единицы → подпись «БД:» / значение «Год»
function fmtVal(raw, div, frac) {
    if (!raw) return '';
    let s = (raw / div).toFixed(frac);
    s = s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    return s.replace('.', ',');
}
// [ПОСТАВКА 018] формат для сообщений проверок (0 показывается как «0»)
function fmtNum(raw, div, frac) { return raw ? fmtVal(raw, div, frac) : '0'; }
// подпись «БД:» под полем
function dbCaption(raw, div, frac) {
    if (!raw) return '';
    return 'БД: ' + fmtVal(raw, div, frac);
}

// ============================================================
// [ПОСТАВКА 018] РАСЧЁТ: одно значение — один ввод
// ============================================================
// Σ по фирмам за месяц m (0..11) — только фирмы с именем (как при сохранении)
function firmsSum(key, m) {
    let s = 0;
    for (const f of (state.firms || [])) {
        if (!f.firma || !f.firma.trim()) continue;
        s += (f.months[m][key] || 0);
    }
    return s;
}
// пересчёт месяца: Факт/В работе = Σ фирм; OPEX = база − CAPEX (ввод)
function recomputeMonth(m) {
    const mo = state.months[m], c = state.capex[m];
    if (!mo || !c) return;
    mo.fact_t = firmsSum('fact_t', m);
    mo.fact_s = firmsSum('fact_s', m);
    mo.vrabote_t = firmsSum('vrabote_t', m);
    mo.vrabote_s = firmsSum('vrabote_s', m);
    mo.fact_opex_t = mo.fact_t - (c.capex_fact_t || 0);
    mo.fact_opex_s = mo.fact_s - (c.capex_fact_s || 0);
    mo.vrabote_opex_t = mo.vrabote_t - (c.capex_vr_t || 0);
    mo.vrabote_opex_s = mo.vrabote_s - (c.capex_vr_s || 0);
}
function recomputeAllMonths() {
    for (let m = 0; m < 12; m++) recomputeMonth(m);
}

// [ПОСТАВКА 017] границы года: это ИСТОРИЧЕСКИЕ данные — позже текущего года
// данных не бывает (статичный max="2100" был ошибкой поставки 016)
const MIN_YEAR = 1990;
const MAX_YEAR = () => new Date().getFullYear();
// нормализация года в поле: пусто → текущий год; не целое/вне 1990–текущий → null
function normalizeYear() {
    const raw = parseNum($('hGod').value);
    if (!raw) return String(MAX_YEAR());
    if (!Number.isInteger(raw) || raw < MIN_YEAR || raw > MAX_YEAR()) return null;
    return String(raw);
}
// сообщение о недопустимом годе
const YEAR_MSG = () => `Год должен быть от ${MIN_YEAR} до ${MAX_YEAR()} — это исторические данные, позже текущего года быть не может`;

// ============================================================
// ЗАГРУЗКА ГОДА: GET /api/production-dashboard/hist?god=YYYY
// [ПОСТАВКА 017] при переключении на другой год несохранённые правки
// прежнего года сначала сохраняются (автосохранение), затем загружается
// новый год; при ошибке сохранения переключение отменяется
// ============================================================
async function loadYear() {
    if (loadingYear) return; // Enter + change не должны запускать загрузку дважды
    const god = normalizeYear();
    if (!god) {
        $('hGod').value = String(state.god || MAX_YEAR());
        toast(YEAR_MSG(), 'warning');
        return;
    }
    // явная перезагрузка ТОГО ЖЕ года с несохранёнными правками — подтвердить потерю правок
    if (state.god === god && dirty &&
        !confirm(`В году ${god} есть несохранённые изменения. Перезагрузить без сохранения? Правки будут потеряны.`)) return;
    loadingYear = true;
    try {
        // смена года с несохранёнными правками: сначала СОХРАНИТЬ прежний год
        if (dirty && state.god && state.god !== god) {
            const prevGod = state.god;
            try {
                await postYear(prevGod);
                dirty = false;
                toast(`Изменения года ${prevGod} сохранены — загружается год ${god}`, 'success');
            } catch (e) {
                $('hGod').value = prevGod; // остаёмся на прежнем году — правки не потеряны
                toast('Год не переключён: не удалось сохранить изменения года ' + prevGod +
                      ' — ' + (e.message || ''), 'error');
                return;
            }
        }
        $('hGod').value = god;
        $('hGod').max = String(MAX_YEAR()); // если страница открыта через Новый год
        const d = await api('GET', `/api/production-dashboard/hist?god=${god}`);
        state.god = god;
        // месяцы из БД (dash_hist) → [12] сырых строк (только сохраняемые поля)
        state.months = Array.from({ length: 12 }, zeroMonth);
        for (const m of (d.months || [])) {
            const i = Number(m.mes) - 1;
            if (!(i >= 0 && i <= 11)) continue;
            ROWS.forEach(r => { if (r.src === 'months') state.months[i][r.key] = Number(m[r.key]) || 0; });
        }
        // фирмы (dash_hist_firma) — группировка по имени
        const byF = new Map();
        for (const f of (d.firms || [])) {
            const name = String(f.firma || '');
            let rec = byF.get(name);
            if (!rec) { rec = { firma: name, months: Array.from({ length: 12 }, zeroFirmaMonth) }; byF.set(name, rec); }
            const i = Number(f.mes) - 1;
            if (!(i >= 0 && i <= 11)) continue;
            FIRMA_ROWS.forEach(r => { rec.months[i][r.key] = Number(f[r.key]) || 0; });
        }
        state.firms = [...byF.values()].sort((a, b) => a.firma.localeCompare(b.firma, 'ru'));
        // справка по БД (без исторических) + справочник фирм
        state.db = d.db || null;
        state.firmyNames = d.firmy || [];
        // [ПОСТАВКА 018] CAPEX из старых данных: CAPEX = база (Σ фирм) − сохранённый
        // OPEX — сохранённый OPEX при этом НЕ меняется; расхождения старых данных
        // 016 (факт месяца ≠ Σ фирм, OPEX > базы) собираются в state.stale
        state.capex = Array.from({ length: 12 }, zeroCapex);
        state.stale = [];
        const DIFF = (a, b) => Math.abs(a - b) > Math.max(1e-6, 0.001 * Math.max(Math.abs(a), Math.abs(b)));
        for (let m = 0; m < 12; m++) {
            const msgs = [];
            for (const r of CAPEX_ROWS) {
                const base = firmsSum(r.base, m);
                const opex = state.months[m][r.opex] || 0;
                if (opex > base + 1e-6) {
                    msgs.push(`OPEX ${fmtNum(opex, r.div, r.frac)} больше базы ${fmtNum(base, r.div, r.frac)} — OPEX будет пересчитан (OPEX = база − CAPEX)`);
                }
                state.capex[m][r.key] = Math.max(0, base - opex);
            }
            for (const k of ['fact_t', 'fact_s', 'vrabote_t', 'vrabote_s']) {
                const row = ROWS.find(x => x.key === k);
                const stored = state.months[m][k] || 0;
                const sum = firmsSum(k, m);
                if ((stored || sum) && DIFF(stored, sum)) {
                    const nm = row.label.replace(' (авто)', '') + ' (' + (row.div === 1000 ? 'трудоёмкость' : 'стоимость') + ')';
                    msgs.push(`${nm}: сохранено ${fmtNum(stored, row.div, row.frac)} ≠ Σ фирм ${fmtNum(sum, row.div, row.frac)}`);
                }
            }
            if (msgs.length) state.stale.push({ mes: m, msgs });
        }
        recomputeAllMonths(); // Факт/В работе := Σ фирм; OPEX := база − CAPEX
        dirty = false;
        renderAll();
        toast(`Год ${god} загружен${(d.months || []).length || state.firms.length ? '' : ' (исторических данных нет — заполните месяцы)'}`, 'success');
        if (state.stale.length) {
            toast('В старых данных (введены в 016) есть расхождения с Σ фирм — см. ⚠ под таблицей фирм', 'warning');
        }
    } catch (e) {
        toast('Ошибка загрузки: ' + e.message, 'error');
    } finally {
        loadingYear = false; // [ПОСТАВКА 017]
    }
}

// ============================================================
// СОХРАНЕНИЕ ГОДА: POST /api/production-dashboard/hist (год целиком)
// [ПОСТАВКА 017] postYear(god) выделен отдельно — используется и кнопкой
// «💾 Сохранить год», и автосохранением при смене года (loadYear)
// ============================================================
async function postYear(god) {
    recomputeAllMonths(); // [ПОСТАВКА 018] гарантирует: Факт/В работе = Σ фирм, OPEX = база − CAPEX
    const payload = {
        god,
        months: state.months.map((r, i) => ({ mes: i + 1, ...r })),
        firms: state.firms
            .filter(f => f.firma && f.firma.trim())
            .map(f => ({ firma: f.firma.trim(), months: f.months.map((r, i) => ({ mes: i + 1, ...r })) }))
    };
    return api('POST', '/api/production-dashboard/hist', payload);
}

async function saveYear() {
    if (!state.god) { toast('Сначала загрузите год', 'warning'); return; }
    try {
        const res = await postYear(state.god);
        dirty = false;
        state.stale = []; // [ПОСТАВКА 018] сохранено = приведено к Σ фирм
        toast(`Сохранено: месяцев ${res.months || 0}, строк фирм ${res.firmRows || 0} — дашборд обновится автоматически`, 'success');
        renderAll(); // перерисовать (снимаются выделения несохранённых ячеек)
    } catch (e) {
        toast('Ошибка сохранения: ' + (e.message || ''), 'error');
    }
}

// ============================================================
// ОЧИСТКА ГОДА: DELETE /api/production-dashboard/hist?god=YYYY
// ============================================================
async function clearYear() {
    if (!state.god) { toast('Сначала загрузите год', 'warning'); return; }
    if (!confirm(`Удалить ВСЕ исторические данные года ${state.god} (месяцы и фирмы)?`)) return;
    try {
        await api('DELETE', `/api/production-dashboard/hist?god=${state.god}`);
        dirty = false;
        await loadYear();
    } catch (e) {
        toast('Ошибка очистки: ' + e.message, 'error');
    }
}

// ============================================================
// ОТРИСОВКА
// ============================================================
function monthHeader() {
    let h = '<tr><th class="hist-row-label">Показатель</th><th class="hist-unit" style="position:sticky;left:250px;z-index:2;"></th>';
    for (let m = 1; m <= 12; m++) h += `<th title="${MONTHS_FULL[m - 1]}">${MONTHS_RU[m - 1]}</th>`;
    h += '<th class="hist-year-col" title="Сумма за год (для «в работе» и его OPEX/CAPEX — остаток на конец последнего месяца с данными)">Год</th></tr>';
    return h;
}

function renderMonths() {
    const tbl = $('tblMonths');
    let html = `<caption>Месячные показатели года ${esc(state.god || '')} — ввод только План и CAPEX, Факт/«В работе»/OPEX = расчёт [ПОСТАВКА 018]</caption>`;
    html += monthHeader();
    let lastGroup = -1;
    for (const r of ROWS) {
        if (GROUP_OF[r.key] !== lastGroup) {
            lastGroup = GROUP_OF[r.key];
            html += `<tr><th class="hist-group-row" colspan="14">${GROUPS[lastGroup]}</th></tr>`;
        }
        html += `<tr><th class="hist-row-label">${r.label}<div style="font-weight:400;color:#5b6773;font-size:10px;">${r.sub}</div></th>` +
                `<td class="hist-unit">${r.unit}</td>`;
        for (let m = 1; m <= 12; m++) {
            if (r.edit === 'input' && r.src === 'capex') {
                // [ПОСТАВКА 018] CAPEX — ввод; под полем: «OPEX:» (расчёт) + «БД:» (CAPEX базы месяца)
                const cap = (state.capex[m - 1] || zeroCapex())[r.key] || 0;
                const dbRaw = state.db && state.db.months ? (state.db.months[m - 1][r.db] || 0) : 0;
                const dbCap = dbCaption(dbRaw, r.div, r.frac);
                const opex = (state.months[m - 1] || zeroMonth())[r.opex] || 0;
                html += `<td><input class="hist-input${cap ? ' dirty-cell' : ''}" data-key="${r.key}" data-mes="${m}" ` +
                        `inputmode="decimal" value="${fmtInput(cap, r.div)}" ` +
                        `title="${MONTHS_FULL[m - 1]}: ${r.label} (${r.sub}), ${r.unit}">` +
                        `<div class="hist-opex${opex < 0 ? ' neg' : ''}" id="opexcap-${r.key}-${m}">${opex ? 'OPEX: ' + fmtVal(opex, r.div, r.frac) : ''}</div>` +
                        `<div class="hist-db${dbCap ? ' has-value' : ''}">${dbCap}</div></td>`;
            } else if (r.edit === 'input') {
                // план — как в 016
                const raw = (state.months[m - 1] || zeroMonth())[r.key] || 0;
                const dbRaw = state.db && state.db.months ? (state.db.months[m - 1][r.key] || 0) : 0;
                const cap = dbCaption(dbRaw, r.div, r.frac);
                html += `<td><input class="hist-input${raw ? ' dirty-cell' : ''}" data-key="${r.key}" data-mes="${m}" ` +
                        `inputmode="decimal" value="${fmtInput(raw, r.div)}" ` +
                        `title="${MONTHS_FULL[m - 1]}: ${r.label} (${r.sub}), ${r.unit}">` +
                        `<div class="hist-db${cap ? ' has-value' : ''}">${cap}</div></td>`;
            } else {
                // [ПОСТАВКА 018] расчётное поле (Факт/В работе = Σ фирм; OPEX = база − CAPEX)
                const raw = (state.months[m - 1] || zeroMonth())[r.key] || 0;
                const dbRaw = state.db && state.db.months ? (state.db.months[m - 1][r.key] || 0) : 0;
                const cap = dbCaption(dbRaw, r.div, r.frac);
                const neg = raw < 0;
                html += `<td><div class="hist-der${neg ? ' neg' : ''}" id="der-${r.key}-${m}" ` +
                        `title="${MONTHS_FULL[m - 1]}: ${r.label} (${r.sub}), ${r.unit} — рассчитывается автоматически">` +
                        `${fmtInput(raw, r.div)}</div>` +
                        `<div class="hist-db${cap ? ' has-value' : ''}">${cap}</div></td>`;
            }
        }
        html += `<td class="hist-year-val" id="yearVal-${r.key}"></td></tr>`;
    }
    tbl.innerHTML = html;
    // значения «Год»
    for (const r of ROWS) updateYearCell(r.key);
}

// колонка «Год»: sum — Σ(БД + ввод); rest — остаток на конец последнего месяца с данными
// [ПОСТАВКА 018] для строк CAPEX: БД = dbRef.fact_capex_* / vrabote_capex_*, ввод = state.capex
function mergedSeries(key) {
    const row = ROWS.find(r => r.key === key) || {};
    const s = [];
    for (let m = 1; m <= 12; m++) {
        if (row.src === 'capex') {
            const db = state.db && state.db.months ? (state.db.months[m - 1][row.db] || 0) : 0;
            s.push(db + ((state.capex[m - 1] || {})[key] || 0));
        } else {
            const db = state.db && state.db.months ? (state.db.months[m - 1][key] || 0) : 0;
            s.push(db + ((state.months[m - 1] || {})[key] || 0));
        }
    }
    return s;
}
function updateYearCell(key) {
    const row = ROWS.find(r => r.key === key);
    if (!row) return;
    const s = mergedSeries(key);
    let val = 0;
    if (row.kind === 'sum') val = s.reduce((a, b) => a + b, 0);
    else { // остаток на конец последнего месяца с данными (как «накопительный результат» дашборда)
        for (let m = 11; m >= 0; m--) { if (s[m]) { val = s[m]; break; } }
    }
    const el = $(`yearVal-${key}`);
    if (el) el.textContent = fmtVal(val, row.div, row.frac);
}

// [ПОСТАВКА 018] живое обновление расчётных ячеек и колонки «Год» без перерисовки таблиц
function refreshDerivedCells() {
    for (const r of ROWS) {
        for (let m = 1; m <= 12; m++) {
            if (r.edit === 'derived') {
                const el = $(`der-${r.key}-${m}`);
                if (el) {
                    const raw = (state.months[m - 1] || {})[r.key] || 0;
                    el.textContent = fmtInput(raw, r.div);
                    el.classList.toggle('neg', raw < 0);
                }
            } else if (r.src === 'capex') {
                const el = $(`opexcap-${r.key}-${m}`);
                if (el) {
                    const opex = (state.months[m - 1] || {})[r.opex] || 0;
                    el.textContent = opex ? 'OPEX: ' + fmtVal(opex, r.div, r.frac) : '';
                    el.classList.toggle('neg', opex < 0);
                }
            }
        }
        updateYearCell(r.key);
    }
}

function renderFirms() {
    const tbl = $('tblFirms');
    let html = `<caption>Разрез по фирмам года ${esc(state.god || '')} — ввод факта и остатка «в работе»; Σ фирм = строки «Факт»/«В работе» месячной таблицы [ПОСТАВКА 018]</caption>`;
    html += monthHeader();
    (state.firms || []).forEach((f, idx) => {
        html += `<tr class="firm-head"><td colspan="14">` +
                `<input class="firm-name" data-fidx="${idx}" list="firmyList" value="${esc(f.firma)}" placeholder="Наименование фирмы (как в разрезе дашборда)" title="Наименование — как в разрезе дашборда: лучшее КП → фирма; без выбранного КП — «Без лучшего КП»">` +
                `<button class="firm-del" data-fdel="${idx}" title="Удалить фирму из исторических данных">✕ Удалить</button></td></tr>`;
        for (const r of FIRMA_ROWS) {
            html += `<tr><th class="hist-row-label">${r.label}<div style="font-weight:400;color:#5b6773;font-size:10px;">${r.sub}</div></th>` +
                    `<td class="hist-unit">${r.unit}</td>`;
            for (let m = 1; m <= 12; m++) {
                const raw = (f.months[m - 1] || zeroFirmaMonth())[r.key] || 0;
                // справка БД: факт/остаток этой фирмы за месяц (из dbRef)
                let dbRaw = 0;
                if (state.db && state.db.firms) {
                    const dbf = state.db.firms.find(x => x.firma === f.firma);
                    if (dbf) dbRaw = dbf.months[m - 1][r.key] || 0;
                }
                const cap = dbCaption(dbRaw, r.div, r.frac);
                html += `<td><input class="hist-input${raw ? ' dirty-cell' : ''}" data-fidx="${idx}" data-fkey="${r.key}" data-mes="${m}" ` +
                        `inputmode="decimal" value="${fmtInput(raw, r.div)}" ` +
                        `title="${esc(f.firma || 'Фирма')} — ${MONTHS_FULL[m - 1]}: ${r.label} (${r.sub}), ${r.unit}">` +
                        `<div class="hist-db${cap ? ' has-value' : ''}">${cap}</div></td>`;
            }
            html += `<td class="hist-year-val" id="fyearVal-${idx}-${r.key}"></td></tr>`;
        }
    });
    if (!(state.firms || []).length) {
        html += `<tr><td colspan="14" style="text-align:center;color:#7a848f;padding:14px;">Фирмы не добавлены — «➕ Добавить фирму»: разрез круговых диаграмм «Фактически сдано» / «В работе» и источник строк «Факт»/«В работе» месячной таблицы [ПОСТАВКА 018]</td></tr>`;
    }
    tbl.innerHTML = html;
    (state.firms || []).forEach((f, idx) => {
        for (const r of FIRMA_ROWS) updateFirmaYearCell(idx, r.key);
    });
}

function updateFirmaYearCell(idx, key) {
    const row = FIRMA_ROWS.find(r => r.key === key);
    const f = state.firms[idx];
    if (!row || !f) return;
    let val = 0;
    if (row.kind === 'sum') {
        val = f.months.reduce((a, m) => a + (m[key] || 0), 0);
    } else {
        for (let m = 11; m >= 0; m--) { if (f.months[m][key]) { val = f.months[m][key]; break; } }
    }
    const el = $(`fyearVal-${idx}-${key}`);
    if (el) el.textContent = fmtVal(val, row.div, row.frac);
}

function renderDatalist() {
    const dl = $('firmyList');
    const names = new Set([NO_KP]);
    (state.firmyNames || []).forEach(n => { if (n) names.add(n); });
    (state.firms || []).forEach(f => { if (f.firma) names.add(f.firma); });
    dl.innerHTML = [...names].sort((a, b) => a.localeCompare(b, 'ru')).map(n => `<option value="${esc(n)}"></option>`).join('');
}

function renderCheck() {
    const box = $('hCheck');
    const parts = [];
    // 1) Σ фирм (БД + ввод) по месяцу vs факт месяца (БД + ввод):
    //    исторический факт всегда = Σ фирм истории [ПОСТАВКА 018] — проверка
    //    выявляет расхождение ДАННЫХ БД (факт БД ≠ Σ фирм БД)
    const problems = { fact_t: [], fact_s: [] };
    for (const key of Object.keys(problems)) {
        const fact = mergedSeries(key);
        const sum = new Array(12).fill(0);
        for (const f of (state.firms || [])) {
            if (!f.firma || !f.firma.trim()) continue;
            for (let m = 0; m < 12; m++) {
                const dbf = (state.db && state.db.firms ? state.db.firms.find(x => x.firma === f.firma) : null);
                const dbv = dbf ? (dbf.months[m][key] || 0) : 0;
                sum[m] += dbv + (f.months[m][key] || 0);
            }
        }
        for (let m = 0; m < 12; m++) {
            const a = Math.abs(fact[m]), b = Math.abs(sum[m]);
            if (b === 0 && a === 0) continue;
            if (Math.abs(a - b) > Math.max(1e-6, 0.001 * Math.max(a, b))) {
                problems[key].push(`${MONTHS_RU[m]} (${fmtVal(a, key.endsWith('_t') ? 1000 : 1e6, key.endsWith('_t') ? 2 : 3)} ≠ ${fmtVal(b, key.endsWith('_t') ? 1000 : 1e6, key.endsWith('_t') ? 2 : 3)})`);
            }
        }
    }
    if (problems.fact_t.length || problems.fact_s.length) {
        const list = [...problems.fact_t.map(x => `трудоёмкость: ${x}`), ...problems.fact_s.map(x => `стоимость: ${x}`)];
        parts.push(`⚠ <b>Σ по фирмам не совпадает с фактом месяца</b> — круговые диаграммы будут неточными: ${esc(list.join('; '))}`);
    }
    // 2) [ПОСТАВКА 018] CAPEX больше базы → OPEX отрицательный
    const capexProblems = [];
    for (let m = 0; m < 12; m++) {
        for (const r of CAPEX_ROWS) {
            const c = (state.capex[m] || {})[r.key] || 0;
            const base = (state.months[m] || {})[r.base] || 0;
            if (c > base + 1e-6) {
                const bnm = r.base.startsWith('fact') ? 'факта' : 'остатка «в работе»';
                capexProblems.push(`${MONTHS_RU[m]} — CAPEX ${fmtNum(c, r.div, r.frac)} > ${bnm} ${fmtNum(base, r.div, r.frac)} (OPEX отрицательный)`);
            }
        }
    }
    if (capexProblems.length) {
        parts.push(`⚠ <b>CAPEX больше базы</b> — уменьшите CAPEX или введите факт по фирмам: ${esc(capexProblems.join('; '))}`);
    }
    // 3) [ПОСТАВКА 018] старые данные (016): сохранённые значения ≠ Σ фирм / OPEX > базы
    if ((state.stale || []).length) {
        const list = state.stale.map(s => `${MONTHS_RU[s.mes]}: ${s.msgs.join('; ')}`);
        parts.push(`⚠ <b>Старые данные (введены в 016) с расхождением</b> — при сохранении факт/«в работе» будут записаны как Σ фирм, OPEX = база − CAPEX: ${esc(list.join('; '))}`);
    }
    if (parts.length) {
        box.className = 'hist-warn';
        box.innerHTML = parts.join('<br>');
        box.style.display = 'block';
    } else if ((state.firms || []).length) {
        box.className = 'hist-ok';
        box.textContent = '✓ Σ по фирмам совпадает с фактом по всем месяцам';
        box.style.display = 'block';
    } else {
        box.style.display = 'none';
    }
}

function renderAll() {
    renderMonths();
    renderFirms();
    renderDatalist();
    renderCheck();
}

// ============================================================
// ОБРАБОТЧИКИ ВВОДА (делегирование)
// ============================================================
document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.classList && el.classList.contains('hist-input') && el.dataset.key !== undefined) {
        // месячная таблица: вводятся только План и CAPEX [ПОСТАВКА 018]
        const key = el.dataset.key, m = Number(el.dataset.mes);
        const row = ROWS.find(r => r.key === key);
        if (!row || row.edit !== 'input' || !(m >= 1 && m <= 12)) return;
        const v = parseNum(el.value);
        el.classList.toggle('dirty-cell', !!v);
        if (row.src === 'capex') {
            state.capex[m - 1][key] = v ? v * row.div : 0;
            recomputeMonth(m - 1); // OPEX = база − CAPEX
            refreshDerivedCells();
            renderCheck();
        } else {
            state.months[m - 1][key] = v ? v * row.div : 0;
            updateYearCell(key);
        }
        dirty = true;
    } else if (el.classList && el.classList.contains('hist-input') && el.dataset.fkey !== undefined) {
        // фирменная таблица — источник Факт/«В работе» месячной таблицы
        const idx = Number(el.dataset.fidx), key = el.dataset.fkey, m = Number(el.dataset.mes);
        const row = FIRMA_ROWS.find(r => r.key === key);
        if (!row || !state.firms[idx] || !(m >= 1 && m <= 12)) return;
        const v = parseNum(el.value);
        state.firms[idx].months[m - 1][key] = v ? v * row.div : 0;
        el.classList.toggle('dirty-cell', !!v);
        updateFirmaYearCell(idx, key);
        recomputeMonth(m - 1); // [ПОСТАВКА 018] Факт/«В работе» месяца = Σ фирм
        refreshDerivedCells();
        if (key === 'fact_t' || key === 'fact_s') renderCheck();
        dirty = true;
    } else if (el.classList && el.classList.contains('firm-name')) {
        const idx = Number(el.dataset.fidx);
        if (state.firms[idx]) {
            const old = state.firms[idx].firma;
            state.firms[idx].firma = el.value;
            if (old !== el.value) {
                // [ПОСТАВКА 018] фирма без имени не входит в Σ — пересчитать месяц;
                // подписи «БД:» строк фирмы зависят от имени — обновить проверки
                recomputeAllMonths();
                refreshDerivedCells();
                renderCheck();
                dirty = true;
            }
        }
    }
});

document.addEventListener('click', (e) => {
    const del = e.target.closest('.firm-del');
    if (del) {
        const idx = Number(del.dataset.fdel);
        const f = state.firms[idx];
        if (f && confirm(`Удалить фирму «${f.firma || 'без имени'}» из исторических данных года ${state.god}? (строки фирм удалятся при сохранении)`)) {
            state.firms.splice(idx, 1);
            dirty = true;
            recomputeAllMonths(); // [ПОСТАВКА 018] Σ фирм изменилась
            renderAll();
        }
        return;
    }
    switch (e.target.id) {
        case 'hLoad': loadYear(); break;
        case 'hSave': saveYear(); break;
        case 'hClear': clearYear(); break;
        case 'hAddFirma': {
            state.firms.push({ firma: '', months: Array.from({ length: 12 }, zeroFirmaMonth) });
            dirty = true;
            renderAll();
            // фокус на имя новой фирмы
            const names = document.querySelectorAll('.firm-name');
            if (names.length) { names[names.length - 1].focus(); }
            break;
        }
    }
});

// Enter в поле года → загрузить
// [ПОСТАВКА 017] повторный вызов от события change гасится флагом loadingYear
document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target && e.target.id === 'hGod') loadYear();
});

// [ПОСТАВКА 017] смена года в поле «Год» → интерфейс обновляется АВТОМАТИЧЕСКИ:
// правки прежнего года сохраняются, новый год загружается (см. loadYear)
$('hGod').addEventListener('change', () => {
    const god = normalizeYear();
    if (!god) {
        $('hGod').value = String(state.god || MAX_YEAR());
        toast(YEAR_MSG(), 'warning');
        return;
    }
    $('hGod').value = god;
    if (god === state.god) return; // год не изменился — правки остаются, перезагрузки нет
    loadYear();
});

// несохранённые правки — предупреждение при закрытии
window.addEventListener('beforeunload', (e) => {
    if (dirty) { e.preventDefault(); e.returnValue = ''; }
});

// WebSocket: таблицы истории изменились (сохранение с другой вкладки/пользователя)
function scheduleReload() {
    if (reloadTimer) return;
    reloadTimer = setTimeout(() => {
        reloadTimer = null;
        if (dirty) { toast('Исторические данные изменились у другого пользователя — нажмите «🔄 Загрузить» для обновления', 'warning'); }
        else { loadYear(); }
    }, 400);
}

document.addEventListener('DOMContentLoaded', async () => {
    connectWs();
    setHandlers({
        onDataChanged: (msg) => {
            if (msg && (msg.table === 'dash_hist' || msg.table === 'dash_hist_firma')) scheduleReload();
        }
    });
    $('hGod').max = String(MAX_YEAR()); // [ПОСТАВКА 017] max = текущий год (исторические данные)
    $('hGod').value = String(new Date().getFullYear());
    await loadYear();
});
