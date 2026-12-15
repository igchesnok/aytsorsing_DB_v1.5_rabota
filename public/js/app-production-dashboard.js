// ============================================================
// [ПОСТАВКА 004] public/js/app-production-dashboard.js
// ТОЧКА ВХОДА: СТРАНИЦА «ДАШБОРД ПРОИЗВОДСТВА»
// (производная страницы «График изготовления»)
// ============================================================
import { auth } from './common/auth.js';
import { api } from './common/utils.js';
import { connectWs, setHandlers } from './common/websocket.js';
import { ProductionDashboard } from './modules/productionDashboard.js';

// Проверка авторизации (как на других страницах)
if (!auth.isAuthenticated()) {
    window.location.href = '/pages/login.html';
}

// Таблицы БД, влияющие на показатели дашборда — при их изменении
// по WebSocket страница перезагружает данные
const WATCHED_TABLES = new Set([
    'plan', 'grafik', 'osnastka',
    'gryz_poz', 'plan_perevozok', 'shagi_marshruta', 'transport_oper',
    'oplata_rabot', 'oplata_poz',
    'kp', // [T128] факт считается по лучшему предложению из КП (plan.id_kp)
    // [ПОСТАВКА 016] исторические данные «Презентации по Аутсорсингу»
    // (страница «Исторические данные» сохраняет год → дашборд перезагружается)
    'dash_hist', 'dash_hist_firma'
]);

let reloadTimer = null;
function scheduleReload() {
    if (reloadTimer) return;
    reloadTimer = setTimeout(() => {
        reloadTimer = null;
        ProductionDashboard.load();
    }, 400);
}

document.addEventListener('DOMContentLoaded', async () => {
    connectWs();
    setHandlers({
        onDataChanged: (msg) => {
            if (WATCHED_TABLES.has(msg.table)) scheduleReload();
        }
    });

    // Загрузка показателей (сам модуль ставит обработчики кнопок года/обновления)
    await ProductionDashboard.init();

    // Год по умолчанию: текущий; если план такого года пуст — подсказка не нужна,
    // сервер вернёт нули. (api импортирован для единообразия с другими страницами.)
    void api;
});
