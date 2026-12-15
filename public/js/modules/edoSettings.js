// ============================================================
// ✅ T52: modules/edoSettings.js — СТРАНИЦА «НАСТРОЙКИ ЭДО»
// Графическое редактирование ВСЕХ полей config/edo.json:
//   - подключение к порталу (url, docs_url, username, password,
//     reject_unauthorized);
//   - темы служебных записок (tema.*) с подстановками
//     {дата}/{отправитель}/{получатель} и {номер}/{дата}/{фирмы};
//   - шаблоны СЗ (shablon.*);
//   - подписывающие (podpisant.*: PODP, PODP_KOD, O_OTV_ISP).
// API: GET/POST /api/edo-settings, POST /api/edo-settings/test.
// Файл читается сервером при каждом создании СЗ — сохранение
// действует сразу, без перезапуска.
// ✅ [ПОСТАВКА 061]: пароль на странице не показывается и не предзаполняется
// (пустое поле = «оставить сохранённый», autocomplete="new-password" против
// автозаполнения браузера); после «Сохранить» — автопроверка портала
// сохранёнными учётными данными, при HTTP 401 — предупреждение (инцидент:
// браузер подставил чужой пароль, он уехал в файл, создание всех СЗ стало
// отвечать 502 «HTTP Status 401»).
// ============================================================
import { api, toast } from '../common/utils.js';

// --- Все поля формы в одном списке (id -> путь в конфиге) ---
const FIELDS = [
  { id: 'cfgUrl',        get: (c) => c.url },
  { id: 'cfgDocsUrl',    get: (c) => c.docs_url },
  { id: 'cfgUsername',   get: (c) => c.username },
  // ✅ [ПОСТАВКА 061]: пароль НИКОГДА не подставляется в поле (пустое = не
  // менять сохранённый). Причина: браузеры игнорируют autocomplete="off"
  // у полей типа password и ПОДСТАВЛЯЛИ сохранённый в браузере пароль при
  // открытии страницы — он незаметно уходил в файл кнопкой «Сохранить»,
  // портал начинал отвечать HTTP 401 («В ответе портала нет d_kod=…»), и
  // создание ВСЕХ СЗ ломалось, хотя шаблоны/темы сохранялись правильно.
  { id: 'cfgPassword',   get: () => '' },
  { id: 'cfgRejectUnauth', type: 'checkbox', get: (c) => c.reject_unauthorized },

  { id: 'temaTransport', get: (c) => c.tema && c.tema.sz_transport },
  { id: 'temaSb',        get: (c) => c.tema && c.tema.sz_sb },
  { id: 'temaSoglas',    get: (c) => c.tema && c.tema.sz_soglasovanie },
  // ✅ [ПОСТАВКА 056]: тема СЗ на передачу на ответственное хранение
  { id: 'temaHr',        get: (c) => c.tema && c.tema.sz_hr },
  // ✅ [ПОСТАВКА 195]: тема СЗ о пропуске лег. транспорта
  { id: 'temaPropusk',   get: (c) => c.tema && c.tema.sz_propusk },

  { id: 'shablonTransport', get: (c) => c.shablon && c.shablon.sz_transport },
  { id: 'shablonSb',        get: (c) => c.shablon && c.shablon.sz_sb },
  { id: 'shablonSoglas',    get: (c) => c.shablon && c.shablon.sz_soglasovanie },
  // ✅ [ПОСТАВКА 056]: шаблон СЗ на передачу на ответственное хранение
  { id: 'shablonHr',        get: (c) => c.shablon && c.shablon.sz_hr },
  // ✅ [ПОСТАВКА 195]: шаблон СЗ о пропуске лег. транспорта
  { id: 'shablonPropusk',   get: (c) => c.shablon && c.shablon.sz_propusk },

  { id: 'podpTransportP', get: (c) => c.podpisant && c.podpisant.sz_transport && c.podpisant.sz_transport.PODP },
  { id: 'podpTransportK', get: (c) => c.podpisant && c.podpisant.sz_transport && c.podpisant.sz_transport.PODP_KOD },
  { id: 'podpTransportI', get: (c) => c.podpisant && c.podpisant.sz_transport && c.podpisant.sz_transport.O_OTV_ISP },
  { id: 'podpSbP',        get: (c) => c.podpisant && c.podpisant.sz_sb && c.podpisant.sz_sb.PODP },
  { id: 'podpSbK',        get: (c) => c.podpisant && c.podpisant.sz_sb && c.podpisant.sz_sb.PODP_KOD },
  { id: 'podpSbI',        get: (c) => c.podpisant && c.podpisant.sz_sb && c.podpisant.sz_sb.O_OTV_ISP },
  { id: 'podpSoglasP',    get: (c) => c.podpisant && c.podpisant.sz_soglasovanie && c.podpisant.sz_soglasovanie.PODP },
  { id: 'podpSoglasK',    get: (c) => c.podpisant && c.podpisant.sz_soglasovanie && c.podpisant.sz_soglasovanie.PODP_KOD },
  { id: 'podpSoglasI',    get: (c) => c.podpisant && c.podpisant.sz_soglasovanie && c.podpisant.sz_soglasovanie.O_OTV_ISP },
  // ✅ [ПОСТАВКА 195]: подписант СЗ о пропуске лег. транспорта (как у СЗ
  // в СБ об отгрузке: PODP/PODP_KOD/O_OTV_ISP; до этой поставки маршрут
  // создания читал ключ с фолбэком podpisant.sz_sb)
  { id: 'podpPropuskP',   get: (c) => c.podpisant && c.podpisant.sz_propusk && c.podpisant.sz_propusk.PODP },
  { id: 'podpPropuskK',   get: (c) => c.podpisant && c.podpisant.sz_propusk && c.podpisant.sz_propusk.PODP_KOD },
  { id: 'podpPropuskI',   get: (c) => c.podpisant && c.podpisant.sz_propusk && c.podpisant.sz_propusk.O_OTV_ISP },
  // ✅ [ПОСТАВКА 056]: подписант/исполнитель СЗ на передачу на
  // ответственное хранение (podpisant.sz_hr): PODP_KOD и D_ISPOLN_KOD —
  // ключевые параметры (дефолт 42074), PODP/O_OTV_ISP — пусто = со
  // страницы шаблона
  { id: 'podpHrP',        get: (c) => c.podpisant && c.podpisant.sz_hr && c.podpisant.sz_hr.PODP },
  { id: 'podpHrK',        get: (c) => c.podpisant && c.podpisant.sz_hr && c.podpisant.sz_hr.PODP_KOD },
  { id: 'podpHrDI',       get: (c) => c.podpisant && c.podpisant.sz_hr && c.podpisant.sz_hr.D_ISPOLN_KOD },
  { id: 'podpHrI',        get: (c) => c.podpisant && c.podpisant.sz_hr && c.podpisant.sz_hr.O_OTV_ISP }
];

export const EdosSettings = {

  _cfg: null,      // эффективные настройки, отданные сервером
  _dirty: false,

  init() {
    // --- кнопки ---
    document.getElementById('btnEdoSave').onclick = () => this.save();
    document.getElementById('btnEdoTest').onclick = () => this.testConnection();
    document.getElementById('btnEdoReload').onclick = () => this.load();
    document.getElementById('btnEdoPwd').onclick = () => {
      const inp = document.getElementById('cfgPassword');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    };

    // --- вставка токена в поле темы по месту курсора ---
    document.querySelectorAll('.edo-tokens .tok').forEach((tok) => {
      tok.onclick = () => {
        const inp = document.getElementById(tok.parentElement.dataset.target);
        if (!inp) return;
        const token = tok.dataset.token;
        const pos = inp.selectionStart == null ? inp.value.length : inp.selectionStart;
        const before = inp.value.slice(0, pos);
        const after = inp.value.slice(inp.selectionEnd == null ? pos : inp.selectionEnd);
        inp.value = before + token + after;
        inp.focus();
        const newPos = pos + token.length;
        try { inp.setSelectionRange(newPos, newPos); } catch (e) { /* ignore */ }
        this._markDirty();
      };
    });

    // --- индикатор несохранённых правок + предупреждение при уходе ---
    FIELDS.forEach((f) => {
      const el = document.getElementById(f.id);
      if (!el) return;
      el.addEventListener(f.type === 'checkbox' ? 'change' : 'input', () => this._markDirty());
    });
    window.addEventListener('beforeunload', (e) => {
      if (this._dirty) { e.preventDefault(); e.returnValue = ''; }
    });

    // --- первичная загрузка ---
    return this.load();
  },

  async load() {
    try {
      const r = await api('GET', '/api/edo-settings');
      if (r.error) { toast('Ошибка загрузки настроек: ' + r.error, 'error'); return; }
      this._cfg = r.config || {};
      this._cfgDirty = false;
      FIELDS.forEach((f) => {
        const el = document.getElementById(f.id);
        if (!el) return;
        const v = f.get(this._cfg);
        if (f.type === 'checkbox') el.checked = !!v;
        else el.value = v == null ? '' : String(v);
      });
      // ✅ T55: тип присвоения номера СЗ в СБ (радио sz_nomer.sz_sb);
      // пусто/не задано — «otlozh» (дефолт loadEdoConfig)
      const szMode = (this._cfg.sz_nomer && this._cfg.sz_nomer.sz_sb) === 'avto' ? 'avto' : 'otlozh';
      const rb = document.querySelector('input[name="szNomerSb"][value="' + szMode + '"]');
      if (rb) rb.checked = true;
      // ✅ [ПОСТАВКА 056]: СЗ на передачу на ответственное хранение
      // (радио sz_nomer.sz_hr); пусто/не задано — «avto» (дефолт
      // loadEdoConfig, как у СЗ на транспорт)
      const szHrMode = (this._cfg.sz_nomer && this._cfg.sz_nomer.sz_hr) === 'otlozh' ? 'otlozh' : 'avto';
      const rbHr = document.querySelector('input[name="szNomerHr"][value="' + szHrMode + '"]');
      if (rbHr) rbHr.checked = true;
      // ✅ [ПОСТАВКА 195]: СЗ о пропуске лег. транспорта (радио
      // sz_nomer.sz_propusk); пусто/не задано — «otlozh» (дефолт
      // loadEdoConfig, как у СЗ в СБ об отгрузке — прежний фолбэк
      // маршрута создания: cfg.sz_nomer.sz_propusk || sz_sb)
      const szPropuskMode = (this._cfg.sz_nomer && this._cfg.sz_nomer.sz_propusk) === 'avto' ? 'avto' : 'otlozh';
      const rbPropusk = document.querySelector('input[name="szNomerPropusk"][value="' + szPropuskMode + '"]');
      if (rbPropusk) rbPropusk.checked = true;
      this._dirty = false;
      this._refreshDirty();
      toast('Настройки загружены из config/edo.json', 'success');
    } catch (e) {
      toast('Сетевая ошибка: ' + e.message, 'error');
    }
  },

  // Собираем объект из формы (те же поля, что в FIELDS)
  collect() {
    const val = (id) => {
      const el = document.getElementById(id);
      return el ? el.value : '';
    };
    const chk = (id) => {
      const el = document.getElementById(id);
      return !!(el && el.checked);
    };
    return {
      url: val('cfgUrl'),
      docs_url: val('cfgDocsUrl'),
      username: val('cfgUsername'),
      password: val('cfgPassword'),
      reject_unauthorized: chk('cfgRejectUnauth'),
      // ✅ T55: тип присвоения номера СЗ в СБ ('avto' | 'otlozh');
      // радио не выбрано (страница ещё не загружена) — дефолт «otlozh»
      sz_nomer: {
        sz_sb: (document.querySelector('input[name="szNomerSb"]:checked') || {}).value || 'otlozh',
        // ✅ [ПОСТАВКА 056]: СЗ на передачу на ответственное хранение —
        // дефолт «avto» (как у СЗ на транспорт, btnCreateDokSB)
        sz_hr: (document.querySelector('input[name="szNomerHr"]:checked') || {}).value || 'avto',
        // ✅ [ПОСТАВКА 195]: СЗ о пропуске лег. транспорта — дефолт
        // «otlozh» (как у СЗ в СБ об отгрузке)
        sz_propusk: (document.querySelector('input[name="szNomerPropusk"]:checked') || {}).value || 'otlozh'
      },
      tema: {
        sz_transport: val('temaTransport'),
        sz_sb: val('temaSb'),
        sz_soglasovanie: val('temaSoglas'),
        sz_hr: val('temaHr'),
        // ✅ [ПОСТАВКА 195]: тема СЗ о пропуске лег. транспорта
        sz_propusk: val('temaPropusk')
      },
      shablon: {
        sz_transport: val('shablonTransport'),
        sz_sb: val('shablonSb'),
        sz_soglasovanie: val('shablonSoglas'),
        sz_hr: val('shablonHr'),
        // ✅ [ПОСТАВКА 195]: шаблон СЗ о пропуске лег. транспорта
        sz_propusk: val('shablonPropusk')
      },
      podpisant: {
        sz_transport: { PODP: val('podpTransportP'), PODP_KOD: val('podpTransportK'), O_OTV_ISP: val('podpTransportI') },
        sz_sb: { PODP: val('podpSbP'), PODP_KOD: val('podpSbK'), O_OTV_ISP: val('podpSbI') },
        sz_soglasovanie: { PODP: val('podpSoglasP'), PODP_KOD: val('podpSoglasK'), O_OTV_ISP: val('podpSoglasI') },
        // ✅ [ПОСТАВКА 056]: PODP/O_OTV_ISP пустые = со страницы шаблона
        // (сервер при пустых не перезаписывает), D_ISPOLN_KOD — код
        // исполнителя карточки
        sz_hr: { PODP: val('podpHrP'), PODP_KOD: val('podpHrK'), O_OTV_ISP: val('podpHrI'), D_ISPOLN_KOD: val('podpHrDI') },
        // ✅ [ПОСТАВКА 195]: подписант СЗ о пропуске лег. транспорта —
        // как у СЗ в СБ (PODP/PODP_KOD/O_OTV_ISP)
        sz_propusk: { PODP: val('podpPropuskP'), PODP_KOD: val('podpPropuskK'), O_OTV_ISP: val('podpPropuskI') }
      }
    };
  },

  async save() {
    const btn = document.getElementById('btnEdoSave');
    const d = this.collect();
    // лёгкая проверка ДО отправки (дубль серверной — ради быстрых тостов)
    if (!String(d.url || '').trim()) { toast('Не задан URL портала', 'error'); return; }
    if (!/^https?:\/\//i.test(String(d.url).trim())) {
      toast('URL портала должен начинаться с http:// или https://', 'error');
      return;
    }
    btn.disabled = true;
    try {
      const r = await api('POST', '/api/edo-settings', d);
      if (r.error) { toast('Ошибка сохранения: ' + r.error, 'error'); return; }
      this._cfg = r.config || this._cfg;
      this._dirty = false;
      this._refreshDirty();
      toast('Настройки сохранены (config/edo.json) — применяются сразу, без перезапуска', 'success');
      // ✅ [ПОСТАВКА 061]: АВТОПРОВЕРКА ПОРТАЛА СОХРАНЁННЫМИ УЧЁТНЫМИ ДАННЫМИ.
      // Инцидент: в форму незаметно попал чужой пароль (автозаполнение
      // браузера), сохранённые настройки «применились», но создание ВСЕХ СЗ
      // стало падать с 502 «HTTP Status 401». Теперь сразу после сохранения
      // опрашиваем портал теми учётными данными, что УШЛИ В ФАЙЛ (r.config
      // содержит реальный пароль), и при 401 предупреждаем:
      try {
        const t = await api('POST', '/api/edo-settings/test', this._cfg);
        if (t && t.ok && t.status === 401) {
          toast('⚠ Портал ответил 401 (неверный логин/пароль) — создание СЗ БУДЕТ ПАДАТЬ. Впишите правильный пароль и сохраните снова', 'error');
        } else if (t && t.ok && t.status && t.status < 400) {
          toast('Портал проверен сохранёнными учётными данными (HTTP ' + t.status + ')', 'info');
        } else if (t && t.ok && t.status) {
          toast('Портал отвечает HTTP ' + t.status + ' — проверьте URL/учётные данные', 'warning');
        }
        // сеть/таймаут — молча: не мешаем сообщению об успешном сохранении
      } catch (e2) { /* автопроверка не мешает сохранению */ }
    } catch (e) {
      toast('Сетевая ошибка: ' + e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  },

  async testConnection() {
    const btn = document.getElementById('btnEdoTest');
    btn.disabled = true;
    try {
      // тестируем значения ПРЯМО ИЗ ФОРМЫ — можно проверить несохранённые
      const r = await api('POST', '/api/edo-settings/test', this.collect());
      if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
      if (r.ok && r.status && r.status < 400) {
        toast('Соединение с порталом установлено (HTTP ' + r.status + ')', 'success');
      } else if (r.ok && r.status) {
        toast('Сервер отвечает (HTTP ' + r.status + ') — проверьте URL и учётные данные', 'warning');
      } else {
        toast('Соединение не установлено: ' + (r.error || 'нет ответа'), 'error');
      }
    } catch (e) {
      toast('Сетевая ошибка: ' + e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  },

  // --- служебное: индикатор правок ---
  _markDirty() {
    if (!this._dirty) { this._dirty = true; }
    this._refreshDirty();
  },
  _refreshDirty() {
    const el = document.getElementById('edoDirty');
    if (el) el.style.display = this._dirty ? '' : 'none';
  }
};
