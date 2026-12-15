// ============================================================
// app-plan.js ТОЧКА ВХОДА: СТРАНИЦА ПЛАНА ПРОИЗВОДСТВА
// ==== [ПОСТАВКА 019] =====================================================
//   1) Двойной клик по строке позиции плана открывает страницу
//      «Оснастка — характеристики деталей» (osnastka.html) с фильтрами
//      по № чертежа и наименованию выбранной детали (URL-параметры);
//   2) «Статус позиции» — селект: legacy-значение из БД, которого нет
//      в списке (в работе/выполнено/отмена), подставляется временным
//      option, чтобы не терялось молча при сохранении.
// ============================================================
import { createSimpleCrudApp } from './common/simple-crud-app.js';
import planConfig from './configs/plan.config.js';
import { state } from './common/state.js';
import { api, toast } from './common/utils.js';
// ✅ Кир→Лат: переключатель гомоглиф-поиска (общий хелпер)
import { isEnabled as hgEnabled, setEnabled as hgSetEnabled } from './common/homoglyph-helper.js';

// ✅ Маркер версии конфига импорта — виден в консоли DevTools при загрузке
// страницы. Если этой строки НЕТ — браузер исполняет старый app-plan.js
// (файл не заменён или закэширован — Ctrl+F5), и текст чертежа будет
// уходить на сервер без преобразования в ID
console.info('[app-plan] importConfig v3.1: lookupFields (чертёж->ID, цех->ID) активны');

export const Plan = createSimpleCrudApp(planConfig, {
    tableContainerId: 'planTable',
    formTitleId: 'planFormTitle',
    buttons: {
        add: 'btnPlanAdd',
        save: 'btnPlanSave',
        del: 'btnPlanDel',
        paste: 'btnPlanPaste',   // ✅ НОВАЯ кнопка — импорт из буфера (нужен HTML <button id="btnPlanPaste">)
    },
    // [ПОСТАВКА 019] Двойной клик по строке таблицы -> Оснастка с фильтрами
    // по выбранной детали (№ чертежа + наименование). Опция проходит цепочку
    // CrudModule.opts.tableOptions -> FilterableTable -> VirtualTable.onDblClick.
    tableOptions: {
        onDblClick: (row) => Plan.openOsnastkaForRow(row),
        // ✅ [ПОСТАВКА 234] ЦВЕТОВАЯ ПОДСВЕТКА строк таблицы «План
        // производства» по статусу позиции (stat_poz):
        //   «отмена»    — розовый         (.row-status-otmena)
        //   «выполнено» — светло-зелёный  (.row-status-vypolneno)
        //   «в работе»  — светло-жёлтый   (.row-status-vrabote)
        //   иначе — без подсветки. Класс назначает VirtualTable
        //   (opts.rowClassName), стили — в plan.html.
        rowClassName: (row) => {
            const s = String((row && row.stat_poz) || '').trim();
            if (s === 'отмена') return 'row-status-otmena';
            if (s === 'выполнено') return 'row-status-vypolneno';
            if (s === 'в работе') return 'row-status-vrabote';
            return '';
        },
    },
    // ✅ СИНТЕТИЧЕСКИЕ ОБРАБОТЧИКИ
    syntheticHandlers: {
        // 1. Изменился сам план -> перезагружаем таблицу плана
        'plan.list': () => Plan.load(),

        // 2. Изменилась оснастка -> перезагружаем таблицу (т.к. JOIN-поля изменились)
        //                      И перезагружаем комбобокс оснастки в форме
        'osnastka.list': () => {
            Plan.load();
            Plan._loadSelectOptions('pOsnastka');
        },

        // 3. Изменились цеха -> перезагружаем комбобокс цехов в форме
        // (таблицу перезагружать не обязательно, если цех не отображается в таблице,
        // но если есть JOIN по цеху - добавьте и Plan.load())
        'cex.list': async () => {
        await Plan._loadSelectOptions('pCexZatrat');   // дожидаемся новых option с dataset.peredel
        const cexSelect = document.getElementById('pCexZatrat');
        if (cexSelect) Plan.updatePeredelFromCex(cexSelect);  // аналогично клику по цеху
        },

        // 4. Изменились фирмы -> перезагружаем таблицу (JOIN firma_nazvanie)
        //                      И перезагружаем фильтр-селект фирм
        'firmy.list': () => {
            Plan.load();
            Plan._loadSelectOptions('fltFirma');
        }
    },

    hooks: {
        onInit: (module) => {
            // ✅ Кир→Лат: флажок нечёткого поиска (гомоглифы А=A, В=B, Е=E, Р=P…).
            // Состояние — в localStorage (homoglyphSearch); FilterableTable и
            // VirtualSelect сами подставляют hg=0, когда режим выключен.
            const hgChk = document.getElementById('fltHG');
            if (hgChk) {
                hgChk.checked = hgEnabled();
                hgChk.addEventListener('change', () => {
                    hgSetEnabled(hgChk.checked);
                    // ✅ applyFilters (НЕ load!): пересобирает фильтры из DOM
                    // (чтобы не потерять god/naimenovanie/...) и перезагружает
                    // и таблицу, и VirtualSelect с fixedParams в новом режиме
                    module.applyFilters();
                });
            }
            // Уникальная логика: автообновление информации при смене оснастки
            const osnSelect = document.getElementById('pOsnastka');
            if (osnSelect) {
                osnSelect.addEventListener('change', () => {
                    Plan.updateOsnastkaInfo(osnSelect.value);
                    module.updateButtonStates();
                });
            }
            // Уникальная логика: автозаполнение передела при смене цеха
            const cexSelect = document.getElementById('pCexZatrat');
            if (cexSelect) {
                cexSelect.addEventListener('change', () => {
                    Plan.updatePeredelFromCex(cexSelect);
                    module.updateButtonStates();
                });
            }
            // [ПОСТАВКА 019] Статус позиции — селект: при выборе пользователем
            // штатного состояния временный legacy-option («старое значение»)
            // удаляется сразу, а не при переключении строки
            const statSel = document.getElementById('pStatPoz');
            if (statSel) {
                statSel.addEventListener('change', () => {
                    const tmp = statSel.querySelector('option[data-legacy]');
                    if (tmp && statSel.value !== tmp.value) tmp.remove();
                });
            }
            // ✅ [ПОСТАВКА 235] Кнопка «📊 График» (btnEditGrafik): клик обрабатывает
            // ШТАТНЫЙ механизм CrudModule._bindExtraButtons (plan.config.js
            // extraButtons) — ЕДИНСТВЕННЫЙ обработчик. В поставке 234 здесь был
            // ВТОРОЙ (addEventListener) обработчик — открывались ДВЕ вкладки:
            // первая (штатная, ?editId=…) показывала ВЕСЬ график, потому что
            // график не знал про editId; теперь:
            //   • БЕЗ выбранной позиции плана (requiresSelection: false) открывается
            //     «График изготовления» со ВСЕМИ позициями года;
            //   • с выбранной позицией — ТОЛЬКО она (параметр editId, который
            //     app-grafik.js принимает как алиас соло-режима id_plana);
            //   • windowName 'grafikApp' + windowFeatures — ОДНО отдельное окно
            //     «как приложение» (повторный клик переиспользует то же окно).
            const btnGrafik = document.getElementById('btnEditGrafik');
            if (btnGrafik) btnGrafik.disabled = false;   // на случай кэшированного HTML
            // ✅ [ПОСТАВКА 233] Кнопка «🏆 КП» — РУЧНОЕ прикрепление лучших КП
            // по № чертежа (механизм вынесен из АВТО-режима при создании
            // позиции — поставка 201 — и из кнопки «Создать заказы по лучшим
            // КП» — 035/065). Пользователь сам определяет, когда использовать
            // существующее лучшее КП аналогичной детали, а когда запускать
            // процедуру получения НОВЫХ КП у фирм. Кнопка есть ТОЛЬКО здесь —
            // на странице «Формирование плана производства» (toolbar):
            //   • позициям плана БЕЗ КП прикрепляется то же лучшее КП, что у
            //     аналогичной детали (тот же № чертежа, reshenie = «лучшее
            //     предложение», не исключено, с фирмой; приоритет — КП того же
            //     года, затем более новое; мощность не проверяется — 065);
            //   • позиции с уже заданным КП и позиции «без КП по плану»
            //     (is_no_kp_plan = 1) не трогаются; снятые («отмена») — тоже;
            //   • без найденного лучшего КП позиция остаётся без КП;
            //   • объём — год из фильтра «Год» страницы (fltGod): обрабатываются
            //     позиции этого года (управляемость); пустой фильтр = все годы.
            const btnAttachKp = document.getElementById('btnAttachBestKp');
            if (btnAttachKp) {
                btnAttachKp.addEventListener('click', async () => {
                    const godEl = document.getElementById('fltGod');
                    const god = godEl ? String(godEl.value || '').trim() : '';
                    if (!confirm(`Прикрепить к позициям плана без КП${god ? ` за ${god} год` : ' (все годы)'} лучшие КП аналогичных деталей (по № чертежа)?\n\nПозиции с уже заданным КП и позиции «без КП по плану» не изменяются.`)) return;
                    try {
                        btnAttachKp.disabled = true;
                        const r = await api('POST', '/api/plan/attach-best-kp', { god });
                        if (r && r.error) {
                            toast('Ошибка: ' + r.error, 'error');
                            return;
                        }
                        const attached = r && r.attached ? r.attached : 0;
                        const notFound = (r && r.not_found) ? r.not_found.length : 0;
                        if (attached > 0) {
                            const det = (r.details || []).slice(0, 8)
                                .map(x => `• ${x.chertezh} — ${x.firma || 'фирма не указана'}`);
                            const more = (r.details || []).length > 8
                                ? `\n… и ещё ${r.details.length - 8}` : '';
                            toast(`Прикреплено КП: ${attached}\n${det.join('\n')}${more}` +
                                  (notFound ? `\nБез выбранного лучшего КП: ${notFound}` : ''),
                                  'success');
                        } else {
                            toast('Подходящих позиций без КП не найдено' +
                                  (notFound ? ` (позиций без выбранного лучшего КП: ${notFound})` : '') +
                                  ' — для новых КП запустите запросы на странице «Запросы на коммерческие предложения»',
                                  'info');
                        }
                        // ✅ таблица обновится и по WS-уведомлениям сервера,
                        // но load() гарантирует перерисовку и в соседних вкладках
                        Plan.load();
                    } catch (e) {
                        toast('Ошибка прикрепления КП: ' + (e && e.message ? e.message : e), 'error');
                    } finally {
                        btnAttachKp.disabled = false;
                    }
                });
            }
            // [ПОСТАВКА 051] Заказы ПТО — явные пары «№ + дата» (см. ZakPtoPairs):
            //   • кнопка «＋ Заказ» добавляет строку пары;
            //   • dirty пар — внешняя проверка (как для DualListBlock);
            //   • валидация пар до add()/save() — обёртки поверх методов модуля
            //     (hooks.registerLockAwareRecord и «горячие клавиши» вызывают
            //     module.save()/module.add() динамически — обёртка подхватится);
            //   • начальное состояние — одна пустая пара.
            const zakAddBtn = document.getElementById('btnZakPtoAdd');
            if (zakAddBtn) zakAddBtn.addEventListener('click', () => ZakPtoPairs.addPair());
            if (module.form) module.form.registerExternalDirtyCheck(() => ZakPtoPairs.isDirty());
            const origSave = module.save.bind(module);
            module.save = async function () { if (!ZakPtoPairs.validate()) return; return origSave(); };
            const origAdd = module.add.bind(module);
            module.add = async function () { if (!ZakPtoPairs.validate()) return; return origAdd(); };
            ZakPtoPairs.load('', '');
        },
        // [ПОСТАВКА 051] сериализация пар «№ + дата» в payload перед POST/PUT
        beforeSave: (payload) => Plan.zakPtoBeforeSave(payload),
        onSelect: (row, module) => {
            // [ПОСТАВКА 051] пары заказов ПТО из записи (zak_pto/data_zak —
            // строки через «;»; одна дата = на все заказы, старый формат)
            ZakPtoPairs.load(row.zak_pto, row.data_zak);
            Plan.updateOsnastkaInfo(row.id_osnastka);
            Plan.updatePeredelFromCex(document.getElementById('pCexZatrat'));
            // [ПОСТАВКА 019] Статус позиции — селект: legacy-значение из БД
            Plan.syncStatPozLegacy(row);

            // Отображение служебной информации для дочерних позиций
            const serviceInfo = document.getElementById('planServiceInfo');
            if (serviceInfo) {
                if (row.is_child_plan === 1) {
                    serviceInfo.style.display = 'block';
                    serviceInfo.innerHTML = `
                        <div style="padding: 8px; background: #fff3cd; border: 1px solid #ffc107; border-radius: 4px; margin-top: 6px; font-size: 11px;">
                            <b>ℹ️ Служебная информация:</b><br>
                            ${row.is_no_kp_plan === 1 ? '⚠️ <b>Позиция без КП</b> (остаток после распределения)<br>' : ''}
                            📎 Родитель: <code>${row.parent_plan_id || '—'}</code><br>
                            📝 Запрос: <code>${row.zapros_kp_id || '—'}</code><br>
                            🏷️ Группа: <b>${row.split_group || '—'}</b><br>
                            💡 Причина: ${row.split_reason || '—'}
                        </div>
                    `;
                } else {
                    serviceInfo.style.display = 'none';
                }
            }
        },
        onHeaderClick: (module) => {
            const serviceInfo = document.getElementById('planServiceInfo');
            if (serviceInfo) serviceInfo.style.display = 'none';
            Plan.updateOsnastkaInfo('');
            // [ПОСТАВКА 051] новая запись: одна пустая пара заказов ПТО
            ZakPtoPairs.clear();
            // [ПОСТАВКА 019] новая запись: убрать временный legacy-option статуса
            Plan.syncStatPozLegacy(null);
        }
    },

    // ============================================================
    // ИМПОРТ ИЗ БУФЕРА (clipboard-import.js v3.1)
    // ============================================================
    // БД plan: god, id_osnastka, plan_god_kolvo, cena_pto, stoim_zagot,
    //          cex_zatrat, peredel, zak_pto, data_zak, data_yes_zagot,
    //          plan_izgot, kol_fakt_got, stat_poz, n_nazv_osnovn_det_zakaza, primechanie
    //
    // Порядок колонок в Excel:
    //   Год * | Деталь (№ чертежа) * | План кол-во * | Цена ПТО | Стоимость заготовки |
    //   Цех затрат (№/название) | Передел | № заказа ПТО | Дата заказа |
    //   Дата обеспеч. заготовкой | План. срок изгот. | Кол-во факт. закрыто |
    //   Статус позиции | Наим. осн. детали | Примечание
    //
    // ✅ lookupFields — текст из Excel преобразуется в ID справочника:
    //      «А123БВ» или «210-01-4600 — Стойка» -> id_osnastka (по nomer_chertezha,
    //      чертёж UNIQUE, поэтому по названию детали НЕ ищем — исключаем путаницу);
    //      «03 — Заготовительный» / «Заготовительный» / «12» -> cex_zatrat
    //      + передел подтягивается из найденного цеха (autofill, как dataProps комбобокса).
    //
    // ✅ requiredFields: [] — клиентская проверка отключена. Как это работает:
    //      - ненайденная деталь (lookupFields.id_osnastka.required: true) — строка
    //        пропускается с понятной причиной (сервер всё равно вернул бы 400);
    //      - ненайденный цех — строка импортируется, cex_zatrat остаётся пустым;
    //      - пустое «План кол-во» -> numericFields превратит '' в 0 -> сервер
    //        вернёт 400 «Заполните обязательные поля…» (тост на каждую строку).
    //
    // ✅ ДУБЛИКАТЫ ДОПУСТИМЫ (одна и та же деталь повторяется в течение года):
    //      isDuplicate: () => false обязателен! Без него работает сравнение
    //      «по умолчанию по всем полям», и строки, совпавшие с существующими,
    //      молча пропускались бы как «дубликат».
    importConfig: {
        fields: [
            'god',                      // Год *
            'id_osnastka',              // Деталь (№ чертежа) *  -> ID оснастки
            'plan_god_kolvo',           // План кол-во *
            'cena_pto',                 // Цена ПТО
            'stoim_zagot',              // Стоимость заготовки
            'cex_zatrat',               // Цех затрат (№/название) -> ID цеха
            'peredel',                  // Передел (пусто -> подставится из цеха)
            'zak_pto',                  // № заказа ПТО
            'data_zak',                 // Дата заказа
            'data_yes_zagot',           // Дата обеспеч. заготовкой
            'plan_izgot',               // План. срок изгот.
            'kol_fakt_got',             // Кол-во факт. закрыто
            'stat_poz',                 // Статус позиции
            'n_nazv_osnovn_det_zakaza', // Наим. осн. детали
            'primechanie',              // Примечание
        ],
        requiredFields: [],             // ✅ ничего не блокируем на клиенте
        numericFields: ['plan_god_kolvo'],                          // «10 000» -> 10000, «1,5» -> 1.5
        dateFields: ['data_zak', 'data_yes_zagot', 'plan_izgot'],   // 01.02.2026 -> 2026-02-01
        columnHints: [
            'Год *',
            'Деталь (№ чертежа) *',
            'План кол-во *',
            'Цена ПТО',
            'Стоимость заготовки',
            'Цех затрат (№/название)',
            'Передел (пусто = из цеха)',
            '№ заказа ПТО',
            'Дата заказа',
            'Дата обеспеч. заготовкой',
            'План. срок изгот.',
            'Кол-во факт. закрыто',
            'Статус позиции',
            'Наим. осн. детали',
            'Примечание',
        ],

        // Текст -> ID справочника (новый штатный механизм clipboard-import v3.1)
        lookupFields: {
            id_osnastka: {
                url: '/api/osnastka',
                valueKey: 'id',
                matchFields: ['nomer_chertezha'],   // ищем по № чертежа (UNIQUE)
                displayFormat: (row) => `${row.nomer_chertezha} — ${row.naimenovanie}`,
                label: 'Деталь (оснастка)',
                required: true,   // не найдена -> строка пропускается с причиной
            },
            cex_zatrat: {
                url: '/api/cex',
                valueKey: 'id',
                matchFields: ['ceh', 'nazvanie'],
                displayFormat: (row) => `${row.ceh} — ${row.nazvanie}`,
                label: 'Цех затрат',
                required: false,  // не найден -> поле пустое, строка импортируется
                autofill: { peredel: 'peredel' },
            },
        },

        // Дубликаты допустимы: каждая строка создаёт НОВУЮ запись (POST)
        isDuplicate: () => false,
    },
});

// ============================================================
// УНИКАЛЬНЫЕ МЕТОДЫ ПЛАНА
// ============================================================

// [ПОСТАВКА 019] Двойной клик по строке позиции плана -> страница
// «Оснастка — характеристики деталей» с фильтрами по выбранной детали.
// № чертежа и наименование передаются URL-параметрами (nomer_chertezha /
// naimenovanie — те же имена, что принимает сервер /api/osnastka);
// app-osnastka.js подставляет их в фильтры fltNomer / fltNaim.
// Открытие в НОВОЙ вкладке — план и его фильтры остаются открытыми.
Plan.openOsnastkaForRow = function(row) {
    if (!row) return;
    const nomer = String(row.nomer_chertezha ?? '').trim();
    const naim  = String(row.osn_naimenovanie ?? '').trim();
    if (!nomer && !naim) {
        toast('Для этой позиции не указана деталь (№ чертежа) — открыть оснастку нельзя', 'warning');
        return;
    }
    const params = new URLSearchParams();
    if (nomer) params.set('nomer_chertezha', nomer);
    if (naim)  params.set('naimenovanie', naim);
    const url = `/pages/osnastka.html?${params.toString()}`;
    window.open(url, '_blank');
};

// [ПОСТАВКА 019] «Статус позиции» теперь селект (в работе / выполнено / отмена).
// Если в БД хранится значение, которого нет в списке (старые записи), оно
// подставляется ВРЕМЕННЫМ option «<значение> (старое значение)» — значение
// видно и не теряется молча при сохранении. Как только пользователь выбирает
// одно из трёх состояний, временный option удаляется.
// ВАЖНО: вызывается ПОСЛЕ fillFromRow, который уже снял dirty-снимок формы —
// поэтому снимок для stat_poz синхронизируется вручную (значение пришло из
// БД, а не от пользователя, и НЕ должно помечать форму изменённой).
Plan.syncStatPozLegacy = function(row) {
    const sel = document.getElementById('pStatPoz');
    if (!sel) return;
    const val = row ? String(row.stat_poz ?? '').trim() : '';
    const known = Array.from(sel.options).filter(o => !o.dataset.legacy).some(o => o.value === val);
    const tmp = sel.querySelector('option[data-legacy]');
    if (val && !known) {
        // значение из БД отсутствует в списке — временный option
        if (tmp) tmp.remove();
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = `${val} (старое значение)`;
        opt.dataset.legacy = '1';
        sel.appendChild(opt);
        sel.value = val;
        // синхронизация dirty-снимка: в fillFromRow el.value=val не применился
        // (option ещё не было), в снимок попал '' — исправляем на реальное
        // значение из БД, чтобы форма не считалась изменённой сразу после
        // выбора строки
        if (Plan.form && Plan.form._initialSnapshot && !Plan.form._isNewMode) {
            Plan.form._initialSnapshot.stat_poz = val;
        }
    } else if (tmp) {
        // значение штатное (или пустое) — временный option больше не нужен
        tmp.remove();
    }
};

// Счётчик запросов — защита от гонки при быстром переключении строк
// (ответ более раннего запроса не должен перезаписать более поздний)
let _osnInfoToken = 0;

Plan.updateOsnastkaInfo = function(osnId) {
    const infoNomer = document.getElementById('infoNomerChertezha');
    const infoNaim = document.getElementById('infoNaimenovanie');
    if (!infoNomer || !infoNaim) return;

    if (!osnId) {
        infoNomer.textContent = '—';
        infoNaim.textContent = '—';
    } else {
        // 1) Мгновенно: у VirtualSelect данные выбранной детали лежат
        //    в dataset внутреннего input (dataProps из plan.config.js).
        //    container.vs — обратная ссылка на экземпляр VirtualSelect
        const osnSelect = document.getElementById('pOsnastka');
        const vs = osnSelect?.vs;
        const ds = vs?.input?.dataset || {};
        // ✅ T96: быстрый путь — ТОЛЬКО если dataset гарантированно относится
        // к выбранной детали: ds_id (id из dataProps) совпадает с osnId.
        // Раньше сверялся только getValue(), но dataset заполняется
        // асинхронно (_loadValue), и при клике по другой строке плана
        // info-панель показывала данные ПРЕДЫДУЩЕЙ записи («затормаживание»).
        // Несовпадение -> корректный API-fallback ниже (защищён токеном).
        if (vs && vs.getValue() === osnId && String(ds.ds_id ?? '') === String(osnId) && ds.nomer_chertezha) {
            infoNomer.textContent = ds.nomer_chertezha;
            infoNaim.textContent = ds.osn_naimenovanie || '—';
        } else {
            // 2) Fallback: запрос к API (например, сразу после fillFromRow,
            //    когда display-текст VirtualSelect ещё загружается)
            const token = ++_osnInfoToken;
            api('GET', `/api/osnastka?id=${encodeURIComponent(osnId)}`)
                .then(rows => {
                    if (token !== _osnInfoToken) return;   // ответ устарел
                    const item = Array.isArray(rows) ? rows[0] : null;
                    infoNomer.textContent = item?.nomer_chertezha || '—';
                    infoNaim.textContent = item?.naimenovanie || '—';
                })
                .catch(() => {
                    if (token !== _osnInfoToken) return;
                    infoNomer.textContent = '—';
                    infoNaim.textContent = '—';
                });
        }
    }

    const currentRow = Plan.table?.data.find(r => r.id === Plan.table.selectedId);
    if (currentRow && currentRow.firma_nazvanie) {
        document.getElementById('infoFirma').textContent = currentRow.firma_nazvanie;
    } else {
        document.getElementById('infoFirma').textContent = 'Не определена';
    }
};

Plan.updatePeredelFromCex = function(cexSelect) {
    const peredelInput = document.getElementById('pPeredel');
  if (!cexSelect || !peredelInput) return;

  const selectedOption = cexSelect.options[cexSelect.selectedIndex];

  if (selectedOption && selectedOption.value) {
    // value = id цеха, peredel уже лежит в dataset (dataProps из конфига)
    peredelInput.value = selectedOption.dataset.peredel || '';
  } else {
    peredelInput.value = '';
  }

  // ✅ НОВОЕ: программное изменение value не вызывает событие 'input',
  // поэтому вручную пересчитываем dirty-state формы
  if (Plan.form) Plan.form.recalculate();
};

// ============================================================
// [ПОСТАВКА 051] ЗАКАЗЫ ПТО — ЯВНЫЕ ПАРЫ «№ ЗАКАЗА + ДАТА ЗАКАЗА»
// ============================================================
// Раньше «№ заказа ПТО» (pZakPTO) и «Дата заказа» (pDataZak) были двумя
// свободными полями формы: несколько заказов вводились через «;» в
// текстовом поле, а про даты интерфейс ничего не говорил — неявно.
// Теперь: список строк, ОДНА СТРОКА = ОДИН ЗАКАЗ (№ + дата создания),
// добавить — «＋ Заказ», удалить — «×». Номера без даты — допустимо
// (как раньше могла быть пустая дата).
//
// ФОРМАТ В БД СОХРАНЁН (основная логика работы с БД не меняется):
//   plan.zak_pto  = '№1;№2;№3'                      (как и было);
//   plan.data_zak = 'д1;д2;д3' — пары по заказам;
//                 = 'д'        — ОДНА дата на все заказы: прежний формат
//                                (в данных — одна дата на несколько заказов),
//                                при чтении показывается у всех пар,
//                                при сохранении схлопывается обратно, если
//                                у всех пар одна и та же дата;
//                 = 'д1;;д3'   — дата у 1-го и 3-го заказа, у 2-го пусто.
//
// СКРЫТЫЕ pZakPTO/pDataZak («мост» к crud): fillForm/buildPayload общего
// механизма работают по domId, поля в plan.config.js НЕ переименованы
// (skipDirty: true — их значения не участвуют в dirty-снимке). Значения
// в payload выставляются в hooks.beforeSave из пар; dirty пар — внешняя
// проверка ZakPtoPairs.isDirty (registerExternalDirtyCheck).
// ============================================================
const ZakPtoPairs = {
    pairs: [],                        // [{ num, date }] — текущие строки UI
    baseline: { z: '', d: '' },       // значения записи на момент выбора

    container() { return document.getElementById('zakPtoPairs'); },

    // Разбор значений записи в пары. Одна дата на все заказы (старый
    // формат) показывается у каждой пары; при сохранении симметрия
    // сохраняется (схлопывание в collect()).
    load(zakPto, dataZak) {
        const z = String(zakPto ?? '').trim();
        const d = String(dataZak ?? '').trim();
        this.baseline = { z, d };
        const nums = z === '' ? [] : z.split(';');
        const dates = d === '' ? [] : d.split(';');
        const pairs = nums.map((n, i) => ({
            num: n.trim(),
            date: dates.length === nums.length ? (dates[i] ?? '').trim()
                : (dates.length === 1 ? dates[0].trim() : (dates[i] ?? '').trim()),
        }));
        this.pairs = pairs.length ? pairs : [{ num: '', date: '' }];
        this.render();
    },

    // Новая запись / клик по заголовку таблицы: одна пустая пара
    clear() {
        this.baseline = { z: '', d: '' };
        this.pairs = [{ num: '', date: '' }];
        this.render();
    },

    addPair() {
        this.pairs.push({ num: '', date: '' });
        this.render();
    },

    removePair(i) {
        this.pairs.splice(i, 1);
        if (!this.pairs.length) this.pairs.push({ num: '', date: '' });
        this.render();
    },

    render() {
        const cont = this.container();
        if (!cont) return;
        cont.innerHTML = '';
        this.pairs.forEach((p, i) => {
            const row = document.createElement('div');
            row.className = 'zak-pair';
            const num = document.createElement('input');
            num.type = 'text';
            num.className = 'zak-num';
            num.placeholder = '№ заказа';
            num.title = '№ заказа ПТО (несколько заказов — отдельными строками)';
            num.value = p.num;
            num.maxLength = 40;
            const date = document.createElement('input');
            date.type = 'date';
            date.className = 'zak-date';
            date.title = 'Дата создания (заказа)';
            date.value = p.date;
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'zak-del';
            del.textContent = '×';
            del.title = 'Удалить этот заказ';
            num.addEventListener('input', () => { this.pairs[i].num = num.value; this.onChange(row, num, date); });
            date.addEventListener('input', () => { this.pairs[i].date = date.value; this.onChange(row, num, date); });
            del.addEventListener('click', () => this.removePair(i));
            row.append(num, date, del);
            this.markErr(row, num, date);
            cont.appendChild(row);
        });
    },

    onChange(row, num, date) {
        this.markErr(row, num, date);
        // программное изменение UI не триггерит 'input' полей формы —
        // пересчитываем dirty вручную (идиома updatePeredelFromCex)
        if (Plan.form) Plan.form.recalculate();
    },

    // Подсветка пары: дата есть, № заказа не указан
    markErr(row, num, date) {
        row.classList.toggle('zak-err', String(date.value).trim() !== '' && String(num.value).trim() === '');
    },

    // Сбор пар в значения для БД. showErrors=true — предупреждение и
    // null при ошибке (вызывается перед сохранением); null при сборе в
    // isDirty означает «пары изменены и не валидны» → форма грязная.
    collect(showErrors) {
        const list = this.pairs
            .map(p => ({ num: String(p.num).trim(), date: String(p.date).trim() }))
            .filter(p => p.num !== '' || p.date !== '');
        if (showErrors) {
            for (let i = 0; i < list.length; i++) {
                if (list[i].num === '') {
                    toast(`Заказы ПТО: строка ${i + 1} — указана дата, но не заполнен № заказа`, 'warning');
                    return null;
                }
            }
        }
        const nums = list.map(p => p.num);
        const dates = list.map(p => p.date);
        const filled = dates.filter(x => x !== '');
        let dataZak = '';
        if (filled.length > 0) {
            // одна и та же дата у ВСЕХ заказов (и у всех заполнена) —
            // прежний формат «одна дата на заказы»; иначе — пары через «;»
            const same = filled.length === dates.length && new Set(filled).size === 1;
            dataZak = same ? filled[0] : dates.join(';');
        }
        return { zak_pto: nums.join(';'), data_zak: dataZak };
    },

    // Внешняя проверка dirty (registerExternalDirtyCheck): пары отличаются
    // от значений записи (или не валидны) → форма изменена
    isDirty() {
        const c = this.collect(false);
        if (!c) return true;
        return c.zak_pto !== this.baseline.z || c.data_zak !== this.baseline.d;
    },

    // Валидация перед сохранением (обёртки Plan.save/Plan.add)
    validate() {
        return this.collect(true) !== null;
    },
};

// [ПОСТАВКА 051] Сериализация пар в payload перед POST/PUT (add/save
// общего crud-механизма вызывают hooks.beforeSave ПОСЛЕ buildPayload —
// значения скрытых «мостов» pZakPTO/pDataZak перезаписываются здесь)
Plan.zakPtoBeforeSave = function(payload) {
    const c = ZakPtoPairs.collect(true);
    if (!c) return payload;   // невалидно: не должно случиться (обёртки save/add блокируют раньше)
    payload.zak_pto = c.zak_pto;
    payload.data_zak = c.data_zak;
    const hz = document.getElementById('pZakPTO');
    const hd = document.getElementById('pDataZak');
    if (hz) hz.value = c.zak_pto;
    if (hd) hd.value = c.data_zak;
    return payload;
};
