// ============================================================
// public/js/configs/operNames.config.js ✅ [ПОСТАВКА 221]
// КОНФИГ: Операции категории — дочерняя сущность справочника
// «Категории и операции» (фильтруется по мастеру oper_categories
// через fkField id_kategorii, вкладка «Операции»)
// ============================================================
export default {
    // === Метаданные ===
    entity: 'oper_names',               // имя таблицы БД для WS / batchManager
    parentEntity: 'oper_categories',    // мастер: операции видны только выбранной категории
    fkField: 'id_kategorii',            // связь с мастером
    apiUrl: '/api/oper_names',          // базовый URL API
    idKey: 'id_oper_n',                 // первичный ключ (генерирует сервер)
    tableTitle: 'Операция',             // заголовок формы по умолчанию
    tabId: 'tabOper',                   // вкладка детейла (блокируется без мастера)
    tableContainerId: 'operTable',
    formTitleId: 'operFormTitle',
    titleId: 'operTitle',               // «Операции: <категория>»
    wsSync: true,
    buttons: { add: 'btnOperAdd', save: 'btnOperSave', del: 'btnOperDel' },

    // === Единое определение полей ===
    fields: [
        {
            key: 'naimenovanie',
            label: 'Наименование операции',
            domId: 'oNaimenovanie',
            type: 'text',
            required: true,
            table: true,
            tableWidth: 420,
        },
        {
            key: 'sort',
            label: 'Порядок',
            domId: 'oSort',
            type: 'number',
            table: true,
            tableWidth: 120,
        },
    ],
};
