// ============================================================
// [ПОСТАВКА 013] src/pptxService.js — экспорт «Презентации по Аутсорсингу»
// (заполнение фирменного шаблона; история 007–012 — ниже).
//
// [ПОСТАВКА 025] — ПОДПИСИ РЯДОВ КРУГОВЫХ OPEX/CAPEX БОЛЬШЕ НЕ ЗАВИСЯТ
// ОТ СОСТОЯНИЯ ШАБЛОНА:
//   • жалоба: на слайде 3 круговая «В работе Opex /Capex» осталась
//     без подписей рядов — вместо «Capex»/«Opex» в колонке 1 категорий
//     стояла заглушка «Нет данных», при этом ЗНАЧЕНИЯ по рядам были
//     верные; на слайде 2 («факт Opex /Capex») подписи были правильные;
//   • причина: в шаблоне chart6 кэш категорий сохранён в «пустом»
//     состоянии (<c:ptCount val="1"/>, одна точка «Нет данных» — шаблон
//     пересохранён из презентации с пустым разрезом), а updOcPie в
//     непустом разрезе писал ТОЛЬКО значения (updVals), полагая, что
//     категории «Capex/Opex» зашиты в шаблоне. Диаграмма получала 2
//     значения при 1 категории — PowerPoint показывал ряд без подписи;
//   • решение: непустая ветка updOcPie теперь ПИШЕТ КАТЕГОРИИ ЯВНО
//     (updCatStr ['Capex','Opex']) перед значениями — для всех пяти
//     круговых (chart1, 6, 11, 12, 13), независимо от того, в каком
//     состоянии кэш шаблона; формула <c:f> и цвета dPt (accent1/
//     accent2) сохраняются, книжка Excel для «Изменить данные»
//     строится из обновлённого XML — подписи в колонке 1 книги
//     исправляются автоматически.
//
// НОВОЕ В 013 — «СВЯЗАННЫЕ ДАННЫЕ НЕДОСТУПНЫ» УСТРАНЕНО ОКОНЧАТЕЛЬНО:
//   • причина: код экспорта ПЕРЕСОБИРАЛ встроенные книги Excel с нуля
//     (buildXlsxBuf). Пользователь заменил в шаблоне книги на книги,
//     написанные самим PowerPoint (sharedStrings, printerSettings,
//     канонические styles/docProps/workbook, xr-атрибуты строк) —
//     в шаблоне «Изменить данные» заработало, но экспорт снова
//     затирал их пересобранными, и Excel открывал их через
//     восстановление → PowerPoint отвечал «Связанные данные
//     недоступны» (на столбчатых слайдов 2–3 — chart4/5/9/10);
//   • РЕШЕНИЕ: книги больше НЕ создаются — в шаблонной книге правится
//     ТОЛЬКО лист (patchBookCells): значения ячеек диапазонов <c:f>
//     обновляются/очищаются с сохранением стилей (s=) и каркаса книги;
//     все остальные части книги (styles, theme, sharedStrings,
//     printerSettings, workbook, docProps, rels, встроенные диаграммы)
//     остаются ПОБАЙТОВО равными шаблону — Excel принимает книгу так
//     же, как принимает её в самом шаблоне;
//   • строковые значения идут через sharedStrings шаблонной книги
//     (дубль — переиспользование индекса, новый — добавка <si> и
//     пересчёт count/uniqueCount); если у книги нет sharedStrings —
//     строка пишется inlineStr (часть не создаётся);
//   • ячейки диапазона <c:f>, не покрытые данными (фирм меньше, чем
//     строк диапазона), очищаются до пустых стилизованных (<c r="A7"
//     s="1"/>) — «Изменить данные» показывает хвост диапазона пустым,
//     как сам PowerPoint оставляет; формулы в заполняемых ячейках
//     снимаются (в кэше диаграммы и книге — одинаковое число);
//   • если фирм больше, чем строк диапазона шаблона (A2:A14), диапазон
//     расширяется и в <c:f> диаграммы, и в книге (extendPieRefs);
//   • updCatStr при numRef-категориях (chart6 после чистки) берёт
//     формулу из numRef — пустой <c:f></c:f> больше не пишется;
//   • buildXlsxBuf (012) оставлен запасным путём — если книгу шаблона
//     не удалось прочитать/пропатчить, книга пересобирается как раньше.
//
// БЫЛО В 012 — «ИЗМЕНИТЬ ДАННЫЕ» ДИАГРАММ СНОВА РАБОТАЕТ В POWERPOINT:
//   • причина жалобы «Связанные данные недоступны» (столбчатые слайдов
//     2–3): книги Excel, пересобранные в 010 «минимальными», не содержали
//     xl/theme/theme1.xml, при этом xl/styles.xml ссылается на тему
//     (<color theme="1"/>). Excel открывает такую книгу через
//     восстановление (repair) — PowerPoint при «Изменить данные»
//     отвечает «Связанные данные недоступны»; LibreOffice/openpyxl
//     дефект прощают, поэтому песочница его не видела;
//   • buildXlsxBuf собирает книги КАНОНИЧЕСКИ, как сам Excel: тема +
//     rel rId3 на неё + Override в Content_Types, docProps core/app,
//     fileVersion/workbookPr/bookViews/calcPr в workbook.xml,
//     dimension/sheetViews/sheetFormatPr на листе (данные ячеек, стили
//     numFmt 164 «mmm-yy» и имя листа из <c:f> — как были);
//   • тема (константа XLSX_THEME1) взята из эталонной книги образца,
//     написанной самим PowerPoint (Microsoft_Excel_Worksheet.xlsx);
//   • шаблон public/pptx_assets/shablon_vypolnenie_uslug.pptx: все 13
//     встроенных книг пересобраны тем же каркасом (данные листов,
//     имена книг и rels диаграмм не менялись).
//
// НОВОЕ В 011 — ДВЕ ПРАВКИ ПО РЕЗУЛЬТАТУ ОБСМТРА ЭКСПОРТА:
//   • слайд 3: строка плана «тыс. н/ч» снова заполняется реальным
//     значением (пользователь переименовал в шаблоне «Часы:» →
//     «Трудоемкость:» и перебил прогоны — прежний якорь
//     replaceRun «план 39 тыс. н/ч;» перестал находиться, значение
//     оставалось шаблонным «39»). Строки плана теперь переписываются
//     ЦЕЛИКОМ (rewritePlanPara) на слайдах 2 И 3 — подпись
//     («Стоимость:»/«Трудоемкость:»/«Часы:») берётся из шаблона как
//     есть, якорь — «план» + единица в абзаце без «факт»/«в работе»;
//   • подписи круговых «по фирмам» (chart2/3/7/8) строятся ЯВНО:
//     1-я строка — фирма, 2-я — «значение; %» (длинное название
//     переносится на следующую строку вместе со значениями — всего
//     не более 3 строк), позиция каждой подписи РАСЧИТЫВАЕТСЯ
//     (сторона по сектору + раскладка сверху вниз с зазором не меньше
//     высоты 2 строк) — подписи больше не накладываются друг на
//     друга (manualLayout в точечных dLbl; формат текста — из
//     шаблонной подписи точки).
//
// [ПОСТАВКА 010] — пустые разрезы OPEX/CAPEX ОДНОТИПНЫ С ФИРМАМИ:
//   • при нулях в таблице НЕ пишутся строки Capex/Opex — вместо них
//     один сектор «Нет данных за {год}» со значением 1, тогда диаграмма
//     отрисовывается (как у круговых по фирмам); правило распространено
//     на ВСЕ диаграммы Opex/Capex — chart1, chart6 и все три пая
//     слайда 4;
//   • заголовок диаграммы больше НЕ подменяется на «Нет данных» —
//     название с годом («Opex /Capex {год}, млн руб.») видно всегда
//     (слайд 4 — это всегда 3 последних года от текущего);
//   • шаблон shablon_vypolnenie_uslug.pptx очищен от лишних листов
//     Excel: все 13 встроенных книг пересобраны минимальными — один
//     лист «график» (данные кэшей диаграмм), без «Лист 1» и мусора.
//     [ПОСТАВКА 011: шаблон обновлён пользователем — подпись «Часы:»
//     на слайде 3 переименована в «Трудоемкость:»]
//
// [ПОСТАВКА 009] — ЭКСПОРТ ПЕРЕВЕДЁН НА ОЧИЩЕННЫЙ ШАБЛОН ЗАКАЗЧИКА.
// История: [ПОСТАВКА 007] строила презентацию pptxgenjs-ом и «лечила»
// круговые заменой тегов в XML (ломало пакет PowerPoint 2016);
// [ПОСТАВКА 008] строила пакет из образца заказчика, но 3-й слайд
// КЛОНИРОВАЛА вручную (копия slide3.xml + новые chart9/10 + правки
// presentation.xml) — слайд-клон получался пустым и вызывал ошибку
// при открытии.
//
// ТЕПЕРЬ: пользователь вычистил образец сам — в проекте лежит его
// шаблон public/pptx_assets/shablon_vypolnenie_uslug.pptx: 4
// НАСТОЯЩИХ слайда (клонировать больше нечего), лишние данные и
// неиспользуемые листы Excel удалены. Пакет собирается самим
// PowerPoint, поэтому все типы диаграмм (3D-круговые, столбчатые),
// палитра, шрифты, логотипы и макеты — родные и НЕ трогаются.
// Заменяются только ДАННЫЕ:
//   • кэши <c:strCache>/<c:numCache> в ppt/charts/chartN.xml
//     (категории/значения) и заголовки с годами;
//   • привязанные книги Excel (ppt/embeddings/*.xlsx) — с [ПОСТАВКА
//     013] НЕ пересобираются, а правятся на месте (см. шапку 013);
//     раньше: пересобирались минимальными, адреса — из формул <c:f>
//     самих диаграмм — «Изменить данные» открывало актуальные числа;
//   • тексты слайдов (год титула, даты, показатели «Часы/Стоимость»,
//     диапазон лет).
// НОВЫХ ЧАСТЕЙ ПАКЕТА НЕ ДОБАВЛЯЕТСЯ: ни [Content_Types].xml, ни
// presentation.xml не правятся — причина ошибок 008 устранена.
//
// СОСТАВ (4 слайда, диаграммы ↔ данные):
//   слайд 1 — титул «Выполнение бюджетных показателей ПТО в {god}
//             году.» (меняется только год);
//   слайд 2 — «Выполнение услуг по аутсорсингу на {дата} год» (ФАКТ):
//             chart1  — малая круговая «Opex /Capex {god}, млн руб.»
//                       (opexCapex.faktGod — факт года накопительно);
//             chart2/3 — большие круговые ПО ФИРМАМ, факт С НАЧАЛА
//                       ГОДА (faktMes.byFirmaGod): трудоёмкость тыс.
//                       н/ч и стоимость млн руб;
//             chart4/5 — столбчатые «План / факт»: 4 года (god-3..god)
//                       + 12 месяцев; тыс. н/ч — в НАТУРАЛЬНЫХ н·ч,
//                       млн руб — в миллионах (как в шаблоне);
//   слайд 3 — «В РАБОТЕ услуги по аутсорсингу на {дата} год»:
//             chart6  — «В работе Opex /Capex, млн руб.»
//                       (opexCapex.vrabote; пусто → сектор «Нет данных
//                       за {god}» [ПОСТАВКА 010]);
//             chart7/8 — круговые ПО ФИРМАМ «в работе»
//                       (vraboteMes.byFirma): трудоёмкость/стоимость;
//             chart9/10 — столбчатые «План / в работе» по 12 месяцам
//                       (t.vrabote[] — остатки на конец месяцев);
//   слайд 4 — «Выполнение услуг по аутсорсингу по годам {god-3}-
//             {god-1} года»: chart11/12/13 — Opex/Capex ФАКТА годов
//             (god-1, god-2, god-3; млн руб). Это всегда 3 последних
//             года от текущего; текущий год неполный — его разрез даёт
//             chart1 слайда 2, построенный до месяца запроса [010].
//
// Библиотека: jszip (уже в package.json с 008, используется и
// szExcel.js [ПОСТАВКА 001]). Вызов — из
// productionDashboardRoutes.GET_EXPORT_PPTX [ПОСТАВКА 006/007]:
//   exportDashboardToPptx(data, years) → { path, relativePath, fileName }
// Файл — «Выполнение услуг по аутсорсингу на {DD.MM.YYYY} (ЧЧ-ММ).pptx»
// в public/Экспорт/. Клиент и маршруты НЕ менялись.
// ============================================================
const path = require('path');
const fs = require('fs');

let JSZip = null;
try {
    JSZip = require('jszip');
} catch (e) {
    JSZip = null; // проверяется в exportDashboardToPptx
}

// Папка выгрузок — та же, что у экспорта «Графика изготовления»
const OUTPUT_DIR = path.join(__dirname, '..', 'public', 'Экспорт');
// Очищенный шаблон заказчика — [ПОСТАВКА 009]
const ASSETS_DIR = path.join(__dirname, '..', 'public', 'pptx_assets');
const TEMPLATE_FILE = path.join(ASSETS_DIR, 'shablon_vypolnenie_uslug.pptx');

// число для кэша диаграммы: 2 знака, без «шума» float и экспонент
function numStr(v) {
    v = Number(v) || 0;
    return String(Math.round(v * 100) / 100);
}
// значение текстом: ru-RU (запятая), без хвостовых нулей
function fmtNum(v, maxFrac) {
    return (Number(v) || 0).toLocaleString('ru-RU', { maximumFractionDigits: maxFrac });
}
// '2026-11-04…' → '04.11.2026'
function fmtNumDate(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[3] + '.' + m[2] + '.' + m[1] : '';
}
// XML-экранирование текста (текстовые узлы <c:v>/<a:t>)
const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Excel-сериал даты (Excel 1900): 1-е число месяца
function monthSerial(year, m) {
    return Math.round((Date.UTC(year, m - 1, 1) - Date.UTC(1899, 11, 30)) / 86400000);
}

// ============================================================
// [ПОСТАВКА 009] РАЗБОР ФОРМУЛ <c:f> («график!$B$1:$Q$1»)
// ============================================================

// имя листа и диапазон: { sheet, c1, r1, c2, r2 } (c — 0-based: A=0)
function parseRef(f) {
    const m = String(f || '').match(/^(?:'([^']*)'|([^'!]+))!\$([A-Z]+)\$(\d+)(?::\$([A-Z]+)\$(\d+))?$/);
    if (!m) return null;
    const col = s => s.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return {
        sheet: m[1] || m[2],
        c1: col(m[3]), r1: Number(m[4]),
        c2: col(m[5] || m[3]), r2: Number(m[6] || m[4])
    };
}
// 0 → 'A', 25 → 'Z', 26 → 'AA'
const colAddr = n => {
    let s = '';
    n = Math.round(n);
    while (n >= 0) { s = String.fromCharCode(65 + n % 26) + s; n = Math.floor(n / 26) - 1; }
    return s;
};

// ============================================================
// [ПОСТАВКА 009] ПРАВКИ XML ДИАГРАММ (только кэши и заголовки)
// ============================================================

// <c:cat> (strRef) — имена категорий (фирмы, «Нет данных»)
// [ПОСТАВКА 013] формулу берём и из numRef (после чистки шаблона у
// chart6 категории numRef с пустым кэшем) — пустой <c:f></c:f> больше
// не пишется
function updCatStr(xml, names) {
    const f = (xml.match(/<c:cat><c:(?:strRef|numRef)><c:f>([^<]*)<\/c:f>/) || [])[1] || '';
    const pts = names.map((n, i) => `<c:pt idx="${i}"><c:v>${esc(n)}</c:v></c:pt>`).join('');
    const blk = `<c:cat><c:strRef><c:f>${esc(f)}</c:f>` +
        `<c:strCache><c:ptCount val="${names.length}"/>${pts}</c:strCache></c:strRef></c:cat>`;
    return xml.replace(/<c:cat>[\s\S]*?<\/c:cat>/g, blk);
}

// <c:cat> (numRef) столбчатых: cats = [год..., сер. месяцев...];
// год — голое число (General), месяцы — сериалы с форматом «mmm-yy»
// (подписи месяцев — как в шаблоне); yearsCount — сколько первых точек
// являются годами
function updCatNumBar(xml, cats, yearsCount) {
    const f = (xml.match(/<c:cat><c:numRef><c:f>([^<]*)<\/c:f>/) || [])[1] || '';
    const pts = cats.map((v, i) =>
        i < yearsCount
            ? `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`
            : `<c:pt idx="${i}" formatCode="mmm\\-yy"><c:v>${v}</c:v></c:pt>`);
    const blk = `<c:cat><c:numRef><c:f>${esc(f)}</c:f>` +
        `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${cats.length}"/>${pts.join('')}</c:numCache></c:numRef></c:cat>`;
    return xml.replace(/<c:cat>[\s\S]*?<\/c:cat>/g, blk);
}

// <c:val> — значения СЕРИЙ ПО ПОРЯДКУ (series = массив массивов чисел)
function updVals(xml, series) {
    let i = 0;
    return xml.replace(/<c:val>[\s\S]*?<\/c:val>/g, m => {
        if (i >= series.length) return m;
        const vals = series[i++];
        const f = (m.match(/<c:f>([^<]*)<\/c:f>/) || [])[1] || '';
        const fmtCode = (m.match(/<c:formatCode>([^<]*)<\/c:formatCode>/) || [])[1] || 'General';
        const pts = vals.map((v, k) => `<c:pt idx="${k}"><c:v>${numStr(v)}</c:v></c:pt>`).join('');
        return `<c:val><c:numRef><c:f>${esc(f)}</c:f>` +
            `<c:numCache><c:formatCode>${esc(fmtCode)}</c:formatCode>` +
            `<c:ptCount val="${vals.length}"/>${pts}</c:numCache></c:numRef></c:val>`;
    });
}

// заголовок диаграммы: текст — в первый прогон, остальные гасятся
function setTitle(xml, text) {
    if (!/<c:title>/.test(xml)) return xml;
    return xml.replace(/<c:title>[\s\S]*?<\/c:title>/, m => {
        let first = true;
        return m.replace(/<a:t>[\s\S]*?<\/a:t>/g, t =>
            first ? (first = false, `<a:t>${esc(text)}</a:t>`) : '<a:t></a:t>');
    });
}

// ============================================================
// [ПОСТАВКА 011] ПОДПИСИ КРУГОВЫХ «ПО ФИРМАМ» — строим ЯВНО:
// 1-я строка — фирма, следующая — «значение; %» (длинное название
// переносится на следующую строку вместе со значениями, всего ≤ 3
// строк); позиция каждой подписи РАСЧИТЫВАЕТСЯ — сторона по сектору,
// затем раскладка по вертикали с зазором не меньше высоты подписи:
// подписи больше не накладываются друг на друга
// ============================================================

// разбить название: ближайший к середине разделитель (пробел/дефис)
// не дальше maxLen от from; нет разделителя — жёсткий разрыв на maxLen
function splitName(name, from, maxLen) {
    let best = -1;
    for (let i = from + 1; i < name.length && i - from <= maxLen; i++) {
        if (name[i] === ' ' || name[i] === '-' || name[i] === '«') {
            // при равном расстоянии до середины — более поздний разрыв
            // (вторая строка несёт и значения — так строки баланснее)
            if (best < 0 || Math.abs(i - (from + name.length) / 2) <= Math.abs(best - (from + name.length) / 2)) best = i;
        }
    }
    return best < 0 ? Math.min(from + maxLen, name.length) : best;
}

// строки подписи: [название…, «значения»] — названию не более max1
// символов в строке, значения — на последней строке (2–3 строки)
function labelLines(name, values, max1) {
    name = String(name || '').trim().replace(/\s+/g, ' ');
    if (name.length <= max1) return [name, values];
    let b1 = splitName(name, 0, max1);
    if (name[b1] === '-') b1++; // дефис остаётся в конце строки (перенос)
    const p1 = name.slice(0, b1).replace(/[\s]+$/, '');
    const rest = name.slice(b1).replace(/^[\s]+/, '');
    const line2 = (rest + ' ' + values).trim();
    if (line2.length <= max1 + 12) return [p1, line2]; // 2 строки
    let b2 = splitName(name, b1, max1);                // 3 строки:
    if (name[b2] === '-') b2++;
    const p2 = name.slice(b1, b2).replace(/[\s]+$/, ''); // название в две,
    const rest2 = name.slice(b2).replace(/^[\s]+/, '');  // значения — третьей
    return [p1, p2, (rest2 + ' ' + values).trim()];
}

// позиции подписей (доли ширины/высоты ОБЛАСТИ диаграммы): pie3D
// (rotX 30°) — эллипс с вертикальной полуосью ~0,39 высоты области;
// зазор соседних подписей одной стороны — по БОЛЬШЕМУ числу строк
// (строка 8pt ~0,40 см). Подписи левой/правой половины (сторона — по
// sin угла сектора, отсчитываемого по часовой от «12 часов»)
// сортируются сверху вниз и расходятся вниз; смещение даётся
// manualLayout точки (рендеры его применяют — проверено)
function labelLayouts(vals, cx, cy, linesArr) {
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const cmH = cy / 360000;
    const semi = Math.min(cx * 0.95, cy * 0.78 / 0.866) / 2 * 0.866 / cy;
    const gap = ij => Math.min(0.20,
        (Math.max(linesArr[ij[0]], linesArr[ij[1]]) * 0.40 + 0.08) / cmH * 1.25); // ×1,25 — запас на расхождение моделей рендеров
    let cum = 0;
    const items = vals.map(v => {
        const th = ((cum + (v / total) / 2)) * Math.PI * 2; // от «12 часов», по часовой
        cum += v / total;
        return { side: Math.sin(th) >= 0 ? 1 : -1, dy: -(semi + 0.04) * Math.cos(th) };
    });
    const out = items.map(() => ({ x: 0, y: 0 }));
    for (const side of [1, -1]) {
        let prev = -Infinity, prevI = -1;
        for (const [it, i] of items.map((it, i) => [it, i])
            .filter(p => p[0].side === side)
            .sort((a, b) => a[0].dy - b[0].dy)) {
            let dy = it.dy;
            if (prevI >= 0 && dy < prev + gap([prevI, i])) dy = prev + gap([prevI, i]);
            prev = dy; prevI = i;
            const shift = dy - it.dy;             // > 0 — подпись уехала вниз
            out[i] = { x: side * (shift > 0.02 ? 0.05 : 0.035), y: shift };
        }
    }
    return out;
}

// формат текста подписи — из ПЕРВОЙ шаблонной <c:dLbl> (её txPr/defRPr:
// 8pt, полужирный, accent1 — как в образце заказчика)
function protoRPr(xml) {
    const d = (xml.match(/<c:dLbl>[\s\S]*?<\/c:dLbl>/g) || [])[0] || '';
    const m = d.match(/<a:defRPr[\s\S]*?<\/a:defRPr>/);
    if (!m) return '<a:rPr lang="ru-RU" sz="800" b="1"/>';
    return m[0].replace('<a:defRPr', '<a:rPr lang="ru-RU"').replace('</a:defRPr>', '</a:rPr>');
}

// точечная подпись: rich-текст (строки lines) + ручное смещение
// (layout.x/y — доли области диаграммы) и ЯВНЫЙ размер текстового блока
// (c15:layout w/h — как сам PowerPoint пишет в шаблоне; без фиксиро ванной
// ширины LibreOffice жмёт подпись и переносит строки). Порядок тегов —
// по схеме CT_DLbl: idx, layout, tx, dLblPos, show*, extLst
function dLblXml(idx, layout, lines, rPr) {
    const paras = lines.map(t =>
        `<a:p><a:pPr algn="ctr"/><a:r>${rPr}<a:t>${esc(t)}</a:t></a:r></a:p>`).join('');
    const ext = layout.w ?
        '<c:extLst><c:ext uri="{CE6537A1-D6FC-4f65-9D91-7224C49458BB}" xmlns:c15="http://schemas.microsoft.com/office/drawing/2012/chart"><c15:layout><c:manualLayout>' +
        '<c:w val="' + layout.w.toFixed(4) + '"/><c:h val="' + layout.h.toFixed(4) + '"/>' +
        '</c:manualLayout></c15:layout></c:ext></c:extLst>' : '';
    return '<c:dLbl><c:idx val="' + idx + '"/>' +
        '<c:layout><c:manualLayout><c:x val="' + layout.x.toFixed(4) + '"/>' +
        '<c:y val="' + layout.y.toFixed(4) + '"/></c:manualLayout></c:layout>' +
        '<c:tx><c:rich>' +
        '<a:bodyPr rot="0" spcFirstLastPara="1" vertOverflow="ellipsis" vert="horz" wrap="square" lIns="19050" tIns="3810" rIns="19050" bIns="3810" anchor="ctr" anchorCtr="1"><a:noAutofit/></a:bodyPr>' +
        '<a:lstStyle/>' + paras + '</c:rich></c:tx>' +
        '<c:dLblPos val="outEnd"/>' +
        '<c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/>' +
        '<c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>' +
        ext + '</c:dLbl>';
}

// [ПОСТАВКА 013] расширить диапазоны <c:f> категорий/значений круговой,
// если точек больше, чем строк диапазона шаблона (фирм > 13 при
// «график!$A$2:$A$14») — иначе лишние точки не попадут ни в кэш, ни
// в книгу при «Изменить данные»
function extendPieRefs(xml, count) {
    const refs = [];
    for (const m of xml.matchAll(/<c:(?:cat|val)><c:(?:str|num)Ref><c:f>([^<]*)<\/c:f>/g))
        if (!refs.includes(m[1])) refs.push(m[1]);
    for (const f of refs) {
        const ref = parseRef(f);
        if (!ref) continue;
        const needEnd = ref.r1 + count - 1;
        if (needEnd <= ref.r2) continue;
        const i = f.lastIndexOf('$' + ref.r2);
        if (i < 0) continue;
        xml = xml.split(f).join(f.slice(0, i) + '$' + needEnd);
    }
    return xml;
}

// КРУГОВЫЕ «ПО ФИРМАМ» (chart2/3, chart7/8): подписи строим ЯВНО
// [ПОСТАВКА 011] — фирма / «значение; %» с расчётом позиции (см. блок
// выше); точечные dLbl шаблона (ручные позиции под фирмы образца)
// убираются, список dPt перестраивается под новое число фирм (цвета —
// цикл accent1..6 из шаблона). rows = [{ firma, val }], divisor —
// 1000 (тыс. н/ч) или 1e6 (млн руб); ext = { cx, cy } рамки диаграммы
function updFirmPie(xml, rows, divisor, emptyText, ext) {
    const data = (rows || [])
        .map(v => ({ name: v.firma, val: (Number(v.val) || 0) / divisor }))
        .filter(v => v.val > 0)
        .sort((a, b) => b.val - a.val);
    xml = extendPieRefs(xml, Math.max(data.length, 1)); // [ПОСТАВКА 013]
    const rPr = protoRPr(xml);
    xml = xml.replace(/<c:dLbl>[\s\S]*?<\/c:dLbl>/g, '');
    if (!data.length) {
        // пустой разрез — один сектор «Нет данных» без значений/процентов
        xml = updCatStr(xml, [emptyText]);
        xml = updVals(xml, [[1]]);
        xml = xml.replace(/<c:showVal val="1"\/>/g, '<c:showVal val="0"/>');
        xml = xml.replace(/<c:showPercent val="1"\/>/g, '<c:showPercent val="0"/>');
        return rebuildDpt(xml, 1);
    }
    xml = updCatStr(xml, data.map(v => v.name));
    xml = updVals(xml, [data.map(v => v.val)]);
    xml = rebuildDpt(xml, data.length);
    // подписи: название (с переносом при длине) / «значение; %»;
    // позиции — с учётом числа строк каждой подписи
    const total = data.reduce((a, v) => a + v.val, 0) || 1;
    const linesArr = data.map(v =>
        labelLines(v.name, fmtNum(v.val, 2) + '; ' + fmtNum(v.val / total * 100, 1) + '%', 20).length);
    const layouts = labelLayouts(data.map(v => v.val),
        (ext && ext.cx) || 4159139, (ext && ext.cy) || 2501066, linesArr);
    const blocks = data.map((v, i) => {
        const values = fmtNum(v.val, 2) + '; ' + fmtNum(v.val / total * 100, 1) + '%';
        const lines = labelLines(v.name, values, 20);
        // явный размер текстового блока: по самой длинной строке
        // (8pt полужирный ~0,19 см/символ) и числу строк — тогда
        // рендеры не переносят строки сами
        const cmW = ((ext && ext.cx) || 4159139) / 360000;
        const cmH2 = ((ext && ext.cy) || 2501066) / 360000;
        const maxLen = Math.max(...lines.map(s => s.length));
        layouts[i].w = Math.min(0.55, (maxLen * 0.19 + 0.25) / cmW);
        layouts[i].h = Math.min(0.50, (lines.length * 0.42 + 0.15) / cmH2);
        return dLblXml(i, layouts[i], lines, rPr);
    });
    const anchor = xml.indexOf('<c:dLbls>'); // внутрь dLbls серии, первым блоком
    return anchor < 0 ? xml
        : xml.slice(0, anchor + 9) + blocks.join('') + xml.slice(anchor + 9);
}

// перестановка списка <c:dPt> под count точек (цвета циклятся
// по блокам шаблона: accent1..accent6 и повторы)
function rebuildDpt(xml, count) {
    const blocks = xml.match(/<c:dPt>[\s\S]*?<\/c:dPt>/g) || [];
    if (!blocks.length) return xml; // точечных цветов нет — тема сама циклит
    const out = [];
    for (let i = 0; i < count; i++) {
        out.push(blocks[i % blocks.length].replace(/<c:idx val="\d+"\/>/, `<c:idx val="${i}"/>`));
    }
    xml = xml.replace(/<c:dPt>[\s\S]*?<\/c:dPt>/g, ''); // снять все
    const anchor = xml.indexOf('<c:dLbls>'); // dPt стоят перед dLbls серии
    if (anchor < 0) return xml;
    return xml.slice(0, anchor) + out.join('') + xml.slice(anchor);
}

// КРУГОВЫЕ OPEX/CAPEX (chart1, 6, 11, 12, 13) — [ПОСТАВКА 010]:
// пустой разрез рисуется ОДНОТИПНО с круговыми по фирмам — в таблице
// вместо строк Capex/Opex один сектор «Нет данных за {год}» со
// значением 1 (диаграмма отрисовывается, значения/проценты скрыты,
// точечные dLbl образца снимаются — подпись встаёт снаружи по
// настройке серии); ЗАГОЛОВОК НЕ ТРОГАЕТСЯ — год всегда виден в
// названии диаграммы. Непустой разрез — категории Capex/Opex, их
// порядок и цвета зашиты в шаблоне, меняются только значения
// (порядок шаблона: Capex, Opex). oc = { opex:{trud,stoim},
// capex:{...} } | null; emptyLabel — подпись сектора пустого разреза
// [ПОСТАВКА 025] «зашиты в шаблоне» — больше НЕТ: кэш категорий
// шаблона мог остаться в «пустом» состоянии (chart6: одна точка
// «Нет данных» вместо Capex/Opex — шаблон пересохранён из презентации
// с пустым разрезом), тогда диаграмма получала 2 верных значения при
// 1 категории и PowerPoint показывал ряды БЕЗ ПОДПИСЕЙ. Теперь в
// непустом разрезе категории пишутся ЯВНО (updCatStr) перед
// значениями — подписи рядов верны при любом состоянии шаблона;
// формула <c:f> сохраняется, цвета dPt не трогаются, книжка Excel
// (cellsFromChart от обновлённого XML) получает те же подписи
function updOcPie(xml, oc, metric, divisor, emptyLabel) {
    const capex = ((oc && oc.capex && oc.capex[metric]) || 0) / divisor;
    const opex  = ((oc && oc.opex  && oc.opex[metric])  || 0) / divisor;
    if (capex || opex) {
        xml = updCatStr(xml, ['Capex', 'Opex']); // [ПОСТАВКА 025] колонка 1
        return updVals(xml, [[capex, opex]]);
    }
    xml = xml.replace(/<c:dLbl>[\s\S]*?<\/c:dLbl>/g, '');
    xml = updCatStr(xml, [emptyLabel]);
    xml = updVals(xml, [[1]]);
    xml = xml.replace(/<c:showVal val="1"\/>/g, '<c:showVal val="0"/>');
    xml = xml.replace(/<c:showPercent val="1"\/>/g, '<c:showPercent val="0"/>');
    return rebuildDpt(xml, 1);
}

// СТОЛБЧАТЫЕ (chart4/5 — 16 категорий, chart9/10 — 12):
// категории (годы + сер. месяцев) и значения серий по порядку
function updBar(xml, cats, series, yearsCount) {
    xml = updCatNumBar(xml, cats, yearsCount);
    return updVals(xml, series);
}

// ============================================================
// [ПОСТАВКА 009] ПРАВКИ ТЕКСТОВ СЛАЙДОВ (прогоны <a:r> внутри <a:p>)
// ============================================================

// переписать ЦЕЛИКОМ абзац, найденный по якорю: весь текст — в первый
// прогон (его форматирование сохраняется), остальные прогоны гасятся
function setParaText(xml, anchor, text) {
    const i = xml.indexOf(anchor);
    if (i < 0) return xml;
    const pStart = xml.lastIndexOf('<a:p>', i);
    const pEnd = xml.indexOf('</a:p>', i);
    if (pStart < 0 || pEnd < 0) return xml;
    let p = xml.slice(pStart, pEnd + 6);
    let first = true;
    p = p.replace(/<a:t>[\s\S]*?<\/a:t>/g, t =>
        first ? (first = false, `<a:t>${esc(text)}</a:t>`) : '<a:t></a:t>');
    return xml.slice(0, pStart) + p + xml.slice(pEnd + 6);
}

// заменить текст ОДНОГО прогона (по его текущему тексту-якорю)
function replaceRun(xml, anchor, text) {
    const i = xml.indexOf(anchor);
    if (i < 0) return xml;
    const rStart = xml.lastIndexOf('<a:r>', i);
    const rEnd = xml.indexOf('</a:r>', i);
    if (rStart < 0 || rEnd < 0) return xml;
    let r = xml.slice(rStart, rEnd + 6);
    r = r.replace(/<a:t>[\s\S]*?<\/a:t>/, `<a:t>${esc(text)}</a:t>`);
    return xml.slice(0, rStart) + r + xml.slice(rEnd + 6);
}

// абзац-строка показателя («факт …» / «в работе …»): весь текст —
// в первый прогон с сохранением ведущих пробелов-отступов шаблона,
// остальные прогоны гасятся
function rewriteLabeledPara(xml, label, unitAnchor, valText, unit) {
    const paras = xml.match(/<a:p>[\s\S]*?<\/a:p>/g) || [];
    for (const p of paras) {
        const txt = (p.match(/<a:t>[\s\S]*?<\/a:t>/g) || [])
            .map(t => t.replace(/<\/?a:t>/g, '')).join('');
        if (!txt.includes(label) || !txt.includes(unitAnchor)) continue;
        const lead = (txt.match(/^[\s\u00A0]+/) || [''])[0];
        let np = '', first = true;
        np = p.replace(/<a:t>[\s\S]*?<\/a:t>/g, () =>
            first ? (first = false, `<a:t>${esc(lead + label + ' ' + valText + ' ' + unit + ';')}</a:t>`)
                  : '<a:t></a:t>');
        return xml.replace(p, np);
    }
    return xml;
}

// [ПОСТАВКА 011] строка ПЛАНА («Стоимость: план … млн руб.;» /
// «Трудоемкость: план … тыс. н/ч;»): переписывается ЦЕЛИКОМ — подпись
// берётся из шаблона как есть (пользователь переименовал «Часы:» →
// «Трудоемкость:» и перебил прогоны, прежний replaceRun по тексту
// «план 39 тыс. н/ч;» перестал находиться). Абзац — по признакам:
// есть «план» и единица, НЕТ «факт»/«в работе» (те — в своих абзацах).
// [ПОСТАВКА 013] подпись НОРМАЛИЗУЕТСЯ: хвостовые «:» и пробелы
// схлопываются в одно «:» — в шаблоне слайда 3 при переименовании
// осталось задвоенное «Трудоемкость: :», оно больше не воспроизводится
function rewritePlanPara(xml, unit, valText) {
    const paras = xml.match(/<a:p>[\s\S]*?<\/a:p>/g) || [];
    for (const p of paras) {
        const txt = (p.match(/<a:t>[\s\S]*?<\/a:t>/g) || [])
            .map(t => t.replace(/<\/?a:t>/g, '')).join('');
        const i = txt.indexOf('план');
        if (i < 0 || !txt.includes(unit) || /факт|в работе/.test(txt)) continue;
        const label = txt.slice(0, i).replace(/[\s\u00A0]+$/, '')
            .replace(/[:\uFF1A\s\u00A0]+$/, '');
        const text = (label ? label + ': ' : '') + 'план ' + valText + ' ' + unit + ';';
        let np = '', first = true;
        np = p.replace(/<a:t>[\s\S]*?<\/a:t>/g, () =>
            first ? (first = false, `<a:t>${esc(text)}</a:t>`)
                  : '<a:t></a:t>');
        return xml.replace(p, np);
    }
    return xml;
}

// [ПОСТАВКА 012] ТЕМА ДЛЯ ВСТРОЕННЫХ КНИГ EXCEL — из эталонной книги
// образца (ppt/embeddings/Microsoft_Excel_Worksheet.xlsx, её написал
// сам PowerPoint; все обязательные элементы: clrScheme из 12 слотов,
// fontScheme major/minor, fmtScheme fill/ln/effect/bgFill).
const XLSX_THEME1 = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Тема Office"><a:themeElements><a:clrScheme name="Стандартная"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="4F81BD"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2><a:accent3><a:srgbClr val="9BBB59"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="Стандартная"><a:majorFont><a:latin typeface="Cambria" panose="020F0302020204030204"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Jpan" typeface="ＭＳ Ｐゴシック"/><a:font script="Hang" typeface="맑은 고딕"/><a:font script="Hans" typeface="宋体"/><a:font script="Hant" typeface="新細明體"/><a:font script="Arab" typeface="Times New Roman"/><a:font script="Hebr" typeface="Times New Roman"/><a:font script="Thai" typeface="Tahoma"/><a:font script="Ethi" typeface="Nyala"/><a:font script="Beng" typeface="Vrinda"/><a:font script="Gujr" typeface="Shruti"/><a:font script="Khmr" typeface="MoolBoran"/><a:font script="Knda" typeface="Tunga"/><a:font script="Guru" typeface="Raavi"/><a:font script="Cans" typeface="Euphemia"/><a:font script="Cher" typeface="Plantagenet Cherokee"/><a:font script="Yiii" typeface="Microsoft Yi Baiti"/><a:font script="Tibt" typeface="Microsoft Himalaya"/><a:font script="Thaa" typeface="MV Boli"/><a:font script="Deva" typeface="Mangal"/><a:font script="Telu" typeface="Gautami"/><a:font script="Taml" typeface="Latha"/><a:font script="Syrc" typeface="Estrangelo Edessa"/><a:font script="Orya" typeface="Kalinga"/><a:font script="Mlym" typeface="Kartika"/><a:font script="Laoo" typeface="DokChampa"/><a:font script="Sinh" typeface="Iskoola Pota"/><a:font script="Mong" typeface="Mongolian Baiti"/><a:font script="Viet" typeface="Times New Roman"/><a:font script="Uigh" typeface="Microsoft Uighur"/><a:font script="Geor" typeface="Sylfaen"/><a:font script="Armn" typeface="Arial"/><a:font script="Bugi" typeface="Leelawadee UI"/><a:font script="Bopo" typeface="Microsoft JhengHei"/><a:font script="Java" typeface="Javanese Text"/><a:font script="Lisu" typeface="Segoe UI"/><a:font script="Mymr" typeface="Myanmar Text"/><a:font script="Nkoo" typeface="Ebrima"/><a:font script="Olck" typeface="Nirmala UI"/><a:font script="Osma" typeface="Ebrima"/><a:font script="Phag" typeface="Phagspa"/><a:font script="Syrn" typeface="Estrangelo Edessa"/><a:font script="Syrj" typeface="Estrangelo Edessa"/><a:font script="Syre" typeface="Estrangelo Edessa"/><a:font script="Sora" typeface="Nirmala UI"/><a:font script="Tale" typeface="Microsoft Tai Le"/><a:font script="Talu" typeface="Microsoft New Tai Lue"/><a:font script="Tfng" typeface="Ebrima"/></a:majorFont><a:minorFont><a:latin typeface="Calibri" panose="020F0502020204030204"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Jpan" typeface="ＭＳ Ｐゴシック"/><a:font script="Hang" typeface="맑은 고딕"/><a:font script="Hans" typeface="宋体"/><a:font script="Hant" typeface="新細明體"/><a:font script="Arab" typeface="Arial"/><a:font script="Hebr" typeface="Arial"/><a:font script="Thai" typeface="Tahoma"/><a:font script="Ethi" typeface="Nyala"/><a:font script="Beng" typeface="Vrinda"/><a:font script="Gujr" typeface="Shruti"/><a:font script="Khmr" typeface="DaunPenh"/><a:font script="Knda" typeface="Tunga"/><a:font script="Guru" typeface="Raavi"/><a:font script="Cans" typeface="Euphemia"/><a:font script="Cher" typeface="Plantagenet Cherokee"/><a:font script="Yiii" typeface="Microsoft Yi Baiti"/><a:font script="Tibt" typeface="Microsoft Himalaya"/><a:font script="Thaa" typeface="MV Boli"/><a:font script="Deva" typeface="Mangal"/><a:font script="Telu" typeface="Gautami"/><a:font script="Taml" typeface="Latha"/><a:font script="Syrc" typeface="Estrangelo Edessa"/><a:font script="Orya" typeface="Kalinga"/><a:font script="Mlym" typeface="Kartika"/><a:font script="Laoo" typeface="DokChampa"/><a:font script="Sinh" typeface="Iskoola Pota"/><a:font script="Mong" typeface="Mongolian Baiti"/><a:font script="Viet" typeface="Arial"/><a:font script="Uigh" typeface="Microsoft Uighur"/><a:font script="Geor" typeface="Sylfaen"/><a:font script="Armn" typeface="Arial"/><a:font script="Bugi" typeface="Leelawadee UI"/><a:font script="Bopo" typeface="Microsoft JhengHei"/><a:font script="Java" typeface="Javanese Text"/><a:font script="Lisu" typeface="Segoe UI"/><a:font script="Mymr" typeface="Myanmar Text"/><a:font script="Nkoo" typeface="Ebrima"/><a:font script="Olck" typeface="Nirmala UI"/><a:font script="Osma" typeface="Ebrima"/><a:font script="Phag" typeface="Phagspa"/><a:font script="Syrn" typeface="Estrangelo Edessa"/><a:font script="Syrj" typeface="Estrangelo Edessa"/><a:font script="Syre" typeface="Estrangelo Edessa"/><a:font script="Sora" typeface="Nirmala UI"/><a:font script="Tale" typeface="Microsoft Tai Le"/><a:font script="Talu" typeface="Microsoft New Tai Lue"/><a:font script="Tfng" typeface="Ebrima"/></a:minorFont></a:fontScheme><a:fmtScheme name="Стандартная"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="50000"/><a:satMod val="300000"/></a:schemeClr></a:gs><a:gs pos="35000"><a:schemeClr val="phClr"><a:tint val="37000"/><a:satMod val="300000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:tint val="15000"/><a:satMod val="350000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="16200000" scaled="1"/></a:gradFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:shade val="51000"/><a:satMod val="130000"/></a:schemeClr></a:gs><a:gs pos="80000"><a:schemeClr val="phClr"><a:shade val="93000"/><a:satMod val="130000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="94000"/><a:satMod val="135000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="16200000" scaled="0"/></a:gradFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"><a:shade val="95000"/><a:satMod val="105000"/></a:schemeClr></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="25400" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="38100" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="20000" dir="5400000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="38000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="23000" dir="5400000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="23000" dir="5400000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst><a:scene3d><a:camera prst="orthographicFront"><a:rot lat="0" lon="0" rev="0"/></a:camera><a:lightRig rig="threePt" dir="t"><a:rot lat="0" lon="0" rev="1200000"/></a:lightRig></a:scene3d><a:sp3d><a:bevelT w="63500" h="25400"/></a:sp3d></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="40000"/><a:satMod val="350000"/></a:schemeClr></a:gs><a:gs pos="40000"><a:schemeClr val="phClr"><a:tint val="45000"/><a:shade val="99000"/><a:satMod val="350000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="20000"/><a:satMod val="255000"/></a:schemeClr></a:gs></a:gsLst><a:path path="circle"><a:fillToRect l="50000" t="-80000" r="50000" b="180000"/></a:path></a:gradFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="80000"/><a:satMod val="300000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="30000"/><a:satMod val="200000"/></a:schemeClr></a:gs></a:gsLst><a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';

// ============================================================
// [ПОСТАВКА 009] МИНИМАЛЬНАЯ КНИЖКА EXCEL ДЛЯ «ИЗМЕНИТЬ ДАННЫЕ»
// cells: { 'B31': { t: 's'|'n', v, date? } }; один лист (имя — из c:f
// диаграмм); date-ячейки получают формат «mmm-yy» (сериалы месяцев).
// Лишние листы шаблона («Лист 1») сюда не попадают — пользователь
// разрешил удалять их везде.
// [ПОСТАВКА 012] каркас книги — канонический Excel: часть
// xl/theme/theme1.xml ОБЯЗАТЕЛЬНА (styles.xml ссылается на
// <color theme="1"/> — без темы Excel запускает восстановление книги,
// PowerPoint показывает «Связанные данные недоступны»); тема взята из
// эталонной книги, которую написал сам PowerPoint (XLSX_THEME1 ниже).
// ============================================================
async function buildXlsxBuf(sheetName, cells) {
    const byRow = {};
    Object.keys(cells).forEach(addr => {
        const row = Number(String(addr).replace(/\D+/g, ''));
        (byRow[row] = byRow[row] || []).push(addr);
    });
    const colNum = a => { // 'B31' → 2
        let n = 0;
        for (const ch of String(a).replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64;
        return n;
    };
    const rowsXml = Object.keys(byRow).map(Number).sort((a, b) => a - b).map(r => {
        const cs = byRow[r].sort((a, b) => colNum(a) - colNum(b)).map(addr => {
            const c = cells[addr];
            if (c.t === 's') {
                return `<c r="${addr}" t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`;
            }
            const st = c.date ? ' s="1"' : '';
            return `<c r="${addr}"${st}><v>${numStr(c.v)}</v></c>`;
        }).join('');
        return `<row r="${r}">${cs}</row>`;
    }).join('');
    // [ПОСТАВКА 012] dimension по фактическим ячейкам (на листе Excel
    // требует порядок: dimension, sheetViews, sheetFormatPr, sheetData)
    let dim = 'A1';
    const addrs = Object.keys(cells);
    if (addrs.length) {
        const colLetter = n => {
            let s = '';
            while (n) { const rem = (n - 1) % 26; s = String.fromCharCode(65 + rem) + s; n = Math.floor((n - 1) / 26); }
            return s;
        };
        const maxc = Math.max(...addrs.map(colNum));
        const maxr = Math.max(...addrs.map(a => Number(String(a).replace(/\D+/g, '')) || 0));
        dim = 'A1:' + colLetter(maxc) + maxr;
    }
    const inner = new JSZip();
    inner.file('[Content_Types].xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
        '</Types>');
    inner.file('_rels/.rels',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" ' +
        'Target="xl/workbook.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" ' +
        'Target="docProps/core.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" ' +
        'Target="docProps/app.xml"/></Relationships>');
    inner.file('docProps/core.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
        'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        '<dc:creator>aytsorsing_DB</dc:creator>' +
        '<cp:lastModifiedBy>aytsorsing_DB</cp:lastModifiedBy></cp:coreProperties>');
    inner.file('docProps/app.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
        'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
        '<Application>Microsoft Excel</Application><AppVersion>16.0300</AppVersion></Properties>');
    inner.file('xl/workbook.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="24334"/>' +
        '<workbookPr defaultThemeVersion="124226"/>' +
        '<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="16384" windowHeight="8192"/></bookViews>' +
        '<sheets><sheet name="' + esc(sheetName) + '" sheetId="1" r:id="rId1"/></sheets>' +
        '<calcPr calcId="191029"/></workbook>');
    inner.file('xl/_rels/workbook.xml.rels',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" ' +
        'Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" ' +
        'Target="styles.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" ' +
        'Target="theme/theme1.xml"/></Relationships>');
    inner.file('xl/styles.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styles xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<numFmts count="1"><numFmt numFmtId="164" formatCode="mmm\\-yy"/></numFmts>' +
        '<fonts count="1"><font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Обычный" xfId="0" builtinId="0"/></cellStyles>' +
        '</styles>');
    inner.file('xl/theme/theme1.xml', XLSX_THEME1); // [ПОСТАВКА 012]
    inner.file('xl/worksheets/sheet1.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        `<dimension ref="${dim}"/>` +
        '<sheetViews><sheetView workbookViewId="0"/></sheetViews>' +
        '<sheetFormatPr defaultRowHeight="15"/>' +
        `<sheetData>${rowsXml}</sheetData></worksheet>`);
    return inner.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// КНИЖКА ИЗ ОБНОВЛЕННОГО XML ДИАГРАММЫ: адреса и имена — из <c:f>,
// значения — из кэшей (единый источник данных для «Изменить данные»).
// Возвращает { sheet, cells }
function cellsFromChart(xml) {
    const cells = {};
    let sheet = 'график';
    // диапазон → ячейки по порядку (строка — слева направо, столбец — вниз)
    const put = (f, mk) => {
        const ref = parseRef(f);
        if (!ref) return;
        sheet = ref.sheet;
        const n = Math.max(ref.c2 - ref.c1 + 1, 1), rows = Math.max(ref.r2 - ref.r1 + 1, 1);
        return { ref, at: i => {
            const r = ref.r1 + Math.floor(i / n);
            const c = ref.c1 + (rows === 1 ? i : i % n);
            return colAddr(c) + r;
        } };
    };
    // имена серий (c:tx)
    for (const m of xml.matchAll(/<c:tx>[\s\S]*?<\/c:tx>/g)) {
        const f = (m[0].match(/<c:f>([^<]*)<\/c:f>/) || [])[1];
        const v = (m[0].match(/<c:v>([^<]*)<\/c:v>/) || [])[1];
        if (f && v) {
            const h = put(f);
            if (h) cells[h.at(0)] = { t: 's', v };
        }
    }
    // категории (c:cat) — у многосерийных диаграмм повторяются по сериям
    for (const m of xml.matchAll(/<c:cat>[\s\S]*?<\/c:cat>/g)) {
        const f = (m[0].match(/<c:f>([^<]*)<\/c:f>/) || [])[1];
        if (!f) continue;
        const h = put(f);
        if (!h) continue;
        const isStr = m[0].includes('<c:strCache>');
        for (const p of m[0].matchAll(/<c:pt idx="(\d+)"([^>]*)><c:v>([^<]*)<\/c:v><\/c:pt>/g)) {
            const idx = Number(p[1]);
            const isDate = /mmm/.test(p[2]);
            if (isStr) cells[h.at(idx)] = { t: 's', v: p[3] };
            else cells[h.at(idx)] = { t: 'n', v: Number(p[3]), date: isDate };
        }
    }
    // значения серий (c:val)
    for (const m of xml.matchAll(/<c:val>[\s\S]*?<\/c:val>/g)) {
        const f = (m[0].match(/<c:f>([^<]*)<\/c:f>/) || [])[1];
        if (!f) continue;
        const h = put(f);
        if (!h) continue;
        for (const p of m[0].matchAll(/<c:pt idx="(\d+)"[^>]*><c:v>([^<]*)<\/c:v><\/c:pt>/g)) {
            cells[h.at(Number(p[1]))] = { t: 'n', v: Number(p[2]) };
        }
    }
    return { sheet, cells };
}

// ============================================================
// [ПОСТАВКА 013] ОБНОВЛЕНИЕ ВСТРОЕННОЙ КНИГИ ШАБЛОНА НА МЕСТЕ.
// Книги шаблона написаны самим PowerPoint/Excel и открываются без
// восстановления — при экспорте в них правится ТОЛЬКО лист:
//   • каждая ячейка диапазонов <c:f> (rangeAddrs) получает значение
//     из cells (число/строка) либо очищается до пустой стилизованной
//     (хвост диапазона, когда фирм меньше, чем строк);
//   • стиль (s=) и прочие атрибуты ячейки сохраняются, тип (t=)
//     выставляется по новому значению, формулы в заполняемых ячейках
//     снимаются — кэш диаграммы и книга всегда совпадают;
//   • строки идут через sharedStrings книги (переиспользование/добавка);
//   • новые ячейки (диапазон расширен) берут стиль той же колонки
//     ближайшей строки; новые строки вставляются по порядку номеров;
//   • все остальные части книги остаются ПОБАЙТОВО равными шаблону
//     (styles, theme, printerSettings, workbook, docProps, rels…).
// Любая ошибка — исключение: вызывающий код пересобирает книгу
// по-старому (buildXlsxBuf).
// ============================================================
async function patchBookCells(bookBuf, cells, rangeAddrs) {
    const inner = await JSZip.loadAsync(bookBuf);

    // --- часть листа: workbook.xml → rels → первый <sheet> ---
    let sheetPart = null;
    const wbFile = inner.file('xl/workbook.xml');
    if (wbFile) {
        const wb = await wbFile.async('string');
        const rid = (wb.match(/<sheet\b[^>]*\br:id="(rId\d+)"/) || [])[1];
        const relFile = inner.file('xl/_rels/workbook.xml.rels');
        if (rid && relFile) {
            const tgt = ((await relFile.async('string'))
                .match(new RegExp('Id="' + rid + '"[^>]*Target="([^"]*)"')) || [])[1];
            if (tgt) sheetPart = tgt.charAt(0) === '/' ? tgt.slice(1) : 'xl/' + tgt;
        }
    }
    if (!sheetPart || !inner.file(sheetPart)) sheetPart = 'xl/worksheets/sheet1.xml';
    const sheetFile = inner.file(sheetPart);
    if (!sheetFile) throw new Error('в книге нет листа ' + sheetPart);

    const sheet = await sheetFile.async('string');
    const i0 = sheet.indexOf('<sheetData>'), i1 = sheet.indexOf('</sheetData>');
    if (i0 < 0 || i1 < 0) throw new Error('в листе нет sheetData');
    const head = sheet.slice(0, i0 + 11);
    const tail = sheet.slice(i1);
    const body = sheet.slice(i0 + 11, i1);

    // --- существующие строки/ячейки (attrs — после r=", raw — исходный xml) ---
    const colNum = a => String(a).replace(/\d+/g, '').split('')
        .reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
    const rowsArr = [];
    for (const m of body.matchAll(/<row r="(\d+)"([^>]*?)(\/>|>([\s\S]*?)<\/row>)/g)) {
        const row = { no: Number(m[1]), open: '<row r="' + m[1] + '"' + m[2],
                      self: m[3] === '/>', cells: new Map() };
        for (const cm of (m[4] || '').matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g))
            row.cells.set(cm[1], { attrs: cm[2] || '', raw: cm[0] });
        rowsArr.push(row);
    }
    if (!rowsArr.length) throw new Error('лист без строк');

    const existing = new Map();
    for (const row of rowsArr)
        for (const [a, info] of row.cells) existing.set(a, { attrs: info.attrs, row });

    // --- sharedStrings книги (текст → первый индекс; новые — добавкой) ---
    const sstFile = inner.file('xl/sharedStrings.xml');
    let sstXml = sstFile ? await sstFile.async('string') : null;
    let sstModified = false;           // добавлялись ли новые <si>
    const sstIdx = new Map();
    let siCount = 0;
    if (sstXml) {
        for (const m of sstXml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) {
            const txt = (m[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [])
                .map(x => x.replace(/^<t[^>]*>/, '').replace(/<\/t>$/, '')).join('')
                .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
                .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
            if (!sstIdx.has(txt)) sstIdx.set(txt, siCount);
            siCount++;
        }
    }
    const ensureStr = v => {
        if (sstIdx.has(v)) return sstIdx.get(v);
        const idx = siCount;
        sstIdx.set(v, idx);
        siCount++;
        if (sstXml) {
            sstModified = true;
            if (!/<\/sst>/.test(sstXml)) // самозакрытый <sst …/> — развернуть
                sstXml = sstXml.replace(/(<sst[^>]*)\s*\/>/, '$1></sst>');
            sstXml = sstXml.replace('</sst>',
                '<si><t xml:space="preserve">' + esc(v) + '</t></si></sst>');
        }
        return idx;
    };

    const stripT = attrs => String(attrs || '').replace(/\s+t="[^"]*"/g, '');
    const cellXml = (addr, attrs, c) => {
        const a = stripT(attrs);
        if (!c) return `<c r="${addr}"${a}/>`;              // пустая стилизованная
        if (c.t === 's') {
            if (sstXml) return `<c r="${addr}"${a} t="s"><v>${ensureStr(c.v)}</v></c>`;
            return `<c r="${addr}"${a} t="inlineStr">` +
                `<is><t xml:space="preserve">${esc(c.v)}</t></is></c>`;
        }
        return `<c r="${addr}"${a}><v>${numStr(c.v)}</v></c>`;
    };
    // стиль для НОВОЙ ячейки — той же колонки ближайшей строки листа
    const styleLike = addr => {
        const col = addr.replace(/\d+/g, ''), no = Number(addr.replace(/\D+/g, ''));
        let best = null, bestD = Infinity;
        for (const row of rowsArr)
            for (const [b, info] of row.cells) {
                if (b.replace(/\d+/g, '') !== col) continue;
                const d = Math.abs(Number(b.replace(/\D+/g, '')) - no);
                if (d < bestD) { bestD = d; best = info.attrs; }
            }
        return best || '';
    };

    // --- итоговые ячейки: значения из cells, хвост диапазона — пустой ---
    const need = new Set(rangeAddrs);
    for (const a of Object.keys(cells)) need.add(a);
    const final = new Map();                     // addr → новый raw xml ячейки
    for (const a of need) {
        const c = cells[a];
        const ex = existing.get(a);
        if (!c && !ex) continue;                 // пусто и на листе нет — не нужна
        final.set(a, cellXml(a, ex ? ex.attrs : styleLike(a), c));
    }

    // --- вписать в строки (существующие — заменить raw, новые — добавить) ---
    for (const [a, xml] of final) {
        const ex = existing.get(a);
        let row;
        if (ex) {
            row = ex.row;
        } else {
            const no = Number(a.replace(/\D+/g, ''));
            row = rowsArr.find(r => r.no === no);
            if (!row) {
                row = { no, open: '<row r="' + no + '"', self: false, cells: new Map() };
                rowsArr.push(row);
            }
        }
        row.cells.set(a, { attrs: '', raw: xml });
    }
    rowsArr.sort((a, b) => a.no - b.no);
    const bodyOut = rowsArr.map(row =>
        row.open + '>' +
        [...row.cells.entries()].sort((x, y) => colNum(x[0]) - colNum(y[0]))
            .map(x => x[1].raw).join('') +
        '</row>').join('');

    // --- dimension по фактическим ячейкам (голова листа) ---
    let head2 = head;
    let maxR = 0, maxC = 0;
    for (const row of rowsArr)
        for (const a of row.cells.keys()) {
            const r = Number(a.replace(/\D+/g, '')), cc = colNum(a);
            if (r > maxR) maxR = r;
            if (cc > maxC) maxC = cc;
        }
    if (maxR && maxC) {
        const dim = 'A1:' + colAddr(maxC) + maxR;
        if (/<dimension ref="[^"]*"\/>/.test(head2))
            head2 = head2.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="${dim}"/>`);
    }

    // --- sharedStrings: пересчёт count/uniqueCount только если книга
    //     реально менялась (иначе книга остаётся ПОБАЙТОВО шаблонной —
    //     самозакрытый <sst …/> остаётся самозакрытым) ---
    inner.file(sheetPart, head2 + bodyOut + tail);
    if (sstXml && sstModified) {
        const refs = (bodyOut.match(/ t="s"/g) || []).length;
        sstXml = sstXml.replace(/(<sst\b[^>]*?)\s+count="\d+"/, '$1')
                       .replace(/(<sst\b[^>]*?)\s+uniqueCount="\d+"/, '$1');
        sstXml = sstXml.replace(/<sst\b([^>]*?)\/?>/,
            (m, attrs) => `<sst${attrs} count="${refs}" uniqueCount="${siCount}">`);
        inner.file('xl/sharedStrings.xml', sstXml);
    }
    return inner.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ============================================================
// [ПОСТАВКА 009] ГЛАВНАЯ ФУНКЦИЯ: заполняет очищенный шаблон заказчика
// (данные — из GET /api/production-dashboard [ПОСТАВКА 007])
// ============================================================
async function exportDashboardToPptx(data, years) {
    if (!JSZip) {
        throw new Error('не установлена библиотека jszip — выполните в папке проекта: npm install jszip');
    }
    if (!fs.existsSync(TEMPLATE_FILE)) {
        throw new Error('не найден шаблон презентации: public/pptx_assets/shablon_vypolnenie_uslug.pptx');
    }
    data = data || {};
    years = Array.isArray(years) ? years : [];

    const godN = Number(data.god) || new Date().getFullYear();
    const god = String(data.god || godN);
    const t = data.trudoemkost || {};
    const s = data.stoimost || {};
    const faktMes = data.faktMes || {};
    const vraboteMes = data.vraboteMes || {};
    const opexCapex = data.opexCapex || {};
    const ocVrab = opexCapex.vrabote || null;   // «в работе» на дату (null — месяц не наступил [T128])
    const ocFact = opexCapex.faktGod ||         // факт года накопительно (всегда есть)
        { opex: { trud: 0, stoim: 0 }, capex: { trud: 0, stoim: 0 } };
    const firmFact = faktMes.byFirmaGod || [];  // факт с начала года по фирмам
    const firmVrab = vraboteMes.byFirma || [];  // «в работе» месяца по фирмам

    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const dateStr = pad(now.getDate()) + '.' + pad(now.getMonth() + 1) + '.' + now.getFullYear();
    const naDate = fmtNumDate(faktMes.naDate) || dateStr;

    // годовые ряды god-3..god-1 (route [ПОСТАВКА 007]) — всегда 3, иначе нули
    const Y = [0, 1, 2].map(i => years[i] || {
        god: String(godN - 3 + i),
        planYearT: 0, factYearT: 0, planYearS: 0, factYearS: 0,
        opex: { trud: 0, stoim: 0 }, capex: { trud: 0, stoim: 0 }
    });
    const years4 = [godN - 3, godN - 2, godN - 1, godN];
    const months12 = Array.from({ length: 12 }, (_, i) => monthSerial(godN, i + 1));
    // серии столбчатых (масштаб как в шаблоне: тыс. н/ч — натуральные
    // н·ч, млн руб — в миллионах):
    //   chart4/5 — 4 года (god-3..god-1 полный, god факт до месяца) + 12 мес.
    const planT16 = [...Y.map(y => y.planYearT || 0), t.planYear || 0, ...(t.plan || []).map(v => Number(v) || 0)];
    const factT16 = [...Y.map(y => y.factYearT || 0), t.factYear || 0, ...(t.fact || []).map(v => Number(v) || 0)];
    const planS16 = [...Y.map(y => y.planYearS || 0), s.planYear || 0, ...(s.plan || []).map(v => Number(v) || 0)].map(v => v / 1e6);
    const factS16 = [...Y.map(y => y.factYearS || 0), s.factYear || 0, ...(s.fact || []).map(v => Number(v) || 0)].map(v => v / 1e6);
    //   chart9/10 — 12 месяцев: план месяца / остаток «в работе» на конец
    //   месяца (будущие месяцы — нули, как в шаблоне)
    const planT12 = (t.plan || []).map(v => Number(v) || 0);
    const planS12 = (s.plan || []).map(v => (Number(v) || 0) / 1e6);
    const vrabT12 = (t.vrabote || []).map(v => Number(v) || 0);
    const vrabS12 = (s.vrabote || []).map(v => (Number(v) || 0) / 1e6);
    const cat16 = [...years4, ...months12];

    const zip = await JSZip.loadAsync(fs.readFileSync(TEMPLATE_FILE));
    const read = async n => zip.file(n).async('string');

    // [ПОСТАВКА 011] размеры рамок диаграмм (для расчёта позиций подписей
    // круговых по фирмам) — из слайдов 2/3: graphicFrame → rId → chart
    const chartExt = {};
    for (const sl of ['ppt/slides/slide2.xml', 'ppt/slides/slide3.xml']) {
        const sx = await read(sl);
        const rels = await read(sl.replace('slides/', 'slides/_rels/') + '.rels');
        const rmap = {};
        for (const m of rels.matchAll(/Id="(rId\d+)"[^>]*Target="\.\.\/(charts\/chart\d+\.xml)"/g))
            rmap[m[1]] = 'ppt/' + m[2];
        for (const m of sx.matchAll(/<p:graphicFrame>[\s\S]*?<\/p:graphicFrame>/g)) {
            const rid = (m[0].match(/<c:chart[^>]*r:id="(rId\d+)"/) || [])[1];
            const e = m[0].match(/<a:ext cx="(\d+)" cy="(\d+)"\/>/);
            if (rid && rmap[rid] && e) chartExt[rmap[rid]] = { cx: +e[1], cy: +e[2] };
        }
    }

    // ---------- 1. ДАННЫЕ 13 ДИАГРАММ + ИХ КНИЖКИ EXCEL ----------
    // правка XML по номеру диаграммы (соответствие — см. шапку файла)
    const emptyFactText = 'Нет данных за период с начала года';
    const emptyVrabText = 'Нет данных за расчётный месяц';
    // [ПОСТАВКА 010] круговые Opex/Capex слайда 4: заголовок с годом —
    // ВСЕГДА, пустой разрез — сектор «Нет данных за {год}»
    const ocYear = (y, title) => xml => setTitle(
        updOcPie(xml, { opex: y.opex, capex: y.capex }, 'stoim', 1e6,
            'Нет данных за ' + y.god), title);
    const chartFn = {
        'ppt/charts/chart1.xml': xml =>   // малая круговая слайда 2: Opex/Capex ФАКТА года
            setTitle(updOcPie(xml, ocFact, 'stoim', 1e6, 'Нет данных за ' + god),
                'Opex /Capex ' + god + ', млн руб.'),
        'ppt/charts/chart2.xml': xml =>   // слайд 2, слева: фирмы — факт, трудоёмкость
            updFirmPie(xml, firmFact.map(v => ({ firma: v.firma, val: v.trud })), 1000, emptyFactText, chartExt['ppt/charts/chart2.xml']),
        'ppt/charts/chart3.xml': xml =>   // слайд 2, справа: фирмы — факт, стоимость
            updFirmPie(xml, firmFact.map(v => ({ firma: v.firma, val: v.stoim })), 1e6, emptyFactText, chartExt['ppt/charts/chart3.xml']),
        'ppt/charts/chart4.xml': xml =>   // столбчатая «План / факт в тыс. н/ч»
            updBar(xml, cat16, [planT16, factT16], 4),
        'ppt/charts/chart5.xml': xml =>   // столбчатая «План / факт в млн руб.»
            updBar(xml, cat16, [planS16, factS16], 4),
        'ppt/charts/chart6.xml': xml =>   // слайд 3: «В работе Opex /Capex, млн руб.» (титул шаблона)
            updOcPie(xml, ocVrab, 'stoim', 1e6, 'Нет данных за ' + god),
        'ppt/charts/chart7.xml': xml =>   // слайд 3, слева: фирмы — в работе, трудоёмкость
            updFirmPie(xml, firmVrab.map(v => ({ firma: v.firma, val: v.trud })), 1000, emptyVrabText, chartExt['ppt/charts/chart7.xml']),
        'ppt/charts/chart8.xml': xml =>   // слайд 3, справа: фирмы — в работе, стоимость
            updFirmPie(xml, firmVrab.map(v => ({ firma: v.firma, val: v.stoim })), 1e6, emptyVrabText, chartExt['ppt/charts/chart8.xml']),
        'ppt/charts/chart9.xml': xml =>   // столбчатая «План / в работе в тыс. н/ч»
            updBar(xml, months12, [planT12, vrabT12], 0),
        'ppt/charts/chart10.xml': xml =>  // столбчатая «План / в работе в млн руб.»
            updBar(xml, months12, [planS12, vrabS12], 0),
        'ppt/charts/chart11.xml': ocYear(Y[2], 'Opex /Capex ' + Y[2].god + ', млн руб.'), // год god-1
        'ppt/charts/chart12.xml': ocYear(Y[1], 'Opex /Capex ' + Y[1].god + ', млн руб.'), // год god-2
        'ppt/charts/chart13.xml': ocYear(Y[0], 'Opex /Capex ' + Y[0].god + ', млн руб.')  // год god-3
    };

    for (const [part, fn] of Object.entries(chartFn)) {
        let xml = await read(part);
        xml = fn(xml);
        // книжка Excel — из ОБНОВЛЕННОГО xml (адреса — из <c:f> диаграммы)
        const { sheet, cells } = cellsFromChart(xml);
        // [ПОСТАВКА 013] все адреса диапазонов <c:f> диаграммы: ячейки
        // диапазона, не покрытые данными (хвост по фирмам), очищаются
        const rangeAddrs = new Set();
        for (const m of xml.matchAll(/<c:f>([^<]*)<\/c:f>/g)) {
            const ref = parseRef(m[1]);
            if (!ref) continue;
            for (let r = ref.r1; r <= ref.r2; r++)
                for (let c = ref.c1; c <= ref.c2; c++) rangeAddrs.add(colAddr(c) + r);
        }
        const rels = await read(part.replace('charts/', 'charts/_rels/') + '.rels');
        const emb = (rels.match(/Target="\.\.\/(embeddings\/[^"]+)"/) || [])[1];
        zip.file(part, xml);
        if (emb) {
            // [ПОСТАВКА 013] книга шаблона правится НА МЕСТЕ — только
            // значения ячеек листа; каркас книги остаётся побайтово равен
            // шаблону, поэтому Excel открывает её без восстановления и
            // «Изменить данные» работает (запасной путь — buildXlsxBuf)
            let patched = null;
            try {
                patched = await patchBookCells(
                    await zip.file('ppt/' + emb).async('nodebuffer'),
                    cells, rangeAddrs);
            } catch (e) {
                console.warn('[ПОСТАВКА 013] ' + emb + ': книга не пропатчена, ' +
                    'пересборка — ' + (e && e.message));
            }
            zip.file('ppt/' + emb, patched || await buildXlsxBuf(sheet, cells));
        }
    }

    // ---------- 2. ТЕКСТЫ СЛАЙДОВ ----------
    let s1 = await read('ppt/slides/slide1.xml');
    s1 = setParaText(s1, 'бюджетных показателей',
        'Выполнение бюджетных показателей ПТО в ' + god + ' году.');

    // слайд 2 — ФАКТ: заголовок с датой расчёта + показатели
    let s2 = await read('ppt/slides/slide2.xml');
    s2 = setParaText(s2, 'по аутсорсингу на',
        'Выполнение услуг по аутсорсингу на ' + naDate + ' год');
    // формат как на странице: 0 → «—»
    const kpi = (v, div, frac) =>
        !(Number(v) || 0) ? '—' : fmtNum((Number(v) || 0) / div, frac);
    const planT = kpi(t.planYear, 1000, 2);   // тыс. н/ч
    const factT = kpi(t.factYear, 1000, 2);
    const planS = kpi(s.planYear, 1e6, 3);    // млн руб
    const factS = kpi(s.factYear, 1e6, 3);
    // [ПОСТАВКА 011] строки ПЛАНА — целиком (rewritePlanPara): подпись
    // («Стоимость:»/«Трудоемкость:») — из шаблона, значение — реальное;
    // работает при любом разбиении на прогоны (на слайде 3 пользователь
    // перебил прогоны — прежний replaceRun перестал находить якорь)
    s2 = rewritePlanPara(s2, 'млн руб.', planS);
    s2 = rewriteLabeledPara(s2, 'факт', 'млн руб', factS, 'млн руб.');
    s2 = rewritePlanPara(s2, 'тыс. н/ч', planT);
    s2 = rewriteLabeledPara(s2, 'факт', 'тыс. н/ч', factT, 'тыс. н/ч');

    // слайд 3 — В РАБОТЕ: тот же план, «в работе» = остаток на дату расчёта
    let s3 = await read('ppt/slides/slide3.xml');
    s3 = setParaText(s3, 'В РАБОТЕ услуги',
        'В РАБОТЕ услуги по аутсорсингу на ' + naDate + ' год');
    const vS = kpi(s.vraboteRest, 1e6, 3);    // млн руб
    const vT = kpi(t.vraboteRest, 1000, 2);   // тыс. н/ч
    s3 = rewritePlanPara(s3, 'млн руб.', planS);
    s3 = rewriteLabeledPara(s3, 'в работе', 'млн руб', vS, 'млн руб.');
    s3 = rewritePlanPara(s3, 'тыс. н/ч', planT);
    s3 = rewriteLabeledPara(s3, 'в работе', 'тыс. н/ч', vT, 'тыс. н/ч');

    // слайд 4 — по годам god-3..god-1 (текущий год неполный — на слайде 2)
    const yRange = Y[0].god + '-' + Y[2].god;
    let s4 = await read('ppt/slides/slide4.xml');
    s4 = setParaText(s4, 'по годам',
        'Выполнение услуг по аутсорсингу по годам ' + yRange + ' года');

    zip.file('ppt/slides/slide1.xml', s1);
    zip.file('ppt/slides/slide2.xml', s2);
    zip.file('ppt/slides/slide3.xml', s3);
    zip.file('ppt/slides/slide4.xml', s4);

    // ---------- 3. СОХРАНЕНИЕ (новые части пакета НЕ добавляются) ----------
    if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    const fileName = 'Выполнение услуг по аутсорсингу на ' + dateStr +
        ' (' + pad(now.getHours()) + '-' + pad(now.getMinutes()) + ').pptx';
    const fullPath = path.join(OUTPUT_DIR, fileName);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);

    const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    fs.writeFileSync(fullPath, out);

    return {
        path: fullPath,
        relativePath: '/Экспорт/' + encodeURIComponent(fileName),
        fileName
    };
}

module.exports = { exportDashboardToPptx };
