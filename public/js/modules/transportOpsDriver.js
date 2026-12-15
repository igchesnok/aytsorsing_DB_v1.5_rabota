// ============================================================
// js/modules/transportOpsDriver.js ВКЛАДКА: ДАННЫЕ О ВОДИТЕЛЕ
// С АВТООБНОВЛЕНИЕМ через WebSocket
// ============================================================
import { api } from '../common/utils.js';
import { state } from '../common/state.js';
import { VirtualTable } from '../common/virtual-table.js';
// ✅ [ПОСТАВКА 192] общий хелпер гомоглифов (копия серверного homoglyphs.js)
// для быстрого поиска перевозчиков
import { matches } from '../common/homoglyph-helper.js';

export const TransportOpsDriver = {
  _allPerevozchiki: [],
  
  async init() {
    // Таблица перевозчиков
    const perevozchikCols = [
      { key: 'gos_n', label: 'Гос. номер', width: '100px' },
      { key: 'fio_vodit', label: 'ФИО водителя', width: '200px' },
      { key: 'marka_tc', label: 'Марка ТС', width: '120px' },
      { key: 'kontakt', label: 'Телефон', width: '120px' }
    ];
    
    state.tables.perevozchik = new VirtualTable(
      document.getElementById('perevozchikTable'), perevozchikCols,
      {
        idKey: 'id',
        onSelect: r => TransportOpsDriver.onPerevozchikSelect(r),
        onHeaderClick: () => TransportOpsDriver.onPerevozchikHeaderClick(),
        onDblClick: r => {
          if (r && r.id) {
            window.open(
              `../pages/carriers.html?editId=${encodeURIComponent(r.id)}`,
              '_blank',
              'width=1400,height=900,menubar=no,toolbar=no'
            );
          }
        }
      }
    );
    
    // Обработчики селектов
    document.getElementById('toGosN').addEventListener('change', () => {
      TransportOpsDriver.onGosNFilterChange();
    });

    document.getElementById('toFIOVodit').addEventListener('change', () => {
      TransportOpsDriver.onFIOFilterChange();
    });

    // ✅ [ПОСТАВКА 192] Быстрый поиск: фильтры внизу таблицы перевозчиков
    // (ФИО водителя / Гос. № ТС) фильтруют ТАБЛИЦУ на лету (клиентская
    // фильтрация по уже загруженному списку — данных немного, сервер
    // дёргать не нужно). Ввод в селекты (toGosN/toFIOVodit) не мешает:
    // фильтры применяются к полному списку _allPerevozchiki
    ['fltFIOVoditel', 'fltGosNomTC'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', () => TransportOpsDriver.applyQuickFilters());
    });

    // Кнопка сброса быстрых фильтров (уникальный id — прежде дублировала
    // btnClearFilters вкладки «Груз» и обработчик вешался не на неё)
    const btnClear = document.getElementById('btnClearPerevozchikFilters');
    if (btnClear) {
      btnClear.onclick = () => {
        ['fltFIOVoditel', 'fltGosNomTC'].forEach(id => {
          const el = document.getElementById(id);
          if (el) el.value = '';
        });
        TransportOpsDriver.applyQuickFilters();
      };
    }

    // Кнопка редактирования перевозчика
    document.getElementById('btnEditPerevozchik').onclick = () => {
      const selectedId = document.getElementById('toGosN')?.value;
      const url = selectedId
        ? `../pages/carriers.html?editId=${encodeURIComponent(selectedId)}`
        : `../pages/carriers.html`;
      window.open(url, '_blank', 'width=1400,height=900,menubar=no,toolbar=no');
    };
    
    // ✅ ПЕРВИЧНАЯ ЗАГРУЗКА
    await TransportOpsDriver.loadPerevozchiki();
  },
  
  // ===== ✅ НОВОЕ: Публичный метод загрузки перевозчиков =====
  async loadPerevozchiki() {
    try {
      const data = await api('GET', '/api/perevozchik');
      TransportOpsDriver._allPerevozchiki = Array.isArray(data) ? data : [];

      // Обновляем таблицу
      if (state.tables.perevozchik) {
        state.tables.perevozchik.setData(TransportOpsDriver._allPerevozchiki);
        // ✅ [ПОСТАВКА 192] первичная загрузка/WS-перезагрузка — не терять
        // введённые быстрые фильтры (ФИО/гос.№): применяем их заново к
        // свежим данным
        TransportOpsDriver.applyQuickFilters();
      }

      // Обновляем селекты
      TransportOpsDriver.fillPerevozchikSelects(TransportOpsDriver._allPerevozchiki);

      console.log('[TransportOpsDriver] 🔄 Перевозчики обновлены:', TransportOpsDriver._allPerevozchiki.length);
    } catch (e) {
      console.error('[TransportOpsDriver.loadPerevozchiki] Error:', e);
    }
  },
  
  // ===== ✅ НОВОЕ: Публичный метод перезагрузки (для WS) =====
  async reloadPerevozchiki() {
    console.log('[TransportOpsDriver]  WS: перезагрузка перевозчиков');
    await TransportOpsDriver.loadPerevozchiki();
  },
  
  // ===== Заполнение селектов перевозчиков =====
  fillPerevozchikSelects(perevozchiki) {
    const selGosN = document.getElementById('toGosN');
    const selFIO = document.getElementById('toFIOVodit');
    
    if (!selGosN || !selFIO) return;
    
    // Сохраняем текущие значения
    const curGosN = selGosN.value;
    const curFIO = selFIO.value;
    
    selGosN.innerHTML = '<option value="">— Выберите гос. номер —</option>';
    selFIO.innerHTML = '<option value="">— Выберите ФИО водителя —</option>';
    
    // Сортируем перевозчиков для удобства
    const sorted = [...perevozchiki].sort((a, b) =>
      (a.gos_n || '').localeCompare(b.gos_n || '')
    );
    
    sorted.forEach(p => {
      // Селект "Гос. номер"
      if (p.gos_n) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.gos_n;
        opt.dataset.fio = p.fio_vodit || '';
        opt.dataset.marka = p.marka_tc || '';
        opt.dataset.kontakt = p.kontakt || '';
        // ✅ [ПОСТАВКА 191] dataset.firma удалён — колонки perevozchik.firma
        // больше нет; фирма перевозки — transport_oper.id_firma_perevozki
        opt.dataset.voditUd = p.vodit_ud || '';
        selGosN.appendChild(opt);
      }

      // Селект "ФИО водителя"
      if (p.fio_vodit) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.fio_vodit;
        opt.dataset.gosN = p.gos_n || '';
        opt.dataset.marka = p.marka_tc || '';
        opt.dataset.kontakt = p.kontakt || '';
        opt.dataset.voditUd = p.vodit_ud || '';
        selFIO.appendChild(opt);
      }
    });

    // Восстанавливаем значения, если они были
    if (curGosN) selGosN.value = curGosN;
    if (curFIO) selFIO.value = curFIO;
  },

  // ===== ✅ [ПОСТАВКА 192] Быстрый поиск: фильтрация таблицы перевозчиков =====
  // Фильтры «ФИО водителя» / «Гос. № ТС» (внизу таблицы) сужают список
  // ВСЕХ доступных перевозчиков. Нормализация — ОБЩИЙ хелпер гомоглифов
  // (homoglyph-helper.js, копия серверного homoglyphs.js): поиск без
  // учёта регистра, по подстроке, «Dudinov» латиницей не найдёт — но
  // совпадающие глифы работают в обе стороны (А=A, В=B, Е=E, K=K,
  // M=M, H=H, O=O, P=P, C=C, T=T, X=X, Y=У) + ё=е: «E301» находит
  // «Е301ТН763», «AMT» находит «АМТ-логистика». Вводить русские буквы
  // на латинской раскладке не нужно.
  applyQuickFilters() {
    const t = state.tables.perevozchik;
    if (!t) return;

    const fioQ = String(document.getElementById('fltFIOVoditel')?.value || '').trim();
    const gosQ = String(document.getElementById('fltGosNomTC')?.value || '').trim();

    // Если селект перевозчика уже выбран (toGosN) — быстрый фильтр не
    // должен терять это ограничение; фильтруем ВСЕ перевозчиков, а
    // таблица после выбора показывает одну строку (onGosNFilterChange)
    const list = TransportOpsDriver._allPerevozchiki;
    const filtered = list.filter(p => {
      if (fioQ && !matches(p.fio_vodit, fioQ)) return false;
      if (gosQ && !matches(p.gos_n, gosQ)) return false;
      return true;
    });

    t.setData(filtered);

    const anyFilter = fioQ || gosQ;
    console.log('[TransportOpsDriver] 🔎 Быстрый поиск перевозчиков:',
      anyFilter ? `найдено ${filtered.length} из ${list.length}` : `все ${list.length}`);
  },


  // ===== Заполнение формы из строки =====
  fillFromRow(row, perevozchiki) {
    if (row.id_perevozchik) {
      const selGosN = document.getElementById('toGosN');
      const selFIO = document.getElementById('toFIOVodit');

      if (selGosN) selGosN.value = row.id_perevozchik;
      if (selFIO) selFIO.value = row.id_perevozchik;

      const pervoz = (perevozchiki || TransportOpsDriver._allPerevozchiki)
        .find(p => p.id === row.id_perevozchik);

      if (pervoz) {
        document.getElementById('toMarkaTC').value = pervoz.marka_tc || '';
        document.getElementById('toVoditUD').value = pervoz.vodit_ud || '';
        document.getElementById('toKontakt').value = pervoz.kontakt || '';
      } else {
        document.getElementById('toMarkaTC').value = '';
        document.getElementById('toVoditUD').value = '';
        document.getElementById('toKontakt').value = '';
      }
    } else {
      TransportOpsDriver.clearForm();
    }
  },

  // ===== Очистка формы =====
  clearForm() {
    const selGosN = document.getElementById('toGosN');
    const selFIO = document.getElementById('toFIOVodit');

    if (selGosN) selGosN.value = '';
    if (selFIO) selFIO.value = '';

    ['toMarkaTC', 'toVoditUD', 'toKontakt'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });

    if (state.tables.perevozchik) {
      state.tables.perevozchik.setData(TransportOpsDriver._allPerevozchiki);
    }
  },
  
  // ===== Получение данных для payload =====
  getPayload() {
    return {
      id_perevozchik: document.getElementById('toGosN').value
    };
  },
  
  // ===== Обработчик выбора перевозчика в таблице =====
  onPerevozchikSelect(row) {
    if (!row) return;
    
    document.getElementById('toMarkaTC').value = row.marka_tc || '';
    document.getElementById('toVoditUD').value = row.vodit_ud || '';
    document.getElementById('toKontakt').value = row.kontakt || '';
    // ✅ [ПОСТАВКА 191] toPerevozchikFirma не заполняется — поле удалено
    // (фирма перевозки: transport_oper.id_firma_perevozki, блок «Организация»)

    const selGosN = document.getElementById('toGosN');
    const selFIO = document.getElementById('toFIOVodit');

    if (selGosN) selGosN.value = row.id || '';
    if (selFIO) selFIO.value = row.id || '';
  },

  // ===== Клик по заголовку таблицы перевозчиков =====
  onPerevozchikHeaderClick() {
    const selGosN = document.getElementById('toGosN');
    const selFIO = document.getElementById('toFIOVodit');

    if (selGosN) selGosN.value = '';
    if (selFIO) selFIO.value = '';

    ['toMarkaTC', 'toVoditUD', 'toKontakt'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });

    if (state.tables.perevozchik) {
      state.tables.perevozchik.setData(TransportOpsDriver._allPerevozchiki);
    }
  },

  // ===== Обработчик выбора "Гос. номер" — фильтрация таблицы =====
  onGosNFilterChange() {
    const selGosN = document.getElementById('toGosN');
    const selFIO = document.getElementById('toFIOVodit');

    if (!selGosN) return;

    const selectedId = selGosN.value;

    if (!selectedId) {
      state.tables.perevozchik.setData(TransportOpsDriver._allPerevozchiki);
      document.getElementById('toMarkaTC').value = '';
      document.getElementById('toVoditUD').value = '';
      document.getElementById('toKontakt').value = '';
      if (selFIO) selFIO.value = '';
      return;
    }

    const pervoz = TransportOpsDriver._allPerevozchiki.find(p => p.id === selectedId);

    if (!pervoz) return;

    document.getElementById('toMarkaTC').value = pervoz.marka_tc || '';
    document.getElementById('toVoditUD').value = pervoz.vodit_ud || '';
    document.getElementById('toKontakt').value = pervoz.kontakt || '';

    if (selFIO) selFIO.value = selectedId;

    state.tables.perevozchik.setData([pervoz]);
    state.tables.perevozchik.selectById(selectedId);
  },

  // ===== Обработчик выбора "ФИО водителя" — фильтрация таблицы =====
  onFIOFilterChange() {
    const selGosN = document.getElementById('toGosN');
    const selFIO = document.getElementById('toFIOVodit');

    if (!selFIO) return;

    const selectedId = selFIO.value;

    if (!selectedId) {
      state.tables.perevozchik.setData(TransportOpsDriver._allPerevozchiki);
      document.getElementById('toMarkaTC').value = '';
      document.getElementById('toVoditUD').value = '';
      document.getElementById('toKontakt').value = '';
      if (selGosN) selGosN.value = '';
      return;
    }

    const pervoz = TransportOpsDriver._allPerevozchiki.find(p => p.id === selectedId);

    if (!pervoz) return;

    document.getElementById('toMarkaTC').value = pervoz.marka_tc || '';
    document.getElementById('toVoditUD').value = pervoz.vodit_ud || '';
    document.getElementById('toKontakt').value = pervoz.kontakt || '';

    if (selGosN) selGosN.value = selectedId;

    state.tables.perevozchik.setData([pervoz]);
    state.tables.perevozchik.selectById(selectedId);
  }
};