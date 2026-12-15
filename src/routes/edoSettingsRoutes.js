// ============================================================
// ✅ T52: НАСТРОЙКИ ЭДО — чтение/сохранение config/edo.json
// и проверка соединения с порталом.
// ✅ T52-B: подписанты (sz_transport/sz_sb/sz_soglasovanie) — если в
// config/edo.json они лежат на ВЕРХНЕМ уровне (без обёртки "podpisant",
// так бывает после правки файла руками) — при чтении они подхватываются
// в podpisant.* (см. loadEdoConfig), а при сохранении со страницы файл
// очищается от таких дублей: значения переносятся в правильный блок.
//
// Страница «Настройки ЭДО» (public/pages/edo-nastroyki.html,
// кнопка в главном меню — только для админа) редактирует ВСЕ
// поля файла настроек:
//   - подключение: url, docs_url, username, password,
//     reject_unauthorized;
//   - шаблоны СЗ: shablon.sz_transport / sz_sb / sz_soglasovanie / sz_propusk;
//   - подписывающие: podpisant.* (PODP, PODP_KOD, O_OTV_ISP);
//   - темы СЗ (krat_sod): tema.* с подстановками
//     {дата}/{отправитель}/{получатель} (транспорт, СБ) и
//     {номер}/{дата}/{фирмы} (согласование);
//   - ✅ T55: тип присвоения номера СЗ в СБ об отгрузке — sz_nomer.sz_sb:
//     'otlozh' (отложенное, rd=2/ch_otl=2 — дефолт) | 'avto' (автосоздание,
//     rd=1/ch_otl=1);
//   - ✅ [ПОСТАВКА 195]: параметры СЗ о пропуске лег. транспорта (строка
//     «СЗ о пропуске лег. трансп:» блока «СЗ по транспорту» редактора
//     транспортных операций) — по аналогии с СЗ в СБ об отгрузке:
//     shablon.sz_propusk (шаблон ЭДО), podpisant.sz_propusk (подписант),
//     tema.sz_propusk (тема с подстановками {дата}/{отправитель}/
//     {получатель}), sz_nomer.sz_propusk ('otlozh' | 'avto'). До этой
//     поставки маршрут создания СЗ о пропуске уже читал эти ключи из
//     config/edo.json, но страница их не показывала и не сохраняла.
//
// ВАЖНО: файл настроек читается при КАЖДОМ создании СЗ
// (edo.loadEdoConfig), поэтому сохранение применяется
// БЕЗ перезапуска сервера.
//
// Семантика пустых полей в блоках shablon/podpisant/tema:
// пустое значение НЕ сохраняется в файл — действует встроенный
// дефолт loadEdoConfig (как до правки).
//
// ✅ [ПОСТАВКА 060]: (1) чтение файла толерантно к BOM/UTF-16 (файл правят
// руками в Блокноте Windows — раньше BOM молча ронял JSON.parse, и создание
// СЗ шло с устаревшими дефолтами: портал отвечал «шаблон не найден»);
// (2) сохранение блоков shablon/podpisant/tema/sz_nomer — КЛЮЧ-В-КЛЮЧ
// поверх существующего файла: клиент, не знающий ключ (старый кеш страницы
// без sz_hr), больше не затирает настройки; ключ, присланный пустым,
// по-прежнему удаляется (= встроенный дефолт); (3) после сохранения в лог
// пишутся реально действующие идентификаторы шаблонов.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { parseBody, send } = require('../utils');
const edo = require('./helpers/edoPortal');

// Путь к config/edo.json — тот же файл, что читает loadEdoConfig
// (helpers/edoPortal.js: path.join(__dirname, '..','..','..','config','edo.json'))
function edoConfigPath() {
    return path.join(__dirname, '..', '..', 'config', 'edo.json');
}

// Приводим значения формы к строгой структуре файла настроек.
// Строки — String(); флаг — !!; в блоках shablon/podpisant/tema
// пустые строки УДАЛЯЮТСЯ (действует дефолт loadEdoConfig).
// ✅ [ПОСТАВКА 060]: СЛИЯНИЕ КЛЮЧ-В-КЛЮЧ ПОВЕРХ СУЩЕСТВУЮЩЕГО ФАЙЛА
// (второй параметр — прочитанный старый файл). Раньше блок из формы
// ЗАМЕНЯЛ блок файла ЦЕЛИКОМ: клиент, который не знает ключ (старый
// кеш браузера без sz_hr / правка файла руками), ЗАТИРАЛ настройки,
// о которых не знал — создание СЗ шло с чужими дефолтами. Теперь:
//   - ключ есть в форме и НЕ пуст -> значение формы;
//   - ключ есть в форме и пустой -> УДАЛИТЬ (пустое поле = встроенный
//     дефолт — прежняя семантика страницы);
//   - ключа в форме НЕТ -> ОСТАВИТЬ файловое значение.
// Не-строковые значения формы (числа) приводятся к строке.
function normalizeConfig(d, existing) {
    d = d && typeof d === 'object' ? d : {};
    existing = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
    // ✅ T52-B: легаси-блоки подписантов на верхнем уровне тела запроса
    // (если вдруг пришли) складываем в podpisant — правильный блок сильнее
    // ✅ [ПОСТАВКА 056]: podpShape учитывает D_ISPOLN_KOD (у sz_hr это
    // основной настраиваемый код), список ключей — sz_transport/sz_sb/
    // sz_soglasovanie/sz_hr/sz_propusk ([ПОСТАВКА 195])
    const podpShape = (o) => o && typeof o === 'object' && !Array.isArray(o) &&
        (o.PODP !== undefined || o.PODP_KOD !== undefined || o.O_OTV_ISP !== undefined ||
         o.D_ISPOLN_KOD !== undefined);
    if (!d.podpisant || typeof d.podpisant !== 'object' || Array.isArray(d.podpisant)) d.podpisant = {};
    for (const k of ['sz_transport', 'sz_sb', 'sz_soglasovanie', 'sz_hr', 'sz_propusk']) {
        if (podpShape(d[k]) && !podpShape(d.podpisant[k])) d.podpisant[k] = d[k];
    }
    const str = (v) => String(v == null ? '' : v).trim();
    // ✅ [ПОСТАВКА 060]: строковое значение из формы с признаком «прислан»
    const formVal = (v) => (v === undefined ? { present: false, value: '' }
        : { present: true, value: String(v == null ? '' : v).trim() });
    const podp = (k) => {
        const base = (existing.podpisant && existing.podpisant[k] &&
            typeof existing.podpisant[k] === 'object' && !Array.isArray(existing.podpisant[k]))
            ? Object.assign({}, existing.podpisant[k]) : {};
        const src = d.podpisant && typeof d.podpisant === 'object' ? d.podpisant[k] : undefined;
        // ✅ [ПОСТАВКА 060]: ключ прислан формой (даже пустой/null) — правим
        // поля; ключа нет (старый/частичный клиент) — сохраняем файловые
        if (src !== undefined && (src === null || typeof src !== 'object' || Array.isArray(src))) {
            // форма прислала мусор вместо объекта — считаем «очистить поля»
            for (const f of ['PODP', 'PODP_KOD', 'O_OTV_ISP', 'D_ISPOLN_KOD']) delete base[f];
        } else if (src && typeof src === 'object') {
            for (const f of ['PODP', 'PODP_KOD', 'O_OTV_ISP', 'D_ISPOLN_KOD']) {
                const v = formVal(src[f]);
                if (v.present && v.value !== '') base[f] = v.value;
                else if (v.present) delete base[f];
            }
        }
        return Object.keys(base).length ? base : undefined;
    };
    // ✅ [ПОСТАВКА 060]: блок строковых значений — слияние ключ-в-ключ
    const block = (name) => {
        const base = (existing[name] && typeof existing[name] === 'object' &&
            !Array.isArray(existing[name])) ? Object.assign({}, existing[name]) : {};
        const src = d[name] && typeof d[name] === 'object' && !Array.isArray(d[name]) ? d[name] : null;
        if (src) {
            for (const key of Object.keys(src)) {
                const v = formVal(src[key]);
                if (v.present && v.value !== '') base[key] = v.value;
                else if (v.present) delete base[key];
            }
        }
        return Object.keys(base).length ? base : undefined;
    };
    // ✅ [ПОСТАВКА 061]: ПУСТОЕ значение формы = ОСТАВИТЬ файловое (url/
    // docs_url/username/password). Причина: автозаполнение браузера
    // подставляло в поле пароля сохранённый в браузере пароль — тот незаметно
    // уезжал в файл кнопкой «Сохранить», портал начинал отвечать
    // «HTTP Status 401» и создание ВСЕХ СЗ ломалось. Теперь поле пароля на
    // странице всегда пустое, а пустые значения формы НЕ затирают файл.
    const keepOr = (formV, fileV) => {
        const v = str(formV);
        if (v !== '') return v;
        return str(fileV);
    };
    const out = {
        url: keepOr(d.url, existing.url),
        docs_url: keepOr(d.docs_url, existing.docs_url),
        username: keepOr(d.username, existing.username),
        // пароль — значение формы БЕЗ trim (пробелы могут быть значимыми);
        // пустое поле формы = оставить файловый пароль
        password: (d.password == null || String(d.password) === '')
            ? String(existing.password == null ? '' : existing.password)
            : String(d.password),
        reject_unauthorized: !!d.reject_unauthorized
    };
    const sh = block('shablon');   if (sh) out.shablon = sh;
    // ✅ [ПОСТАВКА 056]: подписант sz_hr (PODP_KOD/D_ISPOLN_KOD; PODP и
    // O_OTV_ISP у СЗ на отв. хранение берутся со страницы шаблона — в
    // настройках пустые поля удаляются и остаётся дефолт)
    // ✅ [ПОСТАВКА 195]: подписант sz_propusk — СЗ о пропуске лег. трансп.
    const pd = { sz_transport: podp('sz_transport'), sz_sb: podp('sz_sb'), sz_soglasovanie: podp('sz_soglasovanie'), sz_hr: podp('sz_hr'), sz_propusk: podp('sz_propusk') };
    const pdOut = {};
    for (const k of Object.keys(pd)) if (pd[k]) pdOut[k] = pd[k];
    if (Object.keys(pdOut).length) out.podpisant = pdOut;
    const tm = block('tema');      if (tm) out.tema = tm;
    // ✅ T55: блок sz_nomer — тип присвоения номера СЗ в СБ ('avto'|'otlozh').
    // Пустое/неверное значение НЕ пишется в файл — действует дефолт
    // loadEdoConfig ('otlozh' — отложенное присвоение номера).
    // ✅ [ПОСТАВКА 056]: sz_hr — СЗ на передачу на ответственное хранение
    // (дефолт loadEdoConfig — 'avto', как у СЗ на транспорт).
    // ✅ [ПОСТАВКА 195]: sz_propusk — СЗ о пропуске лег. транспорта
    // (дефолт loadEdoConfig — 'otlozh', как у СЗ в СБ об отгрузке).
    // ✅ [ПОСТАВКА 060]: ключ-в-ключ поверх файла (нет в форме — сохраняем).
    const snSrc = d.sz_nomer && typeof d.sz_nomer === 'object' && !Array.isArray(d.sz_nomer) ? d.sz_nomer : null;
    const snBase = (existing.sz_nomer && typeof existing.sz_nomer === 'object' &&
        !Array.isArray(existing.sz_nomer)) ? Object.assign({}, existing.sz_nomer) : {};
    if (snSrc) {
        for (const k of ['sz_sb', 'sz_hr', 'sz_propusk']) {
            const v = formVal(snSrc[k]);
            if (v.present && (v.value === 'avto' || v.value === 'otlozh')) snBase[k] = v.value;
            else if (v.present) delete snBase[k];
        }
    }
    if (Object.keys(snBase).length) out.sz_nomer = snBase;
    return out;
}

// Читаем исходный файл (для сохранения ключей, которые страница
// не редактирует — если пользователь добавлял их вручную).
// ✅ [ПОСТАВКА 060]: чтение толерантно к BOM/UTF-16 (файл правят руками
// в Блокноте Windows) — как loadEdoConfig (helpers/edoPortal.js)
function readExistingConfig() {
    try {
        const p = edoConfigPath();
        if (fs.existsSync(p)) {
            let buf = fs.readFileSync(p);
            let text;
            if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) text = buf.toString('utf16le').slice(1);
            else if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
                const be = Buffer.from(buf);
                be.swap16();
                text = be.toString('utf16le').slice(1);
            } else {
                text = buf.toString('utf8');
                if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1); // UTF-8 BOM
            }
            const parsed = JSON.parse(text);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        }
    } catch (e) { /* битый/нечитаемый файл — перезапишем чистым */ }
    return {};
}

module.exports = (db, wsManager) => ({

    // ====================================================================
    // GET /api/edo-settings — эффективные настройки (файл + дефолты
    // loadEdoConfig): страница заполняет поля тем, что реально действует
    // ====================================================================
    async GET_SETTINGS(req, res) {
        try {
            const cfg = edo.loadEdoConfig();
            send(res, 200, { ok: true, config: cfg });
        } catch (e) {
            console.error('[edoSettings.GET_SETTINGS] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // POST /api/edo-settings — сохранить настройки в config/edo.json.
    // Тело — объект со всеми полями формы. После записи файл
    // перечитывается (гарантия валидного JSON) и возвращается
    // эффективный конфиг.
    // ====================================================================
    async POST_SETTINGS(req, res) {
        try {
            const d = await parseBody(req);
            // ✅ [ПОСТАВКА 060]: старый файл нужен ДО записи — слияние блоков
            // ключ-в-ключ (normalizeConfig не теряет ключи, которых нет в форме)
            const existing = readExistingConfig();
            const cfg = normalizeConfig(d, existing);

            // --- валидация ключевых полей ---
            if (!cfg.url) {
                return send(res, 400, { error: 'URL портала не задан' });
            }
            if (!/^https?:\/\//i.test(cfg.url)) {
                return send(res, 400, { error: 'URL портала должен начинаться с http:// или https://' });
            }
            if (cfg.docs_url && !/^https?:\/\//i.test(cfg.docs_url)) {
                return send(res, 400, { error: 'URL перехода к документу должен начинаться с http:// или https://' });
            }

            // --- сохраняем: cfg уже содержит блоки shablon/podpisant/tema/
            //     sz_nomer, слитые ключ-в-ключ поверх existing (✅ 060) —
            //     ключи, которых нет в форме, не теряются; поверх кладутся
            //     только верхнеуровневые поля подключения ---
            const merged = Object.assign({}, existing, cfg);
            // ✅ T52-B: перенос легаси-блоков подписантов завершён — дубли
            // на верхнем уровне файла из записи УБИРАЕМ: их значения уже
            // учтены в podpisant.* (см. loadEdoConfig) либо заменены
            // дефолтом (пустое поле формы = дефолт). Верхнеуровневые блоки
            // sz_* без полей подписанта (не podpShape) не трогаем.
            const isPodp = (o) => o && typeof o === 'object' && !Array.isArray(o) &&
                (o.PODP !== undefined || o.PODP_KOD !== undefined || o.O_OTV_ISP !== undefined ||
                 o.D_ISPOLN_KOD !== undefined);
            for (const k of ['sz_transport', 'sz_sb', 'sz_soglasovanie', 'sz_hr', 'sz_propusk']) {
                if (isPodp(merged[k])) delete merged[k];
            }
            const p = edoConfigPath();
            fs.mkdirSync(path.dirname(p), { recursive: true });
            fs.writeFileSync(p, JSON.stringify(merged, null, 2) + '\n', 'utf8');

            // --- контроль: записанный файл обязан читаться обратно ---
            try {
                JSON.parse(fs.readFileSync(p, 'utf8'));
            } catch (e) {
                throw new Error('Записанный файл настроек не читается: ' + e.message);
            }

            console.log('[T52] config/edo.json сохранён со страницы «Настройки ЭДО»');
            // ✅ [ПОСТАВКА 061]: в лог — менялся ли пароль (диагностика 401:
            // «после сохранения всё сломалось» = в файл уехал чужой пароль)
            const pwdKept = (d.password == null || String(d.password) === '');
            console.log('[T52] пароль ' + (pwdKept
                ? 'НЕ менялся (пустое поле формы = оставить сохранённый)'
                : 'ИЗМЕНЁН со страницы (введён вручную)'));
            // ✅ [ПОСТАВКА 060]: в лог — РЕАЛЬНО действующие идентификаторы
            // шаблонов (диагностика «нет идентификаторов шаблонов» на портале)
            const eff = edo.loadEdoConfig();
            const sh = (eff && eff.shablon) || {};
            console.log('[T52] действующие шаблоны: sz_transport=' + (sh.sz_transport || '(пусто)') +
                ', sz_sb=' + (sh.sz_sb || '(пусто)') +
                ', sz_soglasovanie=' + (sh.sz_soglasovanie || '(пусто)') +
                ', sz_hr=' + (sh.sz_hr || '(пусто)') +
                // ✅ [ПОСТАВКА 195]: шаблон СЗ о пропуске лег. транспорта
                ', sz_propusk=' + (sh.sz_propusk || '(пусто)'));
            send(res, 200, { ok: true, config: eff });
        } catch (e) {
            console.error('[edoSettings.POST_SETTINGS] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ====================================================================
    // POST /api/edo-settings/test — проверка соединения с порталом.
    // Тело (необязательно) — значения ИЗ ФОРМЫ (можно проверить
    // несохранённые url/логин/пароль); пустое тело — сохранённые.
    // GET <url> с Basic-аутентификацией; ЛЮБОЙ ответ портала = связь есть;
    // ошибка DNS/сокета/таймаут = связи нет. Возвращаем HTTP-статус.
    // ====================================================================
    async TEST_CONNECTION(req, res) {
        try {
            const d = await parseBody(req);          // {} — если тестируем сохранённые
            const useForm = d && typeof d === 'object' && (d.url || d.username);
            // ✅ [ПОСТАВКА 061]: страница больше не предзаполняет поле пароля —
            // при проверке соединения с пустым паролем в форме берём
            // СОХРАНЁННЫЙ (файл/дефолты): иначе кнопка «Проверить соединение»
            // всегда отвечала бы «Не заданы логин/пароль»
            const cfg = useForm
                ? normalizeConfig(d, readExistingConfig())
                : edo.loadEdoConfig();
            if (!cfg.url || !/^https?:\/\//i.test(cfg.url)) {
                return send(res, 400, { error: 'URL портала не задан или неверен' });
            }
            if (!cfg.username || !cfg.password) {
                return send(res, 400, { error: 'Не заданы логин/пароль портала (config/edo.json: username, password)' });
            }

            const base = cfg.url.replace(/\/+$/, '');
            const status = await probePortal(base, cfg.username, cfg.password, cfg.reject_unauthorized);
            send(res, 200, { ok: true, status: status });
        } catch (e) {
            // сеть/DNS/таймаут — соединения нет, но это НЕ падение сервера
            send(res, 200, { ok: false, error: e.message });
        }
    }
});

// Короткий GET-проба портала: резолвим HTTP-статусом, отклоняем ошибками
// сети. Таймаут 8 секунд.
// ✅ [ПОСТАВКА 061]: портал при НЕВЕРНЫХ учётных данных отвечает HTTP 200
// с JSON «{"oper":"ERR","message":"HTTP Status 401"}» в теле (реальный
// инцидент заказчика: сохранение с чужим паролем -> все СЗ падали с
// «В ответе портала нет d_kod=: …401…»). Теперь тело читается и такой
// ответ определяется как 401 — автопроверка после сохранения ловит
// неверный логин/пароль немедленно.
function probePortal(urlBase, username, password, rejectUnauthorized) {
    return new Promise((resolve, reject) => {
        let u;
        try { u = new URL(urlBase + '/'); } catch (e) { return reject(new Error('Неверный URL: ' + urlBase)); }
        const mod = u.protocol === 'https:' ? https : http;
        const req = mod.request({
            hostname: u.hostname,
            port: u.port || (u.protocol === 'https:' ? 443 : 80),
            path: u.pathname,
            method: 'GET',
            timeout: 8000,
            rejectUnauthorized: rejectUnauthorized !== undefined ? !!rejectUnauthorized : false,
            headers: {
                'Authorization': 'Basic ' + Buffer.from(username + ':' + password, 'utf8').toString('base64')
            }
        }, (resp) => {
            const chunks = [];
            resp.on('data', (c) => { if (chunks.length < 32) chunks.push(c); }); // первые байты достаточно
            resp.on('end', () => {
                const head = Buffer.concat(chunks).toString('utf8');
                if (/HTTP\s*Status\s*401/i.test(head) || /"oper"\s*:\s*"ERR"/i.test(head)) {
                    return resolve(401);        // портал: неверные учётные данные
                }
                resolve(resp.statusCode || 0);
            });
            resp.on('error', () => resolve(resp.statusCode || 0));
        });
        req.on('timeout', () => req.destroy(new Error('Таймаут соединения с порталом (8 с)')));
        req.on('error', (e) => reject(new Error('Не удалось подключиться: ' + e.message)));
        req.end();
    });
}
