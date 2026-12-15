// ==== [ПОСТАВКА 002] Чат «переписка с технологом» по запросу КП — страница ТЕХНОЛОГА ====
// ============================================================
// public/js/modules/zaprosChatTech.js
// Логика страницы «Вопросы технологу — ответы (запросы КП)»
// (public/pages/zapros-chat-tech.html). Точка входа — app-zapros-chat-tech.js.
//
// Слева — все запросы, по которым есть вопросы в переписке
// (по умолчанию только те, где есть неотвеченные). Справа — информация
// по запросу (№ зап. От., перечень деталей, ссылка от технолога),
// виртуальная таблица переписки (вопрос | дата вопроса | ответ) и форма
// ответа. Ответ сохраняется в chat_zapros_kp и уходит обратным письмом
// по адресу отправителя вопроса (email_obratny).
// [ПОСТАВКА 003] К ответу можно приложить изображения: перетаскивание
// на форму, вставка из буфера (Ctrl+V) и кнопка «📎 Изображение»;
// сжатие — на клиенте (chat-images.js), сервер кладёт файлы в
// public/переписка/… и вкладывает их в обратное письмо. Ответ может
// состоять только из изображений. Миниатюры изображений вопроса видны
// прямо в форме ответа; клик по миниатюре — лайтбокс.
// [T121] 1) Блок «Вопрос — ответ» объединён: бывшие #techSelected
//        (полный текст пары) и форма ответа дублировали вопрос и его
//        изображения. Теперь один fieldset: вопрос и его изображения —
//        всегда; есть ответ — показываем ответ (#answerViewBlock),
//        нет — элементы добавления ответа (#answerEditBlock).
//        2) Фильтры списка запросов (как .filter-section на странице
//        «Запросы на коммерческие предложения»): поиск по вопросам и
//        ответам (q) и по №/наименованию детали запроса (det) —
//        серверная фильтрация /api/zapros-chat/tech-requests.
// ============================================================
import { api, toast } from '../common/utils.js';
import { FilterableTable } from '../common/filterable-table.js';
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
function firstLine(s, max = 80) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

export const ZaprosChatTech = {

    _zaprosId: null,
    _reqTable: null,      // список запросов (левая панель)
    _msgsTable: null,     // переписка выбранного запроса
    _selectedMsg: null,   // выбранный вопрос
    _imgs: [],            // [ПОСТАВКА 003] изображения нового ответа ({name, data, bytes})

    // ============================================================
    // ИНИЦИАЛИЗАЦИЯ
    // ============================================================
    async init() {
        // --- Таблица запросов с вопросами ---
        this._reqTable = new FilterableTable(
            document.getElementById('techRequestsTable'),
            [
                { key: 'n_zaprosa', label: '№ зап.', width: 70 },
                { key: 'data_form', label: 'От.', width: 90, formatter: (v) => fmtD(v) },
                { key: 'vsego_voprosov', label: 'Вопр.', width: 60 },
                {
                    key: 'bez_otveta', label: 'Без отв.', width: 70,
                    formatter: (v) => (parseInt(v) > 0)
                        ? { text: String(v), style: { color: '#cf222e', fontWeight: '700' } }
                        : { text: '0', style: { color: '#1a7f37' } }
                },
                { key: 'posledniy_vopros', label: 'Последний вопрос', width: 130, formatter: (v) => fmtDT(v) },
                { key: 'tehnolog_fio', label: 'Технолог', width: 150 }
            ],
            {
                idKey: 'id',
                apiUrl: '/api/zapros-chat/tech-requests',
                // [T123] фильтры -> query-параметры: КАЖДОЕ ПОЛЬЗОВАТЕЛЬСКОЕ
                // ПОЛЕ ФИЛЬТРУЕТСЯ ОТДЕЛЬНО (поля не сливаются):
                // vopros/otvet — вопрос/ответ переписки запроса,
                // ndet/naim — № чертежа/наименование деталей запроса
                filterFields: {
                    fltTechVopros: { dbField: 'vopros', type: 'text' },
                    fltTechOtvet: { dbField: 'otvet', type: 'text' },
                    fltTechNdet: { dbField: 'ndet', type: 'text' },
                    fltTechNaim: { dbField: 'naim', type: 'text' }
                },
                // Флажок «только без ответов»: клиентская фильтрация списка
                postProcess: (rows) => {
                    const only = document.getElementById('chkOnlyNoAnswer').checked;
                    return only ? (rows || []).filter(r => parseInt(r.bez_otveta) > 0) : (rows || []);
                },
                onSelect: (row) => this._selectZapros(row)
            }
        );

        // --- Таблица переписки выбранного запроса ---
        this._msgsTable = new FilterableTable(
            document.getElementById('techMsgs'),
            [
                {
                    key: 'vopros', label: 'Вопрос', width: 280,
                    // [ПОСТАВКА 003] 🖼N — у вопроса есть изображения
                    formatter: (v, row) => {
                        const n = (row && row.images_vopros || []).length;
                        return n
                            ? { text: `🖼${n} ${firstLine(v)}`, style: { color: '#0b57d0' } }
                            : firstLine(v);
                    }
                },
                { key: 'data_voprosa', label: 'Дата вопроса', width: 112, formatter: (v) => fmtDT(v) },
                { key: 'vopros_user', label: 'Автор вопроса', width: 130 },
                {
                    key: 'otvet', label: 'Ответ', width: 280,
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
                { key: 'data_otveta', label: 'Дата ответа', width: 112, formatter: (v) => fmtDT(v) }
            ],
            {
                idKey: 'id',
                onSelect: (row) => this._selectMsg(row)
            }
        );

        document.getElementById('btnTechRefresh').onclick = () => this.loadRequests();
        document.getElementById('chkOnlyNoAnswer').addEventListener('change', () => this.loadRequests());
        document.getElementById('btnSendAnswer').onclick = () => this.sendAnswer();

        // [T123] фильтры списка запросов: КАЖДОЕ ПОЛЕ ОТДЕЛЬНО — ввод ->
        // серверный запрос (applyFilters с debounce 300 мс), кнопки «×»
        // у каждого поля и «Сбросить все фильтры»
        const applyTechFilters = () => this._reqTable.applyFilters(this._readReqFilters());
        ['fltTechVopros', 'fltTechOtvet', 'fltTechNdet', 'fltTechNaim'].forEach((id) => {
            document.getElementById(id).addEventListener('input', applyTechFilters);
        });
        const bindTechClear = (btnId, fltId) => {
            document.getElementById(btnId).onclick = () => {
                document.getElementById(fltId).value = '';
                applyTechFilters();
            };
        };
        bindTechClear('btnClearTechVopros', 'fltTechVopros');
        bindTechClear('btnClearTechOtvet', 'fltTechOtvet');
        bindTechClear('btnClearTechNdet', 'fltTechNdet');
        bindTechClear('btnClearTechNaim', 'fltTechNaim');
        document.getElementById('btnClearTechFilters').onclick = () => {
            ['fltTechVopros', 'fltTechOtvet', 'fltTechNdet', 'fltTechNaim'].forEach((id) => {
                document.getElementById(id).value = '';
            });
            applyTechFilters();
        };

        // [ПОСТАВКА 003] прикрепление изображений к ответу
        this._bindImageTools();

        await this.loadRequests();

        // Живая синхронизация: новый вопрос от пользователя появляется сам
        const ws = getWs();
        if (ws) {
            ws.addEventListener('message', (e) => {
                try {
                    const m = JSON.parse(e.data);
                    if (m.type !== 'data_changed' || m.table !== 'chat_zapros_kp') return;
                    this.loadRequests();
                    if (this._zaprosId) this.loadMessages();
                } catch (_) { /* не WS-JSON — игнорируем */ }
            });
        }
    },

    // ============================================================
    // [ПОСТАВКА 003] ИЗОБРАЖЕНИЯ ОТВЕТА: кнопка + перетаскивание + Ctrl+V
    // ============================================================
    _bindImageTools() {
        const ta = document.getElementById('techAnswer');
        const fs = document.getElementById('answerFieldset');
        const input = document.getElementById('techImgInput');

        document.getElementById('btnTechImg').onclick = () => {
            if (ta.disabled) { toast('Ответ недоступен: сначала выберите неотвеченный вопрос', 'warning'); return; }
            input.click();
        };
        input.onchange = () => { this._addFiles(input.files); input.value = ''; };

        // Перетаскивание на форму ответа, вставка из буфера — в поле текста
        bindDropPaste({
            dropEl: fs,
            pasteEl: ta,
            onFiles: (files) => {
                if (ta.disabled) {
                    toast('Ответ недоступен: сначала выберите неотвеченный вопрос', 'warning');
                    return;
                }
                this._addFiles(files);
            }
        });
    },

    async _addFiles(files) {
        for (const f of Array.from(files || [])) {
            if (this._imgs.length >= CHAT_MAX_IMAGES) {
                toast(`Не больше ${CHAT_MAX_IMAGES} изображений на ответ`, 'warning');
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
        renderNewImages(document.getElementById('techImgPreviews'), this._imgs, (i) => {
            this._imgs.splice(i, 1);
            this._renderImgs();
        });
    },

    // ============================================================
    // СПИСОК ЗАПРОСОВ (левая панель)
    // ============================================================
    // [T123] текущие значения фильтров списка — всегда из DOM, поэтому
    // обновления по кнопке ⟳ и по ws не сбрасывают фильтры
    _readReqFilters() {
        return {
            fltTechVopros: (document.getElementById('fltTechVopros').value || '').trim(),
            fltTechOtvet: (document.getElementById('fltTechOtvet').value || '').trim(),
            fltTechNdet: (document.getElementById('fltTechNdet').value || '').trim(),
            fltTechNaim: (document.getElementById('fltTechNaim').value || '').trim()
        };
    },

    async loadRequests() {
        try {
            await this._reqTable.loadImmediate(this._readReqFilters());
        } catch (e) {
            console.error('[ZaprosChatTech.loadRequests]', e);
            toast('Не удалось загрузить список запросов: ' + e.message, 'error');
        }
    },

    // ============================================================
    // ВЫБОР ЗАПРОСА -> инфо-блок + переписка
    // ============================================================
    async _selectZapros(row) {
        this._zaprosId = row ? row.id : null;
        this._selectedMsg = null;
        this._resetAnswerForm();

        if (!this._zaprosId) return;

        document.getElementById('techChatTitle').textContent =
            `Запрос № ${row.n_zaprosa} от ${fmtD(row.data_form)} — вопросы и ответы`;
        document.getElementById('techEmptyHint').style.display = 'none';

        // Инфо-блок по запросу (запрос + детали + ссылка)
        try {
            const info = await api('GET', `/api/zapros-chat/info?id_zaprosa_kp=${encodeURIComponent(this._zaprosId)}`);
            this._renderInfo(info);
        } catch (e) {
            console.error('[ZaprosChatTech._selectZapros]', e);
            toast('Не удалось загрузить данные запроса: ' + e.message, 'error');
        }

        await this.loadMessages();
    },

    _renderInfo(info) {
        const fs = document.getElementById('techInfoFieldset');
        if (!info || !info.zapros) { fs.style.display = 'none'; return; }
        fs.style.display = '';

        const z = info.zapros;
        document.getElementById('techNomer').textContent = `№ ${z.n_zaprosa} от ${fmtD(z.data_form)}`;
        document.getElementById('techTech').textContent = z.tehnolog_fio
            ? `${z.tehnolog_fio}${z.tehnolog_email ? ' (' + z.tehnolog_email + ')' : ''}`
            : '— не назначен —';

        const detaliEl = document.getElementById('techDetali');
        detaliEl.innerHTML = '';
        if (!info.detali || !info.detali.length) {
            detaliEl.innerHTML = '<div class="det-empty">(состав запроса пуст)</div>';
        } else {
            info.detali.forEach(det => {
                const div = document.createElement('div');
                div.className = 'det-row';
                div.textContent = `${det.nomer_chertezha || '—'} — ${det.osn_naimenovanie || '—'}` +
                    (det.plan_god_kolvo ? ` (кол-во: ${det.plan_god_kolvo})` : '');
                detaliEl.appendChild(div);
            });
        }

        const ssylkaEl = document.getElementById('techSsylka');
        ssylkaEl.innerHTML = '';
        const url = String(z.ssylka_na_chertezh || '').trim();
        if (url) {
            const a = document.createElement('a');
            a.href = url;
            a.target = '_blank';
            a.rel = 'noopener';
            a.textContent = url;
            ssylkaEl.appendChild(a);
        } else {
            ssylkaEl.innerHTML = '<span style="color: var(--muted); font-style: italic;">не указана</span>';
        }
    },

    // ============================================================
    // ПЕРЕПИСКА ВЫБРАННОГО ЗАПРОСА
    // ============================================================
    async loadMessages() {
        if (!this._zaprosId) return;
        try {
            const rows = await api('GET', `/api/zapros-chat/messages?id_zaprosa_kp=${encodeURIComponent(this._zaprosId)}`);
            this._msgsTable.setData(Array.isArray(rows) ? rows : []);
        } catch (e) {
            console.error('[ZaprosChatTech.loadMessages]', e);
            toast('Не удалось загрузить переписку: ' + e.message, 'error');
        }
    },

    // ============================================================
    // ВЫБОР ВОПРОСА -> форма ответа (только для неотвеченных)
    // ============================================================
    // [T121] Выбор вопроса -> единый блок «Вопрос — ответ»:
    //   вопрос и его изображения показываются всегда (один раз);
    //   есть ответ -> #answerViewBlock (текст + изображения ответа),
    //                элементы добавления ответа скрыты;
    //   ответа нет -> #answerEditBlock (текст, изображения, отправка).
    _selectMsg(row) {
        this._selectedMsg = row || null;

        const fs = document.getElementById('answerFieldset');
        const qText = document.getElementById('answerQuestionText');
        const view = document.getElementById('answerViewBlock');
        const viewHead = document.getElementById('answerViewHead');
        const viewText = document.getElementById('answerViewText');
        const edit = document.getElementById('answerEditBlock');
        const ta = document.getElementById('techAnswer');
        const btn = document.getElementById('btnSendAnswer');
        const qImgsBox = document.getElementById('techQImages'); // [ПОСТАВКА 003]
        const aImgsBox = document.getElementById('techAImages'); // [ПОСТАВКА 003]

        this._imgs = [];        // [ПОСТАВКА 003] черновик ответа очищается
        this._renderImgs();

        if (!row) { fs.style.display = 'none'; return; }
        fs.style.display = '';

        // Вопрос и его изображения — один раз, в едином блоке
        qText.textContent = String(row.vopros || '');
        renderSavedImages(qImgsBox, row.images_vopros || []);

        const answered = !!(row.otvet && String(row.otvet).trim())
            || ((row.images_otvet || []).length > 0); // [ПОСТАВКА 003] ответ был картинками
        if (answered) {
            // [T121] есть ответ — показываем ответ, форма добавления скрыта
            edit.style.display = 'none';
            view.style.display = 'block'; // [T122] CSS держит display:none — '' не показывает блок
            viewHead.textContent =
                `Ответ (${fmtDT(row.data_otveta)})${row.otvet_user ? ' — ' + row.otvet_user : ''}:`;
            viewText.textContent = String(row.otvet || '');
            renderSavedImages(aImgsBox, row.images_otvet || []);
            ta.value = '';
            ta.placeholder = 'На этот вопрос уже есть ответ — повторный ответ невозможен';
            ta.disabled = true;   // защищает и drag&drop на fieldset
            btn.disabled = true;
        } else {
            // [T121] ответа нет — показываем элементы добавления ответа
            view.style.display = 'none';
            edit.style.display = '';
            ta.value = '';
            ta.placeholder = 'Текст ответа (сохранится в переписке и уйдёт обратным письмом отправителю вопроса). Можно приложить изображения — перетащить на форму, вставить Ctrl+V или кнопкой «📎 Изображение»';
            ta.disabled = false;
            btn.disabled = false;
            ta.focus();
        }
    },

    _resetAnswerForm() {
        document.getElementById('answerFieldset').style.display = 'none';
        document.getElementById('answerQuestionText').textContent = '';
        document.getElementById('techAnswer').value = '';
        document.getElementById('techAnswer').disabled = false;
        document.getElementById('btnSendAnswer').disabled = true;
        // [ПОСТАВКА 003] черновик изображений и миниатюры вопроса — очистить
        this._imgs = [];
        this._renderImgs();
        renderSavedImages(document.getElementById('techQImages'), []);
        // [T121] скрыть обе ветви единого блока и очистить view-содержимое
        document.getElementById('answerViewBlock').style.display = 'none';
        document.getElementById('answerViewHead').textContent = '';
        document.getElementById('answerViewText').textContent = '';
        document.getElementById('answerEditBlock').style.display = 'none';
        renderSavedImages(document.getElementById('techAImages'), []);
        // Переписка очищается — запрос снят с выбора
        this._msgsTable.setData([]);
    },

    // [T121] Отдельный показ полного текста пары «вопрос/ответ» удалён —
    // единый блок «Вопрос — ответ» рисует _selectMsg (см. выше).

    // ============================================================
    // ОТПРАВКА ОТВЕТА (сохранение + обратное письмо отправителю)
    // ============================================================
    async sendAnswer() {
        const btn = document.getElementById('btnSendAnswer');
        const ta = document.getElementById('techAnswer');
        const text = ta.value.trim();

        if (!this._selectedMsg) { toast('Сначала выберите вопрос в переписке', 'warning'); return; }
        // [ПОСТАВКА 003] ответ может состоять только из изображений
        if (!text && !this._imgs.length) { toast('Введите текст ответа или приложите изображение', 'warning'); return; }

        // Автор ответа — текущий пользователь системы
        let otvetUser = '';
        try {
            const user = JSON.parse(localStorage.getItem('auth_user') || 'null');
            otvetUser = (user && (user.fio || user.login)) || '';
        } catch (_) { /* нет данных — не критично */ }

        btn.disabled = true;
        try {
            // [ПОСТАВКА 003] изображения едут вместе с ответом (dataURL)
            const r = await api('POST', '/api/zapros-chat/answer', {
                id: this._selectedMsg.id,
                otvet: text,
                otvetUser,
                images: this._imgs.map(im => ({ name: im.name, data: im.data }))
            });
            if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }

            const imgPart = r.imgSaved ? `, изображений: ${r.imgSaved}` : '';
            if (r.pismoOk) {
                toast('Ответ сохранён, письмо отправлено отправителю вопроса' + imgPart);
            } else {
                toast('Ответ сохранён, но письмо НЕ отправлено (' + r.pismo + ')' + imgPart, 'warning');
            }
            if (r.imgSkipped) {
                toast(`Не принято изображений: ${r.imgSkipped} (неподдерживаемый формат или размер)`, 'warning');
            }
            ta.value = '';
            this._imgs = [];   // [ПОСТАВКА 003] черновик очищен
            this._renderImgs();
            this._selectedMsg = null;
            // [T121] единый блок «Вопрос — ответ» скрывается целиком
            // (обе ветви) и очищается — как раньше скрывались форма и #techSelected
            this._resetAnswerForm();
            await Promise.all([this.loadMessages(), this.loadRequests()]);
        } catch (e) {
            console.error('[ZaprosChatTech.sendAnswer]', e);
            toast('Ошибка отправки: ' + e.message, 'error');
        } finally {
            btn.disabled = false;
        }
    }
};
