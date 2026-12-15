// ============================================================
// public/js/configs/operCategories.config.js ✅ [ПОСТАВКА 221]
// КОНФИГ: Категории операций маршрута — мастер справочника
// «Категории и операции» (MasterDetailModule, дочерняя сущность —
// oper_names.config.js)
// ============================================================
export default {
    // === Метаданные ===
    entity: 'oper_categories',          // имя таблицы БД для WS / batchManager
    apiUrl: '/api/oper_categories',     // базовый URL API
    idKey: 'id_kategorii',              // первичный ключ (генерирует сервер)
    tableTitle: 'Категория',            // заголовок формы по умолчанию
    tabId: 'tabKat',                    // вкладка мастера
    tableContainerId: 'katTable',
    formTitleId: 'katFormTitle',
    wsSync: true,                       // авто-подписка на WS-уведомления
    buttons: { add: 'btnKatAdd', save: 'btnKatSave', del: 'btnKatDel' },

    // === Единое определение полей ===
    fields: [
        {
            key: 'naimenovanie',
            label: 'Наименование категории',
            domId: 'kNaimenovanie',
            type: 'text',
            required: true,
            table: true,
            tableWidth: 420,
        },
        {
            key: 'sort',
            label: 'Порядок',
            domId: 'kSort',
            type: 'number',
            table: true,
            tableWidth: 120,
        },
    ],
};
