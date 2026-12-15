const { parseBody, send, generateId } = require('../utils');

// ============================================================
// РОУТЫ: ШАГИ И ОПЕРАЦИИ МАРШРУТА (шаблоны)
// Адаптировано под финальную схему БД:
//   - shagi_marshruta БЕЗ ids_oper (операции — дочерние строки
//     operatsii_marshruta с FK id_shag ON DELETE CASCADE);
//   - operatsii_marshruta БЕЗ stat_oper/дат (шаблон: только
//     id_oper, id_shag, naim_oper — статус и даты живут в
//     fakt_marshruta по связке партия × операция);
//   - шаг с 0 операций — валиден (факт только по transport_oper);
//   - при добавлении операции выполняется бэкфилл строк
//     fakt_marshruta ('ожидание') для уже существующих партий;
//   - ✅ v3 ЦЕЛОСТНОСТЬ: добавление операции в шаг, завершённый фактом
//     хотя бы у одной партии этой позиции, БЛОКИРУЕТСЯ (409) —
//     новая операция стала бы «последней» (rowid) и сделала бы
//     завершённые партии «не готовыми к отправке» задним числом;
//     операции в начатый шаг добавляются со страницы «Протокол
//     совещаний» (meetingRoutes.js, POST_OP с тем же guard'ом);
//   - удаление шаблонов с фактами и/или планами перевозок
//     блокируется с кодом 409 (FK без CASCADE);
//   - validateFk: ссылки проверяются на уровне приложения
//     (Манифест v2.0, FK-правило).
// ============================================================

module.exports = (db, wsManager) => ({
  // ===== ЗАГРУЗКА МАРШРУТА ДЕТАЛИ =====
  async GET_ROUTE(req, res, url) {
    const detId = url.searchParams.get('detId');
    if (!detId) return send(res, 400, { error: 'detId не указан' });

    try {
      const steps = await db.all(
        'SELECT * FROM shagi_marshruta WHERE id_det = ? ORDER BY nom_shag',
        [detId]
      );

      // Операции берём напрямую по FK id_shag (не по строке-списку):
      // порядок — по номеру шага, внутри шага — по порядку создания (rowid).
      const operations = await db.all(
        `SELECT o.id_oper, o.id_shag, o.naim_oper
           FROM operatsii_marshruta o
           JOIN shagi_marshruta s ON o.id_shag = s.id_shag
          WHERE s.id_det = ?
          ORDER BY s.nom_shag, o.rowid`,
        [detId]
      );

      send(res, 200, { steps, operations });
    } catch (e) {
      send(res, 500, { error: e.message });
    }
  },

  // ===== ДОБАВИТЬ ШАГ (с опциональной первой операцией) =====
  async POST_SHAG(req, res) {
    const d = await parseBody(req);
    if (!d.id_det || !d.nom_shag) {
      return send(res, 400, { error: 'id_det и nom_shag обязательны' });
    }
    if (!d.id_tipa_perevozki) {
      return send(res, 400, { error: 'id_tipa_perevozki обязателен' });
    }
    if (!d.exec_shag) {
      return send(res, 400, { error: 'exec_shag обязателен' });
    }

    const idShag = generateId('SHG');

    try {
      // validateFk: позиция плана и тип перевозки должны существовать
      const plan = await db.get('SELECT id FROM plan WHERE id = ?', [d.id_det]);
      if (!plan) return send(res, 400, { error: 'Позиция плана не найдена: ' + d.id_det });
      const tp = await db.get('SELECT id_tipa FROM transport_types WHERE id_tipa = ?', [d.id_tipa_perevozki]);
      if (!tp) return send(res, 400, { error: 'Тип перевозки не найден: ' + d.id_tipa_perevozki });

      await db.run(
        `INSERT INTO shagi_marshruta (id_shag, id_det, nom_shag, exec_shag, comm_shag, id_tipa_perevozki)
         VALUES (?,?,?,?,?,?)`,
        [idShag, d.id_det, d.nom_shag, d.exec_shag, d.comm_shag || '', d.id_tipa_perevozki]
      );

      // Первая операция опциональна: шаг только с перевозкой допустим
      // (факт по нему ведётся через transport_oper).
      let idOper = null;
      if (d.naim_oper) {
        idOper = await this._createOperation(idShag, d.naim_oper, d.id_det);
      }

      wsManager.notifyDataChange('shagi_marshruta', 'add', idShag);
      if (idOper) wsManager.notifyDataChange('operatsii_marshruta', 'add', idOper);
      send(res, 201, { id_shag: idShag, id_oper: idOper });
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== ОБНОВИТЬ ШАГ =====
  // id_det и nom_shag не редактируются: привязка к детали неизменна,
  // нумерация меняется только через POST_SWAP.
  async PUT_SHAG(req, res) {
    const idShag = req.url.split('/')[3];
    if (!idShag) return send(res, 400, { error: 'ID шага не указан' });
    const d = await parseBody(req);

    try {
      const shag = await db.get('SELECT * FROM shagi_marshruta WHERE id_shag=?', [idShag]);
      if (!shag) return send(res, 404, { error: 'Шаг не найден' });

      if (d.id_tipa_perevozki) {
        const tp = await db.get('SELECT id_tipa FROM transport_types WHERE id_tipa = ?', [d.id_tipa_perevozki]);
        if (!tp) return send(res, 400, { error: 'Тип перевозки не найден: ' + d.id_tipa_perevozki });
      }

      await db.run(
        `UPDATE shagi_marshruta
            SET exec_shag=?, comm_shag=?, id_tipa_perevozki=?
          WHERE id_shag=?`,
        [
          d.exec_shag || shag.exec_shag,
          d.comm_shag || '',
          d.id_tipa_perevozki || shag.id_tipa_perevozki,
          idShag
        ]
      );
      wsManager.notifyDataChange('shagi_marshruta', 'update', idShag);
      send(res, 200, { ok: true });
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== УДАЛИТЬ ШАГ =====
  async DELETE_SHAG(req, res) {
    const idShag = req.url.split('/')[3];
    if (!idShag) return send(res, 400, { error: 'ID шага не указан' });

    try {
      const shag = await db.get('SELECT * FROM shagi_marshruta WHERE id_shag=?', [idShag]);
      if (!shag) return send(res, 404, { error: 'Шаг не найден' });

      // Блокировка 1: этап используется в плане перевозок (FK без CASCADE)
      const usedInPlan = await db.get(
        'SELECT COUNT(*) AS n FROM plan_perevozok WHERE id_shag = ?',
        [idShag]
      );
      if (usedInPlan.n > 0) {
        return send(res, 409, {
          error: `Этап используется в плане перевозок (${usedInPlan.n} записей plan_perevozok). Сначала удалите связанные перевозки.`
        });
      }

      // Блокировка 2: по операциям этапа есть факты (FK fakt_marshruta → operatsii_marshruta без CASCADE)
      const facts = await db.get(
        `SELECT COUNT(*) AS n
           FROM fakt_marshruta fm
           JOIN operatsii_marshruta o ON fm.id_oper = o.id_oper
          WHERE o.id_shag = ?`,
        [idShag]
      );
      if (facts.n > 0) {
        return send(res, 409, {
          error: `По операциям этапа есть записи факта (${facts.n} в fakt_marshruta). Удаление невозможно.`
        });
      }

      // Операции удаляются каскадом (FK id_shag ON DELETE CASCADE)
      await db.run('DELETE FROM shagi_marshruta WHERE id_shag=?', [idShag]);
      wsManager.notifyDataChange('shagi_marshruta', 'delete', idShag);

      await this._renumberSteps(shag.id_det);
      send(res, 200, { ok: true });
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== ДОБАВИТЬ ОПЕРАЦИЮ К ШАГУ =====
  async POST_OPER(req, res) {
    const d = await parseBody(req);
    if (!d.id_shag || !d.naim_oper) {
      return send(res, 400, { error: 'id_shag и naim_oper обязательны' });
    }

    try {
      const shag = await db.get('SELECT * FROM shagi_marshruta WHERE id_shag=?', [d.id_shag]);
      if (!shag) return send(res, 404, { error: 'Шаг не найден' });

      // ✅ v3 ЦЕЛОСТНОСТЬ: завершённые фактом партии этой позиции на этом шаге.
      // Доставка не проверяется: подтверждённый факт завершения — уже
      // завершённый шаг, независимо от того, вывезена партия или ждёт отправки.
      const completed = await db.all(`
        SELECT gp.id, t.nomer_reisa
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
      `, [shag.id_det, shag.id_shag]);
      if (completed.length > 0) {
        return send(res, 409, {
          error: `Нельзя добавить операцию: шаг №${shag.nom_shag} уже завершён фактом ` +
                 `для ${completed.length} парт. этой позиции` +
                 (completed[0].nomer_reisa ? ` (например, партия из рейса «${completed[0].nomer_reisa}»)` : '') +
                 `. Новая операция стала бы последней в шаге и сделала бы эти партии ` +
                 `«не готовыми к отправке» задним числом. Добавляйте операции в начатый шаг ` +
                 `со страницы «Протокол совещаний».`
        });
      }

      const idOper = await this._createOperation(d.id_shag, d.naim_oper, shag.id_det);

      wsManager.notifyDataChange('operatsii_marshruta', 'add', idOper);
      wsManager.notifyDataChange('shagi_marshruta', 'update', d.id_shag);
      send(res, 201, { id_oper: idOper });
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== ОБНОВИТЬ ОПЕРАЦИЮ =====
  // В шаблоне операции правится только наименование: статус и даты
  // принадлежат факту (fakt_marshruta) и редактируются там.
  async PUT_OPER(req, res) {
    const idOper = req.url.split('/')[3];
    if (!idOper) return send(res, 400, { error: 'ID операции не указан' });
    const d = await parseBody(req);

    try {
      const op = await db.get('SELECT * FROM operatsii_marshruta WHERE id_oper=?', [idOper]);
      if (!op) return send(res, 404, { error: 'Операция не найдена' });

      if (!d.naim_oper) return send(res, 400, { error: 'naim_oper обязателен' });

      // Переименование автоматически отражается на всех фактах через JOIN
      await db.run(
        'UPDATE operatsii_marshruta SET naim_oper=? WHERE id_oper=?',
        [d.naim_oper, idOper]
      );
      wsManager.notifyDataChange('operatsii_marshruta', 'update', idOper);
      send(res, 200, { ok: true });
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== УДАЛИТЬ ОПЕРАЦИЮ =====
  async DELETE_OPER(req, res) {
    const idOper = req.url.split('/')[3];
    if (!idOper) return send(res, 400, { error: 'ID операции не указан' });

    try {
      const op = await db.get('SELECT * FROM operatsii_marshruta WHERE id_oper=?', [idOper]);
      if (!op) return send(res, 404, { error: 'Операция не найдена' });

      // FK fakt_marshruta → operatsii_marshruta без CASCADE:
      // операция с фактами удалению не подлежит
      const facts = await db.get(
        'SELECT COUNT(*) AS n FROM fakt_marshruta WHERE id_oper = ?',
        [idOper]
      );
      if (facts.n > 0) {
        return send(res, 409, {
          error: `По операции есть записи факта (${facts.n} в fakt_marshruta). Удаление невозможно.`
        });
      }

      await db.run('DELETE FROM operatsii_marshruta WHERE id_oper=?', [idOper]);
      wsManager.notifyDataChange('operatsii_marshruta', 'delete', idOper);

      // ⚠️ ВАЖНО: пустой шаг НЕ удаляем. Шаг с 0 операций валиден
      // (факт ведётся только по transport_oper), его тип перевозки
      // и исполнитель остаются частью маршрута.
      wsManager.notifyDataChange('shagi_marshruta', 'update', op.id_shag);
      send(res, 200, { ok: true });
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== ПЕРЕМЕСТИТЬ ШАГ =====
  async POST_SWAP(req, res) {
    const d = await parseBody(req);
    if (!d.id_det || !d.id_shag1 || !d.id_shag2) {
      return send(res, 400, { error: 'id_det, id_shag1, id_shag2 обязательны' });
    }

    try {
      const shag1 = await db.get('SELECT nom_shag FROM shagi_marshruta WHERE id_shag=?', [d.id_shag1]);
      const shag2 = await db.get('SELECT nom_shag FROM shagi_marshruta WHERE id_shag=?', [d.id_shag2]);
      if (!shag1 || !shag2) return send(res, 404, { error: 'Шаги не найдены' });

      await db.run('UPDATE shagi_marshruta SET nom_shag=? WHERE id_shag=?', [shag2.nom_shag, d.id_shag1]);
      await db.run('UPDATE shagi_marshruta SET nom_shag=? WHERE id_shag=?', [shag1.nom_shag, d.id_shag2]);

      wsManager.notifyDataChange('shagi_marshruta', 'update', d.id_shag1);
      wsManager.notifyDataChange('shagi_marshruta', 'update', d.id_shag2);
      send(res, 200, { ok: true });
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== ПОЗИЦИИ ПЛАНА БЕЗ МАРШРУТА =====
  // Список для кнопки массового создания маршрутов на route-editor.html
  async GET_MISSING(req, res) {
    try {
      const rows = await db.all(`
        SELECT p.id,
               o.nomer_chertezha,
               o.naimenovanie AS osn_naimenovanie
          FROM plan p
          JOIN osnastka o ON o.id = p.id_osnastka
         WHERE NOT EXISTS (SELECT 1 FROM shagi_marshruta s WHERE s.id_det = p.id)
         ORDER BY o.nomer_chertezha
      `);
      send(res, 200, rows);
    } catch (e) {
      send(res, 500, { error: e.message });
    }
  },

  // ===== МАССОВОЕ СОЗДАНИЕ СТАНДАРТНЫХ МАРШРУТОВ =====
  // Для всех позиций плана, у которых ещё нет маршрута, создаётся
  // стандартная пара этапов аутсорсинга:
  //   Шаг 1: «Контрагент» (отправка) — ПТО отправляет контрагенту заготовку,
  //          тип перевозки OUT_BL «Отправка заготовки»,
  //          первая операция «Механическая обработка» (стандартная
  //          предустановленная категория операций из routeSteps.js);
  //   Шаг 2: «ПТО» (получение) — контрагент возвращает готовую деталь,
  //          тип перевозки IN_GOOD «Получение готовой продукции».
  // Типы перевозок и операцию можно переопределить в теле запроса
  // (tp_out_id / tp_in_id / oper_naim; oper_naim = '' → шаг без операции).
  // Всё выполняется в одной транзакции: либо созданы все маршруты,
  // либо ни одного.
  async POST_BULK_STANDARD(req, res) {
    const d = await parseBody(req);

    // Стандартные предустановленные значения (seed справочника transport_types)
    const tpOutId  = d.tp_out_id  || 'OUT_BL';
    const tpInId   = d.tp_in_id   || 'IN_GOOD';
    const operNaim = typeof d.oper_naim === 'string' ? d.oper_naim.trim() : 'Механическая обработка';

    try {
      // Валидация типа перевозки отправки: должен быть Исходящим
      // (учёт в остатке = 1), чтобы шаг проходил фильтр
      // «Контрагент (отправка)» на клиенте
      const tpOut = await db.get('SELECT * FROM transport_types WHERE id_tipa = ?', [tpOutId]);
      if (!tpOut) return send(res, 400, { error: 'Тип перевозки (отправка) не найден: ' + tpOutId });
      if (Number(tpOut.uchet_v_ostatke) !== 1) {
        return send(res, 400, {
          error: `Тип «${tpOut.nazvanie_operatsii}» не является исходящим (учёт в остатке = ${tpOut.uchet_v_ostatke}). Выберите тип с флагом «отправка».`
        });
      }

      // Валидация типа перевозки получения: должен быть Входящим (-1)
      const tpIn = await db.get('SELECT * FROM transport_types WHERE id_tipa = ?', [tpInId]);
      if (!tpIn) return send(res, 400, { error: 'Тип перевозки (получение) не найден: ' + tpInId });
      if (Number(tpIn.uchet_v_ostatke) !== -1) {
        return send(res, 400, {
          error: `Тип «${tpIn.nazvanie_operatsii}» не является входящим (учёт в остатке = ${tpIn.uchet_v_ostatke}). Выберите тип с флагом «получение».`
        });
      }

      // Позиции плана без единого этапа маршрута
      const positions = await db.all(`
        SELECT p.id
          FROM plan p
         WHERE NOT EXISTS (SELECT 1 FROM shagi_marshruta s WHERE s.id_det = p.id)
         ORDER BY p.id
      `);

      if (positions.length === 0) {
        return send(res, 200, {
          created: 0, operations: 0,
          message: 'Все позиции плана уже имеют маршрут движения'
        });
      }

      await db.run('BEGIN IMMEDIATE');
      try {
        let createdOps = 0;
        for (const pos of positions) {
          // Шаг 1: отправка заготовки контрагенту (ПТО → контрагент)
          const idShagOut = generateId('SHG');
          await db.run(
            `INSERT INTO shagi_marshruta (id_shag, id_det, nom_shag, exec_shag, comm_shag, id_tipa_perevozki)
             VALUES (?,?,?,?,?,?)`,
            [idShagOut, pos.id, 1, 'Контрагент', 'Отправка заготовки контрагенту', tpOutId]
          );

          // Стандартная операция механической обработки (создаётся через
          // единый helper: при наличии партий выполнит бэкфилл fakt_marshruta)
          if (operNaim) {
            await this._createOperation(idShagOut, operNaim, pos.id);
            createdOps++;
          }

          // Шаг 2: возврат готовой детали (контрагент → ПТО)
          const idShagIn = generateId('SHG');
          await db.run(
            `INSERT INTO shagi_marshruta (id_shag, id_det, nom_shag, exec_shag, comm_shag, id_tipa_perevozki)
             VALUES (?,?,?,?,?,?)`,
            [idShagIn, pos.id, 2, 'ПТО', 'Возврат готовой детали от контрагента', tpInId]
          );
        }
        await db.run('COMMIT');

        // Одиночное групповое уведомление вместо потока по каждой строке:
        // клиент перезагрузит открытый маршрут один раз
        wsManager.notifyDataChange('shagi_marshruta', 'batch_add', 'bulk');
        if (createdOps > 0) {
          wsManager.notifyDataChange('operatsii_marshruta', 'batch_add', 'bulk');
        }

        send(res, 200, {
          created: positions.length,
          operations: createdOps,
          tp_out: tpOut.nazvanie_operatsii,
          tp_in: tpIn.nazvanie_operatsii,
          oper: operNaim || null
        });
      } catch (txErr) {
        await db.run('ROLLBACK').catch(() => {});
        throw txErr;
      }
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== СТРОКИ-ЭТАПЫ: ПРОЕКЦИЯ СУЩЕСТВУЮЩЕГО МАРШРУТА В СТРОКИ =====
  // GET /api/routes/rows-etalon?detId=... — для вкладки «Строки-этапы»:
  // шаги маршрута группируются в пары «отправка (Контрагент) → получение (ПТО)».
  // Никаких данных не создаёт/не меняет — чистая проекция (шаг + операции шага).
  async GET_ROWS_ETALON(req, res, url) {
    const detId = url.searchParams.get('detId');
    if (!detId) return send(res, 400, { error: 'detId не указан' });

    try {
      const steps = await db.all(
        'SELECT * FROM shagi_marshruta WHERE id_det = ? ORDER BY nom_shag',
        [detId]
      );
      if (steps.length === 0) return send(res, 200, { rows: [], complete: false });

      // ✅ [ПОСТАВКА 229] фразы справочника transport_types для каждого шага:
      // колонки «Отправка»/«Возврат» берут РЕАЛЬНУЮ фразу справочника
      // (пользователь мог её отредактировать), а не жёсткий словарь клиента
      const ttypes = await db.all('SELECT id_tipa, nazvanie_operatsii FROM transport_types');
      const tpName = new Map(ttypes.map(t => [t.id_tipa, t.nazvanie_operatsii]));

      const operations = await db.all(
        `SELECT o.id_oper, o.id_shag, o.naim_oper
           FROM operatsii_marshruta o
           JOIN shagi_marshruta s ON o.id_shag = s.id_shag
          WHERE s.id_det = ?
          ORDER BY s.nom_shag, o.rowid`,
        [detId]
      );
      const opsByStep = new Map();
      for (const op of operations) {
        if (!opsByStep.has(op.id_shag)) opsByStep.set(op.id_shag, []);
        opsByStep.get(op.id_shag).push({ id_oper: op.id_oper, naim_oper: op.naim_oper });
      }

      // Группировка: шаг «Контрагент» открывает строку, следующий «ПТО» закрывает.
      // Нестандартные маршруты (два подряд «Контрагент» и т.п.) не ломают проекцию:
      // непарный шаг попадает в строку-хвост с пометкой irregular.
      const rows = [];
      let current = null;
      for (const s of steps) {
        const ops = opsByStep.get(s.id_shag) || [];
        if (s.exec_shag === 'Контрагент') {
          if (current) rows.push(current); // непарная отправка — фиксируем хвост
          current = {
            nom_row: rows.length + 1,
            shag_out: s.nom_shag, id_shag_out: s.id_shag,
            tp_out: s.id_tipa_perevozki, comm_out: s.comm_shag || '',
            oper_exec: ops.map(o => o.naim_oper),
            shag_in: null, id_shag_in: null, tp_in: null, oper_pto: [], comm_in: '',
            irregular: false
          };
        } else if (current) {
          current.shag_in = s.nom_shag;
          current.id_shag_in = s.id_shag;
          current.tp_in = s.id_tipa_perevozki;
          current.comm_in = s.comm_shag || '';
          current.oper_pto = ops.map(o => o.naim_oper);
          rows.push(current);
          current = null;
        } else {
          // «ПТО» без предшествующей отправки — хвост с пометкой
          rows.push({
            nom_row: rows.length + 1,
            shag_out: null, id_shag_out: null, tp_out: null, comm_out: '',
            oper_exec: [], shag_in: s.nom_shag, id_shag_in: s.id_shag,
            tp_in: s.id_tipa_perevozki, comm_in: s.comm_shag || '',
            oper_pto: ops.map(o => o.naim_oper),
            irregular: true
          });
        }
      }
      if (current) { // маршрут кончился отправкой — незавершённая строка
        current.irregular = true;
        rows.push(current);
      }

      // ✅ [ПОСТАВКА 229] к каждой строке — фразы справочника transport_types
      // (tp_out_name / tp_in_name): клиент НЕ хранит жёстких фраз, колонки
      // «Отправка»/«Возврат» формируются из этих фраз
      for (const r of rows) {
        r.tp_out_name = r.tp_out ? (tpName.get(r.tp_out) || r.tp_out) : null;
        r.tp_in_name  = r.tp_in  ? (tpName.get(r.tp_in)  || r.tp_in)  : null;
      }

      const last = steps[steps.length - 1];
      send(res, 200, {
        rows,
        complete: last.exec_shag === 'ПТО' && last.id_tipa_perevozki === 'IN_GOOD'
      });
    } catch (e) {
      send(res, 500, { error: e.message });
    }
  },

  // ===== СТРОКИ-ЭТАПЫ: СОЗДАНИЕ ПАРЫ ШАГОВ ОДНИМ ЗАПРОСОМ =====
  // POST /api/routes/rows — вкладка «Строки-этапы» (пользовательский режим).
  // Тело: id_det, vozvrat ('in_good'|'in_to'|'in_pf'),
  //        oper_exec[] — операции контрагента (на шаге отправки),
  //        oper_pto[]  — операции ПТО (на шаге получения),
  //        comm_shag   — комментарий обоих шагов.
  // Правила (см. записку «Редактор маршрутов: строка-этап»):
  //   - исполнители не передаются: шаг 1 всегда «Контрагент», шаг 2 всегда «ПТО»;
  //   - тип получения = IN_GOOD / IN_TO / IN_PF по vozvrat;
  //   - тип отправки = OUT_BL, если это первый шаг маршрута, иначе связан
  //     с типом возврата предыдущей строки: после ТО → OUT_TO, после
  //     ПТО-этапа (IN_PF) → OUT_PF (для первой строки, если шагов ещё
  //     нет, — OUT_BL);
  //   - финал: последний шаг маршрута обязан быть «ПТО» + IN_GOOD —
  //     строка с vozvrat='in_good' завершает маршрут, строка с in_to/in_pf
  //     оставляет маршрут незавершённым (готовность к следующей строке);
  //   - операция добавляется в уже завершённый фактом шаг — 409 (guard
  //     POST_OPER); здесь шаги создаются новые, но тот же принцип защиты
  //     применяется к существующим партиям автоматически: новые операции
  //     получают бэкфилл fakt_marshruta('ожидание') через _createOperation.
  async POST_ROWS(req, res) {
    const d = await parseBody(req);
    if (!d.id_det) return send(res, 400, { error: 'id_det обязателен' });

    const VOZVRAT = {
      in_good: { tpIn: 'IN_GOOD', tpOutNext: null,      label: 'Готовая продукция' },
      in_to:   { tpIn: 'IN_TO',   tpOutNext: 'OUT_TO',   label: 'Полуфабрикат на ТО' },
      in_pf:   { tpIn: 'IN_PF',   tpOutNext: 'OUT_PF',   label: 'Полуфабрикат на мех.этап' }
    };
    const vozvratKey = String(d.vozvrat || '').toLowerCase();
    const v = VOZVRAT[vozvratKey];
    if (!v) {
      return send(res, 400, { error: "vozvrat обязателен: 'in_good' | 'in_to' | 'in_pf'" });
    }

    const cleanArr = (a) => Array.isArray(a)
      ? a.map(x => String(x || '').trim()).filter(Boolean)
      : [];
    const operExec = cleanArr(d.oper_exec);
    const operPto  = cleanArr(d.oper_pto);

    try {
      // Валидация справочников: позиция плана, типы перевозок, операции
      const plan = await db.get('SELECT id FROM plan WHERE id = ?', [d.id_det]);
      if (!plan) return send(res, 400, { error: 'Позиция плана не найдена: ' + d.id_det });

      for (const tpId of [v.tpIn]) {
        const tp = await db.get('SELECT * FROM transport_types WHERE id_tipa = ?', [tpId]);
        if (!tp) return send(res, 400, { error: 'Тип перевозки не найден: ' + tpId });
        if (Number(tp.uchet_v_ostatke) !== -1) {
          return send(res, 400, { error: `Тип «${tp.nazvanie_operatsii}» не является входящим (получением).` });
        }
      }

      // Все операции должны существовать в справочнике oper_names
      const knownOps = new Set(
        (await db.all('SELECT naimenovanie FROM oper_names')).map(r => r.naimenovanie)
      );
      for (const op of [...operExec, ...operPto]) {
        if (!knownOps.has(op)) {
          return send(res, 400, { error: 'Операция отсутствует в справочнике: ' + op });
        }
      }

      // Текущее состояние маршрута: число шагов и тип последнего получения
      const steps = await db.all(
        'SELECT id_shag, nom_shag, exec_shag, id_tipa_perevozki FROM shagi_marshruta WHERE id_det=? ORDER BY nom_shag',
        [d.id_det]
      );
      const last = steps[steps.length - 1];

      // Тип отправки этой строки: первый шаг → OUT_BL; иначе связка с
      // типом возврата предыдущей строки (после ТО → OUT_TO, после ПТО-этапа → OUT_PF)
      let tpOutId;
      if (!last) {
        tpOutId = 'OUT_BL';
      } else if (last.id_tipa_perevozki === 'IN_TO') {
        tpOutId = 'OUT_TO';
      } else if (last.id_tipa_perevozki === 'IN_PF') {
        tpOutId = 'OUT_PF';
      } else if (last.id_tipa_perevozki === 'IN_GOOD') {
        return send(res, 409, {
          error: 'Маршрут уже завершён получением готовой продукции (IN_GOOD). Добавление строк невозможно — отредактируйте существующие шаги во вкладке «Шаги маршрута».'
        });
      } else {
        // нестандартный хвост (OUT_*): продолжаем отправкой полуфабриката
        tpOutId = 'OUT_PF';
      }
      const tpOut = await db.get('SELECT * FROM transport_types WHERE id_tipa = ?', [tpOutId]);
      if (!tpOut) return send(res, 400, { error: 'Тип перевозки не найден: ' + tpOutId });
      if (Number(tpOut.uchet_v_ostatke) !== 1) {
        return send(res, 400, { error: `Тип «${tpOut.nazvanie_operatsii}» не является исходящим (отправкой).` });
      }

      // ✅ [ПОСТАВКА 225 v2] комментарии РАЗДЕЛЬНЫЕ: у контрагента (шаг
      // отправки) и у ПТО (шаг получения) свои comm_shag; без авто-суффиксов.
      const commExec = String(d.comm_exec ?? d.comm_shag ?? '').trim();
      const commPto  = String(d.comm_pto ?? '').trim();

      const nomOut = steps.length + 1;
      const nomIn  = steps.length + 2;

      await db.run('BEGIN IMMEDIATE');
      try {
        const idShagOut = generateId('SHG');
        await db.run(
          `INSERT INTO shagi_marshruta (id_shag, id_det, nom_shag, exec_shag, comm_shag, id_tipa_perevozki)
           VALUES (?,?,?,?,?,?)`,
          [idShagOut, d.id_det, nomOut, 'Контрагент', commExec, tpOutId]
        );

        let idOperExec = null;
        for (const op of operExec) {
          idOperExec = await this._createOperation(idShagOut, op, d.id_det);
        }

        const idShagIn = generateId('SHG');
        await db.run(
          `INSERT INTO shagi_marshruta (id_shag, id_det, nom_shag, exec_shag, comm_shag, id_tipa_perevozki)
           VALUES (?,?,?,?,?,?)`,
          [idShagIn, d.id_det, nomIn, 'ПТО', commPto, v.tpIn]
        );

        let idOperPto = null;
        for (const op of operPto) {
          idOperPto = await this._createOperation(idShagIn, op, d.id_det);
        }

        await db.run('COMMIT');

        wsManager.notifyDataChange('shagi_marshruta', 'batch_add', 'rows');
        wsManager.notifyDataChange('operatsii_marshruta', 'batch_add', 'rows');

        const result = {
          id_shag_out: idShagOut, id_shag_in: idShagIn,
          nom_out: nomOut, nom_in: nomIn,
          tp_out: tpOut.nazvanie_operatsii, tp_in: v.tpIn,
          vozvrat: v.label,
          operations_created: operExec.length + operPto.length,
          route_complete: vozvratKey === 'in_good'
        };
        if (vozvratKey !== 'in_good') {
          result.message = 'Строка добавлена. Маршрут НЕ завершён: получен полуфабрикат — добавьте следующий этап или завершите возвратом готовой продукции.';
        }
        send(res, 201, result);
      } catch (txErr) {
        await db.run('ROLLBACK').catch(() => {});
        throw txErr;
      }
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== СТРОКИ-ЭТАПЫ: РЕДАКТИРОВАНИЕ СОСТАВА ОПЕРАЦИЙ И КОММЕНТАРИЕВ =====
  // PUT /api/routes/rows/:idShagOut — правка существующей строки-этапа.
  // Тело: id_det, id_shag_out, oper_exec[], oper_pto[], comm_exec, comm_pto.
  // Идентификация строки — по шагу отправки (id_shag_out из GET /api/routes/rows).
  // Типы перевозок и исполнители НЕ меняются: правится только состав операций
  // и комментарии. Guard'ы:
  //   - операция с фактами не удаляется (FK fakt_marshruta без CASCADE);
  //   - добавление операции в шаг, завершённый фактом хотя бы у одной
  //     партии, — 409 (принцип POST_OPER v3);
  //   - шаг отправки должен существовать и принадлежать этой позиции.
  async PUT_ROWS(req, res, url) {
    const idShagOut = url.pathname.split('/').pop(); // /api/routes/rows/<id>
    const d = await parseBody(req);
    if (!idShagOut || idShagOut === 'rows') {
      return send(res, 400, { error: 'ID шага отправки не указан (PUT /api/routes/rows/<id_shag_out>)' });
    }
    if (!d.id_det)  return send(res, 400, { error: 'id_det обязателен' });

    const cleanArr = (a) => Array.isArray(a)
      ? a.map(x => String(x || '').trim()).filter(Boolean)
      : [];
    const operExec = cleanArr(d.oper_exec);
    const operPto  = cleanArr(d.oper_pto);

    try {
      const shagOut = await db.get(
        'SELECT * FROM shagi_marshruta WHERE id_shag = ?', [idShagOut]
      );
      if (!shagOut) return send(res, 404, { error: 'Шаг отправки не найден: ' + idShagOut });
      if (shagOut.id_det !== d.id_det) {
        return send(res, 400, { error: 'Шаг отправки принадлежит другой позиции плана' });
      }
      if (shagOut.exec_shag !== 'Контрагент') {
        return send(res, 400, { error: 'Указанный шаг не является шагом отправки (Контрагент)' });
      }

      // Шаг получения: следующий по номеру шаг «ПТО» этой позиции
      const steps = await db.all(
        'SELECT * FROM shagi_marshruta WHERE id_det = ? ORDER BY nom_shag', [d.id_det]
      );
      const outIdx = steps.findIndex(s => s.id_shag === idShagOut);
      const shagIn = steps[outIdx + 1] && steps[outIdx + 1].exec_shag === 'ПТО'
        ? steps[outIdx + 1] : null;
      if (!shagIn) {
        return send(res, 400, { error: 'За шагом отправки не следует шаг получения (ПТО) — строка не редактируется' });
      }

      // Операции должны существовать в справочнике
      const knownOps = new Set(
        (await db.all('SELECT naimenovanie FROM oper_names')).map(r => r.naimenovanie)
      );
      for (const op of [...operExec, ...operPto]) {
        if (!knownOps.has(op)) {
          return send(res, 400, { error: 'Операция отсутствует в справочнике: ' + op });
        }
      }

      // Guard: добавление операции в шаг, завершённый фактом (принцип POST_OPER)
      // — НОВАЯ операция в завершённом шаге стала бы «последней» и сделала
      // бы завершённые партии «не готовыми к отправке» задним числом.
      const guardStep = async (idShag, nomShag) => {
        const completed = await db.get(
          `SELECT COUNT(*) AS n
             FROM gryz_poz gp
             JOIN plan_perevozok pp ON gp.id_plana = pp.id
            WHERE pp.id_shag = ?
              AND EXISTS (SELECT 1 FROM fakt_marshruta fm
                            JOIN operatsii_marshruta om ON om.id_oper = fm.id_oper
                           WHERE fm.id_gryz_poz = gp.id AND om.id_shag = ?)`,
          [idShag, idShag]
        );
        if (completed.n > 0) {
          return `шаг №${nomShag} уже завершён фактом (${completed.n} парт.) — добавление операций невозможно`;
        }
        return null;
      };

      const curOpsOut = await db.all(
        'SELECT id_oper, naim_oper FROM operatsii_marshruta WHERE id_shag = ? ORDER BY rowid', [idShagOut]
      );
      const curOpsIn = await db.all(
        'SELECT id_oper, naim_oper FROM operatsii_marshruta WHERE id_shag = ? ORDER BY rowid', [shagIn.id_shag]
      );

      // Целевое состояние по каждому шагу: что удалить / что добавить
      const planFor = (curOps, nextOps) => {
        const curNames = curOps.map(o => o.naim_oper);
        const toDelete = curOps.filter(o => !nextOps.includes(o.naim_oper));
        const toAdd = nextOps.filter(n => !curNames.includes(n));
        return { toDelete, toAdd };
      };
      const outPlan = planFor(curOpsOut, operExec);
      const inPlan  = planFor(curOpsIn, operPto);

      // Guard фактов на удаление: операция не удаляется, если по ней есть
      // РЕАЛЬНЫЕ факты — статус «выполнена»/«в работе» или проставленные
      // даты (data_fakt_start/end). Бэкфиллы «ожидание» без дат — НЕ факт:
      // это автозаготовка будущих строк (создаётся _createOperation для партий
      // из плана), она удаляется каскадно вместе с операцией.
      // [ПОСТАВКА 226] фикс бага: «добавил операцию → не могу удалить» —
      // guard считал бэкфилл «ожидание» фактом.
      const factsOnOps = async (ops) => {
        let n = 0;
        for (const o of ops) {
          const f = await db.get(
            `SELECT COUNT(*) AS n FROM fakt_marshruta
              WHERE id_oper = ?
                AND (status_operatsii != 'ожидание'
                     OR COALESCE(TRIM(data_fakt_start), '') != ''
                     OR COALESCE(TRIM(data_fakt_end), '') != '')`,
            [o.id_oper]
          );
          n += f.n;
        }
        return n;
      };
      const factsOut = await factsOnOps(outPlan.toDelete);
      const factsIn  = await factsOnOps(inPlan.toDelete);
      if (factsOut > 0 || factsIn > 0) {
        return send(res, 409, {
          error: `Удаление невозможно: по операциям строки есть записи факта с выполнением (${factsOut + factsIn}). Удалите факты или оставьте операции.`
        });
      }

      // Guard завершённых шагов на добавление
      if (outPlan.toAdd.length > 0) {
        const g = await guardStep(idShagOut, shagOut.nom_shag);
        if (g) return send(res, 409, { error: 'Нельзя добавить операцию: ' + g + '.' });
      }
      if (inPlan.toAdd.length > 0) {
        const g = await guardStep(shagIn.id_shag, shagIn.nom_shag);
        if (g) return send(res, 409, { error: 'Нельзя добавить операцию: ' + g + '.' });
      }

      const commExec = String(d.comm_exec ?? shagOut.comm_shag ?? '').trim();
      const commPto  = String(d.comm_pto  ?? shagIn.comm_shag ?? '').trim();

      await db.run('BEGIN IMMEDIATE');
      try {
        // Бэкфиллы «ожидание» удаляемых операций — тоже удаляем (они
        // автозаготовка, а не факт; FK у fakt_marshruta без CASCADE)
        for (const o of [...outPlan.toDelete, ...inPlan.toDelete]) {
          await db.run(
            `DELETE FROM fakt_marshruta
              WHERE id_oper = ?
                AND status_operatsii = 'ожидание'
                AND COALESCE(TRIM(data_fakt_start), '') = ''
                AND COALESCE(TRIM(data_fakt_end), '') = ''`,
            [o.id_oper]
          );
        }
        for (const o of outPlan.toDelete) {
          await db.run('DELETE FROM operatsii_marshruta WHERE id_oper = ?', [o.id_oper]);
        }
        for (const o of inPlan.toDelete) {
          await db.run('DELETE FROM operatsii_marshruta WHERE id_oper = ?', [o.id_oper]);
        }
        for (const op of outPlan.toAdd) {
          await this._createOperation(idShagOut, op, d.id_det);
        }
        for (const op of inPlan.toAdd) {
          await this._createOperation(shagIn.id_shag, op, d.id_det);
        }
        // Раздельные комментарии шагов отправки/получения
        await db.run('UPDATE shagi_marshruta SET comm_shag = ? WHERE id_shag = ?', [commExec, idShagOut]);
        await db.run('UPDATE shagi_marshruta SET comm_shag = ? WHERE id_shag = ?', [commPto, shagIn.id_shag]);

        await db.run('COMMIT');
        wsManager.notifyDataChange('shagi_marshruta', 'update', idShagOut);
        wsManager.notifyDataChange('shagi_marshruta', 'update', shagIn.id_shag);
        if (outPlan.toDelete.length + inPlan.toDelete.length + outPlan.toAdd.length + inPlan.toAdd.length > 0) {
          wsManager.notifyDataChange('operatsii_marshruta', 'batch_update', 'rows');
        }

        send(res, 200, {
          ok: true,
          id_shag_out: idShagOut, id_shag_in: shagIn.id_shag,
          operations_removed: outPlan.toDelete.length + inPlan.toDelete.length,
          operations_added: outPlan.toAdd.length + inPlan.toAdd.length,
          comm_exec: commExec, comm_pto: commPto
        });
      } catch (txErr) {
        await db.run('ROLLBACK').catch(() => {});
        throw txErr;
      }
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== СТРОКИ-ЭТАПЫ: УДАЛЕНИЕ СТРОКИ (ПАРЫ ШАГОВ) =====
  // DELETE /api/routes/rows/<idShagOut> — удаление строки-этапа: шага
  // отправки и следующего за ним шага получения (ПТО) со всеми операциями.
  // Guard'ы (принцип DELETE_SHAG):
  //   - этап (любой из пары) используется в плане перевозок → 409;
  //   - по операциям пары есть РЕАЛЬНЫЕ факты (не бэкфиллы «ожидание») → 409;
  //   - шаги без фактов удаляются вместе с бэкфиллами «ожидание».
  // После удаления шаги позиции перенумеровываются (_renumberSteps).
  async DELETE_ROWS(req, res, url) {
    const idShagOut = url.pathname.split('/').pop(); // /api/routes/rows/<id>
    if (!idShagOut || idShagOut === 'rows') {
      return send(res, 400, { error: 'ID шага отправки не указан (DELETE /api/routes/rows/<id_shag_out>)' });
    }

    try {
      const shagOut = await db.get('SELECT * FROM shagi_marshruta WHERE id_shag = ?', [idShagOut]);
      if (!shagOut) return send(res, 404, { error: 'Шаг отправки не найден: ' + idShagOut });
      if (shagOut.exec_shag !== 'Контрагент') {
        return send(res, 400, { error: 'Указанный шаг не является шагом отправки (Контрагент)' });
      }
      const idDet = shagOut.id_det;

      // Шаг получения: следующий по номеру «ПТО»
      const steps = await db.all(
        'SELECT * FROM shagi_marshruta WHERE id_det = ? ORDER BY nom_shag', [idDet]
      );
      const outIdx = steps.findIndex(s => s.id_shag === idShagOut);
      const shagIn = steps[outIdx + 1] && steps[outIdx + 1].exec_shag === 'ПТО'
        ? steps[outIdx + 1] : null;
      const shagiIds = [idShagOut, shagIn ? shagIn.id_shag : null].filter(Boolean);
      const nShagi = shagiIds.length;

      // Guard 1: этапы пары в плане перевозок (FK plan_perevozok без CASCADE)
      const usedInPlan = await db.get(
        `SELECT COUNT(*) AS n FROM plan_perevozok
          WHERE id_shag IN (${shagiIds.map(() => '?').join(',')})`,
        shagiIds
      );
      if (usedInPlan.n > 0) {
        return send(res, 409, {
          error: `Строка-этап используется в плане перевозок (${usedInPlan.n} записей plan_perevozok). Сначала удалите связанные перевозки.`
        });
      }

      // Guard 2: РЕАЛЬНЫЕ факты (выполнена/в работе/с датами) — не удаляем.
      // Бэкфиллы «ожидание» без дат — автозаготовка, удаляются вместе с шагом.
      const realFacts = await db.get(
        `SELECT COUNT(*) AS n
           FROM fakt_marshruta fm
           JOIN operatsii_marshruta o ON fm.id_oper = o.id_oper
          WHERE o.id_shag IN (${shagiIds.map(() => '?').join(',')})
            AND (fm.status_operatsii != 'ожидание'
                 OR COALESCE(TRIM(fm.data_fakt_start), '') != ''
                 OR COALESCE(TRIM(fm.data_fakt_end), '') != '')`,
        shagiIds
      );
      if (realFacts.n > 0) {
        return send(res, 409, {
          error: `По операциям строки-этапа есть записи факта с выполнением (${realFacts.n}). Удаление невозможно.`
        });
      }

      await db.run('BEGIN IMMEDIATE');
      try {
        // Бэкфиллы «ожидание» операций пары — каскадно чистим до шагов
        // (FK fakt_marshruta → operatsii_marshruta без CASCADE)
        for (const idShag of shagiIds) {
          await db.run(
            `DELETE FROM fakt_marshruta
              WHERE id_oper IN (SELECT id_oper FROM operatsii_marshruta WHERE id_shag = ?)
                AND status_operatsii = 'ожидание'
                AND COALESCE(TRIM(data_fakt_start), '') = ''
                AND COALESCE(TRIM(data_fakt_end), '') = ''`,
            [idShag]
          );
          // Операции шага удалятся FK id_shag ON DELETE CASCADE,
          // но чистим явно для согласованности в транзакции
          await db.run('DELETE FROM operatsii_marshruta WHERE id_shag = ?', [idShag]);
          await db.run('DELETE FROM shagi_marshruta WHERE id_shag = ?', [idShag]);
        }

        await db.run('COMMIT');

        await this._renumberSteps(idDet);

        wsManager.notifyDataChange('shagi_marshruta', 'delete', idShagOut);
        wsManager.notifyDataChange('operatsii_marshruta', 'batch_delete', 'rows');
        wsManager.notifyDataChange('fakt_marshruta', 'batch_delete', 'rows');

        send(res, 200, {
          ok: true,
          id_shag_out: idShagOut,
          id_shag_in: shagIn ? shagIn.id_shag : null,
          steps_removed: nShagi
        });
      } catch (txErr) {
        await db.run('ROLLBACK').catch(() => {});
        throw txErr;
      }
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },
  async POST_COPY(req, res) {
    const d = await parseBody(req);
    if (!d.source_det_id || !d.target_det_id) {
      return send(res, 400, { error: 'source_det_id и target_det_id обязательны' });
    }

    try {
      // Целевая деталь не должна иметь фактов и планов перевозок по своим этапам:
      // иначе старые шаги не удалить (FK без CASCADE)
      const targetFacts = await db.get(
        `SELECT COUNT(*) AS n
           FROM fakt_marshruta fm
           JOIN operatsii_marshruta o ON fm.id_oper = o.id_oper
           JOIN shagi_marshruta s ON o.id_shag = s.id_shag
          WHERE s.id_det = ?`,
        [d.target_det_id]
      );
      if (targetFacts.n > 0) {
        return send(res, 409, {
          error: `У целевой детали есть записи факта (${targetFacts.n} в fakt_marshruta). Копирование маршрута невозможно.`
        });
      }

      const targetPlans = await db.get(
        `SELECT COUNT(*) AS n
           FROM plan_perevozok pp
           JOIN shagi_marshruta s ON pp.id_shag = s.id_shag
          WHERE s.id_det = ?`,
        [d.target_det_id]
      );
      if (targetPlans.n > 0) {
        return send(res, 409, {
          error: `По этапам целевой детали есть план перевозок (${targetPlans.n} записей plan_perevozok). Копирование маршрута невозможно.`
        });
      }

      // Удаляем старый маршрут цели (операции — каскадом)
      await db.run('DELETE FROM shagi_marshruta WHERE id_det=?', [d.target_det_id]);

      // Источник: шаги + операции по FK (без строки-списка ids_oper)
      const sourceSteps = await db.all(
        'SELECT * FROM shagi_marshruta WHERE id_det=? ORDER BY nom_shag',
        [d.source_det_id]
      );
      const sourceOps = await db.all(
        `SELECT o.id_oper, o.id_shag, o.naim_oper
           FROM operatsii_marshruta o
           JOIN shagi_marshruta s ON o.id_shag = s.id_shag
          WHERE s.id_det = ?
          ORDER BY s.nom_shag, o.rowid`,
        [d.source_det_id]
      );

      // Копируем: шаг → его операции (связь через новый id_shag)
      const stepIdMap = new Map();
      for (const step of sourceSteps) {
        const newStepId = generateId('SHG');
        await db.run(
          `INSERT INTO shagi_marshruta (id_shag, id_det, nom_shag, exec_shag, comm_shag, id_tipa_perevozki) VALUES (?,?,?,?,?,?)`,
          [newStepId, d.target_det_id, step.nom_shag, step.exec_shag, step.comm_shag, step.id_tipa_perevozki]
        );
        stepIdMap.set(step.id_shag, newStepId);
      }

      let copiedOps = 0;
      for (const op of sourceOps) {
        const newStepId = stepIdMap.get(op.id_shag);
        if (!newStepId) continue;
        await db.run(
          'INSERT INTO operatsii_marshruta (id_oper, id_shag, naim_oper) VALUES (?,?,?)',
          [generateId('OPR'), newStepId, op.naim_oper]
        );
        copiedOps++;
      }

      wsManager.notifyDataChange('shagi_marshruta', 'copy', d.target_det_id);
      send(res, 200, { ok: true, copied_steps: sourceSteps.length, copied_operations: copiedOps });
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  },

  // ===== СОЗДАНИЕ ОПЕРАЦИИ + БЭКФИЛЛ ФАКТОВ =====
  // Новая операция шаблона автоматически получает строки fakt_marshruta
  // ('ожидание') для всех уже существующих партий детали — матрица
  // партия × операция остаётся полной. Для будущих партий строки
  // создаёт код создания gryz_poz.
  async _createOperation(idShag, naimOper, idDet) {
    const idOper = generateId('OPR');
    await db.run(
      'INSERT INTO operatsii_marshruta (id_oper, id_shag, naim_oper) VALUES (?,?,?)',
      [idOper, idShag, naimOper]
    );

    // Партии данной детали: gryz_poz → plan_perevozok → id_det
    const parties = await db.all(
      `SELECT gp.id
         FROM gryz_poz gp
         JOIN plan_perevozok pp ON gp.id_plana = pp.id
        WHERE pp.id_plana = ?`,
      [idDet]
    );

    let backfilled = 0;
    for (const p of parties) {
      // Защита от дублей: строка партия × операция может уже существовать
      const exists = await db.get(
        'SELECT id FROM fakt_marshruta WHERE id_gryz_poz = ? AND id_oper = ?',
        [p.id, idOper]
      );
      if (exists) continue;
      await db.run(
        `INSERT INTO fakt_marshruta (id, id_gryz_poz, id_oper, status_operatsii) VALUES (?,?,?, 'ожидание')`,
        [generateId('FMT'), p.id, idOper]
      );
      backfilled++;
    }

    if (backfilled > 0) {
      wsManager.notifyDataChange('fakt_marshruta', 'backfill', idDet);
    }
    return idOper;
  },

  async _renumberSteps(idDet) {
    const steps = await db.all(
      'SELECT id_shag FROM shagi_marshruta WHERE id_det=? ORDER BY nom_shag',
      [idDet]
    );
    for (let i = 0; i < steps.length; i++) {
      await db.run('UPDATE shagi_marshruta SET nom_shag=? WHERE id_shag=?', [i + 1, steps[i].id_shag]);
    }
  }
});