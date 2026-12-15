// ==== [ПОСТАВКА 002] Чат «переписка с технологом» по запросу КП ====
// ============================================================
// src/routes/chatZaprosRoutes.js
// API ПЕРЕПИСКИ С ТЕХНОЛОГОМ ПО ЗАПРОСУ КП (страницы «Переписка
// с технологом» и «Вопросы технологу — ответы»)
//
// Схема работы (см. таблицу chat_zapros_kp в src/Database.js):
//   * Пользователь на странице запроса создаёт вопрос — запись
//     сохраняется в chat_zapros_kp и письмо с текстом вопроса и всей
//     информацией из верхнего блока (№ зап. От., перечень деталей,
//     ссылка от технолога) уходит технологу, ответственному за запрос
//     (zapros_kp.id_tehnologa -> tech.email).
//   * Технолог на своей странице видит все запросы, по которым есть
//     неотвеченные вопросы, выбирает вопрос и отвечает — ответ
//     сохраняется в chat_zapros_kp и обратным письмом уходит по адресу
//     отправителя вопроса (chat_zapros_kp.email_obratny — адрес, с
//     которого ушёл вопрос, т.е. системный ящик отправителя).
//   * Вопрос можно задать ТОЛЬКО когда шаг 2 выполнен — ссылка от
//     технолога на черт. и 3D мод. сохранена в zapros_kp (проверяется
//     и на кнопке страницы запросов, и здесь, на сервере).
//   * [ПОСТАВКА 003] К вопросу и к ответу можно прикрепить ИЗОБРАЖЕНИЯ:
//     клиент сжимает их (canvas: макс. сторона ~1600px, JPEG, обычно
//     100–400 КБ; мелкие и GIF — как есть) и присылает dataURL в JSON
//     вместе с текстом; сервер сохраняет файлы в
//     public/переписка/<год запроса>/<№ запроса>/ (как «Основание от
//     фирмы» в public/запросы/…), записи — в таблице chat_zapros_kp_img
//     (side: 'vopros' | 'otvet'). Изображения вкладываются в письмо
//     (nodemailer attachments) и показываются в переписке (<img> статикой).
// ============================================================
const { parseBody, send, generateId } = require('../utils');
const { displayDate, displayDateTime, sqlDateTime } = require('./helpers/dateHelpers');
// [ПОСТАВКА 029] Кир→Лат: буквы-двойники (кириллица <-> латиница) —
// общий хелпер, то же решение, что на «Графике изготовления»
// (grafikRoutes.js) и в «Редакторе транспортных операций»
const { matches: hgMatches } = require('./helpers/homoglyphs');
// [ПОСТАВКА 002] Отправка писем — тот же сервис, что у запросов КП
const emailService = require('../emailService');
// [ПОСТАВКА 003] Сохранение файлов изображений на диск
const fs = require('fs');
const path = require('path');

// ============================================================
// [ПОСТАВКА 003] ИЗОБРАЖЕНИЯ В ПЕРЕПИСКЕ (вопрос/ответ)
// ============================================================
const CHAT_IMG_MAX_COUNT = 10;              // изображений на сообщение
const CHAT_IMG_MAX_BYTES = 2 * 1024 * 1024; // защита от мусора (клиент жмёт до ~0,5 МБ)

// Безопасное имя файла/папки (символы, запрещённые Windows)
function chatImgSafeName(name, fallback) {
    let s = String(name || '').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').replace(/\s+/g, ' ').trim();
    if (!s) s = fallback;
    return s.slice(0, 80);
}

// ============================================================
// [ПОСТАВКА 029] ТЕКСТОВЫЙ ФИЛЬТР «СОДЕРЖИТ» ДЛЯ СТРАНИЦ ПЕРЕПИСКИ
// (vopros/otvet/ndet/naim и поиск в перечне деталей).
// Проблема: данные и пользовательский ввод часто набраны СМЕШАННЫМ
// алфавитом — «MATPИЦA BEPXHЯЯ», «ШBEЛЛЕР» (часть букв латиницей),
// поэтому прежнее String(x).toLowerCase().includes(фильтр) не находило
// такие строки кириллическим запросом.
// Решение — как на странице «График изготовления» (grafikRoutes.js):
// буквы-двойники считаются одним и тем же символом (А=A, В=B, С=C,
// Е=E, Н=H, К=K, М=M, О=O, Р=P, Т=T, Х=X, У=Y, ё=е) через общий хелпер
// src/routes/helpers/homoglyphs.js. Регистр не важен, сравнение
// работает в ОБЕ стороны (запрос кириллицей находит латиницу в данных
// и наоборот). hg=0 (переключатель «Кир→Лат» выключен — параметр шлют
// filterable-table.js и virtual-select.js) — строгий режим: прежнее
// сравнение в нижнем регистре, без гомоглифов.
// ============================================================
function makeTextMatcher(hgParam) {
    const useHg = String(hgParam ?? '') !== '0';
    return (haystack, needle) => {
        const n = String(needle ?? '').trim();
        if (!n) return true;
        if (useHg) return hgMatches(haystack, n);
        return String(haystack ?? '').toLowerCase().includes(n.toLowerCase());
    };
}

// dataURL -> { buf, ext } | null. Принимаем только форматы, которые
// статика умеет отдавать с правильным MIME (png/jpeg/gif); webp клиент
// перекодирует в JPEG на стороне браузера.
function chatImgDecode(dataUrl) {
    const m = /^data:image\/(png|jpeg|gif);base64,([A-Za-z0-9+\/=\s]+)$/.exec(String(dataUrl || '').trim());
    if (!m) return null;
    try {
        const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
        if (!buf || !buf.length) return null;
        return { buf, ext: m[1] === 'png' ? '.png' : m[1] === 'gif' ? '.gif' : '.jpg' };
    } catch (_) { return null; }
}

/**
 * [ПОСТАВКА 003] Сохранить изображения сообщения (side: 'vopros' | 'otvet')
 * на диск (public/переписка/<год>/<№ запроса>/) и записями в БД.
 * Возвращает массив { ssylka, imya_fayla, razmer, absPath } — absPath
 * нужен только для вложения в письмо.
 */
async function saveChatImages(db, zapros, idChat, side, images) {
    const saved = [];
    if (!Array.isArray(images)) return saved;
    // Год запроса — из data_form ('2026-10-27' или '27.10.2026')
    const m = String(zapros.data_form || '').match(/(19|20)\d{2}/);
    const god = m ? m[0] : String(new Date().getFullYear());
    const nzap = chatImgSafeName(zapros.n_zaprosa, 'без-номера');
    const pubDir = path.join(__dirname, '..', '..', 'public');
    const dir = path.join(pubDir, 'переписка', god, nzap);
    fs.mkdirSync(dir, { recursive: true });
    const stamp = Date.now();
    for (let i = 0; i < images.length && saved.length < CHAT_IMG_MAX_COUNT; i++) {
        const dec = chatImgDecode(images[i] && images[i].data);
        if (!dec) continue;                       // не dataURL — пропускаем
        if (dec.buf.length > CHAT_IMG_MAX_BYTES) continue; // аномально большой
        const safe = chatImgSafeName(images[i].name, 'изображение');
        const base = safe.replace(/\.[^.]*$/, '') || 'изображение';
        const fname = `${stamp}_${i + 1}_${base}${dec.ext}`;
        fs.writeFileSync(path.join(dir, fname), dec.buf);
        const rel = '/переписка/' + god + '/' + nzap + '/' + fname;
        await db.run(`
            INSERT INTO chat_zapros_kp_img
                (id, id_chat, side, ssylka, imya_fayla, razmer, data_zagruzki)
            VALUES (?,?,?,?,?,?,?)
        `, [generateId('CHIMG'), idChat, side, rel, safe, dec.buf.length, sqlDateTime()]);
        saved.push({ ssylka: rel, imya_fayla: safe, razmer: dec.buf.length, absPath: path.join(dir, fname) });
    }
    return saved;
}

// Есть ли у вопроса уже сохранённые изображения-ответы
// (ответ может состоять ТОЛЬКО из изображений — текст пустой)
async function chatHasAnswerImages(db, idChat) {
    const r = await db.get(
        `SELECT COUNT(*) AS n FROM chat_zapros_kp_img WHERE id_chat = ? AND side = 'otvet'`, [idChat]);
    return !!(r && r.n > 0);
}

module.exports = (db, wsManager) => ({

    // ========================================================================
    // GET /api/zapros-chat/info?id_zaprosa_kp=...
    // Верхний блок страницы чата: запрос + технолог + перечень деталей
    // ========================================================================
    async GET_INFO(req, res, url) {
        try {
            const id = url.searchParams.get('id_zaprosa_kp');
            if (!id) return send(res, 400, { error: 'Не указан id_zaprosa_kp' });

            const zapros = await db.get(`
                SELECT z.id, z.n_zaprosa, z.data_form, z.ssylka_na_chertezh,
                       z.data_otv_tehnolog, z.id_tehnologa,
                       t.fio AS tehnolog_fio, t.email AS tehnolog_email
                FROM zapros_kp z
                LEFT JOIN tech t ON z.id_tehnologa = t.id
                WHERE z.id = ?
            `, [id]);
            if (!zapros) return send(res, 400, { error: 'Запрос не найден' });

            // Перечень деталей запроса — тот же JOIN, что у GET_KP_SUMMARY
            // (kp -> plan -> osnastka), уникальные позиции по id плана
            const detali = await db.all(`
                SELECT DISTINCT p.id, o.nomer_chertezha,
                       o.naimenovanie AS osn_naimenovanie, p.plan_god_kolvo
                FROM kp
                LEFT JOIN plan p ON kp.id_plana = p.id
                LEFT JOIN osnastka o ON p.id_osnastka = o.id
                WHERE kp.id_zaprosa_kp = ?
                ORDER BY o.nomer_chertezha
            `, [id]);

            send(res, 200, { zapros, detali: detali || [] });
        } catch (e) {
            console.error('[zaprosChat.GET_INFO] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/zapros-chat/available
    // Запросы, по которым чат доступен (ссылка шага 2 сохранена) —
    // для выбора запроса при открытии страницы без параметра ?id=
    // ========================================================================
    async GET_AVAILABLE(req, res, url) {
        try {
            // ✅ T125: необязательные фильтры (query-параметры) — КАЖДОЕ ПОЛЕ
            //   ФИЛЬТРУЕТСЯ ОТДЕЛЬНО (поля не сливаются), регистр не важен:
            //   vopros — подстрока в вопросах переписки запроса;
            //   otvet  — подстрока в ответах переписки запроса;
            //   ndet   — подстрока в № чертежа деталей ЗАПРОСА;
            //   naim   — подстрока в наименовании деталей ЗАПРОСА.
            //   Логика и JOIN — те же, что в GET_TECH_REQUESTS (T123).
            //   Регистронезависимость и СМЕШАННЫЙ АЛФАВИТ — на JS через
            //   гомоглифы ([ПОСТАВКА 029], makeTextMatcher; LOWER()/UPPER()
            //   в SQLite работают только с ASCII).
            const sp = (url && url.searchParams) || new URLSearchParams();
            // [ПОСТАВКА 029] trim без toLowerCase — регистр и алфавит
            // нормализует матчер (гомоглифы, hg=0 — строгий режим)
            const fVopros = (sp.get('vopros') || '').trim();
            const fOtvet = (sp.get('otvet') || '').trim();
            const fNdet = (sp.get('ndet') || '').trim();
            const fNaim = (sp.get('naim') || '').trim();
            const fMatch = makeTextMatcher(sp.get('hg')); // [ПОСТАВКА 029]
            const rows = await db.all(`
                SELECT z.id, z.n_zaprosa, z.data_form, z.ssylka_na_chertezh,
                       t.fio AS tehnolog_fio
                FROM zapros_kp z
                LEFT JOIN tech t ON z.id_tehnologa = t.id
                WHERE COALESCE(TRIM(z.ssylka_na_chertezh), '') <> ''
                ORDER BY z.data_form DESC, z.n_zaprosa DESC
            `);
            let out = rows || [];

            // [T125] vopros/otvet — ОТДЕЛЬНЫЕ фильтры по вопросам и по
            // ответам переписки запроса (несколько фильтров пересекаются)
            if (fVopros || fOtvet) {
                const msgs = await db.all(
                    'SELECT id_zaprosa_kp, vopros, otvet FROM chat_zapros_kp');
                const okQ = new Set();
                const okA = new Set();
                (msgs || []).forEach(m => {
                    // [ПОСТАВКА 029] гомоглифы: «швеллер» находит «ШBEЛЛЕР»
                    if (fVopros && fMatch(m.vopros, fVopros)) {
                        okQ.add(String(m.id_zaprosa_kp));
                    }
                    if (fOtvet && fMatch(m.otvet, fOtvet)) {
                        okA.add(String(m.id_zaprosa_kp));
                    }
                });
                if (fVopros) out = out.filter(r => okQ.has(String(r.id)));
                if (fOtvet) out = out.filter(r => okA.has(String(r.id)));
            }

            // [T125] ndet/naim — ОТДЕЛЬНЫЕ фильтры по № чертежа и по
            // наименованию деталей запроса (несколько фильтров пересекаются)
            if (fNdet || fNaim) {
                const dets = await db.all(`
                    SELECT DISTINCT kp.id_zaprosa_kp,
                           o.nomer_chertezha, o.naimenovanie
                    FROM kp
                    JOIN plan p ON kp.id_plana = p.id
                    JOIN osnastka o ON p.id_osnastka = o.id
                `);
                const okD = new Set();
                const okN = new Set();
                (dets || []).forEach(d => {
                    // [ПОСТАВКА 029] гомоглифы: «матрица» находит «MATPИЦA»
                    if (fNdet && fMatch(d.nomer_chertezha, fNdet)) {
                        okD.add(String(d.id_zaprosa_kp));
                    }
                    if (fNaim && fMatch(d.naimenovanie, fNaim)) {
                        okN.add(String(d.id_zaprosa_kp));
                    }
                });
                if (fNdet) out = out.filter(r => okD.has(String(r.id)));
                if (fNaim) out = out.filter(r => okN.has(String(r.id)));
            }

            send(res, 200, out);
        } catch (e) {
            console.error('[zaprosChat.GET_AVAILABLE] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/zapros-chat/messages?id_zaprosa_kp=...
    // Переписка по запросу: вопрос | дата вопроса | ответ | дата ответа
    // ========================================================================
    async GET_MESSAGES(req, res, url) {
        try {
            const id = url.searchParams.get('id_zaprosa_kp');
            if (!id) return send(res, 400, { error: 'Не указан id_zaprosa_kp' });
            const rows = await db.all(`
                SELECT * FROM chat_zapros_kp
                WHERE id_zaprosa_kp = ?
                ORDER BY data_voprosa, id
            `, [id]);
            // [ПОСТАВКА 003] Изображения сообщений — в каждое сообщение:
            // images_vopros / images_otvet (ssylka — URL для <img>)
            const imgs = await db.all(`
                SELECT i.id, i.id_chat, i.side, i.ssylka, i.imya_fayla, i.razmer
                FROM chat_zapros_kp_img i
                JOIN chat_zapros_kp c ON i.id_chat = c.id
                WHERE c.id_zaprosa_kp = ?
                ORDER BY i.id
            `, [id]);
            const byKey = {};
            (imgs || []).forEach(im => {
                const k = im.id_chat + '|' + im.side;
                (byKey[k] = byKey[k] || []).push({
                    id: im.id, ssylka: im.ssylka, imya_fayla: im.imya_fayla, razmer: im.razmer
                });
            });
            (rows || []).forEach(r => {
                r.images_vopros = byKey[r.id + '|vopros'] || [];
                r.images_otvet = byKey[r.id + '|otvet'] || [];
            });
            send(res, 200, rows);
        } catch (e) {
            console.error('[zaprosChat.GET_MESSAGES] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/zapros-chat/detali?id_zaprosa_kp=...&search=...
    // ✅ T125: детали запроса для виртуального селекта #chDetali страницы
    //   «Переписка с технологом» (аналог #pOsnastka на странице «Формирование
    //   плана производства»). JOIN тот же, что в GET_INFO (kp -> plan ->
    //   osnastka). Поиск — обобщённый ИЛИ по № чертежа / наименованию
    //   (searchParam 'search', как у /api/osnastka), регистр не важен,
    //   кириллица — на JS. Без id_zaprosa_kp возвращается пустой список.
    // ========================================================================
    async GET_DETALI(req, res, url) {
        try {
            const sp = (url && url.searchParams) || new URLSearchParams();
            const id = sp.get('id_zaprosa_kp');
            if (!id) { send(res, 200, []); return; }
            // [ПОСТАВКА 029] trim без toLowerCase — нормализация в матчере
            const search = (sp.get('search') || '').trim();
            const fMatch = makeTextMatcher(sp.get('hg')); // [ПОСТАВКА 029]
            const rows = await db.all(`
                SELECT DISTINCT p.id, o.nomer_chertezha,
                       o.naimenovanie AS osn_naimenovanie, p.plan_god_kolvo
                FROM kp
                LEFT JOIN plan p ON kp.id_plana = p.id
                LEFT JOIN osnastka o ON p.id_osnastka = o.id
                WHERE kp.id_zaprosa_kp = ?
                ORDER BY o.nomer_chertezha
            `, [id]);
            let out = rows || [];
            if (search) {
                // [ПОСТАВКА 029] гомоглифы: «матрица» находит «MATPИЦA»
                out = out.filter(r =>
                    fMatch(r.nomer_chertezha, search)
                    || fMatch(r.osn_naimenovanie, search));
            }
            send(res, 200, out);
        } catch (e) {
            console.error('[zaprosChat.GET_DETALI] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET /api/zapros-chat/tech-requests
    // Страница ТЕХНОЛОГА: все запросы, по которым есть вопросы, с числами
    // «всего / без ответа» и датой последнего неотвеченного вопроса.
    // Сверху — запросы, требующие ответа.
    // ✅ T121/T123: необязательные фильтры (query-параметры) — КАЖДОЕ ПОЛЕ
    //   ФИЛЬТРУЕТСЯ ОТДЕЛЬНО (поля не сливаются), регистр не важен:
    //   vopros — подстрока в вопросах переписки запроса;
    //   otvet  — подстрока в ответах переписки запроса;
    //   ndet   — подстрока в № чертежа деталей ЗАПРОСА;
    //   naim   — подстрока в наименовании деталей ЗАПРОСА
    //         (JOIN kp -> plan -> osnastka, как в GET_INFO).
    // Регистронезависимость и СМЕШАННЫЙ АЛФАВИТ обеспечиваются на JS:
    // гомоглифы через общий хелпер ([ПОСТАВКА 029], makeTextMatcher —
    // как на «Графике изготовления»); LOWER()/UPPER() в SQLite работают
    // только с ASCII (см. grafikRoutes.js), объём списка запросов с
    // вопросами это позволяет.
    // ========================================================================
    async GET_TECH_REQUESTS(req, res, url) {
        try {
            const sp = (url && url.searchParams) || new URLSearchParams();
            // [ПОСТАВКА 029] trim без toLowerCase — регистр и алфавит
            // нормализует матчер (гомоглифы, hg=0 — строгий режим)
            const fVopros = (sp.get('vopros') || '').trim();
            const fOtvet = (sp.get('otvet') || '').trim();
            const fNdet = (sp.get('ndet') || '').trim();
            const fNaim = (sp.get('naim') || '').trim();
            const fMatch = makeTextMatcher(sp.get('hg')); // [ПОСТАВКА 029]
            const rows = await db.all(`
                SELECT z.id, z.n_zaprosa, z.data_form, z.ssylka_na_chertezh,
                       t.fio AS tehnolog_fio,
                       COUNT(c.id) AS vsego_voprosov,
                       -- [ПОСТАВКА 003] «без ответа» = нет текста ответа И нет
                       -- изображений-ответов (ответ может состоять только из картинок)
                       SUM(CASE WHEN COALESCE(TRIM(c.otvet), '') = ''
                                 AND NOT EXISTS (SELECT 1 FROM chat_zapros_kp_img xi
                                                 WHERE xi.id_chat = c.id AND xi.side = 'otvet')
                                THEN 1 ELSE 0 END) AS bez_otveta,
                       MAX(CASE WHEN COALESCE(TRIM(c.otvet), '') = ''
                                 AND NOT EXISTS (SELECT 1 FROM chat_zapros_kp_img xi
                                                 WHERE xi.id_chat = c.id AND xi.side = 'otvet')
                                THEN c.data_voprosa END) AS posledniy_vopros
                FROM chat_zapros_kp c
                JOIN zapros_kp z ON c.id_zaprosa_kp = z.id
                LEFT JOIN tech t ON z.id_tehnologa = t.id
                GROUP BY z.id, z.n_zaprosa, z.data_form, z.ssylka_na_chertezh, t.fio
                ORDER BY bez_otveta DESC, posledniy_vopros DESC
            `);
            let out = rows || [];

            // [T123] vopros/otvet — ОТДЕЛЬНЫЕ фильтры по вопросам и по
            // ответам переписки запроса (несколько фильтров пересекаются)
            if (fVopros || fOtvet) {
                const msgs = await db.all(
                    'SELECT id_zaprosa_kp, vopros, otvet FROM chat_zapros_kp');
                const okQ = new Set();
                const okA = new Set();
                (msgs || []).forEach(m => {
                    // [ПОСТАВКА 029] гомоглифы: «швеллер» находит «ШBEЛЛЕР»
                    if (fVopros && fMatch(m.vopros, fVopros)) {
                        okQ.add(String(m.id_zaprosa_kp));
                    }
                    if (fOtvet && fMatch(m.otvet, fOtvet)) {
                        okA.add(String(m.id_zaprosa_kp));
                    }
                });
                if (fVopros) out = out.filter(r => okQ.has(String(r.id)));
                if (fOtvet) out = out.filter(r => okA.has(String(r.id)));
            }

            // [T123] ndet/naim — ОТДЕЛЬНЫЕ фильтры по № чертежа и по
            // наименованию деталей запроса (несколько фильтров пересекаются)
            if (fNdet || fNaim) {
                const dets = await db.all(`
                    SELECT DISTINCT kp.id_zaprosa_kp,
                           o.nomer_chertezha, o.naimenovanie
                    FROM kp
                    JOIN plan p ON kp.id_plana = p.id
                    JOIN osnastka o ON p.id_osnastka = o.id
                `);
                const okD = new Set();
                const okN = new Set();
                (dets || []).forEach(d => {
                    // [ПОСТАВКА 029] гомоглифы: «матрица» находит «MATPИЦA»
                    if (fNdet && fMatch(d.nomer_chertezha, fNdet)) {
                        okD.add(String(d.id_zaprosa_kp));
                    }
                    if (fNaim && fMatch(d.naimenovanie, fNaim)) {
                        okN.add(String(d.id_zaprosa_kp));
                    }
                });
                if (fNdet) out = out.filter(r => okD.has(String(r.id)));
                if (fNaim) out = out.filter(r => okN.has(String(r.id)));
            }

            send(res, 200, out);
        } catch (e) {
            console.error('[zaprosChat.GET_TECH_REQUESTS] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // POST /api/zapros-chat/question  { id_zaprosa_kp, vopros, voprosUser,
    //                                   images: [{ name, data }] }
    // [ПОСТАВКА 003] images — изображения вопроса (dataURL, сжаты
    // на клиенте). Сохраняются на диск + в chat_zapros_kp_img и
    // вкладываются в письмо технологу.
    // Сохранить вопрос и отправить письмо технологу (ответственному
    // по запросу). Письмо НЕ блокирует сохранение: при сбое SMTP вопрос
    // остаётся в таблице, статус отправки пишется в status_pisma_vopros.
    // ========================================================================
    async POST_QUESTION(req, res) {
        try {
            const d = await parseBody(req);
            const vopros = String(d.vopros || '').trim();
            const voprosUser = String(d.voprosUser || '').trim();
            const images = Array.isArray(d.images) ? d.images : []; // [ПОСТАВКА 003]
            if (!d.id_zaprosa_kp) return send(res, 400, { error: 'Не указан запрос' });
            // [ПОСТАВКА 003] вопрос может состоять только из изображений
            if (!vopros && !images.length) return send(res, 400, { error: 'Введите текст вопроса или приложите изображение' });

            const zapros = await db.get(`
                SELECT z.id, z.n_zaprosa, z.data_form, z.ssylka_na_chertezh,
                       t.fio AS tehnolog_fio, t.email AS tehnolog_email
                FROM zapros_kp z
                LEFT JOIN tech t ON z.id_tehnologa = t.id
                WHERE z.id = ?
            `, [d.id_zaprosa_kp]);
            if (!zapros) return send(res, 400, { error: 'Запрос не найден' });

            // [ПОСТАВКА 002] Шаг 2 должен быть выполнен: ссылка сохранена
            if (!String(zapros.ssylka_na_chertezh || '').trim()) {
                return send(res, 400, {
                    error: 'Чат недоступен: ссылка от технолога на черт. и 3D мод. не сохранена (шаг 2 не выполнен)'
                });
            }

            const detali = await db.all(`
                SELECT DISTINCT p.id, o.nomer_chertezha,
                       o.naimenovanie AS osn_naimenovanie, p.plan_god_kolvo
                FROM kp
                LEFT JOIN plan p ON kp.id_plana = p.id
                LEFT JOIN osnastka o ON p.id_osnastka = o.id
                WHERE kp.id_zaprosa_kp = ?
                ORDER BY o.nomer_chertezha
            `, [d.id_zaprosa_kp]);

            const id = generateId('CHAT');
            const now = sqlDateTime();
            // Обратный адрес — ящик, С КОТОРОГО уходит вопрос (адрес отправителя):
            // на него технолог отправляет ответное письмо
            const emailObratny = emailService.FROM_EMAIL;

            await db.run(`
                INSERT INTO chat_zapros_kp
                    (id, id_zaprosa_kp, vopros, data_voprosa, vopros_user, email_obratny, status_pisma_vopros)
                VALUES (?,?,?,?,?,?, '')
            `, [id, d.id_zaprosa_kp, vopros, now, voprosUser, emailObratny]);

            // [ПОСТАВКА 003] Сохранить изображения вопроса (диск + БД)
            const savedImgs = await saveChatImages(db, zapros, id, 'vopros', images);

            // Письмо технологу со всей информацией из верхнего блока
            // [ПОСТАВКА 003] — изображения вкладываются в письмо
            let pismo = 'не отправлялось';
            if (!zapros.tehnolog_email) {
                pismo = 'ошибка: у технолога не указан email';
            } else {
                try {
                    const built = buildQuestionEmail(zapros, detali || [], vopros, voprosUser, now, savedImgs.length);
                    await emailService.sendEmail({
                        to: zapros.tehnolog_email,
                        subject: built.subject,
                        body: built.body,
                        attachments: savedImgs.map(s => s.absPath)
                    });
                    pismo = 'отправлено';
                } catch (e) {
                    pismo = 'ошибка: ' + e.message;
                }
            }
            await db.run(`UPDATE chat_zapros_kp SET status_pisma_vopros=? WHERE id=?`, [pismo, id]);

            // Живая синхронизация: у технолога на странице появится запрос
            wsManager.notifyDataChange('chat_zapros_kp', 'add', id);

            send(res, 200, {
                ok: true, id, pismo, pismoOk: pismo === 'отправлено',
                imgSaved: savedImgs.length, imgSkipped: images.length - savedImgs.length // [ПОСТАВКА 003]
            });
        } catch (e) {
            console.error('[zaprosChat.POST_QUESTION] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // POST /api/zapros-chat/answer  { id, otvet, otvetUser,
    //                                 images: [{ name, data }] }
    // Ответ технолога: сохраняется в chat_zapros_kp и обратным письмом
    // уходит по адресу отправителя вопроса (email_obratny).
    // [ПОСТАВКА 003] images — изображения ответа (dataURL, сжаты на
    // клиенте): сохраняются на диск + в БД, вкладываются в письмо.
    // Ответ может состоять ТОЛЬКО из изображений (текст не обязателен).
    // ========================================================================
    async POST_ANSWER(req, res) {
        try {
            const d = await parseBody(req);
            const otvet = String(d.otvet || '').trim();
            const otvetUser = String(d.otvetUser || '').trim();
            const images = Array.isArray(d.images) ? d.images : []; // [ПОСТАВКА 003]
            if (!d.id) return send(res, 400, { error: 'Не указан вопрос' });
            // [ПОСТАВКА 003] ответ может состоять только из изображений
            if (!otvet && !images.length) return send(res, 400, { error: 'Введите текст ответа или приложите изображение' });

            const row = await db.get(`
                SELECT c.*, z.n_zaprosa, z.data_form, z.ssylka_na_chertezh
                FROM chat_zapros_kp c
                JOIN zapros_kp z ON c.id_zaprosa_kp = z.id
                WHERE c.id = ?
            `, [d.id]);
            if (!row) return send(res, 400, { error: 'Вопрос не найден' });
            // [ПОСТАВКА 003] повторный ответ запрещён и когда текст уже есть,
            // и когда на вопрос уже отвечали изображениями
            if (String(row.otvet || '').trim() || (await chatHasAnswerImages(db, d.id))) {
                return send(res, 400, { error: 'На этот вопрос уже есть ответ' });
            }

            const now = sqlDateTime();
            await db.run(`
                UPDATE chat_zapros_kp SET otvet=?, data_otveta=?, otvet_user=? WHERE id=?
            `, [otvet, now, otvetUser, d.id]);

            // [ПОСТАВКА 003] Сохранить изображения ответа (диск + БД)
            const savedImgs = await saveChatImages(db, row, d.id, 'otvet', images);

            // Обратное письмо отправившему вопрос
            // [ПОСТАВКА 003] — изображения вкладываются в письмо
            const to = row.email_obratny || emailService.FROM_EMAIL;
            let pismo = 'не отправлялось';
            try {
                const built = buildAnswerEmail(row, otvet, otvetUser, now, savedImgs.length);
                await emailService.sendEmail({
                    to,
                    subject: built.subject,
                    body: built.body,
                    attachments: savedImgs.map(s => s.absPath)
                });
                pismo = 'отправлено';
            } catch (e) {
                pismo = 'ошибка: ' + e.message;
            }
            await db.run(`UPDATE chat_zapros_kp SET status_pisma_otvet=? WHERE id=?`, [pismo, d.id]);

            wsManager.notifyDataChange('chat_zapros_kp', 'update', d.id);

            send(res, 200, {
                ok: true, pismo, pismoOk: pismo === 'отправлено',
                imgSaved: savedImgs.length, imgSkipped: images.length - savedImgs.length // [ПОСТАВКА 003]
            });
        } catch (e) {
            console.error('[zaprosChat.POST_ANSWER] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // PUT /api/zapros-chat/question  { id, vopros, images: [{ name, data }] }
    // [T123] Редактирование вопроса — доступно, пока на него НЕТ ответа
    // (ни текста, ни ответа-изображений). Обновляется текст вопроса,
    // новые изображения добавляются к существующим. Технологу уходит
    // письмо с актуальным текстом вопроса; письмо не блокирует сохранение.
    // ========================================================================
    async PUT_QUESTION(req, res) {
        try {
            const d = await parseBody(req);
            const vopros = String(d.vopros || '').trim();
            const images = Array.isArray(d.images) ? d.images : [];
            if (!d.id) return send(res, 400, { error: 'Не указан вопрос' });
            if (!vopros && !images.length) return send(res, 400, { error: 'Введите текст вопроса или приложите изображение' });

            const row = await db.get(`
                SELECT c.*, z.n_zaprosa, z.data_form, z.ssylka_na_chertezh,
                       t.fio AS tehnolog_fio, t.email AS tehnolog_email
                FROM chat_zapros_kp c
                JOIN zapros_kp z ON c.id_zaprosa_kp = z.id
                LEFT JOIN tech t ON z.id_tehnologa = t.id
                WHERE c.id = ?
            `, [d.id]);
            if (!row) return send(res, 400, { error: 'Вопрос не найден' });
            if (String(row.otvet || '').trim() || (await chatHasAnswerImages(db, d.id))) {
                return send(res, 400, { error: 'На вопрос уже есть ответ — редактирование недоступно' });
            }

            await db.run(`UPDATE chat_zapros_kp SET vopros=? WHERE id=?`, [vopros, d.id]);

            // [ПОСТАВКА 003/T123] новые изображения добавляются к существующим
            const savedImgs = await saveChatImages(db, row, d.id, 'vopros', images);

            // Письмо технологу — с актуальным текстом вопроса
            const detali = await db.all(`
                SELECT DISTINCT p.id, o.nomer_chertezha,
                       o.naimenovanie AS osn_naimenovanie, p.plan_god_kolvo
                FROM kp
                LEFT JOIN plan p ON kp.id_plana = p.id
                LEFT JOIN osnastka o ON p.id_osnastka = o.id
                WHERE kp.id_zaprosa_kp = ?
                ORDER BY o.nomer_chertezha
            `, [row.id_zaprosa_kp]);

            let pismo = 'не отправлялось';
            if (!row.tehnolog_email) {
                pismo = 'ошибка: у технолога не указан email';
            } else {
                try {
                    const built = buildQuestionEmail(
                        row, detali || [], vopros, row.vopros_user,
                        row.data_voprosa, savedImgs.length);
                    built.subject = 'Вопрос обновлён по запросу КП № ' + row.n_zaprosa
                        + ' от ' + displayDate(row.data_form);
                    await emailService.sendEmail({
                        to: row.tehnolog_email,
                        subject: built.subject,
                        body: built.body,
                        attachments: savedImgs.map(s => s.absPath)
                    });
                    pismo = 'отправлено';
                } catch (e) {
                    pismo = 'ошибка: ' + e.message;
                }
            }
            await db.run(`UPDATE chat_zapros_kp SET status_pisma_vopros=? WHERE id=?`, [pismo, d.id]);

            wsManager.notifyDataChange('chat_zapros_kp', 'update', d.id);

            send(res, 200, {
                ok: true, pismo, pismoOk: pismo === 'отправлено',
                imgSaved: savedImgs.length, imgSkipped: images.length - savedImgs.length
            });
        } catch (e) {
            console.error('[zaprosChat.PUT_QUESTION] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // DELETE /api/zapros-chat/question?id=...
    // [T124] Удаление записи переписки ЦЕЛИКОМ: вопрос + ответ + все
    // прикреплённые изображения (обе стороны) — записи БД и файлы на диске.
    // Доступно независимо от наличия ответа.
    // ========================================================================
    async DELETE_QUESTION(req, res, url) {
        try {
            const id = url.searchParams.get('id');
            if (!id) return send(res, 400, { error: 'Не указан вопрос' });

            const row = await db.get('SELECT * FROM chat_zapros_kp WHERE id = ?', [id]);
            if (!row) return send(res, 400, { error: 'Вопрос не найден' });

            // Изображения вопроса и ответа: удалить файлы на диске и записи БД
            const imgs = await db.all(
                'SELECT ssylka FROM chat_zapros_kp_img WHERE id_chat = ?', [id]);
            const pubDir = path.join(__dirname, '..', '..', 'public');
            (imgs || []).forEach(im => {
                const rel = String(im.ssylka || '').replace(/^\/+/, '');
                if (rel) {
                    try { fs.unlinkSync(path.join(pubDir, rel)); } catch (_) { /* нет файла — не критично */ }
                }
            });
            await db.run('DELETE FROM chat_zapros_kp_img WHERE id_chat = ?', [id]);
            await db.run('DELETE FROM chat_zapros_kp WHERE id = ?', [id]);

            wsManager.notifyDataChange('chat_zapros_kp', 'delete', id);

            send(res, 200, { ok: true });
        } catch (e) {
            console.error('[zaprosChat.DELETE_QUESTION] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    }
});

// ============================================================
// [ПОСТАВКА 002] КОНСТРУКТОРЫ ПИСЕМ (аналог buildTehnologEmail
// в emailRoutes.js — тот же стиль текстовых писем)
// ============================================================

/**
 * Письмо ТЕХНОЛОГУ с вопросом: вся информация из верхнего блока чата
 * (№ зап. От., перечень деталей, ссылка от технолога) + текст вопроса.
 */
function buildQuestionEmail(zapros, detali, vopros, voprosUser, dataVoprosa, imgCount = 0) { // [ПОСТАВКА 003] imgCount
    const nomer = '№ ' + zapros.n_zaprosa + ' от ' + displayDate(zapros.data_form);
    const subject = 'Вопрос по запросу КП ' + nomer;

    const lines = [];
    lines.push('Вопрос по запросу КП ' + nomer);
    lines.push('');
    lines.push('Технолог: ' + (zapros.tehnolog_fio || '— не назначен —'));
    lines.push('Ссылка от технолога на черт. и 3D мод.: ' + (zapros.ssylka_na_chertezh || '—'));
    lines.push('');
    lines.push('Перечень деталей:');
    if (!detali.length) {
        lines.push('  (состав запроса пуст)');
    } else {
        detali.forEach((det, i) => {
            lines.push('  ' + (i + 1) + '. ' + (det.nomer_chertezha || '—') +
                ' — ' + (det.osn_naimenovanie || '—') +
                (det.plan_god_kolvo ? ' (кол-во: ' + det.plan_god_kolvo + ')' : ''));
        });
    }
    lines.push('');
    lines.push('Автор вопроса: ' + (voprosUser || '—'));
    lines.push('Дата вопроса: ' + displayDateTime(dataVoprosa));
    // [ПОСТАВКА 003] изображения вопроса — вложения письма
    lines.push('');
    if (imgCount > 0) {
        lines.push('К вопросу приложены изображения: ' + imgCount +
            ' (вложения этого письма; в переписке — на странице «Переписка с технологом (запросы КП)»).');
        lines.push('');
    }
    lines.push('Текст вопроса:');
    lines.push(vopros || '— текста нет: вопрос состоит из приложенных изображений —');
    lines.push('');
    lines.push('----------------------------------------');
    lines.push('Ответить можно на странице «Вопросы технологу — ответы» (чат по запросам КП):');
    lines.push('запрос появится в списке запросов с неотвеченными вопросами.');
    lines.push('Ответ сохранится в переписке и уйдёт обратным письмом отправителю вопроса.');

    return { subject, body: lines.join('\n') };
}

/**
 * Обратное письмо ОТПРАВИТЕЛЮ вопроса: его вопрос + ответ технолога.
 */
function buildAnswerEmail(row, otvet, otvetUser, dataOtveta, imgCount = 0) { // [ПОСТАВКА 003] imgCount
    const nomer = '№ ' + row.n_zaprosa + ' от ' + displayDate(row.data_form);
    const subject = 'Ответ по запросу КП ' + nomer;

    const lines = [];
    lines.push('На ваш вопрос по запросу КП ' + nomer + ' получен ответ.');
    lines.push('');
    lines.push('Ссылка от технолога на черт. и 3D мод.: ' + (row.ssylka_na_chertezh || '—'));
    lines.push('');
    lines.push('Ваш вопрос (' + displayDateTime(row.data_voprosa) + '):');
    lines.push(String(row.vopros || ''));
    lines.push('');
    lines.push('Ответ (' + displayDateTime(dataOtveta) + ')' +
        (otvetUser ? ' — ' + otvetUser : '') + ':');
    // [ПОСТАВКА 003] изображения ответа — вложения письма
    if (imgCount > 0) {
        lines.push('К ответу приложены изображения: ' + imgCount + ' (вложения этого письма).');
        lines.push('');
    }
    lines.push(otvet || '— текста нет: ответ состоит из приложенных изображений —');
    lines.push('');
    lines.push('----------------------------------------');
    lines.push('Полная переписка по запросу — на странице «Переписка с технологом (запросы КП)».');

    return { subject, body: lines.join('\n') };
}
