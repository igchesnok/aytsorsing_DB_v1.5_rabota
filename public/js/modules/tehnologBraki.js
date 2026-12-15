// ============================================================
// js/modules/tehnologBraki.js
// ✅ T57: СТРАНИЦА «РАБОТА С БРАКОМ» — принятие решения технологом
// Паттерн: главная таблица «Решения технолога» (клик по заголовку —
// добавление, клик по строке — правка), фильтры перезагружают все
// таблицы, клик по заголовку главной таблицы сбрасывает состояния.
// ==== [ПОСТАВКА 031] кнопка «🗑 Удалить решение»: удаляется ТОЛЬКО
// решение технолога (брак остаётся и возвращается в очередь),
// история решения и ссылки на него очищаются
// ==== [ПОСТАВКА 046] КАРТЫ ЗАМЕРОВ: по каждой отсканированной карте
// технолог даёт РЕШЕНИЕ (Брак / Годен) и ЗАКЛЮЧЕНИЕ — во вкладке «Брак».
// Поштучная карта — бракуются указанные в ней детали (подетально),
// групповая — бракуется вся партия. После сохранения решений количество
// брака записи (braki.zabrakovano_sht) пересчитывается на сервере по
// типам карт; итоговое решение по браку (тип + атрибуты) — прежнее.
// ============================================================
import { api, toast } from '../common/utils.js';
import { state } from '../common/state.js';
import { FilterableTable } from '../common/filterable-table.js';
import { VirtualTable } from '../common/virtual-table.js';
import { enableTabs } from '../common/ui/tabs.js';
import { isLocked } from '../common/websocket.js';

const TIP_LABEL = {
    spisat_okonchatelno: 'Списать окончательно',
    otpravit_podryadchiku: 'Отправить подрядчику',
    peredelat_v_pto: 'Переделать в ПТО',
    dopustit_kak_godnoe: 'Допустить как годное'
};
const RS_LABEL = { aktivno: 'Активно', otmeneno: 'Отменено', ispolneno: 'Исполнено' };
const RS_COLOR = { aktivno: '#81c784', otmeneno: '#e57373', ispolneno: '#64b5f6' };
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

const val = (id) => document.getElementById(id)?.value || '';
const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };

export const TehnologBraki = {

    _selectedId: null,      // id решения (null = режим добавления)
    _selectedResh: null,    // выбранная строка решения
    _brakCard: null,        // карточка брака (вкладка БРАК)
    _brakiData: [],         // список браков для очереди и селекта
    _currentUserName: '',

    async init() {
        try {
            const u = JSON.parse(localStorage.getItem('auth_user') || '{}');
            TehnologBraki._currentUserName = u.fio || u.login || '';
        } catch (e) { /* пусто */ }
        set('reshTehnolog', TehnologBraki._currentUserName);

        // --- Главная таблица «РЕШЕНИЯ ТЕХНОЛОГА» ---
        state.tables.resheniya = new FilterableTable(
            document.getElementById('resheniyaTable'),
            [
                { key: 'data_resheniya', label: 'Дата реш.', width: '95px' },
                { key: 'firma_nazvanie', label: 'Фирма', width: '140px' },
                { key: 'nomer_chertezha', label: '№ чертежа', width: '110px' },
                { key: 'zabrakovano_sht', label: 'Брак, шт', width: '70px',
                  formatter: (v) => ({ text: v ?? '', style: { textAlign: 'right' } }) },
                { key: 'tip_resheniya', label: 'Тип решения', width: '170px',
                  formatter: (v) => ({ text: TIP_LABEL[v] || v || '' }) },
                { key: 'status_resheniya', label: 'Статус', width: '100px',
                  formatter: (v) => ({
                      text: RS_LABEL[v] || v || '',
                      style: { backgroundColor: RS_COLOR[v] || '#eee', fontWeight: '600', textAlign: 'center', color: '#000' }
                  }) },
                { key: 'tehnolog_fio', label: 'Технолог', width: '150px' },
                { key: 'srok_vozvrata', label: 'Срок возвр.', width: '95px' }
            ],
            {
                idKey: 'id',
                apiUrl: '/api/resheniya',
                filterFields: {
                    fltFirma:    { dbField: 'firma',    type: 'text' },
                    fltTip:      { dbField: 'tip',      type: 'text' },
                    fltStatus:   { dbField: 'status',   type: 'text' },
                    fltChertezh: { dbField: 'chertezh', type: 'text' }
                },
                onSelect: (r) => TehnologBraki.onSelect(r),
                onHeaderClick: () => TehnologBraki.onHeaderClick()
            }
        );

        // --- Очередь браков (нижняя таблица) ---
        state.tables.tehBraki = new VirtualTable(
            document.getElementById('tehBrakiTable'),
            [
                { key: 'data_peredachi_tehnologu', label: 'Передан', width: '95px' },
                { key: 'firma_nazvanie', label: 'Фирма', width: '140px' },
                { key: 'nomer_chertezha', label: '№ чертежа', width: '110px' },
                { key: 'zabrakovano_sht', label: 'Брак, шт', width: '70px',
                  formatter: (v) => ({ text: v ?? '', style: { textAlign: 'right' } }) },
                { key: 'kontroler_fio', label: 'Контролёр', width: '150px' },
                { key: 'data_polucheniya_tehnologom', label: 'Получен', width: '95px' },
                { key: 'status_workflow', label: 'Статус брака', width: '150px',
                  formatter: (v) => ({
                      text: WF_LABEL[v] || v || '',
                      style: { backgroundColor: WF_COLOR[v] || '#eee', fontWeight: '600', textAlign: 'center', color: '#000' }
                  }) }
            ],
            {
                idKey: 'id_braka',
                // ✅ [ПОСТАВКА 239] Зацикливание при клике по строке очереди
                // («Браки, переданные технологу»): autoRefreshForm=false.
                // VirtualTable.setData() вызывает _autoRefreshForm() →
                // onSelect(selectedId) → onQueueSelect → _markPoluchen →
                // GET+setData → _autoRefreshForm → ... — локальный цикл
                // (плюс WS-эхо первого POST poluchen давал ещё одну ветку),
                // выраженный в частом мерцании выделения/курсора; клики по
                // другим строкам визуально не срабатывали, пока выделение
                // не снято кликом по заголовку (clearSelection рвал цикл).
                // Выбор брака здесь — ТОЛЬКО явный клик: форма уже заполнена
                // onQueueSelect, автообновление очереди не нужно.
                autoRefreshForm: false,
                onSelect: (r) => TehnologBraki.onQueueSelect(r),
                onHeaderClick: () => {}
            }
        );

        // --- Справочники ---
        const firmy = await api('GET', '/api/firmy');
        const selFirma = document.getElementById('fltFirma');
        (firmy || []).forEach(f => {
            const o = document.createElement('option');
            o.value = f.id_firmy || f.id || '';
            o.textContent = f.naimenovanie || f.nazvanie || f.id_firmy || '';
            selFirma.appendChild(o);
        });

        const cex = await api('GET', '/api/cex');
        const selCex = document.getElementById('reshCex');
        (cex || []).forEach(c => {
            const o = document.createElement('option');
            o.value = c.id || '';
            o.textContent = c.nazvanie || c.ceh || c.id || '';
            selCex.appendChild(o);
        });

        // --- Фильтры: любое изменение перезагружает ВСЕ таблицы ---
        ['fltFirma', 'fltTip', 'fltStatus', 'fltChertezh'].forEach(id => {
            document.getElementById(id).addEventListener('change', () => TehnologBraki.applyFilters());
        });
        document.getElementById('chkAllBraki').addEventListener('change', () => TehnologBraki.loadBrakiQueue());

        // --- Селект брака + тип решения ---
        document.getElementById('reshBrak').addEventListener('change', async () => {
            const row = TehnologBraki._brakiData.find(x => x.id_braka === val('reshBrak'));
            TehnologBraki._updateBrakInfo(row);
            await TehnologBraki._markPoluchen(val('reshBrak'));
            if (val('reshBrak')) enableTabs(true);
            TehnologBraki.updateButtons();
        });
        document.getElementById('reshTip').addEventListener('change', () => TehnologBraki._updateTipBlocks());

        // --- Кнопки ---
        document.getElementById('btnRSave').addEventListener('click', () => TehnologBraki.save());
        // ✅ [ПОСТАВКА 068] кнопка «Исполнено / закрыть» удалена: система
        // сама закрывает брак по типу решения (см. POST_RESHENIYA).
        // Пересчёт подсказки расходов переделки при вводе н/ч и стоимости
        document.getElementById('reshNch').addEventListener('input', () => TehnologBraki._updNchInfo());
        document.getElementById('reshStNch').addEventListener('input', () => TehnologBraki._updNchInfo());
        // [ПОСТАВКА 031] удаление только решения технолога (брак остаётся)
        document.getElementById('btnRDel').addEventListener('click', () => TehnologBraki.del());
        // [ПОСТАВКА 046] сохранение решений по картам замеров
        document.getElementById('btnKartyReshSave').addEventListener('click', () => TehnologBraki.saveKartyResheniya());
    },

    // ========================================================================
    // ЗАГРУЗКИ
    // ========================================================================
    async loadResheniya() {
        await state.tables.resheniya.loadImmediate({
            fltFirma:    val('fltFirma'),
            fltTip:      val('fltTip'),
            fltStatus:   val('fltStatus'),
            fltChertezh: val('fltChertezh')
        });
    },

    // Очередь браков + селект браков (один запрос, клиентская разбивка)
    async loadBrakiQueue() {
        const q = new URLSearchParams();
        if (val('fltFirma')) q.append('firma', val('fltFirma'));
        if (val('fltChertezh')) q.append('chertezh', val('fltChertezh'));
        const rows = await api('GET', `/api/braki?${q.toString()}`);
        TehnologBraki._brakiData = Array.isArray(rows) ? rows : [];

        const all = document.getElementById('chkAllBraki').checked;
        const queueRows = all
            ? TehnologBraki._brakiData
            : TehnologBraki._brakiData.filter(b => b.status_workflow === 'peredan_tehnologu');
        state.tables.tehBraki.setData(queueRows);

        TehnologBraki._fillBrakSelect();
    },

    async applyFilters() {
        state.tables.resheniya.applyFilters({
            fltFirma:    val('fltFirma'),
            fltTip:      val('fltTip'),
            fltStatus:   val('fltStatus'),
            fltChertezh: val('fltChertezh')
        });
        await TehnologBraki.loadBrakiQueue();
    },

    async loadAll() {
        await TehnologBraki.loadResheniya();
        await TehnologBraki.loadBrakiQueue();
    },

    // ========================================================================
    // РЕЖИМЫ
    // ========================================================================
    async onHeaderClick() {
        TehnologBraki._selectedId = null;
        TehnologBraki._selectedResh = null;
        TehnologBraki._brakCard = null;

        // ✅ Клик по заголовку сбрасывает ВСЕ состояния, включая фильтры
        set('fltFirma', ''); set('fltTip', ''); set('fltStatus', ''); set('fltChertezh', '');
        document.getElementById('chkAllBraki').checked = false;

        TehnologBraki.clearForm();
        enableTabs(false);
        await TehnologBraki.applyFilters();
        TehnologBraki.updateButtons();
    },

    async onSelect(row) {
        if (!row || !row.id) return;
        TehnologBraki._selectedId = row.id;
        TehnologBraki._selectedResh = row;
        await TehnologBraki._loadForm(row);
        enableTabs(true);
        TehnologBraki.updateButtons();
    },

    async _loadForm(r) {
        set('reshTehnolog', r.tehnolog_fio || TehnologBraki._currentUserName);
        set('reshDataResheniya', (r.data_resheniya || '').slice(0, 10));
        set('reshTip', r.tip_resheniya || '');
        set('reshKomment', r.kommentariy || '');

        set('reshKtoTrans', r.kto_oplachivaet_transport || '');
        set('reshSrok', (r.srok_vozvrata || '').slice(0, 10));
        set('reshChyaZag', r.chya_povtornaya_zagotovka || '');
        set('reshNomerPisma', r.nomer_pisma_kontragentu_o_brake || '');
        set('reshCex', r.id_cex_izgotovitel || '');
        set('reshDataCex', (r.data_peredachi_v_cex || '').slice(0, 10));
        set('reshSumma', (r.summa_uscherba ?? '') === 0 ? '' : (r.summa_uscherba ?? ''));
        set('reshKtoUbutki', r.kto_neset_ubutki || '');
        // ✅ [ПОСТАВКА 068] доработка ПТО в деньгах
        set('reshNch', (r.normochasy ?? '') === '' ? '' : r.normochasy);
        set('reshStNch', (r.stoimost_normochasa ?? '') === '' ? '' : r.stoimost_normochasa);
        TehnologBraki._updateTipBlocks();
        TehnologBraki._updNchInfo();

        // Брак — заблокирован при редактировании
        const sel = document.getElementById('reshBrak');
        sel.disabled = true;
        if (![...sel.options].some(o => o.value === r.id_braka)) {
            const o = document.createElement('option');
            o.value = r.id_braka;
            o.textContent = `${r.nomer_chertezha || '?'} · ${r.firma_nazvanie || ''} · ${r.zabrakovano_sht || 0} шт`;
            sel.appendChild(o);
        }
        sel.value = r.id_braka;
        TehnologBraki._updateBrakInfo(TehnologBraki._brakiData.find(x => x.id_braka === r.id_braka) || r);

        document.getElementById('reshFormTitle').textContent =
            `Решение ${r.id} (${r.nomer_chertezha || '?'})`;

        await TehnologBraki._loadBrakCard(r.id_braka);
    },

    // Клик по строке очереди — выбор брака для нового решения
    async onQueueSelect(row) {
        if (!row || !row.id_braka) return;
        if (TehnologBraki._selectedId) {
            toast('Брак выбирается только при создании нового решения (клик по заголовку таблицы «Решения технолога»)', 'warning');
            return;
        }
        const sel = document.getElementById('reshBrak');
        if (![...sel.options].some(o => o.value === row.id_braka)) {
            const o = document.createElement('option');
            o.value = row.id_braka;
            o.textContent = `${row.nomer_chertezha || '?'} · ${row.firma_nazvanie || ''} · ${row.zabrakovano_sht || 0} шт`;
            sel.appendChild(o);
        }
        sel.value = row.id_braka;
        TehnologBraki._updateBrakInfo(row);
        await TehnologBraki._loadBrakCard(row.id_braka);
        await TehnologBraki._markPoluchen(row.id_braka);
        enableTabs(true);
        TehnologBraki.updateButtons();
    },

    // Фиксация «получено технологом» (идемпотентно на сервере)
    async _markPoluchen(idBraka) {
        if (!idBraka) return;
        // ✅ [ПОСТАВКА 239] клиентская идемпотентность: если брак уже
        // «получен» — НЕ дёргаем POST+GET (сервер и так отвечает
        // {already:true} без WS-уведомления). Второй слой защиты от
        // цикла: даже если onSelect вызовется повторно (автообновление,
        // гонка), перезагрузки очереди не будет.
        const already = (TehnologBraki._brakiData || [])
            .find(b => b.id_braka === idBraka);
        if (already && already.data_polucheniya_tehnologom) return;
        try {
            await api('POST', `/api/braki/${idBraka}/poluchen`);
            // молча обновим очередь (дата «Получен»)
            const q = new URLSearchParams();
            if (val('fltFirma')) q.append('firma', val('fltFirma'));
            if (val('fltChertezh')) q.append('chertezh', val('fltChertezh'));
            const rows = await api('GET', `/api/braki?${q.toString()}`);
            TehnologBraki._brakiData = Array.isArray(rows) ? rows : [];
            const all = document.getElementById('chkAllBraki').checked;
            state.tables.tehBraki.setData(all
                ? TehnologBraki._brakiData
                : TehnologBraki._brakiData.filter(b => b.status_workflow === 'peredan_tehnologu'));
        } catch (e) { /* не критично */ }
    },

    // ========================================================================
    // ФОРМА
    // ========================================================================
    clearForm() {
        document.getElementById('reshBrak').disabled = false;
        set('reshBrak', '');
        document.getElementById('reshBrakInfo').textContent = '';
        set('reshTehnolog', TehnologBraki._currentUserName);
        set('reshDataResheniya', '');
        set('reshTip', '');
        set('reshKomment', '');
        set('reshKtoTrans', ''); set('reshSrok', '');
        set('reshChyaZag', ''); set('reshNomerPisma', '');
        set('reshCex', ''); set('reshDataCex', '');
        set('reshSumma', ''); set('reshKtoUbutki', '');
        // ✅ [ПОСТАВКА 068] доработка ПТО в деньгах
        set('reshNch', ''); set('reshStNch', '');
        TehnologBraki._updateTipBlocks();
        TehnologBraki._updNchInfo();
        document.getElementById('reshFormTitle').textContent = 'Решение — новое';
        TehnologBraki._clearBrakTab();
    },

    _fillBrakSelect() {
        const sel = document.getElementById('reshBrak');
        const cur = sel.value;
        sel.innerHTML = '<option value="">— выберите из очереди внизу —</option>';
        // В селект — браки, по которым можно принимать решение
        TehnologBraki._brakiData
            .filter(b => b.status_workflow === 'peredan_tehnologu' || b.status_workflow === 'reshenie_prinyato')
            .forEach(b => {
                const o = document.createElement('option');
                o.value = b.id_braka;
                o.textContent = `${b.nomer_chertezha || '?'} · ${b.firma_nazvanie || ''} · ${b.zabrakovano_sht || 0} шт`;
                sel.appendChild(o);
            });
        if (cur && [...sel.options].some(o => o.value === cur)) sel.value = cur;
        if (TehnologBraki._selectedId) sel.disabled = true;
    },

    _updateBrakInfo(row) {
        const el = document.getElementById('reshBrakInfo');
        if (!row) { el.textContent = ''; return; }
        el.textContent = [
            `Забраковано: ${row.zabrakovano_sht ?? 0} шт · Контролёр: ${row.kontroler_fio || '—'}`,
            `Замер: ${row.data_zamera || '—'} · Передан технологу: ${row.data_peredachi_tehnologu || '—'}`
        ].join('\n');
    },

    _updateTipBlocks() {
        const tip = val('reshTip');
        document.getElementById('fsPodryadchik').style.display =
            (tip === 'otpravit_podryadchiku') ? '' : 'none';
        document.getElementById('fsCex').style.display =
            (tip === 'peredelat_v_pto') ? '' : 'none';
        // ✅ [ПОСТАВКА 068] подсказка расходов актуальна только для переделки
        if (tip !== 'peredelat_v_pto') {
            const info = document.getElementById('reshNchInfo');
            if (info) info.textContent = '';
        }
        document.getElementById('fsSpisanie').style.display =
            (tip === 'spisat_okonchatelno') ? '' : 'none';
    },

    updateButtons() {
        // ✅ [ПОСТАВКА 068] кнопка «Исполнено / закрыть» удалена: статус
        // брака ведёт система по типу решения, технолог только фиксирует
        // решение (и может править/удалить его через «Сохранить»/«Удалить»)
        const bSave = document.getElementById('btnRSave');
        const bDel = document.getElementById('btnRDel');   // [ПОСТАВКА 031]
        if (!TehnologBraki._selectedId) {
            bSave.disabled = false;   // добавление — валидация при клике
            bDel.disabled = true;     // [ПОСТАВКА 031]
            return;
        }
        const locked = isLocked('resheniya_tehnologa', TehnologBraki._selectedId);
        const editable = TehnologBraki._selectedResh?.status_resheniya === 'aktivno';
        bSave.disabled = !editable || locked;
        // [ПОСТАВКА 031] удалять можно решение в любом статусе (кроме чужой блокировки)
        bDel.disabled = locked;
    },

    // ✅ [ПОСТАВКА 068] подсказка «Расходы на доработку, ₽ = н/ч × стоимость
    // 1 н/ч» — сумма вычитается при оплате позиции из полного количества
    _updNchInfo() {
        const el = document.getElementById('reshNchInfo');
        if (!el) return;
        const nch = parseFloat(val('reshNch').replace(',', '.'));
        const st = parseFloat(val('reshStNch').replace(',', '.'));
        el.textContent = (Number.isFinite(nch) && nch > 0 && Number.isFinite(st) && st > 0)
            ? `Расходы на доработку: ${Math.round(nch * st * 100) / 100} ₽ — вычитаются при оплате позиции (брак «переделать в ПТО» оплачивается в полном объёме)`
            : 'Обязательные поля: при оплате позиции брак «переделать в ПТО» оплачивается в полном объёме за минусом (н/ч × стоимость 1 н/ч)';
    },

    _collectPayload() {
        const p = {
            id_braka: val('reshBrak'),
            tip_resheniya: val('reshTip'),
            data_resheniya: val('reshDataResheniya') || undefined,
            kommentariy: val('reshKomment'),
            kto_oplachivaet_transport: val('reshKtoTrans'),
            srok_vozvrata: val('reshSrok'),
            chya_povtornaya_zagotovka: val('reshChyaZag'),
            nomer_pisma_kontragentu_o_brake: val('reshNomerPisma'),
            id_cex_izgotovitel: val('reshCex'),
            data_peredachi_v_cex: val('reshDataCex'),
            summa_uscherba: val('reshSumma') === '' ? 0 : Number(val('reshSumma')),
            kto_neset_ubutki: val('reshKtoUbutki')
        };
        // ✅ [ПОСТАВКА 068] доработка ПТО в деньгах: нормочасы × стоимость
        // 1 н/ч — сумма вычитается при оплате (обязательные поля)
        const nchV = val('reshNch').trim();
        const stV = val('reshStNch').trim();
        p.normochasy = nchV === '' ? null : Number(nchV.replace(',', '.'));
        p.stoimost_normochasa = stV === '' ? null : Number(stV.replace(',', '.'));
        if (p.tip_resheniya === 'peredelat_v_pto') {
            if (!p.normochasy || p.normochasy <= 0 || !Number.isFinite(p.normochasy) ||
                !p.stoimost_normochasa || p.stoimost_normochasa <= 0 || !Number.isFinite(p.stoimost_normochasa)) {
                toast('Для «переделать в ПТО» укажите объём доработки (н/ч) и стоимость 1 н/ч — их сумма вычитается при оплате', 'warning');
                return null;
            }
        } else if (p.tip_resheniya !== 'peredelat_v_pto') {
            // для прочих типов поля доработки не заполняются
            p.normochasy = null;
            p.stoimost_normochasa = null;
        }
        if (!p.id_braka) { toast('Выберите брак из очереди', 'warning'); return null; }
        if (!p.tip_resheniya) { toast('Укажите тип решения', 'warning'); return null; }
        return p;
    },

    async save() {
        const payload = TehnologBraki._collectPayload();
        if (!payload) return;

        if (TehnologBraki._selectedId) {
            const r = await api('PUT', `/api/resheniya/${TehnologBraki._selectedId}`, payload);
            if (r.error) { toast('❌ ' + r.error, 'error'); return; }
            toast('Решение обновлено');
        } else {
            const r = await api('POST', '/api/resheniya', payload);
            if (r.error) { toast('❌ ' + r.error, 'error'); return; }
            toast('Решение сохранено');
            TehnologBraki._selectedId = r.id;
        }

        state.tables.tehBraki.clearSelection();  // брак уходит из очереди ожидания — сброс без служебного тоста
        await TehnologBraki.loadResheniya();
        await TehnologBraki.loadBrakiQueue();
        state.tables.resheniya.selectById(TehnologBraki._selectedId);
        const row = state.tables.resheniya.data.find(x => x.id === TehnologBraki._selectedId);
        if (row) await TehnologBraki.onSelect(row);
    },


    // ========================================================================
    // [ПОСТАВКА 031] УДАЛЕНИЕ ВЫБРАННОГО РЕШЕНИЯ ТЕХНОЛОГА: удаляется
    // ТОЛЬКО решение (сам брак остаётся и возвращается в очередь
    // технолога); записи истории об этом решении и ссылки на него
    // очищаются, количества партии пересчитываются
    // ========================================================================
    async del() {
        if (!TehnologBraki._selectedId) return;
        const r = TehnologBraki._selectedResh;
        const label = r
            ? `${TehnologBraki._selectedId} (${TIP_LABEL[r.tip_resheniya] || r.tip_resheniya || '?'})`
            : TehnologBraki._selectedId;
        if (!confirm(
            `Удалить решение ${label}?\n\n` +
            `Будут удалены:\n` +
            `• само решение технолога (брак останется)\n` +
            `• записи истории, связанные с решением\n\n` +
            `Брак вернётся в очередь технолога («Передан технологу»),\n` +
            `количества партии будут пересчитаны.`
        )) return;
        const res = await api('DELETE', `/api/resheniya/${TehnologBraki._selectedId}`);
        if (res.error) { toast('❌ ' + res.error, 'error'); return; }
        toast('Решение удалено, брак возвращён в очередь технолога');
        TehnologBraki._resetToEditMode();
        await TehnologBraki.loadResheniya();
        await TehnologBraki.loadBrakiQueue();
        TehnologBraki.updateButtons();
    },

    // [ПОСТАВКА 031] сброс формы в режим добавления (после удаления решения —
    // своего действия или действия другого пользователя по WebSocket)
    _resetToEditMode() {
        TehnologBraki._selectedId = null;
        TehnologBraki._selectedResh = null;
        state.tables.resheniya.clearSelection();
        TehnologBraki.clearForm();
        enableTabs(false);
    },

    // ========================================================================
    // ВКЛАДКА «БРАК» (read-only)
    // ========================================================================
    async _loadBrakCard(idBraka) {
        if (!idBraka) { TehnologBraki._clearBrakTab(); return; }
        const card = await api('GET', `/api/braki/${idBraka}`);
        if (card.error || !card.brak) { toast('❌ ' + (card.error || 'Брак не найден'), 'error'); return; }
        TehnologBraki._brakCard = card;
        const b = card.brak;

        set('bkFirma', b.firma_nazvanie || '');
        set('bkChertezh', b.nomer_chertezha || '');
        set('bkZab', b.zabrakovano_sht ?? '');
        set('bkStatus', WF_LABEL[b.status_workflow] || b.status_workflow || '');
        set('bkKontroler', b.kontroler_fio || '');
        set('bkDataZamera', b.data_zamera || '');
        set('bkKomment', b.kommentariy_kontrolera || '');

        // [ПОСТАВКА 046] Карты замеров: решение и заключение по каждой карте.
        // Решать можно, пока брак «Передан технологу» / «Решение принято»
        const canDecide = b.status_workflow === 'peredan_tehnologu' || b.status_workflow === 'reshenie_prinyato';
        TehnologBraki._renderKarty(card.karty || [], canDecide);
        TehnologBraki._renderOldZamery(card.zamery || []);

        const fw = document.getElementById('bkFilesList');
        fw.innerHTML = '';
        (card.files || []).forEach(f => {
            const a = document.createElement('a');
            a.href = `/api/braki-files/${f.id}/content?token=${localStorage.getItem('auth_token')}`;
            a.target = '_blank';
            a.textContent = f.file_name;
            a.style.display = 'block';
            fw.appendChild(a);
        });
        if (!(card.files || []).length) fw.textContent = 'Файлы не приложены.';

        const hw = document.getElementById('bkHistoryList');
        hw.innerHTML = '';
        (card.history || []).forEach(h => {
            const row = document.createElement('div');
            row.style.cssText = 'padding:3px 0; border-bottom:1px solid var(--border);';
            row.innerHTML = `<b>${h.action}</b> · ${h.user_login || '—'} · ${h.created_at || ''}`
                + (h.old_value || h.new_value ? ` · ${h.old_value || ''} → ${h.new_value || ''}` : '');
            hw.appendChild(row);
        });
        if (!(card.history || []).length) hw.textContent = 'История пуста.';
    },

    // ========================================================================
    // [ПОСТАВКА 046] КАРТЫ ЗАМЕРОВ: таблица с решением (Брак/Годен) и
    // заключением по КАЖДОЙ карте + сохранение батчем. Количество брака
    // пересчитывается на сервере по типам карт (поштучная — kolvo_sht,
    // групповая — вся партия).
    // ========================================================================
    _renderKarty(karty, canDecide) {
        const tb = document.querySelector('#bkKartyTable tbody');
        tb.innerHTML = '';
        (karty || []).forEach(k => {
            const tr = document.createElement('tr');
            const tdCell = (t, right) => {
                const td = document.createElement('td');
                td.textContent = t;
                td.style.cssText = 'padding:3px 6px; border-bottom:1px solid var(--border);'
                    + (right ? ' text-align:right;' : '');
                return td;
            };
            tr.appendChild(tdCell(k.nomer_zamera || ''));
            tr.appendChild(tdCell(k.data_zamera || ''));
            tr.appendChild(tdCell(k.tip_karty === 'gruppovaya' ? 'Групповая' : 'Поштучная'));
            tr.appendChild(tdCell(k.kolvo_sht ?? '', true));
            // скан карты — открыть в новой вкладке
            const tdScan = document.createElement('td');
            tdScan.style.cssText = 'padding:3px 6px; border-bottom:1px solid var(--border);';
            if (k.file_name) {
                const a = document.createElement('a');
                a.href = `/api/karty/${k.id}/file?token=${localStorage.getItem('auth_token')}`;
                a.target = '_blank';
                a.textContent = '📂 ' + k.file_name;
                tdScan.appendChild(a);
            }
            tr.appendChild(tdScan);
            // решение: Брак / Годен (учитывается в количестве брака партии)
            const tdRez = document.createElement('td');
            tdRez.style.cssText = 'padding:3px 6px; border-bottom:1px solid var(--border);';
            const sel = document.createElement('select');
            sel.dataset.kartaId = k.id;
            sel.className = 'bk-karta-rez';
            [['', '— не решена —'], ['brak', 'Брак'], ['godnoe', 'Годен']].forEach(([v, t]) => {
                const o = document.createElement('option');
                o.value = v; o.textContent = t;
                sel.appendChild(o);
            });
            sel.value = k.rezultat || '';
            sel.style.cssText = 'font-size:12px; padding:2px 4px;';
            if (!canDecide) sel.disabled = true;
            tdRez.appendChild(sel);
            tr.appendChild(tdRez);
            // заключение технолога
            const tdZakl = document.createElement('td');
            tdZakl.style.cssText = 'padding:3px 6px; border-bottom:1px solid var(--border);';
            const inp = document.createElement('input');
            inp.type = 'text';
            inp.dataset.kartaId = k.id;
            inp.className = 'bk-karta-zakl';
            inp.value = k.zakluchenie || '';
            inp.placeholder = 'Заключение по карте...';
            inp.style.cssText = 'width:100%; font-size:12px; padding:2px 4px;';
            if (!canDecide) inp.disabled = true;
            tdZakl.appendChild(inp);
            tr.appendChild(tdZakl);
            tb.appendChild(tr);
        });
        if (!(karty || []).length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 7;
            td.style.cssText = 'padding:6px; color:var(--muted, #666);';
            td.textContent = 'Карты замеров не прикреплены (их добавляет контролёр на «Приемке ОТК»).';
            tr.appendChild(td);
            tb.appendChild(tr);
        }
        document.getElementById('btnKartyReshSave').disabled = !canDecide || !(karty || []).length;
        TehnologBraki._updateKartyItog(karty || []);
    },

    // Итог по картам (подсказка под таблицей): сколько бракуется при текущих решениях
    _updateKartyItog(karty) {
        const el = document.getElementById('bkKartyItog');
        const brakKarty = (karty || []).filter(k => k.rezultat === 'brak');
        if (!brakKarty.length) {
            el.textContent = 'Поштучная карта — брак подетально; групповая — вся партия.';
            return;
        }
        const gpTotal = (TehnologBraki._brakCard?.brak)
            ? (Number(TehnologBraki._brakCard.brak.kolvo_no_br || 0) + Number(TehnologBraki._brakCard.brak.kolvo_yes_br || 0))
            : 0;
        let sum = 0;
        const parts = brakKarty.map(k => {
            const s = k.tip_karty === 'gruppovaya' ? gpTotal : Number(k.kolvo_sht) || 0;
            sum += s;
            return `${k.nomer_zamera}: ${k.tip_karty === 'gruppovaya' ? 'вся партия (' + gpTotal + ' шт)' : (s + ' шт')}`;
        });
        el.textContent = 'Брак по картам: ' + Math.min(sum, gpTotal) + ' шт (' + parts.join('; ') + ')';
    },

    // Сохранение решений и заключений по картам (батч) + пересчёт количества
    async saveKartyResheniya() {
        if (!TehnologBraki._brakCard?.brak) { toast('Выберите брак', 'warning'); return; }
        const idBraka = TehnologBraki._brakCard.brak.id_braka;
        const resheniya = Array.from(document.querySelectorAll('#bkKartyTable tbody tr'))
            .map(tr => {
                const sel = tr.querySelector('.bk-karta-rez');
                const inp = tr.querySelector('.bk-karta-zakl');
                return sel ? { id: sel.dataset.kartaId, rezultat: sel.value, zakluchenie: inp ? inp.value : '' } : null;
            })
            .filter(Boolean);
        if (!resheniya.length) { toast('Карты замеров не прикреплены', 'warning'); return; }
        const r = await api('POST', `/api/braki/${idBraka}/karty/resheniya`, { resheniya });
        if (r.error) { toast('❌ ' + r.error, 'error'); return; }
        toast(`Решения по картам сохранены (${r.saved}); количество брака пересчитано`);
        await TehnologBraki._loadBrakCard(idBraka);
        await TehnologBraki.loadBrakiQueue();
    },

    // Замеры старого формата (otk_zamery) — read-only для ранее созданных браков
    _renderOldZamery(list) {
        const fs = document.getElementById('fsBkOldZamery');
        const wrap = document.getElementById('bkOldZameryList');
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

    _clearBrakTab() {
        set('bkFirma', ''); set('bkChertezh', ''); set('bkZab', '');
        set('bkStatus', ''); set('bkKontroler', ''); set('bkDataZamera', '');
        set('bkKomment', '');
        document.querySelector('#bkKartyTable tbody').innerHTML = '';
        document.getElementById('btnKartyReshSave').disabled = true;
        document.getElementById('bkKartyItog').textContent =
            'Поштучная карта — брак подетально; групповая — вся партия.';
        document.getElementById('fsBkOldZamery').style.display = 'none';
        document.getElementById('bkOldZameryList').textContent = '';
        document.getElementById('bkFilesList').textContent = 'Файлы появятся после выбора брака.';
        document.getElementById('bkHistoryList').textContent = 'История появится после выбора брака.';
    },

    // ========================================================================
    // WEBSOCKET
    // ========================================================================
    async onWsChange(msg) {
        if (msg.table === 'resheniya_tehnologa') {
            // [ПОСТАВКА 031] выбранное решение удалено другим пользователем — сброс формы
            if (msg.action === 'delete' && msg.id === TehnologBraki._selectedId) {
                TehnologBraki._resetToEditMode();
            }
            await TehnologBraki.loadResheniya();
            if (TehnologBraki._selectedId && msg.id === TehnologBraki._selectedId) {
                state.tables.resheniya.selectById(TehnologBraki._selectedId);
                const row = state.tables.resheniya.data.find(x => x.id === TehnologBraki._selectedId);
                if (row) await TehnologBraki.onSelect(row);
            }
        }
        if (msg.table === 'braki') await TehnologBraki.loadBrakiQueue();
    }
};
