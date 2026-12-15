// ============================================================
// public/js/app-transport-payment.js
// ✅ [ПОСТАВКА 238] ОТЧЁТ «ОПЛАТА ПЕРЕВОЗОК» (блок «Отчеты» главной).
// Страница строится на базе «Транспортных операций»: перевозки ОБОИХ
// направлений группируются сервером (GET /api/transport-oper/payment-report)
// по ДАТЕ ОТГРУЗКИ и ГОСНОМЕРУ машины. Страница ТОЛЬКО для фильтрации и
// просмотра — никаких функций изменения. Панели таблицы и формы разделены
// стандартным ресайзом (initResizers).
// ✅ [ПОСТАВКА 239]:
//   • фильтры «Фирма» и «Фирма перевозчик» — КОМБОБОКСИ: списки = ВСЕ
//     фирмы из таблицы транспортных операций (GET /api/transport-oper/
//     payment-filter-lists), при вводе текста список ФИЛЬТРУЕТСЯ по
//     содержимому (механизм initSelectCombo — тот же, что у комбобоксов
//     «Редактора транспортных операций»);
//   • перечень «Заказы ПТО по выбранным параметрам» формы и «Заказы ПТО:»
//     карточек операций раскрашиваются ОБЩИМ модулем zak-pto-statuses.js
//     (запрос /api/transport-oper/pto-zakazy → SIPORA zr34n АВТОВАЗа):
//     серый — ответа нет, зелёный — открыт, красный — не открыт.
// ✅ [ПОСТАВКА 240]:
//   • колонка «Заказы ПТО» таблицы «Перевозки (группировка: дата +
//     гос. номер)» УДАЛЕНА вместе с запросом состояний по ВСЕМ строкам
//     отчёта — ОЧЕНЬ ДОРОГАЯ операция (запрос к порталу АВТОВАЗа на
//     каждый заказ — до СОТНИ одновременных запросов от одного клиента).
//     Заказы ПТО остаются только НА ФОРМЕ: перечень «Заказы ПТО по
//     выбранным параметрам» и «Заказы ПТО:» карточек операций; состояния
//     запрашиваются по заказам ВЫБРАННОЙ строки (requestZakStatusesForRow).
//   • «открытый» заказ: состояние «2» ИЛИ «0» (см. zak-pto-statuses.js,
//     [ПОСТАВКА 240] — условие заказчика).
// ============================================================
import { api, toast } from './common/utils.js';
import { FilterableTable } from './common/filterable-table.js';
import { initResizers, resetResizerStylesOnResize } from './common/resizer.js';
// ✅ [239] общая функция раскраски заказов ПТО (та же, что в редакторе)
import { ZakPtoStatuses } from './common/zak-pto-statuses.js';

const PaymentReport = {
  _table: null,
  _selectedId: null,
  _selectedRow: null,

  // ── Колонки «виртуальной позиции» (сгруппированная перевозка) ──
  _columns() {
    return [
      { key: 'otgruzka_data',   label: 'Дата отгрузки',        width: '95px' },
      { key: 'napravlenie',     label: 'Направление',          width: '105px' },
      { key: 'firmy',           label: 'Фирмы',                width: '160px' },
      { key: 'detali',          label: 'Детали',               width: '250px' },
      { key: 'gos_n',           label: 'Гос. №',                width: '90px'  },
      { key: 'fio_vodit',       label: 'Водитель',              width: '140px' },
      { key: 'firma_perevozki', label: 'Фирма перевозчик',     width: '140px' },
      {
        key: 'stoimost_display', label: 'Стоимость',            width: '130px',
        // ✅ [238] стоимости группы НЕ суммируются: одна цена — если цены
        // операций совпадают; РАЗНЫЕ цены — список (красный, ⚠ — возможна
        // ошибка в данных)
        formatter: (value, row) => {
          if (row && row.stoimost_mismatch) {
            return {
              text: `${value || ''} ⚠`,
              style: { color: '#cc0000', fontWeight: 700 }
            };
          }
          return value || '';
        }
      },
      { key: 'shpz',            label: 'ШПЗ',                  width: '100px' },
      { key: 'peredel',         label: 'Передел',              width: '100px' },
      // ✅ [ПОСТАВКА 240] колонка «Заказы ПТО» УДАЛЕНА из таблицы
      // «Перевозки (группировка: дата + гос. номер)»: раскраска заказов
      // требует запроса состояний к порталу АВТОВАЗа (SIPORA) — по
      // запросу НА КАЖДЫЙ заказ; отчёт из десятков строк давал ДО СОТНИ
      // одновременных запросов от одного клиента — дорогая операция.
      // Заказы ПТО остались ТОЛЬКО на форме (перечень «Заказы ПТО по
      // выбранным параметрам» и «Заказы ПТО:» карточек операций) —
      // состояния запрашиваются по заказам ВЫБРАННОЙ строки (штук),
      // см. requestZakStatusesForRow
      { key: 'sz_transport',    label: '№ СЗ на транспорт',    width: '130px' },
      { key: 'ops_count',       label: 'Рейсов',               width: '65px'  }
    ];
  },

  // ── Фильтры (только серверные — FilterableTable передаёт их в query) ──
  _filterFields() {
    return {
      fltSzNomer:        { dbField: 'szNomer',        type: 'text' },
      fltFirma:          { dbField: 'firma',          type: 'text' },
      fltFirmaPerevozki: { dbField: 'firmaPerevozki', type: 'text' },
      fltStoimost:       { dbField: 'stoimost',       type: 'text' },
      fltDateFrom:       { dbField: 'dateFrom',       type: 'text' },
      fltDateTo:         { dbField: 'dateTo',         type: 'text' }
    };
  },

  async init() {
    this._table = new FilterableTable(
      document.getElementById('groupsTable'),
      this._columns(),
      {
        idKey: 'id',
        apiUrl: '/api/transport-oper/payment-report',
        filterFields: this._filterFields(),
        debounceMs: 300,
        onSelect: (r) => this.onSelect(r),
        onHeaderClick: () => this.onHeaderClick(),
        // счётчик групп над таблицей. ✅ [ПОСТАВКА 240] запрос состояний
        // заказов ПТО ПО ВСЕМ СТРОКАМ отчёта УДАЛЁН (postProcess только
        // пересчитывает группы): раскраска колонки требовала по запросу к
        // порталу АВТОВАЗа на каждый заказ — отчёт из десятков строк давал
        // ДО СОТНИ одновременных запросов от одного клиента. Состояния
        // запрашиваются ТОЛЬКО для ВЫБРАННОЙ строки — requestZakStatusesForRow
        postProcess: (data) => {
          document.getElementById('groupsCount').textContent =
            `групп: ${Array.isArray(data) ? data.length : 0}`;
          return data;
        }
      }
    );

    // ── Фильтры: любой ввод → серверная перезагрузка (debounce) ──
    ['fltSzNomer', 'fltFirma', 'fltFirmaPerevozki', 'fltStoimost', 'fltDateFrom', 'fltDateTo']
      .forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.addEventListener('input', () => this.applyFilters());
          el.addEventListener('change', () => this.applyFilters());
        }
      });

    document.getElementById('btnClearFilters').onclick = () => this.resetFilters();
    document.getElementById('btnRefresh').onclick = () => this.load();

    // ── ✅ [239] КОМБОБОКСИ «Фирма» и «Фирма перевозчик»: списки = ВСЕ
    // фирмы из таблицы транспортных операций, фильтрация списка при
    // вводе — initSelectCombo (тот же механизм, что в редакторе) ──
    await this.loadFilterLists();
    this.initSelectCombo('fltFirma', 'fltFirmaList', 'fltFirmaCombo', () => this._firmy);
    this.initSelectCombo('fltFirmaPerevozki', 'fltFirmaPerevozkiList', 'fltFirmaPerevozkiCombo', () => this._firmyPerevozki);

    initResizers();
    resetResizerStylesOnResize();
    await this.load();
    this.onHeaderClick();
  },

  // ── ✅ [239] списки фирм для комбо: фирмы-контрагенты перевозок +
  // фирмы-перевозчики — ВСЕ из таблицы транспортных операций ──
  _firmy: [],
  _firmyPerevozki: [],

  async loadFilterLists() {
    try {
      const r = await api('GET', '/api/transport-oper/payment-filter-lists');
      this._firmy = Array.isArray(r.firmy) ? r.firmy : [];
      this._firmyPerevozki = Array.isArray(r.firmyPerevozki) ? r.firmyPerevozki : [];
    } catch (e) {
      console.warn('[PaymentReport] списки фирм недоступны:', e.message);
    }
  },

  // ✅ [239] комбобокс с фильтрацией по содержимому — тот же механизм,
  // что initSelectCombo в transportOpsParams.js («Редактор транспортных
  // операций», VBA fmStyleDropDownCombo): свободный ввод разрешён,
  // список фильтруется подстрокой (регистр не важен), стрелка ▾
  // разворачивает полный список. Здесь — локальная копия-обёртка без
  // дублирования серверной части: списки загружает loadFilterLists.
  initSelectCombo(inputId, listId, containerId, getItems) {
    const input = document.getElementById(inputId);
    const list = document.getElementById(listId);
    if (!input || !list) return;
    const cont = document.getElementById(containerId);
    let toggle = cont ? cont.querySelector('.combo-toggle') : null;
    if (cont && !toggle) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'combo-toggle';
      toggle.tabIndex = -1;
      toggle.title = 'Развернуть/свернуть список';
      toggle.textContent = '▾';
      cont.appendChild(toggle);
    }
    const setArrow = () => { if (toggle) toggle.textContent = list.hidden ? '▾' : '▴'; };
    const close = () => { list.hidden = true; setArrow(); };
    if (toggle) {
      toggle.addEventListener('mousedown', e => e.preventDefault());
      toggle.addEventListener('click', () => {
        if (list.hidden) { render(); if (!list.hidden) input.focus(); }
        else close();
      });
    }
    const render = () => {
      const q = String(input.value || '').trim().toLowerCase();
      const items = getItems()
        .filter(n => !q || String(n).toLowerCase().includes(q))
        .slice(0, 50);
      if (items.length === 0) { close(); return; }
      list.innerHTML = '';
      items.forEach(n => {
        const div = document.createElement('div');
        div.className = 'combo-item';
        div.textContent = n;
        // mousedown — срабатывает раньше blur: значение успевает встать
        div.addEventListener('mousedown', (e) => {
          e.preventDefault();
          input.value = n;
          close();
          this.applyFilters();   // выбор из списка сразу применяет фильтр
        });
        list.appendChild(div);
      });
      list.hidden = false; setArrow();
    };
    input.addEventListener('focus', render);
    // ввод текста: список фильтруется, отчёт перезагружается (debounce
    // во внешнем обработчике input, подключённом в init)
    input.addEventListener('input', render);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        const first = list.querySelector('.combo-item');
        if (first && !list.hidden) {
          e.preventDefault();
          input.value = first.textContent;
          close();
        }
      }
    });
    input.addEventListener('blur', () => setTimeout(close, 150));
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#' + containerId)) close();
    });
  },

  // ✅ [ПОСТАВКА 240] requestZakStatusesForRows УДАЛЁН: запрос состояний
  // заказов ПТО по ВСЕМ строкам отчёта (для раскраски колонки «Заказы
  // ПТО» таблицы) — ОЧЕНЬ ДОРОГАЯ операция: по одному запросу к порталу
  // АВТОВАЗа на каждый заказ, в отчёте из десятков групп — до сотни
  // одновременных запросов от одного клиента. Колонка удалена из
  // таблицы; состояния запрашивает ТОЛЬКО requestZakStatusesForRow —
  // по заказам ВЫБРАННОЙ строки (для перечня формы и карточек операций).

  _readFilters() {
    return {
      fltSzNomer: document.getElementById('fltSzNomer')?.value || '',
      fltFirma: document.getElementById('fltFirma')?.value || '',
      fltFirmaPerevozki: document.getElementById('fltFirmaPerevozki')?.value || '',
      fltStoimost: document.getElementById('fltStoimost')?.value || '',
      fltDateFrom: document.getElementById('fltDateFrom')?.value || '',
      fltDateTo: document.getElementById('fltDateTo')?.value || ''
    };
  },

  applyFilters() {
    this._table.applyFilters(this._readFilters());
  },

  async load() {
    await this._table.loadImmediate(this._readFilters());
  },

  resetFilters() {
    ['fltSzNomer', 'fltFirma', 'fltFirmaPerevozki', 'fltStoimost', 'fltDateFrom', 'fltDateTo']
      .forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
    this.load();
  },

  // ── ✅ [239] ПЕРЕЧЕНЬ «Заказы ПТО по выбранным параметрам» на форме:
  // чипы zak-pto-item (классы из transport-ops.css), сборка span —
  // ОБЩИМ модулем ZakPtoStatuses.zakPtoItemEl (та же функция, что у
  // перечня «Затраты» вкладки «Параметры перевозки» редактора) ──
  renderZakPtoList(row) {
    const box = document.getElementById('payZakPtoBox');
    const listEl = document.getElementById('payZakPtoList');
    const emptyEl = document.getElementById('payZakPtoEmpty');
    if (!box || !listEl || !emptyEl) return;
    const zaks = String(row.zak_pto || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!zaks.length) {
      box.style.display = 'none';
      emptyEl.style.display = '';
      emptyEl.textContent = '—';
      listEl.innerHTML = '';
      return;
    }
    box.style.display = '';
    emptyEl.style.display = 'none';
    listEl.innerHTML = '';
    zaks.forEach(z => listEl.appendChild(ZakPtoStatuses.zakPtoItemEl(z)));
  },

  // ── Выбор группы: форма «Параметры перевозки» (всё readonly) ──
  async onSelect(row) {
    this._selectedId = row.id;
    this._selectedRow = row;
    let ops = [];
    try {
      ops = JSON.parse(row.ops_json || '[]');
    } catch (e) {
      ops = [];
    }
    if (!Array.isArray(ops)) ops = [];

    const uniq = (arr) => [...new Set(arr.filter((s) => String(s || '').trim() !== ''))];
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    // ISO 'ГГГГ-ММ-ДД' → 'ДД.ММ.ГГГГ' (даты приходят от сервера в сыром виде)
    const ruDate = (iso) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
      return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso || '');
    };

    document.getElementById('payFormTitle').textContent =
      `Перевозка ${row.otgruzka_data || '—'} · ${row.gos_n || 'без гос. №'}`;

    // даты отправки груза (уникальные, обычно одна — дата в ключе группы)
    setVal('payOtruzkaData', uniq(ops.map((o) => ruDate(o.otgruzka_data))).join(', ') || row.otgruzka_data || '');
    setVal('payNapravlenie', row.napravlenie || '');
    setVal('payFirmy', row.firmy || '');
    // перечень наименований деталей — по строке на деталь
    const detaliEl = document.getElementById('payDetali');
    if (detaliEl) detaliEl.value = String(row.detali || '').split(', ').join('\n');
    setVal('payGosN', row.gos_n || 'без гос. №');
    setVal('payMarkaTC', row.marka_tc || '');
    setVal('payFioVodit', row.fio_vodit || '');
    setVal('payFirmaPerevozki', row.firma_perevozki || '');
    // стоимость: одна цена или список цен (не суммируется)
    const stoimEl = document.getElementById('payStoimost');
    if (stoimEl) {
      stoimEl.value = row.stoimost_display || '';
      stoimEl.classList.toggle('mismatch', !!row.stoimost_mismatch);
      stoimEl.title = row.stoimost_mismatch
        ? '⚠ Цены операций группы РАЗЛИЧАЮТСЯ — выведен список цен. Перевозка одной машиной оплачивается один раз: вероятно, ошибка в стоимости одной из транспортных операций'
        : 'Стоимости операций группы совпадают (не суммируются — перевозка оплачивается один раз)';
    }
    setVal('payShPZ', row.shpz || '');
    setVal('payPeredel', row.peredel || '');
    // ✅ [239] «Заказы ПТО по выбранным параметрам» — раскрашенный
    // перечень (общий ZakPtoStatuses). ✅ [240] состояния заказов
    // запрашиваются ТОЛЬКО ЗДЕСЬ — по заказам ВЫБРАННОЙ строки
    // (requestZakStatusesForRow): колонки в таблице больше нет,
    // запрос «по всем строкам» удалён как очень дорогой
    this.renderZakPtoList(row);
    this.requestZakStatusesForRow(row);
    // № СЗ на транспорт: «№ от дата» по операциям группы
    const szList = uniq(ops.map((o) => o.sz_transport_nomer
      ? (o.sz_transport_data ? `${o.sz_transport_nomer} от ${ruDate(o.sz_transport_data)}` : o.sz_transport_nomer)
      : ''));
    setVal('paySzTransport', szList.join(', '));
    setVal('payOpsCount', String(ops.length));

    // ── Карточки операций группы (подробно) ──
    const box = document.getElementById('payOpsList');
    if (!box) return;
    if (!ops.length) {
      box.innerHTML = '<div class="pay-ops-empty">Нет операций</div>';
      return;
    }
    box.innerHTML = ops.map((o, i) => {
      const detali = (o.detali || [])
        .map((d) => {
          const label = d.chertezh
            ? (d.naimenovanie ? `${d.chertezh} — ${d.naimenovanie}` : d.chertezh)
            : d.naimenovanie;
          return label;
        })
        .filter(Boolean)
        .join('; ');
      // ✅ [239] заказы операции — ЧИПЫ (та же раскраска): сначала
      // plain-текст для тултипа, после ответа состояний перекрасится
      // перерисовкой карточек (repaintOpsCards ниже)
      const zaks = uniq((o.detali || []).flatMap((d) => String(d.zak_pto || '').split(';')))
        .join(', ');
      const sz = o.sz_transport_nomer
        ? (o.sz_transport_data ? `${o.sz_transport_nomer} от ${o.sz_transport_data}` : o.sz_transport_nomer)
        : '';
      const priceMatch = row.stoimost_mismatch ? ' mismatch' : '';
      return `
        <div class="pay-op-card">
          <div class="pay-op-head">
            <span class="pay-op-num">операция ${i + 1}</span>
            <span>${o.napravlenie || '—'}</span>
            <span>${o.firma || '—'}</span>
            <span class="pay-op-num">${ruDate(o.otgruzka_data) || ''}</span>
          </div>
          <div class="pay-op-row"><b>Детали:</b> ${detali || '—'}</div>
          <div class="pay-op-row"><b>Заказы ПТО:</b>
            <span class="pay-op-zaks" data-zaks="${zaks.replace(/"/g, '&quot;')}">${zaks || '—'}</span></div>
          <div class="pay-op-row"><b>Фирма перевозчик:</b> ${o.firma_perevozki || '—'}
            · <b>Водитель:</b> ${o.fio_vodit || '—'} · <b>Гос. №:</b> ${o.gos_n || '—'}</div>
          <div class="pay-op-row"><b>Стоимость:</b>
            <span class="pay-op-price${priceMatch}">${o.stoimost || '—'}</span>
            · <b>ШПЗ:</b> ${o.shpz || '—'} · <b>Передел:</b> ${o.peredel || '—'}</div>
          <div class="pay-op-row"><b>№ СЗ на транспорт:</b> ${sz || '—'}</div>
        </div>
      `;
    }).join('');
    // ✅ [239] чипы заказов в карточках — по кэшу состояний
    this.repaintOpsCards();
  },

  // ── ✅ [239] заказы выбранной строки: досыл состояний (в строке могут
  // быть заказы, которых нет в колонке видимых строк) + перекраска ──
  requestZakStatusesForRow(row) {
    const zaks = String(row.zak_pto || '').split(',').map(s => s.trim()).filter(Boolean);
    const dd = String(row.zak_pto_dates || '').split(';').map(s => s.trim());
    const dates = zaks.map((z, i) => dd[i] || (dd.length === 1 ? dd[0] : '') || '');
    const repaint = () => {
      if (this._selectedRow) this.renderZakPtoList(this._selectedRow);
      this.repaintOpsCards();
    };
    ZakPtoStatuses.loadZakStatuses(zaks, dates, repaint);
  },

  // ✅ [239] чипы заказов в карточках операций (span с data-zaks):
  // текст → набор чипов zak-pto-item, сборка — общий zakPtoItemEl
  repaintOpsCards() {
    document.querySelectorAll('#payOpsList .pay-op-zaks[data-zaks]').forEach(span => {
      const zaks = String(span.dataset.zaks || '').split(',').map(s => s.trim()).filter(Boolean);
      if (!zaks.length) return;
      span.innerHTML = '';
      zaks.forEach(z => span.appendChild(ZakPtoStatuses.zakPtoItemEl(z)));
    });
  },

  onHeaderClick() {
    this._selectedId = null;
    this._selectedRow = null;
    document.getElementById('payFormTitle').textContent = 'Параметры перевозки';
    ['payOtruzkaData', 'payNapravlenie', 'payFirmy', 'payGosN', 'payMarkaTC',
     'payFioVodit', 'payFirmaPerevozki', 'payShPZ', 'payPeredel', 'paySzTransport', 'payOpsCount']
      .forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
    ['payDetali'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
    const stoimEl = document.getElementById('payStoimost');
    if (stoimEl) { stoimEl.value = ''; stoimEl.classList.remove('mismatch'); stoimEl.title = ''; }
    // ✅ [239] перечень заказов — скрыт
    const box = document.getElementById('payZakPtoBox');
    const listEl = document.getElementById('payZakPtoList');
    const emptyEl = document.getElementById('payZakPtoEmpty');
    if (box) box.style.display = 'none';
    if (listEl) listEl.innerHTML = '';
    if (emptyEl) { emptyEl.style.display = ''; emptyEl.textContent = '—'; }
    document.getElementById('payOpsList').innerHTML =
      '<div class="pay-ops-empty">Выберите перевозку в таблице слева</div>';
  }
};

document.addEventListener('DOMContentLoaded', async () => {
  try {
    await PaymentReport.init();
  } catch (e) {
    console.error('[PaymentReport] init error:', e);
    toast('Ошибка инициализации отчёта: ' + e.message, 'error');
  }
});
