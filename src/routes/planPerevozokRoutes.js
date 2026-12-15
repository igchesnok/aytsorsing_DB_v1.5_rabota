const { parseBody, send, generateId } = require('../utils');

// ================================================================
// НОВАЯ СХЕМА: общие проверки для POST / POST_BULK / PUT
// - id_tipa_perevozki убран из plan_perevozok: тип перевозки определяется
//   шагом маршрута (shagi_marshruta.id_tipa_perevozki)
// - факт исполнения живёт в цепочке plan_perevozok -> gryz_poz (партия)
//   -> fakt_marshruta (операция по партии); строки факта создаются
//   автоматически при добавлении партии в рейс
// [ПОСТАВКА 034] ПАРАЛЛЕЛЬНЫЕ ШАГИ: computePositionFlow возвращает
//   availableSteps — ВСЕ одновременно доступные шаги позиции; GET_AVAILABLE
//   отдаёт строку «доступных позиций» на каждый шаг запрошенного
//   направления, checkStepReady принимает заявку на любом из них
// ================================================================

// Шаг маршрута + направление его типа перевозки
async function getShagWithType(db, idShag) {
  return db.get(`
    SELECT sm.id_shag, sm.id_det, sm.id_tipa_perevozki, tp.napravlenie
    FROM shagi_marshruta sm
    JOIN transport_types tp ON sm.id_tipa_perevozki = tp.id_tipa
    WHERE sm.id_shag = ?
  `, [idShag]);
}

// ================================================================
// НОВЫЙ АЛГОРИТМ ПРОДВИЖЕНИЯ ПО МАРШРУТУ (фактическое перемещение):
// физическое состояние позиции плана (сколько на ПТО, сколько у контрагента,
// какой шаг готов к перемещению) вычисляется ТОЛЬКО по факту —
// партиям gryz_poz, размещённым в рейсах transport_oper.
// Рейс доставлен: transport_oper.status = 'Выполнена' (канон статусов:
// Новая -> Ожидает отправки -> В пути -> Выполнена) либо заполнена pribytie_data.
// Если партии позиции нет в transport_oper/gryz_poz и есть КП — она на ПТО,
// готовая к 1-му шагу маршрута.
// Заявки plan_perevozok физику НЕ двигают — только резервируют количество.
// Шаг закрывается ТОЛЬКО доставкой (доставлено >= запланировано).
// Незавершёнка (запланировано/в пути без доставки) делает шаг АКТИВНЫМ
// с available = 0 (blockedStep) — заявки этого шага видны для загрузки
// партиями в рейсы, а следующий шаг не наступил.
// ГОТОВНОСТЬ К ОТПРАВКЕ (бизнес-правило) — доставка рейса НЕ равна готовности:
// - 1-й шаг (отправка заготовки с ПТО) доступен, только если в позиции плана
//   заполнена дата готовности заготовки (plan.data_yes_zagot);
// - следующий шаг доступен, когда шаг-поставщик ЗАВЕРШЁН на стороне получателя:
//   последняя (по порядку добавления) операция шага имеет фактическую дату
//   окончания в fakt_marshruta (data_fakt_end) для доставленной партии;
//   строки факта создаются автоматически при добавлении партии в рейс
//   (createFaktForPoz в transportOperRoutes.js);
// - шаг без операций или партия без строк факта (легаси-данные) —
//   готовность принимается по факту доставки рейса.
// v8 (пул по последней операции): готовое количество партии = ВЫПОЛНЕННОЕ
// КОЛИЧЕСТВО ПОСЛЕДНЕЙ операции шага (kolvo_vypolneno по rowid; NULL/легаси
// = полное количество партии) — только оно попадает в доступные перевозки;
// количества промежуточных операций пул не ограничивают.
// v12 (ДРОБЛЕНИЕ ПАРТИИ): частично выполненная партия больше не ждёт
// закрытия всего объёма — выполненное количество последней операции
// шага (например 40 из 80) уже попадает в пул доступных перевозок,
// партия при этом остаётся «В работе» до полного закрытия объёма.
// v13 (ДОРРАБОТКА БРАКА, [ПОСТАВКА 033]): брак, выявленный ОТК на партиях,
// доставленных на ПТО (brakNaPto), доступен для ОТПРАВКИ КОНТРАГЕНТУ НА
// ДОРАБОТКУ — отдельной строкой «Доступные позиции» на ПОСЛЕДНЕМ
// Исходящая шаге маршрута, даже если маршрут позиции уже завершён
// (готовая деталь с браком должна быть видна и уезжать на переделку).
// Доступно на доработку = брак на ПТО минус уже запланированное на
// доработку (kolvo_yes_br заявок последнего Исходящая шага). Партия,
// везущая брак контрагенту (Исходящая, qty_brak > 0), не ограничивается
// годными: после закрытия факта доработки она возвращается в пул
// целиком — обратная заявка (Входящая) появляется на обычном шаге.
// v15 (КОМПЕНСАЦИЯ БРАКА, [ПОСТАВКА 042/043]): фирма может изготовить
// НОВЫЕ шт взамен брака (выполненное количество шага может превышать
// объём партии: лимит «Выполнено, шт.» = план + брак, [ПОСТАВКА 041]).
// Пул перевозок учитывает компенсацию: готовое партии ограничено
// «годные + брак в её вернувшемся объёме» (brakSpread — раскладка брака
// входящих поставок на партии-отправители по порядку создания), и
// компенсация попадает в пул только когда отмечена выполнением.
// В 042 v13 доработка была ошибочно отключена — [ПОСТАВКА 043] ВОССТАНОВЛЕНА:
// брак физически на ПТО и доступен на отправку контрагенту (Исходящая,
// отдельная строка «доработка брака»), компенсационные новые шт — во
// Входящих доступных; оба пула показываются независимо.
// v14 (ПАРАЛЛЕЛЬНЫЕ ШАГИ, [ПОСТАВКА 034]): одна и та же позиция плана
// может несколько раз ходить с ПТО на фирму и обратно — партии движутся
// НЕЗАВИСИМО, поэтому у позиции бывает НЕСКОЛЬКО одновременно доступных
// шагов (например: половина заготовок ещё не отправлена — доступен шаг 1
// «Исходящая», а уже отправленные и выполненные контрагентом шт. ждут
// получения — доступен и шаг 2 «Входящая»). Прерывание прохода на первом
// доступном шаге скрывало второй: строка «доступных позиций» появлялась
// только в одном направлении. Теперь проход собирает ВСЕ шаги с
// available > 0 в availableSteps; currentStep/available сохранены
// (первый доступный шаг) для обратной совместимости.
// ВАЖНО: копия хелпера дублируется в planPerevozokRoutes.js и
// transportOperRoutes.js — при изменении алгоритма править в ОБОИХ.
// ================================================================
async function computePositionFlow(db, idPlana, planQty) {
  const steps = await db.all(`
    SELECT sm.id_shag, sm.nom_shag, tp.id_tipa, tp.nazvanie_operatsii, tp.napravlenie
    FROM shagi_marshruta sm
    JOIN transport_types tp ON sm.id_tipa_perevozki = tp.id_tipa
    WHERE sm.id_det = ?
    ORDER BY sm.nom_shag
  `, [idPlana]);

  // ФАКТ перемещения: партии позиции, размещённые в рейсах
  // (шаг известен через заявку: gryz_poz.id_plana -> plan_perevozok.id_shag)
  // + ГОТОВНОСТЬ партии к следующему шагу:
  //   ops_total        — сколько операций в шаге партии;
  //   fakt_cnt         — сколько строк факта (fakt_marshruta) заведено партии по шагу;
  //   last_op_fakt_end — фактическая дата окончания ПОСЛЕДНЕЙ операции шага
  //                      (по порядку добавления, rowid) для этой партии.
  const moves = await db.all(`
    SELECT gp.id as id,                                               -- [ПОСТАВКА 042] id партии для раскладки брака
           gp.created_at as created_at,                               -- [ПОСТАВКА 042] порядок создания (раскладка брака)
           ppr.id_shag,
           COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0) as qty,
           COALESCE(gp.kolvo_no_br, 0) as qty_godn,          -- [ПОСТАВКА 030] годные
           COALESCE(gp.kolvo_yes_br, 0) as qty_brak,         -- [ПОСТАВКА 030] брак
           TRIM(COALESCE(t.napravlenie, '')) as napravlenie, -- [ПОСТАВКА 030] где партия
           CASE WHEN t.status = 'Выполнена'
                  OR (t.pribytie_data IS NOT NULL AND TRIM(t.pribytie_data) != '')
                THEN 1 ELSE 0 END as delivered,
           (SELECT COUNT(*) FROM operatsii_marshruta om
             WHERE om.id_shag = ppr.id_shag) as ops_total,
           (SELECT COUNT(*) FROM fakt_marshruta fm
             JOIN operatsii_marshruta om2 ON om2.id_oper = fm.id_oper
             WHERE fm.id_gryz_poz = gp.id AND om2.id_shag = ppr.id_shag) as fakt_cnt,
           (SELECT fm3.data_fakt_end
             FROM operatsii_marshruta om3
             LEFT JOIN fakt_marshruta fm3
               ON fm3.id_oper = om3.id_oper AND fm3.id_gryz_poz = gp.id
             WHERE om3.id_shag = ppr.id_shag
             ORDER BY om3.rowid DESC LIMIT 1) as last_op_fakt_end,
           (SELECT fm5.kolvo_vypolneno
             FROM operatsii_marshruta om5
             LEFT JOIN fakt_marshruta fm5
               ON fm5.id_oper = om5.id_oper AND fm5.id_gryz_poz = gp.id
            WHERE om5.id_shag = ppr.id_shag
            ORDER BY om5.rowid DESC LIMIT 1) as done_qty
    FROM gryz_poz gp
    JOIN transport_oper t ON gp.id_transporta = t.id
    JOIN plan_perevozok ppr ON gp.id_plana = ppr.id
    WHERE ppr.id_plana = ?
  `, [idPlana]);

  // Резерв: заявки плана (в т.ч. без партий — рейс ещё не сформирован)
  // [ПОСТАВКА 033] kolvo_yes_br отдельно — резерв брака на доработку
  const orders = await db.all(`
    SELECT id_shag,
           COALESCE(kolvo_no_br, 0) + COALESCE(kolvo_yes_br, 0) as qty,
           COALESCE(kolvo_yes_br, 0) as qty_yes_br
    FROM plan_perevozok
    WHERE id_plana = ?
  `, [idPlana]);

  // ГОТОВНОСТЬ ЗАГОТОВКИ на ПТО: дата готовности заготовки (plan.data_yes_zagot).
  // Не заполнена — отправлять нечего: первая Исходящая недоступна.
  const planExt = await db.get('SELECT data_yes_zagot FROM plan WHERE id = ?', [idPlana]);
  const zagotovkaReady = !!(planExt && planExt.data_yes_zagot && String(planExt.data_yes_zagot).trim() !== '');

  // ================================================================
  // [ПОСТАВКА 042] КОМПЕНСАЦИЯ БРАКА: сколько брака выявлено в объёме,
  // ВЕРНУВШЕМСЯ от каждой партии-отправителя. Брак во входящих поставках
  // на ПТО (braki по доставленным Входящая партиям) раскладывается на
  // партии Исходящих шагов ПО ПОРЯДКУ СОЗДАНИЯ (gp.created_at): объём
  // каждой доставленной Входящей партии расходуется на партии-отправители
  // по порядку; брак партии-поставщика привязывается к партии-потребителю
  // при полном расходе её объёма (частично израсходованный объём мог
  // принадлежать другой партии). ДВИЖЕНИЕ БРАКА НЕ ОТСЛЕЖИВАЕТСЯ —
  // фирма компенсирует брак новыми годными шт: выполненное количество
  // шага может превышать объём партии (лимит «Выполнено, шт.» = план +
  // брак [ПОСТАВКА 041] в Протоколе совещаний), поэтому пул перевозок
  // должен учитывать компенсацию, а не срезать её объёмом партии.
  // ================================================================
  const brakSpread = new Map(); // id партии -> брак в её вернувшемся объёме
  {
    const EPS = 1e-6;
    const suppliers = moves
      .filter(m => m.napravlenie === 'Входящая' && m.delivered)
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const consumers = moves
      .filter(m => m.napravlenie === 'Исходящая')
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    let si = 0;
    for (const c of consumers) {
      let need = parseFloat(c.qty) || 0;
      while (need > EPS && si < suppliers.length) {
        const v = suppliers[si];
        const vQty = parseFloat(v.qty) || 0;
        const rest = Math.max(vQty - (v.used || 0), 0);
        const take = Math.min(need, rest);
        need -= take;
        v.used = (v.used || 0) + take;
        if (v.used >= vQty - EPS) {
          brakSpread.set(c.id, (brakSpread.get(c.id) || 0) + (parseFloat(v.qty_brak) || 0));
          si++;
        }
      }
    }
  }

  // v12 (ДРОБЛЕНИЕ ПАРТИИ): готовое к отправке количество партии по шагу.
  //   - рейс не доставлен -> 0;
  //   - шаг без операций ИЛИ у партии нет строк факта (легаси) ->
  //     полное количество партии (готовность по доставке, как раньше);
  //   - учёт количества не ведётся (kolvo_vypolneno NULL) -> полное
  //     количество при закрытом факте последней операции, иначе 0 (v4/v9);
  //   - учёт ведётся -> ВЫПОЛНЕННОЕ КОЛИЧЕСТВО ПОСЛЕДНЕЙ операции шага
  //     (по rowid), ЧАСТИЧНОЕ ТОЖЕ (не больше объёма партии): как только
  //     выполнена последняя операция для части деталей, это количество
  //     уже доступно для заявки на следующий шаг; партия остаётся
  //     «В работе» до полного закрытия объёма.
  // [ПОСТАВКА 030] ЧЕСТНЫЙ УЧЁТ БРАКА: готовое к отправке количество партии
  // не может превышать ГОДНЫЕ (kolvo_no_br) — брак (kolvo_yes_br) из пула
  // перевозок исключается: он ждёт решения технолога на ПТО (переделка,
  // возврат контрагенту, списание) и дальше по маршруту не движется,
  // поэтому контрагенту отправляется только годное количество.
  // [ПОСТАВКА 042] КОМПЕНСАЦИЯ БРАКА: выполненное количество ведётся до
  // «план + брак» (компенсация [ПОСТАВКА 041]), поэтому пул партии учитывает
  // брак, выявленный в её вернувшемся объёме (brakSpread): лимит
  // limitFull = ГОДНЫЕ + привязанный брак. Компенсация попадает в пул
  // ТОЛЬКО когда она отмечена выполнением (учёт ведётся): без учёта
  // количества готовое ограничено годными (godn), как раньше. Брак
  // (kolvo_yes_br) по-прежнему не готов к отправке — едут годные
  // + компенсационные шт.
  const batchReadyQty = m => {
    if (!m.delivered) return 0;
    const qty = parseFloat(m.qty) || 0;
    const godn = parseFloat(m.qty_godn) || 0;
    // [ПОСТАВКА 033] ПАРТИЯ-ДОРАБОТКА: везёт брак контрагенту (Исходящая,
    // qty_brak > 0) — ограничение по годным к ней не применяется (годных
    // в ней нет): после закрытия факта доработки партия возвращается
    // в пул перевозок целиком (обратная заявка Входящая)
    const isReworkBatch = (parseFloat(m.qty_brak) || 0) > 0
      && m.napravlenie === 'Исходящая';
    const lastFilled = m.last_op_fakt_end != null && String(m.last_op_fakt_end).trim() !== '';
    if (isReworkBatch) {
      if (m.ops_total === 0 || (m.fakt_cnt || 0) === 0) return qty;
      if (m.done_qty == null) return lastFilled ? qty : 0;
      return Math.min(parseFloat(m.done_qty) || 0, qty);
    }
    // [ПОСТАВКА 042] лимит с компенсацией: годные + брак, выявленный в
    // вернувшемся объёме этой партии
    const brakT = brakSpread.get(m.id) || 0;
    const limitFull = godn + brakT;
    if (m.ops_total === 0 || (m.fakt_cnt || 0) === 0) return limitFull;
    if (m.done_qty == null) return lastFilled ? godn : 0;
    return Math.min(parseFloat(m.done_qty) || 0, limitFull);
  };

  let naPto = parseFloat(planQty) || 0;   // физически на ПТО
  let uKontr = 0;                          // физически у контрагента
  let readyPto = zagotovkaReady ? (parseFloat(planQty) || 0) : 0; // ГОТОВО к отправке с ПТО
  let readyKontr = 0;                      // ГОТОВО к отправке от контрагента
  let moved = false;                       // было ли первое перемещение партий
  let notReadyReason = null;               // причина, почему доступного количества нет

  // v12: ГОТОВОЕ количество по шагу = сумма batchReadyQty партий шага.
  // Частично выполненная партия остаётся «В работе», но её выполненная
  // часть уже попадает в пул доступных перевозок (дробление плановой
  // позиции); количества промежуточных операций пул не ограничивают.
  const countReady = idShag => moves
    .filter(m => m.id_shag === idShag)
    .reduce((s, m) => s + batchReadyQty(m), 0);

  // [ПОСТАВКА 030] брак партии позиции по местонахождению — система ВИДИТ
  // сколько брака на ПТО (ждёт решения/переделки), у контрагента и в пути:
  // при формировании плана перевозок решают, что отправлять контрагенту,
  // брак в пул отправки не входит
  const brakSht = moves.reduce((s, m) => s + (parseFloat(m.qty_brak) || 0), 0);
  const brakNaPto = moves
    .filter(m => m.napravlenie === 'Входящая' && m.delivered)
    .reduce((s, m) => s + (parseFloat(m.qty_brak) || 0), 0);
  const brakUKontr = moves
    .filter(m => m.napravlenie === 'Исходящая' && m.delivered)
    .reduce((s, m) => s + (parseFloat(m.qty_brak) || 0), 0);
  const brakVputi = moves
    .filter(m => !m.delivered)
    .reduce((s, m) => s + (parseFloat(m.qty_brak) || 0), 0);
  const brakInfo = () => ({ brakSht, brakNaPto, brakUKontr, brakVputi });

  // [ПОСТАВКА 042 → 043] ДОРАБОТКА БРАКА ВОССТАНОВЛЕНА (v13, [ПОСТАВКА 033]):
  // брак, выявленный во входящих поставках, ФИЗИЧЕСКИ ЛЕЖИТ НА ПТО и
  // ДОСТУПЕН НА ОТПРАВКУ КОНТРАГЕНТУ — отдельной строкой «доработка брака»
  // на ПОСЛЕДНЕМ Исходящая шаге маршрута (даже когда обычные шаги не дают
  // доступного). Одновременно [ПОСТАВКА 042] КОМПЕНСАЦИЯ РАБОТАЕТ: фирма
  // может изготовить новые шт взамен брака (выполненное до «план + брак»,
  // [ПОСТАВКА 041]) — они идут во Входящие доступные; оба пула показываются
  // независимо (брак на Исходящей, новые шт на Входящей). Детальный учёт
  // движения брака не ведётся — достаточно суммы выявленного брака:
  // доступно на доработку = брак на ПТО (доставленные Входящая партии)
  // минус уже запланированное на доработку (kolvo_yes_br заявок rework-шага).
  // Существующие партии-доработки (Исходящая с qty_brak > 0) не ограничены
  // годными (isReworkBatch в batchReadyQty) — после закрытия факта
  // переработки возвращаются в пул целиком (обратная заявка Входящая).
  const ishodSteps = steps.filter(s => s.napravlenie === 'Исходящая');
  const reworkStep = ishodSteps.length ? ishodSteps[ishodSteps.length - 1] : null;
  const reworkPlanned = reworkStep
    ? orders
        .filter(r => r.id_shag === reworkStep.id_shag)
        .reduce((s, r) => s + (parseFloat(r.qty_yes_br) || 0), 0)
    : 0;
  const reworkAvailable = reworkStep
    ? Math.max(brakNaPto - reworkPlanned, 0)
    : 0;
  const reworkInfo = () => ({ reworkStep, reworkAvailable });

  // [ПОСТАВКА 034] ПАРАЛЛЕЛЬНЫЕ ШАГИ: проход НЕ прерывается на первом
  // доступном шаге — собираются ВСЕ шаги с available > 0 (партии позиции
  // ходят независимо, разные шаги могут быть доступны одновременно);
  // blockedStep — первый шаг, запланированный, но не закрытый доставкой
  const availableSteps = [];
  let blockedStep = null;
  const stepPools = [];

  // ✅ [ПОСТАВКА 220] ПРЕЕМСТВЕННОСТЬ ШАГОВ: этапы маршрута не могут
  // «перепрыгивать» друг через друга — доступен ТОЛЬКО следующий этап после
  // исполненного. Шаг (кроме первого в маршруте) попадает в availableSteps,
  // только если ПРЕДЫДУЩИЙ шаг маршрута уже исполнен — есть доставленные
  // партии (рейс «Выполнена» либо заполнена дата прибытия; шаг закрывается
  // ТОЛЬКО доставкой). Без проверки пул «у контрагента» (readyKontr),
  // не поглощённый неисполненным промежуточным шагом, доезжал до дальних
  // Входящих шагов: одна и та же деталь предлагалась в «Доступных позициях»
  // СРАЗУ НА НЕСКОЛЬКИХ этапах (шаг 2 «Получение на ТО» и шаг 4 «Получение
  // готовой продукции» при исполненном только шаге 1 — пул контрагента
  // оставался готовым после шага 2 и снова предлагался на шаге 4).
  // Смежные шаги ([ПОСТАВКА 034]) не страдают: у параллельных шагов
  // предшественник исполнен (частичная доставка — тоже исполнение).
  const EPS = 1e-9;
  const deliveredByStep = new Map();
  for (const m of moves) {
    if (m.delivered) {
      deliveredByStep.set(m.id_shag,
        (deliveredByStep.get(m.id_shag) || 0) + (parseFloat(m.qty) || 0));
    }
  }
  // шаги, отсечённые преемственностью (пул есть, предыдущий этап не исполнен)
  // — для точных сообщений проверок заявок (checkStepReady)
  const skippedSteps = [];

  let si = 0;
  for (const step of steps) {
    const prevStep = si > 0 ? steps[si - 1] : null;   // ✅ [ПОСТАВКА 220]
    si++;
    const reserved = orders
      .filter(r => r.id_shag === step.id_shag)
      .reduce((s, r) => s + (parseFloat(r.qty) || 0), 0);
    const delivered = moves
      .filter(m => m.id_shag === step.id_shag && m.delivered)
      .reduce((s, m) => s + (parseFloat(m.qty) || 0), 0);
    // [ПОСТАВКА 030] доставлено ГОДНЫХ: сравнение «готово vs доставлено»
    // ведётся по годным — брак партии готовым быть не может
    const deliveredGodn = moves
      .filter(m => m.id_shag === step.id_shag && m.delivered)
      .reduce((s, m) => s + (parseFloat(m.qty_godn) || 0), 0);
    const ready = countReady(step.id_shag);

    // ✅ [ПОСТАВКА 220] преемственность: у первого шага маршрута
    // предшественника нет — доступен как раньше; у остальных предыдущий
    // шаг должен быть исполнен (есть доставка партий)
    const prevDone = !prevStep
      || (deliveredByStep.get(prevStep.id_shag) || 0) > EPS;

    // [ПОСТАВКА 034] снимок физического пула шага и резерва заявками:
    // pool — готовое к отправке количество на начало шага, reserved —
    // сколько из него уже зарезервировано заявками. Используется при
    // загрузке партий в рейсы: остаток заявки должен помещаться в пул
    // минус резерв ДРУГИХ заявок этого шага (свои партии пул не
    // освобождают — они едут по нему)
    stepPools.push({
      id_shag: step.id_shag, nom_shag: step.nom_shag,
      napravlenie: step.napravlenie,
      pool: step.napravlenie === 'Исходящая' ? readyPto : readyKontr,
      reserved
    });

    // ГОТОВНОСТЬ != НАЛИЧИЕ: объясняем корневую причину отсутствия доступного
    if (!notReadyReason) {
      if (!moved && step.napravlenie === 'Исходящая' && !zagotovkaReady) {
        notReadyReason = 'Заготовка не готова к отправке: в позиции плана не заполнена дата готовности заготовки (data_yes_zagot)';
      } else if (ready < deliveredGodn) {
        notReadyReason = 'Партии доставлены, но шаг завершён не полностью на стороне получателя: не у всего количества закрыта дата факта последней операции (fakt_marshruta.data_fakt_end) и/или выполненное количество (kolvo_vypolneno) меньше количества партии';
      }
    }

    if (step.napravlenie === 'Исходящая') {
      // точка отправления — ПТО: доступно ГОТОВОЕ к отправке минус резерв заявками
      const available = readyPto - reserved;
      // ✅ [ПОСТАВКА 220] шаг собирается ТОЛЬКО при исполненном предыдущем
      // (преемственность этапов — и для Исходящей, и для Входящей)
      if (available > 0 && prevDone) {
        // [ПОСТАВКА 034] шаг собирается, проход продолжается — следующие
        // шаги тоже могут быть доступны (другие партии позиции)
        availableSteps.push({ ...step, available });
      } else if (available > 0 && !prevDone) {
        // пул есть, но предыдущий этап маршрута не исполнен — этап
        // «перепрыгнул»: в availableSteps не попадает, причина — для
        // точных сообщений checkStepReady
        skippedSteps.push({
          id_shag: step.id_shag, nom_shag: step.nom_shag,
          nazvanie: step.nazvanie_operatsii,
          prev_nom_shag: prevStep.nom_shag,
          prev_nazvanie: prevStep.nazvanie_operatsii
        });
      }
      if (delivered > 0) {
        naPto -= delivered;   // ФАКТ: доставлено контрагенту
        uKontr += delivered;
      }
      // ГОТОВО: с ПТО уходят ВСЕ доставленные (готовые и нет),
      // к контрагенту готовы только завершённые шагом партии
      readyPto -= Math.min(readyPto, delivered);
      readyKontr += ready;
      if (!blockedStep && reserved - delivered > 0) {
        // запланировано/в пути, но доставки нет — шаг активен, но доступного нет
        blockedStep = step;
      }
      moved = moved || delivered > 0 || ready > 0;
    } else {
      // точка отправления — контрагент
      const available = readyKontr - reserved;
      // ✅ [ПОСТАВКА 220] преемственность этапов — и для Входящей
      if (available > 0 && prevDone) {
        // [ПОСТАВКА 034] шаг собирается, проход продолжается
        availableSteps.push({ ...step, available });
      } else if (available > 0 && !prevDone) {
        skippedSteps.push({
          id_shag: step.id_shag, nom_shag: step.nom_shag,
          nazvanie: step.nazvanie_operatsii,
          prev_nom_shag: prevStep.nom_shag,
          prev_nazvanie: prevStep.nazvanie_operatsii
        });
      }
      if (delivered > 0) {
        uKontr -= delivered;  // ФАКТ: доставлено на ПТО
        naPto += delivered;
      }
      // ГОТОВО: от контрагента уходят ВСЕ доставленные, на ПТО возвращаются
      // готовые (завершённые шагом) партии
      readyKontr -= Math.min(readyKontr, delivered);
      readyPto += ready;
      if (!blockedStep && reserved - delivered > 0) {
        blockedStep = step;
      }
      moved = moved || delivered > 0 || ready > 0;
    }
  }
  // [ПОСТАВКА 034] первый доступный шаг — в currentStep/available для
  // обратной совместимости (сообщения проверок, клиенты прошлых поставок)
  if (availableSteps.length > 0) {
    const first = availableSteps[0];
    return { naPto, uKontr, readyPto, readyKontr, ...brakInfo(), ...reworkInfo(), availableSteps, stepPools, skippedSteps, currentStep: first, available: first.available, blockedStep: null, notReadyReason: null };
  }
  // [ПОСТАВКА 043] v13 доработка восстановлена: маршрут завершён/не даёт
  // доступного, но брак на ПТО ждёт отправки контрагенту — отдаём последний
  // Исходящая шаг как currentStep (GET_AVAILABLE/checkStepReady предложат
  // доработку отдельной строкой)
  if (reworkStep && reworkAvailable > 0) {
    return { naPto, uKontr, readyPto, readyKontr, ...brakInfo(), ...reworkInfo(), availableSteps, stepPools, skippedSteps, currentStep: reworkStep, available: 0, blockedStep, notReadyReason };
  }
  return { naPto, uKontr, readyPto, readyKontr, ...brakInfo(), ...reworkInfo(), availableSteps, stepPools, skippedSteps, currentStep: null, blockedStep, notReadyReason };
}

// Планировать можно только активный шаг позиции и в пределах физически
// доступного количества (работает для обоих направлений).
// Позиции без КП (подрядчика) не планируются вовсе.
// [ПОСТАВКА 044] СМЫСЛ ТАБЛИЦЫ ДОСТУПНЫХ ПОЗИЦИЙ (модель заказчика):
// фирма к нам всегда пересылает УСЛОВНО ГОДНЫЕ детали — брак выявляет
// ОТК на ПТО уже после приёмки, и партия с выявленным браком СТАНОВИТСЯ
// ИСХОДЯЩЕЙ. Поэтому лимиты РАЗДЕЛЬНЫЕ и НЕ ПЕРЕСЕКАЮТСЯ:
//   - kolvo_no_br (годные)   <= пул ГОДНЫХ запрошенного шага (availStep);
//   - kolvo_yes_br (брак)    <= брак на ПТО, доступный на отправку
//                               контрагенту (reworkAvailable), и ТОЛЬКО
//                               на последнем Исходящая шаге (reworkStep):
//                               с ПТО можно отправить и годные, и брак.
// В [ПОСТАВКА 033-043] лимит был суммарным (годные + брак <= годной пул +
// rework пул): заявка могла израсходовать браковый пул под годные
// (например 2 годных при пустом пуле годных, но браке 2 — проходило).
async function checkStepReady(db, idPlana, idShag, requestedQtyNoBr, requestedQtyYesBr) {
  const planRow = await db.get('SELECT plan_god_kolvo, id_kp, is_no_kp_plan FROM plan WHERE id = ?', [idPlana]);
  if (!planRow) {
    return 'Позиция плана не найдена';
  }
  if (!planRow.id_kp || planRow.is_no_kp_plan === 1) {
    return 'Позиция плана не имеет КП (подрядчика) — перевозка не планируется';
  }
  const flow = await computePositionFlow(db, idPlana, planRow.plan_god_kolvo);
  // [ПОСТАВКА 034] ПАРАЛЛЕЛЬНЫЕ ШАГИ: заявка допустима на ЛЮБОМ из
  // одновременно доступных шагов позиции (flow.availableSteps), а не
  // только на «активном»; [ПОСТАВКА 033] ДОРАБОТКА БРАКА: брак
  // контрагенту на доработку отправляется на последнем Исходящая шаге
  // (flow.reworkStep)
  const availStep = (flow.availableSteps || []).find(s => s.id_shag === idShag);
  const onRework = flow.reworkStep && flow.reworkStep.id_shag === idShag;
  if (!availStep && !onRework) {
    // ✅ [ПОСТАВКА 220] шаг отсечён преемственностью этапов (пул есть, но
    // предыдущий шаг маршрута не исполнен) — точная причина вместо общей
    const skipped = (flow.skippedSteps || []).find(s => s.id_shag === idShag);
    if (skipped) {
      return `Шаг №${skipped.nom_shag} (${skipped.nazvanie}) недоступен: предыдущий шаг №${skipped.prev_nom_shag} (${skipped.prev_nazvanie}) маршрута не исполнен — этапы выполняются по порядку, без перескоков`;
    }
    if (flow.notReadyReason) return flow.notReadyReason;
    if (flow.blockedStep) {
      return `Шаг №${flow.blockedStep.nom_shag} (${flow.blockedStep.nazvanie_operatsii}) полностью запланирован, но не закрыт фактом доставки (нет выполненных рейсов) — доступно 0 шт.`;
    }
    if (flow.currentStep) {
      return `Шаг не готов к перемещению: активный шаг позиции — №${flow.currentStep.nom_shag} (${flow.currentStep.nazvanie_operatsii}), доступно ${flow.available} шт.`;
    }
    return 'Нет шага, готового к перемещению: проверьте маршрут позиции и выполненные рейсы';
  }
  // [ПОСТАВКА 044] раздельные пулы: «Доступно» — годное количество шага,
  // «Брак» — брак на ПТО, доступный к отправке (в «Доступно» не входит).
  // ✅ [ПОСТАВКА 058] лимит брака — по ПАРТИЙНОМУ браку на ПТО (brakNaPto,
  // брак в доставленных Входящих партиях) минус брак, уже размещённый
  // партиями заявок этого шага в рейсах (reworkLoaded). Резервы заявок
  // (reworkPlanned) больше не вычитаются — резерв заявки закрывается её
  // собственной партией при загрузке в рейс (двойной вычет отклонял
  // корректную заявку: «Нельзя запланировать N шт. брака — доступно 0»).
  // Если партийного брака нет (brakNaPto = 0) — заявленный в заявке брак
  // заготовок, выявленный ОТК на ПТО до перевозок (в партиях не отражён),
  // не ограничивается.
  const goodLimit = (availStep ? (availStep.available || 0) : 0);
  let brakLimit = 0;
  if (onRework) {
    if ((flow.brakNaPto || 0) > 0) {
      const rlRow = await db.get(`
        SELECT COALESCE(SUM(gp.kolvo_yes_br), 0) as br
        FROM gryz_poz gp
        JOIN plan_perevozok pp ON pp.id = gp.id_plana
        WHERE pp.id_plana = ? AND pp.id_shag = ?
      `, [idPlana, idShag]);
      brakLimit = Math.max((flow.brakNaPto || 0) - (parseFloat(rlRow?.br) || 0), 0);
    } else {
      brakLimit = Infinity;
    }
  }
  if (requestedQtyNoBr > goodLimit) {
    if (flow.notReadyReason && !availStep) return flow.notReadyReason;
    if (flow.blockedStep && !availStep) {
      return `Шаг №${flow.blockedStep.nom_shag} (${flow.blockedStep.nazvanie_operatsii}) полностью запланирован, но не закрыт фактом доставки (нет выполненных рейсов) — доступно 0 шт.`;
    }
    return `Нельзя запланировать ${requestedQtyNoBr} шт. годных: доступно только ${goodLimit} шт.`;
  }
  if (requestedQtyYesBr > 0 && !onRework) {
    return `Брак на доработку отправляется на последнем Исходящая шаге — №${flow.reworkStep.nom_shag} (${flow.reworkStep.nazvanie_operatsii})`;
  }
  // ✅ [ПОСТАВКА 058] при отказе по браку — ПРЯМОЙ текст лимита: подмена
  // notReadyReason («Партии доставлены, но шаг завершён не полностью…»)
  // описывала ГОДНЫЕ партии и сбивала с толку при перепланировании брака
  if (requestedQtyYesBr > brakLimit) {
    return `Нельзя запланировать ${requestedQtyYesBr} шт. брака: доступно к отправке только ${brakLimit} шт. (брак на ПТО, не запланированный на доработку)`;
  }
  return null;
}

// id_brak без FK (циклическая зависимость с braki) — валидация в роутах (требование схемы)
async function checkBrakExists(db, idBrak) {
  if (!idBrak) return null;
  const brak = await db.get('SELECT id_braka FROM braki WHERE id_braka = ?', [idBrak]);
  return brak ? null : `Брак ${idBrak} не найден`;
}

module.exports = (db, wsManager) => ({
  // ===== ПОЛУЧИТЬ ПЛАН ПЕРЕВОЗОК (с JOIN) =====
  async GET(req, res, url) {
    try {
      const direction = url.searchParams.get('direction');
      let query = `
        SELECT
          pp.*,
          sm.nom_shag,
          o.nomer_chertezha,
          o.naimenovanie as osn_naimenovanie,
          p.plan_god_kolvo,
          tp.nazvanie_operatsii as tip_perevozki_name,
          tp.napravlenie,
          tp.uchet_v_ostatke,
          d.nom_dogovor,
          f.naimenovanie as firma_name -- ✅ T95: фирма из КП (как в «доступных позициях»)
        FROM plan_perevozok pp
        LEFT JOIN plan p ON pp.id_plana = p.id
        LEFT JOIN osnastka o ON p.id_osnastka = o.id
        LEFT JOIN shagi_marshruta sm ON pp.id_shag = sm.id_shag
        LEFT JOIN transport_types tp ON sm.id_tipa_perevozki = tp.id_tipa
        LEFT JOIN kp k ON p.id_kp = k.id
        LEFT JOIN dogovor d ON k.id_dogovor = d.id_dogovor
        LEFT JOIN firmy f ON k.id_firma = f.id_firmy -- ✅ T95: фирма для колонки «Фирма»
      `;
      // ✅ T50: заявки, по которым уже созданы грузовые позиции (партии в
      // рейсах gryz_poz), на странице «План перевозок» НЕ показываются.
      // Количество таких заявок зафиксировано партиями (копия на момент
      // загрузки), а остаток перевозки считается как «заявка минус
      // загруженное» — правка количества заявки делала уже отвезённое
      // количество «доступным» для повторного включения. Заявка снова
      // становится видимой и редактируемой после удаления её партий из рейса
      // (вкладка «Грузовые места» Редактора транспортных операций).
      query += ` WHERE NOT EXISTS (SELECT 1 FROM gryz_poz gp WHERE gp.id_plana = pp.id)`;
      if (direction) {
        query += ` AND tp.napravlenie = ?`;
        const rows = await db.all(query, [direction]);
        send(res, 200, rows);
      } else {
        const rows = await db.all(query);
        send(res, 200, rows);
      }
    } catch (e) {
      console.error('[planPerevozokRoutes.GET]', e);
      send(res, 500, { error: e.message });
    }
  },

  // ===== ПОЛУЧИТЬ ДОСТУПНЫЕ ПОЗИЦИИ ДЛЯ ДОБАВЛЕНИЯ =====
  async GET_AVAILABLE(req, res, url) {
    try {
      const direction = url.searchParams.get('direction');
      if (!direction) {
        return send(res, 400, { error: 'direction обязателен' });
      }
      
      // ✅ ТОЛЬКО позиции плана, у которых есть КП (выбран подрядчик):
      // позиции-остатки без КП (is_no_kp_plan = 1) возить некому — не предлагаем.
      // ✅ ИСПРАВЛЕНО: позиции плана создаются БЕЗ КП с id_kp = '' (пустая
      // строка, планRoutes.POST: d.id_kp || ''), а не с NULL. Проверка
      // `id_kp IS NOT NULL` такие позиции ПРОПУСКАЛА — они попадали в список,
      // но при добавлении отклонялись checkStepReady («не имеет КП»).
      // Исключаем и NULL, и пустую/пробельную строку; is_no_kp_plan через
      // COALESCE — старые строки до появления колонки имеют NULL.
      const plans = await db.all(`
        SELECT
          p.id as plan_id,
          p.plan_god_kolvo,
          o.nomer_chertezha,
          o.naimenovanie as osn_naimenovanie,
          f.naimenovanie as firma_name,
          d.nom_dogovor
        FROM plan p
        LEFT JOIN osnastka o ON p.id_osnastka = o.id
        LEFT JOIN kp k ON p.id_kp = k.id
        LEFT JOIN firmy f ON k.id_firma = f.id_firmy
        LEFT JOIN dogovor d ON k.id_dogovor = d.id_dogovor
        WHERE p.plan_god_kolvo > 0
          AND TRIM(COALESCE(p.id_kp, '')) != ''
          AND COALESCE(p.is_no_kp_plan, 0) = 0
      `);

      const available = [];

      for (const plan of plans) {
        // ✅ Вычисляем физическое состояние позиции: сколько на ПТО, сколько
        // у контрагента и какие шаги готовы к перемещению (computePositionFlow)
        const flow = await computePositionFlow(db, plan.plan_id, plan.plan_god_kolvo);

        // [ПОСТАВКА 034] ПАРАЛЛЕЛЬНЫЕ ШАГИ: у позиции может быть несколько
        // одновременно доступных шагов (партии ходят с ПТО на фирму и
        // обратно независимо) — строка «доступных позиций» формируется
        // для КАЖДОГО шага запрошенного направления; количество не
        // задваивается — каждый шаг предлагает только свой пул.
        const dirSteps = (flow.availableSteps || [])
          .filter(s => s.napravlenie === direction);

        if (dirSteps.length === 0) {
          // [ПОСТАВКА 033] ДОРАБОТКА БРАКА (сохранено): обычных доступных
          // шагов нет, но на ПТО есть брак — отправка на доработку
          // показывается на ПОСЛЕДНЕМ Исходящая шаге отдельной строкой.
          // [ПОСТАВКА 043] брак на ПТО доступен на отправку контрагенту,
          // КОГДА ЕСТЬ brakNaPto — независимо от currentStep (в [ПОСТАВКА
          // 033] строка требовала currentStep = reworkStep: тогда Входящие
          // шаги не давали доступного; с компенсацией [ПОСТАВКА 042/043]
          // Входящий шаг может быть доступен одновременно с браком на ПТО,
          // и условие скрывало доработку — брак «терялся» из Исходящей).
          // Показываем, если обычных Исходящих шагов с доступным нет
          // (не задваиваем пул) и брак на ПТО не весь запланирован.
          // [ПОСТАВКА 044] СМЫСЛ КОЛОНОК: «Доступно» = ГОДНОЕ количество
          // (годных на отправку нет — 0), «Брак, шт» = брак, который
          // МОЖНО ОТПРАВИТЬ контрагенту (reworkAvailable). Суффикс
          // «— доработка брака» в типе перевозки больше не нужен:
          // брак виден в своей колонке, тип шага не искажается.
          const isReworkRow = flow.reworkStep
            && (flow.reworkAvailable || 0) > 0;
          if (!isReworkRow || direction !== 'Исходящая') continue;   // доработка — только Исходящая
          available.push({
            plan_id: plan.plan_id,
            id_shag: flow.reworkStep.id_shag,
            nom_shag: flow.reworkStep.nom_shag,
            id_tipa_perevozki: flow.reworkStep.id_tipa,
            nomer_chertezha: plan.nomer_chertezha,
            osn_naimenovanie: plan.osn_naimenovanie,
            firma_name: plan.firma_name || '',
            tip_perevozki: flow.reworkStep.nazvanie_operatsii,
            available_qty: 0,
            rework_qty: flow.reworkAvailable,          // часть строки, едущая браком
            na_pto: flow.naPto,
            u_kontragenta: flow.uKontr,
            ready_pto: flow.readyPto,
            ready_kontragenta: flow.readyKontr,
            nom_dogovor: plan.nom_dogovor || '',
            brak_sht: flow.reworkAvailable || 0,
            brak_na_pto: flow.brakNaPto || 0,
            brak_u_kontragenta: flow.brakUKontr || 0,
            brak_v_puti: flow.brakVputi || 0
          });
          continue;
        }

        for (const st of dirSteps) {
          // [ПОСТАВКА 044] СМЫСЛ ТАБЛИЦЫ ДОСТУПНЫХ ПОЗИЦИЙ (модель
          // заказчика): ВХОДЯЩАЯ — фирма всегда пересылает УСЛОВНО ГОДНЫЕ
          // детали (брак выявляет ОТК на ПТО после приёмки), поэтому во
          // Входящих строках НЕТ колонки/полей брака; Исходящая после ОТК
          // с выявленным браком показывает «Доступно» = годное количество
          // и «Брак, шт» = брак на ПТО, который можно отправить контрагенту
          // на устранение (на последнем Исходящая шаге, в «Доступно»
          // не входит).
          const isReworkStep = flow.reworkStep && flow.reworkStep.id_shag === st.id_shag;
          const row = {
            plan_id: plan.plan_id,
            id_shag: st.id_shag,
            nom_shag: st.nom_shag,
            id_tipa_perevozki: st.id_tipa,   // для клиентского фильтра по типу
            nomer_chertezha: plan.nomer_chertezha,
            osn_naimenovanie: plan.osn_naimenovanie,
            firma_name: plan.firma_name || '',
            tip_perevozki: st.nazvanie_operatsii,
            available_qty: st.available,
            na_pto: flow.naPto,              // сейчас физически на ПТО
            u_kontragenta: flow.uKontr,      // сейчас физически у контрагента
            ready_pto: flow.readyPto,        // ГОТОВО к отправке с ПТО (data_yes_zagot / fakt)
            ready_kontragenta: flow.readyKontr, // ГОТОВО к отправке от контрагента (fakt)
            nom_dogovor: plan.nom_dogovor || ''
          };
          if (st.napravlenie === 'Исходящая') {
            // Брак, который МОЖНО ОТПРАВИТЬ контрагенту (на ПТО, не
            // запланированный на доработку) — колонка «Брак, шт»;
            // отправляется на последнем Исходящая шаге (reworkStep)
            row.rework_qty = isReworkStep ? (flow.reworkAvailable || 0) : 0;
            row.brak_sht = isReworkStep ? (flow.reworkAvailable || 0) : 0;
            row.brak_na_pto = flow.brakNaPto || 0;
            row.brak_u_kontragenta = flow.brakUKontr || 0;
            row.brak_v_puti = flow.brakVputi || 0;
          }
          available.push(row);
        }
      }
      
      send(res, 200, available);
    } catch (e) {
      console.error('[planPerevozokRoutes.GET_AVAILABLE]', e);
      send(res, 500, { error: e.message });
    }
  },

  // ===== ДОБАВИТЬ ПЛАН ПЕРЕВОЗКИ (с проверкой для входящих) =====
  async POST(req, res) {
    const d = await parseBody(req);
    if (!d.id_plana || !d.id_shag || !d.plan_data) {
      return send(res, 400, { error: 'Заполните обязательные поля' });
    }

    // НОВАЯ СХЕМА: поля id_tipa_perevozki в plan_perevozok больше нет —
    // тип перевозки определяется шагом маршрута (shagi_marshruta.id_tipa_perevozki)
    const shag = await getShagWithType(db, d.id_shag);
    if (!shag) {
      return send(res, 400, { error: 'Шаг маршрута не найден' });
    }
    if (shag.id_det !== d.id_plana) {
      return send(res, 400, { error: 'Шаг маршрута принадлежит другой позиции плана' });
    }

    // НОВАЯ СХЕМА: id_brak без FK (циклическая зависимость с braki) — валидация здесь
    const errBrak = await checkBrakExists(db, d.id_brak);
    if (errBrak) {
      return send(res, 400, { error: errBrak });
    }

    // ✅ БИЗНЕС-ЛОГИКА: планировать можно только шаг, готовый к перемещению,
    // и в пределах физически доступного количества (оба направления).
    // [ПОСТАВКА 044] лимиты раздельные: годные — пул шага, брак — брак
    // на ПТО, доступный на отправку (последний Исходящая шаг)
    const errFlow = await checkStepReady(
      db, d.id_plana, d.id_shag,
      parseFloat(d.kolvo_no_br) || 0,
      parseFloat(d.kolvo_yes_br) || 0
    );
    if (errFlow) {
      return send(res, 400, { error: errFlow });
    }
    
    const id = generateId('PP');
    try {
      await db.run(
        `INSERT INTO plan_perevozok
        (id, id_plana, id_brak, plan_data, id_shag, kolvo_no_br, kolvo_yes_br, statys, dog_osnov)
        VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          id,
          d.id_plana,
          d.id_brak || null,
          d.plan_data,
          d.id_shag,
          parseFloat(d.kolvo_no_br) || 0,
          parseFloat(d.kolvo_yes_br) || 0,
          d.statys || '',
          d.dog_osnov || ''
        ]
      );
      wsManager.notifyDataChange('plan_perevozok', 'add', id);
      send(res, 201, { id });
    } catch (e) {
      console.error('[planPerevozokRoutes.POST]', e);
      send(res, 400, { error: e.message });
    }
  },

  // ===== ГРУППОВОЕ ДОБАВЛЕНИЕ (с проверкой для входящих) =====
  async POST_BULK(req, res) {
    const d = await parseBody(req);
    if (!d.items || !Array.isArray(d.items) || d.items.length === 0) {
      return send(res, 400, { error: 'Список позиций пуст' });
    }
    
    // НОВАЯ СХЕМА: каждая позиция — шаг существует, принадлежит позиции плана,
    // тип определяется шагом; для входящих — проверка доступности;
    // id_brak валидируем (FK нет)
    for (const item of d.items) {
      if (!item.id_plana || !item.id_shag || !item.plan_data) {
        return send(res, 400, { error: 'Каждая позиция требует id_plana, id_shag и plan_data' });
      }

      const shag = await getShagWithType(db, item.id_shag);
      if (!shag) {
        return send(res, 400, { error: `Шаг маршрута ${item.id_shag} не найден` });
      }
      if (shag.id_det !== item.id_plana) {
        return send(res, 400, { error: `Шаг ${item.id_shag} принадлежит другой позиции плана` });
      }

      const errBrak = await checkBrakExists(db, item.id_brak);
      if (errBrak) {
        return send(res, 400, { error: errBrak });
      }

      // [ПОСТАВКА 044] лимиты раздельные: годные — пул шага, брак — брак
      // на ПТО, доступный на отправку (последний Исходящая шаг)
      const errFlow = await checkStepReady(
        db, item.id_plana, item.id_shag,
        parseFloat(item.kolvo_no_br) || 0,
        parseFloat(item.kolvo_yes_br) || 0
      );
      if (errFlow) {
        return send(res, 400, { error: `Позиция ${item.id_plana}: ${errFlow}` });
      }
    }
    
    const addedIds = [];
    try {
      for (const item of d.items) {
        const id = generateId('PP');
        await db.run(
          `INSERT INTO plan_perevozok
          (id, id_plana, id_brak, plan_data, id_shag, kolvo_no_br, kolvo_yes_br, statys, dog_osnov)
          VALUES (?,?,?,?,?,?,?,?,?)`,
          [
            id,
            item.id_plana,
            item.id_brak || null,
            item.plan_data,
            item.id_shag,
            parseFloat(item.kolvo_no_br) || 0,
            parseFloat(item.kolvo_yes_br) || 0,
            item.statys || '',
            item.dog_osnov || ''
          ]
        );
        addedIds.push(id);
      }
      wsManager.notifyDataChange('plan_perevozok', 'bulk_add', addedIds.join(','));
      send(res, 201, { ids: addedIds, count: addedIds.length });
    } catch (e) {
      console.error('[planPerevozokRoutes.POST_BULK]', e);
      send(res, 400, { error: e.message });
    }
  },

  // ===== ОБНОВИТЬ ПЛАН ПЕРЕВОЗКИ =====
  async PUT(req, res) {
    const id = req.url.split('/')[3];
    if (!id) return send(res, 400, { error: 'ID не указан' });
    const d = await parseBody(req);

    // НОВАЯ СХЕМА: тип перевозки хранится в шаге маршрута, а не в записи плана.
    // Проверяем шаг и его принадлежность позиции плана (если обе ссылки заданы).
    const shag = d.id_shag ? await getShagWithType(db, d.id_shag) : null;
    if (d.id_shag && !shag) {
      return send(res, 400, { error: 'Шаг маршрута не найден' });
    }
    if (shag && d.id_plana && shag.id_det !== d.id_plana) {
      return send(res, 400, { error: 'Шаг маршрута принадлежит другой позиции плана' });
    }

    // НОВАЯ СХЕМА: id_brak без FK — валидация здесь
    const errBrak = await checkBrakExists(db, d.id_brak);
    if (errBrak) {
      return send(res, 400, { error: errBrak });
    }

    // ✅ T50: заявка с грузовыми позициями (партиями в рейсах) защищена от
    // изменения количества и перепривязки (позиция плана/шаг маршрута):
    // у партий gryz_poz — своя копия количества на момент загрузки, фактическое
    // движение и остатки считаются по партиям, поэтому правка заявки делала бы
    // уже отвезённое количество «доступным» повторно. Разрешено менять только
    // план-дату, статус, дог. основание и брак. Чтобы править количество/шаг —
    // удалите партии заявки из рейса (вкладка «Грузовые места»).
    const usedPoz = await db.get('SELECT COUNT(*) as cnt FROM gryz_poz WHERE id_plana = ?', [id]);
    if (usedPoz && usedPoz.cnt > 0) {
      const cur = await db.get('SELECT id_plana, id_shag, kolvo_no_br, kolvo_yes_br FROM plan_perevozok WHERE id = ?', [id]);
      if (!cur) return send(res, 404, { error: 'Заявка не найдена' });
      const qtyDiff = (a, b) => Math.abs((parseFloat(a) || 0) - (parseFloat(b) || 0)) > 1e-9;
      const qtyChanged = qtyDiff(d.kolvo_no_br, cur.kolvo_no_br) || qtyDiff(d.kolvo_yes_br, cur.kolvo_yes_br);
      const refChanged = (d.id_plana != null && d.id_plana !== cur.id_plana) ||
                         (d.id_shag != null && d.id_shag !== cur.id_shag);
      if (qtyChanged || refChanged) {
        return send(res, 409, {
          error: `Нельзя изменить: по заявке уже создано ${usedPoz.cnt} грузовых позиций (партий) в рейсах — количество и шаг зафиксированы партиями. Сначала удалите их из рейса (вкладка «Грузовые места» Редактора транспортных операций).`
        });
      }
    }

    try {
      await db.run(
        `UPDATE plan_perevozok SET
        id_plana=?, id_brak=?, plan_data=?, id_shag=?,
        kolvo_no_br=?, kolvo_yes_br=?, statys=?, dog_osnov=?
        WHERE id=?`,
        [
          d.id_plana,
          d.id_brak || null,
          d.plan_data,
          d.id_shag,
          parseFloat(d.kolvo_no_br) || 0,
          parseFloat(d.kolvo_yes_br) || 0,
          d.statys || '',
          d.dog_osnov || '',
          id
        ]
      );
      wsManager.notifyDataChange('plan_perevozok', 'update', id);
      send(res, 200, { ok: true });
    } catch (e) {
      console.error('[planPerevozokRoutes.PUT]', e);
      send(res, 400, { error: e.message });
    }
  },

  // ===== УДАЛИТЬ ПЛАН ПЕРЕВОЗКИ =====
  async DELETE(req, res) {
    const id = req.url.split('/')[3];
    if (!id) return send(res, 400, { error: 'ID не указан' });

    // НОВАЯ СХЕМА: на заявку ссылаются партии gryz_poz (id_plana -> plan_perevozok),
    // а на партии — факт операций fakt_marshruta. FK без CASCADE, поэтому
    // запрещаем удаление заявки, по которой уже разложены партии по рейсам.
    const used = await db.get('SELECT COUNT(*) as cnt FROM gryz_poz WHERE id_plana = ?', [id]);
    if (used && used.cnt > 0) {
      return send(res, 409, {
        error: `Нельзя удалить: по заявке уже создано ${used.cnt} грузовых позиций (партий) в рейсах. Сначала удалите их.`
      });
    }

    try {
      await db.run('DELETE FROM plan_perevozok WHERE id=?', [id]);
      wsManager.notifyDataChange('plan_perevozok', 'delete', id);
      send(res, 200, { ok: true });
    } catch (e) {
      console.error('[planPerevozokRoutes.DELETE]', e);
      send(res, 400, { error: e.message });
    }
  }
});