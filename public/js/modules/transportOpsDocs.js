// ============================================================
// js/modules/transportOpsDocs.js ВКЛАДКА: ДОКУМЕНТЫ
// ✅ [ПОСТАВКА 203] кнопка «Печать талонов качества» (btnEmailSP, бывшая
//    «Отправить письмо»): модальное окно распределения количества позиций по
//    заказам ПТО (по образцу «Экспорт в 1С») + Excel-файл по шаблону
// ============================================================
// ==== [ПОСТАВКА 037] «Сохранить на портал» сохраняет ОТКРЫТЫЙ документ ====
// Модалка текста письма теперь помнит, ЧЬЁ письмо открыто (szLetterEditDkod):
// «Редактировать» строки «СЗ в СБ об отгрузке» открывает письмо по d_kod,
// но «Сохранить на портал» отправляло POST save-sz-template БЕЗ d_kod —
// сервер сохранял текст по id_transporta, т.е. в СЗ НА ТРАНСПОРТ. Из-за
// этого правка письма СЗ в СБ на портале не менялась (а СЗ на транспорт
// перезаписывалась текстом СЗ в СБ). Теперь при правке СЗ в СБ в POST
// уходит d_kod письма СБ (серверный POST_SAVE_SZ_TEMPLATE поддерживает
// d_kod с ✅ T44), при правке СЗ на транспорт — прежний поток.
// Заодно убран продублированный блок «документ подписан» в «Редактировать»
// СЗ на транспорт (в шапке письма transport-СЗ выводилась метка «СЗ в СБ №»).
// ==== ✅ [ПОСТАВКА 062] блок «СЗ по транспорту» (виден всегда) ====
// Строка «СЗ на транс. по дост. оборуд.»: алгоритм «СЗ на транспорт»
// (create-sz + предпросмотр файла + create-sz-confirm) с tip:'oborud' —
// НАПРАВЛЕНИЕ МЕНЯЕТСЯ МЕСТАМИ (операция «ПТО отправитель» отрабатывает
// как «ПТО получатель»: заказчик ПТО = получатель, фирма = отправитель);
// sz_oborud_* в transport_oper.
// Строка «СЗ о пропуске лег. трансп:»: параметры создания как у «СЗ в СБ
// об отгрузке» — предпросмотр письма из БД (sz-propusk-preview) в общей
// модалке WYSIWYG (szPropuskDraftOperId переключает кнопку «Создать СЗ»
// на create-sz-propusk), шаблон 66039591 (shablon.sz_propusk); sz_propusk_*.
import { api, toast, esc } from '../common/utils.js';
import { state } from '../common/state.js';
// ✅ T59: модальное окно предпросмотра Excel (как «Отправить заказы
// контрагентам» на странице «Заказы по договорам»)
import { showExcelPreview } from '../common/excel-preview.js';

export const TransportOpsDocs = {
  async init() {
    // Кнопки действий с документами
    // ✅ T37-B + ✅ T59: «Создать СЗ в системе» — порт VBA CommandButton12_Click
    // (frmTransportOper) в ДВА ШАГА с предпросмотром файла (как «Отправить
    // заказы контрагентам» на странице «Заказы по договорам»):
    //   ШАГ 1: POST create-sz { preview:true } — сервер выполняет шаги 3-6
    //   VBA (документ в ЭДО АВТОВАЗа, карточка, файл заявки из шаблона), но
    //   НЕ грузит файл на портал и НЕ пишет sz_transport_* в БД — отвечает
    //   HTML-предпросмотром листа «Заявка NEW!» и жетонами (kod/номер/дата);
    //   ШАГ 2: файл показывается в модальном окне с запросом дальнейших
    //   действий: «Подтвердить и загрузить на портал» -> POST create-sz-confirm
    //   (ШАГ 7 загрузка на портал + ШАГ 8 UpdateIDTrOp) или «Отменить» ->
    //   create-sz-confirm { cancel:true } — локальный файл удаляется,
    //   sz_transport_* в БД НЕ пишутся (документ в ЭДО остаётся черновиком).
    document.getElementById('btnCreateDokSB').onclick = async () => {
      const btn = document.getElementById('btnCreateDokSB');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      // VBA: If transOp.szTransportID <> "" Then «Письмо уже было создано»
      if (document.getElementById('toSzTransportID').value) {
        toast('Письмо уже было создано', 'error');
        return;
      }
      btn.disabled = true;
      try {
        // --- T59 ШАГ 1: документ в ЭДО + файл заявки + HTML-предпросмотр ---
        toast('Создание СЗ: документ в ЭДО и файл заявки...', 'warning');
        const r = await api('POST', '/api/transport-oper/create-sz', { id_transporta: operId, preview: true });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        // --- T59 ШАГ 2: предпросмотр файла с запросом дальнейших действий ---
        let confirmed = false;
        if (r.preview_html) {
          confirmed = await showExcelPreview(
            { sz: r.preview_html },
            { sz: { label: '📄 Заявка на отгрузку' } },
            {
              title: '📋 Предпросмотр СЗ перед загрузкой на портал',
              cancelText: '✖ Отменить создание СЗ',
              confirmText: '✅ Подтвердить и загрузить на портал',
              downloadUrl: r.file_url,
              downloadName: r.file_name
            }
          );
        } else {
          // конвертер предпросмотра не сработал — классический вопрос
          confirmed = window.confirm('Предпросмотр недоступен. Загрузить файл заявки на портал?');
        }
        if (!confirmed) {
          // отмена: сервер удаляет локальный файл заявки; sz_transport_* в БД
          // НЕ пишутся — СЗ можно создать заново
          await api('POST', '/api/transport-oper/create-sz-confirm', { id_transporta: operId, cancel: true, file_name: r.file_name });
          toast('Создание СЗ отменено — файл заявки удалён', 'warning');
          return;
        }
        // --- T59 ШАГ 3: подтверждение — ШАГ 7-8 VBA (портал + UpdateIDTrOp) ---
        toast('Загрузка файла на портал...', 'warning');
        const r2 = await api('POST', '/api/transport-oper/create-sz-confirm', {
          id_transporta: operId,
          kod: r.id_sz,
          sz_nomer: r.sz_transport_nomer,
          sz_data: r.sz_transport_data,
          sz_data_ru: r.sz_transport_data_ru,
          krat_sod: r.krat_sod,
          file_name: r.file_name
        });
        if (r2.error) { toast('Ошибка: ' + r2.error, 'error'); return; }
        // VBA: txtSzTransportNomer/Data <- карточка ЭДО (D_NOM/DATE_DOC);
        // sz_transport_id = d_kod документа (переход в ИДО, CommandButton9)
        document.getElementById('toSzTransportNomer').value = r2.sz_transport_nomer || '';
        document.getElementById('toSzTransportData').value = r2.sz_transport_data || '';
        document.getElementById('toSzTransportID').value = r2.id_sz || '';
        if (r2.file_url) TransportOpsDocs._showSzFileInfo({ file_name: r2.file_name, file_url: r2.file_url });
        else TransportOpsDocs._showSzFileInfo(null);
        // VBA: MsgBox «Файл успешно загружен на портал!» / «Ошибка при загрузке файла»
        const msg = `СЗ №${r2.sz_transport_nomer || ''} от ${r2.sz_transport_data_ru || ''} создана (ID ${r2.id_sz})`;
        if (r2.upload_ok === false) {
          toast(msg + '. Файл НЕ загружен на портал: ' + (r2.upload_error || ''), 'warning');
        } else {
          toast(msg + '. Файл загружен на портал', 'success');
        }
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ==================================================================
    // ✅ [ПОСТАВКА 062] «СЗ на транс. по дост. оборуд.» — АЛГОРИТМ КАК У
    // «СЗ на транспорт» (btnCreateDokSB: документ в ЭДО по шаблону
    // sz_transport + файл заявки + подтверждение загрузки на портал),
    // ЕДИНСТВЕННОЕ ОТЛИЧИЕ — tip:'oborud': НАПРАВЛЕНИЕ МЕНЯЕТСЯ МЕСТАМИ.
    // По факту операция «ПТО отправитель» (Исходящая), но алгоритм
    // отрабатывает КАК БУДТО «ПТО получатель» (Входящая): заказчик ПТО
    // (вкладка «Заказчик») = получатель, фирма вкладки
    // «Получатель/Отправитель» = отправитель. Номер/дата/ID —
    // sz_oborud_* в transport_oper (guard «уже была создана» — свой).
    // ==================================================================
    document.getElementById('btnCreateSzOborud').onclick = async () => {
      const btn = document.getElementById('btnCreateSzOborud');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (document.getElementById('toSzOborudID').value) {
        toast('СЗ на транс. по дост. оборуд. уже была создана', 'error');
        return;
      }
      btn.disabled = true;
      try {
        toast('Создание СЗ: документ в ЭДО и файл заявки...', 'warning');
        const r = await api('POST', '/api/transport-oper/create-sz', { id_transporta: operId, preview: true, tip: 'oborud' });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        let confirmed = false;
        if (r.preview_html) {
          confirmed = await showExcelPreview(
            { sz: r.preview_html },
            { sz: { label: '📄 Заявка на отгрузку' } },
            {
              title: '📋 Предпросмотр СЗ перед загрузкой на портал',
              cancelText: '✖ Отменить создание СЗ',
              confirmText: '✅ Подтвердить и загрузить на портал',
              downloadUrl: r.file_url,
              downloadName: r.file_name
            }
          );
        } else {
          confirmed = window.confirm('Предпросмотр недоступен. Загрузить файл заявки на портал?');
        }
        if (!confirmed) {
          await api('POST', '/api/transport-oper/create-sz-confirm', { id_transporta: operId, cancel: true, file_name: r.file_name, tip: 'oborud' });
          toast('Создание СЗ отменено — файл заявки удалён', 'warning');
          return;
        }
        toast('Загрузка файла на портал...', 'warning');
        const r2 = await api('POST', '/api/transport-oper/create-sz-confirm', {
          id_transporta: operId,
          tip: 'oborud',
          kod: r.id_sz,
          sz_nomer: r.sz_transport_nomer,
          sz_data: r.sz_transport_data,
          sz_data_ru: r.sz_transport_data_ru,
          krat_sod: r.krat_sod,
          file_name: r.file_name
        });
        if (r2.error) { toast('Ошибка: ' + r2.error, 'error'); return; }
        document.getElementById('toSzOborudNomer').value = r2.sz_transport_nomer || '';
        document.getElementById('toSzOborudData').value = r2.sz_transport_data || '';
        document.getElementById('toSzOborudID').value = r2.id_sz || '';
        const msg = `СЗ на транс. по дост. оборуд. №${r2.sz_transport_nomer || ''} от ${r2.sz_transport_data_ru || ''} создана (ID ${r2.id_sz})`;
        // ✅ [ПОСТАВКА 196]: письмо «Уважаемый ИО!» (текст СЗ) — статус
        // сохранения приходит с сервера (letter_saved/letter_error)
        if (r2.upload_ok === false) {
          toast(msg + '. Файл НЕ загружен на портал: ' + (r2.upload_error || ''), 'warning');
        } else if (r2.letter_saved === false) {
          // файл ушёл, но текст письма — нет: правится кнопкой «Ред.»
          toast(msg + '. Файл загружен, но текст письма НЕ сохранён: ' +
            (r2.letter_error || '') + ' — поправьте кнопкой «Ред.»', 'warning');
        } else {
          toast(msg + '. Файл загружен, текст письма сохранён', 'success');
        }
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // «Ред.» — текст СЗ на портале по d_kod = toSzOborudID (модалка T39-C)
    document.getElementById('btnEditSzTextOborud').onclick = async () => {
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (!document.getElementById('toSzOborudID').value) {
        toast('СЗ на транс. по дост. оборуд. не создана', 'error');
        return;
      }
      const modal = document.getElementById('szLetterModal');
      const info = document.getElementById('szLetterInfo');
      const ta = document.getElementById('szLetterText');
      const editor = document.getElementById('szLetterEditor');
      const btnSave = document.getElementById('szLetterSave');
      const btnCreateSb = document.getElementById('szLetterCreateSb');
      btnSave.style.display = '';
      btnCreateSb.style.display = 'none';
      szSbDraftOperId = null;
      szPropuskDraftOperId = null;
      // открыта СЗ на транс. по дост. оборуд. — «Сохранить на портал» по её d_kod
      szLetterEditDkod = document.getElementById('toSzOborudID').value;
      btnSave.disabled = true;
      info.textContent = 'Загрузка текста с портала…';
      ta.value = '';
      editor.innerHTML = '';
      setSzLetterMode(false);
      modal.classList.remove('hidden');
      try {
        const r = await api('GET', '/api/transport-oper/sz-letter?d_kod=' +
          encodeURIComponent(document.getElementById('toSzOborudID').value));
        if (r.error) {
          modal.classList.add('hidden');
          toast('Ошибка: ' + r.error, 'error');
          return;
        }
        ta.value = r.letter || '';
        editor.innerHTML = r.letter || '';
        info.textContent = 'СЗ на транс. по дост. оборуд. №' + (r.d_nom || '') + ' от ' + (r.date_doc || '') +
          ' (ID ' + (r.id_sz || '') + ')';
        btnSave.disabled = false;
      } catch (e) {
        modal.classList.add('hidden');
        toast('Сетевая ошибка: ' + e.message, 'error');
      }
    };

    // «🌐 Откр.» — СЗ на транс. по дост. оборуд. на сайте ЭДО
    // ✅ [ПОСТАВКА 194]: переход по ссылке в браузере по умолчанию (window.open)
    document.getElementById('btnGoIdoOborud').onclick = async () => {
      const btn = document.getElementById('btnGoIdoOborud');
      const szOborudId = document.getElementById('toSzOborudID').value;
      if (!szOborudId) {
        toast('СЗ на транс. по дост. оборуд. не создана', 'error');
        return;
      }
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/open-sz-browser', { d_kod: szOborudId });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        if (r.url) window.open(r.url, '_blank'); // ✅ [194]: браузер по умолчанию
        else toast('Ссылка на СЗ не получена', 'error');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // «✖» — удалить СЗ (sz_oborud_id/nomer/data)
    document.getElementById('btnDelSzOborud').onclick = async () => {
      const btn = document.getElementById('btnDelSzOborud');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      const szOborudId = document.getElementById('toSzOborudID').value;
      if (!szOborudId) { toast('СЗ на транс. по дост. оборуд. не создана', 'error'); return; }
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (!window.confirm('Удалить СЗ из системы ВАЗ и очистить номер/дату/ID? Действие необратимо.')) return;
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/delete-sz', { id_transporta: operId, d_kod: szOborudId, tip: 'oborud' });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        document.getElementById('toSzOborudNomer').value = '';
        document.getElementById('toSzOborudData').value = '';
        document.getElementById('toSzOborudID').value = '';
        toast('СЗ удалена из системы ВАЗ, поля и база очищены', 'success');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ==================================================================
    // ✅ [ПОСТАВКА 062] «СЗ о пропуске лег. трансп:» — параметры создания
    // КАК У «СЗ в СБ об отгрузке» (btnCreateSzSb): (1) POST sz-propusk-
    // preview — сервер собирает текст письма из БД (дата, легковой
    // автомобиль из «Транспортного средства», цех погрузки, фирма-
    // подрядчик с кодом поставщика и договором, детали позиций, водитель
    // с в/у); (2) текст в модальном окне WYSIWYG — правится, кнопка
    // «Создать СЗ» отправляет его в create-sz-propusk. Шаблон ЭДО —
    // d_kod=66039591 (config/edo.json → shablon.sz_propusk), тема —
    // tema.sz_propusk, подписант/режим номера — как у СЗ в СБ.
    // Результат: sz_propusk_id (d_kod), sz_propusk_nomer (номер),
    // sz_propusk_data (дата) в transport_oper.
    // ==================================================================
    document.getElementById('btnCreateSzPropusk').onclick = async () => {
      const btn = document.getElementById('btnCreateSzPropusk');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (document.getElementById('toSzPropuskID').value) {
        toast('СЗ о пропуске лег. транспорта уже была создана', 'error');
        return;
      }
      btn.disabled = true;
      try {
        const p = await api('POST', '/api/transport-oper/sz-propusk-preview', { id_transporta: operId });
        if (p.error) { toast('Ошибка: ' + p.error, 'error'); return; }
        openSzPropuskModal(operId, p);
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // «Ред.» — текст СЗ на портале по d_kod = toSzPropuskID (модалка T39-C)
    document.getElementById('btnEditSzTextPropusk').onclick = async () => {
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (!document.getElementById('toSzPropuskID').value) {
        toast('СЗ о пропуске лег. транспорта не создана', 'error');
        return;
      }
      const modal = document.getElementById('szLetterModal');
      const info = document.getElementById('szLetterInfo');
      const ta = document.getElementById('szLetterText');
      const editor = document.getElementById('szLetterEditor');
      const btnSave = document.getElementById('szLetterSave');
      const btnCreateSb = document.getElementById('szLetterCreateSb');
      btnSave.style.display = '';
      btnCreateSb.style.display = 'none';
      szSbDraftOperId = null;
      szPropuskDraftOperId = null;
      // открыта СЗ о пропуске — «Сохранить на портал» по её d_kod
      szLetterEditDkod = document.getElementById('toSzPropuskID').value;
      btnSave.disabled = true;
      info.textContent = 'Загрузка текста с портала…';
      ta.value = '';
      editor.innerHTML = '';
      setSzLetterMode(false);
      modal.classList.remove('hidden');
      try {
        const r = await api('GET', '/api/transport-oper/sz-letter?d_kod=' +
          encodeURIComponent(document.getElementById('toSzPropuskID').value));
        if (r.error) {
          modal.classList.add('hidden');
          toast('Ошибка: ' + r.error, 'error');
          return;
        }
        ta.value = r.letter || '';
        editor.innerHTML = r.letter || '';
        info.textContent = 'СЗ о пропуске №' + (r.d_nom || '') + ' от ' + (r.date_doc || '') +
          ' (ID ' + (r.id_sz || '') + ')';
        btnSave.disabled = false;
      } catch (e) {
        modal.classList.add('hidden');
        toast('Сетевая ошибка: ' + e.message, 'error');
      }
    };

    // «🌐 Откр.» — СЗ о пропуске на сайте ЭДО
    // ✅ [ПОСТАВКА 194]: переход по ссылке в браузере по умолчанию (window.open)
    document.getElementById('btnGoIdoPropusk').onclick = async () => {
      const btn = document.getElementById('btnGoIdoPropusk');
      const szPropuskId = document.getElementById('toSzPropuskID').value;
      if (!szPropuskId) {
        toast('СЗ о пропуске лег. транспорта не создана', 'error');
        return;
      }
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/open-sz-browser', { d_kod: szPropuskId });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        if (r.url) window.open(r.url, '_blank'); // ✅ [194]: браузер по умолчанию
        else toast('Ссылка на СЗ не получена', 'error');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // «✖» — удалить СЗ (sz_propusk_id/nomer/data)
    document.getElementById('btnDelSzPropusk').onclick = async () => {
      const btn = document.getElementById('btnDelSzPropusk');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      const szPropuskId = document.getElementById('toSzPropuskID').value;
      if (!szPropuskId) { toast('СЗ о пропуске лег. транспорта не создана', 'error'); return; }
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (!window.confirm('Удалить СЗ из системы ВАЗ и очистить номер/дату/ID? Действие необратимо.')) return;
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/delete-sz', { id_transporta: operId, d_kod: szPropuskId, tip: 'propusk' });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        document.getElementById('toSzPropuskNomer').value = '';
        document.getElementById('toSzPropuskData').value = '';
        document.getElementById('toSzPropuskID').value = '';
        toast('СЗ удалена из системы ВАЗ, поля и база очищены', 'success');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ✅ T43: «Создать СЗ в СБ об отгрузке» — ДВА ШАГА: (1) POST sz-sb-preview
    // — сервер собирает текст письма из БД (фирмы/заказы/договоры транспортных
    // позиций, фраза о таре — по типу груза листы/прутки) и список файлов
    // подписанных заказов (ssylka_reshenie); (2) текст открывается в
    // модальном окне WYSIWYG (T39-C) — пользователь правит его и кнопкой
    // «Создать СЗ в СБ» отправляет в create-sz-sb (letter). Подписант —
    // «Савченко В.М.» (16385) устанавливается на сервере. Результат: № СЗ
    // в СБ об отгрузке (номер), Дата и ID СЗ в СБ об отгрузке (sz_sb_id).
    document.getElementById('btnCreateSzSb').onclick = async () => {
      const btn = document.getElementById('btnCreateSzSb');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      // аналог VBA «Письмо уже было создано» — у СБ-письма свой идентификатор
      if (document.getElementById('toSzSbId').value) {
        toast('СЗ в СБ уже была создана', 'error');
        return;
      }
      btn.disabled = true;
      try {
        // ✅ T43: предпросмотр письма (без обращения к порталу) -> модалка
        const p = await api('POST', '/api/transport-oper/sz-sb-preview', { id_transporta: operId });
        if (p.error) { toast('Ошибка: ' + p.error, 'error'); return; }
        openSzSbModal(operId, p);
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ✅ T44 → [ПОСТАВКА 194]: «Открыть сайт с документом» (СЗ на транспорт)
    // — карточка СЗ открывается ПЕРЕХОДОМ ПО ССЫЛКЕ в браузере ПО УМОЛЧАНИЮ
    // (window.open): сервер по POST open-sz-browser (d_kod) возвращает только
    // URL (tportal.vaz.ru/kisp/main.aspx?d_kod=…), окно открывает сам клиент.
    // Раньше сервер поднимал puppeteer-core с отдельным профилем на каждый
    // клик — дорого по ресурсам; браузер автоматизации оставлен ТОЛЬКО для
    // накладной М-15 (btnGoNakl — автопоиск по номеру). Basic-аутентификацию
    // портал запросит в открывшемся браузере (VBA AuthPopup больше не нужен).
    document.getElementById('btnGoIdoSB').onclick = async () => {
      const btn = document.getElementById('btnGoIdoSB');
      const szId = document.getElementById('toSzTransportID').value;
      // VBA: If transOp.szTransportID = "" Then «Письмо не создано»
      if (!szId) {
        toast('Письмо не создано', 'error');
        return;
      }
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/open-sz-browser', { d_kod: szId });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        if (r.url) window.open(r.url, '_blank'); // ✅ [194]: браузер по умолчанию
        else toast('Ссылка на СЗ не получена', 'error');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ✅ T44 → [ПОСТАВКА 194]: «Открыть сайт с документом» (СЗ в СБ об
    // отгрузке) — тот же переход по ссылке (window.open), d_kod = ID СЗ
    // в СБ об отгрузке (toSzSbId).
    document.getElementById('btnGoIdoSb').onclick = async () => {
      const btn = document.getElementById('btnGoIdoSb');
      const szSbId = document.getElementById('toSzSbId').value;
      if (!szSbId) {
        toast('СЗ в СБ об отгрузке не создана', 'error');
        return;
      }
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/open-sz-browser', { d_kod: szSbId });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        if (r.url) window.open(r.url, '_blank'); // ✅ [194]: браузер по умолчанию
        else toast('Ссылка на СЗ не получена', 'error');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };
    // ✅ T47: «Удалить СЗ» (красный крестик, title «Удалить СЗ») — СЗ на
    // транспорт: POST delete-sz -> сервер делает GET document_delete.aspx?
    // d_kod= в системе ВАЗ (✅ [ПОСТАВКА 193]: tportal.vaz.ru/kisp/… —
    // docs.vaz.ru наружу не публикуется) и очищает sz_transport_id/nomer/
    // data в БД; клиент очищает поля строки. При ошибке портала база
    // НЕ очищается.
    document.getElementById('btnDelSzTransport').onclick = async () => {
      const btn = document.getElementById('btnDelSzTransport');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      const szId = document.getElementById('toSzTransportID').value;
      // VBA: If transOp.szTransportID = "" Then «Письмо не создано»
      if (!szId) { toast('Письмо не создано', 'error'); return; }
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (!window.confirm('Удалить СЗ из системы ВАЗ и очистить номер/дату/ID? Действие необратимо.')) return;
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/delete-sz', { id_transporta: operId, d_kod: szId, tip: 'transport' });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        document.getElementById('toSzTransportNomer').value = '';
        document.getElementById('toSzTransportData').value = '';
        document.getElementById('toSzTransportID').value = '';
        toast('СЗ удалена из системы ВАЗ, поля и база очищены', 'success');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ✅ T47: «Удалить СЗ» — СЗ в СБ об отгрузке (sz_sb_id/nomer/data).
    document.getElementById('btnDelSzSb').onclick = async () => {
      const btn = document.getElementById('btnDelSzSb');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      const szSbId = document.getElementById('toSzSbId').value;
      if (!szSbId) { toast('СЗ в СБ об отгрузке не создана', 'error'); return; }
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (!window.confirm('Удалить СЗ в СБ из системы ВАЗ и очистить номер/дату/ID? Действие необратимо.')) return;
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/delete-sz', { id_transporta: operId, d_kod: szSbId, tip: 'sb' });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        document.getElementById('toSzSBOtgruzka').value = '';
        document.getElementById('toSzSBOtgruzkaD').value = '';
        document.getElementById('toSzSbId').value = '';
        toast('СЗ в СБ удалена из системы ВАЗ, поля и база очищены', 'success');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ==================================================================
    // ✅ [ПОСТАВКА 056] «ШАГИ ВЫПОЛНЕНИЯ» (блок hrStepsPanel, направление
    // «ПТО получатель» — Входящая). Шаг 1 — СЗ в ЭДО «О передаче на
    // ответственное хранение» (шаблон 66036963): создаётся аналогично
    // btnCreateDokSB, текст письма — срок хранения (с текущей даты до
    // + 1 год) и перечень позиций «заказ ПТО № …, деталь … - наименование,
    // … шт., изгот. цех …». Номер письма/дата/ID — sz_hr_* в transport_oper.
    // ==================================================================

    // «Создать СЗ в ЭДО» (шаг 1 блока «Шаги выполнения»)
    document.getElementById('btnCreateSzHr').onclick = async () => {
      const btn = document.getElementById('btnCreateSzHr');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      // аналог VBA «Письмо уже было создано» — свой идентификатор
      if (document.getElementById('toSzHrId').value) {
        toast('СЗ на передачу на ответственное хранение уже была создана', 'error');
        return;
      }
      btn.disabled = true;
      try {
        toast('Создание СЗ «О передаче на ответственное хранение»...', 'warning');
        const r = await api('POST', '/api/transport-oper/create-sz-hr', { id_transporta: operId });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        // VBA: txtSzTransportNomer/Data <- карточка ЭДО (D_NOM/DATE_DOC)
        document.getElementById('toSzHrNomer').value = r.sz_hr_nomer || '';
        document.getElementById('toSzHrData').value = r.sz_hr_data || '';
        document.getElementById('toSzHrId').value = r.id_sz_hr || '';
        TransportOpsDocs._updateHrStepState();
        const hint = document.getElementById('hrStepHint');
        if (hint) {
          hint.textContent = 'Срок хранения: с ' + (r.srok_s || '') + ' по ' + (r.srok_po || '') +
            ' · тема: ' + (r.krat_sod || '') +
            (r.sz_nomer_mode === 'otlozh' ? ' · номер присвоен в отложенном режиме' : '');
          hint.style.display = '';
        }
        const msg = `СЗ №${r.sz_hr_nomer || ''} от ${r.sz_hr_data_ru || ''} создана (ID ${r.id_sz_hr})` +
          ` — срок хранения с ${r.srok_s} по ${r.srok_po}`;
        if (r.letter_saved === false) {
          toast(msg + '. Текст письма НЕ сохранён: ' + (r.letter_error || ''), 'warning');
        } else {
          toast(msg, 'success');
        }
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // «Ред.» — текст СЗ на портале (та же модалка T39-C, что у СЗ в СБ;
    // [ПОСТАВКА 037]: szLetterEditDkod помнит ЧЬЁ письмо открыто)
    document.getElementById('btnEditSzTextHr').onclick = async () => {
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (!document.getElementById('toSzHrId').value) {
        toast('СЗ на передачу на ответственное хранение не создана', 'error');
        return;
      }
      const modal = document.getElementById('szLetterModal');
      const info = document.getElementById('szLetterInfo');
      const ta = document.getElementById('szLetterText');
      const editor = document.getElementById('szLetterEditor');
      const btnSave = document.getElementById('szLetterSave');
      const btnCreateSb = document.getElementById('szLetterCreateSb');
      btnSave.style.display = '';
      btnCreateSb.style.display = 'none';
      szSbDraftOperId = null;
      szPropuskDraftOperId = null; // ✅ [ПОСТАВКА 062] черновик пропуска сброшен
      // [ПОСТАВКА 037]: открыта СЗ на отв. хранение — «Сохранить на портал»
      // сохранит текст в письмо по её d_kod
      szLetterEditDkod = document.getElementById('toSzHrId').value;
      btnSave.disabled = true;
      info.textContent = 'Загрузка текста с портала…';
      ta.value = '';
      editor.innerHTML = '';
      setSzLetterMode(false); // модалка открывается в WYSIWYG
      modal.classList.remove('hidden');
      try {
        const r = await api('GET', '/api/transport-oper/sz-letter?d_kod=' +
          encodeURIComponent(document.getElementById('toSzHrId').value));
        if (r.error) {
          modal.classList.add('hidden');
          toast('Ошибка: ' + r.error, 'error');
          return;
        }
        ta.value = r.letter || '';
        editor.innerHTML = r.letter || '';
        info.textContent = 'СЗ на отв. хранение №' + (r.d_nom || '') + ' от ' + (r.date_doc || '') +
          ' (ID ' + (r.id_sz || '') + ')';
        btnSave.disabled = false;
      } catch (e) {
        modal.classList.add('hidden');
        toast('Сетевая ошибка: ' + e.message, 'error');
      }
    };

    // «🌐 Откр.» — СЗ на отв. хранение на сайте ЭДО
    // ✅ [ПОСТАВКА 194]: переход по ссылке в браузере по умолчанию (window.open)
    document.getElementById('btnGoIdoHr').onclick = async () => {
      const btn = document.getElementById('btnGoIdoHr');
      const szHrId = document.getElementById('toSzHrId').value;
      if (!szHrId) {
        toast('СЗ на передачу на ответственное хранение не создана', 'error');
        return;
      }
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/open-sz-browser', { d_kod: szHrId });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        if (r.url) window.open(r.url, '_blank'); // ✅ [194]: браузер по умолчанию
        else toast('Ссылка на СЗ не получена', 'error');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // «✖» — удалить СЗ (sz_hr_id/nomer/data)
    document.getElementById('btnDelSzHr').onclick = async () => {
      const btn = document.getElementById('btnDelSzHr');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      const szHrId = document.getElementById('toSzHrId').value;
      if (!szHrId) { toast('СЗ на передачу на ответственное хранение не создана', 'error'); return; }
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (!window.confirm('Удалить СЗ из системы ВАЗ и очистить номер/дату/ID? Действие необратимо.')) return;
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/delete-sz', { id_transporta: operId, d_kod: szHrId, tip: 'hr' });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        document.getElementById('toSzHrNomer').value = '';
        document.getElementById('toSzHrData').value = '';
        document.getElementById('toSzHrId').value = '';
        TransportOpsDocs._updateHrStepState();
        toast('СЗ удалена из системы ВАЗ, поля и база очищены', 'success');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ✅ T38: «Добавить накладную М-15» — ПОЛНЫЙ ПОРТ VBA cmdAddNakl_M15_Click:
    // guard-и -> сервер группирует позиции по основанию (договору), оснастка
    // с «/» разделяется на две позиции -> по каждой группе modNaklad.Add в
    // системе ВАЗ (SIPORA tportal.vaz.ru/sipora/ou38) -> поля
    // txtFormM15UPD (номера через «, » или «0») / txtFormM15UPD_D (дата
    // отгрузки) -> итоговое сообщение как VBA finalMsg (ok/warning).
    document.getElementById('btnAddNaklM15').onclick = async () => {
      const btn = document.getElementById('btnAddNaklM15');
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/create-m15', { id_transporta: operId });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        // VBA: txtFormM15UPD = номера через «, » (или «0»);
        // txtFormM15UPD_D = shippingDate (поле формы — input type=date, ISO)
        document.getElementById('toFormM15UPD').value = r.numbers || '0';
        document.getElementById('toFormM15UPD_D').value = r.data_iso || '';
        // VBA: finalMsg «Создано накладных: N из M …», ok/warning
        toast(r.message || ('Создано накладных: ' + (r.created || 0) + ' из ' + (r.total || 0)),
              r.message_type === 'warning' ? 'warning' : 'success');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ✅ T39-C: WYSIWYG-редактор текста СЗ (простой, как RTF): contenteditable
    // рендерит HTML LETTER — теги невидимы, пользователь правит только текст.
    // Панель форматирования на document.execCommand (bold/italic/underline/…),
    // кнопка «HTML» переключает в режим исходной разметки (теги видны).
    let szLetterSrcMode = false;
    const setSzLetterMode = (src) => {
      const ta = document.getElementById('szLetterText');
      const editor = document.getElementById('szLetterEditor');
      const toolbar = document.getElementById('szLetterToolbar');
      const btn = document.getElementById('szLetterSourceBtn');
      szLetterSrcMode = src;
      if (szLetterViewMode) setSzLetterViewMode(false); // ✅ T61: выход из просмотра
      editor.style.display = src ? 'none' : '';
      toolbar.style.display = src ? 'none' : '';
      ta.hidden = !src;
      if (src) {
        ta.value = editor.innerHTML;
      } else if (ta.value !== '') {
        editor.innerHTML = ta.value;
      }
      if (btn) btn.classList.toggle('szl-on', src);
    };
    // ✅ T61: режим «Только просмотр» (документ подписан на портале):
    // редактор contenteditable=false, панель форматирования и кнопки
    // сохранения/создания скрыты — письмо можно только посмотреть
    let szLetterViewMode = false;
    const setSzLetterViewMode = (view) => {
      szLetterViewMode = !!view;
      const editor = document.getElementById('szLetterEditor');
      const toolbar = document.getElementById('szLetterToolbar');
      const btnSave = document.getElementById('szLetterSave');
      const btnCreateSb = document.getElementById('szLetterCreateSb');
      if (!editor) return;
      if (view) {
        editor.contentEditable = 'false';
        editor.style.background = '#f6f7f9';
        toolbar.style.display = 'none';
        btnSave.style.display = 'none';
        btnCreateSb.style.display = 'none';
      } else {
        editor.contentEditable = 'true';
        editor.style.background = '#fff';
      }
    };
    document.querySelectorAll('#szLetterToolbar [data-cmd]').forEach((b) => {
      b.addEventListener('mousedown', (e) => e.preventDefault()); // выделение не сбрасывается
      b.addEventListener('click', () => {
        const editor = document.getElementById('szLetterEditor');
        editor.focus();
        document.execCommand(b.dataset.cmd, false, null);
      });
    });
    document.getElementById('szLetterSourceBtn').onclick = () => setSzLetterMode(!szLetterSrcMode);

    // ✅ T39: «Редактировать текст СЗ» — модальное окно редактирования тела
    // письма (LETTER) с сохранением через SaveTemplateToPortal (VBA modEDO,
    // POST SaveShablon.aspx). Открытие: guard-и «операция не выбрана» /
    // «Письмо не создано» (VBA CommandButton9) -> GET sz-letter — текст
    // загружается с портала (ViewShablon.aspx?mode=edit&d_kod=, закомм.
    // строка VBA frmTransportOper) -> textarea. Кнопка «Сохранить на
    // портал» -> POST save-sz-template (SaveShablon.aspx, как в VBA).
    document.getElementById('btnEditSzText').onclick = async () => {
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      // VBA: If Me.lstTransportOper.ListIndex <= 0 Then «Транспортная опреация не выбрана»
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      // VBA (CommandButton9): If transOp.szTransportID = "" Then «Письмо не создано»
      if (!document.getElementById('toSzTransportID').value) {
        toast('Письмо не создано', 'error');
        return;
      }
      const modal = document.getElementById('szLetterModal');
      const info = document.getElementById('szLetterInfo');
      const ta = document.getElementById('szLetterText');
      const editor = document.getElementById('szLetterEditor');
      const btnSave = document.getElementById('szLetterSave');
      const btnCreateSb = document.getElementById('szLetterCreateSb');
      // ✅ T43: обычный режим модалки — «Сохранить на портал»; кнопка
      // «Создать СЗ в СБ» видна только в режиме предпросмотра нового письма
      btnSave.style.display = '';
      btnCreateSb.style.display = 'none';
      szSbDraftOperId = null;
      szPropuskDraftOperId = null; // ✅ [ПОСТАВКА 062] черновик пропуска сброшен
      szLetterEditDkod = null; // [ПОСТАВКА 037] открыта СЗ НА ТРАНСПОРТ — сохранение по id_transporta
      btnSave.disabled = true;
      info.textContent = 'Загрузка текста с портала…';
      ta.value = '';
      editor.innerHTML = '';
      setSzLetterMode(false); // ✅ T39-C: модалка всегда открывается в WYSIWYG
      modal.classList.remove('hidden');
      try {
        const r = await api('GET', '/api/transport-oper/sz-letter?id_transporta=' + encodeURIComponent(operId));
        if (r.error) {
          modal.classList.add('hidden');
          toast('Ошибка: ' + r.error, 'error');
          return;
        }
        // VBA: поле LETTER страницы ViewShablon.aspx?mode=edit (тело письма)
        // ✅ T39-C: HTML рендерится в contenteditable; исходник — в textarea
        ta.value = r.letter || '';
        editor.innerHTML = r.letter || '';
        // [ПОСТАВКА 037] блок «подписан» был продублирован (второй — мёртвый
        // код), а в шапке письма СЗ НА ТРАНСПОРТ выводилась метка «СЗ в СБ №»
        if (r.signed) {
          // ✅ T61: документ подписан на портале — письмо только для просмотра
          setSzLetterViewMode(true);
          info.textContent = 'Документ ПОДПИСАН на портале — просмотр без редактирования. СЗ №' +
            (r.d_nom || '') + ' от ' + (r.date_doc || '') + ' (ID ' + (r.id_sz || '') + ')';
          return;
        }
        info.textContent = 'СЗ №' + (r.d_nom || '') + ' от ' + (r.date_doc || '') +
          ' (ID ' + (r.id_sz || '') + ')';
        btnSave.disabled = false;
      } catch (e) {
        modal.classList.add('hidden');
        toast('Сетевая ошибка: ' + e.message, 'error');
      }
    };

    // ✅ T39: «Отмена» — закрыть окно без сохранения
    document.getElementById('szLetterCancel').onclick = () => {
      document.getElementById('szLetterModal').classList.add('hidden');
      szSbDraftOperId = null; // ✅ T43: предпросмотр СЗ в СБ отменён
      szPropuskDraftOperId = null; // ✅ [ПОСТАВКА 062] предпросмотр СЗ о пропуске отменён
      szLetterEditDkod = null; // [ПОСТАВКА 037] контекст правки сброшен
    };

    // ✅ T39: «Сохранить на портал» — POST save-sz-template ->
    // VBA SaveTemplateToPortal (SaveShablon.aspx; результат = HTTP 200)
    document.getElementById('szLetterSave').onclick = async () => {
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      const modal = document.getElementById('szLetterModal');
      const btnSave = document.getElementById('szLetterSave');
      // ✅ T39-C: HTML берётся из активного режима (WYSIWYG innerHTML или исходник)
      const letter = szLetterSrcMode
        ? document.getElementById('szLetterText').value
        : document.getElementById('szLetterEditor').innerHTML;
      btnSave.disabled = true;
      try {
        // [ПОСТАВКА 037] сохраняем ИМЕННО тот документ, который открыт в
        // модалке: правка письма «СЗ в СБ об отгрузке» уходит ПО d_kod
        // письма СБ (szLetterEditDkod); СЗ на транспорт — прежний поток
        // по id_transporta (сервер возьмёт sz_transport_id операции)
        const r = await api('POST', '/api/transport-oper/save-sz-template',
          szLetterEditDkod
            ? { id_transporta: operId, d_kod: szLetterEditDkod, letter: letter }
            : { id_transporta: operId, letter: letter });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        // VBA: Debug.Print «[SAVE] Status: 200» -> окно закрывается
        modal.classList.add('hidden');
        toast('Текст СЗ сохранён на портале', 'success');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btnSave.disabled = false;
      }
    };

    // ✅ T43: предпросмотр/редактирование письма СЗ в СБ в модальном окне
    // (тот же WYSIWYG-редактор T39-C). Кнопка «Сохранить на портал» в этом
    // режиме скрыта — вместо неё «Создать СЗ в СБ», которая отправляет
    // отредактированный текст в create-sz-sb (letter) и закрывает окно.
    // [ПОСТАВКА 037] d_kod документа, открытого в модалке текста письма:
    // null — СЗ на транспорт (сохранение по id_transporta, d_kod сервер
    // берёт из sz_transport_id операции); непустой — СЗ в СБ об отгрузке
    // (сохранение ПО ЭТОМУ d_kod). Управляет формой POST в szLetterSave.
    let szLetterEditDkod = null;
    let szSbDraftOperId = null;
    // ✅ [ПОСТАВКА 062]: черновик предпросмотра «СЗ о пропуске лег. трансп.»
    // (модалка общая с СЗ в СБ): непустой — кнопка «Создать СЗ» отправляет
    // текст в create-sz-propusk и заполняет toSzPropusk*
    let szPropuskDraftOperId = null;
    const openSzSbModal = (operId, preview) => {
      szSbDraftOperId = operId;
      szPropuskDraftOperId = null; // ✅ [ПОСТАВКА 062] это предпросмотр СЗ в СБ
      szLetterEditDkod = null; // [ПОСТАВКА 037] предпросмотр НОВОГО письма СБ — сохранение идёт в create-sz-sb
      const modal = document.getElementById('szLetterModal');
      const info = document.getElementById('szLetterInfo');
      const ta = document.getElementById('szLetterText');
      const editor = document.getElementById('szLetterEditor');
      const btnSave = document.getElementById('szLetterSave');
      const btnCreate = document.getElementById('szLetterCreateSb');
      ta.value = preview.letter || '';
      editor.innerHTML = preview.letter || '';
      setSzLetterMode(false); // модалка открывается в WYSIWYG
      const files = preview.files || [];
      const filesOk = files.filter((f) => f.exists).length;
      // ✅ T52: показываем РЕАЛЬНУЮ тему письма (tema.sz_sb с подстановками)
      info.textContent = 'Тема: «' + (preview.tema || 'об отгрузке') + '». Текст письма СЗ в СБ об отгрузке — проверьте, исправьте и нажмите «Создать СЗ в СБ»' +
        ' (фирм: ' + (preview.firms || []).length + ', заказов: ' + (preview.orders || []).length +
        ', файлов решений: ' + filesOk + ' из ' + files.length + ')';
      btnSave.style.display = 'none';
      btnCreate.style.display = '';
      btnCreate.disabled = false;
      modal.classList.remove('hidden');
    };
    // ✅ [ПОСТАВКА 062]: предпросмотр письма «СЗ о пропуске лег. трансп.»
    // в той же модалке WYSIWYG: текст из БД, «Сохранить на портал» скрыта —
    // вместо неё «Создать СЗ» (szLetterCreateSb с szPropuskDraftOperId)
    const openSzPropuskModal = (operId, preview) => {
      szPropuskDraftOperId = operId;
      szSbDraftOperId = null;
      szLetterEditDkod = null;
      const modal = document.getElementById('szLetterModal');
      const info = document.getElementById('szLetterInfo');
      const ta = document.getElementById('szLetterText');
      const editor = document.getElementById('szLetterEditor');
      const btnSave = document.getElementById('szLetterSave');
      const btnCreate = document.getElementById('szLetterCreateSb');
      ta.value = preview.letter || '';
      editor.innerHTML = preview.letter || '';
      setSzLetterMode(false); // модалка открывается в WYSIWYG
      info.textContent = 'Тема: «' + (preview.tema || 'О въезде легкового ТС на погрузку деталей') +
        '». Текст письма СЗ о пропуске лег. трансп. — проверьте, исправьте и нажмите «Создать СЗ»' +
        (preview.warn ? ' · ' + preview.warn : '');
      btnSave.style.display = 'none';
      btnCreate.style.display = '';
      btnCreate.disabled = false;
      modal.classList.remove('hidden');
    };
    document.getElementById('szLetterCreateSb').onclick = async () => {
      // ✅ [ПОСТАВКА 062]: модалка общая — чей предпросмотр открыт:
      // szPropuskDraftOperId → СЗ о пропуске (create-sz-propusk → sz_propusk_*),
      // иначе СЗ в СБ об отгрузке (create-sz-sb → sz_sb_*)
      const isPropusk = !!szPropuskDraftOperId;
      const operId = isPropusk ? szPropuskDraftOperId : szSbDraftOperId;
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      const modal = document.getElementById('szLetterModal');
      const btnCreate = document.getElementById('szLetterCreateSb');
      // ✅ T39-C: HTML берётся из активного режима (WYSIWYG innerHTML или исходник)
      const letter = szLetterSrcMode
        ? document.getElementById('szLetterText').value
        : document.getElementById('szLetterEditor').innerHTML;
      btnCreate.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/create-sz-' + (isPropusk ? 'propusk' : 'sb'), { id_transporta: operId, letter: letter });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; } // окно остаётся открытым — можно повторить
        modal.classList.add('hidden');
        szSbDraftOperId = null;
        szPropuskDraftOperId = null;
        if (isPropusk) {
          document.getElementById('toSzPropuskNomer').value = r.sz_propusk_nomer || '';
          document.getElementById('toSzPropuskData').value = r.sz_propusk_data || '';
          document.getElementById('toSzPropuskID').value = r.id_sz_propusk || '';
          // ✅ T55-подход: при отложенном присвоении номера портал может не
          // вернуть номер сразу — указываем это явно
          const propuskHead = (r.sz_propusk_nomer || '')
            ? ('СЗ о пропуске №' + r.sz_propusk_nomer + ' от ' + (r.sz_propusk_data_ru || ''))
            : (r.sz_nomer_mode === 'otlozh'
                ? 'СЗ о пропуске создана (номер будет присвоен отложенно)'
                : 'СЗ о пропуске №— от ' + (r.sz_propusk_data_ru || ''));
          const msg = propuskHead + ' (ID ' + (r.id_sz_propusk || '') + '); подписант: ' + (r.podp || '');
          if (r.letter_saved === false) {
            toast(msg + '. ТЕКСТ письма НЕ сохранён: ' + (r.letter_error || ''), 'warning');
          } else {
            toast(msg, 'success');
          }
        } else {
          document.getElementById('toSzSBOtgruzka').value = r.sz_sb_nomer || '';
          document.getElementById('toSzSBOtgruzkaD').value = r.sz_sb_data || '';
          document.getElementById('toSzSbId').value = r.id_sz_sb || '';
          const nFiles = (r.uploads || []).filter((u) => u.ok).length;
          const nFilesAll = (r.uploads || []).length;
          // ✅ T55: при отложенном присвоении номера (sz_nomer.sz_sb='otlozh')
          // портал может не вернуть номер/дату сразу — указываем это явно
          const szSbHead = (r.sz_sb_nomer || '')
            ? ('СЗ в СБ №' + r.sz_sb_nomer + ' от ' + (r.sz_sb_data_ru || ''))
            : (r.sz_nomer_mode === 'otlozh'
                ? 'СЗ в СБ создана (номер будет присвоен отложенно)'
                : 'СЗ в СБ №— от ' + (r.sz_sb_data_ru || ''));
          const msg = szSbHead + ' (ID ' + (r.id_sz_sb || '') + '); подписант: ' + (r.podp || '') +
            '; фирм: ' + (r.firms || []).length + ', заказов: ' + (r.orders || []).length;
          if (r.letter_saved === false) {
            toast(msg + '. ТЕКСТ письма НЕ сохранён: ' + (r.letter_error || ''), 'warning');
          } else if (nFiles < nFilesAll) {
            toast(msg + '. Файлы на портале: ' + nFiles + ' из ' + nFilesAll, 'warning');
          } else {
            toast(msg + '. Файлы заказов (' + nFiles + ') загружены на портал', 'success');
          }
        }
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btnCreate.disabled = false;
      }
    };

    // ✅ T44: «Редактировать» (СЗ в СБ об отгрузке) — то же модальное
    // окно WYSIWYG (T39-C), но текст загружается ПО d_kod = ID СЗ в СБ
    // (GET sz-letter?d_kod=), сохранение — POST save-sz-template {d_kod}.
    document.getElementById('btnEditSzTextSb').onclick = async () => {
      const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
      if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
      if (!document.getElementById('toSzSbId').value) {
        toast('СЗ в СБ об отгрузке не создана', 'error');
        return;
      }
      const modal = document.getElementById('szLetterModal');
      const info = document.getElementById('szLetterInfo');
      const ta = document.getElementById('szLetterText');
      const editor = document.getElementById('szLetterEditor');
      const btnSave = document.getElementById('szLetterSave');
      const btnCreateSb = document.getElementById('szLetterCreateSb');
      // обычный режим модалки: «Сохранить на портал» (T43: «Создать СЗ в
      // СБ» видна только в предпросмотре нового письма)
      btnSave.style.display = '';
      btnCreateSb.style.display = 'none';
      szSbDraftOperId = null;
      szPropuskDraftOperId = null; // ✅ [ПОСТАВКА 062] черновик пропуска сброшен
      // [ПОСТАВКА 037] открыта СЗ В СБ ОБ ОТГРУЗКЕ — запоминаем её d_kod:
      // «Сохранить на портал» сохранит текст в письмо СБ (раньше текст
      // уходил в СЗ на транспорт, и письмо СЗ в СБ не менялось)
      szLetterEditDkod = document.getElementById('toSzSbId').value;
      btnSave.disabled = true;
      info.textContent = 'Загрузка текста с портала…';
      ta.value = '';
      editor.innerHTML = '';
      setSzLetterMode(false); // модалка открывается в WYSIWYG
      modal.classList.remove('hidden');
      try {
        const r = await api('GET', '/api/transport-oper/sz-letter?d_kod=' +
          encodeURIComponent(document.getElementById('toSzSbId').value));
        if (r.error) {
          modal.classList.add('hidden');
          toast('Ошибка: ' + r.error, 'error');
          return;
        }
        ta.value = r.letter || '';
        editor.innerHTML = r.letter || '';
        info.textContent = 'СЗ в СБ №' + (r.d_nom || '') + ' от ' + (r.date_doc || '') +
          ' (ID ' + (r.id_sz || '') + ')';
        btnSave.disabled = false;
      } catch (e) {
        modal.classList.add('hidden');
        toast('Сетевая ошибка: ' + e.message, 'error');
      }
    };

    // ✅ T44: «Открыть сайт с документом» (М-15/УПД) — портал SIPORA
    // открывается в Яндекс Браузере (референс nak_M_15 /api/open-in-yandex):
    // номер накладной вводится в поле A-F-SB01_NOMWB, клик «Поиск»
    // (_findsub). На форме номера через «, » (или «0») — берём первый;
    // пусто/«0» — сайт открывается без поиска (ручной поиск).
    // ✅ [ПОСТАВКА 194]: это ОСТАВЛЕННЫЙ браузер автоматизации — М-15/УПД
    // требует автозаполнения поля и нажатия «Поиск» (puppeteer-core);
    // все КНОПКИ СЗ переведены на переход по ссылке (window.open).
    document.getElementById('btnOpenNaklM15').onclick = async () => {
      const btn = document.getElementById('btnOpenNaklM15');
      const raw = (document.getElementById('toFormM15UPD').value || '').trim();
      const first = raw.split(',')[0].trim();
      const nomer = (first && first !== '0') ? first : '';
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/transport-oper/open-nakl-browser', { nomer: nomer });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        if (r.warning) { toast('Открыто с предупреждением: ' + r.warning, 'warning'); return; }
        toast(nomer
          ? 'Накладная №' + nomer + ' открыта на сайте SIPORA (Яндекс Браузер)'
          : 'Сайт SIPORA открыт в Яндекс Браузере (накладная не создана)', 'success');
      } catch (e) {
        toast('Сетевая ошибка: ' + e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };

    // ✅ [ПОСТАВКА 203] бывшая заглушка «Отправить письмо» («в разработке»)
    // — печать талонов качества: Excel по шаблону «Талон качества.xlsx»,
    // отдельный талон на каждый пришедший заказ ПТО грузовых позиций
    document.getElementById('btnEmailSP').onclick = () => {
      TransportOpsDocs.qcOpen();
    };

    // ✅ [ПОСТАВКА 203] кнопки модалок «Печать талонов качества»
    document.getElementById('qcOk').onclick = () => TransportOpsDocs.qcSubmit();
    document.getElementById('qcCancel').onclick = () => TransportOpsDocs.qcClose('qcModal');
    document.getElementById('qcClose').onclick = () => TransportOpsDocs.qcClose('qcResModal');
  },

  // ============================================================
  // ✅ [ПОСТАВКА 203] ПЕЧАТЬ ТАЛОНОВ КАЧЕСТВА (кнопка «Печать талонов
  // качества» вкладки «Документы»). Интерфейс — по образцу модального
  // окна «Экспорт в 1С — по каким заказам оплачивается позиция»
  // страницы оплаты работ: блок на грузовую позицию — чертёж + пришедшее
  // количество + чекбоксы заказов ПТО (plan.zak_pto через «;»);
  // количество по умолчанию распределено поровну по отмеченным заказам,
  // корректируется вручную; «Сформировать» — POST /api/transport-oper/
  // quality-certs → Excel по шаблону (окно результата + «Скачать файл»).
  // ============================================================
  _qcPoz: [],   // контекст модалки: {id, chertezh, naim, kolvo, zaks, rasp{}, noZaks}

  async qcOpen() {
    const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
    if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }
    try {
      const data = await api('GET', '/api/transport-oper/quality-certs-data?id_transporta=' +
        encodeURIComponent(operId));
      const pozicii = Array.isArray(data.pozicii) ? data.pozicii : [];
      if (!pozicii.length) {
        toast('В операции нет грузовых позиций — печатать талоны качества нечего', 'warning');
        return;
      }
      TransportOpsDocs._qcPoz = pozicii.map(p => ({
        id: p.id,
        chertezh: p.nomer_chertezha || p.id,
        naim: p.naimenovanie || '',
        kolvo: parseFloat(p.kolvo) || 0,
        zaks: Array.isArray(p.zaks) ? p.zaks : [],
        ceh: p.ceh || '',
        rasp: {}   // заказ → количество (равномерное по умолчанию)
      }));
      // сразу распределяем поровну по ВСЕМ заказам (пользователь может
      // снять часть заказов — перераспределение, или править вручную)
      TransportOpsDocs._qcPoz.forEach((p) => TransportOpsDocs._qcShare(p, p.zaks));
      TransportOpsDocs._qcRender(operId, data.nomer_reisa);
      document.getElementById('qcModal').classList.remove('hidden');
    } catch (e) {
      toast('Ошибка загрузки позиций операции: ' + e.message, 'error');
    }
  },

  // равномерное распределение пришедшего количества по отмеченным заказам
  // (целое — целыми шт., остаток — первым заказам; дробное — до 3 знаков,
  // разница округления — последней строке)

  _qcShare(p, checked) {
    p.rasp = {};
    if (!checked.length || !(p.kolvo > 0)) return checked;
    const n = checked.length;
    const isInt = Number.isInteger(p.kolvo);
    const base = isInt ? Math.floor(p.kolvo / n) : Math.round((p.kolvo / n) * 1000) / 1000;
    let rest = p.kolvo - base * n;               // остаток — первым заказам
    checked.forEach(z => {
      let q = base;
      if (rest > 1e-9) { q += (isInt ? 1 : Math.round(rest * 1000) / 1000); rest -= (isInt ? 1 : rest); }
      p.rasp[z] = q;
    });
    // корректировка округления дробных (последняя строка добирает разницу)
    if (!isInt) {
      const sum = checked.reduce((a, z) => a + (p.rasp[z] || 0), 0);
      const diff = Math.round((p.kolvo - sum) * 1000) / 1000;
      if (Math.abs(diff) > 0) p.rasp[checked[checked.length - 1]] += diff;
    }
    return checked;
  },

  // рендер блоков позиций: чекбоксы заказов + input количества
  _qcRender(operId, nomerReisa) {
    const elDoc = document.getElementById('qcDocInfo');
    if (elDoc) {
      elDoc.textContent = 'Операция: ' + operId +
        (nomerReisa ? ' (рейс №' + nomerReisa + ')' : '') +
        ' — грузовых позиций: ' + TransportOpsDocs._qcPoz.length;
    }
    const cont = document.getElementById('qcPozRows');
    if (!cont) return;
    cont.innerHTML = '';
    TransportOpsDocs._qcPoz.forEach((p, i) => {
      const box = document.createElement('div');
      box.className = 'qc-poz' + (p.noZaks ? ' no-zaks' : '');
      const title = document.createElement('div');
      title.className = 'qc-poz-title';
      title.innerHTML = esc(p.chertezh) + (p.naim ? ' — ' + esc(p.naim) : '') +
        ' <span class="qc-sum">пришло ' + esc(String(p.kolvo)) + ' шт</span>';
      box.appendChild(title);

      if (p.noZaks || !(p.kolvo > 0)) {
        const warn = document.createElement('div');
        warn.className = 'qc-poz-total err';
        warn.textContent = p.noZaks
          ? 'У позиции нет заказов ПТО — талон качества не создаётся'
          : 'Пришедшее количество равно 0 — талон качества не создаётся';
        box.appendChild(warn);
        cont.appendChild(box);
        return;
      }

      const zaks = document.createElement('div');
      zaks.className = 'qc-zaks';
      const single = p.zaks.length === 1;
      p.zaks.forEach(z => {
        const lab = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = true;
        cb.dataset.poz = String(i);
        cb.value = z;
        if (single) {
          cb.disabled = true;                    // единственный заказ — фиксирован
          lab.className = 'qc-fixed';
          lab.title = 'У позиции один заказ — выбирается автоматически';
        }
        cb.addEventListener('change', () => {
          // смена набора заказов — перераспределение поровну по отмеченным
          const checked = Array.from(zaks.querySelectorAll('input[type=checkbox]'))
            .filter(x => x.checked).map(x => x.value);
          TransportOpsDocs._qcShare(p, checked);
          TransportOpsDocs._qcUpdateInputs(zaks, p);
        });
        lab.appendChild(cb);
        lab.appendChild(document.createTextNode(z));
        const num = document.createElement('input');
        num.type = 'number';
        num.className = 'qc-q';
        num.min = '0';
        num.step = 'any';
        num.dataset.poz = String(i);
        num.dataset.zak = z;
        if (single) num.disabled = true;
        num.value = p.rasp[z] !== undefined ? p.rasp[z] : '';
        num.addEventListener('input', () => {
          // ручная корректировка — только отображение итога (валидация на OK)
          TransportOpsDocs._qcUpdateTotal(box, zaks, p);
        });
        lab.appendChild(num);
        lab.appendChild(document.createTextNode('шт'));
        zaks.appendChild(lab);
      });
      box.appendChild(zaks);
      const total = document.createElement('div');
      total.className = 'qc-poz-total';
      box.appendChild(total);
      cont.appendChild(box);
      TransportOpsDocs._qcUpdateTotal(box, zaks, p);
    });
  },

  // обновление input'ов после перераспределения (чекбоксы)
  _qcUpdateInputs(zaks, p) {
    zaks.querySelectorAll('input[type=number]').forEach(num => {
      num.value = p.rasp[num.dataset.zak] !== undefined ? p.rasp[num.dataset.zak] : '';
    });
    const box = zaks.closest('.qc-poz');
    if (box) TransportOpsDocs._qcUpdateTotal(box, zaks, p);
  },

  // строка «итого: X из Y» под блоком позиции (красным — расхождение)
  _qcUpdateTotal(box, zaks, p) {
    const el = box.querySelector('.qc-poz-total');
    if (!el) return;
    let sum = 0;
    zaks.querySelectorAll('input[type=number]').forEach(num => {
      sum += parseFloat(String(num.value).replace(',', '.')) || 0;
    });
    sum = Math.round(sum * 1000) / 1000;
    const ok = Math.abs(sum - p.kolvo) <= 0.001;
    el.textContent = 'Распределено: ' + sum + ' из ' + p.kolvo + ' шт';
    el.className = 'qc-poz-total' + (ok ? '' : ' err');
  },

  // «✔ Сформировать талоны»: сбор распределения → POST → окно результата
  async qcSubmit() {
    const operId = state.tables.transport_oper ? state.tables.transport_oper.selectedId : null;
    if (!operId) { toast('Транспортная операция не выбрана', 'error'); return; }

    const cont = document.getElementById('qcPozRows');
    const pozicii = [];
    const boxes = Array.from(cont.querySelectorAll('.qc-poz'));
    for (let i = 0; i < TransportOpsDocs._qcPoz.length; i++) {
      const p = TransportOpsDocs._qcPoz[i];
      if (p.noZaks || !(p.kolvo > 0)) continue;   // без заказов/количества — нет талона
      const box = boxes[i];
      const zaks = Array.from(box.querySelectorAll('input[type=checkbox]'))
        .filter(x => x.checked).map(x => x.value);
      if (!zaks.length) {
        toast('Позиция ' + p.chertezh + ': отметьте хотя бы один заказ', 'warning');
        return;
      }
      const rasp = zaks.map(z => {
        const num = box.querySelector('input[type=number][data-zak="' + z + '"]');
        return num ? (parseFloat(String(num.value).replace(',', '.')) || 0) : 0;
      });
      const sum = Math.round(rasp.reduce((a, b) => a + b, 0) * 1000) / 1000;
      if (Math.abs(sum - p.kolvo) > 0.001) {
        toast('Позиция ' + p.chertezh + ': распределено ' + sum + ' из ' +
          p.kolvo + ' шт — сумма должна совпадать с пришедшим количеством', 'warning');
        return;
      }
      pozicii.push({ id: p.id, zakazi: zaks, rasp });
    }
    if (!pozicii.length) {
      toast('Нет позиций для печати: у грузовых позиций операции нет заказов ПТО', 'warning');
      return;
    }

    const btnOk = document.getElementById('qcOk');
    if (btnOk) btnOk.disabled = true;
    try {
      const r = await api('POST', '/api/transport-oper/quality-certs', { id_transporta: operId, pozicii });
      document.getElementById('qcModal').classList.add('hidden');
      TransportOpsDocs._qcShowResult(r);
    } catch (e) {
      toast('Ошибка формирования талонов: ' + e.message, 'error');
    } finally {
      if (btnOk) btnOk.disabled = false;
    }
  },

  // окно результата: строки талонов + предупреждения + скачивание
  _qcShowResult(r) {
    const warn = document.getElementById('qcWarn');
    if (warn) {
      const w = Array.isArray(r.warnings) ? r.warnings.filter(Boolean) : [];
      if (w.length) {
        warn.textContent = w.join(' ');
        warn.classList.remove('hidden');
      } else warn.classList.add('hidden');
    }
    const info = document.getElementById('qcResInfo');
    if (info) info.textContent = 'Файл: ' + (r.fileName || '') +
      (r.total ? ' — талонов: ' + r.total : '');
    const cont = document.getElementById('qcResRows');
    if (cont) {
      cont.innerHTML = '';
      (Array.isArray(r.talony) ? r.talony : []).forEach(t => {
        const row = document.createElement('div');
        row.className = 'qc-row';
        row.innerHTML = '<div>' + esc(String(t.n)) + '</div>' +
          '<div>' + esc(String(t.zak)) + '</div>' +
          '<div>' + esc(String(t.chertezh)) + '</div>' +
          '<div class="qc-num">' + esc(String(t.kolvo)) + '</div>' +
          '<div>' + esc(String(t.ceh || '')) + '</div>';
        cont.appendChild(row);
      });
    }
    const btnDl = document.getElementById('qcDownload');
    if (btnDl) {
      btnDl.onclick = () => {
        if (r.relativePath) window.open(r.relativePath, '_blank');
        else toast('Файл не сформирован', 'warning');
      };
    }
    document.getElementById('qcResModal').classList.remove('hidden');
  },

  qcClose(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  },

  // ===== Заполнение формы из строки =====
  async fillFromRow(row) {
    // ✅ T38: композит form_m15upd = «номера от дата» — сплит как в VBA form
    // load (If InStr(.formM15UPD, " от ") > 0 Then parts = Split(...));
    // дата в композите ДД.ММ.ГГГГ -> ISO для input type=date
    const f15 = String(row.form_m15upd || '');
    if (f15.indexOf(' от ') !== -1) {
      const parts15 = f15.split(' от ');
      document.getElementById('toFormM15UPD').value = parts15[0] || '';
      const p15 = (parts15[1] || '').trim();
      const mru15 = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(p15);
      document.getElementById('toFormM15UPD_D').value =
        mru15 ? (mru15[3] + '-' + mru15[2] + '-' + mru15[1]) : p15;
    } else {
      document.getElementById('toFormM15UPD').value = f15;
      document.getElementById('toFormM15UPD_D').value = row.form_m15upd_data || '';
    }
    document.getElementById('toTnNomer').value = row.tn_nomer || '';
    document.getElementById('toTnNomerD').value = row.tn_nomer_data || '';
    document.getElementById('toSzTransportNomer').value = row.sz_transport_nomer || '';
    document.getElementById('toSzTransportData').value = row.sz_transport_data || '';
    document.getElementById('toSzSBOtgruzka').value = row.sz_sb_otgruzka || '';
    document.getElementById('toSzSBOtgruzkaD').value = row.sz_sb_otgruzka_data || '';
    document.getElementById('toSzTransportID').value = row.sz_transport_id || '';
    // ✅ T42: ID СЗ в СБ об отгрузке (d_kod письма в ЭДО)
    document.getElementById('toSzSbId').value = row.sz_sb_id || '';
    // ✅ [ПОСТАВКА 056]: СЗ на передачу на ответственное хранение — номер/
    // дата/ID + блок «Шаги выполнения» (показывается ТОЛЬКО для направления
    // «ПТО получатель» = Входящая; при создании СЗ в поле срока хранения
    // сервер вернёт «с … по …», до создания — вычисляем по дате письма)
    document.getElementById('toSzHrNomer').value = row.sz_hr_nomer || '';
    document.getElementById('toSzHrData').value = row.sz_hr_data || '';
    document.getElementById('toSzHrId').value = row.sz_hr_id || '';
    // ✅ [ПОСТАВКА 062]: «СЗ по транспорту» — СЗ на транс. по дост. оборуд.
    // (sz_oborud_*) и СЗ о пропуске лег. трансп. (sz_propusk_*)
    document.getElementById('toSzOborudNomer').value = row.sz_oborud_nomer || '';
    document.getElementById('toSzOborudData').value = row.sz_oborud_data || '';
    document.getElementById('toSzOborudID').value = row.sz_oborud_id || '';
    document.getElementById('toSzPropuskNomer').value = row.sz_propusk_nomer || '';
    document.getElementById('toSzPropuskData').value = row.sz_propusk_data || '';
    document.getElementById('toSzPropuskID').value = row.sz_propusk_id || '';
    this.setHrStepsVisible(String(row.napravlenie || '').trim() === 'Входящая');
    this._updateHrStepState();
    // ✅ T37-B: ссылка на файл заявки в папке «отгрузка» (public/uploads/sz),
    // если СЗ уже создавалась (имя файла вычисляет сервер по VBA)
    try {
      if (row.sz_transport_id) {
        const info = await api('GET', '/api/transport-oper/sz-info?id_transporta=' + encodeURIComponent(row.id));
        TransportOpsDocs._showSzFileInfo(info);
      } else {
        TransportOpsDocs._showSzFileInfo(null);
      }
    } catch (e) {
      TransportOpsDocs._showSzFileInfo(null);
    }
  },

  // ===== Очистка формы =====
  clearForm() {
    [
      'toFormM15UPD', 'toFormM15UPD_D',
      'toTnNomer', 'toTnNomerD',
      'toSzTransportNomer', 'toSzTransportData',
      'toSzSBOtgruzka', 'toSzSBOtgruzkaD',
      'toSzTransportID', 'toSzSbId',
      'toSzHrNomer', 'toSzHrData', 'toSzHrId', 'toSzHrSrok',
      // ✅ [ПОСТАВКА 062]: «СЗ по транспорту» — дост. оборуд. и пропуск
      'toSzOborudNomer', 'toSzOborudData', 'toSzOborudID',
      'toSzPropuskNomer', 'toSzPropuskData', 'toSzPropuskID'
    ].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    TransportOpsDocs._showSzFileInfo(null);
    // ✅ [ПОСТАВКА 056]: операция не выбрана — блок «Шаги выполнения» скрыт
    TransportOpsDocs.setHrStepsVisible(false);
    TransportOpsDocs._updateHrStepState();
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 056] «Шаги выполнения» (hrStepsPanel): видимость ТОЛЬКО
  // для направления «ПТО получатель» (Входящая) — вызывается из
  // fillFromRow (по napravlenie выбранной операции) и clearForm
  // ========================================================================
  setHrStepsVisible(visible) {
    const panel = document.getElementById('hrStepsPanel');
    if (panel) panel.style.display = visible ? '' : 'none';
  },

  // Шаг 1 выполнен (СЗ создана) — зелёный бейдж, поле срока хранения
  _updateHrStepState() {
    const step = document.getElementById('hrStepSz');
    if (!step) return;
    const szHrId = (document.getElementById('toSzHrId') || {}).value || '';
    const srokInput = document.getElementById('toSzHrSrok');
    step.classList.toggle('done', String(szHrId).trim() !== '');
    // срок хранения «с … по …»: после создания сервер прислал дату письма —
    // вычисляем по ней (с даты письма до + 1 год); до создания — пусто
    if (srokInput) {
      srokInput.value = String(szHrId).trim() !== ''
        ? TransportOpsDocs._hrSrokText(document.getElementById('toSzHrData').value) : '';
    }
  },

  // «с ДД.ММ.ГГГГ по ДД.ММ.ГГГГ (+ 1 год)» из ISO даты письма
  _hrSrokText(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
    if (!m) return '';
    const d = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
    const ru = (x) => String(x.getDate()).padStart(2, '0') + '.' +
      String(x.getMonth() + 1).padStart(2, '0') + '.' + x.getFullYear();
    const po = new Date(d.getFullYear() + 1, d.getMonth(), d.getDate());
    return 'с ' + ru(d) + ' по ' + ru(po);
  },

  // ===== ✅ T37-B: строка «Файл заявки» (аналог файла в папке «отгрузка» VBA;
  // предпросмотр результата, как форма frmURL после SaveShipmentFile) =====
  _showSzFileInfo(info) {
    const row = document.getElementById('szFileRow');
    if (!row) return;
    if (!info || !info.file_url) { row.style.display = 'none'; return; }
    const a = document.getElementById('szFileLink');
    a.textContent = info.file_name || 'Файл заявки';
    a.href = info.file_url;
    a.setAttribute('download', info.file_name || '');
    row.style.display = '';
  },

  // ===== Получение данных для payload =====
  getPayload() {
    return {
      // ✅ T38: композит как в VBA save (.formM15UPD = Trim(txt) &
      // IIf(Trim(d) <> "", " от " & Trim(d), "")); дата в композите —
      // ДД.ММ.ГГГГ (в VBA форма — текст), input type=date хранит ISO
      form_m15upd: (function () {
        const v15 = (document.getElementById('toFormM15UPD').value || '').trim();
        const dIso = (document.getElementById('toFormM15UPD_D').value || '').trim();
        const mI15 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dIso);
        const dRu = mI15 ? (mI15[3] + '.' + mI15[2] + '.' + mI15[1]) : dIso;
        return v15 + (dRu ? ' от ' + dRu : '');
      })(),
      form_m15upd_data: document.getElementById('toFormM15UPD_D').value,
      tn_nomer: document.getElementById('toTnNomer').value,
      tn_nomer_data: document.getElementById('toTnNomerD').value,
      sz_transport_nomer: document.getElementById('toSzTransportNomer').value,
      sz_transport_data: document.getElementById('toSzTransportData').value,
      sz_sb_otgruzka: document.getElementById('toSzSBOtgruzka').value,
      sz_sb_otgruzka_data: document.getElementById('toSzSBOtgruzkaD').value,
      // ✅ T86: ID редактируемые — документ мог быть создан в ЭДО вручную;
      // значения сохраняются через PUT /api/transport-oper/:id
      sz_transport_id: document.getElementById('toSzTransportID').value,
      sz_sb_id: document.getElementById('toSzSbId').value,
      // ✅ [ПОСТАВКА 056]: СЗ на передачу на ответственное хранение —
      // номер письма (sz_hr_nomer), дата (sz_hr_data) и идентификатор ЭДО
      // (sz_hr_id = d_kod); сохраняются через PUT /api/transport-oper/:id
      sz_hr_nomer: document.getElementById('toSzHrNomer').value,
      sz_hr_data: document.getElementById('toSzHrData').value,
      sz_hr_id: document.getElementById('toSzHrId').value,
      // ✅ [ПОСТАВКА 062]: «СЗ по транспорту» — СЗ на транс. по дост.
      // оборуд. (sz_oborud_*) и СЗ о пропуске лег. трансп. (sz_propusk_*);
      // ID — trim() (случайный пробел не ломает ссылку tportal.vaz.ru)
      sz_oborud_nomer: document.getElementById('toSzOborudNomer').value,
      sz_oborud_data: document.getElementById('toSzOborudData').value,
      sz_oborud_id: String(document.getElementById('toSzOborudID').value || '').trim(),
      sz_propusk_nomer: document.getElementById('toSzPropuskNomer').value,
      sz_propusk_data: document.getElementById('toSzPropuskData').value,
      sz_propusk_id: String(document.getElementById('toSzPropuskID').value || '').trim()
    };
  }
};
