// ============================================================
// js/modules/otk.js
// ✅ T57: СТРАНИЦА «ПРИЕМКА ОТК» — регистрация брака и передача технологу
// Паттерн: главная таблица «Браки» (клик по заголовку — добавление,
// клик по строке — правка), фильтры перезагружают все таблицы,
// клик по заголовку главной таблицы сбрасывает состояния (вкл. фильтры).
// ==== [ПОСТАВКА 031] кнопка «🗑 Удалить»: удаление выбранного брака
// со всеми связанными записями (решение технолога, замеры, файлы,
// история, заявка на перевозку брака) + пересчёт количеств партии
// ==== [ПОСТАВКА 032] текст подтверждения удаления: если удалён
// последний брак позиции — маркер приёмки data_otk очищается и
// партия возвращается в очередь ОТК на повторную приёмку
// ==== [ПОСТАВКА 046] вкладки «Карта замеров» и «Файлы» ОБЪЕДИНЕНЫ
// в одну «Карты замеров и файлы»: к браку прикрепляются ОТСКОНИРОВАННЫЕ
// карты замеров — номер замера + дата + скан-файл + тип (поштучная /
// групповая); в скане уже всё указано, ввод конкретных размеров уходит.
// Карты хранятся в zamery_karty, сканы — /api/karty/:id/file. Технолог
// даёт решение (brak/godnoe) и заключение по КАЖДОЙ карте — см. страницу
// «Работа с браком»; количество брака пересчитывается по типу карты
// (групповая — вся партия, поштучная — kolvo_sht шт). Замеры старого
// формата (otk_zamery) показываются read-only для ранее созданных браков.
// ==== ✅ [ПОСТАВКА 063] «📤 Передать технологу» ОТПРАВЛЯЕТ ПИСЬМО
// технологу (как «Отправить запрос выделенным контрагентам» на странице
// «Запросы контрагентам»): ПЕРЕД отправкой — предпросмотр письма в
// модальном окне (механизм T100: buildEmailPreviewHtml + showExcelPreview,
// текст письма правится, правки уходят в письмо). Адрес емайл технолога
// МОЖНО СМЕНИТЬ (поле «Емайл технолога», подсказки — справочник «Технологи»,
// последний адрес запоминается в localStorage), чекбокс «Отправка без
// дублирования на емайл» — письмо ТОЛЬКО технологу, без копии на
// дополнительные адреса (Чесноков И.И., Тюрин А.). Вложения письма —
// файлы брака и сканы карт замеров. POST /api/braki/:id/peredat-preview
// строит письмо тем же конструктором, что и реальная отправка
// (POST_PEREDAT), см. brakiRoutes.js [ПОСТАВКА 063].
// ==== ✅ [ПОСТАВКА 064] ТЕХНОЛОГ ПО УМОЛЧАНИЮ (по заданию заказчика):
// при выборе позиции из таблицы «Браки» (или партии из очереди) в селект
// «Технолог (емайл)» автоматически подставляется технолог ЗАПРОСА КП, к
// которому относится деталь брака (kp.id_plana -> plan -> osnastka ->
// kp.id_zaprosa_kp -> zapros_kp.id_tehnologa -> tech) — как на странице
// «Запросы на коммерческие предложения» (<select id="zTech">), где этот
// технолог был назначен; в старом VBA-варианте (архив 180) письмо по
// умолчанию шлалось именно ему. Поле заменено с input на SELECT
// (аналог zTech: option «ФИО (емайл)» из /api/tech). Эндпоинт
// GET /api/braki/:id/teh-default (brakiRoutes.js, :id — id_braka или
// id_gp партии из очереди), последний запрос на деталь по data_form.
// ============================================================
import { api, toast } from '../common/utils.js';
import { state } from '../common/state.js';
import { FilterableTable } from '../common/filterable-table.js';
import { VirtualTable } from '../common/virtual-table.js';
import { enableTabs } from '../common/ui/tabs.js';
import { isLocked } from '../common/websocket.js';
import { showExcelPreview, buildEmailPreviewHtml } from '../common/excel-preview.js';   // ✅ [ПОСТАВКА 063] предпросмотр письма технологу

const WF_LABEL = {
    vyavlen: 'Выявлен',
    peredan_tehnologu: 'Передан технологу',
    reshenie_prinyato: 'Решение принято',
    zakryt: 'Закрыт'
};
const WF_COLOR = {
    vyavlen: '#f9a825',
    peredan_tehnologu: '#64b5f6',
    reshenie_prinyato: '#81c784',
    zakryt: '#bdbdbd'
};
const TIP_LABEL = {
    spisat_okonchatelno: 'Списать окончательно',
    otpravit_podryadchiku: 'Отправить подрядчику',
    peredelat_v_pto: 'Переделать в ПТО',
    dopustit_kak_godnoe: 'Допустить как годное'
};
const RS_LABEL = { aktivno: 'Активно', otmeneno: 'Отменено', ispolneno: 'Исполнено' };

const val = (id) => document.getElementById(id)?.value || '';
const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };

export const Otk = {

    _selectedId: null,      // id_braka выбранного брака (null = режим добавления)
    _selectedBrak: null,    // полная карточка с сервера
    _karty: [],             // [ПОСТАВКА 046] карты замеров выбранного брака
    _kartaEditId: null,     // id редактируемой карты (null = новая)
    _queueData: [],         // текущая очередь ОТК
    _queueRow: null,        // [ПОСТАВКА 030] выбранная строка очереди (для «Принять без брака»)
    _currentUserName: '',

    async init() {
        // --- Текущий пользователь (контролёр) ---
        try {
            const u = JSON.parse(localStorage.getItem('auth_user') || '{}');
            Otk._currentUserName = u.fio || u.login || '';
        } catch (e) { /* пусто */ }
        set('brakKontroler', Otk._currentUserName);

        // ✅ [ПОСТАВКА 064]: селект «Технолог (емайл)» — аналогично zTech
        // на странице «Запросы на коммерческие предложения» (справочник
        // tech, option = «ФИО (емайл)»); последний выбранный технолог и
        // чекбокс «без дублирования» восстанавливаются из localStorage —
        // по умолчанию селект ПЕРЕОПРЕДЕЛЯЕТСЯ технологом запроса КП
        // выбранной детали (_applyTehDefault)
        try {
            const tehs = await api('GET', '/api/tech');
            const sel = document.getElementById('brakEmailTeh');
            if (sel && Array.isArray(tehs)) {
                sel.innerHTML = '<option value="">— выберите технолога —</option>';
                tehs.filter(t => t && t.email).forEach(t => {
                    const opt = document.createElement('option');
                    opt.value = t.email;
                    opt.textContent = `${t.fio} (${t.email})`;
                    sel.appendChild(opt);
                });
                const lastEmail = localStorage.getItem('otk_teh_email');
                if (lastEmail && [...sel.options].some(o => o.value === lastEmail)) {
                    sel.value = lastEmail;
                }
            }
        } catch (e) { /* справочник недоступен — технолог выбирается позже */ }
        try {
            const lastNoDup = localStorage.getItem('otk_teh_nodup');
            const noDupEl = document.getElementById('brakNoDup');
            if (noDupEl && lastNoDup === '1') noDupEl.checked = true;
        } catch (e) { /* приватный режим — не критично */ }

        // --- Главная таблица «БРАКИ» (серверная фильтрация) ---
        state.tables.braki = new FilterableTable(
            document.getElementById('brakiTable'),
            [
                { key: 'data_zamera', label: 'Дата замера', width: '100px' },
                { key: 'firma_nazvanie', label: 'Фирма', width: '150px' },
                { key: 'nomer_chertezha', label: '№ чертежа', width: '110px' },
                { key: 'zabrakovano_sht', label: 'Брак, шт', width: '70px',
                  formatter: (v) => ({ text: v ?? '', style: { textAlign: 'right' } }) },
                { key: 'kontroler_fio', label: 'Контролёр', width: '150px' },
                { key: 'status_workflow', label: 'Статус', width: '160px',
                  formatter: (v) => ({
                      text: WF_LABEL[v] || v || '',
                      style: { backgroundColor: WF_COLOR[v] || '#eee', fontWeight: '600', textAlign: 'center', color: '#000' }
                  }) },
                { key: 'tip_resheniya', label: 'Решение', width: '150px',
                  formatter: (v) => ({ text: v ? TIP_LABEL[v] : '' }) }
            ],
            {
                idKey: 'id_braka',
                apiUrl: '/api/braki',
                filterFields: {
                    fltFirma:   { dbField: 'firma',    type: 'text' },
                    fltStatus:  { dbField: 'status',   type: 'text' },
                    fltDataOt:  { dbField: 'data_ot',  type: 'text' },
                    fltDataDo:  { dbField: 'data_do',  type: 'text' },
                    fltChertezh:{ dbField: 'chertezh', type: 'text' }
                },
                onSelect: (r) => Otk.onSelect(r),
                onHeaderClick: () => Otk.onHeaderClick()
            }
        );

        // --- Очередь ОТК (нижняя таблица, ручная загрузка) ---
        state.tables.otkQueue = new VirtualTable(
            document.getElementById('queueTable'),
            [
                { key: 'pribytie_data', label: 'Дата приб.', width: '95px' },
                { key: 'firma_nazvanie', label: 'Фирма', width: '150px' },
                { key: 'nomer_chertezha', label: '№ чертежа', width: '110px' },
                { key: 'osn_naimenovanie', label: 'Наименование', width: '170px' },
                { key: 'nomer_reisa', label: '№ рейса', width: '90px' },
                { key: 'kolvo_no_br', label: 'Годных', width: '70px',
                  formatter: (v) => ({ text: v ?? '', style: { textAlign: 'right' } }) },
                { key: 'kolvo_yes_br', label: 'С браком', width: '70px',
                  formatter: (v) => ({ text: v ?? '', style: { textAlign: 'right' } }) },
                { key: 'data_otk', label: 'Дата ОТК', width: '90px' },
                { key: '_otk_status', label: 'Статус ОТК', width: '120px',
                  formatter: (v, row) => row.data_otk
                      ? { text: 'Принято', style: { backgroundColor: '#81c784', fontWeight: '600', textAlign: 'center', color: '#000' } }
                      : { text: 'Ждёт ОТК', style: { backgroundColor: '#f9a825', fontWeight: '600', textAlign: 'center', color: '#000' } } }
            ],
            {
                idKey: 'id',
                onSelect: (r) => Otk.onQueueSelect(r),
                onHeaderClick: () => {
                    // [ПОСТАВКА 030] сброс выбора очереди — кнопка «Принять без брака» гаснет
                    Otk._queueRow = null;
                    Otk.updatePrinyatBtn();
                }
            }
        );

        // --- Справочник фирм в фильтр ---
        const firmy = await api('GET', '/api/firmy');
        const selFirma = document.getElementById('fltFirma');
        (firmy || []).forEach(f => {
            const o = document.createElement('option');
            o.value = f.id_firmy || f.id || '';
            o.textContent = f.naimenovanie || f.nazvanie || f.id_firmy || '';
            selFirma.appendChild(o);
        });

        // --- Фильтры: любое изменение перезагружает ВСЕ таблицы ---
        ['fltFirma', 'fltStatus', 'fltDataOt', 'fltDataDo', 'fltChertezh'].forEach(id => {
            document.getElementById(id).addEventListener('change', () => Otk.applyFilters());
        });
        document.getElementById('chkOnlyWaiting').addEventListener('change', () => Otk.applyFilters());

        // --- Партия: селект + пересчёт отклонения ---
        document.getElementById('brakGp').addEventListener('change', () => {
            const row = Otk._queueData.find(x => x.id === val('brakGp'));
            Otk._updateGpInfo(row);
            if (val('brakGp')) enableTabs(true);   // партия выбрана — вкладки открыты (карты после сохранения)
            Otk.updateButtons();
        });

        // --- [ПОСТАВКА 046] Карты замеров ---
        document.getElementById('zmTip').addEventListener('change', () => {
            const grupp = val('zmTip') === 'gruppovaya';
            document.getElementById('lblZmKolvo').style.display = grupp ? 'none' : '';
        });
        document.getElementById('btnKartaAdd').addEventListener('click', () => Otk.kartaApply());
        document.getElementById('btnKartaDel').addEventListener('click', () => Otk.kartaDelete());

        // --- Файлы ---
        document.getElementById('brakFileInput').addEventListener('change', () => {
            document.getElementById('btnFileAdd').disabled =
                !Otk._selectedId || !document.getElementById('brakFileInput').files.length;
        });
        document.getElementById('btnFileAdd').addEventListener('click', () => Otk.uploadFiles());

        // --- Кнопки действий ---
        document.getElementById('btnBSave').addEventListener('click', () => Otk.save());
        document.getElementById('btnPeredat').addEventListener('click', () => Otk.peredat());
        // [ПОСТАВКА 031] удаление выбранного брака со всеми связанными записями
        document.getElementById('btnBDel').addEventListener('click', () => Otk.del());
        // [ПОСТАВКА 030] приёмка без брака
        document.getElementById('btnPrinyat').addEventListener('click', () => Otk.prinyatBezBraka());
    },

    // ========================================================================
    // ЗАГРУЗКИ (любое изменение фильтров перезагружает обе таблицы)
    // ========================================================================
    async loadBraki() {
        await state.tables.braki.loadImmediate({
            fltFirma:    val('fltFirma'),
            fltStatus:   val('fltStatus'),
            fltDataOt:   val('fltDataOt'),
            fltDataDo:   val('fltDataDo'),
            fltChertezh: val('fltChertezh')
        });
    },

    async loadQueue() {
        const q = new URLSearchParams();
        if (val('fltFirma')) q.append('firma', val('fltFirma'));
        if (val('fltChertezh')) q.append('chertezh', val('fltChertezh'));
        if (document.getElementById('chkOnlyWaiting').checked) q.append('only_waiting', '1');
        const rows = await api('GET', `/api/otk-queue?${q.toString()}`);
        Otk._queueData = Array.isArray(rows) ? rows : [];
        state.tables.otkQueue.setData(Otk._queueData);
        Otk._fillGpSelect();
        // [ПОСТАВКА 030] выбранная партия могла уйти из очереди (принята другим пользователем)
        if (Otk._queueRow && !Otk._queueData.find(x => x.id === Otk._queueRow.id)) {
            Otk._queueRow = null;
        }
        Otk.updatePrinyatBtn();
    },

    async applyFilters() {
        state.tables.braki.applyFilters({
            fltFirma:    val('fltFirma'),
            fltStatus:   val('fltStatus'),
            fltDataOt:   val('fltDataOt'),
            fltDataDo:   val('fltDataDo'),
            fltChertezh: val('fltChertezh')
        });
        await Otk.loadQueue();
    },

    async loadAll() {
        await Otk.loadBraki();
        await Otk.loadQueue();
    },

    // ========================================================================
    // РЕЖИМЫ: заголовок главной таблицы = добавление (сброс всего вкл. фильтры)
    // ========================================================================
    async onHeaderClick() {
        Otk._selectedId = null;
        Otk._selectedBrak = null;
        Otk._karty = [];
        Otk._kartaEditId = null;
        Otk._renderKarty();

        // ✅ T106: клик по заголовку сбрасывает ВСЕ состояния, включая фильтры
        set('fltFirma', ''); set('fltStatus', '');
        set('fltDataOt', ''); set('fltDataDo', ''); set('fltChertezh', '');
        document.getElementById('chkOnlyWaiting').checked = true;

        Otk.clearForm();
        enableTabs(false);
        Otk._queueRow = null;      // [ПОСТАВКА 030] режим добавления — приёмка без брака доступна
        Otk.updatePrinyatBtn();
        await Otk.applyFilters();
        Otk.updateButtons();
    },

    // Клик по строке главной таблицы = режим редактирования
    async onSelect(row) {
        if (!row || !row.id_braka) return;
        Otk._selectedId = row.id_braka;
        await Otk._loadCard(row.id_braka);
        // ✅ [ПОСТАВКА 064]: технолог по умолчанию — из запроса КП детали брака
        Otk._applyTehDefault(row.id_braka);
        enableTabs(true);
        Otk.updateButtons();
    },

    // ========================================================================
    // ✅ [ПОСТАВКА 064] ТЕХНОЛОГ ПО УМОЛЧАНИЮ для письма при передаче брака:
    // деталь (osnastka) партии брака -> запрос КП, в котором она
    // запрашивалась (kp.id_plana -> zapros_kp), -> технолог, назначенный на
    // странице «Запросы на коммерческие предложения» (zapros_kp.id_tehnologa
    // -> tech.fio/email) — как в старом VBA-варианте: письмо по умолчанию
    // шлём ИМЕННО ЕМУ. При нескольких запросах на деталь берётся последний.
    // key — id_braka выбранного брака или id_gp партии из очереди (новый
    // брак ещё не сохранён). Селект аналогичен zTech; найденный технолог
    // подставляется, если его email есть в списке; не найден — селект
    // остаётся как был (можно сменить вручную).
    // ========================================================================
    async _applyTehDefault(key) {
        if (!key) return;
        try {
            const r = await api('GET', `/api/braki/${key}/teh-default`);
            const teh = r && r.teh;
            if (!teh || !teh.email) return;
            const sel = document.getElementById('brakEmailTeh');
            if (sel && [...sel.options].some(o => o.value === teh.email)) {
                sel.value = teh.email;
            }
        } catch (e) { /* данных о технологе запроса нет — выбор вручную */ }
    },

    async _loadCard(id) {
        const card = await api('GET', `/api/braki/${id}`);
        if (card.error || !card.brak) {
            toast('❌ ' + (card.error || 'Брак не найден'), 'error');
            return;
        }
        Otk._selectedBrak = card;
        const b = card.brak;

        // Партия — заблокирована при редактировании
        const gpSel = document.getElementById('brakGp');
        gpSel.disabled = true;
        if (![...gpSel.options].some(o => o.value === b.id_gp)) {
            const o = document.createElement('option');
            o.value = b.id_gp;
            o.textContent = `${b.nomer_chertezha || '?'} · ${b.firma_nazvanie || ''}`;
            gpSel.appendChild(o);
        }
        gpSel.value = b.id_gp;
        Otk._updateGpInfo(Otk._queueData.find(x => x.id === b.id_gp) || b);

        set('brakZab', b.zabrakovano_sht ?? '');
        set('brakDataZamera', b.data_zamera || '');
        set('brakKontroler', b.kontroler_fio || Otk._currentUserName);
        set('brakStatus', WF_LABEL[b.status_workflow] || b.status_workflow || '');
        set('brakKomment', b.kommentariy_kontrolera || '');
        document.getElementById('brakFormTitle').textContent =
            `Брак ${b.id_braka} (${b.nomer_chertezha || '?'})`;

        // [ПОСТАВКА 046] Карты замеров из карточки (отсканированные) +
        // замеры старого формата — read-only для ранее созданных браков
        Otk._karty = (card.karty || []).map(k => ({
            id: k.id, nomer_zamera: k.nomer_zamera, data_zamera: k.data_zamera,
            tip_karty: k.tip_karty, kolvo_sht: k.kolvo_sht,
            file_name: k.file_name, rezultat: k.rezultat,
            zakluchenie: k.zakluchenie, data_resheniya: k.data_resheniya
        }));
        Otk._kartaEditId = null;
        Otk._renderKarty();
        Otk._renderOldZamery(card.zamery || []);
        Otk._clearKartaForm();

        Otk._renderFiles(card.files || [], b.status_workflow === 'vyavlen');
        Otk._fillReshenie(card.resheniya || []);
        Otk._fillHistory(card.history || []);
    },

    // Клик по строке очереди — подстановка партии в форму нового брака
    async onQueueSelect(row) {
        if (!row || !row.id) return;
        Otk._queueRow = row;                 // [ПОСТАВКА 030] партия для «Принять без брака»
        Otk.updatePrinyatBtn();
        if (Otk._selectedId) {
            toast('Партия выбирается только при регистрации нового брака (клик по заголовку таблицы «Браки»)', 'warning');
            return;
        }
        const sel = document.getElementById('brakGp');
        if (![...sel.options].some(o => o.value === row.id)) {
            const o = document.createElement('option');
            o.value = row.id;
            o.textContent = `${row.nomer_chertezha || '?'} · ${row.firma_nazvanie || ''}`;
            sel.appendChild(o);
        }
        sel.value = row.id;
        Otk._updateGpInfo(row);
        // ✅ [ПОСТАВКА 064]: технолог по умолчанию — из запроса КП детали партии
        Otk._applyTehDefault(row.id);
        enableTabs(true);   // ✅ замеры вводятся ДО сохранения брака
        Otk.updateButtons();
    },

    // ========================================================================
    // ФОРМА
    // ========================================================================
    clearForm() {
        document.getElementById('brakGp').disabled = false;
        set('brakGp', '');
        document.getElementById('brakGpInfo').textContent = '';
        set('brakZab', '');
        set('brakDataZamera', '');
        set('brakKontroler', Otk._currentUserName);
        set('brakStatus', '');
        set('brakKomment', '');
        document.getElementById('brakFormTitle').textContent = 'Брак — новая запись';
        Otk._karty = [];
        Otk._kartaEditId = null;
        Otk._renderKarty();
        Otk._renderOldZamery([]);
        Otk._clearKartaForm();
        Otk._renderFiles([], false);
        Otk._fillReshenie([]);
        Otk._fillHistory([]);
    },

    _fillGpSelect() {
        const sel = document.getElementById('brakGp');
        const cur = sel.value;
        sel.innerHTML = '<option value="">— выберите из очереди внизу —</option>';
        Otk._queueData.forEach(r => {
            const o = document.createElement('option');
            o.value = r.id;
            o.textContent = `${r.nomer_chertezha || '?'} · ${r.firma_nazvanie || ''} · приб. ${r.pribytie_data || '?'}`;
            sel.appendChild(o);
        });
        if (cur && [...sel.options].some(o => o.value === cur)) sel.value = cur;
        if (Otk._selectedId) sel.disabled = true;
    },

    _updateGpInfo(row) {
        const el = document.getElementById('brakGpInfo');
        if (!row) { el.textContent = ''; return; }
        const lines = [
            `Прибытие: ${row.pribytie_data || '?'}${row.nomer_reisa ? ' · Рейс: ' + row.nomer_reisa : ''}`,
            `Годных: ${row.kolvo_no_br ?? 0} · С браком: ${row.kolvo_yes_br ?? 0}`
        ];
        if (row.data_otk) lines.push(`ОТК: ${row.data_otk} (партия принята)`);
        else lines.push('Ждёт ОТК');
        el.textContent = lines.join('\n');
    },

    updateButtons() {
        const bSave = document.getElementById('btnBSave');
        const bPer = document.getElementById('btnPeredat');
        const bDel = document.getElementById('btnBDel');   // [ПОСТАВКА 031]
        if (!Otk._selectedId) {
            bSave.disabled = false;   // добавление — валидация при клике
            bPer.disabled = true;
            bDel.disabled = true;     // [ПОСТАВКА 031]
            return;
        }
        const locked = isLocked('braki', Otk._selectedId);
        const st = Otk._selectedBrak?.brak?.status_workflow;
        const editable = st === 'vyavlen';
        bSave.disabled = !editable || locked;
        bPer.disabled = !editable || locked;
        // [ПОСТАВКА 031] удалять можно брак в любом статусе (кроме чужой блокировки)
        bDel.disabled = locked;
    },

    // ========================================================================
    // [ПОСТАВКА 030] ПРИЁМКА БЕЗ БРАКА: контролёры сами проверили партию и
    // брака не нашли — технолог не нужен; партия помечается принятой
    // (data_otk) и деталь идёт дальше по маршруту
    // ========================================================================
    updatePrinyatBtn() {
        const btn = document.getElementById('btnPrinyat');
        if (!btn) return;
        // доступна только в режиме добавления, по партии из очереди,
        // ещё не принятой ОТК
        const ok = !Otk._selectedId && Otk._queueRow && !Otk._queueRow.data_otk;
        btn.disabled = !ok;
    },

    async prinyatBezBraka() {
        const row = Otk._queueRow;
        if (!row || !row.id || Otk._selectedId) return;
        if (row.data_otk) { toast('Партия уже принята ОТК', 'warning'); return; }
        if (!confirm(`Принять партию БЕЗ БРАКА?\n\n${row.nomer_chertezha || '?'} · ${row.firma_nazvanie || ''}\nГодных: ${row.kolvo_no_br ?? 0} шт\n\nКонтролёры сами проверили партию, брака нет — технолог не нужен, деталь идёт дальше по маршруту.`)) return;
        const r = await api('POST', `/api/otk-queue/${encodeURIComponent(row.id)}/prinyat`, {});
        if (r.error) { toast('❌ ' + r.error, 'error'); return; }
        toast('Партия принята без брака — деталь идёт дальше по маршруту');
        Otk._queueRow = null;
        state.tables.otkQueue.clearSelection();
        await Otk.loadQueue();
    },

    _collectPayload() {
        const p = {
            id_gp: val('brakGp'),
            zabrakovano_sht: Number(val('brakZab')),
            data_zamera: val('brakDataZamera'),
            kommentariy_kontrolera: val('brakKomment'),
            zamery: []   // [ПОСТАВКА 046] размеры больше не вводятся — всё в сканах карт замеров
        };
        if (!p.id_gp) { toast('Выберите грузовую позицию (партию) из очереди', 'warning'); return null; }
        if (!p.zabrakovano_sht || p.zabrakovano_sht <= 0) { toast('Укажите количество забракованных штук (предварительно; после решений технолога по картам оно пересчитается)', 'warning'); return null; }
        if (!p.data_zamera) { toast('Укажите дату замера', 'warning'); return null; }
        return p;
    },

    async save() {
        const payload = Otk._collectPayload();
        if (!payload) return;

        if (Otk._selectedId) {
            const r = await api('PUT', `/api/braki/${Otk._selectedId}`, payload);
            if (r.error) { toast('❌ ' + r.error, 'error'); return; }
            toast('Брак обновлён');
        } else {
            const r = await api('POST', '/api/braki', payload);
            if (r.error) { toast('❌ ' + r.error, 'error'); return; }
            toast('Брак зарегистрирован');
            Otk._selectedId = r.id;
        }

        state.tables.otkQueue.clearSelection();  // партия принята — покидает очередь, сброс без служебного тоста
        await Otk.loadBraki();
        await Otk.loadQueue();
        state.tables.braki.selectById(Otk._selectedId);
        const row = state.tables.braki.data.find(x => x.id_braka === Otk._selectedId);
        if (row) await Otk.onSelect(row);
    },

    // ========================================================================
    // ✅ [ПОСТАВКА 063] «📤 Передать технологу» — с ПРЕДПРОСМОТРОМ ПИСЬМА.
    // ✅ [ПОСТАВКА 064] адрес письма — селект «Технолог (емайл)» (аналог
    // zTech): по умолчанию подставляется технолог ЗАПРОСА КП детали брака
    // (_applyTehDefault -> GET /api/braki/:id/teh-default), можно сменить.
    // Шаг 1: POST /api/braki/:id/peredat-preview { email, no_dup } — сервер
    // строит письмо тем же конструктором, что и при реальной отправке
    // (кому/копии/тема/текст/список вложений: файлы брака + сканы карт
    // замеров). Шаг 2: модальное окно (механизм T100 как у btnEmailFirma
    // «Отправить запрос выделенным контрагентам»): вкладка «✉ Письмо» —
    // текст правится (правки уходят в письмо при подтверждении), вкладка
    // «📎 Вложения» — список файлов. Шаг 3: «Подтвердить и отправить» ->
    // POST /api/braki/:id/peredat { email, no_dup, body } — письмо уходит
    // (SMTP), статус брака меняется на «Передан технологу». Адрес емайл
    // технолога и чекбокс «без дублирования» запоминаются в localStorage.
    // ========================================================================
    async peredat() {
        if (!Otk._selectedId) return;

        const emailEl = document.getElementById('brakEmailTeh');
        const noDupEl = document.getElementById('brakNoDup');
        const email = String(emailEl ? emailEl.value : '').trim();
        const noDup = !!(noDupEl && noDupEl.checked);
        if (!email) { toast('Выберите технолога в поле «Технолог (емайл)» (по умолчанию — технолог запроса КП детали)', 'warning'); return; }
        if (!/^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(email.split(';')[0].trim())) {
            toast('Емайл выбранного технолога некорректен: ' + email, 'warning');
            return;
        }

        try {
            toast('Подготовка письма...', 'warning');
            const pr = await api('POST', `/api/braki/${Otk._selectedId}/peredat-preview`, { email, no_dup: noDup });
            if (pr.error) { toast('Ошибка: ' + pr.error, 'error'); return; }

            const p = pr.preview || {};
            const tabs = { email: buildEmailPreviewHtml(p, p.filesLabel || '', p.filesSub || '') };
            const tabMeta = { email: { label: '✉ Письмо' } };
            if ((p.files || []).length) {
                tabs.files = '<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><style>' +
                    'body{margin:0;padding:18px;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#1f2328}' +
                    '.fl{max-width:860px;margin:0 auto;background:#fff;border:1px solid #d0d7de;border-radius:10px;padding:14px 20px}' +
                    '.fi{padding:6px 0;border-bottom:1px solid #eaeef2;font-size:13px}' +
                    '.fi:last-child{border-bottom:none}</style></head><body><div class="fl">' +
                    p.files.map(f => `<div class="fi">📎 ${f.name}</div>`).join('') +
                    '</div></body></html>';
                tabMeta.files = { label: '📎 Вложения (' + p.files.length + ')' };
            }

            const confirmed = await showExcelPreview(tabs, tabMeta, {
                title: '📤 Передача брака технологу — предпросмотр письма',
                confirmText: '✅ Подтвердить и передать (письмо уходит)',
                cancelText: '✖ Отменить'
            });
            if (!confirmed) { toast('Передача отменена пользователем', 'warning'); return; }
            const editedBody = (confirmed.emailBodies && confirmed.emailBodies.email) || null;

            toast('Отправка письма технологу...', 'warning');
            const r = await api('POST', `/api/braki/${Otk._selectedId}/peredat`, Object.assign(
                { email, no_dup: noDup }, editedBody ? { body: editedBody } : {}));
            if (r.error) { toast('❌ ' + r.error, 'error'); return; }

            // адрес и режим запоминаем — следующий брак передаётся тем же адресом
            try {
                localStorage.setItem('otk_teh_email', email);
                localStorage.setItem('otk_teh_nodup', noDup ? '1' : '0');
            } catch (e) { /* приватный режим — не критично */ }

            toast(`Брак передан технологу, письмо отправлено (${r.to || email}${r.cc ? '; копия: ' + r.cc : '; без копии'})`, 'success');
            state.tables.otkQueue.clearSelection();  // партия покидает очередь — сброс без служебного тоста
            await Otk.loadBraki();
            state.tables.braki.selectById(Otk._selectedId);
            const row = state.tables.braki.data.find(x => x.id_braka === Otk._selectedId);
            if (row) await Otk.onSelect(row);
        } catch (e) {
            toast('Сетевая ошибка: ' + e.message, 'error');
        }
    },

    // ========================================================================
    // [ПОСТАВКА 031] УДАЛЕНИЕ ВЫБРАННОГО БРАКА: на сервере удаляются ВСЕ
    // связанные записи — решения технолога, замеры, файлы, история,
    // заявка на перевозку брака; количества партии пересчитываются честно.
    // [ПОСТАВКА 032] в подтверждении предупреждаем: удаление ПОСЛЕДНЕГО
    // брака позиции очищает маркер приёмки data_otk — партия вернётся
    // в очередь ОТК на повторную приёмку
    // ========================================================================
    async del() {
        if (!Otk._selectedId) return;
        const b = Otk._selectedBrak?.brak;
        const label = b ? `${Otk._selectedId} (${b.nomer_chertezha || '?'})` : Otk._selectedId;
        if (!confirm(
            `Удалить брак ${label}?\n\n` +
            `Будут удалены ВСЕ связанные записи:\n` +
            `• решение технолога (если принято)\n` +
            `• карта замеров\n` +
            `• файлы брака\n` +
            `• история изменений\n` +
            `• заявка на перевозку брака (если не в рейсе)\n\n` +
            `Забракованное количество вернётся в годные партии.\n` +
            `Если это был последний брак позиции — маркер приёмки очищается\n` +
            `и партия вернётся в очередь ОТК на повторную приёмку.`
        )) return;
        const r = await api('DELETE', `/api/braki/${Otk._selectedId}`);
        if (r.error) { toast('❌ ' + r.error, 'error'); return; }
        toast('Брак удалён со всеми связанными записями');
        Otk._resetToEditMode();
        await Otk.loadBraki();
        await Otk.loadQueue();
        Otk.updateButtons();
    },

    // [ПОСТАВКА 031] сброс формы в режим добавления (после удаления записи —
    // своего действия или действия другого пользователя по WebSocket)
    _resetToEditMode() {
        Otk._selectedId = null;
        Otk._selectedBrak = null;
        Otk._karty = [];
        Otk._kartaEditId = null;
        Otk._renderKarty();
        Otk._renderOldZamery([]);
        state.tables.braki.clearSelection();
        Otk.clearForm();
        enableTabs(false);
    },

    // ========================================================================
    // [ПОСТАВКА 046] КАРТЫ ЗАМЕРОВ (отсканированные): номер + дата + скан +
    // тип (поштучная/групповая). Контролёр прикрепляет карты, пока брак
    // «Выявлен»; решение и заключение по каждой карте даёт технолог на
    // странице «Работа с браком». Замеры старого формата — read-only.
    // ========================================================================
    _clearKartaForm() {
        Otk._kartaEditId = null;
        set('zmNomer', ''); set('zmData', '');
        set('zmTip', 'poshtuchnaya');
        document.getElementById('lblZmKolvo').style.display = '';
        set('zmKolvo', '');
        document.getElementById('zmFile').value = '';
        document.getElementById('btnKartaAdd').textContent = '⬆ Прикрепить карту';
        document.getElementById('btnKartaDel').disabled = true;
        document.querySelectorAll('#kartyTable tbody tr').forEach(tr => tr.classList.remove('selected'));
    },

    async _readFileB64(input) {
        const file = (input.files || [])[0];
        if (!file) return null;
        return await new Promise((resolve, reject) => {
            const rd = new FileReader();
            rd.onload = () => resolve({ name: file.name, type: file.type || '',
                b64: String(rd.result).split(',')[1] || '' });
            rd.onerror = reject;
            rd.readAsDataURL(file);
        });
    },

    async kartaApply() {
        if (!Otk._selectedId) { toast('Сначала сохраните брак — карта прикрепляется к сохранённой записи', 'warning'); return; }
        const nomer = val('zmNomer').trim();
        if (!nomer) { toast('Укажите номер замера', 'warning'); return; }
        if (!val('zmData')) { toast('Укажите дату замера', 'warning'); return; }
        const tip = val('zmTip');
        const kolvo = tip === 'poshtuchnaya' ? (val('zmKolvo') === '' ? null : Number(val('zmKolvo'))) : null;
        if (tip === 'poshtuchnaya' && (!kolvo || kolvo < 1 || !Number.isInteger(kolvo))) {
            toast('Для поштучной карты укажите количество деталей в ней (целое ≥ 1)', 'warning');
            return;
        }
        const file = await Otk._readFileB64(document.getElementById('zmFile'));
        if (!file && !Otk._kartaEditId) { toast('Прикрепите файл отсканированной карты замеров', 'warning'); return; }

        const body = {
            nomer_zamera: nomer, data_zamera: val('zmData'), tip_karty: tip,
            kolvo_sht: kolvo,
            file_name: file ? file.name : undefined,
            file_type: file ? file.type : undefined,
            data_base64: file ? file.b64 : undefined
        };
        let r;
        if (Otk._kartaEditId) {
            r = await api('PUT', `/api/karty/${Otk._kartaEditId}`, body);
            if (!r.error) toast('Карта замеров обновлена (решение технолога по ней сброшено)');
        } else {
            r = await api('POST', `/api/braki/${Otk._selectedId}/karty`, body);
            if (!r.error) toast(`Карта замеров № ${nomer} прикреплена`);
        }
        if (r.error) { toast('❌ ' + r.error, 'error'); return; }
        await Otk._reloadCard();
    },

    async kartaDelete() {
        if (!Otk._kartaEditId) return;
        if (!confirm('Удалить выбранную карту замеров со сканом?')) return;
        const r = await api('DELETE', `/api/karty/${Otk._kartaEditId}`);
        if (r.error) { toast('❌ ' + r.error, 'error'); return; }
        toast('Карта замеров удалена');
        await Otk._reloadCard();
    },

    _renderKarty() {
        const tb = document.querySelector('#kartyTable tbody');
        tb.innerHTML = '';
        (Otk._karty || []).forEach(k => {
            const tr = document.createElement('tr');
            tr.style.cursor = 'pointer';
            const tipText = k.tip_karty === 'gruppovaya' ? 'Групповая' : 'Поштучная';
            const rezText = k.rezultat === 'brak' ? 'Брак'
                : (k.rezultat === 'godnoe' ? 'Годен' : '— ожидает решения —');
            const cells = [k.nomer_zamera || '', k.data_zamera || '', tipText,
                k.kolvo_sht ?? '', '', rezText, k.zakluchenie || '', k.data_resheniya || ''];
            cells.forEach((t, ci) => {
                const td = document.createElement('td');
                if (ci === 4) {
                    // скан: кнопка «Открыть» (файл хранится на сервере)
                    if (k.file_name) {
                        const open = document.createElement('button');
                        open.className = 'btn btn-sm';
                        open.textContent = '📂 ' + k.file_name;
                        open.title = k.file_name;
                        open.addEventListener('click', (ev) => {
                            ev.stopPropagation();
                            window.open(`/api/karty/${k.id}/file?token=${localStorage.getItem('auth_token')}`, '_blank');
                        });
                        td.appendChild(open);
                    }
                } else {
                    td.textContent = t;
                }
                td.style.cssText = 'padding:3px 6px; border-bottom:1px solid var(--border);'
                    + (ci === 3 ? ' text-align:right;' : '')
                    + (ci === 5 && k.rezultat === 'brak' ? ' color:#c62828; font-weight:600;' : '');
                tr.appendChild(td);
            });
            tr.addEventListener('click', () => {
                const editable = Otk._selectedBrak?.brak?.status_workflow === 'vyavlen';
                if (!editable) return;
                document.querySelectorAll('#kartyTable tbody tr').forEach(x => x.classList.remove('selected'));
                tr.classList.add('selected');
                Otk._kartaEditId = k.id;
                set('zmNomer', k.nomer_zamera || '');
                set('zmData', k.data_zamera || '');
                set('zmTip', k.tip_karty || 'poshtuchnaya');
                document.getElementById('lblZmKolvo').style.display =
                    k.tip_karty === 'gruppovaya' ? 'none' : '';
                set('zmKolvo', k.kolvo_sht ?? '');
                document.getElementById('zmFile').value = '';
                document.getElementById('btnKartaAdd').textContent = '✔ Применить';
                document.getElementById('btnKartaDel').disabled = false;
            });
            tb.appendChild(tr);
        });
        if (!(Otk._karty || []).length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 8;
            td.style.cssText = 'padding:6px; color:var(--muted, #666);';
            td.textContent = 'Карты замеров не прикреплены — добавьте отсканированные карты ниже.';
            tr.appendChild(td);
            tb.appendChild(tr);
        }
    },

    // Замеры старого формата (otk_zamery) — read-only для ранее созданных браков
    _renderOldZamery(list) {
        const fs = document.getElementById('fsOldZamery');
        const wrap = document.getElementById('oldZameryList');
        if (!list || !list.length) { fs.style.display = 'none'; wrap.textContent = ''; return; }
        fs.style.display = '';
        wrap.innerHTML = '';
        list.forEach(z => {
            const line = document.createElement('div');
            const otk = (z.nominal != null && z.fakt != null) ? ` (факт ${z.fakt}, номинал ${z.nominal})` : '';
            line.textContent = `${z.parametr}${otk}${z.rezultat ? ' — ' + z.rezultat : ''}`;
            wrap.appendChild(line);
        });
    },

    // ========================================================================
    // ФАЙЛЫ
    // ========================================================================
    _renderFiles(files, editable) {
        const wrap = document.getElementById('filesList');
        wrap.innerHTML = '';
        document.getElementById('filesHint').textContent = editable
            ? 'Загрузите фото детали, сканы карт замеров (до 25 МБ на файл).'
            : (Otk._selectedId ? 'Брак передан технологу — файлы доступны только для просмотра.' : 'Файлы доступны после сохранения брака.');
        document.getElementById('btnFileAdd').disabled = true;
        document.getElementById('brakFileInput').value = '';

        (files || []).forEach(f => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex; align-items:center; gap:8px; padding:3px 0; border-bottom:1px solid var(--border);';
            const name = document.createElement('span');
            name.textContent = f.file_name;
            name.style.flex = '1';
            const open = document.createElement('button');
            open.className = 'btn btn-sm';
            open.textContent = 'Открыть';
            open.addEventListener('click', () => {
                window.open(`/api/braki-files/${f.id}/content?token=${localStorage.getItem('auth_token')}`, '_blank');
            });
            row.appendChild(name);
            row.appendChild(open);
            if (editable) {
                const del = document.createElement('button');
                del.className = 'btn btn-sm btn-danger';
                del.textContent = '✖';
                del.title = 'Удалить файл';
                del.addEventListener('click', async () => {
                    if (!confirm(`Удалить файл «${f.file_name}»?`)) return;
                    const r = await api('DELETE', `/api/braki-files/${f.id}`);
                    if (r.error) { toast('❌ ' + r.error, 'error'); return; }
                    toast('Файл удалён');
                    await Otk._reloadCardFiles();
                });
                row.appendChild(del);
            }
            wrap.appendChild(row);
        });
    },

    // [ПОСТАВКА 046] полная перезагрузка карточки брака (карты + файлы)
    async _reloadCard() {
        if (!Otk._selectedId) return;
        const card = await api('GET', `/api/braki/${Otk._selectedId}`);
        if (card.error || !card.brak) return;
        Otk._selectedBrak = card;
        Otk._karty = (card.karty || []).map(k => ({
            id: k.id, nomer_zamera: k.nomer_zamera, data_zamera: k.data_zamera,
            tip_karty: k.tip_karty, kolvo_sht: k.kolvo_sht,
            file_name: k.file_name, rezultat: k.rezultat,
            zakluchenie: k.zakluchenie, data_resheniya: k.data_resheniya
        }));
        Otk._clearKartaForm();
        Otk._renderKarty();
        Otk._renderOldZamery(card.zamery || []);
        Otk._renderFiles(card.files || [], card.brak?.status_workflow === 'vyavlen');
        set('brakStatus', WF_LABEL[card.brak.status_workflow] || card.brak.status_workflow || '');
        set('brakZab', card.brak.zabrakovano_sht ?? '');
    },

    async _reloadCardFiles() {
        if (!Otk._selectedId) return;
        const card = await api('GET', `/api/braki/${Otk._selectedId}`);
        if (card.error) return;
        Otk._selectedBrak = card;
        Otk._renderFiles(card.files || [], card.brak?.status_workflow === 'vyavlen');
    },

    async uploadFiles() {
        if (!Otk._selectedId) { toast('Сначала сохраните брак', 'warning'); return; }
        const input = document.getElementById('brakFileInput');
        const files = [...(input.files || [])];
        if (!files.length) return;
        for (const file of files) {
            const b64 = await new Promise((resolve, reject) => {
                const rd = new FileReader();
                rd.onload = () => resolve(String(rd.result).split(',')[1] || '');
                rd.onerror = reject;
                rd.readAsDataURL(file);
            });
            const r = await api('POST', `/api/braki/${Otk._selectedId}/files`, {
                file_name: file.name, file_type: file.type || '', data_base64: b64
            });
            if (r.error) { toast(`❌ ${file.name}: ${r.error}`, 'error'); continue; }
            toast(`Файл «${file.name}» загружен`);
        }
        input.value = '';
        document.getElementById('btnFileAdd').disabled = true;
        await Otk._reloadCardFiles();
    },

    // ========================================================================
    // РЕШЕНИЕ (read-only) И ИСТОРИЯ
    // ========================================================================
    _fillReshenie(list) {
        const rs = list.find(x => x.status_resheniya === 'aktivno') || list[0] || null;
        if (!rs) {
            set('rsTip', ''); set('rsStatus', ''); set('rsData', '');
            set('rsTehnolog', ''); set('rsKomment', '');
            document.getElementById('rsAttrs').textContent = 'Решение ещё не принято.';
            return;
        }
        set('rsTip', TIP_LABEL[rs.tip_resheniya] || rs.tip_resheniya || '');
        set('rsStatus', RS_LABEL[rs.status_resheniya] || rs.status_resheniya || '');
        set('rsData', rs.data_resheniya || '');
        set('rsTehnolog', rs.tehnolog_fio || '');
        set('rsKomment', rs.kommentariy || '');

        const attrs = [];
        if (rs.tip_resheniya === 'otpravit_podryadchiku') {
            attrs.push(`Транспорт оплачивает: ${rs.kto_oplachivaet_transport || '—'}`);
            attrs.push(`Срок возврата: ${rs.srok_vozvrata || '—'}`);
            attrs.push(`Повторная заготовка: ${rs.chya_povtornaya_zagotovka || '—'}`);
            attrs.push(`№ письма контрагенту: ${rs.nomer_pisma_kontragentu_o_brake || '—'}`);
        } else if (rs.tip_resheniya === 'peredelat_v_pto') {
            attrs.push(`Цех изготовитель: ${rs.cex_nazvanie || '—'}`);
            attrs.push(`Дата передачи в цех: ${rs.data_peredachi_v_cex || '—'}`);
        } else if (rs.tip_resheniya === 'spisat_okonchatelno') {
            attrs.push(`Сумма ущерба: ${rs.summa_uscherba || 0}`);
            attrs.push(`Убытки несёт: ${rs.kto_neset_ubutki || '—'}`);
        }
        document.getElementById('rsAttrs').textContent = attrs.length ? attrs.join('\n') : 'Особые условия не заданы.';
    },

    _fillHistory(list) {
        const wrap = document.getElementById('historyList');
        wrap.innerHTML = '';
        (list || []).forEach(h => {
            const row = document.createElement('div');
            row.style.cssText = 'padding:4px 0; border-bottom:1px solid var(--border);';
            const head = document.createElement('div');
            head.innerHTML = `<b>${h.action}</b> · ${h.user_login || '—'} · ${h.created_at || ''}`;
            row.appendChild(head);
            if (h.old_value || h.new_value) {
                const ch = document.createElement('div');
                ch.textContent = `${h.old_value || ''} → ${h.new_value || ''}`;
                ch.style.color = 'var(--muted, #666)';
                row.appendChild(ch);
            }
            if (h.kommentariy) {
                const k = document.createElement('div');
                k.textContent = h.kommentariy;
                k.style.color = 'var(--muted, #666)';
                row.appendChild(k);
            }
            wrap.appendChild(row);
        });
        if (!(list || []).length) wrap.textContent = 'История пуста.';
    },

    // ========================================================================
    // WEBSOCKET: чужие изменения обновляют таблицы
    // ========================================================================
    async onWsChange(msg) {
        if (msg.table === 'braki') {
            // [ПОСТАВКА 031] выбранный брак удалён другим пользователем — сброс формы
            if (msg.action === 'delete' && msg.id === Otk._selectedId) {
                Otk._resetToEditMode();
            }
            await Otk.loadBraki();
            if (Otk._selectedId && msg.id === Otk._selectedId) {
                state.tables.braki.selectById(Otk._selectedId);
                await Otk._loadCard(Otk._selectedId);
            }
        }
        if (msg.table === 'gryz_poz') await Otk.loadQueue();
        if (msg.table === 'resheniya_tehnologa' && Otk._selectedId) {
            await Otk._loadCard(Otk._selectedId);
        }
    }
};
