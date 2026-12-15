// ============================================================
// src/routes/operCategoriesRoutes.js
// API: СПРАВОЧНИК КАТЕГОРИЙ И ОПЕРАЦИЙ МАРШРУТА ✅ [ПОСТАВКА 221]
// Двухуровневый справочник «Редактора маршрутов движения детали»:
//   oper_categories (категории) → oper_names (операции категории).
// Селекты «Категория» / «Наименование операции» редактора маршрутов
// строятся из этих таблиц — списки редактируются пользователем на
// странице «Категории и операции» (Справочники), а не из кода.
// Операции маршрута (operatsii_marshruta.naim_oper) ссылаются на
// справочник ПО НАИМЕНОВАНИЮ (строкой) — переименование/удаление
// записи справочника не ломает существующие маршруты.
// ============================================================
const { parseBody, send, generateId } = require('../utils');

// Нормализация наименования для проверки дубликатов (регистр/пробелы)
const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

module.exports = (db, wsManager) => ({

    // ========================================================================
    // GET_CATEGORIES — список категорий (GET /api/oper_categories)
    // ========================================================================
    async GET_CATEGORIES(req, res) {
        try {
            const rows = await db.all(`
                SELECT id_kategorii, naimenovanie, sort
                FROM oper_categories
                ORDER BY sort, naimenovanie
            `);
            send(res, 200, rows);
        } catch (e) {
            console.error('[operCategoriesRoutes.GET_CATEGORIES] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // GET_NAMES — операции справочника (GET /api/oper_names)
    // фильтр по категории: ?id_kategorii=OPK_001 (мастер-детейл страницы)
    // ========================================================================
    async GET_NAMES(req, res, url) {
        try {
            const idKat = url.searchParams.get('id_kategorii');
            const rows = idKat
                ? await db.all(`
                    SELECT id_oper_n, id_kategorii, naimenovanie, sort
                    FROM oper_names
                    WHERE id_kategorii = ?
                    ORDER BY sort, naimenovanie
                `, [idKat])
                : await db.all(`
                    SELECT id_oper_n, id_kategorii, naimenovanie, sort
                    FROM oper_names
                    ORDER BY sort, naimenovanie
                `);
            send(res, 200, rows);
        } catch (e) {
            console.error('[operCategoriesRoutes.GET_NAMES] Error:', e.message);
            send(res, 500, { error: e.message });
        }
    },

    // ========================================================================
    // POST_CATEGORY — создание категории (POST /api/oper_categories)
    // ========================================================================
    async POST_CATEGORY(req, res) {
        const d = await parseBody(req);
        if (!d.naimenovanie || !String(d.naimenovanie).trim()) {
            return send(res, 400, { error: 'Заполните наименование категории' });
        }
        try {
            // Дубликат проверяем в JS: встроенный LOWER() SQLite приводит
            // к нижнему регистру только ASCII, кириллица не сравнивается
            const cats = await db.all('SELECT id_kategorii, naimenovanie FROM oper_categories');
            const dup = cats.find(c => norm(c.naimenovanie) === norm(d.naimenovanie));
            if (dup) {
                return send(res, 400, { error: `Категория «${d.naimenovanie}» уже существует` });
            }
            // Порядок не задан — в конец списка
            let sort = parseInt(d.sort, 10);
            if (!Number.isFinite(sort)) {
                const maxRow = await db.get('SELECT COALESCE(MAX(sort), 0) as m FROM oper_categories');
                sort = (maxRow?.m || 0) + 1;
            }
            const id = generateId('OPK');
            await db.run(
                'INSERT INTO oper_categories (id_kategorii, naimenovanie, sort) VALUES (?, ?, ?)',
                [id, String(d.naimenovanie).trim(), sort]);
            wsManager.notifyDataChange('oper_categories', 'add', id);
            send(res, 201, { id });
        } catch (e) {
            console.error('[operCategoriesRoutes.POST_CATEGORY] Error:', e.message);
            send(res, 400, { error: e.message });
        }
    },

    // ========================================================================
    // PUT_CATEGORY — переименование/порядок категории (PUT /api/oper_categories/:id)
    // ========================================================================
    async PUT_CATEGORY(req, res, url) {
        const id = decodeURIComponent(url.pathname.split('/')[3]);
        if (!id) return send(res, 400, { error: 'ID категории не указан' });
        const d = await parseBody(req);
        if (!d.naimenovanie || !String(d.naimenovanie).trim()) {
            return send(res, 400, { error: 'Заполните наименование категории' });
        }
        try {
            const row = await db.get('SELECT id_kategorii FROM oper_categories WHERE id_kategorii = ?', [id]);
            if (!row) return send(res, 404, { error: 'Категория не найдена' });
            // Дубликат в JS (LOWER() SQLite не обрабатывает кириллицу)
            const cats = await db.all('SELECT id_kategorii, naimenovanie FROM oper_categories');
            const dup = cats.find(c => c.id_kategorii !== id
                && norm(c.naimenovanie) === norm(d.naimenovanie));
            if (dup) {
                return send(res, 400, { error: `Категория «${d.naimenovanie}» уже существует` });
            }
            const sort = Number.isFinite(parseInt(d.sort, 10)) ? parseInt(d.sort, 10) : 0;
            await db.run(
                'UPDATE oper_categories SET naimenovanie = ?, sort = ? WHERE id_kategorii = ?',
                [String(d.naimenovanie).trim(), sort, id]);
            wsManager.notifyDataChange('oper_categories', 'update', id);
            send(res, 200, { id });
        } catch (e) {
            console.error('[operCategoriesRoutes.PUT_CATEGORY] Error:', e.message);
            send(res, 400, { error: e.message });
        }
    },

    // ========================================================================
    // DELETE_CATEGORY — удаление категории (DELETE /api/oper_categories/:id)
    // Операции категории удаляются вместе с ней (FK ON DELETE CASCADE;
    // удаляем явно — PRAGMA foreign_keys в sqlite3 по умолчанию выключена).
    // Существующие маршруты не ломаются: операция хранится наименованием.
    // ========================================================================
    async DELETE_CATEGORY(req, res, url) {
        const id = decodeURIComponent(url.pathname.split('/')[3]);
        if (!id) return send(res, 400, { error: 'ID категории не указан' });
        try {
            const row = await db.get('SELECT naimenovanie FROM oper_categories WHERE id_kategorii = ?', [id]);
            if (!row) return send(res, 404, { error: 'Категория не найдена' });
            await db.run('DELETE FROM oper_names WHERE id_kategorii = ?', [id]);
            await db.run('DELETE FROM oper_categories WHERE id_kategorii = ?', [id]);
            wsManager.notifyDataChange('oper_categories', 'delete', id);
            wsManager.notifyDataChange('oper_names', 'delete', id);
            send(res, 200, { id });
        } catch (e) {
            console.error('[operCategoriesRoutes.DELETE_CATEGORY] Error:', e.message);
            send(res, 400, { error: e.message });
        }
    },

    // ========================================================================
    // POST_NAME — операция в категории (POST /api/oper_names)
    // ========================================================================
    async POST_NAME(req, res) {
        const d = await parseBody(req);
        if (!d.id_kategorii) {
            return send(res, 400, { error: 'Не указана категория операции' });
        }
        if (!d.naimenovanie || !String(d.naimenovanie).trim()) {
            return send(res, 400, { error: 'Заполните наименование операции' });
        }
        try {
            const cat = await db.get('SELECT id_kategorii FROM oper_categories WHERE id_kategorii = ?', [d.id_kategorii]);
            if (!cat) return send(res, 404, { error: 'Категория не найдена' });
            // Дубликат в JS (LOWER() SQLite не обрабатывает кириллицу)
            const names = await db.all(
                'SELECT id_oper_n, naimenovanie FROM oper_names WHERE id_kategorii = ?',
                [d.id_kategorii]);
            const dup = names.find(n => norm(n.naimenovanie) === norm(d.naimenovanie));
            if (dup) {
                return send(res, 400, { error: `Операция «${d.naimenovanie}» уже есть в этой категории` });
            }
            let sort = parseInt(d.sort, 10);
            if (!Number.isFinite(sort)) {
                const maxRow = await db.get(
                    'SELECT COALESCE(MAX(sort), 0) as m FROM oper_names WHERE id_kategorii = ?',
                    [d.id_kategorii]);
                sort = (maxRow?.m || 0) + 1;
            }
            const id = generateId('OPN');
            await db.run(
                'INSERT INTO oper_names (id_oper_n, id_kategorii, naimenovanie, sort) VALUES (?, ?, ?, ?)',
                [id, d.id_kategorii, String(d.naimenovanie).trim(), sort]);
            wsManager.notifyDataChange('oper_names', 'add', id);
            send(res, 201, { id });
        } catch (e) {
            console.error('[operCategoriesRoutes.POST_NAME] Error:', e.message);
            send(res, 400, { error: e.message });
        }
    },

    // ========================================================================
    // PUT_NAME — переименование/порядок операции (PUT /api/oper_names/:id)
    // ========================================================================
    async PUT_NAME(req, res, url) {
        const id = decodeURIComponent(url.pathname.split('/')[3]);
        if (!id) return send(res, 400, { error: 'ID операции не указан' });
        const d = await parseBody(req);
        if (!d.naimenovanie || !String(d.naimenovanie).trim()) {
            return send(res, 400, { error: 'Заполните наименование операции' });
        }
        try {
            const row = await db.get('SELECT id_kategorii FROM oper_names WHERE id_oper_n = ?', [id]);
            if (!row) return send(res, 404, { error: 'Операция не найдена' });
            // Дубликат в JS (LOWER() SQLite не обрабатывает кириллицу)
            const names = await db.all(
                'SELECT id_oper_n, naimenovanie FROM oper_names WHERE id_kategorii = ?',
                [row.id_kategorii]);
            const dup = names.find(n => n.id_oper_n !== id
                && norm(n.naimenovanie) === norm(d.naimenovanie));
            if (dup) {
                return send(res, 400, { error: `Операция «${d.naimenovanie}» уже есть в этой категории` });
            }
            const sort = Number.isFinite(parseInt(d.sort, 10)) ? parseInt(d.sort, 10) : 0;
            await db.run(
                'UPDATE oper_names SET naimenovanie = ?, sort = ? WHERE id_oper_n = ?',
                [String(d.naimenovanie).trim(), sort, id]);
            wsManager.notifyDataChange('oper_names', 'update', id);
            send(res, 200, { id });
        } catch (e) {
            console.error('[operCategoriesRoutes.PUT_NAME] Error:', e.message);
            send(res, 400, { error: e.message });
        }
    },

    // ========================================================================
    // DELETE_NAME — удаление операции (DELETE /api/oper_names/:id)
    // Существующие маршруты не ломаются: operatsii_marshruta.naim_oper
    // хранит наименование строкой, без FK на справочник.
    // ========================================================================
    async DELETE_NAME(req, res, url) {
        const id = decodeURIComponent(url.pathname.split('/')[3]);
        if (!id) return send(res, 400, { error: 'ID операции не указан' });
        try {
            const row = await db.get('SELECT id_oper_n FROM oper_names WHERE id_oper_n = ?', [id]);
            if (!row) return send(res, 404, { error: 'Операция не найдена' });
            await db.run('DELETE FROM oper_names WHERE id_oper_n = ?', [id]);
            wsManager.notifyDataChange('oper_names', 'delete', id);
            send(res, 200, { id });
        } catch (e) {
            console.error('[operCategoriesRoutes.DELETE_NAME] Error:', e.message);
            send(res, 400, { error: e.message });
        }
    }
});
