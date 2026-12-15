
// ==== [ПОСТАВКА 002] Точка входа: «Переписка с технологом (запросы КП)» ====
// Вся логика — в modules/zaprosChat.js
import { initCommonUI } from './common/ui/index.js';
import { connectWs } from './common/websocket.js';
import { initResizers, resetResizerStylesOnResize } from './common/resizer.js';
import { ZaprosChat } from './modules/zaprosChat.js';

document.addEventListener('DOMContentLoaded', async () => {
  connectWs();

  // Единый UI: blur, inactivity. [T124] стандартная блокировка редактируемой
  // записи здесь не нужна: страница не редактирует существующие записи —
  // только просмотр выделенной и добавление нового вопроса
  initCommonUI();

  // [T123] Стандартный ресайз панелей таблицы и формы (как на странице
  // «Оснастка — характеристики деталей»)
  initResizers();
  resetResizerStylesOnResize();

  await ZaprosChat.init();
});
