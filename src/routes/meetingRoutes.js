// ============================================================
// src/routes/meetingRoutes.js
// API: ПРОТОКОЛ СОВЕЩАНИЙ (страница protokol-soveshchaniy.html)
// Интерфейс цеха/ОТК на стороне получателя: ведение плановых и
// фактических дат операций шага по каждой партии (fakt_marshruta),
// подтверждение факта завершения = продвижение партии по маршруту.
// Совещание ведётся с конкретной фирмой (режим «Фирма») либо
// с собственным производством (режим «ПТО»).
// ============================================================
// МОДЕЛЬ ГОТОВНОСТИ (синхронно с computePositionFlow v6 в
// planPerevozokRoutes.js / transportOperRoutes.js):
// партия привязана к рейсу шага k (gryz_poz -> plan_perevozok.id_shag);
// операции шага k выполняются на стороне ПРИБЫТИЯ (exec_shag шага);
// их завершение по факту открывает шаг k+1:
//   ГОТОВА к отправке = рейс доставлен И (шаг без операций ИЛИ
//   у партии нет строк факта [легаси] ИЛИ дата факта ПОСЛЕДНЕЙ
//   операции шага заполнена И выполненное количество последней
//   операции >= количества партии [v4; NULL = полное количество]).
// ПОСЛЕДНЯЯ операция шага = последняя по порядку добавления
// (operatsii_marshruta.rowid) — та же семантика, что в v6.
// ============================================================
// ДОБАВЛЕНИЕ ОПЕРАЦИЙ В НАЧАТЫЙ ШАГ (только с этой страницы):
// перед вставкой проверяется целостность — если для ХОТЯ БЫ ОДНОЙ
// партии этой позиции на этом шаге факт уже завершён (дата факта
// последней операции заполнена), добавление БЛОКИРУЕТСЯ (409):
// новая операция становится «последней» (rowid) и сделала бы
// завершённые партии «не готовыми к отправке» задним числом.
// Если завершённых партий нет — операция добавляется в конец шага,
// а всем активным партиям шага (у кого уже есть строки факта)
// создаются строки факта по новой операции (статус 'ожидание').
// Легаси-партии без строк факта не трогаются — их готовность
// по-прежнему определяется фактом доставки (v6-правило fakt_cnt=0).
// ============================================================

// ============================================================
// v2 (частичное выполнение): fakt_marshruta.kolvo_vypolneno — сколько шт.
// ИЗ ПАРТИИ сделано по операции (накопительно, правится на совещаниях).
// v3 (пул по последней операции): готовое к отправке количество партии
//   по шагу = ВЫПОЛНЕННОЕ КОЛИЧЕСТВО ПОСЛЕДНЕЙ операции шага (по rowid;
//   NULL/легаси = полное количество партии) при готовности isReady v6 —
//   только оно попадает в доступные перевозки (computePositionFlow v8 в
//   planPerevozokRoutes/transportOperRoutes); количества промежуточных
//   операций пул не ограничивают.
// v4 (ГОТОВНОСТЬ ПО КОЛИЧЕСТВУ): закрытый факт ПОСЛЕДНЕЙ операции готовит
//   партию к отправке только при выполненном количестве последней операции
//   >= количества партии (kolvo_vypolneno; NULL = полное количество —
//   совместимость со старыми данными). Частично выполненная партия
//   (например, 50 из 100) остаётся «В работе», пока не доделана.
//   Синхронно: batchStatus/batchReadiness здесь, isReady в
//   computePositionFlow (план v9 / транспорт v11), счётчик «в работе»
//   GET_FIRMS, guard COMPLETED_BATCHES («завершён» = факт + полный объём).
// PUT_FAKT: факт-даты не больше текущей даты; если количество шага уже
// включено в план перевозок (заявки на следующие шаги позиции) — запрещено
// уменьшать выполненное количество и снимать дату факта (409).
// ============================================================
// ============================================================
// v12 (ДРОБЛЕНИЕ ПАРТИИ): выполненное количество последней операции
//   шага (частичное, например 40 из 80) уже готово к отправке, пока
//   партия «В работе»: done_qty = min(kolvo_vypolneno, объём партии)
//   и в карточке партии, и в пуле доступных перевозок
//   (computePositionFlow v12 в planPerevozokRoutes/transportOperRoutes).
//   Статус «Готова к отправке» по-прежнему требует полного объёма
//   и закрытого факта последней операции.
// ============================================================
// [ПОСТАВКА 033] ЛОГИКА «У ИСПОЛНИТЕЛЯ» (GET_POSITIONS mode=firm):
//   партия шага исполнителя показывается, пока её объём не вернулся на
//   ПТО целиком БЕЗ брака; в вернувшемся объёме виден брак, найденный
//   ОТК (колонки «У исполнителя» и «Брак, шт» на странице).
// ============================================================
// ============================================================
// [ПОСТАВКА 041] СВЕЖАЯ ГОТОВНОСТЬ: ПЕРЕВЕЗЁННОЕ И БРАК (компенсация).
// Три ошибки старой логики:
//   1) PUT_FAKT запрещал уменьшать «Выполнено, шт.» при любом включении
//      шага в план перевозок (заявки на следующие шаги), хотя блокировать
//      нужно только объём, УЖЕ ПЕРЕВЕЗЁННЫЙ по транспортным операциям.
//      Теперь уменьшать/снимать факт можно, пока готовый объём не станет
//      меньше перевезённого (transportedSpread: объём доставленных партий
//      СЛЕДУЮЩИХ шагов позиции, разложенный на партии шага по порядку
//      создания — та же раскладка, что у «у исполнителя» [ПОСТАВКА 033]).
//   2) Статус «Готова к отправке» писался и когда вся работа партии уже
//      перевезена. Теперь «Готова к отправке» = ЕСТЬ ЧТО ОТПРАВИТЬ:
//      избыток готового над перевезённым > 0. Всё перевезено без брака —
//      статус «Отправлена»; перевезено, но в объёме брак — «В работе»
//      (работа продолжается: компенсация).
//   3) БРАК. Требуемый объём работы партии = ПЛАН + БРАК (need_qty:
//      кол-во партии + весь брак в её объёме — собственный kolvo_yes_br
//      и брак ОТК в вернувшемся объёме): фирма обязана компенсировать
//      свой брак. Лимит «Выполнено, шт.» поднят до need_qty, статус
//      требует выполнения need_qty, «Готово к отправке» = выполненное
//      (в пределах need_qty) минус перевезённое. Карточка показывает
//      годные/брак по объёму партии (годные = qty − брак), а не застывшие
//      kolvo_no_br/kolvo_yes_br.
// ============================================================
// ============================================================
// [ПОСТАВКА 045] СЕМАНТИКА КОЛОНКИ «У ИСПОЛНИТЕЛЯ» (согласована с
//   заказчиком) — для ОБОИХ направлений (шаги «Контрагент» и «ПТО»):
//   сколько шт. партии ФИЗИЧЕСКИ у исполнителя — изготовлено, но ещё не
//   отгружено обратно (для фирмы — на ПТО, для ПТО — на следующий шаг),
//   включая компенсацию забракованного; брак, возвращённый исполнителю
//   на доработку, показан ОТДЕЛЬНОЙ строкой брак-партии. Формула:
//   весь объём партии (пока учёт количеств не ведётся) либо выполненное
//   в пределах need_qty (план + брак [041]) минус отгруженное обратно.
//   В [033] считалось qty − returned — компенсация терялась («у
//   исполнителя 0» при выполненном 4, вернувшемся 2). «Брак, шт» =
//   max(заявленный kolvo_yes_br, зарегистрированный ОТК braki.id_gp =
//   партия) + брак в вернувшемся/уехавшем объёме — без задвоения.
// ==== [ПОСТАВКА 047] UX протокола совещаний: в выборку партии добавлены
//   nom_zakaz (№ заказа по договору: plan → poz_zakaz_dogovora →
//   zakaz_po_dogovoru) и data_dogovor — для колонки «№ заказа» в таблице
//   «Партии у исполнителя в работе» (колонки «Фирма» и «Рейс» убраны по
//   просьбе заказчика) и строки «№ заказа + дата к договору» в сводке
// ==== [ПОСТАВКА 049] БАГФИКС «У ИСПОЛНИТЕЛЯ» В РЕЖИМЕ ПТО (applyPtoSpread):
//   пока учёт количеств не ведётся, базой колонки был ВЕСЬ объём партии —
//   в режиме ПТО она дублировала «Кол-во» и создавала ложное
//   представление, что на ПТО больше, чем есть на самом деле. Теперь
//   база = «Кол-во» − брак (годный объём: брак в объёме партии годной
//   продукцией не является). Для фирм (applyFirmVisibility) логика НЕ
//   меняется — там брак уже уехал с исполнителя в возвратах и вычитается
//   через них
// ==== ✅ [ПОСТАВКА 066] «БРАК, ШТ» = БРАК ДЛЯ КОМПЕНСАЦИИ (согласовано с
//   заказчиком): колонка показывает брак, выявленный ОТК в отправленной ГП,
//   который фирма компенсирует новой отправкой, ЕСЛИ ПТО не вернул
//   бракованные позиции на доработку. Брак, возвращённый на доработку
//   (kolvo_yes_br заявок доработки и партии-доработки), в брак компенсации
//   НЕ считается: партия-доработка показывает «Брак 0» до новых замеров
//   ОТК, а партия-отправитель исчезает из таблицы (задвоение ГП устранено).
//   См. firmBrakOwn / reworkReserveMap / brakForCompensation ниже.
// ==== ✅ [ПОСТАВКА 067] БРАК «ДОПУСТИТЬ КАК ГОДНОЕ» НЕ КОМПЕНСИРУЕТСЯ
//   (пример заказчика: 02029200280005 / ПКФ Дельфа Сервис, ГП 2000 шт,
//   брак 1 шт, решение технолога dopustit_kak_godnoe, позиция
//   проплачена): брак с актуальным решением «допустить как годное»
//   (активно/исполнено) ИСКЛЮЧЁН из брака компенсации во всех расчётах
//   протокола (brak_reg, раскладка возвратов, «Брак, шт», need_qty,
//   карточка «Компенсация брака») — по тем же правилам, что в «Оплате
//   работ» [030]/[050] и _recountGp [031]. Брак без решения технолога
//   считается браком, пока решение не принято. См. brakKompensSql().
// ============================================================
const { parseBody, send, generateId } = require('../utils');

// ------------------------------------------------------------
// БАЗОВАЯ выборка партии с её шагом, позицией плана и прогрессом факта.
// Шаг партии — шаг её заявки (gryz_poz.id_plana -> plan_perevozok.id_shag).
// Операции шага выполняются на стороне прибытия (exec_shag шага).
// ------------------------------------------------------------
const BATCH_BASE_SQL = `
  SELECT gp.id AS gp_id,
         gp.kolvo_no_br, gp.kolvo_yes_br,
         COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0) AS qty,
         -- [ПОСТАВКА 045] брак, зарегистрированный ОТК в объёме партии
         -- (braki.id_gp = партия; «Брак, шт» = max(заявленный, зарегистр.))
         -- ✅ [ПОСТАВКА 067] брак, признанный технологом годным
         -- (dopustit_kak_godnoe), в браке компенсации не считается
         ${brakKompensSql('b', 'gp.id')} AS brak_reg,
         gp.created_at AS gp_created,
         t.id AS trip_id, t.nomer_reisa, t.pribytie_data, t.otgruzka_data,
         pp.id AS pp_id, pp.id_plana, pp.id_shag,
         sm.nom_shag, sm.exec_shag, sm.comm_shag,
         tp.nazvanie_operatsii, tp.napravlenie,
         p.id AS plan_id, p.plan_god_kolvo, p.data_yes_zagot,
         o.nomer_chertezha, o.naimenovanie AS osn_naimenovanie,
         f.naimenovanie AS firma_name,
         -- [ПОСТАВКА 219] фирма-владелец КП позиции (группировка счётчика
         -- «в работе» селекта протокола по фирмам)
         k.id_firma AS id_firma,
         d.nom_dogovor, d.data_dogovor,
         -- [ПОСТАВКА 047] номер заказа по договору позиции плана
         -- (plan → poz_zakaz_dogovora → zakaz_po_dogovoru; GROUP_CONCAT —
         --  защита от нескольких заказов одной позиции)
         (SELECT GROUP_CONCAT(DISTINCT zd.nomer_zakaza) FROM poz_zakaz_dogovora pzd
           JOIN zakaz_po_dogovoru zd ON zd.id = pzd.id_zakaza_po_dogovoru
           WHERE pzd.id_plana = p.id) AS nom_zakaz,
         (SELECT COUNT(*) FROM operatsii_marshruta om
           WHERE om.id_shag = pp.id_shag) AS ops_total,
         (SELECT COUNT(*) FROM fakt_marshruta fm
           JOIN operatsii_marshruta om2 ON om2.id_oper = fm.id_oper
           WHERE fm.id_gryz_poz = gp.id AND om2.id_shag = pp.id_shag) AS fakt_cnt,
         (SELECT COUNT(*) FROM fakt_marshruta fmc
           JOIN operatsii_marshruta omc ON omc.id_oper = fmc.id_oper
           WHERE fmc.id_gryz_poz = gp.id AND omc.id_shag = pp.id_shag
             AND fmc.data_fakt_end IS NOT NULL
             AND TRIM(fmc.data_fakt_end) != '') AS closed_cnt,
         (CASE WHEN (SELECT COUNT(*) FROM operatsii_marshruta om
                      WHERE om.id_shag = pp.id_shag) = 0
                 OR (SELECT COUNT(*) FROM fakt_marshruta fm
                      JOIN operatsii_marshruta om2 ON om2.id_oper = fm.id_oper
                      WHERE fm.id_gryz_poz = gp.id AND om2.id_shag = pp.id_shag) = 0
                 OR (COALESCE(TRIM((SELECT fm3.data_fakt_end FROM operatsii_marshruta om3
                       LEFT JOIN fakt_marshruta fm3
                         ON fm3.id_oper = om3.id_oper AND fm3.id_gryz_poz = gp.id
                       WHERE om3.id_shag = pp.id_shag
                       ORDER BY om3.rowid DESC LIMIT 1)), '') != ''
                     AND COALESCE((SELECT fm5.kolvo_vypolneno
                         FROM operatsii_marshruta om5
                         LEFT JOIN fakt_marshruta fm5
                           ON fm5.id_oper = om5.id_oper AND fm5.id_gryz_poz = gp.id
                        WHERE om5.id_shag = pp.id_shag
                        ORDER BY om5.rowid DESC LIMIT 1),
                       COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0))
                     >= COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0))
              THEN COALESCE(
                (SELECT fm5.kolvo_vypolneno
                   FROM operatsii_marshruta om5
                   LEFT JOIN fakt_marshruta fm5
                     ON fm5.id_oper = om5.id_oper AND fm5.id_gryz_poz = gp.id
                  WHERE om5.id_shag = pp.id_shag
                  ORDER BY om5.rowid DESC LIMIT 1),
                COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0))
              ELSE COALESCE(MIN(
                (SELECT fm5.kolvo_vypolneno
                   FROM operatsii_marshruta om5
                   LEFT JOIN fakt_marshruta fm5
                     ON fm5.id_oper = om5.id_oper AND fm5.id_gryz_poz = gp.id
                  WHERE om5.id_shag = pp.id_shag
                  ORDER BY om5.rowid DESC LIMIT 1),
                COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0)), 0) END) AS done_qty,
         (SELECT fm5.kolvo_vypolneno
            FROM operatsii_marshruta om5
            LEFT JOIN fakt_marshruta fm5
              ON fm5.id_oper = om5.id_oper AND fm5.id_gryz_poz = gp.id
           WHERE om5.id_shag = pp.id_shag
           ORDER BY om5.rowid DESC LIMIT 1) AS last_done,
         (SELECT fm3.data_fakt_end FROM operatsii_marshruta om3
           LEFT JOIN fakt_marshruta fm3
             ON fm3.id_oper = om3.id_oper AND fm3.id_gryz_poz = gp.id
           WHERE om3.id_shag = pp.id_shag
           ORDER BY om3.rowid DESC LIMIT 1) AS last_op_fakt_end
  FROM gryz_poz gp
  JOIN transport_oper t ON gp.id_transporta = t.id
  JOIN plan_perevozok pp ON gp.id_plana = pp.id
  JOIN shagi_marshruta sm ON pp.id_shag = sm.id_shag
  JOIN transport_types tp ON sm.id_tipa_perevozki = tp.id_tipa
  JOIN plan p ON pp.id_plana = p.id
  JOIN osnastka o ON p.id_osnastka = o.id
  LEFT JOIN kp k ON p.id_kp = k.id
  LEFT JOIN firmy f ON k.id_firma = f.id_firmy
  LEFT JOIN dogovor d ON k.id_dogovor = d.id_dogovor
  WHERE (t.status = 'Выполнена'
          OR (t.pribytie_data IS NOT NULL AND TRIM(t.pribytie_data) != ''))
`;
// ⚠️ BASE не фильтрует исполнителя: GET_POSITIONS добавляет sm.exec_shag = ?,
// GET_BATCH ищет партию без ограничения по режиму (карточка нужна и в «Фирме», и в «ПТО»).

// Партии позиции НА КОНКРЕТНОМ ШАГЕ, у которых уже есть строки факта
// (активное ведение факта) — им создаётся строка факта по новой операции
const ACTIVE_BATCHES_SQL = `
  SELECT DISTINCT gp.id AS gp_id
  FROM gryz_poz gp
  JOIN plan_perevozok pp ON gp.id_plana = pp.id
  WHERE pp.id_plana = ? AND pp.id_shag = ?
    AND EXISTS (SELECT 1 FROM fakt_marshruta fm
                  JOIN operatsii_marshruta om2 ON om2.id_oper = fm.id_oper
                  WHERE fm.id_gryz_poz = gp.id AND om2.id_shag = pp.id_shag)
`;

// ЦЕЛОСТНОСТЬ: партии позиции на шаге, у которых шаг уже завершён
// (v4: дата факта последней операции заполнена И выполненное количество
// довело партию до полного объёма; NULL = полное количество). Доставка не
// проверяется: подтверждённое завершение — уже закрытый шаг, независимо
// от того, вывезена партия или ждёт отправки. Частично выполненная партия
// (50 из 100) завершённой не считается — операции в такой шаг добавить
// можно (её ещё доделывают).
const COMPLETED_BATCHES_SQL = `
  SELECT gp.id AS gp_id, gp.kolvo_no_br, gp.kolvo_yes_br, t.nomer_reisa,
         (SELECT fm3.data_fakt_end FROM operatsii_marshruta om3
           LEFT JOIN fakt_marshruta fm3
             ON fm3.id_oper = om3.id_oper AND fm3.id_gryz_poz = gp.id
           WHERE om3.id_shag = pp.id_shag
           ORDER BY om3.rowid DESC LIMIT 1) AS last_op_fakt_end
  FROM gryz_poz gp
  JOIN plan_perevozok pp ON gp.id_plana = pp.id
  JOIN transport_oper t ON gp.id_transporta = t.id
  WHERE pp.id_plana = ? AND pp.id_shag = ?
    AND EXISTS (SELECT 1 FROM fakt_marshruta fm
                  JOIN operatsii_marshruta om2 ON om2.id_oper = fm.id_oper
                  WHERE fm.id_gryz_poz = gp.id AND om2.id_shag = pp.id_shag)
    AND COALESCE(TRIM((SELECT fm3.data_fakt_end FROM operatsii_marshruta om3
           LEFT JOIN fakt_marshruta fm3
             ON fm3.id_oper = om3.id_oper AND fm3.id_gryz_poz = gp.id
           WHERE om3.id_shag = pp.id_shag
           ORDER BY om3.rowid DESC LIMIT 1)), '') != ''
    AND COALESCE((SELECT fm5.kolvo_vypolneno
           FROM operatsii_marshruta om5
           LEFT JOIN fakt_marshruta fm5
             ON fm5.id_oper = om5.id_oper AND fm5.id_gryz_poz = gp.id
           WHERE om5.id_shag = pp.id_shag
           ORDER BY om5.rowid DESC LIMIT 1),
          COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0))
          >= COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0)
`;

// ------------------------------------------------------------
// [ПОСТАВКА 041] РАСКЛАДКА «ПЕРЕВЕЗЁННОГО» объёма по партиям.
// Перевезено из партии = сколько её шт. уже уехало в партиях СЛЕДУЮЩИХ
// шагов той же позиции плана (ном. шага больше), у которых рейс
// ДОСТАВЛЕН (status = 'Выполнена' либо заполнена дата прибытия).
// Объём доставленных партий следующих шагов расходуется на партии шага
// ПО ПОРЯДКУ СОЗДАНИЯ (gp.created_at) — та же раскладка, что у «у
// исполнителя» [ПОСТАВКА 033] (позиция может ходить ПТО ↔ фирма
// несколько раз; связи «партия → партия следующего шага» в БД нет).
// Брак (braki.zabrakovano_sht) партии-поставщика привязывается к
// партии-потребителю, когда её объём израсходован ЦЕЛИКОМ (частично
// израсходованный объём мог принадлежать другой партии).
// Возвращает Map(gp_id -> { transported, brak_transported }).
// ------------------------------------------------------------
async function transportedSpread(db, planIds) {
  const EPS = 1e-6;
  const res = new Map();
  const ids = [...new Set(planIds.filter(Boolean))];
  if (!ids.length) return res;
  const ph = ids.map(() => '?').join(',');

  // Доставленные партии планов (поставщики перевезённого объёма)
  const delivered = await db.all(`
    SELECT gp.id, pp.id_plana, sm.nom_shag, gp.created_at,
           COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0) AS qty_total,
           -- ✅ [ПОСТАВКА 067] брак для компенсации: минус признанный
           -- технологом годным (dopustit_kak_godnoe)
           ${brakKompensSql('b', 'gp.id')} AS brak
      FROM gryz_poz gp
      JOIN plan_perevozok pp ON pp.id = gp.id_plana
      JOIN shagi_marshruta sm ON sm.id_shag = pp.id_shag
      JOIN transport_oper t ON t.id = gp.id_transporta
     WHERE pp.id_plana IN (${ph})
       AND (t.status = 'Выполнена'
             OR (t.pribytie_data IS NOT NULL AND TRIM(t.pribytie_data) != ''))
  `, ids);

  // Все партии планов (потребители — строки шагов)
  const rows = await db.all(`
    SELECT gp.id, pp.id_plana, sm.nom_shag, gp.created_at,
           COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0) AS qty
      FROM gryz_poz gp
      JOIN plan_perevozok pp ON pp.id = gp.id_plana
      JOIN shagi_marshruta sm ON sm.id_shag = pp.id_shag
     WHERE pp.id_plana IN (${ph})
  `, ids);

  // ✅ [ПОСТАВКА 066] резерв брака на доработку по позициям плана:
  // брак, уже возвращённый исполнителю (kolvo_yes_br заявок доработки),
  // компенсации не требует и на партии-потребители не раскладывается
  const reserveLeft = await reworkReserveMap(db, ids);

  // Группировка партий-потребителей по (позиция плана × шаг)
  const groups = new Map(); // 'planId|shag' -> [строки]
  for (const p of rows) {
    const key = `${p.id_plana}|${Number(p.nom_shag)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  for (const [key, siblings] of groups) {
    const planId = key.split('|')[0];
    const shag = Number(key.split('|')[1]);
    // поставщики — доставленные партии СЛЕДУЮЩИХ шагов этой позиции
    const suppliers = delivered
      .filter(d => String(d.id_plana) === String(planId) && Number(d.nom_shag) > shag)
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    siblings
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    let si = 0;
    for (const c of siblings) {
      let need = Number(c.qty) || 0, transported = 0, brakT = 0;
      while (need > EPS && si < suppliers.length) {
        const d = suppliers[si];
        const rest = Math.max((Number(d.qty_total) || 0) - (d.used || 0), 0);
        const take = Math.min(need, rest);
        transported += take;
        need -= take;
        d.used = (d.used || 0) + take;
        if (d.used >= (Number(d.qty_total) || 0) - EPS) {
          // ✅ [ПОСТАВКА 066] брак партии-поставщика — её потребителю, КРОМЕ
          // брака, уже возвращённого исполнителю на доработку (резерв)
          brakT += brakForCompensation(reserveLeft, planId, d.brak);
          si++;
        }
      }
      res.set(c.id, {
        transported: Math.round(transported * 1000) / 1000,
        brak_transported: Math.round(brakT * 1000) / 1000
      });
    }
  }
  return res;
}

// ------------------------------------------------------------
// [ПОСТАВКА 041] Статус партии на шаге + готовый к отправке ИЗБЫТОК.
// transported — сколько шт. партии уже перевезено (transportedSpread);
// brakVsego — весь брак в объёме партии (собственный + ОТК в вернувшемся
// объёме). Требуемый объём работы: need = qty + brak (компенсация брака).
// «Готова к отправке» — только когда ЕСТЬ ЧТО ОТПРАВИТЬ: избыток
// выполненного над перевезённым > 0 (при готовности-базе v4 по need).
// Всё перевезено без брака — «Отправлена»; перевезено, но брак не
// компенсирован — «В работе» (работа продолжается).
// ------------------------------------------------------------
function batchStatus(r, transported = 0, brakVsego = 0) {
  const EPS = 1e-6;
  const ops = r.ops_total || 0;
  const fakt = r.fakt_cnt || 0;
  const lastFilled = r.last_op_fakt_end != null &&
    String(r.last_op_fakt_end).trim() !== '';
  // легаси: операции есть, строк факта нет — готовность по доставке
  const legacy = ops > 0 && fakt === 0;
  const qty = Number(r.qty) || 0;
  const brak = Math.max(Number(brakVsego) || 0, 0);
  const need = qty + brak;                       // план + брак (компенсация)
  const trav = Math.max(Number(transported) || 0, 0);
  // выполненное последней операцией (NULL = учёт не ведётся)
  const lastDone = (r.last_done != null && r.last_done !== '')
    ? (parseFloat(r.last_done) || 0)
    : null;
  // база готовности v4 — по ТРЕБУЕМОМУ объёму need: закрытый факт +
  // выполнено не меньше план + брак; NULL-количество = полный объём
  // партии (без компенсации брака: учёт не ведётся — брак не закрыт)
  const baseReady = ops === 0 || legacy ||
    (lastFilled && (lastDone != null ? lastDone >= need - EPS : qty >= need - EPS));
  // готовый объём (в пределах need): выполненное либо полный объём партии
  // при закрытом факте/легаси/шаге без операций; открытый факт — как v12
  const done = lastDone != null
    ? Math.min(lastDone, need)
    : (ops === 0 || legacy || lastFilled ? Math.min(qty, need) : 0);
  // ИЗБЫТОК готового над перевезённым = «есть что отправить»
  const excess = Math.max(done - trav, 0);
  let status;
  if (baseReady && excess > EPS) status = 'Готова к отправке';
  else if (baseReady && brak <= EPS && trav >= need - EPS) status = 'Отправлена';
  else status = 'В работе';
  return { status, legacy, excess };
}

const normStr = v => (v == null ? '' : String(v).trim());

// ============================================================
// ✅ [ПОСТАВКА 224] СЦЕНАРИИ «ДОБАВЛЕНИЕ ПРОМЕЖУТОЧНОГО ПЕРЕМЕЩЕНИЯ
// ОСНАСТКИ МЕЖДУ ПТО И КОНТРАГЕНТОМ» (после текущего шага партии):
// категория перемещения → стандартные типы перевозки (seed transport_types)
// и категории справочника «Категории и операции» ([ПОСТАВКА 221], откуда
// берётся операция). Блок работает ТОЛЬКО для направления «Фирма-поставщик
// (шаги «Контрагент»)» [ПОСТАВКА 223 → 224: pto-направление удалено как
// неверное]: текущий шаг — «Контрагент», создаётся пара:
//   №k+1 «ПТО» (получение, Входящая, uchet −1) — операция выполняется на ПТО;
//   №k+2 «Контрагент» (отправка, Исходящая, uchet +1) — возврат исполнителю.
// ПРАВИЛО (сохранено с [ПОСТАВКА 223]): ПОСЛЕДНИЙ ШАГ маршрута всегда —
// возврат на ПТО с типом IN_GOOD «Получение готовой продукции»: все операции
// контрагента выполнены, но на этом шаге ПТО могут быть добавлены операции
// мех. обработки, ТО и др. — ПТО завершает изготовление согласно
// договорённости с контрагентом (нужно для контроля). POST_STEPS проверяет
// последний шаг маршрута и при необходимости ДОБАВЛЯЕТ финальный шаг
// «ПТО» + IN_GOOD.
// Типы по сценариям (tpOper — шаг «ПТО» с операцией, tpBack — «Контрагент»):
//   to  — ТО / покрытие:  IN_TO «Получение на TO» / OUT_TO «Отправка после TO»;
//   meh — мех. обработка: IN_PF «Получение полуфабриката на выполнение
//                          операций ПТО» / OUT_PF «Отправка полуфабриката».
// ============================================================
const MOVE_SCENARIOS = {
  to: {
    label: 'ТО / покрытие',
    cats: ['Термическая обработка', 'Гальванопокрытие'],
    tpOper: 'IN_TO', tpBack: 'OUT_TO'
  },
  meh: {
    label: 'мех. обработка',
    cats: ['Механическая обработка'],
    tpOper: 'IN_PF', tpBack: 'OUT_PF'
  }
};

// Операция на новом шаге + бэкфилл строк факта всем партиям позиции —
// та же логика, что у маршрута-редактора (marshrutRoutes._createOperation):
// партии, которые позже пройдут новый шаг, получат строки факта сразу,
// остальные прочитают их через ensureFaktCoverage при открытии карточки.
async function createOperationWithBackfill(db, wsManager, idShag, naimOper, idDet) {
  const idOper = generateId('OPR');
  await db.run(
    'INSERT INTO operatsii_marshruta (id_oper, id_shag, naim_oper) VALUES (?,?,?)',
    [idOper, idShag, naimOper]
  );
  const parties = await db.all(
    `SELECT gp.id
       FROM gryz_poz gp
       JOIN plan_perevozok pp ON gp.id_plana = pp.id
      WHERE pp.id_plana = ?`,
    [idDet]
  );
  let backfilled = 0;
  for (const p of parties) {
    const exists = await db.get(
      'SELECT id FROM fakt_marshruta WHERE id_gryz_poz = ? AND id_oper = ?',
      [p.id, idOper]
    );
    if (exists) continue;
    await db.run(
      `INSERT INTO fakt_marshruta (id, id_gryz_poz, id_oper, status_operatsii)
       VALUES (?, ?, ?, 'ожидание')`,
      [generateId('FMT'), p.id, idOper]
    );
    backfilled++;
  }
  if (backfilled > 0) {
    wsManager.notifyDataChange('fakt_marshruta', 'backfill', idDet);
  }
  return idOper;
}

// ============================================================
// ✅ [ПОСТАВКА 067] БРАК, ПРИЗНАННЫЙ ТЕХНОЛОГОМ ГОДНЫМ («допустить как
// годное»), НЕ ТРЕБУЕТ НИ ДОРАБОТКИ, НИ КОМПЕНСАЦИИ — и не показывается
// как брак для компенсации на «Протоколе совещаний».
// Пример заказчика: 02029200280005 (вента) / ООО «ПКФ Дельфа Сервис»,
// ГП 2000 шт: на ПТО выявлен брак 1 шт, технолог признал отклонение
// допустимым (решение dopustit_kak_godnoe), позиция уже проплачена
// («Оплата работ» [030]/[050] это учитывает). Протокол же показывал
// «у исполнителя 0 / брак 1», «Компенсация брака: 1 шт.», «из 2001 шт.»,
// «Отправлено (годные 1999 / брак 1)».
// Правило (то же, что в Оплате работ [030] и _recountGp [031]): браком
// компенсации считается braki МИНУС шт с АКТУАЛЬНЫМ решением
// tip_resheniya = 'dopustit_kak_godnoe' в статусе «активно»/«исполнено»;
// брак без решения ещё считается браком (решение технолога не принято).
// ============================================================

// SQL-подзапрос «брак партии для компенсации»: сумма braki по партии
// минус брак с АКТУАЛЬНЫМ решением технолога, после которого компенсация
// фирмой НЕ требуется (ссылка braki.id_resheniya -> resheniya_tehnologa.id,
// как в oplataRabotRoutes [030]/[050] и brakiRoutes._recountGp [031]):
//   • dopustit_kak_godnoe — отклонение допустимо, деталь годная [067];
//   • otpravit_podryadchiku — исправимый брак: деталь уходит на тот же
//     шаг подрядчика, он исправит и пришлёт назад [068];
//   • peredelat_v_pto — деталь исправит цех ПТО, фирме компенсировать
//     не надо [068].
// ✅ [068] Брак «списать окончательно» (и брак без решения технолога)
// остаётся браком компенсации: деталь потеряна навсегда, объём фирме
// надо восстановить.
function brakKompensSql(alias, idExpr) {
  return `(SELECT COALESCE(SUM(${alias}.zabrakovano_sht), 0) FROM braki ${alias}
             WHERE ${alias}.id_gp = ${idExpr}
               AND NOT EXISTS (SELECT 1 FROM resheniya_tehnologa rt67
                                WHERE rt67.id = ${alias}.id_resheniya
                                  AND rt67.status_resheniya IN ('aktivno', 'ispolneno')
                                  AND rt67.tip_resheniya IN ('dopustit_kak_godnoe',
                                                             'otpravit_podryadchiku',
                                                             'peredelat_v_pto')))`;
}

// ============================================================
// ✅ [ПОСТАВКА 066] СЕМАНТИКА КОЛОНКИ «БРАК, ШТ» У ИСПОЛНИТЕЛЯ
// (согласована с заказчиком, пример: 85104107014031 / Техспецсварка).
// Колонка «Брак, шт» в «Партиях у исполнителя в работе» показывает НЕ то,
// что физически находится у исполнителя, а сколько брака выявлено ОТК в
// ОТПРАВЛЕННОЙ грузовой позиции — СТОЛЬКО фирма должна компенсировать
// новой отправкой, ЕСЛИ ПТО НЕ ВЕРНУЛ бракованные позиции на доработку
// (фирма обязана выполнить заказ в объёме годных деталей).
//   • Резерв брака на доработку: kolvo_yes_br > 0 у заявок шагов
//     «Контрагент» — это брак, ВЕРНУВШИЙСЯ исполнителю на доработку
//     ([033]/[043]). Такой брак компенсации НЕ требует (детали физически
//     вернулись на фирму) — из колонки «Брак, шт» и лимитов он исключён.
//   • Партия-доработка (везёт брак обратно) показывает «Брак 0», пока по
//     её объёму нет НОВЫХ замеров ОТК (braki.id_gp = партия): замеров пока
//     не было — брака нет. Он появится снова только после повторного
//     выполнения операций, возврата партии на ПТО и нового ОТК.
//   • Партия-отправитель, чей брак вернулся на доработку, ИСЧЕЗАЕТ из
//     таблицы (компенсировать нечего, у исполнителя её объём 0) —
//     задвоение одной и той же грузовой позиции устранено: раньше
//     показывались и партия «у исполнителя 0 / брак 2», и вернувшаяся
//     партия-доработка «у исполнителя 2 / брак 2».
// ============================================================

// Брак в объёме партии для колонки «Брак, шт»: у партий шагов «Контрагент»
// kolvo_yes_br — резерв брака на доработку (партия везёт брак обратно),
// в брак компенсации он не считается; учитывается только зарегистрированный
// ОТК брак (braki.id_gp = партия). Для прочих партий (ПТО) — прежнее
// max(заявленный при отправке, зарегистрированный).
function firmBrakOwn(r) {
  const reg = Number(r.brak_reg) || 0;
  if (normStr(r.exec_shag) === 'Контрагент') return reg;
  return Math.max(Number(r.kolvo_yes_br) || 0, reg);
}

// Резерв брака на доработку по позициям плана: СУММА kolvo_yes_br заявок
// шагов «Контрагент» (резерв ставится только заявкам доработки брака,
// [033]/[043] — «заявка доработки брака — на последнем Исходящая шаге»).
async function reworkReserveMap(db, planIds) {
  const res = new Map();
  const ids = [...new Set(planIds.filter(Boolean))];
  if (!ids.length) return res;
  const rows = await db.all(`
    SELECT pp.id_plana AS plan_id,
           COALESCE(SUM(CAST(pp.kolvo_yes_br AS REAL)), 0) AS reserve
      FROM plan_perevozok pp
      JOIN shagi_marshruta sm ON sm.id_shag = pp.id_shag
     WHERE pp.id_plana IN (${ids.map(() => '?').join(',')})
       AND sm.exec_shag = 'Контрагент'
       AND COALESCE(CAST(pp.kolvo_yes_br AS REAL), 0) > 0
     GROUP BY pp.id_plana
  `, ids);
  for (const r of rows) res.set(r.plan_id, Number(r.reserve) || 0);
  return res;
}

// Часть брака поставщика, требующая компенсации: брак минус покрытый
// резервом доработки (резерв расходуется по порядку возвратов, тот же
// порядок, что и раскладка объёма — по created_at).
function brakForCompensation(reserveLeft, planId, brak) {
  const b = Math.max(Number(brak) || 0, 0);
  const left = Math.max(Number(reserveLeft.get(planId)) || 0, 0);
  const covered = Math.min(b, left);
  reserveLeft.set(planId, left - covered);
  return b - covered;
}

// ------------------------------------------------------------
// Гарантия полного покрытия партии строками факта по шагу:
// для каждой операции шага без строки факта этой партии
// создаётся строка ('ожидание'). Идемпотентно. Нужно:
// - для легаси-партий при первом сохранении с этой страницы;
// - если операции добавлялись в шаг вне страницы совещаний.
// ------------------------------------------------------------
async function ensureFaktCoverage(db, gpId, shagId) {
  const ops = await db.all(
    'SELECT id_oper FROM operatsii_marshruta WHERE id_shag = ? ORDER BY rowid',
    [shagId]
  );
  let created = 0;
  for (const op of ops) {
    const exists = await db.get(
      'SELECT id FROM fakt_marshruta WHERE id_gryz_poz = ? AND id_oper = ?',
      [gpId, op.id_oper]
    );
    if (!exists) {
      await db.run(
        `INSERT INTO fakt_marshruta (id, id_gryz_poz, id_oper, status_operatsii)
         VALUES (?, ?, ?, 'ожидание')`,
        [generateId('FM'), gpId, op.id_oper]
      );
      created++;
    }
  }
  return created;
}

// Повторный расчёт готовности партии после сохранения (для ответа клиенту).
// [ПОСТАВКА 041] done_qty — ИЗБЫТОК готового над перевезённым («есть что
// отправить»), статус — с учётом перевезённого и брака (batchStatus);
// need_qty = объём партии + брак (компенсация). done_qty — сколько шт.
// партии ГОТОВО к отправке по этому шагу (v4/v12): выполненное количество
// последней операции шага (по rowid; NULL = полное количество партии при
// закрытом факте/легаси/шаге без операций) минус уже перевезённое;
// легаси / шаг без операций -> полное количество партии минус перевезённое.
async function batchReadiness(db, gpId, shagId) {
  const r = await db.get(`
    SELECT
      (SELECT COUNT(*) FROM operatsii_marshruta om
        WHERE om.id_shag = ?) AS ops_total,
      (SELECT COUNT(*) FROM fakt_marshruta fm
        JOIN operatsii_marshruta om2 ON om2.id_oper = fm.id_oper
        WHERE fm.id_gryz_poz = ? AND om2.id_shag = ?) AS fakt_cnt,
      (SELECT fm3.data_fakt_end FROM operatsii_marshruta om3
        LEFT JOIN fakt_marshruta fm3
          ON fm3.id_oper = om3.id_oper AND fm3.id_gryz_poz = ?
        WHERE om3.id_shag = ?
        ORDER BY om3.rowid DESC LIMIT 1) AS last_op_fakt_end,
      (SELECT COALESCE(g2.kolvo_no_br, 0) + COALESCE(g2.kolvo_yes_br, 0)
         FROM gryz_poz g2 WHERE g2.id = ?) AS qty,
      (SELECT g2.kolvo_yes_br FROM gryz_poz g2 WHERE g2.id = ?) AS kolvo_yes_br,
      -- [ПОСТАВКА 045] брак, зарегистрированный ОТК в объёме партии
      -- ✅ [ПОСТАВКА 067] минус признанный технологом годным
      -- (dopustit_kak_godnoe) — не требует компенсации
      ${brakKompensSql('b2', '?')} AS brak_reg,
      (SELECT pp2.id_plana FROM gryz_poz g2
         JOIN plan_perevozok pp2 ON pp2.id = g2.id_plana
        WHERE g2.id = ?) AS plan_id,
      -- ✅ [ПОСТАВКА 066] шаг партии: у «Контрагент» kolvo_yes_br — резерв
      -- брака на доработку (в брак компенсации не считается)
      (SELECT sm3.exec_shag FROM gryz_poz g3
         JOIN plan_perevozok pp3 ON pp3.id = g3.id_plana
         JOIN shagi_marshruta sm3 ON sm3.id_shag = pp3.id_shag
        WHERE g3.id = ?) AS exec_shag,
      (SELECT fm5.kolvo_vypolneno
         FROM operatsii_marshruta om5
         LEFT JOIN fakt_marshruta fm5
           ON fm5.id_oper = om5.id_oper AND fm5.id_gryz_poz = ?
        WHERE om5.id_shag = ?
        ORDER BY om5.rowid DESC LIMIT 1) AS last_done
  `, [shagId, gpId, shagId, gpId, gpId, gpId, gpId, gpId, gpId, gpId, gpId, shagId]);
  // [ПОСТАВКА 041] перевезённое из партии и брак в её объёме
  const spread = await transportedSpread(db, [r?.plan_id]);
  const sp = spread.get(gpId) || { transported: 0, brak_transported: 0 };
  // [ПОСТАВКА 045] брак в объёме партии: max(заявленный kolvo_yes_br,
  // зарегистрированный ОТК braki.id_gp = партия) + брак уехавшего объёма;
  // один и тот же брак не удваивается (как в toBatchDto)
  // ✅ [ПОСТАВКА 066] у партий шагов «Контрагент» kolvo_yes_br — резерв
  // брака, возвращённого на доработку (компенсации не требует):
  // учитывается только брак, зарегистрированный ОТК по этой партии
  const brakVsego = Math.max(firmBrakOwn(r || {})
    + Number(sp.brak_transported || 0), 0);
  const st = batchStatus(r || {}, sp.transported, brakVsego);
  const qty = r?.qty || 0;
  const need = qty + brakVsego;
  return {
    ops_total: r?.ops_total || 0,
    fakt_cnt: r?.fakt_cnt || 0,
    last_op_fakt_end: r?.last_op_fakt_end || null,
    qty,
    need_qty: need,
    transported: Math.max(Number(sp.transported) || 0, 0),
    brak_vsego: brakVsego,
    done_qty: st.excess,
    status: st.status,
    legacy: st.legacy
  };
}

function toBatchDto(r, extra = {}) {
  // [ПОСТАВКА 041] перевезённое из партии (transportedSpread) и весь брак
  // в её объёме (собственный kolvo_yes_br + брак ОТК в вернувшемся объёме)
  const transported = Math.max(Number(extra.transported) || 0, 0);
  // [ПОСТАВКА 045] брак в объёме партии: максимум из заявленного при
  // отправке (kolvo_yes_br) и зарегистрированного ОТК (braki.id_gp =
  // партия). Регистрация перекрывает заявку (ОТК мог найти больше
  // заявленного), заявка видна, пока регистраций нет; один и тот же
  // брак в колонке не удваивается
  // ✅ [ПОСТАВКА 066] у партий шагов «Контрагент» kolvo_yes_br — резерв
  // брака, ВЕРНУВШЕГОСЯ исполнителю на доработку (компенсации не требует):
  // учитывается только брак, зарегистрированный ОТК по ЭТОЙ партии
  // (braki.id_gp = партия); новые замеры появятся после повторного
  // выполнения операций и нового ОТК
  const brakOwn = firmBrakOwn(r);
  const brakVsego = Math.max(brakOwn + (Number(extra.brak_transported) || 0), 0);
  const st = batchStatus(r, transported, brakVsego);
  const qty = Number(r.qty) || 0;
  return {
    gp_id: r.gp_id,
    trip_id: r.trip_id,
    pp_id: r.pp_id,
    plan_id: r.plan_id,
    id_shag: r.id_shag,
    nomer_chertezha: r.nomer_chertezha,
    osn_naimenovanie: r.osn_naimenovanie,
    firma_name: r.firma_name || '',
    id_firma: r.id_firma || null,                // [ПОСТАВКА 219] фирма КП позиции
    nom_dogovor: r.nom_dogovor || '',
    data_dogovor: r.data_dogovor || '',          // [ПОСТАВКА 047] дата договора
    nom_zakaz: r.nom_zakaz || '',                // [ПОСТАВКА 047] № заказа по договору
    nom_shag: r.nom_shag,
    exec_shag: r.exec_shag,
    comm_shag: r.comm_shag || '',
    tip_perevozki: r.nazvanie_operatsii,
    napravlenie: r.napravlenie,
    nomer_reisa: r.nomer_reisa || '',
    pribytie_data: r.pribytie_data || '',
    otgruzka_data: r.otgruzka_data || '',
    qty: qty,
    need_qty: qty + brakVsego, // [ПОСТАВКА 041] план + брак (компенсация)
    transported: transported,  // [ПОСТАВКА 041] уже перевезено из партии
    brak_vsego: brakVsego,     // [ПОСТАВКА 041] весь брак в объёме партии
    done_qty: st.excess,       // [ПОСТАВКА 041] готово к отправке = избыток
    last_done: (r.last_done != null && r.last_done !== '') ? Number(r.last_done) : null,
    kolvo_no_br: r.kolvo_no_br || 0,
    kolvo_yes_br: r.kolvo_yes_br || 0,
    plan_god_kolvo: r.plan_god_kolvo,
    data_yes_zagot: r.data_yes_zagot,
    ops_total: r.ops_total || 0,
    fakt_cnt: r.fakt_cnt || 0,
    closed_cnt: r.closed_cnt || 0,
    last_op_fakt_end: r.last_op_fakt_end || null,
    status: st.status,
    legacy: st.legacy
  };
}

// ============================================================================
// [ПОСТАВКА 033] РАСКЛАДКА «У ИСПОЛНИТЕЛЯ» для партий шагов «Контрагент».
// По каждой позиции плана объём обратных (Входящая) партий — того, что
// вернулось с исполнителя на ПТО — расходуется на партии исполнителя ПО
// ПОРЯДКУ СОЗДАНИЯ (позиция может ходить ПТО ↔ фирма несколько раз).
// Для каждой партии-строки считается:
//   vozvrat_sht    — сколько шт. этой партии уже вернулось на ПТО;
//   u_ispolnitelya — сколько шт. ещё у исполнителя (не отправлено);
//   brak_vozvrat   — брак, выявленный ОТК в вернувшемся объёме этой партии
//                    (braki по обратным партиям, распределён по порядку).
// Строка СКРЫВАЕТСЯ, когда всё её количество вернулось на ПТО и брака ни
// в самой партии, ни в её вернувшемся объёме нет — работа исполнителя
// принята полностью. Иначе строка остаётся в таблице совещания.
// ============================================================================
async function applyFirmVisibility(db, dtos) {
  const EPS = 1e-6;
  const planIds = [...new Set(dtos.map(d => d.plan_id).filter(Boolean))];

  // Обратные (Входящая) партии позиций: сколько вернулось и сколько в них брака
  // [ПОСТАВКА 045] брак обратной партии = max(заявленный kolvo_yes_br,
  // зарегистрированный ОТК braki.id_gp = партия) — заявка брака видна и
  // до регистрации ОТК, один и тот же брак не удваивается
  const vRows = planIds.length ? await db.all(`
    SELECT gp.id, pp.id_plana, gp.created_at, gp.kolvo_yes_br,
           COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0) AS qty_total,
           -- ✅ [ПОСТАВКА 067]/[068] брак для компенсации: минус брак с
           -- актуальным решением, после которого компенсация не требуется
           -- (dopustit_kak_godnoe / otpravit_podryadchiku / peredelat_v_pto)
           ${brakKompensSql('b', 'gp.id')} AS brak_reg,
           -- ✅ [ПОСТАВКА 068] сумма исключённого брака этой партии (та же
           -- семантика, что brakKompensSql): вычитается из kolvo_yes_br в
           -- brakParty — заявленный брак объёма партии тоже не компенсируется,
           -- если решение технолога вернёт детали исправленными
           (SELECT COALESCE(SUM(b7.zabrakovano_sht), 0) FROM braki b7
             JOIN resheniya_tehnologa r7 ON r7.id = b7.id_resheniya
             WHERE b7.id_gp = gp.id
               AND r7.status_resheniya IN ('aktivno', 'ispolneno')
               AND r7.tip_resheniya IN ('dopustit_kak_godnoe',
                                        'otpravit_podryadchiku',
                                        'peredelat_v_pto')) AS brak_ok
      FROM gryz_poz gp
      JOIN plan_perevozok pp ON pp.id = gp.id_plana
      JOIN shagi_marshruta sm ON sm.id_shag = pp.id_shag
      JOIN transport_types tp ON tp.id_tipa = sm.id_tipa_perevozki
     WHERE pp.id_plana IN (${planIds.map(() => '?').join(',')})
       AND TRIM(tp.napravlenie) = 'Входящая'
  `, planIds) : [];

  // Группировка по позициям плана
  const byPlanC = new Map();   // партии исполнителя (строки таблицы)
  for (const d of dtos) {
    if (!byPlanC.has(d.plan_id)) byPlanC.set(d.plan_id, []);
    byPlanC.get(d.plan_id).push(d);
  }
  const byPlanV = new Map();   // обратные партии позиции
  for (const v of vRows) {
    if (!byPlanV.has(v.id_plana)) byPlanV.set(v.id_plana, []);
    byPlanV.get(v.id_plana).push({ ...v, used: 0,
      // [ПОСТАВКА 045] брак обратной партии: max(заявленный, зарегистрированный)
      // ✅ [ПОСТАВКА 068] заявленный брак (kolvo_yes_br) корректируется на
      // брак с решением, компенсации не требующим (brak_ok)
      brakParty: Math.max(Number(v.brak_reg) || 0,
                          (Number(v.kolvo_yes_br) || 0) - (Number(v.brak_ok) || 0),
                          0) });
  }

  const keep = [];
  for (const [planId, list] of byPlanC) {
    const vList = (byPlanV.get(planId) || [])
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const cList = list
      .slice()
      .sort((a, b) => String(a.gp_created || '').localeCompare(String(b.gp_created || '')));
    let vi = 0;
    // ✅ [ПОСТАВКА 066] резерв брака, уже возвращённого исполнителю на
    // доработку (kolvo_yes_br заявок доработки позиции): такой брак
    // компенсации не требует и на партии-отправители не показывается —
    // брак-партия доработки видна отдельной строкой (у исполнителя),
    // а «Брак, шт» партии-отправителя обнуляется
    const reserveLeft = await reworkReserveMap(db, [planId]);
    for (const c of cList) {
      const qty = Number(c.qty) || 0;
      let need = qty, returned = 0, brakRet = 0;
      while (need > EPS && vi < vList.length) {
        const v = vList[vi];
        const rest = Math.max((Number(v.qty_total) || 0) - (v.used || 0), 0);
        const take = Math.min(need, rest);
        returned += take;
        need -= take;
        v.used = (v.used || 0) + take;
        if (v.used >= (Number(v.qty_total) || 0) - EPS) {
          // ✅ [ПОСТАВКА 066] брак обратной партии — её потребителю, кроме
          // брака, уже возвращённого исполнителю на доработку (резерв)
          brakRet += brakForCompensation(reserveLeft, planId, v.brakParty);
          vi++;
        }
      }
      c.vozvrat_sht = Math.round(returned * 1000) / 1000;
      c.brak_vozvrat = Math.round(brakRet * 1000) / 1000;
      // ✅ [ПОСТАВКА 066] «Брак, шт» = брак ОТК, зарегистрированный по ЭТОЙ
      // партии (braki.id_gp), + брак в её вернувшемся объёме минус резерв
      // доработки. Собственный kolvo_yes_br партии «Контрагент» — резерв
      // брака на доработку (партия везёт брак обратно): он в брак
      // компенсации не считается — замеров по партии-доработке ещё не
      // было, брак появится только после нового ОТК
      c.brak_vsego = Math.round((firmBrakOwn(c) + brakRet) * 1000) / 1000;
      // [ПОСТАВКА 045] СЕМАНТИКА КОЛОНКИ «У ИСПОЛНИТЕЛЯ» (согласована с
      // заказчиком): сколько шт. партии ФИЗИЧЕСКИ у исполнителя —
      // изготовлено, но ещё не отгружено на ПТО; брак, возвращённый
      // исполнителю на доработку, виден ОТДЕЛЬНОЙ строкой брак-партии.
      // База — весь объём партии у исполнителя, пока учёт количеств не
      // ведётся (kolvo_vypolneno пусто); когда ведётся — выполненное
      // (в пределах need_qty = план + брак, компенсация [ПОСТАВКА 041])
      // минус уже отгруженное им обратно (vozvrat_sht). В [ПОСТАВКА 033]
      // считалось qty − returned: компенсация (изготовлено больше плана)
      // в колонку не попадала — партия отправки заготовки 2026-09-28
      // (выполнено 4, вернулось 2, брак 2) показывала «у исполнителя 0»
      // вместо 2 новых шт.
      const brakVsego = Math.max(Number(c.brak_vsego) || 0, 0);
      const lastDone = (c.last_done != null) ? Number(c.last_done) : null;
      const doneCap = lastDone != null
        ? Math.max(qty, Math.min(lastDone, qty + brakVsego))
        : qty;
      c.u_ispolnitelya = Math.round(Math.max(doneCap - returned, 0) * 1000) / 1000;
      // Скрыть: всё вернулось на ПТО и брака ни в партии, ни в возврате нет
      const hasBrak = (Number(c.brak_vsego) || 0) > EPS;
      if (!(c.u_ispolnitelya <= EPS && !hasBrak)) keep.push(c);
    }
  }
  return keep;
}

// ============================================================================
// [ПОСТАВКА 045] РАСКЛАДКА «У ИСПОЛНИТЕЛЯ» для партий шагов «ПТО» (наше
// производство). Смысл колонок тот же, что у фирм: «У исполнителя» = сколько
// шт. партии ФИЗИЧЕСКИ на ПТО (изготовлено/обработано, но ещё не отгружено
// дальше), «Брак, шт» = брак в объёме партии. Ушедшее с ПТО = объём партий
// СЛЕДУЮЩИХ шагов позиции, СОЗДАННЫХ под её объём (отгружено — в рейсе или
// уже прибыло к следующему исполнителю; физически на ПТО этого уже нет),
// расходуется на партии-строки шага ПО ПОРЯДКУ СОЗДАНИЯ (позиция может
// ходить ПТО ↔ фирма несколько раз). Ранее режим «ПТО» раскладку не
// прогонял вовсе: колонки «У исполнителя» были пустыми, а строки
// показывались, даже когда вся работа уехала дальше.
// [ПОСТАВКА 049] «У исполнителя» на ПТО (без учёта количеств) = ГОДНЫЙ
// объём партии («Кол-во» − брак), а не весь объём: брак в объёме партии
// годной продукцией на ПТО не является. Для фирм (applyFirmVisibility)
// формула прежняя: у них брак уже уехал в возвратах и вычитается через них.
// ✅ [ПОСТАВКА 224] БРАК, УЖЕ ОТПРАВЛЕННЫЙ С ПТО НА ДОРАБОТКУ (актуальная
// интерпретация колонок режима ПТО; пример заказчика: 85104107014031 /
// ООО «Техспецсварка», ЗД-2026-001, шаг №2 «Получение готовой продукции»,
// кол-во 2, брак 2): «Брак, шт» — показатель, сколько брака выявлено ОТК
// в грузовой позиции, НО скрытие строки и статус считаются по браку БЕЗ
// резерва доработки: брак с решением «отправить подрядчику» / «переделать
// в ПТО» уже уехал с ПТО обратно (резерв = kolvo_yes_br заявок
// «Контрагент» позиции — та же карта, что у фирм [066]):
//   • весь брак покрыт резервом (уже отправлен с ПТО) и годного объёма на
//     ПТО нет — строка СКРЫВАЕТСЯ: у ПТО по этой партии работы больше
//     нет, как скрывается строка фирмы при возврате брака на доработку;
//   • статус «Готова к отправке» = есть ГОДНЫЙ избыток к отправке:
//     «Готова к отправке: 2 шт» при «У исполнителя 0» (брак уже
//     отправлен, отправлять нечего) больше не показывается.
// ============================================================================
async function applyPtoSpread(db, dtos) {
  const EPS = 1e-6;
  const planIds = [...new Set(dtos.map(d => d.plan_id).filter(Boolean))];

  // Все партии позиций (поставщики ушедшего объёма — следующие шаги)
  const allRows = planIds.length ? await db.all(`
    SELECT gp.id, pp.id_plana, sm.nom_shag, gp.created_at,
           COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0) AS qty_total
      FROM gryz_poz gp
      JOIN plan_perevozok pp ON pp.id = gp.id_plana
      JOIN shagi_marshruta sm ON sm.id_shag = pp.id_shag
     WHERE pp.id_plana IN (${planIds.map(() => '?').join(',')})
  `, planIds) : [];
  const byPlan = new Map();
  for (const a of allRows) {
    if (!byPlan.has(a.id_plana)) byPlan.set(a.id_plana, []);
    byPlan.get(a.id_plana).push({ ...a, used: 0 });
  }

  // Строки-потребители группируются по (позиция плана × шаг)
  const groups = new Map();
  for (const d of dtos) {
    const key = `${d.plan_id}|${Number(d.nom_shag)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }

  const keep = [];
  for (const [key, list] of groups) {
    const planId = key.split('|')[0];
    const shag = Number(key.split('|')[1]);
    // ушедшее с ПТО — партии СЛЕДУЮЩИХ шагов этой позиции
    const suppliers = (byPlan.get(planId) || [])
      .filter(a => Number(a.nom_shag) > shag)
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const cList = list.slice()
      .sort((a, b) => String(a.gp_created || '').localeCompare(String(b.gp_created || '')));
    // ✅ [ПОСТАВКА 224] резерв брака, уже отправленного с ПТО на доработку
    // (kolvo_yes_br заявок «Контрагент» позиции, та же карта, что у фирм):
    // брак, УЖЕ уехавший с ПТО к исполнителю, на ПТО физически нет — строка
    // не должна из-за него ни показываться, ни держать статус «Готова к
    // отправке». Пример: 85104107014031 (Техспецсварка, шаг 2 ПТО): ОТК
    // брак 2, решение «отправить подрядчику» — брак-партия 2 шт уже
    // доставлена фирме, «У исполнителя» 0, а строка висела со статусом
    // «Готова к отправке: 2». Теперь брак минус резерв: некомпенсированного
    // брака нет → строка скрыта, как у фирм [066]
    const reserveLeft = await reworkReserveMap(db, [planId]);
    let si = 0;
    for (const c of cList) {
      const qty = Number(c.qty) || 0;
      let sent = 0, need = qty;
      while (need > EPS && si < suppliers.length) {
        const s = suppliers[si];
        const rest = Math.max((Number(s.qty_total) || 0) - (s.used || 0), 0);
        const take = Math.min(need, rest);
        sent += take;
        need -= take;
        s.used = (s.used || 0) + take;
        if (s.used >= (Number(s.qty_total) || 0) - EPS) si++;
      }
      c.vozvrat_sht = Math.round(sent * 1000) / 1000;   // уехавшее с ПТО
      // ✅ [ПОСТАВКА 224] «Брак, шт» — ПОКАЗАТЕЛЬ: сколько брака выявлено
      // ОТК в грузовой позиции (semantics из firm-режима); колонка НЕ
      // обнуляется от резерва — брак был. Скрытие строки и статус считаются
      // по ДРУГОМУ браку: brakLive = брак минус резерв доработки (kolvo_yes_br
      // заявок «Контрагент» позиции — брак, уже отправленный с ПТО обратно
      // исполнителю): брак с решением «отправить подрядчику»/«переделать в
      // ПТО» физически уехал с ПТО, строку не держит и «готовым к отправке»
      // не считается (85104107014031: брак 2 → резерв 2 → brakLive 0)
      const brakFull = Math.max(Number(c.brak_vsego) || 0, 0);
      const brakLive = Math.max(
        brakForCompensation(reserveLeft, planId, brakFull), 0);
      c.brak_vsego = Math.round(brakFull * 1000) / 1000;
      // [ПОСТАВКА 049] «У ИСПОЛНИТЕЛЯ» НА ПТО = ГОДНЫЙ ОБЪЁМ ПАРТИИ:
      // «Кол-во» − брак (весь выявленный, brakFull), пока учёт количеств не
      // ведётся. Брак в объёме партии годной продукцией на ПТО не является
      // (85104107014031: кол-во 2, брак 2 → у исполнителя 0 — отправлять
      // нечего, брак уже отправлен). Для ФИРМ (applyFirmVisibility) логика
      // НЕ меняется: у них брак уже уехал с исполнителя в возвратах и
      // вычитается через них. При учёте количеств — как у фирм [ПОСТАВКА
      // 045]: выполненное (в пределах need_qty) минус уехавшее с ПТО
      const lastDone = (c.last_done != null) ? Number(c.last_done) : null;
      const doneCap = lastDone != null
        ? Math.max(qty, Math.min(lastDone, qty + brakFull))
        : Math.max(qty - brakFull, 0);
      c.u_ispolnitelya = Math.round(Math.max(doneCap - sent, 0) * 1000) / 1000;
      // ✅ [ПОСТАВКА 224] СТАТУС и «Готово к отправке» pto-строки — по «У
      // исполнителя»: отправлять можно только ГОДНЫЙ объём, физически
      // находящийся на ПТО. Раньше статус наследовался из toBatchDto
      // (брак считался «живым»: 85104107014031 показывала «Готова к
      // отправке: 2» при «У исполнителя 0»). Правила:
      //   «Готова к отправке» — база готовности (закрытый факт последней
      //     операции по needLive = кол-во + некомпенсированный брак) И есть
      //     что отправить (u_ispolnitelya > 0); done_qty = u_ispolnitelya;
      //   «Отправлена» — всё уехало, некомпенсированного брака нет;
      //   иначе «В работе» (done_qty = u_ispolnitelya — частичная
      //     готовность, как v12).
      const ops224 = c.ops_total || 0;
      const fakt224 = c.fakt_cnt || 0;
      const lastFilled224 = c.last_op_fakt_end != null &&
        String(c.last_op_fakt_end).trim() !== '';
      const legacy224 = ops224 > 0 && fakt224 === 0;   // легаси: факта нет
      const needLive = qty + brakLive;
      const baseReady224 = ops224 === 0 || legacy224 ||
        (lastFilled224 && (lastDone != null ? lastDone >= needLive - EPS : qty >= needLive - EPS));
      if (baseReady224 && c.u_ispolnitelya > EPS) {
        c.status = 'Готова к отправке';
        c.done_qty = c.u_ispolnitelya;
      } else if (baseReady224 && brakLive <= EPS && sent >= needLive - EPS) {
        c.status = 'Отправлена';
        c.done_qty = 0;
      } else {
        c.status = 'В работе';
        c.done_qty = c.u_ispolnitelya;
      }
      // Скрыть: работа уехала с ПТО целиком (годного объёма нет) И
      // некомпенсированного брака нет (весь покрыт резервом доработки)
      const hasBrak = brakLive > EPS;
      if (!(c.u_ispolnitelya <= EPS && !hasBrak)) keep.push(c);
    }
  }
  return keep;
}

module.exports = (db, wsManager) => ({

  // ========================================================================
  // GET_FIRMS — справочник фирм для режима «Совещание с фирмой»
  // (+ количество партий в работе у каждой — для выбора на совещании)
  // ✅ [ПОСТАВКА 219] БАГФИКС счётчика «в работе» селекта mtFirma: раньше
  // считал по старому SQL (ПОСТАВКА 033) — «шаг не закрыт фактом» либо
  // «есть брак в вернувшемся объёме» — без учёта правок таблицы
  // (ПОСТАВКИ 045/049/066/067/068: компенсация брака, возвраты, брак с
  // решением технолога, резерв доработки). Число расходилось с таблицей
  // «Партии у исполнителя в работе» (Дельфа Сервис: 5 против 4,
  // Техспецсварка: 9 против 8). Теперь счётчик = число СТРОК ТАБЛИЦЫ:
  // тот же конвейер, что GET_POSITIONS (mode=firm, БЕЗ фильтра фирмы) —
  // BATCH_BASE_SQL (шаги «Контрагент») → toBatchDto (брак объёма партии,
  // перевезённое) → applyFirmVisibility (раскладка возвратов и брака,
  // скрытие «работа принята целиком, брака нет»). Партия считается, если
  // она ВИДНА в таблице — цифры селекта и таблицы всегда совпадают.
  // ========================================================================
  async GET_FIRMS(req, res) {
    try {
      const firms = await db.all(
        'SELECT id_firmy, naimenovanie FROM firmy ORDER BY naimenovanie'
      );
      const rows = await db.all(BATCH_BASE_SQL + ' AND sm.exec_shag = ?',
        ['Контрагент']);
      const spreadIds = [...new Set(rows.map(r => r.plan_id).filter(Boolean))];
      const spread = await transportedSpread(db, spreadIds);
      let dtos = rows.map(r => toBatchDto(r, spread.get(r.gp_id)));
      if (dtos.length) dtos = await applyFirmVisibility(db, dtos);
      const cnt = new Map();
      for (const d of dtos) {
        if (d.id_firma) cnt.set(d.id_firma, (cnt.get(d.id_firma) || 0) + 1);
      }
      send(res, 200, firms.map(f => ({
        id_firmy: f.id_firmy,
        naimenovanie: f.naimenovanie,
        cnt_v_rabote: cnt.get(f.id_firmy) || 0
      })));
    } catch (e) {
      console.error('[meetingRoutes.GET_FIRMS]', e);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // GET_POSITIONS — перечень партий у исполнителя в работе.
  //   mode=firm (по умолчанию): партии на шагах «Контрагент» выбранной
  //                             фирмы (КП позиции плана), обязателен id_firma;
  //   mode=pto:                 партии на шагах «ПТО» (наше производство).
  //   status=work|ready — необязательный фильтр статуса партии.
  // Показываются ТОЛЬКО доставленные партии (рейс «Выполнена» либо
  // заполнена дата прибытия) — работать можно только с тем, что приехало.
  // [ПОСТАВКА 033] ЛОГИКА «У ИСПОЛНИТЕЛЯ» (mode=firm). Партия на шаге
  // исполнителя показывается, пока её работа не ушла на ПТО целиком БЕЗ
  // брака:
  //   • «отправлено всё и брака нет» — строка СКРЫВАЕТСЯ (работа исполнителя
  //     принята, совещанию больше не нужна);
  //   • «часть в работе / не отправлена» ИЛИ «в вернувшемся объёме ОТК
  //     выявил брак» — строка ОСТАЁТСЯ, причём видно, сколько шт. ещё у
  //     исполнителя (u_ispolnitelya) и сколько брака пришло с её объёмом
  //     (brak_vozvrat — брак, найденный ОТК на партиях обратного рейса).
  // Факт нахождения определяется ТОЛЬКО по грузовым позициям и шагам:
  // одна и та же позиция плана может несколько раз ходить ПТО ↔ фирма,
  // поэтому объём обратных (Входящая) рейсов позиции расходуется на
  // партии-строки ПО ПОРЯДКУ СОЗДАНИЯ (gp.created_at): каждой партии
  // исполнителя — её часть возвратов и брак в них.
  // ========================================================================
  async GET_POSITIONS(req, res, url) {
    try {
      const mode = url.searchParams.get('mode') === 'pto' ? 'pto' : 'firm';
      const idFirma = url.searchParams.get('id_firma');
      const statusFilter = url.searchParams.get('status') || '';

      if (mode === 'firm' && !idFirma) {
        return send(res, 400, { error: 'Для режима «Фирма» выберите фирму (id_firma)' });
      }

      const sql = mode === 'pto'
        ? BATCH_BASE_SQL + ' AND sm.exec_shag = ?'
        : BATCH_BASE_SQL + ' AND sm.exec_shag = ? AND f.id_firmy = ?';
      const params = mode === 'pto' ? ['ПТО'] : ['Контрагент', idFirma];

      const rows = await db.all(sql, params);
      // [ПОСТАВКА 041] раскладка перевезённого объёма по партиям: статус
      // «есть что отправить», брак в объёме партии, готовый избыток
      const spreadIds = [...new Set(rows.map(r => r.plan_id).filter(Boolean))];
      const spread = await transportedSpread(db, spreadIds);
      let dtos = rows.map(r => toBatchDto(r, spread.get(r.gp_id)));

      // [ПОСТАВКА 033] раскладка возвратов и брака — только для режима «Фирма»
      // [ПОСТАВКА 045] «У ИСПОЛНИТЕЛЯ» и «Брак, шт» — для ОБОИХ направлений:
      // фирма — обратные (Входящая) партии позиции; ПТО — партии следующих
      // шагов (созданные: отгружено с ПТО — в рейсе или уже прибыло).
      // Единое правило скрытия строки: работы у исполнителя больше нет
      // (всё вернулось/уехало) и брака в объёме партии нет
      if (dtos.length) {
        dtos = mode === 'firm'
          ? await applyFirmVisibility(db, dtos)
          : await applyPtoSpread(db, dtos);
      }

      const result = dtos
        .filter(r => !statusFilter ||
          r.status === (statusFilter === 'work' ? 'В работе' : 'Готова к отправке'))
        .sort((a, b) =>
          String(a.nomer_chertezha || '').localeCompare(String(b.nomer_chertezha || ''), 'ru') ||
          (a.nom_shag - b.nom_shag) ||
          String(a.pribytie_data || '').localeCompare(String(b.pribytie_data || '')) ||
          String(a.nomer_reisa || '').localeCompare(String(b.nomer_reisa || ''), 'ru')
        );

      send(res, 200, result);
    } catch (e) {
      console.error('[meetingRoutes.GET_POSITIONS]', e);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // GET_BATCH — карточка партии для формы совещания:
  //   ?id_gryz_poz=... -> { batch, ops, sled_reys_count }
  // ops — операции шага партии (по rowid) со строками факта (LEFT JOIN:
  // у легаси-партий строк факта ещё нет — fm_id пуст).
  // sled_reys_count — сколько следующих шагов позиции уже имеют партии
  // в рейсах (признак «по этой партии уже сформирован следующий рейс»).
  // ========================================================================
  async GET_BATCH(req, res, url) {
    try {
      const gpId = url.searchParams.get('id_gryz_poz');
      if (!gpId) return send(res, 400, { error: 'id_gryz_poz не указан' });

      const rows = await db.all(BATCH_BASE_SQL + ' AND gp.id = ?', [gpId]);
      const batch = rows[0];
      if (!batch) {
        return send(res, 404, {
          error: 'Партия не найдена среди доставленных (рейс ещё не доставлен или партия удалена)'
        });
      }

      const ops = await db.all(`
        SELECT om.id_oper, om.naim_oper, om.rowid AS om_rowid,
               fm.id AS fm_id,
               fm.data_plan_start, fm.data_plan_end,
               fm.data_fakt_start, fm.data_fakt_end,
               fm.status_operatsii, fm.kommentariy, fm.kolvo_vypolneno
        FROM operatsii_marshruta om
        LEFT JOIN fakt_marshruta fm
          ON fm.id_oper = om.id_oper AND fm.id_gryz_poz = ?
        WHERE om.id_shag = ?
        ORDER BY om.rowid
      `, [gpId, batch.id_shag]);

      const sled = await db.get(`
        SELECT COUNT(*) AS n
        FROM plan_perevozok pp2
        JOIN shagi_marshruta sm2 ON sm2.id_shag = pp2.id_shag
        WHERE pp2.id_plana = ? AND sm2.nom_shag > ?
          AND EXISTS (SELECT 1 FROM gryz_poz g2 WHERE g2.id_plana = pp2.id)
      `, [batch.plan_id, batch.nom_shag]);

      // [ПОСТАВКА 041] перевезённое из партии + брак в её объёме — свежий
      // статус и «Готово к отправке» в карточке (см. transportedSpread)
      const spread = await transportedSpread(db, [batch.plan_id]);
      send(res, 200, {
        batch: toBatchDto(batch, spread.get(gpId)),
        ops,
        sled_reys_count: sled?.n || 0
      });
    } catch (e) {
      console.error('[meetingRoutes.GET_BATCH]', e);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // PUT_FAKT — сохранить одну строку факта операции (форма совещания).
  //   PUT /api/meeting/fakt
  //   { id_gryz_poz, id_oper, data_plan_start, data_plan_end,
  //     data_fakt_start, data_fakt_end, kommentariy, kolvo_vypolneno }
  // kolvo_vypolneno (v2) — частичное (накопительное) выполнение: сколько шт.
  // из партии сделано; пусто/NULL — не ведётся (учёт по полному количеству).
  // Строка факта ищется по (партия × операция); если её нет (легаси
  // или операция добавлена позже) — покрытие дозаводится целиком по
  // шагу (ensureFaktCoverage), затем строка обновляется.
  // status_operatsii — вычисляемый при сохранении:
  //   data_fakt_end -> 'выполнена'; data_fakt_start -> 'в работе'; иначе 'ожидание'.
  // Факт окончания ПОСЛЕДНЕЙ операции шага + выполненное количество не
  // меньше объёма партии = партия готова к отправке (v4; NULL-количество =
  // полное количество — совместимость). В ответе возвращается
  // пересчитанный статус партии.
  // ========================================================================
  async PUT_FAKT(req, res) {
    try {
      const d = await parseBody(req);
      if (!d.id_gryz_poz || !d.id_oper) {
        return send(res, 400, { error: 'id_gryz_poz и id_oper обязательны' });
      }

      const ctx = await db.get(`
        SELECT gp.id AS gp_id, pp.id AS pp_id, pp.id_shag, pp.id_plana,
               sm.nom_shag, sm.exec_shag,
               gp.kolvo_yes_br,
               COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0) AS qty
        FROM gryz_poz gp
        JOIN plan_perevozok pp ON gp.id_plana = pp.id
        JOIN shagi_marshruta sm ON pp.id_shag = sm.id_shag
        WHERE gp.id = ?
      `, [d.id_gryz_poz]);
      if (!ctx) return send(res, 400, { error: 'Партия не найдена' });

      // [ПОСТАВКА 041] требуемый объём работы партии (план + брак —
      // компенсация) и уже ПЕРЕВЕЗЁННОЕ из партии — лимит «Выполнено»
      // и проверка целостности уменьшения
      const spread41 = await transportedSpread(db, [ctx.id_plana]);
      const sp41 = spread41.get(ctx.gp_id) || { transported: 0, brak_transported: 0 };
      const transported41 = Math.max(Number(sp41.transported) || 0, 0);
      const brakVsego41 = Math.max((Number(ctx.kolvo_yes_br) || 0) +
        Number(sp41.brak_transported || 0), 0);
      const needQty41 = (ctx.qty || 0) + brakVsego41;

      const op = await db.get(
        'SELECT id_oper, id_shag, naim_oper FROM operatsii_marshruta WHERE id_oper = ?',
        [d.id_oper]
      );
      if (!op) return send(res, 400, { error: 'Операция не найдена' });
      if (op.id_shag !== ctx.id_shag) {
        return send(res, 400, { error: 'Операция не принадлежит шагу партии' });
      }

      // Даты: план-окончание не раньше план-начала,
      // факт-окончание не раньше факт-начала
      const pS = normStr(d.data_plan_start), pE = normStr(d.data_plan_end);
      const fS = normStr(d.data_fakt_start), fE = normStr(d.data_fakt_end);
      if (pS && pE && pE < pS) {
        return send(res, 400, { error: 'Плановая дата окончания раньше плановой даты начала' });
      }
      if (fS && fE && fE < fS) {
        return send(res, 400, { error: 'Фактическая дата окончания раньше фактической даты начала' });
      }

      // v2 ЧАСТИЧНОЕ ВЫПОЛНЕНИЕ: количество выполненных шт. по операции
      // (пусто — не ведётся, учёт готовности по полному количеству партии)
      let kolvo = null;
      if (d.kolvo_vypolneno !== undefined && d.kolvo_vypolneno !== null &&
          String(d.kolvo_vypolneno).trim() !== '') {
        kolvo = Number(String(d.kolvo_vypolneno).replace(',', '.'));
        if (!isFinite(kolvo) || kolvo <= 0) {
          return send(res, 400, { error: 'Количество выполненных должно быть положительным числом' });
        }
        if (kolvo > needQty41) {
          return send(res, 400, { error:
            `Количество выполненных (${kolvo}) не может превышать требуемый объём партии ` +
            `(${needQty41} шт.: план ${ctx.qty} + брак ${brakVsego41} — компенсация)` });
        }
      }

      // v2 ФАКТ НЕ МОЖЕТ БЫТЬ В БУДУЩЕМ: дата фактического выполнения
      // (и факт-начала) не больше текущей даты
      const now = new Date();
      const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      if (fS && fS > todayStr) {
        return send(res, 400, { error:
          `Фактическая дата начала (${fS}) не может быть больше текущей даты (${todayStr})` });
      }
      if (fE && fE > todayStr) {
        return send(res, 400, { error:
          `Фактическая дата выполнения (${fE}) не может быть больше текущей даты (${todayStr})` });
      }

      // [ПОСТАВКА 041] ЦЕЛОСТНОСТЬ: ограничение — не «включено в план
      // перевозок», а ФАКТИЧЕСКИ ПЕРЕВЕЗЁННОЕ по транспортной операции.
      // Задним числом нельзя уменьшать выполненное количество и снимать
      // дату факта так, чтобы готовый объём партии стал МЕНЬШЕ уже
      // перевезённого — учёт состоявшихся перевозок сломался бы.
      // Включение в план перевозок (заявки на следующие шаги) без перевоза
      // уменьшению не мешает: заявку можно скорректировать.
      const oldRow = await db.get(
        'SELECT data_fakt_end, kolvo_vypolneno FROM fakt_marshruta WHERE id_gryz_poz = ? AND id_oper = ?',
        [ctx.gp_id, d.id_oper]
      );
      const oldEnd = oldRow && oldRow.data_fakt_end != null ? String(oldRow.data_fakt_end).trim() : '';
      const oldKolvo = oldRow && oldRow.kolvo_vypolneno != null ? Number(oldRow.kolvo_vypolneno) : null;
      if (transported41 > 0) {
        // готовый объём ПОСЛЕ сохранения: дата факта закрыта ->
        // выполненное (NULL = полный объём партии); дата снимается ->
        // v12-объём по количеству (NULL = 0 — готовность по закрытию факта)
        const kolvoN = kolvo != null ? Math.min(kolvo, needQty41) : null;
        const readyAfter = fE
          ? (kolvoN != null ? kolvoN : Math.min(ctx.qty || 0, needQty41))
          : (kolvoN != null ? kolvoN : 0);
        if (readyAfter < transported41) {
          const what = (oldEnd !== '' && !fE)
            ? 'Снятие даты фактического выполнения'
            : (oldKolvo != null && kolvo != null && kolvo < oldKolvo
                ? `Уменьшение выполненного количества (${oldKolvo} -> ${kolvo})`
                : 'Изменение строки факта');
          return send(res, 409, { error:
            `${what} запрещено: из партии уже перевезено ${transported41} шт. ` +
            `(объём партий следующих шагов с доставленными рейсами). После изменения ` +
            `готовый объём был бы ${readyAfter} шт. — меньше перевезённого. ` +
            `Уменьшать можно только до уже перевезённого количества.` });
        }
      }

      const status = fE ? 'выполнена' : (fS ? 'в работе' : 'ожидание');
      const komment = normStr(d.kommentariy);

      let fm = await db.get(
        'SELECT id FROM fakt_marshruta WHERE id_gryz_poz = ? AND id_oper = ?',
        [ctx.gp_id, d.id_oper]
      );

      let createdCoverage = 0;
      if (!fm) {
        // легаси/дозаведение: сначала полное покрытие шага строками факта,
        // затем точечное обновление целевой строки
        createdCoverage = await ensureFaktCoverage(db, ctx.gp_id, ctx.id_shag);
        fm = await db.get(
          'SELECT id FROM fakt_marshruta WHERE id_gryz_poz = ? AND id_oper = ?',
          [ctx.gp_id, d.id_oper]
        );
        if (!fm) return send(res, 500, { error: 'Не удалось создать строку факта' });
      }

      await db.run(`
        UPDATE fakt_marshruta SET
          data_plan_start = ?, data_plan_end = ?,
          data_fakt_start = ?, data_fakt_end = ?,
          status_operatsii = ?, kommentariy = ?, kolvo_vypolneno = ?
        WHERE id = ?
      `, [pS || null, pE || null, fS || null, fE || null, status, komment, kolvo, fm.id]);

      wsManager.notifyDataChange('fakt_marshruta', 'update', fm.id);

      const readiness = await batchReadiness(db, ctx.gp_id, ctx.id_shag);
      send(res, 200, {
        ok: true,
        id: fm.id,
        status_operatsii: status,
        kolvo_vypolneno: kolvo,
        created_coverage: createdCoverage,
        readiness
      });
    } catch (e) {
      console.error('[meetingRoutes.PUT_FAKT]', e);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // POST_OP — добавить операцию в уже начатый шаг (ТОЛЬКО со страницы
  // совещаний).   POST /api/meeting/op   { id_shag, naim_oper }
  // ЦЕЛОСТНОСТЬ: если у любой партии этой позиции на этом шаге факт
  // уже завершён (дата факта последней операции заполнена) — 409,
  // добавление блокируется: новая операция становится «последней»
  // (rowid) и задним числом сделала бы эти партии неготовыми.
  // Если завершённых нет — операция добавляется в конец шага, активным
  // партиям шага (с существующими строками факта) создаются строки
  // факта по новой операции. Легаси-партии (без строк факта) не
  // затрагиваются.
  // ========================================================================
  async POST_OP(req, res) {
    try {
      const d = await parseBody(req);
      const naim = normStr(d.naim_oper);
      if (!d.id_shag || !naim) {
        return send(res, 400, { error: 'id_shag и naim_oper обязательны' });
      }

      const shag = await db.get(`
        SELECT sm.id_shag, sm.id_det, sm.nom_shag, sm.exec_shag
        FROM shagi_marshruta sm
        WHERE sm.id_shag = ?
      `, [d.id_shag]);
      if (!shag) return send(res, 400, { error: 'Шаг маршрута не найден' });

      // 1. ЦЕЛОСТНОСТЬ: завершённые фактом партии этой позиции на этом шаге
      const completed = await db.all(COMPLETED_BATCHES_SQL, [shag.id_det, shag.id_shag]);
      if (completed.length > 0) {
        const sample = completed[0];
        return send(res, 409, {
          error:
            `Добавление операции заблокировано: шаг №${shag.nom_shag} уже завершён фактом ` +
            `для ${completed.length} парт. этой позиции` +
            (sample.nomer_reisa ? ` (например, партия из рейса «${sample.nomer_reisa}»)` : '') +
            `. Новая операция стала бы последней в шаге и сделала бы эти партии ` +
            `«не готовыми к отправке» задним числом. Если операция действительно нужна — ` +
            `сначала снимите факт с последней операции этих партий на этой странице ` +
            `(очистите дату факта окончания) и подтвердите шаг заново.`
        });
      }

      // 2. Добавление операции в конец шага (rowid -> «последняя»)
      const idOper = generateId('OPR');
      await db.run(
        'INSERT INTO operatsii_marshruta (id_oper, id_shag, naim_oper) VALUES (?,?,?)',
        [idOper, shag.id_shag, naim]
      );

      // 3. Бэкфилл строк факта активным партиям шага (у кого факт уже ведётся)
      const affected = await db.all(ACTIVE_BATCHES_SQL, [shag.id_det, shag.id_shag]);
      let created = 0;
      for (const b of affected) {
        const exists = await db.get(
          'SELECT id FROM fakt_marshruta WHERE id_gryz_poz = ? AND id_oper = ?',
          [b.gp_id, idOper]
        );
        if (!exists) {
          await db.run(
            `INSERT INTO fakt_marshruta (id, id_gryz_poz, id_oper, status_operatsii)
             VALUES (?, ?, ?, 'ожидание')`,
            [generateId('FM'), b.gp_id, idOper]
          );
          created++;
        }
      }

      wsManager.notifyDataChange('operatsii_marshruta', 'add', idOper);
      if (created > 0) {
        wsManager.notifyDataChange('fakt_marshruta', 'bulk_add', String(created));
      }

      send(res, 201, {
        id_oper: idOper,
        naim_oper: naim,
        affected_batches: affected.length,
        created_fakt: created
      });
    } catch (e) {
      console.error('[meetingRoutes.POST_OP]', e);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 222] DELETE_OP — удаление операции текущего шага
  // (DELETE /api/meeting/op?id_oper=…): дополнение к POST_OP — добавленную
  // на совещании произвольную операцию теперь можно и удалить.
  // ЗАЩИТА: операция, по которой у любой партии позиции закрыт факт
  // (data_fakt_end заполнен), не удаляется — это ломало бы готовность
  // завершённых партий (та же философия, что у POST_OP). Строки факта
  // без закрытого факта ('ожидание', планы) удаляются вместе с операцией.
  // ========================================================================
  async DELETE_OP(req, res, url) {
    try {
      const idOper = url.searchParams.get('id_oper');
      if (!idOper) return send(res, 400, { error: 'id_oper не указан' });

      const op = await db.get(`
        SELECT om.id_oper, om.naim_oper, om.id_shag,
               sm.nom_shag, sm.id_det
          FROM operatsii_marshruta om
          JOIN shagi_marshruta sm ON sm.id_shag = om.id_shag
         WHERE om.id_oper = ?
      `, [idOper]);
      if (!op) return send(res, 404, { error: 'Операция не найдена' });

      // закрытый факт по этой операции (у любой партии позиции) — блокируем
      const closed = await db.get(`
        SELECT COUNT(*) AS n
          FROM fakt_marshruta
         WHERE id_oper = ? AND data_fakt_end IS NOT NULL AND TRIM(data_fakt_end) != ''
      `, [idOper]);
      if (closed.n > 0) {
        return send(res, 409, {
          error:
            `Удаление заблокировано: по операции «${op.naim_oper}» у ${closed.n} строк факта ` +
            `закрыт факт окончания. Удаление сделало бы эти партии «не готовыми к отправке» ` +
            `задним числом. Сначала снимите факт (очистите дату факта окончания) на этой странице.`
        });
      }

      await db.run('BEGIN IMMEDIATE');
      try {
        const del = await db.run('DELETE FROM fakt_marshruta WHERE id_oper = ?', [idOper]);
        await db.run('DELETE FROM operatsii_marshruta WHERE id_oper = ?', [idOper]);
        await db.run('COMMIT');

        wsManager.notifyDataChange('operatsii_marshruta', 'delete', idOper);
        wsManager.notifyDataChange('fakt_marshruta', 'bulk_delete', op.id_det);
        send(res, 200, {
          id_oper: idOper,
          naim_oper: op.naim_oper,
          nom_shag: op.nom_shag,
          deleted_fakt: del.changes || 0
        });
      } catch (txErr) {
        await db.run('ROLLBACK');
        throw txErr;
      }
    } catch (e) {
      console.error('[meetingRoutes.DELETE_OP]', e);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // ✅ [ПОСТАВКА 224] POST_STEPS — ДОБАВЛЕНИЕ ПРОМЕЖУТОЧНОГО ПЕРЕМЕЩЕНИЯ
  // ОСНАСТКИ МЕЖДУ ПТО И КОНТРАГЕНТОМ (POST /api/meeting/steps): простой
  // интерфейс протокола совещаний вместо «Редактора маршрутов движения
  // детали». Тело: { id_gryz_poz, scenario: 'to'|'meh', naim_oper }
  // Блок работает ТОЛЬКО для направления «Фирма-поставщик (шаги
  // «Контрагент»)» [ПОСТАВКА 223 → 224: pto-направление удалено как
  // неверное]: текущий шаг партии обязан быть «Контрагент», после него
  // создаётся пара шагов:
  //   №k+1 «ПТО» (получение, входящий тип сценария) — с выбранной операцией
  //   (выполняет ПТО);
  //   №k+2 «Контрагент» (отправка, исходящий тип) — возврат исполнителю.
  // ПРАВИЛО (сохранено с [ПОСТАВКА 223]): последний шаг маршрута всегда —
  // возврат на ПТО с типом IN_GOOD (= все операции контрагента выполнены;
  // на этом шаге ПТО могут быть добавлены операции мех. обработки, ТО и др.
  // — ПТО завершает изготовление по договорённости, нужно для контроля).
  // Если после вставки пары последний шаг маршрута не «ПТО»+IN_GOOD —
  // финальный шаг добавляется.
  // Шаги после текущего сдвигаются (renumber), существующие шаги, партии
  // и факты не изменяются. Операция берётся из справочника «Категории и
  // операции» ([ПОСТАВКА 221]) и проверяется на принадлежность категориям
  // сценария; типы перевозки — стандартные (см. MOVE_SCENARIOS).
  // ========================================================================
  async POST_STEPS(req, res) {
    try {
      const d = await parseBody(req);
      const gpId = d.id_gryz_poz;
      const scenario = MOVE_SCENARIOS[d.scenario];
      const naim = normStr(d.naim_oper);
      if (!gpId) return send(res, 400, { error: 'id_gryz_poz обязателен' });
      if (!scenario) {
        return send(res, 400, { error: `Неизвестный сценарий: ${d.scenario} (допустимо: ${Object.keys(MOVE_SCENARIOS).join(', ')})` });
      }
      if (!naim) return send(res, 400, { error: 'naim_oper обязателен' });

      // 1. Партия (та же выборка, что у карточки) → текущий шаг и позиция плана
      const rows = await db.all(BATCH_BASE_SQL + ' AND gp.id = ?', [gpId]);
      const batch = rows[0];
      if (!batch) {
        return send(res, 404, { error: 'Партия не найдена среди доставленных (рейс ещё не доставлен или партия удалена)' });
      }

      // 2. Блок — только для направления «Фирма-поставщик»: шаг «Контрагент»
      // [ПОСТАВКА 224] pto-направление («Контрагент → ПТО») удалено как
      // неверное; для шага «ПТО» перемещение не создаётся
      if (batch.exec_shag !== 'Контрагент') {
        return send(res, 400, {
          error: `Промежуточное перемещение создаётся только для партий на шагах «Контрагент» (направление «Фирма-поставщик»); ` +
            `текущий шаг №${batch.nom_shag} — «${batch.exec_shag}»`
        });
      }

      // 3. Операция — из справочника «Категории и операции» и в категории сценария
      const opRow = await db.get(`
        SELECT n.naimenovanie, c.naimenovanie AS cat_name
          FROM oper_names n
          JOIN oper_categories c ON c.id_kategorii = n.id_kategorii
         WHERE n.naimenovanie = ?
         ORDER BY n.sort LIMIT 1
      `, [naim]);
      if (!opRow) {
        return send(res, 400, { error: `Операция «${naim}» не найдена в справочнике «Категории и операции»` });
      }
      if (!scenario.cats.includes(opRow.cat_name)) {
        return send(res, 400, {
          error: `Операция «${naim}» относится к категории «${opRow.cat_name}», а сценарий «${scenario.label}» допускает категории: ${scenario.cats.join(', ')}`
        });
      }

      // 4. Типы перевозки сценария: у шага «ПТО» — Входящая (учёт −1),
      // у шага «Контрагент» — Исходящая (учёт +1)
      const tpOper = await db.get('SELECT * FROM transport_types WHERE id_tipa = ?', [scenario.tpOper]);
      if (!tpOper) return send(res, 400, { error: `Тип перевозки не найден: ${scenario.tpOper}` });
      if (Number(tpOper.uchet_v_ostatke) !== -1) {
        return send(res, 400, { error: `Тип «${tpOper.nazvanie_operatsii}» не является входящим — проверьте справочник типов` });
      }
      const tpBack = await db.get('SELECT * FROM transport_types WHERE id_tipa = ?', [scenario.tpBack]);
      if (!tpBack) return send(res, 400, { error: `Тип перевозки не найден: ${scenario.tpBack}` });
      if (Number(tpBack.uchet_v_ostatke) !== 1) {
        return send(res, 400, { error: `Тип «${tpBack.nazvanie_operatsii}» не является исходящим — проверьте справочник типов` });
      }

      const idDet = batch.plan_id;
      const k = Number(batch.nom_shag);

      // 5. Транзакция: сдвиг шагов после текущего на +2, вставка пары,
      //    затем ПРАВИЛО последнего шага (возврат на ПТО + IN_GOOD)
      await db.run('BEGIN IMMEDIATE');
      try {
        const shifted = await db.all(
          'SELECT id_shag, nom_shag FROM shagi_marshruta WHERE id_det = ? AND nom_shag > ? ORDER BY nom_shag DESC',
          [idDet, k]
        );
        for (const s of shifted) {
          await db.run('UPDATE shagi_marshruta SET nom_shag = ? WHERE id_shag = ?', [s.nom_shag + 2, s.id_shag]);
        }

        // №k+1 «ПТО» (получение) — деталь поступает на ПТО, выполняется операция
        const idShagOper = generateId('SHG');
        await db.run(
          `INSERT INTO shagi_marshruta (id_shag, id_det, nom_shag, exec_shag, comm_shag, id_tipa_perevozki)
           VALUES (?,?,?,?,?,?)`,
          [idShagOper, idDet, k + 1, 'ПТО', `Перемещение в ПТО (${scenario.label}): операция «${naim}»`, scenario.tpOper]
        );
        const idOper = await createOperationWithBackfill(db, wsManager, idShagOper, naim, idDet);

        // №k+2 «Контрагент» (отправка) — после операции деталь уходит исполнителю
        const idShagBack = generateId('SHG');
        await db.run(
          `INSERT INTO shagi_marshruta (id_shag, id_det, nom_shag, exec_shag, comm_shag, id_tipa_perevozki)
           VALUES (?,?,?,?,?,?)`,
          [idShagBack, idDet, k + 2, 'Контрагент', `Возврат исполнителю после ${scenario.label} (перемещение с совещания)`, scenario.tpBack]
        );

        // ПРАВИЛО: последний шаг маршрута — «ПТО» + IN_GOOD «Получение готовой
        // продукции» (все операции контрагента выполнены; на шаге ПТО далее
        // могут быть добавлены операции — ПТО завершает изготовление).
        // Если последний шаг не соответствует — добавляем финальный.
        const last = await db.get(
          'SELECT id_shag, nom_shag, exec_shag, id_tipa_perevozki FROM shagi_marshruta WHERE id_det = ? ORDER BY nom_shag DESC LIMIT 1',
          [idDet]
        );
        let appendedFinal = null;
        if (!last || last.exec_shag !== 'ПТО' || last.id_tipa_perevozki !== 'IN_GOOD') {
          const nomFinal = last ? last.nom_shag + 1 : k + 3;
          const idShagFinal = generateId('SHG');
          await db.run(
            `INSERT INTO shagi_marshruta (id_shag, id_det, nom_shag, exec_shag, comm_shag, id_tipa_perevozki)
             VALUES (?,?,?,?,?,?)`,
            [idShagFinal, idDet, nomFinal, 'ПТО', 'Возврат готовой детали на ПТО — последний шаг маршрута (операции контрагента выполнены; далее возможны операции ПТО: мех. обработка, ТО и др.)', 'IN_GOOD']
          );
          appendedFinal = { id_shag: idShagFinal, nom_shag: nomFinal };
        }
        await db.run('COMMIT');

        wsManager.notifyDataChange('shagi_marshruta', 'add', idShagOper);
        wsManager.notifyDataChange('shagi_marshruta', 'add', idShagBack);
        if (appendedFinal) wsManager.notifyDataChange('shagi_marshruta', 'add', appendedFinal.id_shag);
        shifted.forEach(s => wsManager.notifyDataChange('shagi_marshruta', 'update', s.id_shag));
        if (idOper) wsManager.notifyDataChange('operatsii_marshruta', 'add', idOper);

        send(res, 201, {
          id_shag_oper: idShagOper,               // шаг «ПТО» с операцией
          id_shag_back: idShagBack,               // шаг «Контрагент» (возврат)
          nom_oper: k + 1,
          nom_back: k + 2,
          exec_oper: 'ПТО',
          exec_back: 'Контрагент',
          naim_oper: naim,
          tp_oper: `${scenario.tpOper} «${tpOper.nazvanie_operatsii}»`,
          tp_back: `${scenario.tpBack} «${tpBack.nazvanie_operatsii}»`,
          shifted: shifted.length,
          appended_final: appendedFinal           // null | { id_shag, nom_shag }
        });
      } catch (txErr) {
        await db.run('ROLLBACK');
        throw txErr;
      }
    } catch (e) {
      console.error('[meetingRoutes.POST_STEPS]', e);
      send(res, 500, { error: e.message });
    }
  },

  // ========================================================================
  // Fallback-делегаты: если диспетчер сервера резолвит /api/meeting/<action>
  // как обычный POST/PUT с «id» = action (а не METHOD_<ACTION>), вызовы
  // всё равно попадают в нужную логику.
  // ========================================================================
  async PUT(req, res) {
    const seg = (req.url || '').split('?')[0].split('/').filter(Boolean);
    if (seg[2] === 'fakt') return this.PUT_FAKT(req, res);
    return send(res, 400, { error: 'Неизвестный PUT-адрес: ' + req.url });
  },
  async POST(req, res) {
    const seg = (req.url || '').split('?')[0].split('/').filter(Boolean);
    if (seg[2] === 'op') return this.POST_OP(req, res);
    if (seg[2] === 'steps') return this.POST_STEPS(req, res);   // ✅ [ПОСТАВКА 222]
    return send(res, 400, { error: 'Неизвестный POST-адрес: ' + req.url });
  },
  async DELETE(req, res) {
    const seg = (req.url || '').split('?')[0].split('/').filter(Boolean);
    if (seg[2] === 'op') return this.DELETE_OP(req, res, new URL(req.url, 'http://x'));   // ✅ [ПОСТАВКА 222]
    return send(res, 400, { error: 'Неизвестный DELETE-адрес: ' + req.url });
  }
});
