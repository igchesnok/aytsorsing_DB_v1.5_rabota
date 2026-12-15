// ============================================================
// src/routes/brakiRoutes.js
// ✅ T57: БРАК И WORKFLOW ОТК → ТЕХНОЛОГ
// Таблицы: braki, otk_zamery, braki_files, resheniya_tehnologa, braki_history
// Очередь ОТК: gryz_poz → transport_oper(napravlenie='Входящая'),
// прибытие свершилось (pribytie_data <= сегодня), маркер приёмки gp.data_otk
// ==== [ПОСТАВКА 031] удаление выбранной записи:
//   DELETE /api/braki/:id — брак + ВСЕ связанные записи (решения технолога,
//   замеры, файлы, история, заявка на перевозку брака), количества партии
//   пересчитываются честно;
//   DELETE /api/resheniya/:id — ТОЛЬКО решение технолога (брак остаётся,
//   возвращается в очередь), история решения и ссылки на него очищаются
// ==== [ПОСТАВКА 032] при удалении последнего брака позиции очищается
//   маркер приёмки gryz_poz.data_otk — операция ОТК по позиции удалена
//   целиком, партия возвращается в очередь ОТК на повторную приёмку
// ==== [ПОСТАВКА 046] КАРТЫ ЗАМЕРОВ (таблица zamery_karty): к браку
//   прикрепляются ОТСКОНИРОВАННЫЕ карты замеров (номер замера, дата,
//   скан-файл, тип «поштучная»/«групповая» — в скане уже всё указано,
//   ввод конкретных размеров уходит). Технолог по КАЖДОЙ карте даёт
//   решение (brak/godnoe) и заключение; количество брака записи
//   (braki.zabrakovano_sht) пересчитывается по картам с учётом типа:
//   групповая + «брак» → бракуется ВСЯ партия (объём грузовой позиции),
//   поштучная + «брак» → kolvo_sht шт (подетально). Количества партии
//   меняются честно по дельте (как PUT_BRAK); итоговое решение
//   технолога (tip_resheniya) и workflow брака остаются прежними.
//   Эндпоинты: POST/PUT/DELETE /api/karty/:id, GET /api/karty/:id/file,
//   POST /api/braki/:id/karty (добавить карту),
//   POST /api/braki/:id/karty/resheniya (решения по картам, батч).
// ============================================================
const fs = require('fs');
const path = require('path');
const { parseBody, send, generateId } = require('../utils');
const { extractToken, validateToken } = require('../authUtils');
// ✅ [ПОСТАВКА 063] отправка письма технологу при передаче брака
const { sendEmail } = require('../emailService');

// Папка загрузки файлов брака: uploads/braki/<id_braka>/<file>
const UPLOADS_ROOT = path.join(process.cwd(), 'uploads', 'braki');
const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 МБ на файл

const TIP_RESHENIYA = [
    'spisat_okonchatelno',
    'otpravit_podryadchiku',
    'peredelat_v_pto',
    'dopustit_kak_godnoe'
];

// Локальная дата YYYY-MM-DD (без сдвига UTC)
function today() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Безопасное имя файла (кириллица разрешена)
function safeName(name) {
    const base = path.basename(String(name || 'file')).replace(/[^\w.\-\u0400-\u04FF ()]+/g, '_');
    return base || 'file';
}

module.exports = (db, wsManager) => {
// ========================================================================
// ✅ [ПОСТАВКА 063] ПИСЬМО ТЕХНОЛОГУ ПРИ ПЕРЕДАЧЕ БРАКА (btnPeredat
// страницы «Приемка ОТК»). Механизм — как у «Отправить запрос выделенным
// контрагентам» (T100): предпросмотр строится тем же конструктором, что и
// реальная отправка, текст правится в модальном окне.
//   - получатель (to) — поле «Емайл технолога» (можно сменить, подсказки
//     из справочника «Технологи»);
//   - копии (cc) — ДОПОЛНИТЕЛЬНЫЕ АДРЕСА (дублирование письма), те же, что
//     у отправки запроса технологу (POST_SEND_TEHNOLOG); чекбокс «Отправка
//     без дублирования на емайл» (no_dup) копии убирает;
//   - вложения — файлы брака (braki_files) и сканы карт замеров
//     (zamery_karty);
//   - тема/текст — из данных брака (партия, фирма, количества, контролёр,
//     комментарий); ФИО технолога — по адресу из справочника tech.
// ========================================================================
const PEREDAT_CC = 'igor.chesnokov@vaz.ru;Aleksandr.Tyurin@vaz.ru';

// Файлы брака: сканы карт замеров (zamery_karty) + файлы брака (braki_files);
// существующие на диске — во вложения письма. filesLabel/filesSub —
// подпись вложения в предпросмотре (buildEmailPreviewHtml).
async function peredatCollectFiles(id) {
    const karty = await db.all(
        `SELECT file_name, file_path FROM zamery_karty WHERE id_braka = ? ORDER BY created_at, id`, [id]);
    const files = await db.all(
        `SELECT file_name, file_path FROM braki_files WHERE id_braka = ? ORDER BY created_at`, [id]);
    const list = [];
    for (const f of [...karty, ...files]) {
        if (!f.file_path) continue;
        try {
            if (fs.existsSync(f.file_path) && fs.statSync(f.file_path).isFile()) {
                list.push({ name: f.file_name || safeName(f.file_path), path: f.file_path });
            }
        } catch (e) { /* файла нет — пропускаем */ }
    }
    return list;
}

// Тема/текст письма (обычный текст, стиль писем портала — как POST_SEND_TEHNOLOG)
async function peredatBuildLetter(b) {
    const chert = String(b.nomer_chertezha || '').trim() || '—';
    const name = String(b.osn_naimenovanie || '').trim();
    const firma = String(b.firma_nazvanie || '').trim() || '—';
    const zab = b.zabrakovano_sht ?? 0;
    const noBr = b.kolvo_no_br ?? 0;
    const yesBr = b.kolvo_yes_br ?? 0;
    const kontroler = String(b.kontroler_fio || '').trim() || '—';
    const dataZ = String(b.data_zamera || '').trim() || '—';

    // ФИО технолога — по адресу из справочника «Технологи» (если найден)
    const tech = b.to && String(b.to).trim()
        ? await db.get('SELECT fio FROM tech WHERE LOWER(email) = LOWER(?)', [String(b.to).trim().split(';')[0].trim()])
        : null;
    const tehName = (tech && tech.fio) ? tech.fio.trim() : 'Коллега';

    const subject = `Передача брака технологу: ${chert}${name ? ' ' + name : ''} (${firma}) — ${zab} шт.`;
    const body =
`                        Уважаемый ${tehName}!

       При приёмке ОТК партии по чертежу ${chert}${name ? ' ' + name : ''} контрагента ${firma} выявлен брак — ${zab} шт. Партия передаётся Вам на рассмотрение.
       Партия: годных ${noBr} шт., с браком ${yesBr} шт. Дата замера: ${dataZ}. Контролёр ОТК: ${kontroler}.
${String(b.kommentariy_kontrolera || '').trim() ? `       Комментарий контролёра: ${String(b.kommentariy_kontrolera).trim()}\n` : ''}       Сканы карт замеров и файлы брака — во вложениях (${(b.files || []).length} шт.).

С уважением,
${kontroler}
ОТК — Производство технологической оснастки АО «АВТОВАЗ»`;
    return { subject, body, tehName };
}

return ({

    // ========================================================================
    // АВТОРИЗАЦИЯ: проверка токена и роли
    // ========================================================================
    async _auth(req, allowedRoles) {
        const token = extractToken(req);
        const a = await validateToken(db, token);
        if (!a) return { err: [401, 'Требуется авторизация'] };
        if (allowedRoles && !allowedRoles.includes(a.user.role)) {
            return { err: [403, 'Недостаточно прав'] };
        }
        return { user: a.user };
    },

    // ========================================================================
    // ЖУРНАЛ: запись в braki_history
    // ========================================================================
    async _hist(id_braka, action, oldV, newV, user, kommentariy) {
        await db.run(
            `INSERT INTO braki_history
                (id_braka, action, old_value, new_value, user_id, user_login, kommentariy)
             VALUES (?,?,?,?,?,?,?)`,
            [id_braka, action, oldV || '', newV || '', user ? user.id : '', user ? user.login : '', kommentariy || '']
        );
    },

    // ========================================================================
    // [ПОСТАВКА 031] ПЕРЕСЧЁТ ЧЕСТНЫХ КОЛИЧЕСТВ ПАРТИИ после структурных
    // удалений (брака или решения). Сумма партии (kolvo_no_br + kolvo_yes_br)
    // неизменна, раскладка берётся из таблицы braki как из источника истины:
    // брак партии = сумма всех записей braki по партии МИНУС «допущено как
    // годное» (актуальное решение брака типа dopustit_kak_godnoe в статусе
    // «активно» или «исполнено»); годные = остаток суммы партии.
    // [ПОСТАВКА 032] если по позиции не осталось НИ ОДНОЙ записи брака —
    // операция ОТК по позиции удалена целиком (брак + решение), поэтому
    // маркер приёмки gryz_poz.data_otk ОЧИЩАЕТСЯ и партия возвращается
    // в очередь ОТК на повторную приёмку. Иначе система считала бы позицию
    // «прошедшей ОТК», хотя её операция ОТК уже удалена.
    // ========================================================================
    async _recountGp(id_gp) {
        const gp = await db.get(
            `SELECT kolvo_no_br, kolvo_yes_br, data_otk FROM gryz_poz WHERE id = ?`, [id_gp]);
        if (!gp) return;
        const total = Number(gp.kolvo_no_br || 0) + Number(gp.kolvo_yes_br || 0);
        const br = await db.get(
            `SELECT COALESCE(SUM(zabrakovano_sht), 0) AS s FROM braki WHERE id_gp = ?`, [id_gp]);
        const dop = await db.get(
            `SELECT COALESCE(SUM(b.zabrakovano_sht), 0) AS s
               FROM braki b
               JOIN resheniya_tehnologa r ON r.id = b.id_resheniya
              WHERE b.id_gp = ?
                AND r.tip_resheniya = 'dopustit_kak_godnoe'
                AND r.status_resheniya IN ('aktivno','ispolneno')`, [id_gp]);
        const yes = Math.max(Number(br.s) - Number(dop.s), 0);
        const no = Math.max(total - yes, 0);
        // [ПОСТАВКА 032] очистка маркера приёмки, когда записей брака по
        // позиции больше нет (удалён последний брак = удалена операция ОТК)
        const left = await db.get(
            `SELECT COUNT(*) AS c FROM braki WHERE id_gp = ?`, [id_gp]);
        const clearOtk = Number(left.c) === 0
            && gp.data_otk && String(gp.data_otk).trim() !== '';
        if (clearOtk) {
            await db.run(
                `UPDATE gryz_poz SET kolvo_no_br = ?, kolvo_yes_br = ?, data_otk = NULL WHERE id = ?`,
                [no, yes, id_gp]);
        } else {
            await db.run(
                `UPDATE gryz_poz SET kolvo_no_br = ?, kolvo_yes_br = ? WHERE id = ?`,
                [no, yes, id_gp]);
        }
        wsManager.notifyDataChange('gryz_poz', 'update', id_gp);
    },

    // ========================================================================
    // [ПОСТАВКА 046] ПЕРЕСЧЁТ КОЛИЧЕСТВА БРАКА ПО КАРТАМ ЗАМЕРОВ.
    // braki.zabrakovano_sht = СУММА по картам с решением технолога «брак»:
    //   • групповая карта (tip_karty = 'gruppovaya') → бракуется ВСЯ партия
    //     (весь объём грузовой позиции: kolvo_no_br + kolvo_yes_br);
    //   • поштучная (tip_karty = 'poshtuchnaya') → подетально: kolvo_sht шт.
    // Если решённых «брак» карт нет — предварительное количество контролёра
    // не трогается (признание карт годными фиксируется итоговым решением
    // «допустить как годное» — прежняя логика). Дельта количества переносится
    // между годными и браком партии честно (как PUT_BRAK), сумма неизменна.
    // ========================================================================
    async _recalcKartyQty(id_braka, user) {
        const b = await db.get(
            `SELECT id_braka, id_gp, zabrakovano_sht FROM braki WHERE id_braka = ?`, [id_braka]);
        if (!b) return;

        const karty = await db.all(
            `SELECT tip_karty, kolvo_sht FROM zamery_karty
              WHERE id_braka = ? AND rezultat = 'brak'`, [id_braka]);
        if (!karty.length) return;   // ни одна карта не признана браком — не трогаем

        const gp = await db.get(
            `SELECT kolvo_no_br, kolvo_yes_br FROM gryz_poz WHERE id = ?`, [b.id_gp]);
        if (!gp) return;
        const total = Number(gp.kolvo_no_br || 0) + Number(gp.kolvo_yes_br || 0);

        let qty = 0;
        for (const k of karty) {
            qty += (k.tip_karty === 'gruppovaya')
                ? total
                : Math.max(Number(k.kolvo_sht) || 0, 0);
        }
        qty = Math.min(Math.round(qty), total);
        if (qty < 1) qty = 1;   // запись брака остаётся: минимум 1 шт

        const oldZab = Number(b.zabrakovano_sht || 0);
        const delta = qty - oldZab;
        if (delta === 0) return;

        const newYes = Number(gp.kolvo_yes_br || 0) + delta;
        const newNo = Number(gp.kolvo_no_br || 0) - delta;
        if (newNo < 0) return;   // защитный кламп: больше объёма партии брака не бывает

        await db.run(
            `UPDATE braki SET zabrakovano_sht = ? WHERE id_braka = ?`, [qty, id_braka]);
        await db.run(
            `UPDATE gryz_poz SET kolvo_no_br = ?, kolvo_yes_br = ? WHERE id = ?`,
            [newNo, newYes, b.id_gp]);

        await this._hist(id_braka, 'karty_recount',
            `забраковано ${oldZab} шт`, `забраковано ${qty} шт`,
            user, `пересчёт по картам замеров (${karty.length} шт карт «брак»)`);
        wsManager.notifyDataChange('braki', 'update', id_braka);
        wsManager.notifyDataChange('gryz_poz', 'update', b.id_gp);
    },

    // ========================================================================
    // SELECT-ЯДРО СПИСКА БРАКОВ (с отображаемыми полями)
    // ========================================================================
    _BRAKI_SELECT: `
        SELECT b.id_braka, b.id_gp, b.zabrakovano_sht, b.id_kontrolera,
               b.data_zamera, b.kommentariy_kontrolera, b.status_workflow,
               b.data_peredachi_tehnologu, b.data_polucheniya_tehnologom,
               b.id_resheniya, b.data_zakrytiya,
               u.fio AS kontroler_fio,
               gp.kolvo_no_br, gp.kolvo_yes_br, gp.data_otk,
               t.id_firma, f.naimenovanie AS firma_nazvanie,
               t.napravlenie, t.pribytie_data, t.nomer_reisa,
               pp.id_plana AS id_plana_poz,
               pl.n_nazv_osnovn_det_zakaza,
               os.nomer_chertezha, os.naimenovanie AS osn_naimenovanie,
               r.tip_resheniya, r.status_resheniya AS status_resh, r.data_resheniya,
               ut.fio AS tehnolog_fio,
               -- [ПОСТАВКА 046] количество прикреплённых карт замеров
               (SELECT COUNT(*) FROM zamery_karty zk WHERE zk.id_braka = b.id_braka) AS karty_cnt
        FROM braki b
        LEFT JOIN users u ON u.id = b.id_kontrolera
        LEFT JOIN gryz_poz gp ON gp.id = b.id_gp
        LEFT JOIN transport_oper t ON t.id = gp.id_transporta
        LEFT JOIN firmy f ON f.id_firmy = t.id_firma
        LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
        LEFT JOIN plan pl ON pl.id = pp.id_plana
        LEFT JOIN osnastka os ON os.id = pl.id_osnastka
        LEFT JOIN resheniya_tehnologa r ON r.id = b.id_resheniya
        LEFT JOIN users ut ON ut.id = r.id_tehnologa`,

    // ========================================================================
    // GET /api/braki — список браков с серверной фильтрацией
    // фильтры: firma, chertezh, status, data_ot, data_do
    // ========================================================================
    async GET_BRAKI(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const where = [];
            const params = [];

            const firma = url.searchParams.get('firma');
            if (firma) { where.push('t.id_firma = ?'); params.push(firma); }

            const chertezh = url.searchParams.get('chertezh');
            if (chertezh) { where.push('os.nomer_chertezha LIKE ?'); params.push(`%${chertezh}%`); }

            const status = url.searchParams.get('status');
            if (status) { where.push('b.status_workflow = ?'); params.push(status); }

            const dataOt = url.searchParams.get('data_ot');
            if (dataOt) { where.push('date(b.data_zamera) >= date(?)'); params.push(dataOt); }

            const dataDo = url.searchParams.get('data_do');
            if (dataDo) { where.push('date(b.data_zamera) <= date(?)'); params.push(dataDo); }

            const sql = `${this._BRAKI_SELECT}
                ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                ORDER BY b.data_zamera DESC, b.id_braka DESC`;
            const rows = await db.all(sql, params);
            send(res, 200, rows);
        } catch (e) {
            console.error('[brakiRoutes.GET_BRAKI]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // ✅ [ПОСТАВКА 064] GET /api/braki/:id/teh-default — технолог ПО
    // УМОЛЧАНИЮ для письма при передаче брака: деталь (osnastka) партии
    // брака -> запрос КП, в котором эта деталь запрашивалась
    // (kp.id_plana = plan.id -> zapros_kp), -> технолог, НАЗНАЧЕННЫЙ на
    // странице «Запросы на коммерческие предложения»
    // (zapros_kp.id_tehnologa -> tech.fio/email) — как в старом VBA-варианте
    // (архив 180): письмо по умолчанию шлём именно ему. При нескольких
    // запросах на деталь берётся ПОСЛЕДНИЙ (data_form DESC).
    // :id — id_braka выбранного брака ИЛИ id_gp партии из очереди ОТК
    // (новый брак ещё не сохранён). Селект страницы аналогичен
    // <select id="zTech"> страницы «Запросы на коммерческие предложения».
    // ========================================================================
    async GET_TEH_DEFAULT(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const id = url.pathname.split('/')[3];
            const SQL_TEH = `
                SELECT z.id_tehnologa, t.fio, t.email, z.n_zaprosa, z.data_form
                FROM {FROM}
                JOIN plan_perevozok pp ON pp.id = gp.id_plana
                JOIN plan pl ON pl.id = pp.id_plana
                JOIN osnastka o ON o.id = pl.id_osnastka
                JOIN kp ON kp.id_plana = pl.id
                JOIN zapros_kp z ON z.id = kp.id_zaprosa_kp
                LEFT JOIN tech t ON t.id = z.id_tehnologa
                WHERE {WHERE} AND z.id_tehnologa IS NOT NULL
                ORDER BY z.data_form DESC, z.rowid DESC
                LIMIT 1`;
            // :id как id_braka; если брака нет — как id_gp (партия из очереди)
            let r = await db.get(
                SQL_TEH.replace('{FROM}', 'braki b JOIN gryz_poz gp ON gp.id = b.id_gp')
                       .replace('{WHERE}', 'b.id_braka = ?'), [id]);
            if (!r) {
                r = await db.get(
                    SQL_TEH.replace('{FROM}', 'gryz_poz gp')
                           .replace('{WHERE}', 'gp.id = ?'), [id]);
            }
            if (!r || !(r.email || r.fio)) return send(res, 200, { ok: true, teh: null });
            send(res, 200, {
                ok: true,
                teh: {
                    id: r.id_tehnologa,
                    fio: r.fio || '',
                    email: r.email || '',
                    n_zaprosa: r.n_zaprosa,
                    data_form: r.data_form
                }
            });
        } catch (e) {
            console.error('[brakiRoutes.GET_TEH_DEFAULT]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/braki/:id — полная карточка: брак + замеры + файлы + история + решения
    // ========================================================================
    async GET_BRAK(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const id = url.pathname.split('/')[3];
            const brak = await db.get(`${this._BRAKI_SELECT} WHERE b.id_braka = ?`, [id]);
            if (!brak) return send(res, 404, { error: 'Брак не найден' });

            const zamery = await db.all(
                `SELECT * FROM otk_zamery WHERE id_braka = ? ORDER BY data_zamera, id`, [id]);
            // [ПОСТАВКА 046] отсканированные карты замеров с решениями технолога
            const karty = await db.all(
                `SELECT id, id_braka, nomer_zamera, data_zamera, tip_karty, kolvo_sht,
                        file_name, file_type, rezultat, zakluchenie, id_tehnologa,
                        data_resheniya, created_at
                   FROM zamery_karty WHERE id_braka = ?
                  ORDER BY created_at, id`, [id]);
            const files = await db.all(
                `SELECT id, file_name, file_type, created_at
                   FROM braki_files WHERE id_braka = ? ORDER BY created_at`, [id]);
            const history = await db.all(
                `SELECT * FROM braki_history WHERE id_braka = ? ORDER BY created_at DESC, id DESC`, [id]);
            const resheniya = await db.all(
                `SELECT r.*, u.fio AS tehnolog_fio, c.nazvanie AS cex_nazvanie
                   FROM resheniya_tehnologa r
                   LEFT JOIN users u ON u.id = r.id_tehnologa
                   LEFT JOIN cex_zatrat c ON c.id = r.id_cex_izgotovitel
                  WHERE r.id_braka = ?
                  ORDER BY r.data_resheniya DESC, r.created_at DESC`, [id]);

            send(res, 200, { brak, zamery, karty, files, history, resheniya });
        } catch (e) {
            console.error('[brakiRoutes.GET_BRAK]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // POST /api/braki — регистрация брака контролёром ОТК
    // body: { id_gp, zabrakovano_sht, data_zamera, kommentariy_kontrolera,
    //         zamery: [{parametr, nominal, fakt, dopusk_verh, dopusk_niz, rezultat, kommentariy}] }
    // Побочно: gryz_poz.kolvo_yes_br += zabrakovano_sht, data_otk = data_zamera
    // ========================================================================
    async POST_BRAK(req, res) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const d = await parseBody(req);
            const zab = Number(d.zabrakovano_sht);
            if (!d.id_gp) return send(res, 400, { error: 'Выберите грузовую позицию (партию)' });
            if (!zab || zab <= 0 || !Number.isInteger(zab)) {
                return send(res, 400, { error: 'Количество забракованных должно быть целым числом больше 0' });
            }
            if (!d.data_zamera) return send(res, 400, { error: 'Укажите дату замера' });

            const gp = await db.get(
                `SELECT gp.id, gp.kolvo_no_br, gp.kolvo_yes_br
                   FROM gryz_poz gp WHERE gp.id = ?`, [d.id_gp]);
            if (!gp) return send(res, 404, { error: 'Грузовая позиция не найдена' });

            // [ПОСТАВКА 030] честный учёт: брак уменьшает годные — забраковать
            // можно не больше, чем в партии осталось годных штук
            const godnyh = Number(gp.kolvo_no_br || 0);
            if (zab > godnyh) {
                return send(res, 400, {
                    error: `Забраковать ${zab} шт нельзя: в партии осталось ${godnyh} годных (количество уменьшается честно)`
                });
            }

            const id = generateId('BR');

            await db.run(
                `INSERT INTO braki
                    (id_braka, id_gp, zabrakovano_sht, id_kontrolera, data_zamera,
                     kommentariy_kontrolera, status_workflow)
                 VALUES (?,?,?,?,?,?,'vyavlen')`,
                [id, d.id_gp, zab, user.id, d.data_zamera, d.kommentariy_kontrolera || '']
            );

            const zamery = Array.isArray(d.zamery) ? d.zamery : [];
            for (const z of zamery) {
                if (!z || !z.parametr || !String(z.parametr).trim()) continue;
                const nominal = (z.nominal === '' || z.nominal == null) ? null : Number(z.nominal);
                const fakt = (z.fakt === '' || z.fakt == null) ? null : Number(z.fakt);
                const otk = (nominal != null && fakt != null) ? (fakt - nominal) : null;
                await db.run(
                    `INSERT INTO otk_zamery
                        (id, id_braka, id_gryz_poz, data_zamera, parametr, nominal, fakt,
                         otklonenie, dopusk_verh, dopusk_niz, rezultat, kommentariy)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
                    [generateId('ZM'), id, d.id_gp,
                     z.data_zamera || d.data_zamera,
                     String(z.parametr).trim(), nominal, fakt, otk,
                     (z.dopusk_verh === '' || z.dopusk_verh == null) ? null : Number(z.dopusk_verh),
                     (z.dopusk_niz === '' || z.dopusk_niz == null) ? null : Number(z.dopusk_niz),
                     z.rezultat || '', z.kommentariy || '']
                );
            }

            // [ПОСТАВКА 030] Партия принята ОТК: маркер даты приёмки + ЧЕСТНЫЙ
            // УЧЁТ — забракованное уходит из годных (kolvo_no_br ↓) в брак
            // (kolvo_yes_br ↑), сумма партии не меняется
            await db.run(
                `UPDATE gryz_poz
                    SET kolvo_no_br = COALESCE(kolvo_no_br, 0) - ?,
                        kolvo_yes_br = COALESCE(kolvo_yes_br, 0) + ?,
                        data_otk = COALESCE(data_otk, ?)
                  WHERE id = ?`,
                [zab, zab, d.data_zamera, d.id_gp]
            );

            await this._hist(id, 'sozdan', '',
                `забраковано ${zab} шт`, user, d.kommentariy_kontrolera || '');

            wsManager.notifyDataChange('braki', 'add', id);
            wsManager.notifyDataChange('gryz_poz', 'update', d.id_gp);

            send(res, 201, { id });
        } catch (e) {
            console.error('[brakiRoutes.POST_BRAK]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // PUT /api/braki/:id — правка брака (только пока статус «vyavlen»)
    // body: тот же, что POST (замеры заменяются целиком)
    // ========================================================================
    async PUT_BRAK(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const id = url.pathname.split('/')[3];
            const b = await db.get(`SELECT * FROM braki WHERE id_braka = ?`, [id]);
            if (!b) return send(res, 404, { error: 'Брак не найден' });
            if (b.status_workflow !== 'vyavlen') {
                return send(res, 400, { error: 'Брак передан технологу — редактирование запрещено' });
            }

            const d = await parseBody(req);
            const zab = Number(d.zabrakovano_sht);
            if (!zab || zab <= 0 || !Number.isInteger(zab)) {
                return send(res, 400, { error: 'Количество забракованных должно быть целым числом больше 0' });
            }
            if (!d.data_zamera) return send(res, 400, { error: 'Укажите дату замера' });

            // [ПОСТАВКА 030] Дельта брака в партии — честный учёт в обе стороны:
            // брак (kolvo_yes_br) растёт/убывает на дельту, годные (kolvo_no_br)
            // меняются зеркально, сумма партии неизменна
            const delta = zab - Number(b.zabrakovano_sht || 0);
            if (delta !== 0) {
                const gp = await db.get(`SELECT kolvo_no_br, kolvo_yes_br FROM gryz_poz WHERE id = ?`, [b.id_gp]);
                const newYes = Number(gp ? gp.kolvo_yes_br || 0 : 0) + delta;
                const newNo = Number(gp ? gp.kolvo_no_br || 0 : 0) - delta;
                if (newYes < 0) return send(res, 400, { error: 'Количество брака партии не может стать отрицательным' });
                if (newNo < 0) {
                    return send(res, 400, {
                        error: `Изменить нельзя: брак ${zab} шт больше, чем осталось годных (${Number(gp ? gp.kolvo_no_br || 0 : 0)} шт)`
                    });
                }
                await db.run(
                    `UPDATE gryz_poz SET kolvo_no_br = ?, kolvo_yes_br = ?, data_otk = COALESCE(data_otk, ?) WHERE id = ?`,
                    [newNo, newYes, d.data_zamera, b.id_gp]
                );
            }

            await db.run(
                `UPDATE braki
                    SET zabrakovano_sht = ?, data_zamera = ?, kommentariy_kontrolera = ?
                  WHERE id_braka = ?`,
                [zab, d.data_zamera, d.kommentariy_kontrolera || '', id]
            );

            // Замеры заменяются целиком
            await db.run(`DELETE FROM otk_zamery WHERE id_braka = ?`, [id]);
            const zamery = Array.isArray(d.zamery) ? d.zamery : [];
            for (const z of zamery) {
                if (!z || !z.parametr || !String(z.parametr).trim()) continue;
                const nominal = (z.nominal === '' || z.nominal == null) ? null : Number(z.nominal);
                const fakt = (z.fakt === '' || z.fakt == null) ? null : Number(z.fakt);
                const otk = (nominal != null && fakt != null) ? (fakt - nominal) : null;
                await db.run(
                    `INSERT INTO otk_zamery
                        (id, id_braka, id_gryz_poz, data_zamera, parametr, nominal, fakt,
                         otklonenie, dopusk_verh, dopusk_niz, rezultat, kommentariy)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
                    [generateId('ZM'), id, b.id_gp,
                     z.data_zamera || d.data_zamera,
                     String(z.parametr).trim(), nominal, fakt, otk,
                     (z.dopusk_verh === '' || z.dopusk_verh == null) ? null : Number(z.dopusk_verh),
                     (z.dopusk_niz === '' || z.dopusk_niz == null) ? null : Number(z.dopusk_niz),
                     z.rezultat || '', z.kommentariy || '']
                );
            }

            await this._hist(id, 'izmenen',
                `забраковано ${b.zabrakovano_sht} шт`,
                `забраковано ${zab} шт`, user, '');

            wsManager.notifyDataChange('braki', 'update', id);
            if (delta !== 0) wsManager.notifyDataChange('gryz_poz', 'update', b.id_gp);

            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[brakiRoutes.PUT_BRAK]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // [ПОСТАВКА 031] DELETE /api/braki/:id — УДАЛИТЬ ВЫБРАННЫЙ БРАК
    // (страница «Приемка ОТК», кнопка «Удалить»).
    // Удаляются ВСЕ связанные записи:
    //   • решения технолога (resheniya_tehnologa по этому браку)
    //   • карта замеров (otk_zamery)
    //   • файлы брака (braki_files + папка uploads/braki/<id>)
    //   • история изменений (braki_history — история очищается)
    //   • заявка на перевозку брака (plan_perevozok.id_brak), если она ещё
    //     не ушла в рейс (нет партии в gryz_poz); иначе удаление запрещено
    // Количество партии пересчитывается честно: забракованное возвращается
    // в годные (kolvo_no_br ↑, kolvo_yes_br ↓). [ПОСТАВКА 032] если удалён
    // ПОСЛЕДНИЙ брак позиции — вместе с ним удалена вся операция ОТК, поэтому
    // маркер приёмки gryz_poz.data_otk очищается и партия возвращается
    // в очередь ОТК (см. _recountGp).
    // ========================================================================
    async DELETE_BRAK(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const id = url.pathname.split('/')[3];
            const b = await db.get(`SELECT * FROM braki WHERE id_braka = ?`, [id]);
            if (!b) return send(res, 404, { error: 'Брак не найден' });

            // Заявки на перевозку этого брака: не ушедшие в рейс — удаляются,
            // ушедшие (есть партия в gryz_poz) — запрет удаления брака
            const plans = await db.all(
                `SELECT id FROM plan_perevozok WHERE id_brak = ?`, [id]);
            for (const pp of plans) {
                const used = await db.get(
                    `SELECT 1 AS x FROM gryz_poz WHERE id_plana = ? LIMIT 1`, [pp.id]);
                if (used) {
                    return send(res, 400, {
                        error: 'Удаление запрещено: по браку создана партия в рейсе (заявка на перевозку брака исполнена). Сначала удалите её в транспортных операциях.'
                    });
                }
            }

            // Решения брака — для точных ws-уведомлений по каждому
            const reshIds = (await db.all(
                `SELECT id FROM resheniya_tehnologa WHERE id_braka = ?`, [id])).map(x => x.id);

            // 1) ссылка брака на актуальное решение — очистить ДО удаления решений (FK)
            await db.run(`UPDATE braki SET id_resheniya = NULL WHERE id_braka = ?`, [id]);
            // 2) решения технолога этого брака
            await db.run(`DELETE FROM resheniya_tehnologa WHERE id_braka = ?`, [id]);
            // 3) карта замеров
            await db.run(`DELETE FROM otk_zamery WHERE id_braka = ?`, [id]);
            // 3a) [ПОСТАВКА 046] отсканированные карты замеров: строки + сканы на диске
            const kartyFiles = await db.all(
                `SELECT file_path FROM zamery_karty WHERE id_braka = ?`, [id]);
            for (const kf of kartyFiles) {
                try { fs.unlinkSync(kf.file_path); } catch (e) { /* файла может уже не быть */ }
            }
            try { fs.rmSync(path.join(UPLOADS_ROOT, id, 'karty'), { recursive: true, force: true }); } catch (e) { /* нет папки */ }
            await db.run(`DELETE FROM zamery_karty WHERE id_braka = ?`, [id]);
            // 4) файлы: строки + папка на диске
            const files = await db.all(
                `SELECT file_path FROM braki_files WHERE id_braka = ?`, [id]);
            for (const f of files) {
                try { fs.unlinkSync(f.file_path); } catch (e) { /* файла может уже не быть */ }
            }
            await db.run(`DELETE FROM braki_files WHERE id_braka = ?`, [id]);
            try { fs.rmSync(path.join(UPLOADS_ROOT, id), { recursive: true, force: true }); } catch (e) { /* нет папки */ }
            // 5) история брака — очищается
            await db.run(`DELETE FROM braki_history WHERE id_braka = ?`, [id]);
            // 6) заявки на перевозку брака (не исполненные); решения других
            //    браков, вдруг ссылавшиеся на них, отвязываем (FK)
            if (plans.length) {
                const ids = plans.map(p => p.id);
                await db.run(
                    `UPDATE resheniya_tehnologa SET id_plan_perevozok_vozvrata = NULL
                      WHERE id_plan_perevozok_vozvrata IN (${ids.map(() => '?').join(',')})`, ids);
                await db.run(`DELETE FROM plan_perevozok WHERE id_brak = ?`, [id]);
            }
            // 7) сам брак
            await db.run(`DELETE FROM braki WHERE id_braka = ?`, [id]);
            // 8) честный пересчёт количеств партии; [ПОСТАВКА 032] если это был
            //    последний брак позиции — очищается и маркер приёмки data_otk
            await this._recountGp(b.id_gp);

            wsManager.notifyDataChange('braki', 'delete', id);
            reshIds.forEach(rid => wsManager.notifyDataChange('resheniya_tehnologa', 'delete', rid));

            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[brakiRoutes.DELETE_BRAK]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // POST /api/braki/:id/peredat — передача технологу (кнопка контролёра)
    // ✅ [ПОСТАВКА 063]: перед изменением статуса ОТПРАВЛЯЕТСЯ ПИСЬМО
    // технологу (адрес — body.email, можно сменить; no_dup — «Отправка без
    // дублирования на емайл» = без копии PEREDAT_CC; body.body — текст
    // письма из предпросмотра, пустой -> автосборка peredatBuildLetter;
    // вложения — файлы брака + сканы карт замеров). Письмо строится тем же
    // конструктором, что и предпросмотр (POST_PEREDAT_PREVIEW). При ошибке
    // SMTP передача НЕ выполняется (статус остаётся «Выявлен») — можно
    // повторить. dryRun — особый режим проверки: письмо не отправляется,
    // но статус/дата/история проставляются как при отправке.
    // ========================================================================
    async POST_PEREDAT(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const id = url.pathname.split('/')[3];
            const b = await db.get(`SELECT * FROM braki WHERE id_braka = ?`, [id]);
            if (!b) return send(res, 404, { error: 'Брак не найден' });
            if (b.status_workflow !== 'vyavlen') {
                return send(res, 400, { error: 'Передать можно только брак в статусе «Выявлен»' });
            }

            const d = await parseBody(req);
            const email = String(d.email || '').trim();
            if (!email) return send(res, 400, { error: 'Укажите емайл технолога' });
            const noDup = !!d.no_dup;
            const dryRun = !!d.dryRun;
            const cc = noDup ? '' : PEREDAT_CC;

            // данные письма (партия/фирма/количества/контролёр) + вложения
            const row = await db.get(`${this._BRAKI_SELECT} WHERE b.id_braka = ?`, [id]);
            const files = await peredatCollectFiles(id);
            const letter = await peredatBuildLetter(Object.assign({}, row, b, { to: email, files }));
            const letterBody = String(d.body || '').trim() !== '' ? String(d.body) : letter.body;

            // письмо ДО изменения статуса: при ошибке SMTP передача не выполняется
            let emailRes = null;
            if (!dryRun) {
                try {
                    emailRes = await sendEmail({
                        to: email, subject: letter.subject, body: letterBody,
                        attachments: files.map(f => f.path), cc
                    });
                } catch (e) {
                    return send(res, 502, { error: 'Письмо не отправлено, передача не выполнена: ' + e.message });
                }
                if (emailRes && emailRes.ok === false) {
                    return send(res, 502, { error: 'Письмо не отправлено, передача не выполнена: ' + (emailRes.error || 'ошибка SMTP') });
                }
            }

            await db.run(
                `UPDATE braki SET status_workflow = 'peredan_tehnologu',
                        data_peredachi_tehnologu = ?
                  WHERE id_braka = ?`,
                [today(), id]
            );

            await this._hist(id, 'peredan_tehnologu', 'vyavlen', 'peredan_tehnologu', user,
                `письмо на ${email}${noDup ? ' (без дублирования на емайл)' : ' (копия: ' + cc + ')'}`);

            wsManager.notifyDataChange('braki', 'update', id);
            send(res, 200, {
                ok: true,
                data_peredachi_tehnologu: today(),
                email_ok: dryRun ? null : true,
                to: email,
                cc: cc,
                subject: letter.subject,
                teh_name: letter.tehName,
                attachments: files.length,
                dry_run: dryRun
            });
        } catch (e) {
            console.error('[brakiRoutes.POST_PEREDAT]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // ✅ [ПОСТАВКА 063] POST /api/braki/:id/peredat-preview — предпросмотр
    // письма технологу ПЕРЕД передачей брака (как POST /api/email/
    // firms-email-preview у «Отправить запрос выделенным контрагентам»):
    // письмо строится тем же конструктором peredatBuildLetter, что и при
    // реальной отправке. body: { email, no_dup }. БЕЗ обращения к SMTP.
    // ========================================================================
    async POST_PEREDAT_PREVIEW(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const id = url.pathname.split('/')[3];
            const b = await db.get(`SELECT * FROM braki WHERE id_braka = ?`, [id]);
            if (!b) return send(res, 404, { error: 'Брак не найден' });
            if (b.status_workflow !== 'vyavlen') {
                return send(res, 400, { error: 'Передать можно только брак в статусе «Выявлен»' });
            }

            const d = await parseBody(req);
            const email = String(d.email || '').trim();
            if (!email) return send(res, 400, { error: 'Укажите емайл технолога' });
            const noDup = !!d.no_dup;
            const cc = noDup ? '' : PEREDAT_CC;

            const row = await db.get(`${this._BRAKI_SELECT} WHERE b.id_braka = ?`, [id]);
            const files = await peredatCollectFiles(id);
            const letter = await peredatBuildLetter(Object.assign({}, row, b, { to: email, files }));

            send(res, 200, {
                ok: true,
                preview: {
                    to: email,
                    cc: cc,
                    subject: letter.subject,
                    body: letter.body,
                    files: files.map(f => ({ name: f.name })),
                    filesLabel: files.length ? '📎 Вложения: ' + files.map(f => f.name).join(', ') : '',
                    filesSub: files.length
                        ? 'вложения: сканы карт замеров и файлы брака (' + files.length + ' шт.)'
                        : 'вложений нет — сканы карт замеров и файлы брака не прикреплены'
                }
            });
        } catch (e) {
            console.error('[brakiRoutes.POST_PEREDAT_PREVIEW]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // POST /api/braki/:id/poluchen — фиксация получения технологом (идемпотентно)
    // Вызывается страницей технолога при первом открытии брака из очереди
    // ========================================================================
    async POST_POLUCHEN(req, res, url) {
        try {
            const a = await this._auth(req, ['teholog', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const id = url.pathname.split('/')[3];
            const b = await db.get(`SELECT * FROM braki WHERE id_braka = ?`, [id]);
            if (!b) return send(res, 404, { error: 'Брак не найден' });

            if (b.data_polucheniya_tehnologom) {
                return send(res, 200, { ok: true, already: true });
            }

            await db.run(
                `UPDATE braki SET data_polucheniya_tehnologom = ? WHERE id_braka = ?`,
                [today(), id]
            );
            await this._hist(id, 'poluchen_tehnologom', '', '', user, '');

            wsManager.notifyDataChange('braki', 'update', id);
            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[brakiRoutes.POST_POLUCHEN]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/braki/:id/zamery — карта замеров брака
    // ========================================================================
    async GET_ZAMERY(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const id = url.pathname.split('/')[3];
            const rows = await db.all(
                `SELECT * FROM otk_zamery WHERE id_braka = ? ORDER BY data_zamera, id`, [id]);
            send(res, 200, rows);
        } catch (e) {
            console.error('[brakiRoutes.GET_ZAMERY]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/braki/:id/files — список файлов брака
    // ========================================================================
    async GET_BRAK_FILES(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const id = url.pathname.split('/')[3];
            const rows = await db.all(
                `SELECT id, file_name, file_type, created_at
                   FROM braki_files WHERE id_braka = ? ORDER BY created_at`, [id]);
            send(res, 200, rows);
        } catch (e) {
            console.error('[brakiRoutes.GET_BRAK_FILES]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // POST /api/braki/:id/files — загрузка файла (base64 в JSON)
    // body: { file_name, file_type, data_base64 }
    // ========================================================================
    async POST_BRAK_FILE(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const id = url.pathname.split('/')[3];
            const b = await db.get(`SELECT status_workflow FROM braki WHERE id_braka = ?`, [id]);
            if (!b) return send(res, 404, { error: 'Брак не найден' });
            if (b.status_workflow !== 'vyavlen') {
                return send(res, 400, { error: 'Брак передан технологу — файлы менять нельзя' });
            }

            const d = await parseBody(req);
            if (!d.file_name) return send(res, 400, { error: 'Не указано имя файла' });
            if (!d.data_base64) return send(res, 400, { error: 'Файл пустой' });

            const buf = Buffer.from(String(d.data_base64), 'base64');
            if (!buf || buf.length === 0) return send(res, 400, { error: 'Файл пустой' });
            if (buf.length > MAX_FILE_BYTES) return send(res, 400, { error: 'Файл больше 25 МБ' });

            const dir = path.join(UPLOADS_ROOT, id);
            fs.mkdirSync(dir, { recursive: true });

            const fname = safeName(d.file_name);
            const fileId = generateId('BF');
            const stored = `${fileId}_${fname}`;
            const filePath = path.join(dir, stored);
            fs.writeFileSync(filePath, buf);

            await db.run(
                `INSERT INTO braki_files (id, id_braka, file_name, file_path, file_type, uploaded_by)
                 VALUES (?,?,?,?,?,?)`,
                [fileId, id, fname, filePath, d.file_type || '', user.id]
            );
            await this._hist(id, 'file_added', '', fname, user, '');

            wsManager.notifyDataChange('braki', 'update', id);
            send(res, 201, { id: fileId, file_name: fname });
        } catch (e) {
            console.error('[brakiRoutes.POST_BRAK_FILE]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // DELETE /api/braki-files/:fileId — удаление файла брака
    // ========================================================================
    async DELETE_BRAK_FILE(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const fileId = url.pathname.split('/')[3];
            const f = await db.get(`SELECT * FROM braki_files WHERE id = ?`, [fileId]);
            if (!f) return send(res, 404, { error: 'Файл не найден' });

            const b = await db.get(`SELECT status_workflow FROM braki WHERE id_braka = ?`, [f.id_braka]);
            if (b && b.status_workflow !== 'vyavlen') {
                return send(res, 400, { error: 'Брак передан технологу — файлы менять нельзя' });
            }

            try { fs.unlinkSync(f.file_path); } catch (e) { /* файла может уже не быть */ }
            await db.run(`DELETE FROM braki_files WHERE id = ?`, [fileId]);
            await this._hist(f.id_braka, 'file_deleted', f.file_name, '', user, '');

            wsManager.notifyDataChange('braki', 'update', f.id_braka);
            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[brakiRoutes.DELETE_BRAK_FILE]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/braki-files/:fileId/content — содержимое файла (просмотр)
    // Токен передаётся query-параметром (открытие в новой вкладке)
    // ========================================================================
    async GET_BRAK_FILE_CONTENT(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const fileId = url.pathname.split('/')[3];
            const f = await db.get(`SELECT * FROM braki_files WHERE id = ?`, [fileId]);
            if (!f || !fs.existsSync(f.file_path)) return send(res, 404, { error: 'Файл не найден' });

            const buf = fs.readFileSync(f.file_path);
            res.writeHead(200, {
                'Content-Type': f.file_type || 'application/octet-stream',
                'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.file_name)}`,
                'Access-Control-Allow-Origin': '*'
            });
            res.end(buf);
        } catch (e) {
            console.error('[brakiRoutes.GET_BRAK_FILE_CONTENT]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // [ПОСТАВКА 046] КАРТЫ ЗАМЕРОВ (отсканированные): CRUD + решения технолога
    // Карта = номер замера + дата + скан-файл + тип (поштучная/групповая).
    // Контролёр добавляет/правит/удаляет карты, пока брак «Выявлен»;
    // технолог по каждой карте даёт решение и заключение, пока брак
    // «Передан технологу» / «Решение принято». Количества пересчитываются
    // с учётом типа карты (_recalcKartyQty).
    // ========================================================================

    // POST /api/braki/:id/karty — прикрепить отсканированную карту замеров
    // body: { nomer_zamera, data_zamera, tip_karty, kolvo_sht,
    //         file_name, file_type, data_base64 }
    async POST_KARTA(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const id = url.pathname.split('/')[3];
            const b = await db.get(`SELECT * FROM braki WHERE id_braka = ?`, [id]);
            if (!b) return send(res, 404, { error: 'Брак не найден' });
            if (b.status_workflow !== 'vyavlen') {
                return send(res, 400, { error: 'Брак передан технологу — карты замеров менять нельзя' });
            }

            const d = await parseBody(req);
            const nomer = String(d.nomer_zamera || '').trim();
            if (!nomer) return send(res, 400, { error: 'Укажите номер замера' });
            const tip = d.tip_karty === 'gruppovaya' ? 'gruppovaya' : 'poshtuchnaya';
            const kolvo = (d.kolvo_sht === '' || d.kolvo_sht == null) ? null : Number(d.kolvo_sht);
            if (tip === 'poshtuchnaya' && (!kolvo || !Number.isInteger(kolvo) || kolvo < 1)) {
                return send(res, 400, { error: 'Для поштучной карты укажите количество деталей в ней (целое число ≥ 1)' });
            }
            if (!d.data_base64) return send(res, 400, { error: 'Прикрепите файл отсканированной карты замеров' });

            const buf = Buffer.from(String(d.data_base64), 'base64');
            if (!buf || buf.length === 0) return send(res, 400, { error: 'Файл пустой' });
            if (buf.length > MAX_FILE_BYTES) return send(res, 400, { error: 'Файл больше 25 МБ' });

            const dir = path.join(UPLOADS_ROOT, id, 'karty');
            fs.mkdirSync(dir, { recursive: true });
            const fname = safeName(d.file_name || `${nomer}.dat`);
            const kartId = generateId('ZK');
            const stored = `${kartId}_${fname}`;
            const filePath = path.join(dir, stored);
            fs.writeFileSync(filePath, buf);

            await db.run(
                `INSERT INTO zamery_karty
                    (id, id_braka, nomer_zamera, data_zamera, tip_karty, kolvo_sht,
                     file_name, file_path, file_type)
                 VALUES (?,?,?,?,?,?,?,?,?)`,
                [kartId, id, nomer, d.data_zamera || '', tip,
                 tip === 'poshtuchnaya' ? kolvo : null,
                 fname, filePath, d.file_type || '']
            );
            await this._hist(id, 'karta_added', '', `карта замеров № ${nomer}`, user,
                tip === 'gruppovaya' ? 'групповая карта' : `поштучная карта (${kolvo} шт)`);

            wsManager.notifyDataChange('braki', 'update', id);
            send(res, 201, { id: kartId });
        } catch (e) {
            console.error('[brakiRoutes.POST_KARTA]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // PUT /api/karty/:id — правка карты контролёром (брак ещё «Выявлен»).
    // Правка контролёром сбрасывает решение технолога по карте и пересчитывает
    // количество брака.
    async PUT_KARTA(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const kartId = url.pathname.split('/')[3];
            const k = await db.get(`SELECT * FROM zamery_karty WHERE id = ?`, [kartId]);
            if (!k) return send(res, 404, { error: 'Карта замеров не найдена' });
            const b = await db.get(`SELECT status_workflow FROM braki WHERE id_braka = ?`, [k.id_braka]);
            if (b && b.status_workflow !== 'vyavlen') {
                return send(res, 400, { error: 'Брак передан технологу — карты замеров менять нельзя' });
            }

            const d = await parseBody(req);
            const nomer = String(d.nomer_zamera || '').trim();
            if (!nomer) return send(res, 400, { error: 'Укажите номер замера' });
            const tip = d.tip_karty === 'gruppovaya' ? 'gruppovaya' : 'poshtuchnaya';
            const kolvo = (d.kolvo_sht === '' || d.kolvo_sht == null) ? null : Number(d.kolvo_sht);
            if (tip === 'poshtuchnaya' && (!kolvo || !Number.isInteger(kolvo) || kolvo < 1)) {
                return send(res, 400, { error: 'Для поштучной карты укажите количество деталей в ней (целое число ≥ 1)' });
            }

            let fname = k.file_name, filePath = k.file_path, ftype = k.file_type;
            if (d.data_base64) {
                const buf = Buffer.from(String(d.data_base64), 'base64');
                if (!buf || buf.length === 0) return send(res, 400, { error: 'Файл пустой' });
                if (buf.length > MAX_FILE_BYTES) return send(res, 400, { error: 'Файл больше 25 МБ' });
                try { fs.unlinkSync(k.file_path); } catch (e) { /* файла может уже не быть */ }
                const dir = path.join(UPLOADS_ROOT, k.id_braka, 'karty');
                fs.mkdirSync(dir, { recursive: true });
                fname = safeName(d.file_name || `${nomer}.dat`);
                filePath = path.join(dir, `${kartId}_${fname}`);
                fs.writeFileSync(filePath, buf);
                ftype = d.file_type || '';
            }

            await db.run(
                `UPDATE zamery_karty
                    SET nomer_zamera = ?, data_zamera = ?, tip_karty = ?, kolvo_sht = ?,
                        file_name = ?, file_path = ?, file_type = ?,
                        rezultat = '', zakluchenie = '', id_tehnologa = NULL,
                        data_resheniya = NULL
                  WHERE id = ?`,
                [nomer, d.data_zamera || '', tip,
                 tip === 'poshtuchnaya' ? kolvo : null,
                 fname, filePath, ftype, kartId]
            );
            await this._hist(k.id_braka, 'karta_changed', k.nomer_zamera, nomer, user, '');
            // решение по карте сброшено — количество пересчитывается по оставшимся
            await this._recalcKartyQty(k.id_braka, user);

            wsManager.notifyDataChange('braki', 'update', k.id_braka);
            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[brakiRoutes.PUT_KARTA]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // DELETE /api/karty/:id — удалить карту (контролёр, брак «Выявлен»)
    async DELETE_KARTA(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const kartId = url.pathname.split('/')[3];
            const k = await db.get(`SELECT * FROM zamery_karty WHERE id = ?`, [kartId]);
            if (!k) return send(res, 404, { error: 'Карта замеров не найдена' });
            const b = await db.get(`SELECT status_workflow FROM braki WHERE id_braka = ?`, [k.id_braka]);
            if (b && b.status_workflow !== 'vyavlen') {
                return send(res, 400, { error: 'Брак передан технологу — карты замеров менять нельзя' });
            }

            try { fs.unlinkSync(k.file_path); } catch (e) { /* файла может уже не быть */ }
            await db.run(`DELETE FROM zamery_karty WHERE id = ?`, [kartId]);
            await this._hist(k.id_braka, 'karta_deleted', `карта замеров № ${k.nomer_zamera}`, '', user, '');
            await this._recalcKartyQty(k.id_braka, user);

            wsManager.notifyDataChange('braki', 'update', k.id_braka);
            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[brakiRoutes.DELETE_KARTA]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // GET /api/karty/:id/file — содержимое скана карты (токен query-параметром)
    async GET_KARTA_FILE(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const kartId = url.pathname.split('/')[3];
            const k = await db.get(`SELECT * FROM zamery_karty WHERE id = ?`, [kartId]);
            if (!k || !k.file_path || !fs.existsSync(k.file_path)) {
                return send(res, 404, { error: 'Файл карты не найден' });
            }
            const buf = fs.readFileSync(k.file_path);
            res.writeHead(200, {
                'Content-Type': k.file_type || 'application/octet-stream',
                'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(k.file_name || 'karta')}`,
                'Access-Control-Allow-Origin': '*'
            });
            res.end(buf);
        } catch (e) {
            console.error('[brakiRoutes.GET_KARTA_FILE]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // POST /api/braki/:id/karty/resheniya — решения технолога по картам (батч)
    // body: { resheniya: [{ id, rezultat: 'brak'|'godnoe'|'', zakluchenie }] }
    // После сохранения решений количество брака пересчитывается по типам карт.
    async POST_KARTY_RESHENIYA(req, res, url) {
        try {
            const a = await this._auth(req, ['teholog', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const id = url.pathname.split('/')[3];
            const b = await db.get(`SELECT * FROM braki WHERE id_braka = ?`, [id]);
            if (!b) return send(res, 404, { error: 'Брак не найден' });
            if (b.status_workflow !== 'peredan_tehnologu' && b.status_workflow !== 'reshenie_prinyato') {
                return send(res, 400, { error: 'Решения по картам даются после передачи брака технологу' });
            }

            const d = await parseBody(req);
            const list = Array.isArray(d.resheniya) ? d.resheniya : [];
            if (!list.length) return send(res, 400, { error: 'Нет решений по картам' });

            const karty = await db.all(
                `SELECT id FROM zamery_karty WHERE id_braka = ?`, [id]);
            const own = new Set(karty.map(x => x.id));
            const todayStr = today();
            let saved = 0;
            for (const r of list) {
                if (!r || !own.has(r.id)) continue;
                const rez = r.rezultat === 'brak' ? 'brak'
                    : (r.rezultat === 'godnoe' ? 'godnoe' : '');
                const zakl = String(r.zakluchenie || '').trim();
                await db.run(
                    `UPDATE zamery_karty
                        SET rezultat = ?, zakluchenie = ?, id_tehnologa = ?,
                            data_resheniya = CASE WHEN ? = '' THEN NULL ELSE ? END
                      WHERE id = ?`,
                    [rez, zakl, user.id, rez, todayStr, r.id]
                );
                saved++;
            }
            if (!saved) return send(res, 400, { error: 'Не найдено ни одной карты этого брака' });

            await this._hist(id, 'karty_reshenie', '',
                `решения по картам: ${saved}`, user,
                list.filter(r => r && r.zakluchenie).map(r => r.zakluchenie).join(' | '));
            // количество брака — по типам решённых карт
            await this._recalcKartyQty(id, user);

            wsManager.notifyDataChange('braki', 'update', id);
            send(res, 200, { ok: true, saved });
        } catch (e) {
            console.error('[brakiRoutes.POST_KARTY_RESHENIYA]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/braki/:id/history — журнал изменений брака
    // ========================================================================
    async GET_HISTORY(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const id = url.pathname.split('/')[3];
            const rows = await db.all(
                `SELECT * FROM braki_history WHERE id_braka = ?
                  ORDER BY created_at DESC, id DESC`, [id]);
            send(res, 200, rows);
        } catch (e) {
            console.error('[brakiRoutes.GET_HISTORY]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // SELECT-ЯДРО СПИСКА РЕШЕНИЙ
    // ========================================================================
    _RESH_SELECT: `
        SELECT r.*, u.fio AS tehnolog_fio, c.nazvanie AS cex_nazvanie,
               b.zabrakovano_sht, b.status_workflow, b.data_zamera AS brak_data_zamera,
               b.id_kontrolera, uk.fio AS kontroler_fio,
               gp.kolvo_no_br, gp.kolvo_yes_br,
               t.id_firma, f.naimenovanie AS firma_nazvanie,
               os.nomer_chertezha, os.naimenovanie AS osn_naimenovanie
        FROM resheniya_tehnologa r
        LEFT JOIN users u ON u.id = r.id_tehnologa
        LEFT JOIN cex_zatrat c ON c.id = r.id_cex_izgotovitel
        LEFT JOIN braki b ON b.id_braka = r.id_braka
        LEFT JOIN users uk ON uk.id = b.id_kontrolera
        LEFT JOIN gryz_poz gp ON gp.id = b.id_gp
        LEFT JOIN transport_oper t ON t.id = gp.id_transporta
        LEFT JOIN firmy f ON f.id_firmy = t.id_firma
        LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
        LEFT JOIN plan pl ON pl.id = pp.id_plana
        LEFT JOIN osnastka os ON os.id = pl.id_osnastka`,

    // ========================================================================
    // GET /api/resheniya — список решений с серверной фильтрацией
    // фильтры: firma, chertezh, tip, status, data_ot, data_do
    // ========================================================================
    async GET_RESHENIYA(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const where = [];
            const params = [];

            const firma = url.searchParams.get('firma');
            if (firma) { where.push('t.id_firma = ?'); params.push(firma); }

            const chertezh = url.searchParams.get('chertezh');
            if (chertezh) { where.push('os.nomer_chertezha LIKE ?'); params.push(`%${chertezh}%`); }

            const tip = url.searchParams.get('tip');
            if (tip) { where.push('r.tip_resheniya = ?'); params.push(tip); }

            const status = url.searchParams.get('status');
            if (status) { where.push('r.status_resheniya = ?'); params.push(status); }

            const dataOt = url.searchParams.get('data_ot');
            if (dataOt) { where.push('date(r.data_resheniya) >= date(?)'); params.push(dataOt); }

            const dataDo = url.searchParams.get('data_do');
            if (dataDo) { where.push('date(r.data_resheniya) <= date(?)'); params.push(dataDo); }

            const sql = `${this._RESH_SELECT}
                ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                ORDER BY r.data_resheniya DESC, r.created_at DESC`;
            const rows = await db.all(sql, params);
            send(res, 200, rows);
        } catch (e) {
            console.error('[brakiRoutes.GET_RESHENIYA]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/braki/:id/resheniya — все решения конкретного брака
    // ========================================================================
    async GET_RESHENIYA_BRAKA(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const id = url.pathname.split('/')[3];
            const rows = await db.all(
                `SELECT r.*, u.fio AS tehnolog_fio, c.nazvanie AS cex_nazvanie
                   FROM resheniya_tehnologa r
                   LEFT JOIN users u ON u.id = r.id_tehnologa
                   LEFT JOIN cex_zatrat c ON c.id = r.id_cex_izgotovitel
                  WHERE r.id_braka = ?
                  ORDER BY r.data_resheniya DESC, r.created_at DESC`, [id]);
            send(res, 200, rows);
        } catch (e) {
            console.error('[brakiRoutes.GET_RESHENIYA_BRAKA]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // POST /api/resheniya — решение технолога
    // Разрешено по браку в статусе peredan_tehnologu / reshenie_prinyato.
    // Новое решение по браку отменяет предыдущее активное (aktivno → otmeneno).
    // ========================================================================
    async POST_RESHENIYA(req, res) {
        try {
            const a = await this._auth(req, ['teholog', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const d = await parseBody(req);
            if (!d.id_braka) return send(res, 400, { error: 'Выберите брак' });
            if (!TIP_RESHENIYA.includes(d.tip_resheniya)) {
                return send(res, 400, { error: 'Не указан тип решения' });
            }

            const b = await db.get(`SELECT * FROM braki WHERE id_braka = ?`, [d.id_braka]);
            if (!b) return send(res, 404, { error: 'Брак не найден' });
            if (b.status_workflow !== 'peredan_tehnologu' && b.status_workflow !== 'reshenie_prinyato') {
                return send(res, 400, { error: 'Решение можно принимать только по браку, переданному технологу' });
            }

            const id = generateId('RT');
            const dataResheniya = d.data_resheniya || today();
            const dataPriyoma = b.data_polucheniya_tehnologom || today();

            // ✅ [ПОСТАВКА 068] «переделать в ПТО»: доработка брака стоит денег —
            // технолог ОБЯЗАН указать объём доработки (нормочасы) и стоимость
            // 1 н/ч, иначе при оплате не из чего вычесть допрасходы
            const nch = (d.normochasy === '' || d.normochasy == null) ? null : Number(d.normochasy);
            const stNch = (d.stoimost_normochasa === '' || d.stoimost_normochasa == null)
                ? null : Number(d.stoimost_normochasa);
            if (d.tip_resheniya === 'peredelat_v_pto' &&
                (!nch || !Number.isFinite(nch) || nch <= 0 ||
                 !stNch || !Number.isFinite(stNch) || stNch <= 0)) {
                return send(res, 400, {
                    error: 'Для «переделать в ПТО» укажите объём доработки (нормочасы) и стоимость 1 н/ч — их сумма вычитается при оплате позиции'
                });
            }

            // Предыдущее активное решение — в «отменено»
            const oldAkt = await db.get(
                `SELECT id, tip_resheniya AS tip FROM resheniya_tehnologa
                  WHERE id_braka = ? AND status_resheniya = 'aktivno'`, [d.id_braka]);

            await db.run(
                `UPDATE resheniya_tehnologa
                    SET status_resheniya = 'otmeneno', updated_at = CURRENT_TIMESTAMP
                  WHERE id_braka = ? AND status_resheniya = 'aktivno'`,
                [d.id_braka]
            );

            await db.run(
                `INSERT INTO resheniya_tehnologa
                    (id, id_braka, id_tehnologa, data_priyoma, data_resheniya,
                     tip_resheniya, kommentariy,
                     kto_oplachivaet_transport, srok_vozvrata,
                     id_cex_izgotovitel, data_peredachi_v_cex,
                     normochasy, stoimost_normochasa,
                     summa_uscherba, kto_neset_ubutki,
                     id_plan_perevozok_vozvrata,
                     nomer_pisma_kontragentu_o_brake, chya_povtornaya_zagotovka)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                [id, d.id_braka, user.id, dataPriyoma, dataResheniya,
                 d.tip_resheniya, d.kommentariy || '',
                 d.kto_oplachivaet_transport || '', d.srok_vozvrata || '',
                 d.id_cex_izgotovitel || null, d.data_peredachi_v_cex || '',
                 nch, stNch,
                 (d.summa_uscherba === '' || d.summa_uscherba == null) ? 0 : Number(d.summa_uscherba),
                 d.kto_neset_ubutki || '',
                 d.id_plan_perevozok_vozvrata || null,
                 d.nomer_pisma_kontragentu_o_brake || '',
                 d.chya_povtornaya_zagotovka || '']
            );

            await db.run(
                `UPDATE braki SET id_resheniya = ?, status_workflow = 'reshenie_prinyato'
                  WHERE id_braka = ?`,
                [id, d.id_braka]
            );

            // ✅ [ПОСТАВКА 068] СИСТЕМА САМА ВЕДЁТ ЖИЗНЕННЫЙ ЦИКЛ БРАКА —
            // ручная кнопка «Исполнено / закрыть» удалена. По типу решения:
            //   • dopustit_kak_godnoe — деталь уже годная и идёт на следующий
            //     шаг маршрута → брак закрывается сразу;
            //   • spisat_okonchatelno — окончательное списание (утилизация),
            //     дальше ничего не происходит → брак закрывается сразу;
            //   • otpravit_podryadchiku — детали едут назад на тот же шаг
            //     подрядчика (исправит и пришлёт обратно) → брак ждёт возврата;
            //   • peredelat_v_pto — цех ПТО переделывает (при оплате полное
            //     количество минус н/ч × стоимость 1 н/ч) → брак ждёт переделки.
            const zakrytoAvto = d.tip_resheniya === 'dopustit_kak_godnoe' ||
                                d.tip_resheniya === 'spisat_okonchatelno';
            if (zakrytoAvto) {
                await db.run(
                    `UPDATE braki SET status_workflow = 'zakryt', data_zakrytiya = ?
                      WHERE id_braka = ?`, [today(), d.id_braka]);
                await this._hist(d.id_braka, 'ispolneno', 'reshenie_prinyato', 'zakryt', user,
                    'брак закрыт автоматически по решению технолога');
            }

            // [ПОСТАВКА 030] «Допустить как годное» (допустимый брак): деталь
            // возвращается из брака в годные (kolvo_yes_br ↓, kolvo_no_br ↑) —
            // она не считается браком, оплата начисляется как за годную и
            // в вычет по фирме не попадает. Перенос выполняется один раз:
            // если и прежнее активное решение было «допустить», количества
            // уже возвращены (замена решения на то же самое ничего не меняет).
            if (d.tip_resheniya === 'dopustit_kak_godnoe' &&
                (!oldAkt || oldAkt.tip !== 'dopustit_kak_godnoe')) {
                const gpD = await db.get(
                    `SELECT id FROM gryz_poz WHERE id = ?`, [b.id_gp]);
                if (gpD) {
                    const zabD = Number(b.zabrakovano_sht || 0);
                    await db.run(
                        `UPDATE gryz_poz
                            SET kolvo_no_br = COALESCE(kolvo_no_br, 0) + ?,
                                kolvo_yes_br = MAX(COALESCE(kolvo_yes_br, 0) - ?, 0)
                          WHERE id = ?`,
                        [zabD, zabD, b.id_gp]
                    );
                    wsManager.notifyDataChange('gryz_poz', 'update', b.id_gp);
                }
            }

            await this._hist(d.id_braka, 'reshenie_prinyato',
                oldAkt ? oldAkt.id : '',
                `${id} (${d.tip_resheniya})`, user, d.kommentariy || '');

            wsManager.notifyDataChange('resheniya_tehnologa', 'add', id);
            wsManager.notifyDataChange('braki', 'update', d.id_braka);

            send(res, 201, { id });
        } catch (e) {
            console.error('[brakiRoutes.POST_RESHENIYA]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // PUT /api/resheniya/:id — правка активного решения
    // ========================================================================
    async PUT_RESHENIYA(req, res, url) {
        try {
            const a = await this._auth(req, ['teholog', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });
            const user = a.user;

            const id = url.pathname.split('/')[3];
            const r = await db.get(`SELECT * FROM resheniya_tehnologa WHERE id = ?`, [id]);
            if (!r) return send(res, 404, { error: 'Решение не найдено' });
            if (r.status_resheniya !== 'aktivno') {
                return send(res, 400, { error: 'Редактировать можно только активное решение' });
            }

            const d = await parseBody(req);
            if (!TIP_RESHENIYA.includes(d.tip_resheniya)) {
                return send(res, 400, { error: 'Не указан тип решения' });
            }

            // ✅ [ПОСТАВКА 068] «переделать в ПТО»: нормочасы и стоимость 1 н/ч
            // обязательны (см. POST_RESHENIYA)
            const nch = (d.normochasy === '' || d.normochasy == null) ? null : Number(d.normochasy);
            const stNch = (d.stoimost_normochasa === '' || d.stoimost_normochasa == null)
                ? null : Number(d.stoimost_normochasa);
            if (d.tip_resheniya === 'peredelat_v_pto' &&
                (!nch || !Number.isFinite(nch) || nch <= 0 ||
                 !stNch || !Number.isFinite(stNch) || stNch <= 0)) {
                return send(res, 400, {
                    error: 'Для «переделать в ПТО» укажите объём доработки (нормочасы) и стоимость 1 н/ч — их сумма вычитается при оплате позиции'
                });
            }

            await db.run(
                `UPDATE resheniya_tehnologa
                    SET tip_resheniya = ?, kommentariy = ?,
                        kto_oplachivaet_transport = ?, srok_vozvrata = ?,
                        id_cex_izgotovitel = ?, data_peredachi_v_cex = ?,
                        normochasy = ?, stoimost_normochasa = ?,
                        summa_uscherba = ?, kto_neset_ubutki = ?,
                        nomer_pisma_kontragentu_o_brake = ?, chya_povtornaya_zagotovka = ?,
                        data_resheniya = ?, updated_at = CURRENT_TIMESTAMP
                  WHERE id = ?`,
                [d.tip_resheniya, d.kommentariy || '',
                 d.kto_oplachivaet_transport || '', d.srok_vozvrata || '',
                 d.id_cex_izgotovitel || null, d.data_peredachi_v_cex || '',
                 nch, stNch,
                 (d.summa_uscherba === '' || d.summa_uscherba == null) ? 0 : Number(d.summa_uscherba),
                 d.kto_neset_ubutki || '',
                 d.nomer_pisma_kontragentu_o_brake || '',
                 d.chya_povtornaya_zagotovka || '',
                 d.data_resheniya || r.data_resheniya || today(),
                 id]
            );

            await this._hist(r.id_braka, 'reshenie_izmeneno', r.tip_resheniya, d.tip_resheniya,
                user, d.kommentariy || '');

            // [ПОСТАВКА 030] смена типа решения «допустить как годное» ↔ другое:
            // деталь переносится между «брак» и «годные» (честный учёт)
            const wasDopust = r.tip_resheniya === 'dopustit_kak_godnoe';
            const nowDopust = d.tip_resheniya === 'dopustit_kak_godnoe';
            if (wasDopust !== nowDopust) {
                const br = await db.get(
                    `SELECT id_gp, zabrakovano_sht FROM braki WHERE id_braka = ?`, [r.id_braka]);
                if (br) {
                    const zabR = Number(br.zabrakovano_sht || 0);
                    if (nowDopust) {
                        // брак возвращён в годные
                        await db.run(
                            `UPDATE gryz_poz
                                SET kolvo_no_br = COALESCE(kolvo_no_br, 0) + ?,
                                    kolvo_yes_br = MAX(COALESCE(kolvo_yes_br, 0) - ?, 0)
                              WHERE id = ?`, [zabR, zabR, br.id_gp]);
                    } else {
                        // прежнее «допустить» отменено — деталь снова брак
                        await db.run(
                            `UPDATE gryz_poz
                                SET kolvo_no_br = MAX(COALESCE(kolvo_no_br, 0) - ?, 0),
                                    kolvo_yes_br = COALESCE(kolvo_yes_br, 0) + ?
                              WHERE id = ?`, [zabR, zabR, br.id_gp]);
                    }
                    wsManager.notifyDataChange('gryz_poz', 'update', br.id_gp);
                }
            }

            // ✅ [ПОСТАВКА 068] смена типа решения — система сама ведёт статус
            // брака (как в POST_RESHENIYA): закрытие для dopustit/spisat,
            // ожидание возврата/переделки для podryadchiku/peredelat — и
            // открытие брака, если прежний тип решения его закрыл
            const zakrytoAvto = d.tip_resheniya === 'dopustit_kak_godnoe' ||
                                d.tip_resheniya === 'spisat_okonchatelno';
            const wasZakrytoAvto = r.tip_resheniya === 'dopustit_kak_godnoe' ||
                                   r.tip_resheniya === 'spisat_okonchatelno';
            if (zakrytoAvto !== wasZakrytoAvto) {
                const brL = await db.get(
                    `SELECT status_workflow FROM braki WHERE id_braka = ?`, [r.id_braka]);
                if (brL && (brL.status_workflow === 'zakryt' ||
                            brL.status_workflow === 'reshenie_prinyato')) {
                    await db.run(
                        `UPDATE braki SET status_workflow = ?, data_zakrytiya = ?
                          WHERE id_braka = ?`,
                        [zakrytoAvto ? 'zakryt' : 'reshenie_prinyato',
                         zakrytoAvto ? today() : null, r.id_braka]);
                    await this._hist(r.id_braka, 'reshenie_izmeneno',
                        r.tip_resheniya, d.tip_resheniya, user,
                        zakrytoAvto ? 'брак закрыт автоматически по решению технолога'
                                    : 'брак открыт: ожидается возврат/переделка');
                    wsManager.notifyDataChange('braki', 'update', r.id_braka);
                }
            }

            wsManager.notifyDataChange('resheniya_tehnologa', 'update', id);
            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[brakiRoutes.PUT_RESHENIYA]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // [ПОСТАВКА 031] DELETE /api/resheniya/:id — УДАЛИТЬ ВЫБРАННОЕ РЕШЕНИЕ
    // ТЕХНОЛОГА (страница «Работа с браком», кнопка «Удалить»).
    // Удаляется ТОЛЬКО решение (сам брак остаётся):
    //   • braki.id_resheniya очищается, если указывал на это решение
    //   • брак возвращается в очередь технолога («Передан технологу»);
    //     закрытие (zakryt) снимается, если закрыл именно это решение
    //   • из истории брака (braki_history) удаляются записи об этом решении:
    //     его создание, правки, исполнение
    //   • количества партии пересчитываются: отозванное «допустить как
    //     годное» возвращает детали из годных в брак
    // ========================================================================
    async DELETE_RESHENIYA(req, res, url) {
        try {
            const a = await this._auth(req, ['teholog', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const id = url.pathname.split('/')[3];
            const r = await db.get(`SELECT * FROM resheniya_tehnologa WHERE id = ?`, [id]);
            if (!r) return send(res, 404, { error: 'Решение не найдено' });

            const b = await db.get(`SELECT * FROM braki WHERE id_braka = ?`, [r.id_braka]);

            // Момент создания следующего решения (граница записей истории
            // этого решения: правки/исполнение возможны только пока решение
            // активно, т.е. до появления следующего решения)
            const nxt = await db.get(
                `SELECT MIN(created_at) AS t FROM resheniya_tehnologa
                  WHERE id_braka = ? AND created_at > ?`,
                [r.id_braka, r.created_at || '']);

            // 1) ссылка брака на решение — очистить ДО удаления (FK);
            //    если решение было актуальным — брак возвращается в очередь
            if (b && b.id_resheniya === id) {
                await db.run(`UPDATE braki SET id_resheniya = NULL WHERE id_braka = ?`, [r.id_braka]);
                if (r.status_resheniya === 'aktivno' && b.status_workflow === 'reshenie_prinyato') {
                    await db.run(
                        `UPDATE braki SET status_workflow = 'peredan_tehnologu' WHERE id_braka = ?`,
                        [r.id_braka]);
                }
                if (r.status_resheniya === 'ispolneno' && b.status_workflow === 'zakryt') {
                    await db.run(
                        `UPDATE braki SET status_workflow = 'peredan_tehnologu', data_zakrytiya = NULL
                          WHERE id_braka = ?`, [r.id_braka]);
                }
                // ✅ [ПОСТАВКА 068] брак, АВТОМАТИЧЕСКИ закрытый этим решением
                // (dopustit/spisat закрывают брак сами, кнопки «Исполнено» больше
                // нет), при удалении решения тоже возвращается в очередь
                if (r.status_resheniya === 'aktivno' && b.status_workflow === 'zakryt') {
                    await db.run(
                        `UPDATE braki SET status_workflow = 'peredan_tehnologu', data_zakrytiya = NULL
                          WHERE id_braka = ?`, [r.id_braka]);
                }
            }

            // 2) история: записи об этом решении — создание (new_value начинается
            //    с id решения), правки и исполнение (в окне до следующего решения)
            await db.run(
                `DELETE FROM braki_history
                  WHERE id_braka = ?
                    AND ( (action = 'reshenie_prinyato'
                           AND (new_value = ? OR substr(new_value, 1, length(?) + 1) = ? || ' '))
                       OR (action IN ('reshenie_izmeneno','ispolneno')
                           AND created_at >= ?
                           AND (? IS NULL OR created_at < ?)) )`,
                [r.id_braka, id, id, id,
                 r.created_at || '', nxt ? nxt.t : null, nxt ? nxt.t : null]);

            // 3) само решение
            await db.run(`DELETE FROM resheniya_tehnologa WHERE id = ?`, [id]);

            // 4) честный пересчёт количеств партии
            if (b) await this._recountGp(b.id_gp);

            wsManager.notifyDataChange('resheniya_tehnologa', 'delete', id);
            if (b) wsManager.notifyDataChange('braki', 'update', r.id_braka);

            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[brakiRoutes.DELETE_RESHENIYA]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ✅ [ПОСТАВКА 068] POST /api/resheniya/:id/ispolnit УДАЛЁН вместе с
    // кнопкой «Исполнено / закрыть» (btnIspolnit): назначение страницы —
    // СОХРАНИТЬ И ЗАФИКСИРОВАТЬ решение технолога по каждой браковке ОТК.
    // Ручное «исполнение» не нужно: система сама ведёт жизненный цикл
    // брака по типу решения (см. POST_RESHENIYA) — dopustit/spisat
    // закрывают брак сразу, podryadchiku/peredelat ждут возврата/
    // переделки, оплата рассчитывается автоматически (см. GET_POZICII).

    // ========================================================================
    // [ПОСТАВКА 030] POST /api/otk-queue/:id/prinyat — ПРИЁМКА БЕЗ БРАКА:
    // контролёры сами проверили партию и брака не нашли — технолог не нужен.
    // Партия помечается принятой (gryz_poz.data_otk = дата приёмки) и деталь
    // идёт дальше по маршруту; запись брака не создаётся.
    // body: { data_priema? } (по умолчанию — сегодня)
    // ========================================================================
    async POST_OTK_PRINYAT(req, res, url) {
        try {
            const a = await this._auth(req, ['otk', 'pto', 'admin']);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const id = url.pathname.split('/')[3];
            const d = await parseBody(req);
            const dataPriema = d.data_priema || today();

            const gp = await db.get(
                `SELECT gp.id, gp.data_otk,
                        TRIM(COALESCE(t.napravlenie, '')) AS napravlenie,
                        t.status AS status_reisa, t.pribytie_data
                   FROM gryz_poz gp
                   JOIN transport_oper t ON t.id = gp.id_transporta
                  WHERE gp.id = ?`, [id]);
            if (!gp) return send(res, 404, { error: 'Грузовая позиция не найдена' });
            if (gp.napravlenie !== 'Входящая') {
                return send(res, 400, { error: 'Партия не в очереди ОТК: рейс не входящий' });
            }
            const arrived = (gp.pribytie_data && String(gp.pribytie_data).trim() !== ''
                    && String(gp.pribytie_data).slice(0, 10) <= today())
                || gp.status_reisa === 'Выполнена';
            if (!arrived) return send(res, 400, { error: 'Рейс ещё не прибыл — приёмка невозможна' });
            if (gp.data_otk && String(gp.data_otk).trim() !== '') {
                return send(res, 400, { error: 'Партия уже принята ОТК' });
            }

            await db.run(`UPDATE gryz_poz SET data_otk = ? WHERE id = ?`, [dataPriema, id]);

            wsManager.notifyDataChange('gryz_poz', 'update', id);
            send(res, 200, { ok: true, data_otk: dataPriema });
        } catch (e) {
            console.error('[brakiRoutes.POST_OTK_PRINYAT]', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/otk-queue — ОЧЕРЕДЬ ОТК: грузовые позиции, пришедшие на ПТО
    // Критерий «пришёл на ПТО»: transport_oper.napravlenie = 'Входящая'
    // И прибытие свершилось (pribytie_data <= сегодня ИЛИ статус «Выполнена»).
    // only_waiting=1 → только ещё не принятые (data_otk пусто).
    // фильтры: firma, chertezh
    // ========================================================================
    async GET_OTK_QUEUE(req, res, url) {
        try {
            const a = await this._auth(req);
            if (a.err) return send(res, a.err[0], { error: a.err[1] });

            const where = [
                `TRIM(t.napravlenie) = 'Входящая'`,
                `( (t.pribytie_data IS NOT NULL AND TRIM(t.pribytie_data) <> ''
                    AND date(t.pribytie_data) <= date('now','localtime'))
                  OR t.status = 'Выполнена' )`
            ];
            const params = [];

            if (url.searchParams.get('only_waiting') === '1') {
                where.push(`(gp.data_otk IS NULL OR TRIM(gp.data_otk) = '')`);
            }

            const firma = url.searchParams.get('firma');
            if (firma) { where.push('t.id_firma = ?'); params.push(firma); }

            const chertezh = url.searchParams.get('chertezh');
            if (chertezh) { where.push('os.nomer_chertezha LIKE ?'); params.push(`%${chertezh}%`); }

            const rows = await db.all(
                `SELECT gp.id, gp.kolvo_no_br, gp.kolvo_yes_br, gp.kolvo_zagotovok, gp.data_otk,
                        t.id AS id_transporta, t.napravlenie, t.pribytie_data, t.pribytie_vremya,
                        t.nomer_reisa, t.id_firma, t.status AS status_reisa,
                        f.naimenovanie AS firma_nazvanie,
                        pp.id_plana AS id_plana_poz,
                        pl.n_nazv_osnovn_det_zakaza,
                        os.nomer_chertezha, os.naimenovanie AS osn_naimenovanie
                   FROM gryz_poz gp
                   JOIN transport_oper t ON t.id = gp.id_transporta
              LEFT JOIN firmy f ON f.id_firmy = t.id_firma
              LEFT JOIN plan_perevozok pp ON pp.id = gp.id_plana
              LEFT JOIN plan pl ON pl.id = pp.id_plana
              LEFT JOIN osnastka os ON os.id = pl.id_osnastka
                  WHERE ${where.join(' AND ')}
                  ORDER BY t.pribytie_data DESC, gp.id DESC`,
                params
            );
            send(res, 200, rows);
        } catch (e) {
            console.error('[brakiRoutes.GET_OTK_QUEUE]', e.message);
            send(res, 500, { error: e.message });
        }
    },
});
}
