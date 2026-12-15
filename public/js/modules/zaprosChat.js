// ==== [ПОСТАВКА 002] Чат «переписка с технологом» по запросу КП — страница ПОЛЬЗОВАТЕЛЯ ====
// ============================================================
// public/js/modules/zaprosChat.js
// Логика страницы «Переписка с технологом (запросы КП)»
// (public/pages/zapros-chat.html). Точка входа — app-zapros-chat.js.
//
// Верхний блок — информация по запросу (№ зап. От., перечень деталей,
// ссылка от технолога на черт. и 3D мод.), ниже — виртуальная таблица
// переписки (вопрос | дата вопроса | ответ | дата ответа) и форма нового
// вопроса. Вопрос сохраняется в chat_zapros_kp, письмо технологу отправляет
// сервер (см. src/routes/chatZaprosRoutes.js). Ответ технолога появляется
// в переписке автоматически (WebSocket data_changed / кнопка «⟳ Обновить»).
// [ПОСТАВКА 003] К вопросу можно приложить изображения: перетаскивание
// на форму, вставка из буфера (Ctrl+V) и кнопка «📎 Изображение»;
// сжатие — на клиенте (chat-images.js), сервер кладёт файлы в
// public/переписка/… и вкладывает их в письмо технологу.
// [T124] Режимы страницы — стандартная концепция страниц приложения:
// клик по ЗАГОЛОВКУ таблицы — режим нового вопроса (видима форма нового
// вопроса, кнопка «📤 Отправить вопрос» и есть добавление вопроса), клик
// по СТРОКЕ — режим просмотра записи (полный текст и изображения).
// Кнопки «➕» и «✎» убраны; «✖» удаляет запись ЦЕЛИКОМ: вопрос + ответ
// + все прикреплённые файлы (независимо от наличия ответа).
// [T125] Блок фильтров списка запросов — как на странице «Вопросы
// технологу — ответы», КАЖДОЕ ПОЛЕ ОТДЕЛЬНО (вопрос / ответ переписки,
// № детали / наименование деталей запроса); «Сбросить все фильтры» —
// в постоянно видимой шапке блока, слева от кнопки сворачивания.
// Перечень деталей — виртуальный селект (как #pOsnastka на странице
// «Формирование плана производства»): выбор детали вставляет строку
// «№ чертежа — наименование» в текст вопроса в позицию курсора.
// ============================================================
import { api, toast } from '../common/utils.js';
import { FilterableTable } from '../common/filterable-table.js';
// [ПОСТАВКА 029] состояние переключателя «Кир→Лат» (как в filterable-table.js):
// выключен — серверу шлётся hg=0 (строгий поиск без гомоглифов)
import { isEnabled as hgEnabled } from '../common/homoglyph-helper.js';
// [T125] перечень деталей — виртуальный селект (как #pOsnastka на плане)
import { VirtualSelect } from '../common/virtual-select.js';
import { getWs } from '../common/websocket.js';
// [ПОСТАВКА 003] изображения в переписке
import { CHAT_MAX_IMAGES, compressImageFile, bindDropPaste, renderNewImages, renderSavedImages }
    from '../common/chat-images.js';

// 'YYYY-MM-DD HH:MM:SS' -> 'DD.MM.YYYY HH:MM'
function fmtDT(s) {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}` : '';
}
// 'YYYY-MM-DD' -> 'DD.MM.YYYY'
function fmtD(s) {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}
// Первая строка + «…» для ячейки таблицы
function firstLine(s, max = 90) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

export const ZaprosChat = {

    _zaprosId: null,
    _info: null,          // { zapros, detali } с сервера
    _msgsTable: null,
    _imgs: [],            // [ПОСТАВКА 003] изображения нового вопроса ({name, data, bytes})
    // [T124] выделенная запись переписки (режим просмотра); null — режим
    // нового вопроса (видима форма вопроса). Режим определяется самим
    // фактом выделения записи.
    _selectedRow: null,
    _chatAvailable: false, // чат доступен: запрос выбран и ссылка сохранена
    _detaliSelect: null,   // [T125] VirtualSelect перечня деталей (#chDetali)
    _detaliFor: '',        // [T125] запрос, для которого заполнен селект деталей
    _fltTimer: null,       // [T125] debounce ввода фильтров списка запросов

    // ============================================================
    // ИНИЦИАЛИЗАЦИЯ
    // ============================================================
    async init() {
        // Таблица переписки: вопрос | дата вопроса | ответ | дата ответа
        this._msgsTable = new FilterableTable(
            document.getElementById('chatMsgs'),
            [
                {
                    key: 'vopros', label: 'Вопрос', width: 330,
                    // [ПОСТАВКА 003] 🖼N — у вопроса есть изображения
                    formatter: (v, row) => {
                        const n = (row && row.images_vopros || []).length;
                        return n
                            ? { text: `🖼${n} ${firstLine(v)}`, style: { color: '#0b57d0' } }
                            : firstLine(v);
                    }
                },
                { key: 'data_voprosa', label: 'Дата вопроса', width: 118, formatter: (v) => fmtDT(v) },
                {
                    key: 'otvet', label: 'Ответ', width: 330,
                    // [ПОСТАВКА 003] ответ может состоять только из изображений
                    formatter: (v, row) => {
                        const n = (row && row.images_otvet || []).length;
                        if (v && String(v).trim()) {
                            return n
                                ? { text: `🖼${n} ${firstLine(v)}`, style: { color: '#0b57d0' } }
                                : firstLine(v);
                        }
                        if (n) return { text: `🖼 ответ (${n} изобр.)`, style: { color: '#0b57d0' } };
                        return { text: '⏳ ожидает ответа', style: { color: '#bf8700', fontStyle: 'italic' } };
                    }
                },
                { key: 'data_otveta', label: 'Дата ответа', width: 118, formatter: (v) => fmtDT(v) }
            ],
            {
                idKey: 'id',
                onSelect: (row) => this._showSelected(row),
                // [T124] стандартный механизм страниц приложения: клик по
                // заголовку таблицы — режим добавления (новый вопрос)
                onHeaderClick: () => this.onHeaderClick()
            }
        );

        document.getElementById('btnChatRefresh').onclick = () => this.reload();
        document.getElementById('btnSendQuestion').onclick = () => this.sendQuestion();
        // [T124] удаление записи переписки целиком (вопрос + ответ + файлы);
        // кнопки «➕ Добавить» и «✎ Редактировать» убраны — добавление
        // выполняет «📤 Отправить вопрос» в форме нового вопроса
        document.getElementById('btnChatDel').onclick = () => this.deleteQuestion();

        // [ПОСТАВКА 003] прикрепление изображений к вопросу
        this._bindImageTools();

        // [T125] фильтры списка запросов (селектор #chZaprosSelect):
        // каждое поле отдельно, «Сбросить все фильтры» в шапке блока
        this._bindRequestFilters();

        // [T125] Перечень деталей — виртуальный селект (как #pOsnastka на
        // странице «Формирование плана производства»): серверный поиск по
        // деталям ТЕКУЩЕГО запроса (fixedParams), при новом выборе —
        // быстрая вставка «№ чертежа — наименование» в текст вопроса
        // по позиции курсора
        this._detaliSelect = new VirtualSelect({
            domId: 'chDetali',
            name: 'chDetali',
            apiUrl: '/api/zapros-chat/detali',
            valueKey: 'id',
            labelKey: 'osn_naimenovanie',
            displayFormat: (det) =>
                `${(det && det.nomer_chertezha) || '—'} — ${(det && det.osn_naimenovanie) || '—'}`,
            placeholder: '— выберите деталь — вставка в текст вопроса —',
            searchParam: 'search',
            fixedParams: () => ({ id_zaprosa_kp: this._zaprosId || '' }),
            onChange: (id, det) => this._insertDetaliText(det)
        });

        // Выбор запроса (страница открыта из меню, без ?id=)
        document.getElementById('chZaprosSelect').addEventListener('change', (e) => {
            this._zaprosId = e.target.value || null;
            this.reload();
        });

        // 1) id из URL (открытие кнопкой «💬 Чат с технологом» со страницы запросов)
        const urlId = new URLSearchParams(location.search).get('id');
        if (urlId) {
            this._zaprosId = urlId;
            document.getElementById('chSelectorRow').style.display = 'none';
        } else {
            // 2) без параметра — предлагаем выбрать запрос из доступных.
            // [T125] Фикс: строка селектора скрыта inline
            // (style="display: none") и прежде никогда не показывалась —
            // при открытии страницы из меню селектор и блок фильтров
            // оставались невидимыми
            document.getElementById('chSelectorRow').style.display = 'flex';
            await this._fillSelector();
        }

        await this.reload();

        // Живая синхронизация: ответ технолога появляется в переписке сам
        const ws = getWs();
        if (ws) {
            ws.addEventListener('message', (e) => {
                try {
                    const m = JSON.parse(e.data);
                    if (m.type === 'data_changed' && m.table === 'chat_zapros_kp' && this._zaprosId) {
                        this.loadMessages();
                    }
                } catch (_) { /* не WS-JSON — игнорируем */ }
            });
        }
    },

    // ============================================================
    // [ПОСТАВКА 003] ИЗОБРАЖЕНИЯ ВОПРОСА: кнопка + перетаскивание + Ctrl+V
    // ============================================================
    _bindImageTools() {
        const ta = document.getElementById('chNewQuestion');
        const fs = document.getElementById('newQuestionFieldset');
        const input = document.getElementById('chImgInput');

        document.getElementById('btnChatImg').onclick = () => {
            if (ta.disabled) { toast('Сначала выберите запрос (чат должен быть доступен)', 'warning'); return; }
            input.click();
        };
        input.onchange = () => { this._addFiles(input.files); input.value = ''; };

        // Перетаскивание на форму вопроса, вставка из буфера — в поле текста
        bindDropPaste({
            dropEl: fs,
            pasteEl: ta,
            onFiles: (files) => {
                if (ta.disabled || !this._zaprosId) {
                    toast('Сначала выберите запрос (чат должен быть доступен)', 'warning');
                    return;
                }
                this._addFiles(files);
            }
        });
    },

    async _addFiles(files) {
        for (const f of Array.from(files || [])) {
            if (this._imgs.length >= CHAT_MAX_IMAGES) {
                toast(`Не больше ${CHAT_MAX_IMAGES} изображений на вопрос`, 'warning');
                break;
            }
            try {
                this._imgs.push(await compressImageFile(f));
            } catch (e) {
                toast('Не удалось обработать изображение: ' + e.message, 'error');
            }
        }
        this._renderImgs();
    },

    _renderImgs() {
        renderNewImages(document.getElementById('chImgPreviews'), this._imgs, (i) => {
            this._imgs.splice(i, 1);
            this._renderImgs();
        });
    },

    // ============================================================
    // [T125] БЫСТАЯ ВСТАВКА ДЕТАЛИ В ТЕКСТ ВОПРОСА
    // При новом выборе в виртуальном селекте деталей (#chDetali) строка
    // «№ чертежа — наименование» вставляется в #chNewQuestion В ПОЗИЦИЮ
    // КУРСОРА (selectionStart/End), курсор остаётся после вставленного.
    // ============================================================
    _insertDetaliText(det) {
        const ta = document.getElementById('chNewQuestion');
        if (ta.disabled) {
            toast('Сначала выберите запрос (чат должен быть доступен)', 'warning');
            return;
        }
        const text = `${(det && det.nomer_chertezha) || '—'} — ${(det && det.osn_naimenovanie) || '—'}`;
        const len = ta.value.length;
        const start = (typeof ta.selectionStart === 'number') ? Math.min(ta.selectionStart, len) : len;
        const end = (typeof ta.selectionEnd === 'number') ? Math.min(ta.selectionEnd, len) : len;
        if (typeof ta.setRangeText === 'function') {
            ta.setRangeText(text, start, end, 'end');
        } else {
            // запасной путь (старые браузеры/jsdom): ручная сборка строки
            ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
            ta.selectionStart = ta.selectionEnd = start + text.length;
        }
        ta.focus();
        ta.selectionStart = ta.selectionEnd = start + text.length;
    },

    // ============================================================
    // ВЫБОР ЗАПРОСА БЕЗ ПАРАМЕТРА ?id=
    // ============================================================
    // ============================================================
    // [T125] ФИЛЬТРЫ СПИСКА ЗАПРОСОВ (селектор #chZaprosSelect)
    // КАЖДОЕ ПОЛЕ ФИЛЬТРУЕТСЯ ОТДЕЛЬНО (поля не сливаются): вопрос /
    // ответ переписки запроса, № чертежа / наименование деталей запроса —
    // те же параметры vopros/otvet/ndet/naim, что и на странице
    // технолога (T123). Ввод -> серверный запрос (debounce 300 мс),
    // «×» у каждого поля, «Сбросить все фильтры» (#btnClearTechFilters —
    // в шапке .filters-header, видна всегда). «⟳»/ws фильтры не сбрасывают:
    // значения каждый раз читаются из DOM.
    // ============================================================
    _bindRequestFilters() {
        const FLTS = ['fltChatVopros', 'fltChatOtvet', 'fltChatNdet', 'fltChatNaim'];
        const apply = () => {
            clearTimeout(this._fltTimer);
            this._fltTimer = setTimeout(() => this._fillSelector(), 300);
        };
        FLTS.forEach((id) => {
            document.getElementById(id).addEventListener('input', apply);
        });
        const bindClear = (btnId, fltId) => {
            document.getElementById(btnId).onclick = () => {
                document.getElementById(fltId).value = '';
                this._fillSelector();
            };
        };
        bindClear('btnClearChatVopros', 'fltChatVopros');
        bindClear('btnClearChatOtvet', 'fltChatOtvet');
        bindClear('btnClearChatNdet', 'fltChatNdet');
        bindClear('btnClearChatNaim', 'fltChatNaim');
        document.getElementById('btnClearTechFilters').onclick = () => {
            FLTS.forEach((id) => { document.getElementById(id).value = ''; });
            this._fillSelector();
        };
    },

    async _fillSelector() {
        const sel = document.getElementById('chZaprosSelect');
        // [T125] фильтры — каждое поле отдельным параметром; пустые не едут
        const sp = new URLSearchParams();
        const flt2param = {
            fltChatVopros: 'vopros', fltChatOtvet: 'otvet',
            fltChatNdet: 'ndet', fltChatNaim: 'naim'
        };
        for (const [id, param] of Object.entries(flt2param)) {
            const el = document.getElementById(id);
            const v = el ? String(el.value || '').trim() : '';
            if (v) sp.append(param, v);
        }
        // [ПОСТАВКА 029] переключатель «Кир→Лат» выключен — строгий режим
        if (!hgEnabled()) sp.append('hg', '0');
        const qs = sp.toString();
        try {
            const rows = await api('GET', '/api/zapros-chat/available' + (qs ? '?' + qs : ''));
            sel.innerHTML = '<option value="">— выберите запрос —</option>';
            (rows || []).forEach(z => {
                const opt = document.createElement('option');
                opt.value = z.id;
                opt.textContent = `№ ${z.n_zaprosa} от ${fmtD(z.data_form)}` +
                    (z.tehnolog_fio ? ` — техн.: ${z.tehnolog_fio}` : '');
                sel.appendChild(opt);
            });
            // [T125] вернуть выделение, если выбранный запрос остался в списке
            if (this._zaprosId) sel.value = String(this._zaprosId);
        } catch (e) {
            console.error('[ZaprosChat._fillSelector]', e);
            sel.innerHTML = '<option value="">— не удалось загрузить список —</option>';
        }
    },

    // ============================================================
    // ЗАГРУЗКА: инфо-блок + переписка
    // ============================================================
    async reload() {
        this._showSelected(null);
        if (!this._zaprosId) {
            this._renderInfo(null);
            this._msgsTable.setData([]);
            return;
        }
        await Promise.all([this.loadInfo(), this.loadMessages()]);
    },

    async loadInfo() {
        try {
            this._info = await api('GET', `/api/zapros-chat/info?id_zaprosa_kp=${encodeURIComponent(this._zaprosId)}`);
            this._renderInfo(this._info);
        } catch (e) {
            console.error('[ZaprosChat.loadInfo]', e);
            toast('Не удалось загрузить данные запроса: ' + e.message, 'error');
        }
    },

    _renderInfo(info) {
        const nomerEl = document.getElementById('chNomer');
        const techEl = document.getElementById('chTech');
        const ssylkaEl = document.getElementById('chSsylka');
        const noteEl = document.getElementById('chLockedNote');
        const questionTa = document.getElementById('chNewQuestion');

        if (!info || !info.zapros) {
            nomerEl.textContent = '—';
            techEl.textContent = '—';
            // [T125] селект деталей: очистить прошлый выбор; список
            // недоступен, пока запрос не выбран
            this._detaliSelect.clear();
            this._detaliFor = '';
            this._detaliSelect.container.disabled = true;
            ssylkaEl.innerHTML = '<span class="empty-text">—</span>';
            noteEl.style.display = 'none';
            this._chatAvailable = false;
            questionTa.disabled = true;
            this._imgs = [];  // [ПОСТАВКА 003] черновик вопроса очищается
            this._renderImgs();
            this._updateButtons();
            return;
        }

        const z = info.zapros;
        nomerEl.textContent = `№ ${z.n_zaprosa} от ${fmtD(z.data_form)}`;
        techEl.textContent = z.tehnolog_fio
            ? `${z.tehnolog_fio}${z.tehnolog_email ? ' (' + z.tehnolog_email + ')' : ''}`
            : '— не назначен —';

        // [T125] Перечень деталей — виртуальный селект: при смене запроса
        // очищаем прошлый выбор (список перечитается при открытии — поиск
        // уходит с новым fixedParams id_zaprosa_kp)
        if (this._detaliFor !== String(this._zaprosId || '')) {
            this._detaliSelect.clear();
            this._detaliFor = String(this._zaprosId || '');
        }

        // Ссылка от технолога (шаг 2) — чат доступен только когда она сохранена
        const url = String(z.ssylka_na_chertezh || '').trim();
        ssylkaEl.innerHTML = '';
        if (url) {
            const a = document.createElement('a');
            a.href = url;
            a.target = '_blank';
            a.rel = 'noopener';
            a.textContent = url;
            ssylkaEl.appendChild(a);
            noteEl.style.display = 'none';
            this._chatAvailable = true;
            questionTa.disabled = false;
        } else {
            ssylkaEl.innerHTML = '<span class="empty-text">не указана</span>';
            noteEl.style.display = 'block';
            this._chatAvailable = false;
            questionTa.disabled = true;
            this._imgs = [];  // [ПОСТАВКА 003] черновик вопроса очищается
            this._renderImgs();
        }
        // [T125] селект деталей доступен вместе с формой вопроса
        this._detaliSelect.container.disabled = !this._chatAvailable;
        this._updateButtons();
    },

    async loadMessages() {
        if (!this._zaprosId) return;
        try {
            const rows = await api('GET', `/api/zapros-chat/messages?id_zaprosa_kp=${encodeURIComponent(this._zaprosId)}`);
            this._msgsTable.setData(Array.isArray(rows) ? rows : []);
        } catch (e) {
            console.error('[ZaprosChat.loadMessages]', e);
            toast('Не удалось загрузить переписку: ' + e.message, 'error');
        }
    },

    // ============================================================
    // ПОЛНЫЙ ТЕКСТ ВЫБРАННОЙ ПАРЫ ВОПРОС/ОТВЕТ
    // ============================================================
    _showSelected(row) {
        const box = document.getElementById('chSelected');
        box.innerHTML = '';
        this._selectedRow = row || null;   // [T124] есть запись — просмотр
        // [T124] есть запись — показываем просмотр и скрываем форму вопроса;
        // записи нет — режим нового вопроса (черновик НЕ трогаем: сюда
        // приходит и обновление данных, чтобы не терять ввод пользователя)
        this._setMode(!!row);
        if (!row) return;

        const mk = (cls, text) => {
            const d = document.createElement('div');
            d.className = cls;
            d.textContent = text;
            return d;
        };

        box.appendChild(mk('sel-head',
            `Вопрос (${fmtDT(row.data_voprosa)})${row.vopros_user ? ' — ' + row.vopros_user : ''}:`));
        box.appendChild(mk('', String(row.vopros || '')));

        // [ПОСТАВКА 003] изображения вопроса — миниатюры с лайтбоксом
        const qImgs = document.createElement('div');
        qImgs.className = 'chat-saved-imgs';
        renderSavedImages(qImgs, row.images_vopros || []);
        box.appendChild(qImgs);

        if (row.otvet && String(row.otvet).trim()) {
            box.appendChild(mk('sel-head',
                `Ответ (${fmtDT(row.data_otveta)})${row.otvet_user ? ' — ' + row.otvet_user : ''}:`));
            box.appendChild(mk('', String(row.otvet)));
            // [ПОСТАВКА 003] изображения ответа
            const aImgs = document.createElement('div');
            aImgs.className = 'chat-saved-imgs';
            renderSavedImages(aImgs, row.images_otvet || []);
            box.appendChild(aImgs);
        } else if ((row.images_otvet || []).length) {
            box.appendChild(mk('sel-head',
                `Ответ (${fmtDT(row.data_otveta)})${row.otvet_user ? ' — ' + row.otvet_user : ''}:`));
            const aImgs = document.createElement('div');
            aImgs.className = 'chat-saved-imgs';
            renderSavedImages(aImgs, row.images_otvet);
            box.appendChild(aImgs);
        } else {
            box.appendChild(mk('sel-head', 'Ответ: ещё не получен — вопрос отправлен технологу.'));
        }
    },

    // ============================================================
    // [T124] РЕЖИМЫ СТРАНИЦЫ И УДАЛЕНИЕ ЗАПИСИ
    // Клик по заголовку таблицы (стандартный onHeaderClick) — режим
    // нового вопроса: видима #newQuestionFieldset, скрыт #chSelected.
    // Клик по строке — режим просмотра: видима #chSelected, скрыта форма.
    // ============================================================
    hasAnswer(row) {
        return !!(row && ((row.otvet && String(row.otvet).trim())
            || (row.images_otvet || []).length > 0));
    },

    // Переключение видимых блоков: view=true — просмотр записи,
    // view=false — форма нового вопроса
    _setMode(view) {
        const viewBlock = document.getElementById('chSelected');
        const formBlock = document.getElementById('newQuestionFieldset');
        if (view) {
            formBlock.style.display = 'none';
            viewBlock.style.display = 'block';
        } else {
            viewBlock.style.display = 'none';
            formBlock.style.display = 'block';
        }
        this._updateButtons();
    },

    // Состояние кнопок: «✖» активна для выделенной записи (неважно, есть
    // ответ или нет); «📤 Отправить вопрос» (= добавление вопроса) активна
    // в режиме нового вопроса, когда чат доступен
    _updateButtons() {
        const bd = document.getElementById('btnChatDel');
        bd.disabled = !this._selectedRow;
        bd.title = this._selectedRow
            ? 'Удалить выбранную запись целиком: вопрос, ответ и прикреплённые файлы'
            : 'Выберите запись в переписке';
        document.getElementById('btnSendQuestion').disabled =
            !!this._selectedRow || !this._chatAvailable;
    },

    // Клик по заголовку таблицы: начинаем новый вопрос — очистить черновик,
    // показать форму, скрыть просмотр записи, фокус в поле
    onHeaderClick() {
        this._selectedRow = null;
        document.getElementById('chNewQuestion').value = '';
        this._imgs = [];
        this._renderImgs();
        this._setMode(false);
        const ta = document.getElementById('chNewQuestion');
        if (!ta.disabled) ta.focus();
    },

    // ✖ Удалить выбранную запись ЦЕЛИКОМ: вопрос + ответ + все прикреплённые
    // изображения (записи БД и файлы на диске) — независимо от наличия ответа
    async deleteQuestion() {
        const row = this._selectedRow;
        if (!row) { toast('Выберите запись в переписке', 'warning'); return; }
        const what = this.hasAnswer(row)
            ? 'вопрос, ответ и прикреплённые файлы'
            : 'вопрос и прикреплённые файлы';
        if (!confirm(`Удалить запись (${fmtDT(row.data_voprosa)}) — ${what}?\n«${firstLine(row.vopros, 60)}»`)) return;
        try {
            const r = await api('DELETE', `/api/zapros-chat/question?id=${encodeURIComponent(row.id)}`);
            if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
            toast('Запись удалена: вопрос, ответ и файлы', 'warning');
            this._selectedRow = null;
            this._setMode(false);
            await this.loadMessages();
        } catch (e) {
            console.error('[ZaprosChat.deleteQuestion]', e);
            toast('Ошибка удаления: ' + e.message, 'error');
        }
    },

    // ============================================================
    // ОТПРАВКА ВОПРОСА
    // ============================================================
    async sendQuestion() {
        const btn = document.getElementById('btnSendQuestion');
        const ta = document.getElementById('chNewQuestion');
        const text = ta.value.trim();

        if (!this._zaprosId) { toast('Сначала выберите запрос', 'warning'); return; }
        // [ПОСТАВКА 003] вопрос может состоять только из изображений
        if (!text && !this._imgs.length) { toast('Введите текст вопроса или приложите изображение', 'warning'); return; }

        // Автор вопроса — текущий пользователь системы
        let voprosUser = '';
        try {
            const user = JSON.parse(localStorage.getItem('auth_user') || 'null');
            voprosUser = (user && (user.fio || user.login)) || '';
        } catch (_) { /* нет данных — не критично */ }

        btn.disabled = true;
        try {
            // [ПОСТАВКА 003] изображения едут вместе с вопросом (dataURL)
            const r = await api('POST', '/api/zapros-chat/question', {
                id_zaprosa_kp: this._zaprosId,
                vopros: text,
                voprosUser,
                images: this._imgs.map(im => ({ name: im.name, data: im.data }))
            });
            if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }

            const imgPart = r.imgSaved ? `, изображений: ${r.imgSaved}` : '';
            if (r.pismoOk) {
                toast('Вопрос сохранён, письмо технологу отправлено' + imgPart);
            } else {
                toast('Вопрос сохранён, но письмо НЕ отправлено (' + r.pismo + ')' + imgPart, 'warning');
            }
            if (r.imgSkipped) {
                toast(`Не принято изображений: ${r.imgSkipped} (неподдерживаемый формат или размер)`, 'warning');
            }
            ta.value = '';
            this._imgs = [];   // [ПОСТАВКА 003] черновик очищен
            this._renderImgs();
            await this.loadMessages();
        } catch (e) {
            console.error('[ZaprosChat.sendQuestion]', e);
            toast('Ошибка отправки: ' + e.message, 'error');
        } finally {
            this._updateButtons();   // [T124] вернуть кнопкам корректное состояние
        }
    }
};
