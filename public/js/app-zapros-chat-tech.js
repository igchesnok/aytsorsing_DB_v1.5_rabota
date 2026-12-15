
// ==== [ПОСТАВКА 002] Точка входа: «Вопросы технологу — ответы (запросы КП)» ====
// Вся логика — в modules/zaprosChatTech.js
import { initCommonUI } from './common/ui/index.js';
import { connectWs } from './common/websocket.js';
import { initResizers, resetResizerStylesOnResize } from './common/resizer.js';
import { ZaprosChatTech } from './modules/zaprosChatTech.js';

document.addEventListener('DOMContentLoaded', async () => {
  connectWs();

  // Единый UI: blur, inactivity (вкладок и автоблокировки на странице нет)
  initCommonUI({});

  // Вертикальный ресайз панелей (как на странице «Запросы КП»)
  initResizers();
  resetResizerStylesOnResize();

  await ZaprosChatTech.init();
});
