// ============================================================
// public/js/app-flat-table.js
// ОТЧЁТ «Таблица движения оснастки Аутсорсинг» (блок «Отчеты» главной страницы)
// При открытии страницы отчёт формируется автоматически и
// показывается предпросмотр Excel с запросом дальнейших действий:
// «Скачать Excel» или «Закрыть» (как у СЗ на транспорт / заказов).
// ============================================================
import { api, toast } from './common/utils.js';
import { auth } from './common/auth.js';
import { VirtualTable } from './common/virtual-table.js'; // ✅ ПОСТАВКА 207

// Проверка авторизации (как на других страницах)
if (!auth.isAuthenticated()) {
    window.location.href = '/pages/login.html';
}

const selGod = document.getElementById('fltGod');
const selFirma = document.getElementById('fltFirma');
// ✅ [ПОСТАВКА 210] селект режима отображения (все/в работе/оплачено/в плане)
const selMode = document.getElementById('fltMode');
const countsBox = document.getElementById('ftCounts');
const btnGenerate = document.getElementById('btnGenerate');
const info = document.getElementById('reportInfo');

// подписи режимов — для шапки модалки и счётчиков
const MODE_LABELS = {
    all:  'Все',
    work: 'В работе',
    paid: 'Оплачено (выполнено)',
    plan: 'В плане'
};

// ✅ [ПОСТАВКА 210] счётчики статусов под фильтрами: сколько позиций
// «в работе» / «оплачено (выполнено)» / «в плане» — по последнему ответу
// сервера (statusCounts считается ДО фильтрации, т.е. по тем же годам/фирме)
function renderCounts(sc) {
    if (!countsBox) return;
    if (!sc) { countsBox.innerHTML = ''; return; }
    const item = (k, label) =>
        `<span class="ft-count ${k}" title="Позиции со статусом «${label}» — нажмите, чтобы включить режим">
            ${label}: <b>${sc[k] != null ? sc[k] : 0}</b></span>`;
    countsBox.innerHTML =
        `<span class="ft-count">${MODE_LABELS.all}: <b>${sc.all != null ? sc.all : 0}</b></span>` +
        item('work', MODE_LABELS.work) + item('paid', MODE_LABELS.paid) + item('plan', MODE_LABELS.plan);
    // клик по счётчику включает соответствующий режим и перезапускает отчёт
    countsBox.querySelectorAll('.ft-count.work,.ft-count.paid,.ft-count.plan').forEach(el => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', () => {
            const k = el.classList.contains('work') ? 'work'
                : el.classList.contains('paid') ? 'paid' : 'plan';
            selMode.value = k;
            generate();
        });
    });
}

// ---------- фильтры ----------
async function loadFilters() {
    try {
        const r = await api('GET', '/api/reports/flat-table-filters');
        if (r.error) return; // не критично — отчёт можно строить и без фильтров

        (r.gody || []).forEach(g => {
            const o = document.createElement('option');
            o.value = g; o.textContent = g;
            selGod.appendChild(o);
        });
        (r.firmy || []).forEach(f => {
            const o = document.createElement('option');
            o.value = f.id_firmy; o.textContent = f.naimenovanie;
            selFirma.appendChild(o);
        });
    } catch (e) {
        console.error('[flat-table] loadFilters:', e);
    }
}

// ---------- формирование отчёта ----------
async function generate() {
    btnGenerate.disabled = true;
    info.className = 'ft-info';
    info.textContent = 'Формирование отчёта...';

    try {
        const params = new URLSearchParams();
        if (selGod.value) params.set('god', selGod.value);
        if (selFirma.value) params.set('id_firma', selFirma.value);
        // ✅ [ПОСТАВКА 210] режим отображения (all/work/paid/plan)
        const mode = (selMode && selMode.value) || 'all';
        params.set('mode', mode);

        const r = await api('GET', '/api/reports/flat-table?' + params.toString());
        if (r.error) {
            info.className = 'ft-info err';
            info.textContent = 'Ошибка: ' + r.error;
            toast('Ошибка формирования отчёта: ' + r.error, 'error');
            return;
        }

        info.className = 'ft-info ok';
        info.textContent = `Готово: строк в отчёте — ${r.rowCount}. Файл: ${r.fileName}`;

        renderCounts(r.statusCounts); // ✅ [ПОСТАВКА 210] счётчики режимов
        showPreview(r, mode);
    } catch (e) {
        info.className = 'ft-info err';
        info.textContent = 'Ошибка: ' + e.message;
        toast('Ошибка: ' + e.message, 'error');
    } finally {
        btnGenerate.disabled = false;
    }
}

// ---------- [ПОСТАВКА 207] форматирование ячеек предпросмотра ----------
// Форматы соответствуют numFmt Excel на сервере (reportRoutes.js):
//   qty   = '#,##0.##' — количества (разделители тысяч, до 2 знаков);
//   hrs   = '0.###'    — трудоёмкости (до 3 знаков, без разделителей);
//   money = '#,##0.##' — стоимости/суммы (разделители тысяч; дробная часть
//                       показывается только если есть — ✅ [ПОСТАВКА 213]
//                       у целых чисел хвостовой разделитель («23,» / «4,»)
//                       недопустим);
//   enum  — многострочный текст-перечисление (подсказка при наведении).
// Числа выравниваются вправо (как в Excel), текст — влево.
function _fmtCellFormatter(fmt) {
    return (v) => {
        if (v === null || v === undefined || v === '') return { text: '' };
        if (fmt === 'qty' || fmt === 'hrs' || fmt === 'money') {
            const n = Number(v);
            if (!isFinite(n)) return { text: String(v) };
            let text;
            if (fmt === 'money') {
                // ✅ [ПОСТАВКА 213] целые — без дробной части и хвостовой запятой
                text = n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
            } else if (fmt === 'qty') {
                text = n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
            } else { // hrs: до 3 знаков без trailing zeros ('0.###')
                text = String(Number(n.toFixed(3))).replace('.', ',');
            }
            return { text, style: { textAlign: 'right' } };
        }
        if (fmt === 'enum') return { text: String(v).replace(/\n/g, ' '), title: String(v) };
        return { text: String(v) };
    };
}

// ---------- [ПОСТАВКА 208] ИТОГИ в подвале предпросмотра ----------
// Колонки, у которых в подвале рисуется итог (как строка «ИТОГО» в Excel):
//   'ship' — итог ТОЛЬКО по строкам, имеющим отправку (kolvo_otpravki > 0):
//            «Кол-во отправки», «Стоимость отправки» фирмы и ПТО —
//            сопоставление фирма/ПТО на одном множестве строк;
//   'all'  — итог по всем строкам отчёта.
const TOTAL_MODES = {
    plan_kolvo:         'all',  // Кол-во по плану
    kolvo_otpravki:     'ship', // Кол-во отправки
    stoim_otpravki:     'ship', // Стоимость отправки, ₽ (фирма)
    stoim_otpravki_pto: 'ship', // Стоимость отправки ПТО, ₽
    kolvo_prihoda:      'all',  // Кол-во прихода готовой продукции
    upd_summa:          'all',  // Сумма по УПД/АКТУ, ₽
    avans_summa:        'all',  // ✅ [ПОСТАВКА 213] Сумма аванса, ₽
    upd_kolvo:          'all'   // Кол-во по УПД
};

// Итог колонки: сумма числовых значений (null/пустые пропускаются);
// mode='ship' — только строки с отправкой
function _calcTotal(rows, key, mode) {
    let s = null;
    for (const r of rows) {
        if (mode === 'ship') {
            const kv = Number(r.kolvo_otpravki);
            if (!(isFinite(kv) && kv > 0)) continue;
        }
        const v = Number(r[key]);
        if (isFinite(v)) s = (s || 0) + v;
    }
    return s;
}

// Форматирование итога — те же маски, что у ячеек и в Excel (numFmt):
// money → '1 534,26' / '1 500' (целое — без дробей, ✅ [ПОСТАВКА 213]),
// qty → '1 500', hrs → '0,91'; без данных — '—'
function _ftNum(v, fmt) {
    const n = Number(v);
    if (v === null || v === undefined || !isFinite(n)) return '—';
    if (fmt === 'money') return n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
    if (fmt === 'qty')   return n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
    if (fmt === 'hrs')   return String(Number(n.toFixed(3))).replace('.', ',');
    return String(v);
}

// ---------- предпросмотр (модальное окно + запрос дальнейших действий) ----------
function showPreview(r, mode) { // ✅ [ПОСТАВКА 210] mode — применённый режим отображения
    // убираем предыдущее окно, если было
    document.querySelectorAll('.ft-overlay').forEach(o => o.remove());

    const overlay = document.createElement('div');
    overlay.className = 'ft-overlay';

    const modal = document.createElement('div');
    modal.className = 'ft-modal';

    const header = document.createElement('div');
    header.className = 'ft-modal-header';
    // ✅ [ПОСТАВКА 210] в шапке — применённый режим отображения
    const modeLbl = MODE_LABELS[mode] ? ` · ${MODE_LABELS[mode]}` : '';
    header.innerHTML = `
        <h2>📋 Предпросмотр: «Таблица движения оснастки Аутсорсинг»
            <span>строк: ${r.rowCount}${modeLbl} · ${r.fileName}</span></h2>
        <div class="ft-modal-btns">
            <a id="ftDownload" class="btn" href="${r.path}" download>⬇ Скачать Excel</a>
            <button id="ftClose">✖ Закрыть</button>
        </div>`;

    const body = document.createElement('div');
    body.className = 'ft-modal-body';
    // ✅ [ПОСТАВКА 207] предпросмотр рисуется модулем ВИРТУАЛЬНОЙ ТАБЛИЦЫ
    // (VirtualTable — как «Сводная таблица КП» id="summaryTable" на странице
    // «Внесение коммерческих предложений»), а не самописной таблицей в
    // iframe. Закреплённые слева колонки (freezeFirstGroup, sticky) —
    // первая группа: вплоть до «Трудоёмкость ПТО, н/ч (на 1 деталь)»
    // включительно (Год плана, Фирма, № чертежа, Наименование, Проект,
    // Кол-во по плану, Трудоёмкость ПТО) — при прокрутке вправо они
    // остаются видимыми. iframe с HTML-версией остаётся резервом, если
    // сервер (старый) не отдал columns/rows.
    if (Array.isArray(r.columns) && Array.isArray(r.rows)) {
        const wrap = document.createElement('div');
        wrap.className = 'vtable-container';
        wrap.style.cssText = 'width:100%;height:100%;position:absolute;top:0;left:0;';
        body.appendChild(wrap);

        const FROZEN_COUNT = Math.min(7, r.columns.length); // колонки 1–7 закреплены
        // ✅ [ПОСТАВКА 208] footer у колонок с итогами (см. TOTAL_MODES):
        //   type 'custom' → value(rows) — сумма (для 'ship' — только строки
        //   с отправкой), formatter возвращает СТРОКУ в том же формате,
        //   что и ячейки; style выравнивает итог вправо, как числа
        const cols = r.columns.map(c => {
            const col = {
                key: c.key,
                label: String(c.label || '').replace(/\n/g, ' '),
                // ✅ [ПОСТАВКА 207] width приходит из Excel-ширины (символы,
                // 9…32) — переводим в пиксели (≈8.5 px/символ + минимум 70),
                // иначе колонки сжимаются и таблица не прокручивается по
                // горизонтали (закрепление не видно)
                width: Math.max(70, Math.round((Number(c.width) || 10) * 8.5)),
                tooltip: true,
                formatter: _fmtCellFormatter(c.fmt)
            };
            const mode = TOTAL_MODES[c.key];
            if (mode) {
                // ✅ ВАЖНО: в vtable при footer.type='custom' и заданном
                //   value — formatter НЕ вызывается (_computeFooterValue
                //   возвращает value как есть), поэтому value возвращает
                //   ГОТОВУЮ форматированную строку (_ftNum), а не число
                col.footer = {
                    type: 'custom',
                    value: (rows, cc) => _ftNum(_calcTotal(rows, c.key, mode), c.fmt),
                    style: { textAlign: 'right', fontWeight: '700' }
                };
            }
            return col;
        });
        const tbl = new VirtualTable(wrap, cols, {
            // ✅ [ПОСТАВКА 209] idKey + onSelect: раньше таблица создавалась без
            // idKey, а строки отчёта не содержали поля 'id' → у всех строк
            // id === undefined → клик ставил selectedId=undefined, и
            // isSelected(undefined)===undefined подсвечивал ВСЕ строки.
            // Теперь: сервер кладёт в каждую строку id (= plan_id), здесь
            // idKey='id' — выделенной подсвечивается ТОЛЬКО кликнутая запись,
            // её данные доступны через onSelect(item) для дальнейшей работы.
            idKey: 'id',
            rowHeight: 26,
            onSelect: (item) => { tbl._flatSel = item; },
            groups: [
                { name: 'Позиция плана', startIdx: 0, colspan: FROZEN_COUNT, colorClass: 'base' },
                { name: 'Движение по позиции', startIdx: FROZEN_COUNT, colspan: Math.max(1, cols.length - FROZEN_COUNT), colorClass: 'result' }
            ],
            freezeFirstGroup: true
        });
        // ✅ [ПОСТАВКА 209] выделенная запись доступна снаружи (tbl._flatSel),
        // multiSelect опциями не включён — по клику подсвечивается ровно одна
        // строка; модуль при этом поддерживает и множественное выделение
        // (Ctrl/Shift) при включении multiSelect в опциях выше.
        tbl.setData(r.rows);
    } else {
        const iframe = document.createElement('iframe');
        iframe.srcdoc = r.preview;
        body.appendChild(iframe);
    }

    modal.appendChild(header);
    modal.appendChild(body);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    const cleanup = () => {
        document.removeEventListener('keydown', escHandler);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    };
    modal.querySelector('#ftClose').addEventListener('click', cleanup);
    const escHandler = (e) => { if (e.key === 'Escape') cleanup(); };
    document.addEventListener('keydown', escHandler);
}

// ---------- инициализация ----------
btnGenerate.addEventListener('click', generate);

// ✅ [ПОСТАВКА 210] смена режима отображения сразу пересобирает отчёт
// (кнопка «Сформировать» остаётся для годов/фирм — они тоже пересобирают
// по change, кнопка нужна для ручного обновления)
if (selMode) selMode.addEventListener('change', generate);
if (selGod) selGod.addEventListener('change', generate);
if (selFirma) selFirma.addEventListener('change', generate);

// при открытии страницы — сразу сформировать и показать предпросмотр
loadFilters().then(generate).catch(e => {
    console.error('[flat-table] init:', e);
    info.className = 'ft-info err';
    info.textContent = 'Ошибка: ' + e.message;
});
