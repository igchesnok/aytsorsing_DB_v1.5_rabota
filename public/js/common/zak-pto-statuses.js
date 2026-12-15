// ============================================================
// public/js/common/zak-pto-statuses.js
// ✅ [ПОСТАВКА 239] ЕДИНЫЙ МОДУЛЬ СОСТОЯНИЙ ЗАКАЗОВ ПТО (SIPORA zr34n).
// ВЫНЕСЕН ИЗ transportOpsCargo.js ([ПОСТАВКА 199/204]) для повторного
// использования СТРАНИЦАМИ «Редактор транспортных операций» И
// «Оплата перевозок» — БЕЗ дублирования логики:
//   • кэш состояний zak → { open, sostoyanie, error } — общий на страницу
//     (модуль импортируется каждой страницей отдельно, файл один);
//   • loadZakStatuses(zaks, dates, onLoaded) — запрос состояний
//     (GET /api/transport-oper/pto-zakazy) и заполнение кэша;
//   • zakPtoCell(v) — ЯЧЕЙКА таблицы «Заказы ПТО»: «;»-список → «; » +
//     ЦЕЛОСТНЫЙ цвет по состояниям (все открыты — зелёный; есть реальный
//     ответ «закрыт/не открыт» — красный; ответа нет — серый), полный
//     расклад — в тултипе ячейки (контракт formatter VirtualTable);
//   • zakPtoItem(z) — <span class="zak-pto-item"> для ПЕРЕЧНЕЙ (блок
//     «Затраты» редактора, форма «Оплаты перевозок»): зелёный открыт /
//     красный не открыт / серый ответа нет (классы zak-pto-item.open/
//     .closed/.unknown — CSS transport-ops.css, тот же у обеих страниц);
//   • resetZakStatuses() — сброс кэша.
// Состояние заказа — как на странице «Оплата работ» (экспорт в 1С):
// cell[22]. ✅ [ПОСТАВКА 240] ОТКРЫТЫЙ заказ — состояние «2» ИЛИ «0»
// (условие заказчика: открытые заказы ещё равны 0). Цвет — ТОЛЬКО по
// реальному ответу SIPORA: серый = ответа нет (не запрошено или ошибка
// связи — внешний интернет),
// ✅ [ПОСТАВКА 204] ошибка связи НЕ «заказ закрыт» (красный вводил в
// заблуждение).
// ============================================================
import { api } from './utils.js';

export const ZakPtoStatuses = {
  // кэш zak → { open, sostoyanie, error }; сбрасывается при каждой новой
  // загрузке данных страницы (resetZakStatuses) — как _zakStatuses в 199
  _zakStatuses: {},
  _zakLoading: false,

  // ── сборка ЯЧЕЙКИ «Заказы ПТО» (formatter колонки таблицы) ──
  // текст «;»-списка → «; », ЦЕЛОСТНЫЙ цвет, тултип — расклад по каждому
  // заказу. Контракт VirtualTable: { text, style, className, title }.
  // ✅ [239] разделитель заказов — «;» (plan.zak_pto, редактор) ИЛИ «, »
  // (перечень группы отчёта «Оплата перевозок»): парсим ОБА — список
  // заказов распознаётся одинаково на обеих страницах
  zakPtoCell(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return { text: '', style: {} };
    const zaks = s.split(/[;,]/).map(x => x.trim()).filter(Boolean);
    const st = zaks.map(z => ZakPtoStatuses._zakStatuses[z] || null);
    const answered = st.filter(x => x && !x.error);
    const allOpen = answered.length === st.length && answered.every(x => x.open);
    const anyClosed = answered.some(x => !x.open);
    let color = 'var(--muted)';
    if (st.length > 0 && allOpen) color = 'var(--success)';
    else if (anyClosed) color = 'var(--danger)';
    const hint = zaks.map((z, i) => {
      const x = st[i];
      if (!x) return z + ': ответ сервера АВТОВАЗа ещё не получен';
      if (x.error) return z + ': ответа нет — ' + x.error;
      return z + (x.open
        ? ': заказ открыт (состояние ' + (x.sostoyanie || '—') + ')'
        : ': заказ не открыт (состояние ' + (x.sostoyanie || '—') + ')');
    }).join('\n');
    return {
      text: zaks.join('; '),
      style: { color },
      className: 'zak-pto-cell',
      title: hint
    };
  },

  // ── сборка ПУСТОГО span для ПЕРЕЧНЕЙ заказов (блок «Затраты»
  // редактора / форма «Оплаты перевозок») — тот же цветовой словарь;
  // классы zak-pto-item.open/.closed/.unknown — transport-ops.css,
  // страница «Оплата перевозок» подключает его дополнительно
  zakPtoItemEl(z) {
    const el = document.createElement('span');
    const st = ZakPtoStatuses._zakStatuses[z] || null;
    let cls = 'unknown', title = 'ответ сервера АВТОВАЗа ещё не получен';
    if (st && st.error) { title = 'ответа нет — ' + st.error; }
    else if (st) {
      // ✅ [240] открыт — состояние «2» ИЛИ «0» — показываем реальное
      if (st.open) { cls = 'open'; title = 'заказ открыт (состояние ' + (st.sostoyanie || '—') + ')'; }
      else { cls = 'closed'; title = 'заказ не открыт (состояние ' + (st.sostoyanie || '—') + ')'; }
    }
    el.className = 'zak-pto-item ' + cls;
    el.textContent = z;
    el.title = title;
    return el;
  },

  // ── ЗАПРОС СОСТОЯНИЙ: zaks/dates — ПАРАЛЛЕЛЬНЫЕ «;»-массивы заказов и
  // дат (plan.data_zak, [ПОСТАВКА 051]). onLoaded() — колбэк страницы
  // после ответа (перекраска таблиц/перечней по кэшу). Дедуп внутри
  // сервера; здесь — досыл только незнакомых заказов (кэш общий).
  async loadZakStatuses(zaks, dates, onLoaded) {
    const zz = (Array.isArray(zaks) ? zaks : []).map(s => String(s || '').trim()).filter(Boolean);
    const dd = Array.isArray(dates) ? dates : [];
    if (!zz.length) {
      if (onLoaded) onLoaded();
      return;             // заказов нет — запроса нет
    }
    // уже знаем состояние каждого заказа — запрос не нужен
    if (zz.every(z => z in ZakPtoStatuses._zakStatuses)) {
      if (onLoaded) onLoaded();
      return;
    }
    if (ZakPtoStatuses._zakLoading) return;   // запрос уже в полёте
    ZakPtoStatuses._zakLoading = true;
    try {
      const qs = 'zaks=' + encodeURIComponent(zz.join(';')) +
        '&dates=' + encodeURIComponent(dd.join(';'));
      const r = await api('GET', '/api/transport-oper/pto-zakazy?' + qs);
      (r.list || []).forEach(z => {
        ZakPtoStatuses._zakStatuses[z.zak] = {
          open: !!z.open, sostoyanie: z.sostoyanie || '', error: z.error || ''
        };
      });
      if (onLoaded) onLoaded();
    } catch (e) {
      console.error('[zakPtoStatuses.loadZakStatuses] Error:', e);
    } finally {
      ZakPtoStatuses._zakLoading = false;
    }
  },

  // сброс кэша состояний (новая операция / очистка формы)
  resetZakStatuses() {
    ZakPtoStatuses._zakStatuses = {};
  }
};

export default ZakPtoStatuses;
