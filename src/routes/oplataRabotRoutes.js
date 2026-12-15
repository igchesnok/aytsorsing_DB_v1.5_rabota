// ============================================================
// src/routes/oplataRabotRoutes.js
// ОПЛАТА РАБОТ (✅ T102) — ✅ T104: распределение суммы оплаты
// по грузовым позициям (связь М:М с суммой).
//
// Связь «оплата ↔ грузовые позиции» (T102 → T104):
//   T102: gryz_poz.id_oplata_rabot  (1 оплата — несколько позиций,
//         вся сумма оплаты засчитывалась КАЖДОЙ позиции — некорректно);
//   T104: таблица oplata_poz (id, id_oplata_rabot, id_gryz_poz, summa):
//         одна позиция может входить в НЕСКОЛЬКО платежек (аванс +
//         окончательный расчёт), и по каждой платежке на позицию
//         относится только ЧАСТЬ суммы документа. Сумма всех
//         распределений одной оплаты ≤ сумма документа БЕЗ НДС
//         (✅ T105: НДС — расчётная величина, в сравнении не участвует).
//         gryz_poz.id_oplata_rabot остаётся как совместимость
//         (заполняется первой оплатой позиции).
// Оплата создаётся оператором в контексте транспортной операции:
//   • фильтры «фирма» и «№ зак. дог.» ОБЯЗАТЕЛЬНЫ (✅ T104: платежка
//     жёстко привязана к фирме и заказу к договору);
//   • тип оплаты «аванс» → операции с № эт. = 1 (фильтр nomshag),
//     «окончательный расчёт» → тип перевозки «Получение готовой
//     продукции» (автофильтры на клиенте);
//   • сумма НДС берётся ИЗ ДОГОВОРА (dogovor.hdc по dog_osnov позиций);
//   • оператор отмечает позиции и распределяет сумму документа
//     по позициям (частями, без превышения суммы документа).
//
// Эндпоинты:
//   GET    /api/oplata/operatsii?firma=&data=&tip=&zakdog=&zakpto=&nomshag=
//   GET    /api/oplata/pozicii?operId=             — позиции (+оплачено всеми платёжками)
//   GET    /api/oplata/zapisi?firma=&data=&tip=&zakdog=&zakpto=&nomshag=[&operId=]
//                                                   — ✅ T107: ПЛАТЕЖНЫЕ ДОКУМЕНТЫ —
//                                                   ВСЕ платежки (со сброшенными
//                                                   фильтрами), фильтры — по позициям;
//                                                   operId — устаревший фильтр
//   GET    /api/oplata/pozicii?operId=|oplId=      — позиции операции или платежки
//   [ПОСТАВКА 028] в позициях добавлены: p.zak_pto (заказ ПТО),
//        передел позиции (cex_zatrat.peredel с откатом на plan.peredel — как
//        на «Деталях груза» транспортного редактора), zak_pto_shpz —
//        заказ ПТО с ШПЗ у КАЖДОГО заказа (несколько заказов через «;»),
//        d.data_dogovor — дата договора (для блока oplInfo)
//   GET    /api/oplata/raspredelenie?oplId=        — распределение оплаты по позициям (✅ T104)
//   POST   /api/oplata/zapisi                      — создать оплату + распределить по позициям
//   PUT    /api/oplata/zapisi/:id                  — обновить поля оплаты
//   DELETE /api/oplata/zapisi/:id                  — удалить оплату (сняв привязки)
//   POST   /api/oplata/privyazat                   — привязать позиции + суммы (UPSERT)
//   POST   /api/oplata/otvyazat                    — снять привязку позиций (у оплаты oplId)
//   PUT    /api/oplata/zapisi/:id/step             — поля шагов платежки (✅ T106)
//   POST   /api/oplata/upload-file                 — прикрепить PDF (шаги 1/4) (✅ T106)
//   POST   /api/oplata/send-email                  — отправить PDF платежки на почту (✅ T106)
// ============================================================
const { parseBody, send, generateId } = require('../utils');
const { cyrGlobPattern } = require('./helpers/queryBuilder'); // ✅ T103 fix1: регистронезависимый поиск (кириллица)
const fs = require('fs');                                     // ✅ T106: upload PDF шагов 1/4
const path = require('path');                                 // ✅ T106
const { sendEmail, normalizeAddressList } = require('../emailService');       // ✅ T106: шаг 2 (аванс)
const { SIGNATURE } = require('./helpers/emailSignature');                    // ✅ T106: подпись письма
const { zakPtoShpzStr } = require('./helpers/shpz'); // [ПОСТАВКА 028] ШПЗ по заказу ПТО — как на «Деталях груза»
const { shpzName } = require('./helpers/shpz');                 // [ПОСТАВКА 052] ШПЗ (число) по каждому заказу
const siporaZakaz = require('./helpers/siporaZakaz');           // [ПОСТАВКА 052] данные заказа (цех изготовитель/состояние)
const { loadEdoConfig } = require('./helpers/edoPortal');       // [ПОСТАВКА 052] учётные данные SIPORA (config/edo.json)

// tip_oplaty — фиксированный набор (см. Database.js и «Таблица движения оснастки Аутсорсинг»:
// отчёт различает avans — строка отправки, okonchatelny_raschet — приход)
const TIP_OPLATY = ['avans', 'okonchatelny_raschet'];

function round2(n) { return Math.round(n * 100) / 100; }

// Валидация полей оплаты (tip_oplaty и summa_k_oplate обязательны)
function validateFields(d) {
    if (!TIP_OPLATY.includes(d.tip_oplaty)) return 'Не выбран тип оплаты';
    const s = parseFloat(d.summa_k_oplate);
    if (!Number.isFinite(s) || s < 0) return 'Сумма к оплате должна быть числом ≥ 0';
    return null;
}

// ✅ T104: нормализация распределения { id_gryz_poz: summa } | [{id, summa}]
// → Map(число id → число summa ≥ 0); null при некорректных данных
function parsePozSum(raw) {
    const map = new Map();
    const push = (id, s) => {
        const pid = String(id ?? '').trim();
        const ps = parseFloat(String(s).replace(',', '.'));
        if (!pid || !Number.isFinite(ps) || ps < 0) return false;
        map.set(pid, round2(ps));
        return true;
    };
    if (Array.isArray(raw)) {
        for (const it of raw) {
            if (!it || !push(it.id, it.summa)) return null;
        }
    } else if (raw && typeof raw === 'object') {
        for (const k of Object.keys(raw)) {
            if (!push(k, raw[k])) return null;
        }
    }
    return map;
}

// ✅ T104: ставка НДС (%) по договору первой привязанной позиции оплаты
// (или — для новой оплаты — по договору первой из указанных позиций)
async function ndsRateFor(db, oplId, pozIds) {
    let row = null;
    if (oplId) {
        row = await db.get(`
            SELECT d.hdc FROM oplata_poz opz
            JOIN gryz_poz gp ON gp.id = opz.id_gryz_poz
            LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
            LEFT JOIN dogovor d ON TRIM(COALESCE(d.nom_dogovor, '')) = TRIM(COALESCE(pp.dog_osnov, ''))
            WHERE opz.id_oplata_rabot = ? AND d.hdc IS NOT NULL AND TRIM(CAST(d.hdc AS TEXT)) != ''
            ORDER BY opz.id LIMIT 1`, [oplId]);
    }
    if (!row && Array.isArray(pozIds) && pozIds.length) {
        const ph = pozIds.map(() => '?').join(',');
        row = await db.get(`
            SELECT d.hdc FROM gryz_poz gp
            LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
            LEFT JOIN dogovor d ON TRIM(COALESCE(d.nom_dogovor, '')) = TRIM(COALESCE(pp.dog_osnov, ''))
            WHERE gp.id IN (${ph}) AND d.hdc IS NOT NULL AND TRIM(CAST(d.hdc AS TEXT)) != ''
            ORDER BY gp.id LIMIT 1`, pozIds);
    }
    const rate = row ? parseFloat(String(row.hdc).replace(',', '.')) : NaN;
    return Number.isFinite(rate) ? rate : null;
}

// ✅ T105: лимит распределения платежки = сумма документа БЕЗ НДС
// (сравнение «Распределено X из Y» ведётся по сумме без НДС; НДС и
// итого с НДС — расчётные величины по ставке договора: показываются
// рядом, но в лимит не входят)
function oplLimit(summaKoplate) {
    return round2(parseFloat(summaKoplate) || 0);
}

module.exports = (db, wsManager) => ({

    // ====================================================================
    // GET /api/oplata/operatsii?firma=&data=&tip=&zakdog=&zakpto=&nomshag=
    // Транспортные операции для выбора (фирма / дата отправки / тип / этап)
    // ====================================================================
    async GET_OPERATSII(req, res, url) {
        try {
            const q = url.searchParams;
            const firma = (q.get('firma') || '').trim();
            const data  = (q.get('data')  || '').trim();
            const tip   = (q.get('tip')  || '').trim();
            // ✅ [ПОСТАВКА 214] 1-я доработка: при выбранной платежке (oplId)
            // таблица «Транспортные операции» показывает:
            //   • операции, у которых есть ХОТЯ БЫ ОДНА грузовая позиция,
            //     НЕ прикреплённая к другим платежкам (можно привязать);
            //   • ПЛЮС операции, прикреплённые к выбранной платежке
            //     (клиент подсвечивает их зелёным — уже привязанные).
            // Без выбранной платежки фильтр не применяется (все операции,
            // как раньше — перечень операций — рабочий инструмент страницы).
            const oplId = (q.get('oplId') || '').trim();
            // ✅ [ПОСТАВКА 216] 2-я доработка: в режиме СОЗДАНИЯ платежки
            // (клиент передаёт createMode=1 без oplId) таблица показывает
            // только операции, у которых есть хотя бы одна НЕпривязанная
            // грузовая позиция (free_poz_count > 0) — нет смысла выбирать
            // операцию, все позиции которой уже оплачены другими платежками
            const createMode = (q.get('createMode') || '').trim() === '1';

            // ✅ T103: «№ этапа» и «Тип перевозки» операции — по шагам заявок её
            // партий (gryz_poz → plan_perevozok.id_shag → shagi_marshruta →
            // transport_types), как в «Текущем плане перевозок» страницы
            // «План перевозок»; transport_tip/napravlenie/nomer_reisa больше
            // не отдаём. Тип перевозки фильтруется по nazvanie_operatsii шага.
            // ✅ T104: zak_dog_list — заказы к договору позиций операции
            // (для select-фильтра «№ зак. дог.» на клиенте).
            // [ПОСТАВКА 028] формат пары «№|дата заказа» — клиент показывает
            // дату заказа в dd.mm.yyyy (в select-фильтре и в блоке oplInfo)
            let sql = `
                SELECT t.id, t.id_firma, f.naimenovanie AS firma_name,
                       t.otgruzka_data, t.gruz_name, t.status,
                       (SELECT COUNT(*) FROM gryz_poz gp WHERE gp.id_transporta = t.id) AS poz_count,
                       (SELECT COUNT(DISTINCT gp.id_oplata_rabot) FROM gryz_poz gp
                         WHERE gp.id_transporta = t.id AND gp.id_oplata_rabot IS NOT NULL) AS opl_count,
                       (SELECT GROUP_CONCAT(DISTINCT sm.nom_shag) FROM gryz_poz g2
                         JOIN plan_perevozok pp2 ON pp2.id = g2.id_plana
                         JOIN shagi_marshruta sm ON sm.id_shag = pp2.id_shag
                         WHERE g2.id_transporta = t.id) AS nom_shag,
                       (SELECT GROUP_CONCAT(DISTINCT tp.nazvanie_operatsii) FROM gryz_poz g3
                         JOIN plan_perevozok pp3 ON pp3.id = g3.id_plana
                         JOIN shagi_marshruta sm3 ON sm3.id_shag = pp3.id_shag
                         JOIN transport_types tp ON tp.id_tipa = sm3.id_tipa_perevozki
                         WHERE g3.id_transporta = t.id) AS tip_perevozki,
                       (SELECT GROUP_CONCAT(DISTINCT zd.nomer_zakaza || '|' || COALESCE(zd.data_zakaza, '')) FROM gryz_poz g4
                         JOIN plan_perevozok pz4 ON pz4.id = g4.id_plana
                         JOIN plan pl4 ON pl4.id = pz4.id_plana
                         JOIN poz_zakaz_dogovora pzd ON pzd.id_plana = pl4.id
                         JOIN zakaz_po_dogovoru zd ON zd.id = pzd.id_zakaza_po_dogovoru
                         WHERE g4.id_transporta = t.id) AS zak_dog_list,
                       -- ✅ [ПОСТАВКА 214] операция привязана к выбранной платежке:
                       -- есть связка oplata_poz позиции операции с этой платежкой
                       -- (клиент подсвечивает такие операции зелёным)
                       (SELECT COUNT(*) FROM gryz_poz g5
                         JOIN oplata_poz opz5 ON opz5.id_gryz_poz = g5.id
                         WHERE g5.id_transporta = t.id
                           AND opz5.id_oplata_rabot = ?) AS pr_att_marker,
                       -- ✅ [ПОСТАВКА 214] есть ли у операции НЕприкреплённая позиция
                       -- (позиция без ЕДИНОЙ связки oplata_poz — ни к какой платежке)
                       (SELECT COUNT(*) FROM gryz_poz g6
                         WHERE g6.id_transporta = t.id
                           AND NOT EXISTS (SELECT 1 FROM oplata_poz opz6
                                            WHERE opz6.id_gryz_poz = g6.id)) AS free_poz_count,
                       -- ✅ [ПОСТАВКА 218] сколько «оплачиваемых» позиций у операции:
                       -- позиция оплачивается, если её объём (годные + заявленный
                       -- брак) БОЛЬШЕ подрядного неоплачиваемого брака — браков
                       -- с активным/исполненным решением технолога «отправить
                       -- подрядчику» либо «списать окончательно», когда убытки
                       -- несёт ПОДРЯДЧИК. Позиция, ВЕСЬ объём которой забракован
                       -- по вине подрядчика, оплате не подлежит («признанная
                       -- годная», «списанная по вине заказчика» и «без брака»
                       -- позиции оплачиваются как раньше)
                       (SELECT COUNT(*) FROM gryz_poz g7
                         WHERE g7.id_transporta = t.id
                           AND (COALESCE(g7.kolvo_no_br, 0) + COALESCE(g7.kolvo_yes_br, 0)) > COALESCE(
                               (SELECT SUM(b7.zabrakovano_sht) FROM braki b7
                                 JOIN resheniya_tehnologa r8 ON r8.id = b7.id_resheniya
                                 WHERE b7.id_gp = g7.id AND b7.id_resheniya IS NOT NULL
                                   AND r8.status_resheniya IN ('aktivno', 'ispolneno')
                                   AND (r8.tip_resheniya = 'otpravit_podryadchiku'
                                     OR (r8.tip_resheniya = 'spisat_okonchatelno'
                                         AND TRIM(COALESCE(r8.kto_neset_ubutki, '')) = 'подрядчик'))), 0)) AS payable_poz_count
                FROM transport_oper t
                LEFT JOIN firmy f ON f.id_firmy = t.id_firma
                WHERE 1 = 1`;
            const params = [oplId || ''];
            if (firma) { sql += ' AND t.id_firma = ?';        params.push(firma); }
            if (data)  { sql += " AND t.otgruzka_data LIKE ?"; params.push(data + '%'); }
            if (tip)   { sql += ` AND EXISTS (
                             SELECT 1 FROM gryz_poz gt
                             JOIN plan_perevozok pt ON pt.id = gt.id_plana
                             JOIN shagi_marshruta st ON st.id_shag = pt.id_shag
                             JOIN transport_types tt ON tt.id_tipa = st.id_tipa_perevozki
                             WHERE gt.id_transporta = t.id AND tt.nazvanie_operatsii = ?)`;
                        params.push(tip); }
            // ✅ T103: фильтр «№ зак. дог.» — по номеру заказа к договору любой
            // позиции плана, чья партия едет в операции (частичное совпадение)
            const zakdog = (q.get('zakdog') || '').trim();
            if (zakdog) { sql += ` AND EXISTS (
                             SELECT 1 FROM gryz_poz gz
                             JOIN plan_perevozok pz ON pz.id = gz.id_plana
                             JOIN plan pl ON pl.id = pz.id_plana
                             JOIN poz_zakaz_dogovora pzd ON pzd.id_plana = pl.id
                             JOIN zakaz_po_dogovoru zd ON zd.id = pzd.id_zakaza_po_dogovoru
                             WHERE gz.id_transporta = t.id
                               AND COALESCE(zd.nomer_zakaza, '') GLOB ?)`;
                        params.push(cyrGlobPattern(zakdog)); }
            // ✅ T103: фильтр «№ зак. ПТО» — plan.zak_pto позиций операции
            const zakpto = (q.get('zakpto') || '').trim();
            if (zakpto) { sql += ` AND EXISTS (
                             SELECT 1 FROM gryz_poz gz2
                             JOIN plan_perevozok pz2 ON pz2.id = gz2.id_plana
                             JOIN plan pl2 ON pl2.id = pz2.id_plana
                             WHERE gz2.id_transporta = t.id
                               AND COALESCE(pl2.zak_pto, '') GLOB ?)`;
                        params.push(cyrGlobPattern(zakpto)); }
            // ✅ T104: фильтр «№ эт.» — этап шага маршрута партий операции
            // (аванс → № эт. = 1 — автофильтр на клиенте)
            const nomshag = (q.get('nomshag') || '').trim();
            if (nomshag) { sql += ` AND EXISTS (
                             SELECT 1 FROM gryz_poz gn
                             JOIN plan_perevozok pn ON pn.id = gn.id_plana
                             JOIN shagi_marshruta sn ON sn.id_shag = pn.id_shag
                             WHERE gn.id_transporta = t.id AND CAST(sn.nom_shag AS TEXT) = ?)`;
                        params.push(nomshag); }
            // ✅ [ПОСТАВКА 214] при выбранной платежке: операции только с
            // неприкреплёнными позициями (free_poz_count > 0) ИЛИ операции,
            // уже прикреплённые к этой платежке (pr_att_marker > 0)
            if (oplId) {
                sql += ` AND (
                    EXISTS (SELECT 1 FROM gryz_poz gF
                             WHERE gF.id_transporta = t.id
                               AND NOT EXISTS (SELECT 1 FROM oplata_poz opzF
                                                WHERE opzF.id_gryz_poz = gF.id))
                    OR EXISTS (SELECT 1 FROM gryz_poz gA
                                JOIN oplata_poz opzA ON opzA.id_gryz_poz = gA.id
                                WHERE gA.id_transporta = t.id
                                  AND opzA.id_oplata_rabot = ?))`;
                params.push(oplId);
            }
            // ✅ [ПОСТАВКА 216] 2-я доработка: в режиме создания — только
            // операции с хотя бы одной неприкреплённой грузовой позицией
            // (все позиции операции оплачены → операция не предлагается)
            if (createMode) {
                sql += ` AND EXISTS (SELECT 1 FROM gryz_poz gC
                                     WHERE gC.id_transporta = t.id
                                       AND NOT EXISTS (SELECT 1 FROM oplata_poz opzC
                                                        WHERE opzC.id_gryz_poz = gC.id))`;
            }
            sql += ' ORDER BY t.otgruzka_data DESC, f.naimenovanie';

            const rows = await db.all(sql, params);
            // ✅ [ПОСТАВКА 218] операции, у которых ВСЕ грузовые позиции
            // забракованы по вине подрядчика (решения «отправить подрядчику» /
            // «списать окончательно» с убытками подрядчика), оплате не
            // подлежат — оплачивать там нечего — и в таблице «Транспортные
            // операции» для привязки к платежке НЕ показываются
            // (payable_poz_count = 0). Операции, уже привязанные к выбранной
            // платёжке (pr_att_marker > 0), остаются видимыми — существующие
            // привязки не скрываются.
            const visible = rows.filter(op => Number(op.payable_poz_count) > 0 ||
                                              (oplId && Number(op.pr_att_marker) > 0));
            send(res, 200, visible);
        } catch (e) {
            console.error('[oplataRabotRoutes.GET_OPERATSII]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // GET /api/oplata/pozicii?operId=|oplId=   (✅ T107: oplId — позиции платежки)
    // Грузовые позиции транспортной операции (или позиции, привязанные к
    // платежке) — для идентификации оператору:
    // № чертежа, наименование оснастки, количество в грузовой позиции;
    // плюс договор (dog_osnov → dogovor) для НДС и % аванса (✅ T105).
    // ✅ T104: oplacheno — сумма ВСЕХ платежек позиции (oplata_poz.summa),
    //          opl_akty — список актов/УПД всех платежек позиции.
    // ====================================================================
    async GET_POZICII(req, res, url) {
        try {
            const operId = (url.searchParams.get('operId') || '').trim();
            // ✅ T107: oplId — позиции, ПРИВЯЗАННЫЕ к платежке (когда операция
            // не выбрана, таблица позиций показывает распределение платежки —
            // видно, что уже привязано, можно снять привязку)
            const oplId  = (url.searchParams.get('oplId')  || '').trim();
            if (!operId && !oplId) {
                return send(res, 400, { error: 'Не указана транспортная операция (operId) или платежка (oplId)' });
            }

            // ✅ T103: колонки «план производства» + стоимость/оплата:
            //   n_zaprosa / zak_po_dog — те же субзапросы, что в plan.list
            //   (syntheticTables.js); kolvo_zak = план позиции (plan_god_kolvo);
            //   cena_kp = kp.cena_postavshika лучшего КП (plan.id_kp);
            //   ✅ T104: oplacheno = SUM(oplata_poz.summa) — все платежки позиции
            //   [ПОСТАВКА 028] + zak_pto (заказ ПТО позиции, может быть несколько
            //   через «;»), peredel_poz (cex_zatrat.peredel с откатом на
            //   plan.peredel — как на «Деталях груза»), data_dogovor (дата
            //   договора для блока oplInfo)
            const rows = await db.all(`
                SELECT gp.id, gp.kolvo_no_br, gp.kolvo_yes_br, gp.id_oplata_rabot,
                       o.nomer_chertezha, o.naimenovanie,
                       (COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0)) AS kolvo,
                       pp.dog_osnov, d.id_dogovor, d.nom_dogovor, d.data_dogovor, d.hdc, d.predoplata_pr,
                       p.zak_pto,
                       -- [ПОСТАВКА 052] даты заказов плана ('д1;д2' / 'д' / '') —
                       -- параметр DATAZAK запроса «получение данных по заказу»
                       p.data_zak AS data_zak_plan,
                       COALESCE(NULLIF(cz.peredel, ''), NULLIF(p.peredel, ''), '') AS peredel_poz,
                       p.plan_god_kolvo AS kolvo_zak,
                       kp.cena_postavshika AS cena_kp,
                       (SELECT zk.n_zaprosa FROM kp kq
                         INNER JOIN zapros_kp zk ON zk.id = kq.id_zaprosa_kp
                         WHERE kq.id_plana = p.id AND COALESCE(zk.n_zaprosa, '') != ''
                         ORDER BY kq.rowid LIMIT 1) AS n_zaprosa,
                       (SELECT CASE WHEN COALESCE(z.nomer_zakaza, '') = '' THEN ''
                              ELSE z.nomer_zakaza ||
                               CASE WHEN COALESCE(z.data_zakaza, '') != ''
                                 THEN ' от ' || substr(z.data_zakaza, 9, 2) || '.' ||
                                      substr(z.data_zakaza, 6, 2) || '.' ||
                                      substr(z.data_zakaza, 1, 4)
                                 ELSE '' END END
                         FROM poz_zakaz_dogovora pz
                         INNER JOIN zakaz_po_dogovoru z ON z.id = pz.id_zakaza_po_dogovoru
                         WHERE pz.id_plana = p.id
                         ORDER BY pz.rowid DESC LIMIT 1) AS zak_po_dog,
                       (SELECT COALESCE(SUM(opz.summa), 0) FROM oplata_poz opz
                         WHERE opz.id_gryz_poz = gp.id) AS oplacheno,
                       (SELECT GROUP_CONCAT(or2.nomer_akta_upd, '; ') FROM oplata_poz opz2
                         JOIN oplata_rabot or2 ON or2.id = opz2.id_oplata_rabot
                         WHERE opz2.id_gryz_poz = gp.id) AS opl_akty,
                       -- [ПОСТАВКА 030] брак партии: сколько всего выявлено ОТК и
                       -- сколько идёт в вычет по фирме (актуальное решение брака —
                       -- «списать»/«вернуть подрядчику»/«переделать в ПТО»);
                       -- «допустить как годное» в вычет не входит
                       (SELECT COALESCE(SUM(b.zabrakovano_sht), 0) FROM braki b
                         WHERE b.id_gp = gp.id) AS brak_sht,
                       -- ✅ [ПОСТАВКА 068] в вычет идёт брак с решением
                       -- «списать окончательно»/«отправить подрядчику»
                       -- (актуальное решение); «допустить как годное»
                       -- оплачивается [050], «переделать в ПТО» оплачивается
                       -- в полном объёме (за вычетом н/ч, см. ниже)
                       (SELECT COALESCE(SUM(b2.zabrakovano_sht), 0) FROM braki b2
                         WHERE b2.id_gp = gp.id AND b2.id_resheniya IS NOT NULL
                           AND EXISTS (SELECT 1 FROM resheniya_tehnologa r2
                                        WHERE r2.id = b2.id_resheniya
                                          AND r2.status_resheniya IN ('aktivno', 'ispolneno')
                                          AND r2.tip_resheniya IN ('spisat_okonchatelno',
                                                                   'otpravit_podryadchiku'))) AS brak_vychet_sht,
                       -- [ПОСТАВКА 050] брак, ДОПУЩЕННЫЙ ОТК как годное
                       -- (активное/исполненное решение «допустить как годное»):
                       -- он ОПЛАЧИВАЕТСЯ (как и в вычете за брак [ПОСТАВКА 030],
                       -- где «допущено как годное» из снятия исключён) и из
                       -- годных к оплате НЕ вычитается
                       (SELECT COALESCE(SUM(b3.zabrakovano_sht), 0) FROM braki b3
                         JOIN resheniya_tehnologa r3 ON r3.id = b3.id_resheniya
                         WHERE b3.id_gp = gp.id
                           AND r3.status_resheniya IN ('aktivno', 'ispolneno')
                           AND r3.tip_resheniya = 'dopustit_kak_godnoe') AS brak_dop_sht,
                       -- ✅ [ПОСТАВКА 068] брак с решением «переделать в ПТО»:
                       -- ОПЛАЧИВАЕТСЯ В ПОЛНОМ ОБЪЁМЕ (цех ПТО переделает и
                       -- деталь пойдёт заказчику), поэтому к оплате добавляется
                       -- как годный, а в вычет не попадает
                       (SELECT COALESCE(SUM(b4.zabrakovano_sht), 0) FROM braki b4
                         JOIN resheniya_tehnologa r4 ON r4.id = b4.id_resheniya
                         WHERE b4.id_gp = gp.id
                           AND r4.status_resheniya IN ('aktivno', 'ispolneno')
                           AND r4.tip_resheniya = 'peredelat_v_pto') AS brak_peredelat_sht,
                       -- ✅ [ПОСТАВКА 068] допрасходы на переделку ПТО, ₽ =
                       -- сумма (нормочасы × стоимость 1 н/ч) по решениям
                       -- «переделать в ПТО» браков позиции — указывает
                       -- технолог (обязательные поля решения)
                       (SELECT COALESCE(SUM(r5.normochasy * r5.stoimost_normochasa), 0)
                          FROM braki b5
                         JOIN resheniya_tehnologa r5 ON r5.id = b5.id_resheniya
                         WHERE b5.id_gp = gp.id
                           AND r5.status_resheniya IN ('aktivno', 'ispolneno')
                           AND r5.tip_resheniya = 'peredelat_v_pto'
                           AND r5.normochasy IS NOT NULL
                           AND r5.stoimost_normochasa IS NOT NULL) AS doprashody_pto,
                       -- ✅ [ПОСТАВКА 068] ущерб от «списать окончательно», ₽ =
                       -- сумма ущерба (стоимость заготовок + транспортные
                       -- расходы), когда убытки несёт ПОДРЯДЧИК (его вина):
                       -- вычитается при оплате из годных
                       (SELECT COALESCE(SUM(r6.summa_uscherba), 0) FROM braki b6
                         JOIN resheniya_tehnologa r6 ON r6.id = b6.id_resheniya
                         WHERE b6.id_gp = gp.id
                           AND r6.status_resheniya IN ('aktivno', 'ispolneno')
                           AND r6.tip_resheniya = 'spisat_okonchatelno'
                           AND TRIM(COALESCE(r6.kto_neset_ubutki, '')) = 'подрядчик') AS uscherba_spisano,
                       -- ✅ [ПОСТАВКА 218] подрядный неоплачиваемый брак позиции, шт =
                       -- сумма браков с активным/исполненным решением технолога
                       -- «отправить подрядчику» либо «списать окончательно»,
                       -- когда убытки несёт ПОДРЯДЧИК (его вина). Позиция, ВЕСЬ
                       -- объём которой (kolvo_no_br + kolvo_yes_br) забракован
                       -- по вине подрядчика, оплате не подлежит и в режиме
                       -- ВЫБОРА позиций к привязке (operId) не показывается;
                       -- «признанная годная», «списанная по вине заказчика»
                       -- и «без брака» позиции оплачиваются как раньше
                       (SELECT COALESCE(SUM(b7.zabrakovano_sht), 0) FROM braki b7
                         JOIN resheniya_tehnologa r7 ON r7.id = b7.id_resheniya
                         WHERE b7.id_gp = gp.id
                           AND b7.id_resheniya IS NOT NULL
                           AND r7.status_resheniya IN ('aktivno', 'ispolneno')
                           AND (r7.tip_resheniya = 'otpravit_podryadchiku'
                             OR (r7.tip_resheniya = 'spisat_okonchatelno'
                                 AND TRIM(COALESCE(r7.kto_neset_ubutki, '')) = 'подрядчик'))) AS brak_podr_sht
                FROM gryz_poz gp
                LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
                LEFT JOIN plan p            ON p.id = pp.id_plana
                LEFT JOIN osnastka o        ON o.id = p.id_osnastka
                LEFT JOIN kp                ON kp.id = p.id_kp
                LEFT JOIN dogovor d         ON TRIM(COALESCE(d.nom_dogovor, '')) = TRIM(COALESCE(pp.dog_osnov, ''))
                LEFT JOIN cex_zatrat cz     ON cz.id = p.cex_zatrat
                WHERE ${operId ? 'gp.id_transporta = ?'
                               : `EXISTS (SELECT 1 FROM oplata_poz opzF
                                           WHERE opzF.id_gryz_poz = gp.id
                                             AND opzF.id_oplata_rabot = ?)`}
                ORDER BY o.nomer_chertezha, gp.id`, [operId || oplId]);

            // dogovor.nom_dogovor не уникален в БД — возможны дубли строки позиции
            // при совпадающих номерах договора у разных фирм: оставляем первую
            const seen = new Set();
            const out = [];
            for (const r of rows) {
                if (seen.has(r.id)) continue;
                seen.add(r.id);
                out.push(r);
            }
            // ✅ [ПОСТАВКА 218] в режиме ВЫБОРА позиций к привязке (operId)
            // позиции, ВЕСЬ объём которых забракован по вине подрядчика
            // (решения технолога «отправить подрядчику» / «списать
            // окончательно» с убытками подрядчика, статус активное/исполненное),
            // оплате не подлежат и в таблице выбора к привязке НЕ показываются.
            // Для позиций УЖЕ ПРИВЯЗАННОЙ платёжки (oplId) список не меняем —
            // существующие привязки остаются видимыми (можно снять).
            let payOut = out;
            if (operId && !oplId) {
                payOut = out.filter(r =>
                    (parseFloat(String(r.kolvo ?? '').replace(',', '.')) || 0) >
                    (parseFloat(String(r.brak_podr_sht ?? '').replace(',', '.')) || 0));
            }
            // ✅ T103: стоимость планового количества, ₽ = кол-во по заказу × цена КП
            // [ПОСТАВКА 050] stoim_gpoz — СТОИМОСТЬ ГОДНЫХ ГРУЗОВОЙ ПОЗИЦИИ
            // к оплате, ₽ = ГОДНЫЕ × цена КП. Платёжка привязывается именно к
            // ГРУЗОВЫМ ПОЗИЦИЯМ, поэтому авторасчёт распределения суммы в
            // модалке (колонка «Стоимость ₽», «⟳ Автозаполнение») считается
            // от stoim_gpoz, а не от stoim_plan (кол-во ПО ЗАКАЗУ × цена).
            // БРАК в объёме позиции НЕ ОПЛАЧИВАЕТСЯ: годные = кол-во ГП −
            // неоплачиваемый брак, где весь брак = max(заявленный
            // kolvo_yes_br, зарегистрированный ОТК brak_sht — регистрация
            // перекрывает заявку, один и тот же брак не задваивается, как в
            // [ПОСТАВКА 049] на протоколе совещаний), а брак, ДОПУЩЕННЫЙ ОТК
            // «как годное» (brak_dop_sht), ОПЛАЧИВАЕТСЯ — как и в вычете за
            // брак [ПОСТАВКА 030] — и из вычитания исключён. При заявке без
            // допущенных это kolvo_no_br (годные) × цена. Когда объём партии
            // отличается от плана (отправлено меньше/больше, компенсация
            // брака), stoim_plan завышал/занижал суммы распределения
            for (const r of payOut) {
                const k = parseFloat(String(r.kolvo_zak ?? '').replace(',', '.'));
                const c = parseFloat(String(r.cena_kp ?? '').replace(',', '.'));
                r.stoim_plan = (Number.isFinite(k) && Number.isFinite(c)) ? round2(k * c) : null;
                const kg = parseFloat(String(r.kolvo ?? '').replace(',', '.')) || 0;
                const brakYes = parseFloat(String(r.kolvo_yes_br ?? '').replace(',', '.')) || 0;
                const brakReg = parseFloat(String(r.brak_sht ?? '').replace(',', '.')) || 0;
                const brakDop = parseFloat(String(r.brak_dop_sht ?? '').replace(',', '.')) || 0;
                // ✅ [ПОСТАВКА 068] брак «переделать в ПТО» оплачивается как
                // годный (полное количество); допрасходы переделки
                // (н/ч × стоимость 1 н/ч) и ущерб списания (вина подрядчика)
                // идут в вычет за брак
                const brakPer = parseFloat(String(r.brak_peredelat_sht ?? '').replace(',', '.')) || 0;
                const doprashody = parseFloat(String(r.doprashody_pto ?? '').replace(',', '.')) || 0;
                const uscherba = parseFloat(String(r.uscherba_spisano ?? '').replace(',', '.')) || 0;
                const godnye = Math.max(kg - Math.max(brakYes, brakReg) + brakDop + brakPer, 0);
                r.stoim_gpoz = (Number.isFinite(kg) && Number.isFinite(c)) ? round2(godnye * c) : null;
                // [ПОСТАВКА 028] заказ ПТО с ШПЗ у каждого заказа («заказ (ШПЗ - …);
                // заказ (ШПЗ - …)») — определение ШПЗ как на «Деталях груза»
                r.zak_pto_shpz = zakPtoShpzStr(r.zak_pto);
                // [ПОСТАВКА 030] сколько снять по фирме за брак позиции, ₽ =
                // шт брака с решением (не «допущено как годное») × цена КП
                // ✅ [ПОСТАВКА 068] вычет за брак = стоимость брака
                // «списать»/«подрядчику» (шт × цена) + допрасходы переделки
                // ПТО + ущерб списания при вине подрядчика
                const vsht = parseFloat(r.brak_vychet_sht) || 0;
                const vyCena = (vsht > 0 && Number.isFinite(c)) ? vsht * c : 0;
                const vy = vyCena + doprashody + uscherba;
                r.vychet_brak = vy > 0 ? round2(vy) : null;
            }
            send(res, 200, payOut);
        } catch (e) {
            console.error('[oplataRabotRoutes.GET_POZICII]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // [ПОСТАВКА 052] POST /api/oplata/onec-export — «Сформировать экспорт
    // в 1С» (блок «Занесение акта в 1С», шаг 2): сборка строк формы для
    // загрузки счетов (шаблон templates/форма для загрузки счетов.xls)
    // по ВСЕМ СВЯЗАННЫМ позициям выбранной платежки.
    //   Тело: { oplId, pozicii: [{ id_gryz_poz, summa, zakazi: [№...] }] }
    //     summa  — «К опл. ₽» позиции (актуальное распределение платежки
    //              с экрана; fallback — сохранённая oplata_poz.summa);
    //     zakazi — выбранные пользователем заказы позиции (модалка
    //              «по каким заказам оплачивается позиция»); не переданы —
    //              все заказы позиции (plan.zak_pto).
    //   Строка файла: { st, shpz, peredel, summa, nds, zak_pto }:
    //     st      — статья, всегда «3D5»;
    //     shpz    — ШПЗ по заказу (helpers/shpz.js — те же правила, что при
    //               заполнении грузовых позиций; «ШПЗ - 230520220» → 230520220);
    //     peredel — из SIPORA: запрос «получение данных по заказу»
    //               (helpers/siporaZakaz.js), cell[2] цех изготовитель →
    //               справочник cex_zatrat.ceh → peredel (как на странице плана);
    //     summa   — «К опл. ₽» позиции / число выбранных заказов
    //               (равномерно, остаток копеек — первой строке позиции);
    //     nds     — из договора позиции (dogovor.hdc — та же ставка, что
    //               в поле «НДС, % (из договора)» формы);
    //     zak_pto — заказ ПТО строки (позиция × выбранный заказ).
    //   Предупреждения (warnings, экспорт НЕ блокируют): состояние заказа
    //   cell[22] ≠ «2» — «заказ не имеет статус открытого»; ШПЗ не
    //   определён; цех изготовителя нет в справочнике; НДС договора пуст;
    //   SIPORA недоступна для заказа.
    //   Ответ: { rows, warnings } — rows показывает страница (таблица с
    //   колонкой «Заказ ПТО»), файл — POST /onec-export-file.
    // ====================================================================
    async POST_ONEC_EXPORT(req, res) {
        try {
            const d = await parseBody(req);
            const oplId = String((d && d.oplId) || '').trim();
            if (!oplId) return send(res, 400, { error: 'Не выбрана платежка' });
            const pozs = Array.isArray(d && d.pozicii) ? d.pozicii : [];
            if (!pozs.length) return send(res, 400, { error: 'Нет позиций для экспорта' });

            const opl = await db.get(
                `SELECT id, nomer_akta_upd FROM oplata_rabot WHERE id = ?`, [oplId]);
            if (!opl) return send(res, 404, { error: 'Платежка не найдена: ' + oplId });

            // Данные позиций из БД: заказы плана (zak_pto), даты заказов
            // (data_zak [ПОСТАВКА 051]) и НДС договора (dogovor.hdc).
            const ids = [...new Set(
                pozs.map(p => String((p && p.id_gryz_poz) || '').trim()).filter(Boolean))];
            const ph = ids.map(() => '?').join(',');
            const dbRows = await db.all(`
                SELECT gp.id,
                       o.nomer_chertezha,
                       p.id AS id_plan,
                       p.zak_pto AS plan_zak_pto,
                       p.data_zak AS plan_data_zak,
                       d.nom_dogovor, d.hdc
                FROM gryz_poz gp
                LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
                LEFT JOIN plan p            ON p.id = pp.id_plana
                LEFT JOIN osnastka o        ON o.id = p.id_osnastka
                LEFT JOIN dogovor d         ON TRIM(COALESCE(d.nom_dogovor, '')) = TRIM(COALESCE(pp.dog_osnov, ''))
                WHERE gp.id IN (${ph})`, ids);
            const dbMap = new Map();   // дедуп (nom_dogovor не уникален — как в GET_POZICII)
            for (const r of dbRows) if (!dbMap.has(r.id)) dbMap.set(r.id, r);

            // сохранённые суммы привязки (fallback, если на экране пусто)
            const opzRows = await db.all(
                `SELECT id_gryz_poz, summa FROM oplata_poz WHERE id_oplata_rabot = ?`, [oplId]);
            const opzMap = new Map(opzRows.map(r => [r.id_gryz_poz, parseFloat(r.summa) || 0]));

            const cfg = loadEdoConfig();
            const zakCache = new Map();     // заказ → данные SIPORA (в рамках экспорта)
            const rows = [];
            const warnings = [];
            let siporaOk = 0, siporaFail = 0;
            // ✅ [ПОСТАВКА 220] закрытые/отменённые заказы (SIPORA cell[22] ≠ «2»):
            // при наличии — экспорт НЕ формируется и НЕ сохраняется, клиенту
            // возвращается список замены (диалог «заменить закрытые заказы на новые»)
            const closedZaks = [];
            const seenClosed = new Set();
            // ✅ [ПОСТАВКА 221] заказы, данные которых НЕ получены из-за
            // ОТСУТСТВИЯ связи с порталом (не «заказ не найден» — именно
            // соединение): если связи нет для ВСЕХ заказов — экспорт не
            // формируется, пользователь получает уведомление об отсутствии
            // связи, данные не изменяются и не перезаписываются
            const seenConnFail = new Set();

            for (const pc of pozs) {
                const gpId = String((pc && pc.id_gryz_poz) || '').trim();
                const info = dbMap.get(gpId);
                if (!info) {
                    warnings.push('Позиция ' + gpId + ': не найдена в базе — пропущена');
                    continue;
                }
                const chertezh = String(info.nomer_chertezha || gpId);

                // сумма «К опл. ₽»: с экрана (актуальное распределение) → БД
                let summa = parseFloat(String((pc && pc.summa) ?? '').replace(',', '.'));
                if (!Number.isFinite(summa) || summa <= 0) summa = opzMap.get(gpId) || 0;
                if (!(summa > 0)) {
                    warnings.push('Позиция ' + chertezh + ': нет суммы «К опл. ₽» — пропущена');
                    continue;
                }

                // заказы позиции (план) и выбор пользователя
                const planZaks = String(info.plan_zak_pto || '')
                    .split(';').map(s => s.trim()).filter(Boolean);
                const picked = Array.isArray(pc && pc.zakazi)
                    ? pc.zakazi.map(s => String(s).trim()).filter(Boolean) : [];
                const valid = picked.filter(z => planZaks.includes(z));
                if (picked.length && valid.length !== picked.length) {
                    warnings.push('Позиция ' + chertezh + ': заказ(ы) не из позиции отброшены (' +
                        picked.filter(z => !valid.includes(z)).join(', ') + ')');
                }
                const zakList = valid.length ? valid : planZaks;
                if (!zakList.length) {
                    warnings.push('Позиция ' + chertezh + ': у позиции нет заказов ПТО — пропущена');
                    continue;
                }

                // НДС — из договора позиции (dogovor.hdc)
                const hdcRaw = info.hdc == null ? '' : String(info.hdc).trim();
                const nds = parseFloat(hdcRaw.replace(',', '.'));
                if (!Number.isFinite(nds)) {
                    warnings.push('Позиция ' + chertezh + ': НДС не определён по договору ' +
                        (info.nom_dogovor || '—') + ' — в файле пусто');
                }

                // даты заказов плана [ПОСТАВКА 051]: 'д1;д2;д3' / 'д' (одна на
                // все заказы — старый формат) / ''
                const dates = String(info.plan_data_zak || '').split(';').map(s => s.trim());
                const oneDate = (dates.length === 1 && planZaks.length > 1) ? dates[0] : null;

                // равномерное распределение суммы по выбранным заказам:
                // округление до копеек, остаток — первой строке позиции
                const n = zakList.length;
                const part = round2(summa / n);
                const parts = zakList.map(() => part);
                parts[0] = round2(summa - part * (n - 1));

                for (let i = 0; i < n; i++) {
                    const zak = zakList[i];
                    const dataZak = oneDate !== null ? oneDate : (dates[i] || '');

                    let zd = zakCache.get(zak);
                    if (!zd) {
                        zd = await siporaZakaz.getZakazData(cfg, zak, dataZak);
                        zakCache.set(zak, zd);
                    }
                    if (zd.found) siporaOk++; else siporaFail++;

                    // ✅ [ПОСТАВКА 222] состояние заказа НЕ ОПРЕДЕЛЕНО: портал
                    // ответил НЕ данными — нет связи / страница-заглушка
                    // «сайт недоступен» / ошибка портала. «Заказ не найден» —
                    // ДЕФИНИТИВНЫЙ ответ (JSON без строк): заказ проверен и
                    // его нет — в барьер НЕ попадает.
                    if (!zd.found && !/^заказ не найден/i.test(zd.error || '')) {
                        seenConnFail.add(zak);
                    }

                    // передел: cell[2] цех изготовитель → справочник цехов
                    let peredel = '';
                    if (zd.found && zd.ceh_izgot) {
                        const cexRow = await siporaZakaz.peredelByCeh(db, zd.ceh_izgot);
                        if (cexRow && cexRow.peredel) {
                            peredel = cexRow.peredel;
                        } else {
                            warnings.push('Заказ ' + zak + ' (' + chertezh + '): цех изготовитель «' +
                                zd.ceh_izgot + '» не найден в справочнике цехов — передел не определён');
                        }
                    } else if (zd.found) {
                        warnings.push('Заказ ' + zak + ' (' + chertezh + '): в данных заказа нет цеха изготовителя — передел не определён');
                    } else {
                        warnings.push('Заказ ' + zak + ' (' + chertezh + '): данные заказа не получены (' +
                            (zd.error || 'нет ответа') + ') — передел не определён');
                    }

                    // ✅ [ПОСТАВКА 240] состояние заказа: cell[22] «2» ИЛИ «0»
                    // = открыт (открытые заказы ещё равны 0 — условие
                    // заказчика); зеркально GET_PTO_ZAKAZY (transportOperRoutes)
                    if (zd.found && !['2', '0'].includes(String(zd.sostoyanie).trim())) {
                        warnings.push('Заказ ' + zak + ' (' + chertezh + '): состояние «' +
                            (zd.sostoyanie || '—') + '» — заказ не имеет статус открытого');
                        // ✅ [ПОСТАВКА 220] заказ закрыт/отменён — в список замены
                        // (dedup: один и тот же заказ может быть у нескольких позиций)
                        if (!seenClosed.has(zak)) {
                            seenClosed.add(zak);
                            closedZaks.push({
                                idPlan: info.id_plan || null,
                                idGryzPoz: gpId,
                                chertezh,
                                zak,
                                sostoyanie: String(zd.sostoyanie || '').trim(),
                                dataZak: dataZak || ''
                            });
                        }
                    }

                    // ШПЗ по заказу — те же правила, что при заполнении
                    // грузовых позиций («Деталях груза»)
                    const shpzStr = shpzName(zak);
                    if (!shpzStr) {
                        warnings.push('Заказ ' + zak + ' (' + chertezh + '): ШПЗ не определён ' +
                            '(символы 3–5 заказа не в списках «с»/«о») — в файле пусто');
                    }
                    const shpzNum = shpzStr ? Number(shpzStr.replace(/\D/g, '')) : NaN;

                    rows.push({
                        id_gryz_poz: gpId,      // [ПОСТАВКА 053] для сохранения и infoPozDetails
                        st: '3D5',
                        shpz: Number.isFinite(shpzNum) ? shpzNum : '',
                        peredel,
                        summa: parts[i],
                        nds: Number.isFinite(nds) ? nds : '',
                        zak_pto: zak
                    });
                }
            }

            if (!rows.length) {
                return send(res, 400, { error: 'Строк экспорта не сформировано', warnings });
            }

            // ✅ [ПОСТАВКА 221/222] САЙТ АВТОВАЗа НЕ ОТВЕТИЛ ДАННЫМИ для ВСЕХ
            // заказов экспорта: состояния (cell[22]) определить НЕВОЗМОЖНО,
            // закрытые заказы НЕИЗВЕСТНЫ. По заданию заказчика: менять данные
            // нельзя — уведомляем пользователя, НИЧЕГО не меняем и не
            // перезаписываем: экспорт не формируется и не сохраняется
            // (сохранённый экспорт платёжки не затирается), план не трогается;
            // диалог замены НЕ показывается — у пользователя остаётся
            // активной кнопка «✖ Отмена». Классификация по содержимому
            // ответа ([ПОСТАВКА 222]): JSON = сайт работает; страница =
            // «сайт недоступен» (информация портала); нет ответа = нет связи;
            // ошибка портала (ERR / HTTP ≠ 200) = сайт не отдал данные.
            if (closedZaks.length === 0 && zakCache.size > 0 &&
                seenConnFail.size === zakCache.size) {
                const firstErr = [...zakCache.values()].find(z => !z.found &&
                    !/^заказ не найден/i.test(z.error || ''));
                const e = (firstErr && firstErr.error) || 'нет ответа';
                let connMsg;
                if (/^ошибка соединения/i.test(e)) {
                    connMsg = 'Нет связи с сервером АВТОВАЗа (' + e + ').';
                } else if (/^портал вернул страницу/i.test(e)) {
                    connMsg = 'Сервер АВТОВАЗа недоступен — портал вернул страницу вместо данных (' +
                        e.replace(/^портал вернул страницу вместо данных — /i, '') + ').';
                } else if (/^портал вернул ошибку/i.test(e)) {
                    connMsg = 'Портал АВТОВАЗа вернул ошибку (' +
                        e.replace(/^портал вернул ошибку: /i, '') + ').';
                } else {
                    connMsg = 'Сервер АВТОВАЗа не ответил данными (' + e + ').';
                }
                return send(res, 200, { noConnection: true, connError: e,
                    connMsg: connMsg +
                        ' Данные заказов не получены — экспорт не сформирован, данные не изменены. ' +
                        'Кнопка «✖ Отмена» — выйти без изменений.',
                    warnings });
            }

            // ✅ [ПОСТАВКА 220] есть закрытые/отменённые заказы — СНАЧАЛА
            // запрос пользователю «заменить закрытые заказы на новые»:
            // экспорт НЕ формируется и НЕ сохраняется (blocked), клиент
            // показывает диалог замены. После замены пользователь снова
            // нажимает «✔ Сформировать» — закрытых не останется.
            if (closedZaks.length) {
                return send(res, 200, { closedZaks, warnings, blocked: true });
            }

            // [ПОСТАВКА 053] СОХРАНЕНИЕ выбранных заказов за платёжкой: каждый
            // сформированный набор заменяет предыдущий (последний — действующий).
            // Повторный клик по кнопке показывает сохранённые строки БЕЗ нового
            // экспорта, infoPozDetails показывает, на какие заказы что списано
            await db.run(`DELETE FROM oplata_onec_rows WHERE id_oplata_rabot = ?`, [oplId]);
            for (const r of rows) {
                await db.run(
                    `INSERT INTO oplata_onec_rows
                        (id, id_oplata_rabot, id_gryz_poz, st, zak_pto, shpz, peredel, summa, nds)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [generateId('OEC'), oplId, r.id_gryz_poz || null, r.st || '3D5',
                     r.zak_pto || '', r.shpz === '' ? null : r.shpz, r.peredel || '',
                     r.summa === '' ? null : r.summa, r.nds === '' ? null : r.nds]);
            }
            const savedRow = await db.get(
                `SELECT MIN(created_at) AS m FROM oplata_onec_rows WHERE id_oplata_rabot = ?`, [oplId]);

            send(res, 200, { rows, warnings, sipora: { ok: siporaOk, fail: siporaFail },
                saved_at: (savedRow && savedRow.m) || '' });
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_ONEC_EXPORT]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // ✅ [ПОСТАВКА 220] POST /api/oplata/onec-replace-zak — ЗАМЕНА закрытого
    // заказа ПТО на новый (модалка «Экспорт в 1С», диалог замены).
    //   Вход: { idPlan, oldZak, newZak }.
    //   Шаги:
    //     1) проверка НОВОГО заказа на сервере АВТОВАЗа (SIPORA «получение
    //        данных по заказу», состояние cell[22]):
    //        — НЕТ СВЯЗИ с порталом → 503, БД НЕ трогаем: уведомляем
    //          пользователя, ничего не меняем и не перезаписываем — в
    //          диалоге остаётся активной кнопка «Отмена»;
    //        — заказ не найден / портал вернул ошибку → 400, БД НЕ трогаем;
    //        — новый заказ тоже закрыт (состояние ≠ «2»/«0», [240]) → 400, БД НЕ трогаем.
    //     2) УСПЕХ: строка заказов плана (plan.zak_pto) формируется заново —
    //        oldZak заменяется на newZak В ТОЙ ЖЕ ПОЗИЦИИ списка (несколько
    //        заказов — через «;», порядок остальных сохраняется); в data_zak
    //        на месте заменённого заказа — пустая дата (дата нового заказа
    //        неизвестна; формат «д1;;д3» допустим, см. [ПОСТАВКА 051]);
    //        UPDATE plan + СТАНДАРТНОЕ уведомление всех клиентов об
    //        изменении данных плана (wsManager.notifyDataChange).
    // ====================================================================
    async POST_REPLACE_ZAK(req, res) {
        try {
            const d = await parseBody(req);
            const idPlan = String((d && d.idPlan) || '').trim();
            const oldZak = String((d && d.oldZak) || '').trim();
            const newZak = String((d && d.newZak) || '').trim();
            if (!idPlan) return send(res, 400, { error: 'Не указана запись плана (idPlan)' });
            if (!oldZak) return send(res, 400, { error: 'Не указан заменяемый заказ (oldZak)' });
            if (!newZak) return send(res, 400, { error: 'Введите новый № заказа' });
            if (newZak === oldZak) {
                return send(res, 400, { error: 'Новый № заказа совпадает с заменяемым' });
            }

            const planRow = await db.get(
                `SELECT id, zak_pto, data_zak FROM plan WHERE id = ?`, [idPlan]);
            if (!planRow) return send(res, 404, { error: 'Запись плана не найдена: ' + idPlan });

            const zaks = String(planRow.zak_pto || '').split(';').map(s => s.trim());
            const idx = zaks.findIndex(z => z === oldZak);
            if (idx === -1) {
                return send(res, 400, { error: 'Заказ ' + oldZak + ' не найден в заказах ПТО записи плана (' +
                    String(planRow.zak_pto || '') + ') — возможно, уже заменён другим клиентом' });
            }
            // новый заказ не должен дублироваться в заказах позиции
            if (zaks.includes(newZak)) {
                return send(res, 400, { error: 'Заказ ' + newZak + ' уже есть в заказах ПТО позиции — дубль недопустим' });
            }

            // 1) проверка НОВОГО заказа на сервере АВТОВАЗа (связь + состояние)
            const cfg = loadEdoConfig();
            const zd = await siporaZakaz.getZakazData(cfg, newZak, '');
            if (!zd.found) {
                // ✅ [ПОСТАВКА 222] классификация по содержимому ответа:
                // «заказ не найден на портале» — ДЕФИНИТИВНЫЙ ответ (корректный
                // JSON без строк) — заказ проверен, его нет → 400.
                if (/^заказ не найден/i.test(zd.error || '')) {
                    return send(res, 400, { error: 'Новый заказ ' + newZak + ': не найден на портале — проверьте номер. ' +
                        'Замена не выполнена — данные не изменены.' });
                }
                // ✅ НЕТ связи / страница-заглушка «сайт недоступен» / ошибка
                // портала: состояние нового заказа определить НЕВОЗМОЖНО —
                // данные менять нельзя — уведомляем пользователя, ничего не
                // изменяем и не перезаписываем (в диалоге остаётся активной «Отмена»)
                return send(res, 503, { error: (zd.error || 'нет ответа') +
                    '. Состояние нового заказа определить невозможно — замена не выполнена, данные не изменены. ' +
                    'Диалог остаётся, кнопка «✖ Отмена» активна.' });
            }
            // ✅ [ПОСТАВКА 240] новый заказ должен быть ОТКРЫТ: cell[22]
            // «2» ИЛИ «0» (открытые заказы ещё равны 0 — условие заказчика);
            // зеркально GET_PTO_ZAKAZY (transportOperRoutes)
            if (!['2', '0'].includes(String(zd.sostoyanie || '').trim())) {
                return send(res, 400, { error: 'Новый заказ ' + newZak + ' тоже не открыт (состояние «' +
                    (zd.sostoyanie || '—') + '») — замена бессмысленна, данные не изменены.' });
            }

            // 2) УСПЕХ: новая строка заказов — замена В ТОЙ ЖЕ ПОЗИЦИИ списка
            zaks[idx] = newZak;
            const newZakStr = zaks.filter(Boolean).join(';');

            // даты заказов ([ПОСТАВКА 051]): 'д1;д2;д3' / 'д' (одна на все —
            // старый формат) / ''; дата заменённого заказа НЕИЗВЕСТНА (новый
            // заказ создан на портале, в plan даты нет) — на его месте
            // остаётся пустая дата; даты остальных заказов сохраняются
            const datesRaw = String(planRow.data_zak || '').split(';').map(s => s.trim());
            let dates = datesRaw.slice();
            if (datesRaw.length === 1 && zaks.length > 1) {
                // старый формат «одна дата на все заказы» → параллельный,
                // чтобы не приписать новую дату заменённому заказу
                dates = zaks.map((_, j) => (j === idx ? '' : datesRaw[0]));
            } else {
                while (dates.length < zaks.length) dates.push('');
                dates[idx] = '';
            }
            const hasDates = dates.some(x => x !== '');
            const newDataZak = hasDates ? dates.join(';') : '';

            await db.run(`UPDATE plan SET zak_pto = ?, data_zak = ? WHERE id = ?`,
                [newZakStr, newDataZak, idPlan]);

            // ✅ СТАНДАРТНЫЙ механизм уведомления всех клиентов об изменении
            // данных плана (как PUT /api/plan): WS data_changed → страницы
            // перезагружают таблицы плана
            wsManager.notifyDataChange('plan', 'update', idPlan);

            send(res, 200, { ok: true, idPlan, oldZak, newZak,
                zak_pto: newZakStr, data_zak: newDataZak });
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_REPLACE_ZAK]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // [ПОСТАВКА 053] GET /api/oplata/onec-export?oplId= — СОХРАНЁННЫЕ
    // строки экспорта платёжки (последний сформированный набор, см.
    // POST /onec-export): { rows, saved_at }. Повторный клик по кнопке
    // «Сформировать экспорт в 1С» показывает эти строки без нового
    // запроса; пересобрать — «⟳ Сформировать заново» в окне результата.
    // ====================================================================
    async GET_ONEC_EXPORT(req, res, url) {
        try {
            const oplId = (url.searchParams.get('oplId') || '').trim();
            if (!oplId) return send(res, 400, { error: 'Не указана платёжка (oplId)' });
            const rows = await db.all(
                `SELECT id_gryz_poz, st, zak_pto, shpz, peredel, summa, nds, created_at
                 FROM oplata_onec_rows WHERE id_oplata_rabot = ? ORDER BY rowid`, [oplId]);
            const out = rows.map(r => ({
                id_gryz_poz: r.id_gryz_poz || '',
                st: r.st || '3D5',
                shpz: (r.shpz === null || r.shpz === undefined) ? '' : r.shpz,
                peredel: r.peredel || '',
                summa: (r.summa === null || r.summa === undefined) ? '' : r.summa,
                nds: (r.nds === null || r.nds === undefined) ? '' : r.nds,
                zak_pto: r.zak_pto || ''
            }));
            send(res, 200, { rows: out, saved_at: rows.length ? rows[0].created_at : '' });
        } catch (e) {
            console.error('[oplataRabotRoutes.GET_ONEC_EXPORT]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // [ПОСТАВКА 054] POST /api/oplata/reestr-print — печать реестра
    // переданных платежно-расчетных документов по шаблону
    // templates/шаблон Реестр.xlsx ({ oplId }):
    //   • шапка: «РЕЕСТР № <id платёжки> от <текущая дата>» (B2),
    //     «Поставщик <фирма>» (B5 — фирма транспортной операции позиций);
    //   • блоки по договорам позиций платёжки: строка «УПД № …»
    //     (№ акта/УПД), строки «Заказ № … от …» (заказы к договору
    //     планов позиций платёжки); при номере счёт-фактуры, ОТЛИЧНОМ
    //     от номера акта, — отдельная строка «Счёт-Фактура № …»
    //     (последней строкой первого блока, как в образце шаблона);
    //   • колонки строки блока: B — № договора, C — «от <дата>»,
    //     D — документ/заказы/счёт-фактура, E — кол-во экз. (1),
    //     F — сумма платёжки с НДС (значение «Итого с НДС, ₽» /
    //     oplSummaSNds: ставка НДС — из договора позиций, ndsRateFor);
    //   • подписи («Сдал», «Телефон», «Принято на проверку») и их
    //     значения берутся из шаблона и располагаются после строк данных.
    // ====================================================================
    async POST_REESTR_PRINT(req, res) {
        try {
            const d = await parseBody(req);
            const oplId = String((d && d.oplId) || '').trim();
            if (!oplId) return send(res, 400, { error: 'Не выбрана платежка' });
            const opl = await db.get('SELECT * FROM oplata_rabot WHERE id = ?', [oplId]);
            if (!opl) return send(res, 404, { error: 'Оплата не найдена' });

            // поставщик — фирма транспортной операции первой привязанной позиции
            const fr = await db.get(`
                SELECT f.naimenovanie AS firma
                FROM oplata_poz opz
                JOIN gryz_poz gp ON gp.id = opz.id_gryz_poz
                JOIN transport_oper t ON t.id = gp.id_transporta
                JOIN firmy f ON f.id_firmy = t.id_firma
                WHERE opz.id_oplata_rabot = ? LIMIT 1`, [oplId]);
            const firma = (fr && fr.firma) ? String(fr.firma).trim() : '';

            // договоры позиций платёжки и заказы к договору (по планам позиций)
            const dogRows = await db.all(`
                SELECT DISTINCT d.nom_dogovor, d.data_dogovor
                FROM oplata_poz opz
                JOIN gryz_poz gp ON gp.id = opz.id_gryz_poz
                LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
                LEFT JOIN dogovor d ON TRIM(COALESCE(d.nom_dogovor, '')) = TRIM(COALESCE(pp.dog_osnov, ''))
                WHERE opz.id_oplata_rabot = ? AND COALESCE(pp.dog_osnov, '') != ''
                  AND d.nom_dogovor IS NOT NULL
                ORDER BY d.nom_dogovor`, [oplId]);
            if (!dogRows.length) {
                return send(res, 400, { error: 'У позиций платежки не найдены договоры — реестр не сформирован' });
            }
            const zakRows = await db.all(`
                SELECT DISTINCT d.nom_dogovor, z.nomer_zakaza, z.data_zakaza
                FROM oplata_poz opz
                JOIN gryz_poz gp ON gp.id = opz.id_gryz_poz
                LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
                LEFT JOIN dogovor d ON TRIM(COALESCE(d.nom_dogovor, '')) = TRIM(COALESCE(pp.dog_osnov, ''))
                LEFT JOIN plan p ON p.id = pp.id_plana
                LEFT JOIN poz_zakaz_dogovora pz ON pz.id_plana = p.id
                LEFT JOIN zakaz_po_dogovoru z ON z.id = pz.id_zakaza_po_dogovoru
                WHERE opz.id_oplata_rabot = ? AND COALESCE(pp.dog_osnov, '') != ''
                  AND z.nomer_zakaza IS NOT NULL
                ORDER BY d.nom_dogovor, z.nomer_zakaza`, [oplId]);
            const zakByDog = new Map();
            zakRows.forEach(r => {
                const k = String(r.nom_dogovor);
                if (!zakByDog.has(k)) zakByDog.set(k, []);
                zakByDog.get(k).push(r);
            });

            // сумма с НДС — «Итого с НДС, ₽» (oplSummaSNds): ставка из договора
            const rate = await ndsRateFor(db, oplId, null);
            const base = parseFloat(opl.summa_k_oplate) || 0;
            const nds = rate != null ? round2(base * rate / 100) : null;
            const totalNds = nds != null ? round2(base + nds) : base;

            const fmtDate = (iso) => {
                const s = String(iso || '').trim();
                return /^\d{4}-\d{2}-\d{2}/.test(s)
                    ? s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(0, 4)
                    : s;
            };

            // строки блока: акт → заказы к договору → счёт-фактура (только
            // если её номер отличается от номера акта — как в образце шаблона)
            const aktNum = String(opl.nomer_akta_upd || '').trim();
            const sfNum = String(opl.nomer_schet_faktura || '').trim();
            const aktStr = aktNum ? (/^упд/i.test(aktNum) ? aktNum : 'УПД № ' + aktNum) : '';
            const sfStr = (sfNum && sfNum !== aktNum) ? 'Счёт-Фактура № ' + sfNum : '';
            const blocks = dogRows.map(dr => {
                const dog = String(dr.nom_dogovor);
                const lines = [];
                if (aktStr) lines.push(aktStr);
                (zakByDog.get(dog) || []).forEach(zr => {
                    const dd = fmtDate(zr.data_zakaza);
                    lines.push('Заказ № ' + String(zr.nomer_zakaza) + (dd ? ' от ' + dd : ''));
                });
                return { dog, data: fmtDate(dr.data_dogovor), lines };
            });
            if (sfStr && blocks.length) blocks[0].lines.push(sfStr);

            const ExcelJS = require('exceljs');
            const path = require('path');
            const tpl = path.join(__dirname, '..', '..', 'templates', 'шаблон Реестр.xlsx');
            const wb = new ExcelJS.Workbook();
            await wb.xlsx.readFile(tpl);
            const ws = wb.getWorksheet('Лист1');
            if (!ws) return send(res, 500, { error: 'В шаблоне «шаблон Реестр.xlsx» нет листа «Лист1»' });

            // значения и стили подписей — из шаблона (до очистки данных)
            const podpisi = ['B13', 'D13', 'B14', 'C14', 'D14', 'B16'].map(addr => ({
                addr, value: structuredClone(ws.getCell(addr).value),
                style: structuredClone(ws.getCell(addr).style || {})
            }));

            // образцы стилей строк данных: 9 — строка документа (А/B/C/D/E/F
            // центрированы), 10 — строка заказа (D по левому краю)
            const styleAkt = [1, 2, 3, 4, 5, 6].map(c => structuredClone(ws.getRow(9).getCell(c).style || {}));
            const styleRest = [1, 2, 3, 4, 5, 6].map(c => structuredClone(ws.getRow(10).getCell(c).style || {}));

            // объединения строк данных образца — убрать (блоки разной высоты)
            ['A9:A11', 'B9:B11', 'C9:C11'].forEach(range => {
                try { ws.unmergeCells(range); } catch (e) { /* нет в шаблоне — не страшно */ }
            });
            // очистить старую область данных (строки 9 и далее): граница
            // ФИКСИРУЕТСЯ до цикла — ws.actualRowCount пересчитывается по
            // мере очистки и цикл с ним обрывается раньше, оставляя хвосты
            // («Принято на проверку» в середине реестра)
            const cleanTo = Math.max(ws.rowCount, 21);
            for (let r = 9; r <= cleanTo; r++) {
                for (let c = 1; c <= 7; c++) {
                    const cell = ws.getRow(r).getCell(c);
                    cell.value = null;
                    cell.numFmt = 'General';
                }
            }

            const setCell = (r, c, v, style) => {
                const cell = ws.getRow(r).getCell(c);
                cell.value = v;
                if (style) cell.style = structuredClone(style);
                return cell;
            };

            // блоки данных со строки 9; A/B/C — по высоте блока (merge),
            // F — сумма с НДС в первой строке первого блока
            const today = new Date();
            const todayRu = String(today.getDate()).padStart(2, '0') + '.' +
                String(today.getMonth() + 1).padStart(2, '0') + '.' + today.getFullYear();
            let r = 9;
            let blkNo = 0;
            const blockStart = [];
            blocks.forEach(b => {
                const n = Math.max(b.lines.length, 1);
                blkNo++;
                blockStart.push({ start: r, n, no: blkNo });
                const st = styleAkt;
                setCell(r, 1, blkNo, st[0]);
                setCell(r, 2, /^№/.test(b.dog) ? b.dog : '№ ' + b.dog, st[1]);
                setCell(r, 3, b.data ? 'от ' + b.data : '', st[2]);
                const fc = setCell(r, 6, blkNo === 1 ? totalNds : null, st[5]);
                fc.numFmt = '#,##0.00';
                setCell(r, 4, b.lines[0] || '', st[3]);
                setCell(r, 5, 1, st[4]);
                r++;
                for (let i = 1; i < n; i++) {
                    setCell(r, 4, b.lines[i] || '', styleRest[3]);
                    setCell(r, 5, 1, styleRest[4]);
                    r++;
                }
            });
            blockStart.forEach(b => {
                if (b.n > 1) {
                    try {
                        ws.mergeCells('A' + b.start + ':A' + (b.start + b.n - 1));
                        ws.mergeCells('B' + b.start + ':B' + (b.start + b.n - 1));
                        ws.mergeCells('C' + b.start + ':C' + (b.start + b.n - 1));
                    } catch (e) { /* пересечение — не критично */ }
                }
            });

            // шапка: № реестра = идентификатор платёжки + текущая дата;
            // поставщик — фирма платёжки (префиксы берутся из шаблона)
            const b2 = String(ws.getCell('B2').value || '');
            const m2 = b2.match(/^(\s*)РЕЕСТР/);
            ws.getCell('B2').value = (m2 ? m2[1] : ' '.repeat(41)) +
                'РЕЕСТР № ' + oplId + ' от ' + todayRu;
            const b5 = String(ws.getCell('B5').value || '');
            const m5 = b5.match(/^\s*Поставщик\s*/);
            ws.getCell('B5').value = (m5 ? m5[0] : 'Поставщик               ') + firma;

            // подписи — после строк данных (как в шаблоне: Сдал / Телефон /
            // Принято на проверку, с исходными значениями и стилями)
            const pod = Object.fromEntries(podpisi.map(p => [p.addr, p]));
            const putPod = (addr, row) => {
                const p = pod[addr];
                if (!p) return;
                const cell = ws.getCell(addr.replace(/\d+/, String(row)));
                cell.value = p.value;
                cell.style = structuredClone(p.style);
            };
            putPod('B13', r + 1); putPod('D13', r + 1);
            putPod('B14', r + 2); putPod('C14', r + 2); putPod('D14', r + 2);
            putPod('B16', r + 4);

            const ws2 = wb.getWorksheet('2');
            if (ws2) wb.removeWorksheet(ws2.id);
            ws.name = 'Реестр';

            const buf = await wb.xlsx.writeBuffer();
            res.writeHead(200, {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': `attachment; filename="reestr.xlsx"; filename*=UTF-8''${encodeURIComponent('Реестр № ' + oplId + '.xlsx')}`,
                'Access-Control-Allow-Origin': '*'
            });
            res.end(Buffer.from(buf));
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_REESTR_PRINT]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // [ПОСТАВКА 052] POST /api/oplata/onec-export-file — файл для 1С по
    // переданным строкам (результат POST /onec-export): { rows: [...] }.
    // Шаблон templates/форма для загрузки счетов.xls — старый бинарный
    // формат BIFF (.xls): Node-средствами проекта (exceljs) он не
    // формируется, поэтому файл создаётся в СОВРЕМЕННОМ .xlsx с той же
    // структурой (лист «Лист1»: статья | шпз | передел | сумма | ндс).
    // ====================================================================
    async POST_ONEC_EXPORT_FILE(req, res) {
        try {
            const d = await parseBody(req);
            const rows = Array.isArray(d && d.rows) ? d.rows : [];
            if (!rows.length) return send(res, 400, { error: 'Нет строк для выгрузки' });

            const ExcelJS = require('exceljs');
            const wb = new ExcelJS.Workbook();
            wb.creator = 'Система управления производством';
            const ws = wb.addWorksheet('Лист1');
            ws.columns = [{ width: 10 }, { width: 14 }, { width: 12 }, { width: 14 }, { width: 8 }];
            // шапка — как в шаблоне «форма для загрузки счетов.xls»
            ws.addRow(['статья', 'шпз', 'передел', 'сумма', 'ндс']);
            for (const r of rows) {
                ws.addRow([
                    String(r.st || '3D5'),
                    r.shpz === '' || r.shpz === null || r.shpz === undefined ? null : Number(r.shpz),
                    String(r.peredel || ''),
                    r.summa === '' || r.summa === null || r.summa === undefined ? null : Number(r.summa),
                    r.nds === '' || r.nds === null || r.nds === undefined ? null : Number(r.nds)
                ]);
            }
            ws.getColumn(4).numFmt = '0.00';
            ws.getColumn(5).numFmt = '0';
            const buf = await wb.xlsx.writeBuffer();
            res.writeHead(200, {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': `attachment; filename="forma_dlya_zagruzki_schetov.xlsx"; filename*=UTF-8''${encodeURIComponent('форма для загрузки счетов.xlsx')}`,
                'Access-Control-Allow-Origin': '*'
            });
            res.end(Buffer.from(buf));
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_ONEC_EXPORT_FILE]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // GET /api/oplata/zapisi?firma=&data=&tip=&zakdog=&zakpto=&nomshag=[&operId=]
    // ✅ T107: ПЛАТЕЖНЫЕ ДОКУМЕНТЫ — главная таблица страницы. Со сброшенными
    // фильтрами показывает ВСЕ платежки (привязка списка к выбранной операции
    // больше не нужна — оператор редактирует платежки напрямую). Фильтры те
    // же, что у транспортных операций, и отбирают платежку по её привязанным
    // грузовым позициям (oplata_poz → gryz_poz):
    //   firma / data — через операцию позиции (transport_oper);
    //   tip / nomshag — через шаг маршрута партии (shagi_marshruta);
    //   zakdog / zakpto — через заказы и zak_pto плана позиции.
    // operId — устаревший параметр (совместимость: фильтр по одной операции).
    // Колонки Фирма / № запр. / № зак. дог. — списки через запятую
    // (GROUP_CONCAT DISTINCT) по позициям платежки.
    // НДС и «с НДС» вычисляются на лету: ставка — из договора первой
    // привязанной позиции (dog_osnov → dogovor.hdc), в БД не хранится.
    // ✅ T104: raspred — распределённая по позициям сумма (может быть меньше
    //          суммы документа); ✅ T106: ne_rasp — остаток.
    // ====================================================================
    async GET_ZAPISI(req, res, url) {
        try {
            const q = url.searchParams;
            const operId  = (q.get('operId')  || '').trim(); // устаревший (T102–T106)
            const firma   = (q.get('firma')   || '').trim();
            const data    = (q.get('data')    || '').trim();
            const tip     = (q.get('tip')     || '').trim();
            const zakdog  = (q.get('zakdog')  || '').trim();
            const zakpto  = (q.get('zakpto')  || '').trim();
            const nomshag = (q.get('nomshag') || '').trim();

            // позиции платежки (общий корень подзапросов колонок;
            // WHERE oPz.id_oplata_rabot = op.id каждый подзапрос добавляет сам)
            const POZ = `FROM oplata_poz oPz
                         JOIN gryz_poz gPz ON gPz.id = oPz.id_gryz_poz`;

            let sql = `
                SELECT op.id, op.tip_oplaty, op.nomer_akta_upd,
                       op.data_predostavleniya_dok, op.nomer_schet_faktura,
                       op.summa_k_oplate, op.primechanie, op.created_at,
                       op.ssylka_doc, op.ssylka_scan_reestra, op.data_vneseniya_1s,
                       op.email_otpravki, op.data_email_otpravki,
                       (SELECT COUNT(DISTINCT opz.id_gryz_poz) FROM oplata_poz opz
                         WHERE opz.id_oplata_rabot = op.id) AS poz_count,
                       (SELECT COALESCE(SUM(opz.summa), 0) FROM oplata_poz opz
                         WHERE opz.id_oplata_rabot = op.id) AS raspred,
                       (SELECT GROUP_CONCAT(DISTINCT fN.naimenovanie) ${POZ}
                         JOIN transport_oper tN ON tN.id = gPz.id_transporta
                         JOIN firmy fN ON fN.id_firmy = tN.id_firma
                         WHERE oPz.id_oplata_rabot = op.id) AS firma_name,
                       (SELECT GROUP_CONCAT(DISTINCT zN.n_zaprosa) ${POZ}
                         JOIN plan_perevozok pNz ON pNz.id = gPz.id_plana
                         JOIN plan plN ON plN.id = pNz.id_plana
                         JOIN kp kN ON kN.id_plana = plN.id
                         JOIN zapros_kp zN ON zN.id = kN.id_zaprosa_kp
                         WHERE oPz.id_oplata_rabot = op.id
                           AND COALESCE(zN.n_zaprosa, '') != '') AS n_zaprosa,
                       (SELECT GROUP_CONCAT(DISTINCT zD.nomer_zakaza) ${POZ}
                         JOIN plan_perevozok pZd ON pZd.id = gPz.id_plana
                         JOIN plan plZ ON plZ.id = pZd.id_plana
                         JOIN poz_zakaz_dogovora pzZ ON pzZ.id_plana = plZ.id
                         JOIN zakaz_po_dogovoru zD ON zD.id = pzZ.id_zakaza_po_dogovoru
                         WHERE oPz.id_oplata_rabot = op.id) AS zak_dog_list
                FROM oplata_rabot op
                WHERE 1 = 1`;
            const params = [];
            if (operId) {  // ✅ совместимость с T102–T106
                sql += ` AND EXISTS (
                    SELECT 1 FROM oplata_poz oOz
                    JOIN gryz_poz gOz ON gOz.id = oOz.id_gryz_poz
                    WHERE oOz.id_oplata_rabot = op.id AND gOz.id_transporta = ?)`;
                params.push(operId);
            }
            if (firma) {
                sql += ` AND EXISTS (
                    SELECT 1 FROM oplata_poz oFz
                    JOIN gryz_poz gFz ON gFz.id = oFz.id_gryz_poz
                    JOIN transport_oper tF ON tF.id = gFz.id_transporta
                    WHERE oFz.id_oplata_rabot = op.id AND tF.id_firma = ?)`;
                params.push(firma);
            }
            if (data) {
                sql += ` AND EXISTS (
                    SELECT 1 FROM oplata_poz oDz
                    JOIN gryz_poz gDz ON gDz.id = oDz.id_gryz_poz
                    JOIN transport_oper tD ON tD.id = gDz.id_transporta
                    WHERE oDz.id_oplata_rabot = op.id AND tD.otgruzka_data LIKE ?)`;
                params.push(data + '%');
            }
            if (tip) {
                sql += ` AND EXISTS (
                    SELECT 1 FROM oplata_poz oTz
                    JOIN gryz_poz gTz ON gTz.id = oTz.id_gryz_poz
                    JOIN plan_perevozok pTz ON pTz.id = gTz.id_plana
                    JOIN shagi_marshruta sTz ON sTz.id_shag = pTz.id_shag
                    JOIN transport_types tTt ON tTt.id_tipa = sTz.id_tipa_perevozki
                    WHERE oTz.id_oplata_rabot = op.id AND tTt.nazvanie_operatsii = ?)`;
                params.push(tip);
            }
            if (nomshag) {
                sql += ` AND EXISTS (
                    SELECT 1 FROM oplata_poz oSz
                    JOIN gryz_poz gSz ON gSz.id = oSz.id_gryz_poz
                    JOIN plan_perevozok pSz ON pSz.id = gSz.id_plana
                    JOIN shagi_marshruta sSz ON sSz.id_shag = pSz.id_shag
                    WHERE oSz.id_oplata_rabot = op.id AND CAST(sSz.nom_shag AS TEXT) = ?)`;
                params.push(nomshag);
            }
            if (zakdog) {
                sql += ` AND EXISTS (
                    SELECT 1 FROM oplata_poz oZz
                    JOIN gryz_poz gZz ON gZz.id = oZz.id_gryz_poz
                    JOIN plan_perevozok pZz ON pZz.id = gZz.id_plana
                    JOIN plan plZz ON plZz.id = pZz.id_plana
                    JOIN poz_zakaz_dogovora pZzd ON pZzd.id_plana = plZz.id
                    JOIN zakaz_po_dogovoru zZd ON zZd.id = pZzd.id_zakaza_po_dogovoru
                    WHERE oZz.id_oplata_rabot = op.id
                      AND COALESCE(zZd.nomer_zakaza, '') GLOB ?)`;
                params.push(cyrGlobPattern(zakdog));
            }
            if (zakpto) {
                sql += ` AND EXISTS (
                    SELECT 1 FROM oplata_poz oPz2
                    JOIN gryz_poz gPz2 ON gPz2.id = oPz2.id_gryz_poz
                    JOIN plan_perevozok pPz2 ON pPz2.id = gPz2.id_plana
                    JOIN plan plPz2 ON plPz2.id = pPz2.id_plana
                    WHERE oPz2.id_oplata_rabot = op.id
                      AND COALESCE(plPz2.zak_pto, '') GLOB ?)`;
                params.push(cyrGlobPattern(zakpto));
            }
            sql += ' ORDER BY op.created_at DESC, op.id';

            const rows = await db.all(sql, params);

            for (const r of rows) {
                const d = await db.get(`
                    SELECT d.hdc, d.nom_dogovor
                    FROM oplata_poz opz
                    JOIN gryz_poz gp ON gp.id = opz.id_gryz_poz
                    LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
                    LEFT JOIN dogovor d ON TRIM(COALESCE(d.nom_dogovor, '')) = TRIM(COALESCE(pp.dog_osnov, ''))
                    WHERE opz.id_oplata_rabot = ? AND d.hdc IS NOT NULL AND TRIM(CAST(d.hdc AS TEXT)) != ''
                    ORDER BY opz.id LIMIT 1`, [r.id]);
                const rate = d ? parseFloat(String(d.hdc).replace(',', '.')) : NaN;
                const s = parseFloat(r.summa_k_oplate) || 0;
                r.nds_rate = Number.isFinite(rate) ? rate : null;
                r.nds_nom_dogovor = d ? (d.nom_dogovor || '') : '';
                r.summa_nds   = r.nds_rate != null ? round2(s * r.nds_rate / 100) : null;
                r.summa_s_nds = r.nds_rate != null ? round2(s + s * r.nds_rate / 100) : null;
                r.limit_rasp = oplLimit(s); // ✅ T105: лимит распределения (сумма документа без НДС)
                // ✅ T106: НЕ распределено — остаток платежки, который ещё можно
                // распределить по позициям (оператору видно, сколько осталось)
                r.ne_rasp = round2(r.limit_rasp - (parseFloat(r.raspred) || 0));
            }
            send(res, 200, rows);
        } catch (e) {
            console.error('[oplataRabotRoutes.GET_ZAPISI]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // GET /api/oplata/raspredelenie?oplId=          (✅ T104)
    // Распределение оплаты по грузовым позициям: [{id_gryz_poz, summa}]
    // ====================================================================
    async GET_RASPRED(req, res, url) {
        try {
            const oplId = (url.searchParams.get('oplId') || '').trim();
            if (!oplId) return send(res, 400, { error: 'Не указана оплата (oplId)' });
            const rows = await db.all(
                `SELECT id_gryz_poz, summa FROM oplata_poz WHERE id_oplata_rabot = ? ORDER BY id`,
                [oplId]);
            send(res, 200, rows);
        } catch (e) {
            console.error('[oplataRabotRoutes.GET_RASPRED]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // POST /api/oplata/zapisi
    // Создать оплату и распределить сумму по выбранным грузовым позициям
    // { id_oper, pozIds: [...], pozSum: [{id, summa}] | {id: summa},
    //   tip_oplaty, nomer_akta_upd, data_predostavleniya_dok,
    //   nomer_schet_faktura, summa_k_oplate, primechanie }
    // ✅ T104: сумма документа распределяется ЧАСТЯМИ по позициям;
    //          ✅ T105: Σ распределений ≤ сумма документа БЕЗ НДС.
    // ====================================================================
    async POST_ZAPIS(req, res) {
        try {
            const d = await parseBody(req);
            if (!d.id_oper) return send(res, 400, { error: 'Не выбрана транспортная операция' });
            const err = validateFields(d);
            if (err) return send(res, 400, { error: err });

            const sums = parsePozSum(d.pozSum);
            if (!sums || sums.size === 0) {
                return send(res, 400, { error: 'Отметьте грузовые позиции и укажите суммы распределения — оплата должна быть привязана хотя бы к одной позиции' });
            }
            const pozIds = Array.from(sums.keys());
            const ph = pozIds.map(() => '?').join(',');
            // позиции должны принадлежать выбранной операции
            const ok = await db.all(
                `SELECT id FROM gryz_poz WHERE id_transporta = ? AND id IN (${ph})`,
                [d.id_oper, ...pozIds]);
            if (ok.length !== pozIds.length) {
                return send(res, 400, { error: 'Некоторые позиции не относятся к выбранной транспортной операции' });
            }

            // ✅ [ПОСТАВКА 216] 2-я доработка: одна грузовая позиция не может
            // быть привязана к двум и более платежкам (исключение дублей
            // платежей). При СОЗДАНИИ позиция не должна иметь НИ ОДНОЙ связи
            // oplata_poz (существующие отклоняются целиком)
            const bound = await db.all(
                `SELECT gp.id FROM gryz_poz gp
                  JOIN oplata_poz opz ON opz.id_gryz_poz = gp.id
                  WHERE gp.id IN (${ph})`, pozIds);
            if (bound.length > 0) {
                return send(res, 400, {
                    error: 'Позиции уже привязаны к другим платежкам — одна грузовая позиция не может быть оплачена дважды. Снимите привязку у прежних платежек или уберите эти позиции из набора.'
                });
            }

            // ✅ T105: лимит — сумма документа БЕЗ НДС (НДС — расчётный)
            const summaDoc = parseFloat(d.summa_k_oplate) || 0;
            const limit = oplLimit(summaDoc);
            const total = round2(Array.from(sums.values()).reduce((a, b) => a + b, 0));
            if (total > limit + 0.011) {
                return send(res, 400, { error: `Сумма распределения по позициям (${total.toFixed(2)} ₽) превышает сумму документа (${limit.toFixed(2)} ₽)` });
            }

            const id = generateId('OR');
            await db.run(
                `INSERT INTO oplata_rabot
                 (id, tip_oplaty, nomer_akta_upd, data_predostavleniya_dok, nomer_schet_faktura, summa_k_oplate, primechanie)
                 VALUES (?,?,?,?,?,?,?)`,
                [
                    id,
                    d.tip_oplaty,
                    d.nomer_akta_upd || '',
                    d.data_predostavleniya_dok || '',
                    d.nomer_schet_faktura || '',
                    summaDoc,
                    d.primechanie || ''
                ]);
            for (const [pid, s] of sums) {
                await db.run(
                    `INSERT INTO oplata_poz (id, id_oplata_rabot, id_gryz_poz, summa) VALUES (?,?,?,?)`,
                    [generateId('OPZ'), id, pid, s]);
            }
            // совместимость (T102): первая оплата позиции в gryz_poz.id_oplata_rabot
            await db.run(
                `UPDATE gryz_poz SET id_oplata_rabot = ?
                 WHERE id IN (${ph}) AND id_oplata_rabot IS NULL`, [id, ...pozIds]);

            wsManager.notifyDataChange('oplata_rabot', 'add', id);
            wsManager.notifyDataChange('gryz_poz', 'update', pozIds.join(','));
            send(res, 201, { id });
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_ZAPIS]', e);
            send(res, 400, { error: e.message });
        }
    },

    // ====================================================================
    // PUT /api/oplata/zapisi/:id — обновить поля оплаты
    // (привязка позиций и суммы меняются действием «привязать»)
    // ====================================================================
    async PUT_ZAPIS(req, res, url) {
        try {
            const id = req.url.split('/')[4]; // ✅ T102 fix3: /api/oplata/zapisi/:id
            const d = await parseBody(req);
            const err = validateFields(d);
            if (err) return send(res, 400, { error: err });

            const cur = await db.get('SELECT id FROM oplata_rabot WHERE id = ?', [id]);
            if (!cur) return send(res, 404, { error: 'Оплата не найдена' });

            // ✅ T105: при изменении суммы документа проверяем уже распределённое
            // (лимит — сумма документа БЕЗ НДС)
            const limit = oplLimit(d.summa_k_oplate);
            const agg = await db.get(
                `SELECT COALESCE(SUM(summa), 0) AS t FROM oplata_poz WHERE id_oplata_rabot = ?`, [id]);
            const total = round2(parseFloat(agg ? agg.t : 0));
            if (total > limit + 0.011) {
                return send(res, 400, { error: `Сумма документа (${limit.toFixed(2)} ₽ без НДС) меньше уже распределённой по позициям (${total.toFixed(2)} ₽) — сначала измените распределение` });
            }

            await db.run(
                `UPDATE oplata_rabot
                 SET tip_oplaty = ?, nomer_akta_upd = ?, data_predostavleniya_dok = ?,
                     nomer_schet_faktura = ?, summa_k_oplate = ?, primechanie = ?
                 WHERE id = ?`,
                [
                    d.tip_oplaty,
                    d.nomer_akta_upd || '',
                    d.data_predostavleniya_dok || '',
                    d.nomer_schet_faktura || '',
                    parseFloat(d.summa_k_oplate) || 0,
                    d.primechanie || '',
                    id
                ]);
            wsManager.notifyDataChange('oplata_rabot', 'update', id);
            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[oplataRabotRoutes.PUT_ZAPIS]', e);
            send(res, 400, { error: e.message });
        }
    },

    // ====================================================================
    // DELETE /api/oplata/zapisi/:id — удалить оплату, сняв привязку позиций
    // ====================================================================
    async DELETE_ZAPIS(req, res, url) {
        try {
            const id = req.url.split('/')[4]; // ✅ T102 fix3: /api/oplata/zapisi/:id
            const cur = await db.get('SELECT id FROM oplata_rabot WHERE id = ?', [id]);
            if (!cur) return send(res, 404, { error: 'Оплата не найдена' });

            await db.run('DELETE FROM oplata_poz WHERE id_oplata_rabot = ?', [id]);
            // [ПОСТАВКА 053] сохранённые строки экспорта в 1С платёжки
            await db.run('DELETE FROM oplata_onec_rows WHERE id_oplata_rabot = ?', [id]);
            await db.run('DELETE FROM oplata_rabot WHERE id = ?', [id]);
            // совместимость: позиции, где эта оплата была «первой», — пересчёт
            await db.run(`UPDATE gryz_poz SET id_oplata_rabot =
                            (SELECT opz.id_oplata_rabot FROM oplata_poz opz
                              WHERE opz.id_gryz_poz = gryz_poz.id ORDER BY opz.id LIMIT 1)
                          WHERE id_oplata_rabot = ?`, [id]);

            wsManager.notifyDataChange('oplata_rabot', 'delete', id);
            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[oplataRabotRoutes.DELETE_ZAPIS]', e);
            send(res, 400, { error: e.message });
        }
    },

    // ====================================================================
    // POST /api/oplata/privyazat — привязать отмеченные позиции к оплате
    // и установить/обновить суммы распределения (UPSERT)
    // { id_oper, oplId, pozIds: [...], pozSum: [{id, summa}] | {id: summa} }
    // ====================================================================
    async POST_PRIVYAZAT(req, res) {
        try {
            const d = await parseBody(req);
            if (!d.oplId) return send(res, 400, { error: 'Не выбрана оплата для привязки' });
            const opl = await db.get('SELECT * FROM oplata_rabot WHERE id = ?', [d.oplId]);
            if (!opl) return send(res, 404, { error: 'Оплата не найдена' });

            const sums = parsePozSum(d.pozSum);
            if (!sums || sums.size === 0) {
                return send(res, 400, { error: 'Отметьте грузовые позиции и укажите суммы распределения' });
            }
            const pozIds = Array.from(sums.keys());
            const ph = pozIds.map(() => '?').join(',');
            const ok = await db.all(
                `SELECT id FROM gryz_poz WHERE id_transporta = ? AND id IN (${ph})`,
                [d.id_oper, ...pozIds]);
            if (ok.length !== pozIds.length) {
                return send(res, 400, { error: 'Некоторые позиции не относятся к выбранной транспортной операции' });
            }

            // ✅ [ПОСТАВКА 216] 2-я доработка: запрет привязки одной позиции
            // к 2+ платежкам (исключение дублей платежей). Привязки к САМОЙ
            // этой платежке (UPSERT сумм) разрешены; связи с ДРУГИМИ
            // платежками отклоняют набор целиком
            const bound = await db.all(
                `SELECT gp.id FROM gryz_poz gp
                  JOIN oplata_poz opz ON opz.id_gryz_poz = gp.id
                  WHERE gp.id IN (${ph}) AND opz.id_oplata_rabot != ?`,
                [...pozIds, d.oplId]);
            if (bound.length > 0) {
                return send(res, 400, {
                    error: 'Позиции уже привязаны к другим платежкам — одна грузовая позиция не может быть оплачена дважды. Снимите привязку у прежних платежек или уберите эти позиции из набора.'
                });
            }

            // ✅ T105: лимит документа БЕЗ НДС с учётом уже распределённого
            // по позициям ВНЕ текущего набора
            const limit = oplLimit(opl.summa_k_oplate);
            const aggAll = await db.get(
                `SELECT COALESCE(SUM(summa), 0) AS t FROM oplata_poz WHERE id_oplata_rabot = ?`, [d.oplId]);
            const aggSet = await db.get(
                `SELECT COALESCE(SUM(summa), 0) AS t FROM oplata_poz
                 WHERE id_oplata_rabot = ? AND id_gryz_poz IN (${ph})`, [d.oplId, ...pozIds]);
            const other = round2((aggAll ? aggAll.t : 0) - (aggSet ? aggSet.t : 0));
            const total = round2(other + Array.from(sums.values()).reduce((a, b) => a + b, 0));
            if (total > limit + 0.011) {
                return send(res, 400, { error: `Сумма распределения по документу (${total.toFixed(2)} ₽) превысит сумму платежки (${limit.toFixed(2)} ₽): по другим позициям уже распределено ${other.toFixed(2)} ₽` });
            }

            let cnt = 0;
            for (const [pid, s] of sums) {
                const ex = await db.get(
                    `SELECT id FROM oplata_poz WHERE id_oplata_rabot = ? AND id_gryz_poz = ?`,
                    [d.oplId, pid]);
                if (ex) {
                    await db.run(`UPDATE oplata_poz SET summa = ? WHERE id = ?`, [s, ex.id]);
                    cnt++;
                } else if (s > 0) {
                    // новая связь с нулевой суммой не создаётся — оператор
                    // осознанно оставил поле пустым/нулём
                    await db.run(
                        `INSERT INTO oplata_poz (id, id_oplata_rabot, id_gryz_poz, summa) VALUES (?,?,?,?)`,
                        [generateId('OPZ'), d.oplId, pid, s]);
                    cnt++;
                }
            }
            // совместимость (T102): первая оплата позиции
            await db.run(
                `UPDATE gryz_poz SET id_oplata_rabot = ?
                 WHERE id IN (${ph}) AND id_oplata_rabot IS NULL`, [d.oplId, ...pozIds]);

            wsManager.notifyDataChange('gryz_poz', 'update', pozIds.join(','));
            send(res, 200, { ok: true, count: cnt });
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_PRIVYAZAT]', e);
            send(res, 400, { error: e.message });
        }
    },

    // ====================================================================
    // PUT /api/oplata/zapisi/:id/step — поля шагов работы с платежкой (✅ T106)
    // { patch: { ssylka_doc, ssylka_scan_reestra, data_vneseniya_1s,
    //            email_otpravki, data_email_otpravki } }
    // Шаг 1 «Прикрепить PDF документа» — ssylka_doc;
    // шаг 2 (аванс) — email_otpravki + data_email_otpravki;
    // шаг 2 (окончательный расчёт) — data_vneseniya_1s (занесение акта в 1С);
    // шаг 4 «Скан подписанного реестра» — ssylka_scan_reestra.
    // ====================================================================
    async PUT_STEP(req, res, url) {
        try {
            const id = req.url.split('/')[4]; // /api/oplata/zapisi/:id/step
            const d = await parseBody(req);
            const p = (d && d.patch) || {};
            const ALLOWED = ['ssylka_doc', 'ssylka_scan_reestra', 'data_vneseniya_1s',
                             'email_otpravki', 'data_email_otpravki'];
            const set = [];
            const params = [];
            for (const k of ALLOWED) {
                if (!Object.prototype.hasOwnProperty.call(p, k)) continue;
                let v = p[k];
                if (v === null || v === undefined) v = '';
                v = String(v).trim();
                if ((k === 'ssylka_doc' || k === 'ssylka_scan_reestra') && v &&
                    !/^\/uploads\/oplata\//.test(v)) {
                    return send(res, 400, { error: 'Недопустимый путь файла: ' + v });
                }
                set.push(`${k} = ?`);
                params.push(v);
            }
            if (!set.length) return send(res, 400, { error: 'Нет полей для обновления' });
            const cur = await db.get('SELECT id FROM oplata_rabot WHERE id = ?', [id]);
            if (!cur) return send(res, 404, { error: 'Оплата не найдена' });
            params.push(id);
            await db.run(`UPDATE oplata_rabot SET ${set.join(', ')} WHERE id = ?`, params);
            wsManager.notifyDataChange('oplata_rabot', 'update', id);
            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[oplataRabotRoutes.PUT_STEP]', e);
            send(res, 400, { error: e.message });
        }
    },

    // ====================================================================
    // POST /api/oplata/upload-file — прикрепить PDF платежки/реестра (✅ T106)
    // Сырая загрузка (как /api/orders/upload-file): ?name=&kind=doc|reestr
    // Файлы: public/uploads/oplata/, только .pdf, лимит 25 МБ.
    // ====================================================================
    async POST_UPLOAD_FILE(req, res, url) {
        try {
            const name = url.searchParams.get('name') || 'file.pdf';
            const kind = url.searchParams.get('kind') === 'reestr' ? 'reestr' : 'doc';
            const safe = String(name).replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(-120) || 'file.pdf';
            if (!/\.pdf$/i.test(safe)) {
                return send(res, 400, { error: 'Прикрепить можно только файл PDF' });
            }
            const dir = path.join(__dirname, '..', '..', 'public', 'uploads', 'oplata');
            fs.mkdirSync(dir, { recursive: true });

            const chunks = [];
            let size = 0;
            await new Promise((resolve, reject) => {
                req.on('data', c => {
                    size += c.length;
                    if (size > 25 * 1024 * 1024) { reject(new Error('Файл больше 25 МБ')); req.destroy(); return; }
                    chunks.push(c);
                });
                req.on('error', reject);
                req.on('end', resolve);
            });
            if (!chunks.length) return send(res, 400, { error: 'Пустое тело запроса' });

            const fname = Date.now() + '_' + safe;
            fs.writeFileSync(path.join(dir, fname), Buffer.concat(chunks));
            send(res, 200, { ok: true, path: '/uploads/oplata/' + encodeURIComponent(fname), name: safe });
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_UPLOAD_FILE]', e);
            send(res, 400, { error: e.message });
        }
    },

    // ====================================================================
    // POST /api/oplata/send-email — шаг 2 (аванс): отправить PDF платежки
    // на почту, указанную оператором в поле «Email» шага 2  { oplId, email }
    // ====================================================================
    async POST_SEND_EMAIL(req, res) {
        try {
            const d = await parseBody(req);
            if (!d.oplId) return send(res, 400, { error: 'Не выбрана оплата' });
            const opl = await db.get('SELECT * FROM oplata_rabot WHERE id = ?', [d.oplId]);
            if (!opl) return send(res, 404, { error: 'Оплата не найдена' });
            if (!opl.ssylka_doc || !String(opl.ssylka_doc).trim()) {
                return send(res, 400, { error: 'Сначала прикрепите PDF платёжного документа (шаг 1)' });
            }
            const { list, invalid } = normalizeAddressList(d.email || '');
            if (invalid.length) return send(res, 400, { error: 'Некорректный адрес: ' + invalid.join(', ') });
            if (!list.length) return send(res, 400, { error: 'Укажите адрес получателя в поле «Email»' });

            const docName = decodeURIComponent(String(opl.ssylka_doc).split('/').pop() || '');
            const docPath = path.join(__dirname, '..', '..', 'public', 'uploads', 'oplata', docName);
            if (!fs.existsSync(docPath)) {
                return send(res, 400, { error: 'Файл документа не найден на сервере: ' + docName });
            }
            const dokNum = [opl.nomer_akta_upd ? ('№ ' + opl.nomer_akta_upd) : '',
                            opl.nomer_schet_faktura ? ('счёт-фактура № ' + opl.nomer_schet_faktura) : '']
                           .filter(Boolean).join(', ');
            const subject = 'Оплата работ — платёжный документ' + (dokNum ? ' ' + dokNum : '');
            const body = [
                'Уважаемые коллеги!',
                '',
                'Направляем во вложении платёжный документ' +
                    (dokNum ? ' (' + dokNum + ')' : '') +
                    ' по предоплате (авансу) за изготовление оснастки.',
                '',
                ...SIGNATURE.split('\n')
            ].join('\n');
            await sendEmail({ to: list.join(','), subject, body, attachments: [docPath] });

            const now = new Date();
            const p2 = n => String(n).padStart(2, '0');
            const dt = `${p2(now.getDate())}.${p2(now.getMonth() + 1)}.${now.getFullYear()} ${p2(now.getHours())}:${p2(now.getMinutes())}`;
            await db.run('UPDATE oplata_rabot SET email_otpravki = ?, data_email_otpravki = ? WHERE id = ?',
                [list.join(';'), dt, d.oplId]);
            wsManager.notifyDataChange('oplata_rabot', 'update', d.oplId);
            send(res, 200, { ok: true, date: dt, email: list.join(';') });
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_SEND_EMAIL]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ================================================================
    // ✅ [ПОСТАВКА 214] 3-я + 4-я доработки: шаг 5 — уведомление
    // инженера о проведении оплаты.
    //
    // GET /api/oplata/engineer-emails — 4-я доработка: адреса, КОМУ РАНЕЕ
    // отправлялось (DISTINCT oplata_rabot.email_otpravki), с датой последней
    // отправки (MAX data_email_otpravki) — для селекта «Кому» шага 5.
    // ================================================================
    async GET_ENGINEER_EMAILS(req, res, url) {
        try {
            // ✅ [ПОСТАВКА 215] 2-я доработка: список адресов — ПО ТИПУ оплаты
            // (tip=avans — свои адреса, okonchatelny_raschet — свои,
            // НЕ смешиваются); без tip — все адреса (совместимость)
            const q = url.searchParams;
            const tip = String(q.get('tip') || '').trim();
            const tipOk = ['avans', 'okonchatelny_raschet'].includes(tip);
            const params = [];
            let where = `WHERE TRIM(COALESCE(email_otpravki, '')) != ''`;
            if (tipOk) { where += ` AND tip_oplaty = ?`; params.push(tip); }
            // адреса в email_otpravki могут быть списком через «;» —
            // разворачиваем ПО ОТДЕЛЬНОСТИ (уникальные адреса)
            const rows = await db.all(`
                SELECT email_otpravki, data_email_otpravki FROM oplata_rabot
                ${where} ORDER BY data_email_otpravki DESC`, params);
            const byEmail = new Map();
            for (const r of rows) {
                const dt = String(r.data_email_otpravki || '').trim();
                for (let a of String(r.email_otpravki || '').split(/[;,\s]+/)) {
                    a = a.trim();
                    if (!a) continue;
                    const prev = byEmail.get(a);
                    if (!prev || !dt) byEmail.set(a, dt || prev || '');
                }
            }
            const out = [...byEmail.entries()].map(([email, last_date]) => ({ email, last_date }));
            out.sort((a, b) => (a.last_date < b.last_date ? 1 : -1));
            send(res, 200, out);
        } catch (e) {
            console.error('[oplataRabotRoutes.GET_ENGINEER_EMAILS]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ---------- [ПОСТАВКА 214] общая часть писем шага 5 ----------

    // Платёжка + её позиции (для текста и вложений):
    //   firma_name — фирма операции позиций; zak_dog_list — «№ (от дд.мм.гггг)»
    //   заказов к договору; perечень позиций — № чертежа/наименование/заказы/кол-во.
    async _oplWithPoz(oplId) {
        const opl = await db.get('SELECT * FROM oplata_rabot WHERE id = ?', [oplId]);
        if (!opl) return null;
        const poz = await db.all(`
            SELECT gp.id AS gp_id, o.nomer_chertezha, o.naimenovanie,
                   (COALESCE(gp.kolvo_no_br, 0) + COALESCE(gp.kolvo_yes_br, 0)) AS kolvo,
                   opz.summa AS k_opl,
                   (SELECT GROUP_CONCAT(DISTINCT fN.naimenovanie) FROM oplata_poz oPz
                     JOIN gryz_poz gPz ON gPz.id = oPz.id_gryz_poz
                     JOIN transport_oper tN ON tN.id = gPz.id_transporta
                     JOIN firmy fN ON fN.id_firmy = tN.id_firma
                     WHERE oPz.id_oplata_rabot = ?) AS firma_name,
                   (SELECT GROUP_CONCAT(DISTINCT zN.nomer_zakaza) FROM oplata_poz oPz2
                     JOIN gryz_poz gPz2 ON gPz2.id = oPz2.id_gryz_poz
                     JOIN plan_perevozok pZd ON pZd.id = gPz2.id_plana
                     JOIN plan plZ ON plZ.id = pZd.id_plana
                     JOIN poz_zakaz_dogovora pzZ ON pzZ.id_plana = plZ.id
                     JOIN zakaz_po_dogovoru zN ON zN.id = pzZ.id_zakaza_po_dogovoru
                     WHERE oPz2.id_oplata_rabot = ?) AS zak_dog_list,
                   (SELECT GROUP_CONCAT(DISTINCT zd.nomer_zakaza || ' от ' ||
                          CASE WHEN COALESCE(zd.data_zakaza, '') != ''
                               THEN substr(zd.data_zakaza, 9, 2) || '.' ||
                                    substr(zd.data_zakaza, 6, 2) || '.' ||
                                    substr(zd.data_zakaza, 1, 4)
                               ELSE '' END) FROM oplata_poz oPz3
                     JOIN gryz_poz gPz3 ON gPz3.id = oPz3.id_gryz_poz
                     JOIN plan_perevozok pZ3x ON pZ3x.id = gPz3.id_plana
                     JOIN plan pl3 ON pl3.id = pZ3x.id_plana
                     JOIN poz_zakaz_dogovora pz3 ON pz3.id_plana = pl3.id
                     JOIN zakaz_po_dogovoru zd ON zd.id = pz3.id_zakaza_po_dogovoru
                     WHERE oPz3.id_oplata_rabot = ?) AS zak_dog_dates,
                   (SELECT dN.nom_dogovor || COALESCE(' от ' ||
                          CASE WHEN COALESCE(dN.data_dogovor, '') != ''
                               THEN substr(dN.data_dogovor, 9, 2) || '.' ||
                                    substr(dN.data_dogovor, 6, 2) || '.' ||
                                    substr(dN.data_dogovor, 1, 4)
                               ELSE '' END, '') FROM oplata_poz oPz4
                     JOIN gryz_poz gPz4 ON gPz4.id = oPz4.id_gryz_poz
                     JOIN plan_perevozok pZ4x ON pZ4x.id = gPz4.id_plana
                     LEFT JOIN dogovor dN ON TRIM(COALESCE(dN.nom_dogovor, '')) =
                                               TRIM(COALESCE(pZ4x.dog_osnov, ''))
                     WHERE oPz4.id_oplata_rabot = ? AND dN.nom_dogovor IS NOT NULL
                     ORDER BY oPz4.id LIMIT 1) AS dogovor_str,
                   (SELECT zd2.ssylka_scan_podpisannogo FROM oplata_poz oPz5
                     JOIN gryz_poz gPz5 ON gPz5.id = oPz5.id_gryz_poz
                     JOIN plan_perevozok pZ5x ON pZ5x.id = gPz5.id_plana
                     JOIN plan pl5 ON pl5.id = pZ5x.id_plana
                     JOIN poz_zakaz_dogovora pz5 ON pz5.id_plana = pl5.id
                     JOIN zakaz_po_dogovoru zd2 ON zd2.id = pz5.id_zakaza_po_dogovoru
                     WHERE oPz5.id_oplata_rabot = ?
                       AND TRIM(COALESCE(zd2.ssylka_scan_podpisannogo, '')) != ''
                     ORDER BY oPz5.id LIMIT 1) AS scan_dogovora_path
            FROM oplata_poz opz
            JOIN gryz_poz gp ON gp.id = opz.id_gryz_poz
            LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
            LEFT JOIN plan p ON p.id = pp.id_plana
            LEFT JOIN osnastka o ON o.id = p.id_osnastka
            WHERE opz.id_oplata_rabot = ?
            ORDER BY o.nomer_chertezha, gp.id`,
            [oplId, oplId, oplId, oplId, oplId, oplId]);
        // дедупликация (dog_osnov может дать дубли строк) — по gp_id
        const seen = new Set();
        const pozDedup = [];
        for (const r of poz) {
            if (seen.has(r.gp_id)) continue;
            seen.add(r.gp_id);
            pozDedup.push(r);
        }
        return { opl, poz: pozDedup };
    },

    // Сборка письма шага 5 (аванс / окончательный расчёт — разные тексты)
    // + список путей вложений на сервере. to — адрес(а) через ';'/','.
    _buildEngineerMail(data, to) {
        const { opl, poz } = data;
        const avans = String(opl.tip_oplaty) === 'avans';
        const firma = (poz.find(r => r.firma_name) || {}).firma_name || '';
        const docNum = String(opl.nomer_akta_upd || '').trim();

        // вложения: PDF платёжного документа (шаг 1, ost1Attach) — всегда;
        // аванс — ПЛЮС скан подписанного заказа к договору (шаг 3 страницы
        // «Заказы к договорам»: zakaz_po_dogovoru.ssylka_scan_podpisannogo)
        const attachments = [];
        const docName = decodeURIComponent(String(opl.ssylka_doc || '').split('/').pop() || '');
        if (docName) {
            attachments.push(path.join(__dirname, '..', '..', 'public', 'uploads', 'oplata', docName));
        }
        if (avans) {
            const scanName = decodeURIComponent(String((poz.find(r => r.scan_dogovora_path) || {}).scan_dogovora_path || '')
                .split('/').pop() || '');
            if (scanName) {
                attachments.push(path.join(__dirname, '..', '..', 'public', 'uploads', 'zakaz', scanName));
            }
        }

        // тексты писем
        let body;
        if (avans) {
            // аванс: направляю счёт на оплату аванса <фирма> <№ заказа с датой> к
            // договору № <№ с датой>; вложения — скан договора + PDF платёжки
            const zakStr = String((poz.find(r => r.zak_dog_dates) || {}).zak_dog_dates || '').split(/[,;]/)
                .map(s => s.trim()).filter(Boolean).join('; ');
            const dogStr = String((poz.find(r => r.dogovor_str) || {}).dogovor_str || '');
            const lines = [
                'Уважаемые коллеги!',
                '',
                `Направляю счёт на оплату аванса ${firma} № ${docNum}` +
                    (zakStr ? ` по ${zakStr}` : '') +
                    (dogStr ? ` к договору ${dogStr}` : '') + '.',
                'Во вложении счёт на оплату аванса и скан заказа к договору.',
                '',
                ...SIGNATURE.split('\n')
            ];
            body = lines.join('\n');
        } else {
            // окончательный расчёт: перечень прикреплённых к платежке позиций
            // (№ чертежа, наименование, заказы, кол-во) — работы выполнены
            // и направлены на оплату <дата занесения акта в 1С>
            const dt1c = String(opl.data_vneseniya_1s || '').trim();
            const d1s = dt1c ? dt1c.replace(/^(\d{4})-(\d{2})-(\d{2}).*/, '$3.$2.$1') : '';
            const items = poz.map(r => {
                const zaks = String(r.zak_dog_list || '').split(',').map(s => s.trim()).filter(Boolean).join('; ');
                const parts = [r.nomer_chertezha || '', r.naimenovanie || ''];
                if (zaks) parts.push('заказ: ' + zaks);
                parts.push('кол-во: ' + (r.kolvo ?? ''));
                return '  • ' + parts.filter(Boolean).join(' — ');
            });
            const lines = [
                'Уважаемые коллеги!',
                '',
                `Сообщаю, что по оснастке (${firma || '—'}${docNum ? ', платёжный документ № ' + docNum : ''})` +
                    ' весь перечень прикреплённых к платежке позиций:',
                ...(items.length ? items : ['  • (позиции не привязаны)']),
                '',
                'Работы выполнены и направлены на оплату' +
                    (d1s ? ` — дата занесения акта в 1С ${d1s}` : '') + '.',
                '',
                'Во вложении платёжный документ (PDF).',
                '',
                ...SIGNATURE.split('\n')
            ];
            body = lines.join('\n');
        }

        const subject = avans
            ? 'Оплата работ — счёт на оплату аванса' + (docNum ? ' № ' + docNum : '')
            : 'Оплата работ — работы выполнены и направлены на оплату' + (docNum ? ' (№ ' + docNum + ')' : '');

        // ✅ [ПОСТАВКА 215] 4-я доработка: копия отправки — как у всех
        // почтовых писем приложения (emailRoutes.js)
        const cc = 'igor.chesnokov@vaz.ru;Aleksandr.Tyurin@vaz.ru';

        return {
            to,
            subject,
            body,
            attachments,
            avans,
            cc,
            attachNames: attachments.map(p => path.basename(p))
        };
    },

    // POST /api/oplata/engineer-email-preview — предпросмотр письма шага
    // уведомления { oplId, email } → { subject, body, to, cc, attachments }
    // (текст тем же конструктором, что и при реальной отправке)
    async POST_ENGINEER_EMAIL_PREVIEW(req, res) {
        try {
            const d = await parseBody(req);
            if (!d.oplId) return send(res, 400, { error: 'Не выбрана оплата' });
            const data = await this._oplWithPoz(d.oplId);
            if (!data) return send(res, 404, { error: 'Оплата не найдена' });
            if (!String(data.opl.ssylka_doc || '').trim()) {
                return send(res, 400, { error: 'Сначала прикрепите PDF платёжного документа (шаг 1)' });
            }
            const { list, invalid } = normalizeAddressList(d.email || '');
            if (invalid.length) return send(res, 400, { error: 'Некорректный адрес: ' + invalid.join(', ') });
            if (!list.length) return send(res, 400, { error: 'Укажите адрес получателя' });

            const mail = this._buildEngineerMail(data, list.join(';'));
            send(res, 200, {
                subject: mail.subject,
                body: mail.body,
                to: mail.to,
                cc: mail.cc,   // ✅ [ПОСТАВКА 215] 4-я доработка: копия — как у всех писем
                avans: mail.avans,
                attachments: mail.attachNames.map(n => decodeURIComponent(n))
            });
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_ENGINEER_EMAIL_PREVIEW]', e);
            send(res, 500, { error: e.message });
        }
    },

    // POST /api/oplata/engineer-email — отправка уведомления (шаг 2 у аванса /
    // шаг 5 у окончательного расчёта)
    // { oplId, email, body? } (body — отредактированный текст из предпросмотра)
    // После отправки: email_otpravki = адреса, data_email_otpravki = текущая
    // дата/время отправки (2-я доработка — история для комбобокса Email);
    // копия письма (cc) — как у всех писем приложения
    async POST_ENGINEER_EMAIL(req, res) {
        try {
            const d = await parseBody(req);
            if (!d.oplId) return send(res, 400, { error: 'Не выбрана оплата' });
            const data = await this._oplWithPoz(d.oplId);
            if (!data) return send(res, 404, { error: 'Оплата не найдена' });
            if (!String(data.opl.ssylka_doc || '').trim()) {
                return send(res, 400, { error: 'Сначала прикрепите PDF платёжного документа (шаг 1)' });
            }
            const { list, invalid } = normalizeAddressList(d.email || '');
            if (invalid.length) return send(res, 400, { error: 'Некорректный адрес: ' + invalid.join(', ') });
            if (!list.length) return send(res, 400, { error: 'Укажите адрес получателя' });

            const mail = this._buildEngineerMail(data, list.join(';'));
            // текст мог быть отредактирован в предпросмотре (модалка шага 5)
            const body = (typeof d.body === 'string' && d.body.trim()) ? d.body : mail.body;
            for (const att of mail.attachments) {
                if (!fs.existsSync(att)) {
                    return send(res, 400, {
                        error: 'Вложение не найдено на сервере: ' + path.basename(att) +
                               ' (проверьте прикреплённые файлы шагов 1/3)'
                    });
                }
            }
            await sendEmail({ to: list.join(','), subject: mail.subject, body,
                              attachments: mail.attachments, cc: mail.cc });   // ✅ [ПОСТАВКА 215] копия — как у всех

            const now = new Date();
            const p2 = n => String(n).padStart(2, '0');
            const dt = `${p2(now.getDate())}.${p2(now.getMonth() + 1)}.${now.getFullYear()} ${p2(now.getHours())}:${p2(now.getMinutes())}`;
            // ✅ [ПОСТАВКА 215] 1-я доработка: дата отправки хранится ТОЛЬКО в
            // существующей колонке data_email_otpravki (data_email_uved удалена);
            // email_otpravki — адреса отправки (история для комбобокса «Кому»)
            await db.run('UPDATE oplata_rabot SET email_otpravki = ?, data_email_otpravki = ? WHERE id = ?',
                [list.join(';'), dt, d.oplId]);
            wsManager.notifyDataChange('oplata_rabot', 'update', d.oplId);
            send(res, 200, { ok: true, date: dt, email: list.join(';'), avans: mail.avans });
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_ENGINEER_EMAIL]', e);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // POST /api/oplata/otvyazat — снять привязку отмеченных позиций
    // { id_oper, pozIds: [...], oplId }   (✅ T104: oplId — привязка
    // снимается для УКАЗАННОЙ платежки; связи других платежек позиции
    // сохраняются)
    // ====================================================================
    async POST_OTVYAZAT(req, res) {
        try {
            const d = await parseBody(req);
            if (!Array.isArray(d.pozIds) || d.pozIds.length === 0) {
                return send(res, 400, { error: 'Отметьте грузовые позиции' });
            }
            if (!d.oplId) {
                return send(res, 400, { error: 'Не выбрана оплата — снимите привязку в контексте конкретной платежки' });
            }
            const ph = d.pozIds.map(() => '?').join(',');
            await db.run(
                `DELETE FROM oplata_poz
                 WHERE id_oplata_rabot = ? AND id_gryz_poz IN (${ph})`,
                [d.oplId, ...d.pozIds]);
            // совместимость: пересчёт «первой» оплаты позиций
            await db.run(`UPDATE gryz_poz SET id_oplata_rabot =
                            (SELECT opz.id_oplata_rabot FROM oplata_poz opz
                              WHERE opz.id_gryz_poz = gryz_poz.id ORDER BY opz.id LIMIT 1)
                          WHERE id IN (${ph}) AND id_oplata_rabot = ?`, [...d.pozIds, d.oplId]);
            wsManager.notifyDataChange('gryz_poz', 'update', d.pozIds.join(','));
            send(res, 200, { ok: true, count: d.pozIds.length });
        } catch (e) {
            console.error('[oplataRabotRoutes.POST_OTVYAZAT]', e);
            send(res, 400, { error: e.message });
        }
    }
});
