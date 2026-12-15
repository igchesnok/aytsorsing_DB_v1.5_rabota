// ============================================================
// МОДУЛЬ: ПРОТОКОЛ СОВЕЩАНИЙ (фирма-поставщик / ПТО)
// Совещание с исполнителем: перечень доставленных партий,
// по клику — карточка текущего шага с операциями: плановые и
// фактические даты, комментарий (fakt_marshruta.kommentariy),
// выполненные операции зеленеют; закрытие факта последней
// операции = партия готова к отправке. Здесь же — добавление
// операций в уже начатый шаг (с защитой целостности на сервере).
// v2: частичное (накопительное) выполнение — колонка «Выполнено, шт.»
// (fakt_marshruta.kolvo_vypolneno); клиент не пропустит факт-дату из
// будущего и количество больше объёма партии; в карточке видно, сколько
// шт. партии готово к отправке по шагу.
// v2.1: счётчик «в работе» — показывается при наличии партий в работе.
// v3: ГОТОВНОСТЬ ПО КОЛИЧЕСТВУ — шаг закрывается фактом последней
// операции ТОЛЬКО при полном выполненном количестве (50 из 100 — партия
// ещё «В работе»); ПРЕДЗАПОЛНЕНИЕ ДАТ: план/факт начала по умолчанию =
// дата получения партии из транспортной операции, план-окончание
// операции автоматически становится план- и факт-началом следующей
// операции; комментарий — textarea с переносом и вертикальной прокруткой.
// [ПОСТАВКА 033] ЛОГИКА «У ИСПОЛНИТЕЛЯ»: партия шага исполнителя скрыта,
// только когда её объём вернулся на ПТО ЦЕЛИКОМ и брака нет; если часть
// ещё в работе/не отправлена ИЛИ в вернувшемся объёме ОТК выявил брак —
// партия остаётся в списке с колонками «У исполнителя» и «Брак, шт»
// (раскладка возвратов по грузовым позициям и шагам: applyFirmVisibility
// на сервере; позиция может ходить ПТО ↔ фирма несколько раз).
// [ПОСТАВКА 041] СВЕЖАЯ ГОТОВНОСТЬ: статус «Готова к отправке» — только
// когда ЕСТЬ ЧТО ОТПРАВИТЬ (готовый объём больше уже перевезённого);
// всё перевезено без брака — «Отправлена»; перевезено с браком —
// «В работе» (компенсация). Требуемый объём партии = план + брак
// (need_qty — фирма компенсирует свой брак); «Готово к отправке» =
// выполненное (в пределах need_qty) минус перевезённое; карточка
// показывает годные/брак по объёму партии, а не застывшие поля.
// [ПОСТАВКА 045] СЕМАНТИКА КОЛОНОК «Кол-во / У исполнителя / Брак, шт»
// (согласована с заказчиком), ОБОИХ направлений (шаги «Контрагент» и
// «ПТО»): «У исполнителя» = сколько шт. партии ФИЗИЧЕСКИ у исполнителя —
// изготовлено, но ещё не отгружено обратно, включая компенсацию
// забракованного (партия отправки заготовки 2026-09-28: выполнено 4,
// вернулось 2 — «у исполнителя 2», а не 0); «Брак, шт» = заявленный
// (kolvo_yes_br) либо зарегистрированный ОТК (braki) брак партии +
// брак в вернувшемся/уехавшем объёме — без задвоения. Режим «ПТО»
// больше не пропускает раскладку (раньше «У исполнителя» была пустой).
// [ПОСТАВКА 047] UX протокола: подсказка под селектом фирмы перенесена
// в тултип селекта (блок mtFirmaHint убран); в таблице «Партии у
// исполнителя в работе» вместо «Фирма»/«Рейс» — колонка «№ заказа»
// (заказ по договору); подсказка план/факт (.mt-hint) скрывается
// кнопкой «?» (состояние — в localStorage); в сводке: «Позиция плана»
// убрана, «Договор» заменён на «№ заказа + дата к договору + дата
// договора», «Готово к отправке: N из кол-ва ПАРТИИ» (а не плана);
// в legend «Фирма» — кнопка «Контакты»: модальное окно со стандартной
// виртуальной таблицей контактов выбранной фирмы (как вкладка
// «Контакты» на «Фирмах контрагентов»).
// [ПОСТАВКА 048] ПРЕДСТАВЛЕНИЕ ПАРТИИ: строка «Рейс» убрана из сводки;
// новый формат сводки — каждая строка с новой строки, блоки разделены
// линией: «Операции шага / Кол-во в партии / Компенсация брака / Всего
// выполнено (из партии + брак) | Отправлено (годные/брак) / Готово к
// отправке (из партии + брак − отправлено) / Статус с остатком шт.».
// БАГФИКС счётчика mtCount: «готовы к отправке» = число позиций фирмы,
// которые МОЖНО отправить (done_qty > 0 — включая частично отправленные
// со статусом «В работе»), а не только позиции со статусом «Готова к
// отправке».
// [ПОСТАВКА 049] БАГФИКС «У ИСПОЛНИТЕЛЯ» В РЕЖИМЕ ПТО (сервер,
// applyPtoSpread в meetingRoutes.js): пока учёт количеств не ведётся,
// колонка = «Кол-во» − брак — годный объём партии (брак в её объёме
// годной продукцией на ПТО не является; раньше колонка дублировала
// «Кол-во» и завышала остаток на ПТО). Для фирм логика прежняя: у них
// брак уже уехал в возвратах и вычитается через них. Тултип колонки
// дополнен правилом ПТО.
// ✅ [ПОСТАВКА 222] UX СОВЕЩАНИЯ + ПЕРЕМЕЩЕНИЕ В ПТО:
// 1) «Сохранить» (btnMtSave) — иконка с тултипом в строке названия
//    таблицы «Партии у исполнителя в работе»; счётчик mtCount —
//    отдельной строкой перед названием таблицы;
// 2) «Добавить операцию» (btnMtAddOp) — иконка с тултипом; удаление
//    выделенной строки операций: клик по строке .mt-ops выделяет её
//    (➤, класс op-sel), кнопка 🗑 (delOp) удаляет операцию шага через
//    DELETE /api/meeting/op (сервер блокирует операцию с закрытым
//    фактом — защита готовности завершённых партий);
// 3) добавление промежуточного перемещения оснастки между ПТО и
//    контрагентом ([ПОСТАВКА 223→224], MOVE_SCENARIOS): блок ТОЛЬКО для
//    направления «Фирма-поставщик (шаги «Контрагент»)» — pto-направление
//    удалено как неверное; сценарий «На ТО / покрытие» или «На мех.
//    обработку», операция — из справочника «Категории и операции»
//    ([ПОСТАВКА 221], те же списки, что в редакторе маршрутов);
//    POST /api/meeting/steps создаёт пару шагов после текущего шага
//    «Контрагент»: №N+1 «ПТО» (получение, операция) → №N+2 «Контрагент»
//    (отправка — возврат исполнителю). ПРАВИЛО: последний шаг маршрута
//    всегда — возврат на ПТО с типом IN_GOOD «Получение готовой продукции»
//    (= операции контрагента выполнены; на шаге ПТО далее могут быть
//    добавлены операции мех. обработки, ТО и др. — ПТО завершает
//    изготовление, контроль); при необходимости финальный шаг добавляется
//    сервером автоматически.
// ✅ [ПОСТАВКА 224] РЕЖИМ «ПТО — НАШЕ ПРОИЗВОДСТВО», брак уже отправлен:
//    строка таблицы и её статус — по браку БЕЗ резерва доработки (брак,
//    уже отправленный с ПТО обратно исполнителю): весь брак покрыт
//    резервом и годного объёма нет — строка СКРЫВАЕТСЯ (как у фирм);
//    «Готова к отправке» = есть ГОДНЫЙ избыток («У исполнителя» > 0),
//    «Готово к отправке» из брака при «У исполнителя 0» не показывается
//    (пример: 85104107014031, Техспецсварка: брак 2 уже отправлен —
//    строка скрыта). Колонка «Брак, шт» — показатель выявленного ОТК
//    брака, от резерва не обнуляется. Блок перемещения в режиме ПТО
//    скрыт полностью (виден только в «Фирме»).
// ============================================================
import { api, toast } from '../common/utils.js';
import { state } from '../common/state.js';
import { VirtualTable } from '../common/virtual-table.js';

// ✅ [ПОСТАВКА 224] сценарии «Добавление промежуточного перемещения оснастки
// между ПТО и контрагентом» — ТОЛЬКО для направления «Фирма-поставщик
// (шаги «Контрагент»)» (pto-направление удалено как неверное): категория
// перемещения → операции справочника «Категории и операции»
// ([ПОСТАВКА 221]; те же списки, что в селектах редактора маршрутов) и
// стандартные типы перевозки (seed transport_types):
//   to  — ТО / покрытие: «Получение на TO» (IN_TO) / «Отправка после TO» (OUT_TO);
//   meh — мех. обработка: «Получение полуфабриката…» (IN_PF) / «Отправка полуфабриката» (OUT_PF)
// tpOper — тип шага «ПТО» с операцией, tpBack — тип шага «Контрагент» (возврат)
const MOVE_SCENARIOS = {
  to: {
    label: 'На ТО / покрытие',
    cats: ['Термическая обработка', 'Гальванопокрытие'],
    tpOper: 'IN_TO', tpBack: 'OUT_TO',
    hint: 'Будут созданы 2 шага: №<b>N+1</b> «ПТО» (получение, «Получение на TO») с выбранной операцией (выполняет ПТО) → №<b>N+2</b> «Контрагент» (отправка, «Отправка после TO» обратно исполнителю). Операции — ТО и покрытие из справочника.'
  },
  meh: {
    label: 'На мех. обработку',
    cats: ['Механическая обработка'],
    tpOper: 'IN_PF', tpBack: 'OUT_PF',
    hint: 'Будут созданы 2 шага: №<b>N+1</b> «ПТО» (получение, «Получение полуфабриката на выполнение операций ПТО») с выбранной операцией (выполняет ПТО) → №<b>N+2</b> «Контрагент» (отправка, «Отправка полуфабриката» обратно исполнителю). Операции — мех. обработка из справочника.'
  }
};
// ПРАВИЛО ПОСЛЕДНЕГО ШАГА (единое для всех сценариев и ориентаций):
// последний шаг маршрута всегда — возврат на ПТО с типом IN_GOOD «Получение
// готовой продукции»: все операции контрагента выполнены, но на этом шаге
// ПТО могут быть добавлены операции мех. обработки, ТО и др. — ПТО завершает
// изготовление согласно договорённости с контрагентом (нужно для контроля).
// Сервер (POST_STEPS) проверяет последний шаг и при необходимости добавляет
// финальный шаг «ПТО» + IN_GOOD автоматически.
const RULE_TEXT = 'Правило: последний шаг маршрута — всегда возврат на ПТО («Получение готовой продукции»); если он отсутствует, финальный шаг будет добавлен автоматически. На этом шаге ПТО далее можно добавлять операции (мех. обработка, ТО и др.) — ПТО завершает изготовление по договорённости с контрагентом.';

export const Meeting = {
  _positions: [],
  _batch: null,       // карточка текущей партии
  _ops: [],           // операции текущей партии (строки формы)
  _dirty: new Set(),  // индексы изменённых строк формы
  _mode: 'firm',
  selectedGpId: null,
  _selOpIdx: null,    // ✅ [ПОСТАВКА 222] выделенная строка операций (для удаления)
  _operDict: null,    // ✅ [ПОСТАВКА 222] справочник категорий → операции (имена категорий → [наименования])

  // ------------------------------------------------------------
  async init() {
    const cols = [
      { key: 'nomer_chertezha',   label: '№ чертежа',    width: '110px' },
      { key: 'osn_naimenovanie',  label: 'Наименование', width: '170px' },
      // [ПОСТАВКА 047] «Фирма» и «Рейс» убраны (фирма уже выбрана селектом,
      // рейс виден в карточке) — вместо них «№ заказа» (заказ по договору)
      { key: 'nom_zakaz',         label: '№ заказа',     width: '110px' },
      { key: 'nom_shag',          label: 'Шаг',          width: '50px' },
      { key: 'tip_perevozki',     label: 'Тип перевозки', width: '140px' },
      { key: 'pribytie_data',     label: 'Прибытие',     width: '90px' },
      { key: 'qty',               label: 'Кол-во',       width: '60px',
        tip: 'Объём партии (годные + брак), отгруженный исполнителю и прибывший к нему' },
      // [ПОСТАВКА 033] «у исполнителя»: сколько шт. партии ещё не отправлено
      // на ПТО (партия скрыта из списка, когда всё отправлено и брака нет)
      // [ПОСТАВКА 045] колонка считается и для направления «ПТО», включает
      // компенсацию забракованного (выполненное в пределах план + брак)
      { key: 'u_ispolnitelya',    label: 'У исполнителя', width: '95px',
        formatter: (v) => ({ text: (v == null ? '' : String(v)), style: { textAlign: 'right' } }),
        // [ПОСТАВКА 049] ПТО (без учёта количеств): годный объём =
        // «Кол-во» − брак; фирмы: весь объём минус уехавшие возвраты
        tip: 'Сколько штук этой партии ФИЗИЧЕСКИ у исполнителя: изготовлено, но ещё не отгружено обратно (фирма — на ПТО, ПТО — на следующий шаг), включая компенсацию забракованного. ПТО (без учёта количеств) — годный объём: «Кол-во» − брак, т.к. брак в объёме партии годной продукцией не является. Брак, возвращённый исполнителю на доработку, показан отдельной строкой. 0 = весь объём вернулся/уехал' },
      // [ПОСТАВКА 033] брак: собственный брак партии + брак, выявленный ОТК
      // в вернувшемся объёме этой партии (работа исполнителя)
      // [ПОСТАВКА 045] заявленный при отправке (kolvo_yes_br) и
      // зарегистрированный ОТК (braki) — один и тот же брак не удваивается
      // ✅ [ПОСТАВКА 067] брак, признанный технологом годным («допустить
      // как годное»), в колонке не показывается — компенсации не требует
      // [ПОСТАВКА 066] семантика колонки (согласована с заказчиком): это
      // брак, выявленный в ОТПРАВЛЕННОЙ партии, который фирма должна
      // компенсировать, ЕСЛИ ПТО не вернул бракованные позиции на
      // доработку; брак, возвращённый на доработку, не показывается
      { key: 'brak_vsego',        label: 'Брак, шт',     width: '75px',
        formatter: (v) => (parseFloat(v) > 0)
          ? { text: String(v), style: { textAlign: 'right', color: '#c62828', fontWeight: '600' } }
          : { text: '', style: { textAlign: 'right' } },
        tip: 'Сколько брака выявлено ОТК в отправленной грузовой позиции и требует КОМПЕНСАЦИИ новой отправкой, если ПТО не вернул бракованные позиции на доработку (фирма выполняет заказ в объёме годных деталей). Брак, признанный технологом годным («допустить как годное», как на «Оплате работ»), компенсации не требует и в колонке не показывается — отклонение ОТК допустимо. ✅ [068] Брак «отправить подрядчику» и «переделать в ПТО» тоже не компенсируется — деталь вернётся исправленной (подрядчик или цех ПТО); в колонке остаётся только «списать окончательно» и брак без решения технолога. Брак, возвращённый на доработку, не показывается и не задваивается: детали вернулись фирме и видны в «У исполнителя» партии-доработки, где «Брак» появится только после повторного выполнения операций и нового ОТК. Партия с браком остаётся в списке совещания, пока брак не устранён' },
      { key: 'progress',          label: 'Операции',     width: '75px' },
      { key: 'status',            label: 'Статус',       width: '135px' }
    ];

    state.tables.meeting = new VirtualTable(
      document.getElementById('mtTable'), cols,
      { idKey: 'gp_id', onSelect: r => Meeting.onSelect(r) }
    );

    document.getElementById('btnMtReload').onclick = () => Meeting.loadAll();

    document.querySelectorAll('input[name="mtMode"]').forEach(radio => {
      radio.addEventListener('change', async e => {
        Meeting._mode = e.target.value;
        document.getElementById('mtFirmaFieldset').style.display =
          Meeting._mode === 'firm' ? '' : 'none';
        // ✅ [ПОСТАВКА 224] блок перемещения — только в режиме «Фирма»
        Meeting.setMoveBlockVisible(Meeting._mode === 'firm');
        Meeting.clearForm();
        await Meeting.loadFirms();
        await Meeting.loadPositions();
      });
    });

    document.getElementById('mtFirma').addEventListener('change', async () => {
      Meeting.clearForm();
      await Meeting.loadPositions();
    });

    document.getElementById('mtStatus').addEventListener('change', async () => {
      Meeting.clearForm();
      await Meeting.loadPositions();
    });

    document.getElementById('btnMtSave').onclick = () => Meeting.save();
    document.getElementById('btnMtAddOp').onclick = () => Meeting.addOp();
    // ✅ [ПОСТАВКА 222] удаление выделенной операции текущего шага
    document.getElementById('btnMtDelOp').onclick = () => Meeting.delOp();
    // ✅ [ПОСТАВКА 222] перемещение в ПТО после текущего шага
    document.getElementById('mtMoveScenario').addEventListener('change', () => Meeting.fillMoveOpers());
    document.getElementById('btnMtAddSteps').onclick = () => Meeting.addMoveSteps();
    // [ПОСТАВКА 047] скрываемая подсказка план/факт + модалка контактов
    document.getElementById('btnMtHintToggle').addEventListener('click', () => Meeting.toggleHint());
    document.getElementById('btnMtKontakty').addEventListener('click', () => Meeting.openKontakty());
    document.getElementById('btnMtKontaktyClose').addEventListener('click', () => Meeting.closeKontakty());
    document.getElementById('mtKontaktyModal').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) Meeting.closeKontakty();   // клик по фону
    });
    Meeting.applyHintState();
    // ✅ [ПОСТАВКА 224] блок перемещения — только для направления
    // «Фирма-поставщик (шаги «Контрагент»)»: в режиме ПТО скрыт полностью
    Meeting.setMoveBlockVisible(Meeting._mode === 'firm');

    // ✅ [ПОСТАВКА 222] справочник операций для перемещения (не блокирует
    // открытие страницы — ошибка показывается при выборе сценария)
    Meeting.loadOperDictionary();
  },

  // ------------------------------------------------------------
  // ✅ [ПОСТАВКА 222] справочник «Категории и операции» ([ПОСТАВКА 221]):
  // операции для перемещения — те же, что в селектах редактора маршрутов
  // ------------------------------------------------------------
  async loadOperDictionary() {
    try {
      const [cats, names] = await Promise.all([
        api('GET', '/api/oper_categories'),
        api('GET', '/api/oper_names')
      ]);
      if (cats.error || names.error) throw new Error(cats.error || names.error);
      const map = {};
      (Array.isArray(cats) ? cats : []).forEach(c => { map[c.naimenovanie] = []; });
      (Array.isArray(names) ? names : [])
        .sort((a, b) => (a.sort || 0) - (b.sort || 0))
        .forEach(n => {
          const cat = (Array.isArray(cats) ? cats : []).find(c => c.id_kategorii === n.id_kategorii);
          if (cat && map[cat.naimenovanie]) map[cat.naimenovanie].push(n.naimenovanie);
        });
      Meeting._operDict = map;
      Meeting.fillMoveOpers();
    } catch (e) {
      Meeting._operDict = null;
      Meeting.fillMoveOpers();
      console.error('Не удалось загрузить справочник операций:', e);
    }
  },

  // ------------------------------------------------------------
  // ✅ [ПОСТАВКА 224] заполнить селект операций выбранного сценария
  // перемещения (операции принадлежащих ему категорий справочника);
  // блок работает только в режиме «Фирма» (видимость — init/mode-change)
  // ------------------------------------------------------------
  fillMoveOpers() {
    const selOper = document.getElementById('mtMoveOper');
    const scenario = MOVE_SCENARIOS[document.getElementById('mtMoveScenario').value] || MOVE_SCENARIOS.to;
    if (Meeting._mode !== 'firm') return;          // [224] блок скрыт в режиме ПТО
    Meeting.updateMoveHint(scenario);

    selOper.innerHTML = '';
    const prev = selOper.value;
    const ops = [];
    (scenario.cats || []).forEach(cat => {
      (Meeting._operDict && Meeting._operDict[cat] || []).forEach(op => {
        if (!ops.includes(op)) ops.push(op);
      });
    });
    if (ops.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = Meeting._operDict
        ? '— нет операций в справочнике (категории: ' + scenario.cats.join(', ') + ') —'
        : '— справочник операций недоступен —';
      selOper.appendChild(opt);
      return;
    }
    ops.forEach(op => {
      const opt = document.createElement('option');
      opt.value = op;
      opt.textContent = op;
      selOper.appendChild(opt);
    });
    // сохраняем выбор операции, если он остался в списке
    if (prev && ops.includes(prev)) selOper.value = prev;
  },

  // ------------------------------------------------------------
  // ✅ [ПОСТАВКА 224] видимость блока перемещения: только направление
  // «Фирма-поставщик (шаги «Контрагент»)» — в режиме ПТО блок скрыт
  // (pto-направление «Контрагент → ПТО» удалено как неверное)
  // ------------------------------------------------------------
  setMoveBlockVisible(visible) {
    const block = document.getElementById('mtMoveFieldset');
    if (block) block.style.display = visible ? '' : 'none';
  },

  // ------------------------------------------------------------
  // ✅ [ПОСТАВКА 224] подсказка блока перемещения (режим «Фирма»): после
  // текущего шага «Контрагент» создаётся пара «ПТО (операция) →
  // Контрагент (возврат)»; без выбранной партии — общее описание +
  // правило последнего шага
  // ------------------------------------------------------------
  updateMoveHint(scenario) {
    const hintEl = document.getElementById('mtMoveHint');
    hintEl.innerHTML = (scenario ? scenario.hint : '') + ' ' + RULE_TEXT;
  },

  // ------------------------------------------------------------
  // ✅ [ПОСТАВКА 224] ДОБАВИТЬ ШАГИ ПЕРЕМЕЩЕНИЯ (промежуточное перемещение
  // оснастки между ПТО и контрагентом) после текущего шага «Контрагент»:
  // №N+1 «ПТО» (получение, операция выполняется на ПТО) → №N+2
  // «Контрагент» (отправка — возврат исполнителю); сервер гарантирует
  // правило последнего шага маршрута (возврат на ПТО + IN_GOOD) и
  // отклоняет партии не на шаге «Контрагент» (направление — только
  // «Фирма-поставщик»)
  // ------------------------------------------------------------
  async addMoveSteps() {
    if (!Meeting._batch) { toast('Сначала выберите партию', 'warning'); return; }

    const scenKey = document.getElementById('mtMoveScenario').value;
    const scenario = MOVE_SCENARIOS[scenKey];
    const oper = document.getElementById('mtMoveOper').value;
    if (!oper) { toast('Выберите операцию (справочник пуст или не загружен)', 'warning'); return; }

    const b = Meeting._batch;
    if (b.exec_shag !== 'Контрагент') {
      toast('Промежуточное перемещение доступно только для партий на шагах «Контрагент» (направление «Фирма-поставщик»)', 'warning');
      return;
    }
    const ok = confirm(
      `Добавить промежуточное перемещение после текущего шага №${b.nom_shag} позиции «${b.nomer_chertezha || ''}»?\n\n` +
      `№${b.nom_shag + 1} «ПТО» (получение, ${scenario.tpOper}) — операция «${oper}» (выполняет ПТО);\n` +
      `№${b.nom_shag + 2} «Контрагент» (отправка, ${scenario.tpBack}) — возврат исполнителю.\n\n` +
      `Шаги маршрута после текущего сдвинутся на 2. ` +
      `Последний шаг маршрута — всегда возврат на ПТО («Получение готовой продукции»): ` +
      `если он отсутствует, финальный шаг будет добавлен.`);
    if (!ok) return;

    if (Meeting._dirty.size > 0) await Meeting.save();

    const r = await api('POST', '/api/meeting/steps', {
      id_gryz_poz: b.gp_id,
      scenario: scenKey,
      naim_oper: oper
    });
    if (r.error) { toast(r.error, 'error'); return; }

    toast(
      `Созданы шаги №${r.nom_oper} «${r.exec_oper}» (операция «${r.naim_oper}», ${r.tp_oper}) ` +
      `и №${r.nom_back} «${r.exec_back}» (${r.tp_back})` +
      (r.shifted > 0 ? `; сдвинуто последующих шагов: ${r.shifted}` : '') +
      (r.appended_final ? `; добавлен финальный шаг №${r.appended_final.nom_shag} «ПТО» (Получение готовой продукции)` : ''),
      'warning');
    await Meeting.loadPositions();
    const row = Meeting._positions.find(p => p.gp_id === Meeting.selectedGpId);
    if (row) await Meeting.onSelect(row);
  },

  // ------------------------------------------------------------
  // ✅ [ПОСТАВКА 222] выделение строки операций (для удаления):
  // клик по строке .mt-ops (мимо полей ввода) выделяет её
  // ------------------------------------------------------------
  _bindOpsSelection() {
    const tbody = document.getElementById('mtOpsBody');
    tbody.querySelectorAll('tr').forEach((tr, i) => {
      tr.addEventListener('click', (e) => {
        if (e.target.closest('input, textarea')) return;   // работа с полями — не выделение
        if (Meeting._selOpIdx === i) {
          Meeting._selOpIdx = null;                          // повторный клик — снять выделение
        } else {
          Meeting._selOpIdx = i;
        }
        tbody.querySelectorAll('tr').forEach(r => r.classList.remove('op-sel'));
        if (Meeting._selOpIdx !== null) tr.classList.add('op-sel');
      });
    });
  },

  // ------------------------------------------------------------
  // ✅ [ПОСТАВКА 222] удалить выделенную операцию текущего шага
  // (DELETE /api/meeting/op — сервер блокирует операцию с закрытым фактом)
  // ------------------------------------------------------------
  async delOp() {
    if (!Meeting._batch) { toast('Сначала выберите партию', 'warning'); return; }
    if (Meeting._selOpIdx == null) { toast('Выделите строку операции в таблице (клик по строке)', 'warning'); return; }

    const op = Meeting._ops[Meeting._selOpIdx];
    if (!op) { toast('Строка не найдена — перечитайте карточку', 'warning'); return; }

    if (!confirm(`Удалить операцию «${op.naim_oper}» из шага №${Meeting._batch.nom_shag}?\n` +
      'Строки факта по операции (без закрытого факта) будут удалены у всех партий позиции.')) return;

    const r = await api('DELETE', `/api/meeting/op?id_oper=${encodeURIComponent(op.id_oper)}`);
    if (r.error) { toast(r.error, 'error'); return; }

    toast(`Операция «${op.naim_oper}» удалена из шага №${Meeting._batch.nom_shag}` +
      (r.deleted_fakt > 0 ? `; строк факта удалено: ${r.deleted_fakt}` : ''));
    Meeting._selOpIdx = null;
    await Meeting.loadPositions();
    const row = Meeting._positions.find(p => p.gp_id === Meeting.selectedGpId);
    if (row) await Meeting.onSelect(row);
  },

  // ------------------------------------------------------------
  // [ПОСТАВКА 047] подсказка план/факт: «?» разворачивает/сворачивает
  // блок (.mt-hint); состояние запоминается в localStorage (по умолчанию
  // подсказка скрыта — не занимает место в карточке)
  // ------------------------------------------------------------
  toggleHint() {
    const hidden = localStorage.getItem('mtHintHidden') !== '0';
    localStorage.setItem('mtHintHidden', hidden ? '0' : '1');
    Meeting.applyHintState();
  },

  applyHintState() {
    const hidden = localStorage.getItem('mtHintHidden') !== '0';   // по умолчанию скрыта
    const block = document.getElementById('mtHintBlock');
    if (block) block.style.display = hidden ? 'none' : '';
    const btn = document.getElementById('btnMtHintToggle');
    if (btn) btn.title = hidden
      ? 'Показать подсказку по плану/факту'
      : 'Скрыть подсказку по плану/факту';
  },

  // ------------------------------------------------------------
  // [ПОСТАВКА 047] МОДАЛЬНОЕ ОКНО «Контакты фирмы»: контакты выбранной
  // фирмы (/api/kont?id_firmy=…) в стандартной виртуальной таблице —
  // те же колонки, что во вкладке «Контакты» на «Фирмах контрагентов»
  // ------------------------------------------------------------
  async openKontakty() {
    const idFirma = document.getElementById('mtFirma').value;
    if (!idFirma) { toast('Выберите фирму', 'warning'); return; }
    const firmaName = document.getElementById('mtFirma').selectedOptions[0]?.textContent.split(' — в работе')[0] || '';

    const rows = await api('GET', `/api/kont?id_firmy=${encodeURIComponent(idFirma)}`);
    if (rows.error) { toast('Ошибка загрузки контактов: ' + rows.error, 'error'); return; }

    document.getElementById('mtKontaktyTitle').textContent = `Контакты — ${firmaName}`;
    const empty = document.getElementById('mtKontaktyEmpty');
    empty.style.display = rows.length ? 'none' : '';

    // одна виртуальная таблица на всё время жизни модалки (пересоздаётся
    // при каждом открытии — данные всегда свежие)
    if (Meeting._kontTable) Meeting._kontTable.destroy?.();
    Meeting._kontTable = new VirtualTable(
      document.getElementById('mtKontaktyTable'),
      [
        { key: 'fio',           label: 'ФИО',             width: '180px' },
        { key: 'dolzhnost',     label: 'Должность',       width: '150px' },
        { key: 'tel',           label: 'Телефон',         width: '130px' },
        { key: 'email',         label: 'Email',           width: '170px' },
        { key: 'resh_voprosy',  label: 'Решаемые вопросы', width: '240px' },
        { key: 'aktivnost',     label: 'Активен',         width: '70px',
          formatter: (v) => ({ text: v ? '✅' : '' }) }
      ],
      { onSelect: () => {}, onHeaderClick: () => {} }
    );
    Meeting._kontTable.setData(rows);

    document.getElementById('mtKontaktyModal').style.display = 'flex';
  },

  closeKontakty() {
    document.getElementById('mtKontaktyModal').style.display = 'none';
  },

  // ------------------------------------------------------------
  async loadAll() {
    await Promise.all([Meeting.loadFirms(), Meeting.loadPositions()]);
    if (Meeting.selectedGpId) {
      const still = Meeting._positions.find(p => p.gp_id === Meeting.selectedGpId);
      if (!still) Meeting.clearForm();
    }
  },

  // ------------------------------------------------------------
  async loadFirms() {
    const sel = document.getElementById('mtFirma');
    if (Meeting._mode !== 'firm') { sel.innerHTML = ''; sel.title = ''; return; }

    const firms = await api('GET', '/api/meeting/firms');
    if (firms.error) { toast('Ошибка загрузки фирм: ' + firms.error, 'error'); return; }

    const prev = sel.value;
    sel.innerHTML = '<option value="">— Выберите фирму —</option>';
    firms.forEach(f => {
      const opt = document.createElement('option');
      opt.value = f.id_firmy;
      const cnt = f.cnt_v_rabote || 0;
      // v3: «в работе: 0» не показываем — частично выполненные партии
      // остаются «В работе», так что ноль значит только «все готовы»
      opt.textContent = cnt > 0
        ? `${f.naimenovanie} — в работе: ${cnt}`
        : f.naimenovanie;
      opt.dataset.cnt = cnt;
      sel.appendChild(opt);
    });
    if (prev && firms.some(f => f.id_firmy === prev)) sel.value = prev;

    // [ПОСТАВКА 047] подсказка — в тултипе селекта (блок mtFirmaHint убран)
    // ✅ [ПОСТАВКА 219] счётчик «в работе» = число строк таблицы «Партии у
    // исполнителя в работе» этой фирмы (сервер считает тем же конвейером,
    // что и таблицу: брак, компенсации, возвраты — см. GET_FIRMS)
    sel.title = 'Число — сколько партий фирмы сейчас в таблице «Партии у исполнителя в работе»: работа ещё у исполнителя либо в объёме партии есть некомпенсированный брак';
  },

  // ------------------------------------------------------------
  async loadPositions() {
    const params = new URLSearchParams({ mode: Meeting._mode });
    if (Meeting._mode === 'firm') {
      const idFirma = document.getElementById('mtFirma').value;
      if (!idFirma) {
        Meeting._positions = [];
        state.tables.meeting.setData([]);
        Meeting.updateCount();
        return;
      }
      params.set('id_firma', idFirma);
    }
    const st = document.getElementById('mtStatus').value;
    if (st) params.set('status', st);

    const data = await api('GET', `/api/meeting/positions?${params.toString()}`);
    if (data.error) { toast('Ошибка: ' + data.error, 'error'); return; }

    // прогресс операций для списка
    data.forEach(r => {
      r.progress = `${r.closed_cnt}/${r.ops_total}`;
    });

    Meeting._positions = data;
    state.tables.meeting.setData(data);
    Meeting.updateCount();
  },

  updateCount() {
    const work = Meeting._positions.filter(p => p.status === 'В работе').length;
    // [ПОСТАВКА 048] БАГФИКС: «готовы к отправке» считал только позиции
    // со статусом «Готова к отправке» — частично отправленная партия
    // (статус «В работе», но есть неотгруженный готовый объём) не
    // попадала в счётчик, и по фирме показывалось «готовы к отправке: 0»,
    // хотя позицию можно отправить. Теперь это ЧИСЛО ПОЗИЦИЙ, которые
    // можно отправить: есть готовый объём сверх уже перевезённого
    // (done_qty > 0) — и полностью готовые, и частично отправленные
    const ready = Meeting._positions.filter(p => (Number(p.done_qty) || 0) > 0).length;
    document.getElementById('mtCount').textContent =
      `всего: ${Meeting._positions.length} · в работе: ${work} · готовы к отправке: ${ready}`;
  },

  // ------------------------------------------------------------
  async onSelect(row) {
    Meeting.selectedGpId = row.gp_id;

    const r = await api('GET', `/api/meeting/batch?id_gryz_poz=${encodeURIComponent(row.gp_id)}`);
    if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }

    Meeting._batch = r.batch;
    Meeting._ops = r.ops || [];
    Meeting._dirty = new Set();
    Meeting.renderForm(r.sled_reys_count || 0);
  },

  // ------------------------------------------------------------
  renderForm(sledReys) {
    const b = Meeting._batch;
    document.getElementById('mtFormEmpty').style.display = 'none';
    document.getElementById('mtFormBody').style.display = '';

    const statusCls = b.status === 'Готова к отправке' ? 'ready'
      : (b.status === 'Отправлена' ? 'sent' : 'work');
    document.getElementById('mtFormTitle').textContent =
      `Партия: ${b.nomer_chertezha || '—'} · шаг №${b.nom_shag} (${b.exec_shag}) · рейс «${b.nomer_reisa || '—'}»`;

    const f = (label, val) => `<div><b>${label}:</b> ${val || '—'}</div>`;
    // [ПОСТАВКА 048] строка во всю ширину сетки .mt-info (2 колонки):
    // новый формат представления партии — каждая строка с новой строки
    const fw = (label, val) => `<div class="full"><b>${label}:</b> ${val || '—'}</div>`;
    // [ПОСТАВКА 041] брак по ОБЪЁМУ партии (с браком ОТК в вернувшемся
    // объёме), а не застывшие kolvo_no_br/kolvo_yes_br; требуемый объём =
    // план + брак (компенсация)
    const brakAll = Number(b.brak_vsego) || 0;
    const needQty = b.need_qty != null ? b.need_qty : ((Number(b.qty) || 0) + brakAll);
    // [ПОСТАВКА 047] «Договор» → «№ заказа + дата к договору + дата договора»
    const zakazStr = b.nom_zakaz
      ? `${b.nom_zakaz}${b.data_dogovor ? ` (договор № ${b.nom_dogovor || '—'} от ${b.data_dogovor})` : ''}`
      : (b.nom_dogovor ? `договор № ${b.nom_dogovor}${b.data_dogovor ? ` от ${b.data_dogovor}` : ''}` : '');
    // [ПОСТАВКА 048] ВСЕГО ВЫПОЛНЕНО = готовый объём в пределах требуемого
    // (need = партия + брак) — зеркало серверной batchStatus(): факт
    // последней операции (не больше need), в легаси/без учёта — полный
    // объём партии при закрытом факте либо 0
    const lastDone = (b.last_done != null && b.last_done !== '') ? (parseFloat(b.last_done) || 0) : null;
    const lastFilled = b.last_op_fakt_end != null && String(b.last_op_fakt_end).trim() !== '';
    const vypolneno = lastDone != null
      ? Math.min(lastDone, needQty)
      : ((Number(b.ops_total) === 0 || b.legacy || lastFilled) ? Math.min(Number(b.qty) || 0, needQty) : 0);
    const trav = Math.max(Number(b.transported) || 0, 0);
    const ostatok = Math.max(needQty - vypolneno, 0);           // ещё нужно сделать
    const gotovoIz = Math.max(needQty - trav, 0);               // «партия + брак − отправлено»
    // статус с остатком/объёмом: «В работе: 30 шт.» (недоделано),
    // «Готова к отправке: 10 шт.» (есть что отправить), «Отправлена» — без числа
    const statusVal = `<span class="mt-status-badge ${statusCls}">${b.status}</span>` +
      (b.status === 'В работе' && ostatok > 0 ? `: ${ostatok} шт.` :
        (b.status === 'Готова к отправке' ? `: ${b.done_qty || 0} шт.` : ''));
    document.getElementById('mtInfo').innerHTML = [
      f('№ чертежа', b.nomer_chertezha) + f('Наименование', b.osn_naimenovanie),
      f('Фирма (КП)', b.firma_name) + f('№ заказа', zakazStr),
      f('Шаг', `№${b.nom_shag} · исполнитель: ${b.exec_shag}`) +
        f('Тип перевозки', `${b.tip_perevozki} (${b.napravlenie})`),
      // [ПОСТАВКА 048] «Рейс» убран из представления (виден в заголовке
      // карточки и в транспортных операциях)
      f('Прибытие', b.pribytie_data),
      // [ПОСТАВКА 048] новый формат представления партии (каждая строка
      // с новой строки, блоки разделены линией):
      //   работа по шагу → объёмы → линия → отправка/готовность/статус
      fw('Операции шага', `закрыто ${b.closed_cnt} из ${b.ops_total}`),
      fw('Кол-во в партии', `${b.qty} шт.`),
      fw('Компенсация брака', brakAll > 0 ? `${brakAll} шт.` : ''),
      fw('Всего выполнено', `${vypolneno} шт. из ${needQty} шт.`),
      '<div class="full mt-info-sep"></div>',
      fw('Отправлено', trav > 0
        ? `${trav} шт.` + (brakAll > 0 ? ` (годные ${Math.max(trav - brakAll, 0)} / брак ${brakAll})` : '')
        : ''),
      fw('Готово к отправке', `${b.done_qty || 0} из ${gotovoIz} шт.` +
        (brakAll > 0 ? ' (партия + брак - отправлено)' : ' (партия - отправлено)')),
      fw('Статус', statusVal)
    ].join('');

    // предупреждения
    const warns = [];
    if (b.legacy) {
      warns.push('Партия в легаси-режиме: строки факта по операциям ещё не заведены. ' +
        'При первом сохранении будут созданы строки факта по ВСЕМ операциям шага, и ' +
        'готовность партии станет определяться закрытием факта последней операции ' +
        '(как у всех партий, загруженных в рейсы после обновления v8).');
    }
    if (sledReys > 0) {
      warns.push('Внимание: по следующим шагам этой позиции уже сформированы рейсы с партиями — ' +
        'возможно, часть количества уже уехала дальше.');
    }
    const warnBox = document.getElementById('mtLegacyWarn');
    warnBox.style.display = warns.length ? '' : 'none';
    warnBox.innerHTML = warns.map(w => '⚠ ' + w).join('<br>');

    Meeting.renderOps();
    // ✅ [ПОСТАВКА 224] подсказка перемещения актуализируется при выборе
    // партии (блок виден только в режиме «Фирма», смена сценария — fillMoveOpers)
    if (Meeting._mode === 'firm') {
      Meeting.updateMoveHint(MOVE_SCENARIOS[document.getElementById('mtMoveScenario').value] || MOVE_SCENARIOS.to);
    }
  },

  // ------------------------------------------------------------
  renderOps() {
    const tbody = document.getElementById('mtOpsBody');
    tbody.innerHTML = '';
    Meeting._selOpIdx = null;   // ✅ [ПОСТАВКА 222] выделение сбрасывается при перерисовке
    Meeting._ops.forEach((op, i) => {
      const isLast = i === Meeting._ops.length - 1;
      const tr = document.createElement('tr');
      tr.className = [
        op.data_fakt_end ? 'op-done' : (op.data_fakt_start ? 'op-inwork' : ''),
        isLast ? 'op-last' : '',
        op.fm_id ? '' : 'op-legacy'
      ].filter(Boolean).join(' ');

      const stText = op.data_fakt_end ? 'выполнена'
        : (op.data_fakt_start ? 'в работе' : 'ожидание');

      // v3 ПРЕДЗАПОЛНЕНИЕ ДАТ (минимум ручного ввода):
      // план/факт начала по умолчанию = дата получения партии из
      // транспортной операции; если у ПРЕДЫДУЩЕЙ операции заполнено
      // план-окончание — оно является план- и факт-началом следующей.
      // План/факт ОКОНЧАНИЯ всегда вводит пользователь.
      const prev = i > 0 ? Meeting._ops[i - 1] : null;
      const defStart = (prev && prev.data_plan_end) ||
        (Meeting._batch ? Meeting._batch.pribytie_data : '') || '';
      const planStart = op.data_plan_start || defStart;
      const faktStart = op.data_fakt_start || defStart;

      tr.innerHTML = `
        <td class="op-num">${i + 1}</td>
        <td class="op-name">${escapeHtml(op.naim_oper)}</td>
        <td><input type="date" data-i="${i}" data-f="data_plan_start" value="${attr(planStart)}"></td>
        <td><input type="date" data-i="${i}" data-f="data_plan_end"   value="${attr(op.data_plan_end)}"></td>
        <td><input type="date" data-i="${i}" data-f="data_fakt_start" value="${attr(faktStart)}"></td>
        <td><input type="date" data-i="${i}" data-f="data_fakt_end"   value="${attr(op.data_fakt_end)}"></td>
        <td><input type="number" min="1" step="1" data-i="${i}" data-f="kolvo_vypolneno"
                   value="${attr(op.kolvo_vypolneno ?? '')}"
                   placeholder="${Meeting._batch ? (Meeting._batch.need_qty ?? Meeting._batch.qty) : '—'}"
                   title="Выполнено, шт. Пусто = всё количество (${Meeting._batch ? (Meeting._batch.need_qty ?? Meeting._batch.qty) : '—'}). Лимит = план + брак (компенсация) [ПОСТАВКА 041]. Шаг закрывается при полном количестве"></td>
        <td class="op-status">${stText}</td>
        <td class="op-komm"><textarea data-i="${i}" data-f="kommentariy"
                   placeholder="комментарий совещания">${escapeHtml(op.kommentariy || '')}</textarea></td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll('input, textarea').forEach(inp => {
      inp.addEventListener('input', () => {
        Meeting._dirty.add(Number(inp.dataset.i));
        const i = Number(inp.dataset.i);
        if (inp.tagName === 'TEXTAREA') autoGrow(inp);
        // v3 КАСКАД: план-окончание операции становится план- и факт-
        // началом следующей операции (автоматически, сохраняется вместе
        // со строкой)
        if (inp.dataset.f === 'data_plan_end' && inp.value && i + 1 < Meeting._ops.length) {
          ['data_plan_start', 'data_fakt_start'].forEach(f => {
            const el = tbody.querySelector(`input[data-i="${i + 1}"][data-f="${f}"]`);
            if (el && el.value !== inp.value) {
              el.value = inp.value;
              Meeting._dirty.add(i + 1);
            }
          });
        }
      });
    });
    tbody.querySelectorAll('textarea').forEach(autoGrow);
    // ✅ [ПОСТАВКА 222] клик по строке — выделение (для удаления)
    Meeting._bindOpsSelection();
  },

  // ------------------------------------------------------------
  async save() {
    if (!Meeting._batch) return;
    const idxs = [...Meeting._dirty];
    if (idxs.length === 0) {
      toast('Нет изменений для сохранения', 'warning');
      return;
    }

    let saved = 0, errors = 0;
    let becameReady = false;
    let lastDone = null;
    const wasReady = Meeting._batch.status === 'Готова к отправке';

    for (const i of idxs) {
      const op = Meeting._ops[i];
      const tr = document.querySelector(`#mtOpsBody [data-i="${i}"]`)?.closest('tr');
      const get = f => tr?.querySelector(`[data-i="${i}"][data-f="${f}"]`)?.value || '';

      // v2 клиентские проверки (дублируют серверные для мгновенного фидбэка)
      const fS = get('data_fakt_start'), fE = get('data_fakt_end');
      const kolvoRaw = get('kolvo_vypolneno').trim();
      if (kolvoRaw) {
        const k = Number(kolvoRaw.replace(',', '.'));
        if (!isFinite(k) || k <= 0) {
          toast(`Операция «${op.naim_oper}»: количество выполненных должно быть положительным числом`, 'error');
          errors++; continue;
        }
        if (k > (Meeting._batch.need_qty ?? Meeting._batch.qty)) {
          // [ПОСТАВКА 041] лимит = план + брак (компенсация)
          toast(`Операция «${op.naim_oper}»: выполнено (${k}) не может быть больше требуемого объёма партии ` +
            `(${Meeting._batch.need_qty ?? Meeting._batch.qty} шт.: план + брак)`, 'error');
          errors++; continue;
        }
      }
      const now = new Date();
      const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      if ((fS && fS > todayStr) || (fE && fE > todayStr)) {
        toast(`Операция «${op.naim_oper}»: фактическая дата не может быть больше текущей (${todayStr})`, 'error');
        errors++; continue;
      }

      const r = await api('PUT', '/api/meeting/fakt', {
        id_gryz_poz: Meeting._batch.gp_id,
        id_oper: op.id_oper,
        data_plan_start: get('data_plan_start'),
        data_plan_end: get('data_plan_end'),
        data_fakt_start: fS,
        data_fakt_end: fE,
        kommentariy: get('kommentariy'),
        kolvo_vypolneno: kolvoRaw
      });
      if (r.error) { toast(`Операция «${op.naim_oper}»: ${r.error}`, 'error'); errors++; continue; }
      saved++;
      if (r.readiness && r.readiness.done_qty != null) lastDone = r.readiness.done_qty;
      if (r.readiness?.status === 'Готова к отправке' && !wasReady) becameReady = true;
    }

    if (saved > 0) {
      toast(`Сохранено операций: ${saved}`);
    }
    if (becameReady) {
      toast('ПАРТИЯ ГОТОВА К ОТПРАВКЕ: факт последней операции шага закрыт' +
        (lastDone != null ? ` — готово ${lastDone} шт.` : ''), 'warning');
    }
    Meeting._dirty = new Set();
    await Meeting.loadPositions();
    // перечитываем карточку (статусы/легаси-флаг могли измениться)
    const row = Meeting._positions.find(p => p.gp_id === Meeting.selectedGpId);
    if (row) await Meeting.onSelect(row); else Meeting.clearForm();
    if (errors > 0) {
      document.getElementById('mtSaveInfo').textContent = `Ошибок: ${errors}`;
    } else {
      document.getElementById('mtSaveInfo').textContent =
        `Сохранено ${saved} оп. (${new Date().toLocaleTimeString('ru-RU')})`;
    }
  },

  // ------------------------------------------------------------
  // Добавление операции в начатый шаг (сначала сохраняем несохранённое)
  async addOp() {
    if (!Meeting._batch) return;
    const name = document.getElementById('mtNewOpName').value.trim();
    if (!name) { toast('Укажите наименование операции', 'warning'); return; }

    if (Meeting._dirty.size > 0) await Meeting.save();

    const r = await api('POST', '/api/meeting/op', {
      id_shag: Meeting._batch.id_shag,
      naim_oper: name
    });
    if (r.error) { toast(r.error, 'error'); return; }

    toast(`Операция добавлена в шаг №${Meeting._batch.nom_shag}` +
      (r.created_fakt > 0 ? `; строк факта создано: ${r.created_fakt}` : ''));
    document.getElementById('mtNewOpName').value = '';
    await Meeting.loadPositions();
    const row = Meeting._positions.find(p => p.gp_id === Meeting.selectedGpId);
    if (row) await Meeting.onSelect(row);
  },

  // ------------------------------------------------------------
  clearForm() {
    Meeting.selectedGpId = null;
    Meeting._batch = null;
    Meeting._ops = [];
    Meeting._dirty = new Set();
    Meeting._selOpIdx = null;   // ✅ [ПОСТАВКА 222]
    document.getElementById('mtFormTitle').textContent = 'Партия не выбрана';
    document.getElementById('mtFormEmpty').style.display = '';
    document.getElementById('mtFormBody').style.display = 'none';
  }
};

// --- локальные помощники экранирования ---
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
function attr(v) {
  return escapeHtml(v ?? '');
}
// v3: авто-высота комментария — текст виден целиком (перенос),
// при переполнении включается вертикальная прокрутка
function autoGrow(el) {
  const max = 96;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, max) + 'px';
  el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
}