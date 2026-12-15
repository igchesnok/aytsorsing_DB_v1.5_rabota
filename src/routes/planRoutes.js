// ============================================================
// src/routes/planRoutes.js
// API: ПЛАН ПРОИЗВОДСТВА
// GET через buildSyntheticQuery, мутации через notifyWithDependencies
// ==== [ПОСТАВКА 019] поле proekt (проект позиции): GET-фильтр + POST/PUT ====
// ==== [ПОСТАВКА 201] POST: авто-прикрепление лучшего КП аналогичной
//      детали при СОЗДАНИИ позиции плана (без новых запросов КП) ====
// ============================================================
const { parseBody, send, generateId } = require('../utils');
const { validateFk, safeNum, safeStr } = require('./helpers/fkHelpers');
const { buildSyntheticQuery, getDependencies } = require('./helpers/syntheticTables');

module.exports = (db, wsManager) => ({

    // ========================================================================
    // GET — список позиций плана с серверной фильтрацией
    // ========================================================================
    async GET(req, res, url) {
        try {
            const { sql, params } = buildSyntheticQuery('plan.list', {
                id: url.searchParams.get('id'),   // ✅ НОВОЕ
                god: url.searchParams.get('god'),
                nomer_chertezha: url.searchParams.get('nomer_chertezha'),
                // ✅ FIX: клиент (FilterableTable) шлёт фильтр «Наименование» под
                // именем поля osn_naimenovanie (ключ из plan.config.js) —
                // принимаем оба варианта, иначе фильтр молча не работает
                naimenovanie: url.searchParams.get('naimenovanie') || url.searchParams.get('osn_naimenovanie'),
                // ✅ T94: обобщённый поиск VirtualSelect (route-editor) — ИЛИ по № чертежа / наименованию
                search: url.searchParams.get('search'),
                // ✅ Кир→Лат: hg=0 — строгий поиск без гомоглифов (переключатель «Кир→Лат»)
                hg: url.searchParams.get('hg'),
                avto_mob_det: url.searchParams.get('avto_mob_det'),
                firma: url.searchParams.get('firma'),
                // t72: фильтр «№ запроса» (fltZapros -> dbField zapros_nomer):
                // позиция включена в запрос КП с этим номером
                zapros_nomer: url.searchParams.get('zapros_nomer'),
                zakalka: url.searchParams.get('zakalka'),
                ppd: url.searchParams.get('ppd'),
                tisnenie: url.searchParams.get('tisnenie'),
                pokrytie: url.searchParams.get('pokrytie'),
                nitrocementaciya: url.searchParams.get('nitrocementaciya'),
                // [ПОСТАВКА 019] фильтр «Проект» (fltProekt -> p.proekt, GLOB):
                proekt: url.searchParams.get('proekt'),
            });
            const rows = await db.all(sql, params);
            send(res, 200, rows);
        } catch (e) {
            console.error('[planRoutes.GET] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },
    // GET /api/plan/detail?id=XXX — полная запись со всеми полями
    async GET_DETAIL(req, res, url) {
        try {
            const id = url.searchParams.get('id');
            if (!id) return send(res, 400, { error: 'id обязателен' });

            const { sql, params } = buildSyntheticQuery('plan.list', { god: '' });
            // Берём базовый запрос и добавляем WHERE по ID
            const detailSql = sql.replace('WHERE 1=1', 'WHERE 1=1 AND p.id = ?');
            const row = await db.get(detailSql, [...params, id]);

            if (!row) return send(res, 404, { error: 'Запись не найдена' });
            send(res, 200, row);
        } catch (e) {
            send(res, 500, { error: e.message });
        }
    },
    // ========================================================================
    // POST — создание позиции плана
    // ========================================================================
    async POST(req, res) {
        try {
            const d = await parseBody(req);
            const id = generateId('PPG');

            if (!d.god || !d.id_osnastka || !d.plan_god_kolvo) {
                return send(res, 400, { error: 'Заполните обязательные поля: Год, Деталь, План кол-во' });
            }

            const osnCheck = await validateFk(db, 'osnastka', 'id', d.id_osnastka, 'Оснастка');
            if (!osnCheck.ok) return send(res, 400, { error: osnCheck.error });

            if (d.id_kp) {
                const kpCheck = await validateFk(db, 'kp', 'id', d.id_kp, 'КП');
                if (!kpCheck.ok) return send(res, 400, { error: kpCheck.error });
            }

            await db.run(
                // [ПОСТАВКА 019] + proekt
                `INSERT INTO plan (id, god, id_osnastka, id_kp, cena_pto, plan_god_kolvo,
                    stoim_zagot, zak_pto, data_zak, kol_fakt_got, data_yes_zagot, cex_zatrat,
                    peredel, stat_poz, proekt, plan_izgot, primechanie, n_nazv_osnovn_det_zakaza)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                [
                    // ✅ ИСПРАВЛЕНО: было d.id_kp || '' — позиции без КП получали
                    // пустую строку и проходили SQL-фильтры `id_kp IS NOT NULL`
                    // (пустая строка — не NULL) в списках доступных перевозок
                    id, safeStr(d.god), d.id_osnastka, d.id_kp || null, d.cena_pto || '',
                    safeNum(d.plan_god_kolvo), d.stoim_zagot || '', d.zak_pto || '',
                    d.data_zak || '', d.kol_fakt_got || '', d.data_yes_zagot || '',
                    d.cex_zatrat || '', d.peredel || '', d.stat_poz || '',
                    d.proekt || '', // [ПОСТАВКА 019]
                    d.plan_izgot || '', d.primechanie || '', d.n_nazv_osnovn_det_zakaza || ''
                ]
            );

            // ====================================================================
            // ✅ [ПОСТАВКА 233] АВТО-ПРИКРЕПЛЕНИЕ ЛУЧШЕГО КП УБРАНО (было в
            // поставке 201): замечание заказчика — «механизм прикрепления к
            // новой позиции КП из существующих вывести в отдельный запуск».
            // Пользователь сам решает, когда использовать уже выбранное
            // лучшее КП аналогичной детали (той же позиции по № чертежа),
            // а когда запускать процедуру получения НОВЫХ КП у фирм.
            // Прикрепление — ТОЛЬКО вручную: кнопка «🏆 КП» на странице
            // «Формирование плана производства» → POST /api/plan/attach-best-kp
            // (см. POST_ATTACH_BEST_KP ниже). Явно заданное КП (d.id_kp)
            // сохраняется как и раньше.
            // ====================================================================

             wsManager.notifyDataChange('plan', 'add', id);

            send(res, 201, { id });
        } catch (e) {
            console.error('[planRoutes.POST] Error:', e.message);
            send(res, 400, { error: e.message });
        }
    },

    // ========================================================================
    // ✅ [ПОСТАВКА 233] POST_ATTACH_BEST_KP — РУЧНОЕ прикрепление лучших КП
    //   по кнопке «🏆 КП» на странице «Формирование плана производства»
    //   (toolbar, POST /api/plan/attach-best-kp). Механизм перенесён из
    //   АВТО-режима (поставка 201 — при каждом создании позиции;
    //   035/065 — внутри «Создать заказы по лучшим КП») в ОТДЕЛЬНЫЙ запуск
    //   по решению пользователя: он сам определяет, когда использовать
    //   уже выбранное лучшее КП аналогичной детали, а когда запускать
    //   процедуру получения НОВЫХ КП у фирм.
    //   Критерии выбора — те же, что в 201/035/065: reshenie =
    //   'лучшее предложение', не исключено (isklyuchen пуст), с фирмой,
    //   № чертежа совпадает (регистронезависимо, без пробелов); приоритет —
    //   КП того же года, что у позиции, затем более новое (id с меткой
    //   времени). Мощность НЕ проверяется (по заданию заказчика — 065:
    //   мощность проверяется только при ВЫБОРЕ лучшего предложения).
    //   Обрабатываются позиции плана БЕЗ КП: id_kp пуст, у оснастки есть
    //   № чертежа, is_no_kp_plan = 0 (позиции, для которых КП не
    //   требуется, не трогаются), статус позиции не «отмена» (снятые
    //   запросы управляются чекбоксом «Снять запрос», поставка 231/232).
    //   Позиции с уже заданным КП не перетираются; без найденного лучшего
    //   КП позиция остаётся без КП (норма — запрос ещё в работе).
    //   ОБЪЁМ: запрос { god } — если указан (фильтр «Год» страницы плана),
    //   обрабатываются позиции ТОЛЬКО этого года; без god — всех лет.
    //   WS-уведомления — по каждой изменённой позиции. Ответ:
    //   { ok, god, attached, details[{plan_id, chertezh, id_kp, firma}], not_found[] }.
    // ========================================================================
    async POST_ATTACH_BEST_KP(req, res) {
    try {
        const d = await parseBody(req);
        const god = String((d && d.god) || '').trim();
        const candidates = await db.all(`
            SELECT p.id, TRIM(COALESCE(p.god, '')) AS god,
                   TRIM(COALESCE(o.nomer_chertezha, '')) AS chertezh
            FROM plan p
            JOIN osnastka o ON p.id_osnastka = o.id
            WHERE (p.id_kp IS NULL OR TRIM(p.id_kp) = '')
              AND COALESCE(p.is_no_kp_plan, 0) = 0
              AND COALESCE(TRIM(p.stat_poz), '') != 'отмена'
              AND TRIM(COALESCE(o.nomer_chertezha, '')) != ''
              ${god ? "AND TRIM(COALESCE(p.god, '')) = ?" : ''}
            ORDER BY p.id
        `, god ? [god] : []);

        const details = [];
        const notFound = [];
        for (const c of candidates) {
            const picked = await db.get(`
                SELECT k.id, f.naimenovanie AS firma_name
                FROM kp k
                JOIN plan p2 ON k.id_plana = p2.id
                JOIN osnastka o2 ON p2.id_osnastka = o2.id
                LEFT JOIN firmy f ON f.id_firmy = k.id_firma
                WHERE k.reshenie = 'лучшее предложение'
                  AND COALESCE(k.isklyuchen, '') = ''
                  AND COALESCE(TRIM(k.id_firma), '') != ''
                  AND UPPER(TRIM(COALESCE(o2.nomer_chertezha, ''))) = UPPER(?)
                ORDER BY (p2.god = ?) DESC, k.id DESC
                LIMIT 1
            `, [c.chertezh, c.god]);
            if (!picked) {
                notFound.push(c.chertezh);
                continue;
            }
            const r = await db.run(
                "UPDATE plan SET id_kp = ? WHERE id = ? AND (id_kp IS NULL OR TRIM(id_kp) = '')",
                [picked.id, c.id]
            );
            if (r && r.changes) {
                details.push({
                    plan_id: c.id,
                    chertezh: c.chertezh,
                    id_kp: picked.id,
                    firma: picked.firma_name || ''
                });
                // обновляем открытые экраны: у позиции появились Фирма/№ запроса
                wsManager.notifyDataChange('plan', 'update', c.id);
            }
        }
        console.log(`[planRoutes.POST_ATTACH_BEST_KP] [ПОСТАВКА 233] год: ${god || 'все'}, прикреплено КП: ${details.length}, без выбранного лучшего КП: ${notFound.length}`);
        send(res, 200, { ok: true, god: god || null, attached: details.length, details, not_found: notFound });
    } catch (e) {
        console.error('[planRoutes.POST_ATTACH_BEST_KP] Error:', e.message);
        send(res, 500, { error: e.message });
    }
    },

    // ========================================================================
    // PUT — обновление позиции плана
    // ========================================================================
    async PUT(req, res, url) {
        try {
            const id = url.pathname.split('/')[3];
            if (!id) return send(res, 400, { error: 'ID не указан' });
            const d = await parseBody(req);

            // [ПОСТАВКА 019] + proekt
            await db.run(
                `UPDATE plan SET
                    god=?, id_osnastka=?, cena_pto=?, plan_god_kolvo=?,
                    stoim_zagot=?, zak_pto=?, data_zak=?, kol_fakt_got=?,
                    data_yes_zagot=?, cex_zatrat=?, stat_poz=?,
                    proekt=?,
                    plan_izgot=?, primechanie=?, n_nazv_osnovn_det_zakaza=?
                WHERE id=?`,
                [
                    d.god, d.id_osnastka, d.cena_pto || '',
                    d.plan_god_kolvo, d.stoim_zagot || '', d.zak_pto || '',
                    d.data_zak || '', d.kol_fakt_got || '', d.data_yes_zagot || '',
                    d.cex_zatrat || '', d.stat_poz || '',
                    d.proekt || '', // [ПОСТАВКА 019]
                    d.plan_izgot || '', d.primechanie || '', d.n_nazv_osnovn_det_zakaza || '',
                    id
                ]
            );


            wsManager.notifyDataChange('plan', 'update', id);

            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[planRoutes.PUT] Error:', e.message);
            send(res, 400, { error: e.message });
        }
    },

    // ========================================================================
    // DELETE — удаление позиции плана
    // ========================================================================
    async DELETE(req, res, url) {
        try {
            const id = url.pathname.split('/')[3];
            if (!id) return send(res, 400, { error: 'ID не указан' });

            // Проверка: позиция не используется в КП
            try {
                const kpCheck = await db.get('SELECT id FROM kp WHERE id_plana = ?', [id]);
                if (kpCheck) {
                    return send(res, 400, { error: 'Позиция плана используется в КП, удаление запрещено' });
                }
            } catch (e) {
                // Таблица kp может не существовать — игнорируем
            }

            await db.run('DELETE FROM plan WHERE id=?', [id]);


            wsManager.notifyDataChange('plan', 'delete', id);

            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[planRoutes.DELETE] Error:', e.message);
            send(res, 400, { error: e.message });
        }
    }
});