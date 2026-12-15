// ============================================================
// МОДУЛЬ: СТРОКИ-ЭТАПЫ (пользовательский режим)  [ПОСТАВКА 226]
// ============================================================
// Одна строка = пара шагов «отправка контрагенту + возврат от контрагента».
// Чтение таблицы:
//   колонка «Отправка»  → «пто: отправка заготовки (операции контрагента)»
//   колонка «Возврат»    → «контрагент: отправка на ТО (операции ПТО)»
// ✅ [ПОСТАВКА 229] фразы типов перевозок — ТОЛЬКО из справочника
//   transport_types (сервер отдаёт tp_out_name / tp_in_name в GET rows);
//   жёстких словарей на клиенте нет. «Возврат» = фраза получения из
//   справочника, в которой первое слово «получение» заменено на
//   «отправка» — единое правило для всех входящих типов без исключений.
// API:
//   POST   /api/routes/rows           — создать пару шагов
//   GET    /api/routes/rows?detId=    — проекция маршрута в строки
//   PUT    /api/routes/rows/<id_shag_out> — правка состава операций и комментариев
//   DELETE /api/routes/rows/<id_shag_out> — удаление строки (пары шагов)
// ✅ [ПОСТАВКА 226] кнопки ➕/💾/🗑 — в nav (только иконки, текст в тултипе);
//   «Сброс»/«Отмена» удалены; блок «Тип возврата» скрывается при правке строки.
// Чекбокс «Пользовательский режим» (usrModeToggle) показывает эту вкладку
// и скрывает старые; снятие — наоборот. Состояние запоминается
// в localStorage (ключ route-editor.usrMode).
import { api, toast, esc } from '../common/utils.js';
import { state } from '../common/state.js';
import { VirtualTable } from '../common/virtual-table.js';
// ✅ [ПОСТАВКА 221] категории и операции — из справочника (БД)
import { OperDictionary } from './operDictionary.js';

// Названия типов перевозок для чтения строк:
// ✅ [ПОСТАВКА 229] НИКАКИХ ЖЁСТКИХ ФРАЗ на клиенте — фразы берутся из
// справочника transport_types (сервер отдаёт их в GET /api/routes/rows
// как tp_out_name / tp_in_name; пользователь мог отредактировать
// фразы в справочнике — колонки следуют за ним автоматически).
//   «Отправка» — фраза отправки (OUT_*) из справочника, с маленькой буквы;
//   «Возврат»  — фраза получения (IN_*) из справочника, в которой первое
//                слово «получение» заменяется на «отправка» (всё, что
//                уходит от контрагента, — отправка; единое правило для
//                всех входящих типов без исключений):
//     «Получение готовой продукции»  → «отправка готовой продукции»
//     «Получение на TO»              → «отправка на TO»
//     «Получение полуфабриката …»     → «отправка полуфабриката …»
// Фраза отправки тоже начинается с «Отправка …» в справочнике — для
// единообразия чтения первую букву делаем строчной.
function tpOutPhrase(name) {
  return String(name || '—')
    .replace(/^Отправка/, 'отправка');
}
// Возврат от контрагента: фраза получения из справочника,
// «получение» → «отправка» (замена первого слова, строчная буква —
// единообразно с колонкой «Отправка»: «отправка на TO», «отправка
// готовой продукции», «отправка полуфабриката …»)
function tpInPhrase(name) {
  return String(name || '')
    .replace(/^[Пп]олучение/, 'отправка');
}

export const RouteRows = {
  curIdDet: null,
  complete: false,
  editingRow: null,   // строка, открытая для редактирования (или null)

  // ===== Инициализация (однократно при загрузке страницы) =====
  init() {
    const cols = [
      { key: 'nom_row',   label: '№',          width: '40px'  },
      { key: '_otpravka', label: 'Отправка',   width: '260px' },
      { key: '_vozvrat',  label: 'Возврат',    width: '260px' },
      { key: '_comment',  label: 'Комментарий', width: '200px' }
    ];
    state.tables.rows = new VirtualTable(
      document.getElementById('rowsTable'), cols,
      {
        idKey: 'nom_row',
        onSelect: r => RouteRows.onSelectRow(r),
        onHeaderClick: () => RouteRows.resetForm()
      }
    );

    // Смена категории → обновление списка операций (каждый слот независимо)
    document.getElementById('cmbKatRowExec').addEventListener('change', () => {
      OperDictionary.fillOperations('cmbKatRowExec', 'cmbOperRowExec');
    });
    document.getElementById('cmbKatRowPto').addEventListener('change', () => {
      OperDictionary.fillOperations('cmbKatRowPto', 'cmbOperRowPto');
    });

    // Слоты операций: «+ операция» переносит выбранное наименование в теги
    document.getElementById('btnAddOperExec').onclick = () => this.addOperToList('cmbOperRowExec', 'rowExecOps');
    document.getElementById('btnAddOperPto').onclick  = () => this.addOperToList('cmbOperRowPto', 'rowPtoOps');

    // Чекбокс «Пользовательский режим» — переключение видимости вкладок
    const chk = document.getElementById('usrModeToggle');
    chk.addEventListener('change', () => this.applyMode(chk.checked));

    // ✅ [ПОСТАВКА 226] кнопки строк-этапов — в nav (иконки, тултипы):
    //   ➕ Добавить (видна в режиме «новая строка»)
    //   💾 Сохранить (видна при правке строки)
    //   🗑 Удалить   (видна при правке строки)
    document.getElementById('btnRowAdd').onclick = () => this.addRow();
    document.getElementById('btnRowSave').onclick = () => this.saveRow();
    document.getElementById('btnRowDel').onclick = () => this.deleteRow();

    // Восстановить режим из прошлого визита (по умолчанию — выключен)
    const saved = localStorage.getItem('route-editor.usrMode') === '1';
    chk.checked = saved;
    this.applyMode(saved);
    this.resetForm();
  },

  // ===== Переключение «пользовательского режима» =====
  // Включён: видна только вкладка «Строки-этапы», «Шаги» и «Операции» скрыты.
  // Выключен: наоборот — как до поставки, новая вкладка скрыта.
  applyMode(on) {
    localStorage.setItem('route-editor.usrMode', on ? '1' : '0');
    const tabRowsBtn = document.getElementById('tabRowsBtn');
    const tabShagiBtn = document.querySelector('.tab[data-tab="tabShagi"]');
    const tabOpsBtn = document.getElementById('tabOpsBtn');

    tabRowsBtn.classList.toggle('hidden', !on);
    tabShagiBtn.classList.toggle('hidden', on);
    tabOpsBtn.classList.toggle('hidden', on);

    // ✅ [ПОСТАВКА 226] статус и кнопки строк-этапов в nav — только в режиме строк
    document.getElementById('rowsStatus').classList.toggle('hidden', !on);
    const rowsActions = document.querySelector('.rows-actions');
    if (rowsActions) rowsActions.classList.toggle('hidden', !on);

    // Активная вкладка всегда из числа видимых
    if (on && !tabRowsBtn.classList.contains('active')) {
      document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(x => x.classList.remove('active'));
      tabRowsBtn.classList.add('active');
      document.getElementById('tabRows').classList.add('active');
      // ✅ Виртуальный рендер мог закэшировать нулевые размеры скрытой
      // вкладки — перерисовать таблицу строк после показа
      setTimeout(() => state.tables.rows && state.tables.rows.refresh(), 60);
    }
    if (!on && tabRowsBtn.classList.contains('active')) {
      document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(x => x.classList.remove('active'));
      tabShagiBtn.classList.add('active');
      document.getElementById('tabShagi').classList.add('active');
      // ✅ То же для старых таблиц при возврате в классический режим
      setTimeout(() => Object.values(state.tables).forEach(tb => tb && tb.refresh()), 60);
    }

    // Подпись у заголовка страницы в пользовательском режиме
    const hint = document.querySelector('.app-header h1');
    if (hint) {
      hint.textContent = on
        ? '🔄 Редактор маршрутов движения детали — пользовательский режим (строки-этапы)'
        : '🔄 Редактор маршрутов движения детали';
    }
  },

  // ===== Селекты категорий/операций обоих слотов (после загрузки справочника) =====
  refillOperSelects() {
    for (const [katId, operId] of [
      ['cmbKatRowExec', 'cmbOperRowExec'],
      ['cmbKatRowPto', 'cmbOperRowPto']
    ]) {
      const sel = document.getElementById(katId);
      if (!sel) continue;
      const prev = sel.value;
      sel.innerHTML = '';
      OperDictionary.categories.forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat.naimenovanie;
        opt.textContent = cat.naimenovanie;
        sel.appendChild(opt);
      });
      if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
      OperDictionary.fillOperations(katId, operId);
    }
  },

  // ===== Загрузка проекции маршрута в строки =====
  async loadRows(detId) {
    this.curIdDet = detId;
    if (!detId) {
      state.tables.rows.setData([]);
      this.updateStatus();
      this.resetForm();
      return;
    }
    const r = await api('GET', `/api/routes/rows?detId=${encodeURIComponent(detId)}`);
    if (r.error) {
      toast('Ошибка: ' + r.error, 'error');
      return;
    }
    const rows = (r.rows || []).map(row => this._decorate(row));
    // ✅ После сохранения/удаления/сброса формы выделение строки чистим ДО setData:
    // иначе _autoRefreshForm() VirtualTable повторно вызовет onSelect и вернёт
    // форму в режим редактирования уже сохранённой строки.
    if (!this.editingRow) state.tables.rows.clearSelection();
    state.tables.rows.setData(rows);
    this.complete = !!r.complete;
    this.updateStatus();
    if (!this.editingRow) this.resetForm();
  },

  // Читаемое представление строки для таблицы:
  //  Отправка: «пто: отправка заготовки (мех. обработка)»
  //  Возврат:  «контрагент: отправка на ТО (отжиг)»
  _decorate(row) {
    const opsExec = (row.oper_exec || []).join(', ');
    const opsPto  = (row.oper_pto || []).join(', ');
    const commOut = row.comm_out || '';
    const commIn  = row.comm_in || '';
    return {
      ...row,
      // ✅ [ПОСТАВКА 229] фразы — ТОЛЬКО из справочника (tp_out_name /
      // tp_in_name от сервера); жёстких словарей нет. Для возврата первое
      // слово «получение» → «отправка» — единое правило для всех IN_*
      _otpravka: 'пто: ' + tpOutPhrase(row.tp_out_name || row.tp_out) +
                 (opsExec ? ` (${opsExec})` : '') +
                 (row.irregular && !row.shag_in ? ' ⚠ непарная' : ''),
      _vozvrat: row.tp_in
        ? 'контрагент: ' + tpInPhrase(row.tp_in_name || row.tp_in) +
          (opsPto ? ` (${opsPto})` : '')
        : '— не возвращен ⚠',
      _comment: [commOut, commIn].filter(Boolean).join(' / ')
    };
  },

  updateStatus() {
    const el = document.getElementById('rowsStatus');
    if (!el) return;
    if (!this.curIdDet) {
      el.textContent = '';
      el.classList.remove('missing-counter');
      return;
    }
    if (this.complete) {
      el.textContent = '✅ Маршрут завершён (возврат готовой продукции)';
      el.classList.remove('missing-counter');
    } else {
      el.textContent = '⚠ Маршрут не завершён: нет возврата готовой продукции';
      el.classList.add('missing-counter');
    }
  },

  // ===== Клик по строке таблицы → режим редактирования =====
  onSelectRow(row) {
    if (!row || !row.id_shag_out) {
      // хвост/непарный шаг не редактируется через строки-этапы
      if (row && row.irregular) {
        toast('Нестандартная строка (непарный шаг) — редактируйте её во вкладке «Шаги маршрута»', 'warning');
      }
      return;
    }
    this.editingRow = row;

    // Заголовок формы
    document.getElementById('rowFormTitle').textContent =
      `Строка-этап №${row.nom_row}: редактирование`;

    // ✅ [ПОСТАВКА 226] блок «Тип возврата» скрыт при правке:
    // тип возврата задаётся только при создании строки
    document.getElementById('rowVozvratFieldset').classList.add('hidden');

    // Слоты операций — теги из текущего состава
    this._fillTags('rowExecOps', row.oper_exec || []);
    this._fillTags('rowPtoOps', row.oper_pto || []);

    // Раздельные комментарии
    document.getElementById('txtCommExec').value = row.comm_out || '';
    document.getElementById('txtCommPto').value  = row.comm_in || '';

    // ✅ [ПОСТАВКА 226] кнопки в nav: 💾/🗑 видны при правке, ➕ скрыта
    document.getElementById('btnRowAdd').classList.add('hidden');
    document.getElementById('btnRowSave').classList.remove('hidden');
    document.getElementById('btnRowDel').classList.remove('hidden');
  },

  // ===== Сброс формы в режим «Новая строка-этап» =====
  // (кнопок «Сброс»/«Отмена» больше нет: сброс происходит автоматически
  //  после сохранения/удаления и по клику на заголовок таблицы)
  resetForm() {
    this.editingRow = null;
    document.getElementById('rowFormTitle').textContent = 'Новая строка-этап';

    // ✅ блок «Тип возврата» виден только при создании строки
    document.getElementById('rowVozvratFieldset').classList.remove('hidden');

    document.getElementById('rowExecOps').innerHTML = '';
    document.getElementById('rowPtoOps').innerHTML = '';
    document.getElementById('txtCommExec').value = '';
    document.getElementById('txtCommPto').value = '';

    // Радио типа возврата: по умолчанию «готовая продукция»
    const good = document.querySelector('input[name="rowVozvrat"][value="in_good"]');
    if (good) good.checked = true;

    // ✅ [ПОСТАВКА 226] кнопки в nav: ➕ видна, 💾/🗑 скрыты
    document.getElementById('btnRowAdd').classList.remove('hidden');
    document.getElementById('btnRowSave').classList.add('hidden');
    document.getElementById('btnRowDel').classList.add('hidden');
    document.getElementById('btnRowAdd').disabled = !this.curIdDet;
  },

  // ===== Теги операций в слот (для загрузки существующей строки) =====
  _fillTags(listId, ops) {
    const list = document.getElementById(listId);
    list.innerHTML = '';
    for (const op of ops) {
      const tag = document.createElement('span');
      tag.className = 'row-op-tag';
      tag.dataset.op = op;
      tag.innerHTML = `${esc(op)} <button type="button" title="Убрать операцию из состава строки">✖</button>`;
      tag.querySelector('button').onclick = () => tag.remove();
      list.appendChild(tag);
    }
  },

  // ===== Список выбранных операций слота =====
  addOperToList(operSelId, listId) {
    const val = document.getElementById(operSelId).value;
    if (!val) { toast('Выберите наименование операции', 'warning'); return; }
    const list = document.getElementById(listId);
    // защита от дубля
    const existing = [...list.querySelectorAll('.row-op-tag')].map(t => t.dataset.op);
    if (existing.includes(val)) { toast('Операция уже добавлена', 'info'); return; }
    this._fillTags(listId, [...existing, val]);
  },

  // ===== Добавление строки-этапа (POST) =====
  async addRow() {
    if (!this.curIdDet) { toast('Выберите позицию плана', 'warning'); return; }
    const btn = document.getElementById('btnRowAdd');
    btn.disabled = true;

    try {
      const vozvrat = document.querySelector('input[name="rowVozvrat"]:checked').value;
      const oper_exec = [...document.querySelectorAll('#rowExecOps .row-op-tag')].map(t => t.dataset.op);
      const oper_pto = [...document.querySelectorAll('#rowPtoOps .row-op-tag')].map(t => t.dataset.op);

      const r = await api('POST', '/api/routes/rows', {
        id_det: this.curIdDet,
        vozvrat,
        oper_exec,
        oper_pto,
        comm_exec: document.getElementById('txtCommExec').value,
        comm_pto: document.getElementById('txtCommPto').value
      });

      if (r.error) {
        toast('Ошибка: ' + r.error, 'error');
        return;
      }

      this.resetForm();

      let msg = `Строка-этап добавлена: шаги ${r.nom_out}–${r.nom_in} (${r.tp_out} → ${r.tp_in}` +
                (r.operations_created ? `, операций: ${r.operations_created}` : '') + ')';
      if (r.route_complete) msg += '. Маршрут завершён возвратом готовой продукции';
      toast(msg, r.route_complete ? 'success' : 'info');
      if (r.message && !r.route_complete) toast(r.message, 'warning');

      await this.loadRows(this.curIdDet);
    } catch (e) {
      toast('Ошибка: ' + e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  },

  // ===== Сохранение правки существующей строки (PUT) =====
  async saveRow() {
    if (!this.editingRow || !this.curIdDet) { toast('Выберите строку для редактирования', 'warning'); return; }
    const btn = document.getElementById('btnRowSave');
    btn.disabled = true;

    try {
      const oper_exec = [...document.querySelectorAll('#rowExecOps .row-op-tag')].map(t => t.dataset.op);
      const oper_pto  = [...document.querySelectorAll('#rowPtoOps .row-op-tag')].map(t => t.dataset.op);

      const r = await api('PUT', `/api/routes/rows/${this.editingRow.id_shag_out}`, {
        id_det: this.curIdDet,
        oper_exec,
        oper_pto,
        comm_exec: document.getElementById('txtCommExec').value,
        comm_pto: document.getElementById('txtCommPto').value
      });

      if (r.error) {
        toast('Ошибка: ' + r.error, 'error');
        return;
      }

      const parts = [];
      if (r.operations_removed) parts.push(`удалено операций: ${r.operations_removed}`);
      if (r.operations_added)   parts.push(`добавлено: ${r.operations_added}`);
      toast('Строка-этап сохранена' + (parts.length ? ` (${parts.join(', ')})` : ''), 'success');

      this.resetForm();
      await this.loadRows(this.curIdDet);
    } catch (e) {
      toast('Ошибка: ' + e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  },

  // ===== Удаление выбранной строки-этапа (DELETE) =====
  // ✅ [ПОСТАВКА 226] кнопка 🗑 в nav видна при правке строки.
  // Guard'ы сервера: план перевозок (409), реальные факты (409),
  // бэкфиллы «ожидание» удаляются вместе с шагами.
  async deleteRow() {
    if (!this.editingRow || !this.curIdDet) { toast('Выберите строку для удаления', 'warning'); return; }
    const row = this.editingRow;
    const ok = window.confirm(
      `Удалить строку-этап №${row.nom_row} (шаги ${row.shag_out}–${row.shag_in})?\n` +
      `Отправка: ${row._otpravka}\nВозврат: ${row._vozvrat}\n` +
      `Удалятся оба шага и все операции строки.`
    );
    if (!ok) return;

    const btn = document.getElementById('btnRowDel');
    btn.disabled = true;

    try {
      const r = await api('DELETE', `/api/routes/rows/${row.id_shag_out}`);
      if (r.error) {
        toast('Ошибка: ' + r.error, 'error');
        return;
      }

      toast(`Строка-этап №${row.nom_row} удалена (шагов: ${r.steps_removed})`, 'success');

      this.resetForm();
      await this.loadRows(this.curIdDet);
    } catch (e) {
      toast('Ошибка: ' + e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }
};
