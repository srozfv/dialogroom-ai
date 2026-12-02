# Облачный сервер «рутина.ии»

В этом каталоге лежат исходники Worker, интерфейс для восьми провайдеров, серверный вход через Google и SQL-миграция истории. Проект собирается без привязки к прежнему хостингу. База и секреты настраиваются отдельно.

1. Создай базу D1 `rutina-dialogs`. Скопируй `wrangler.example.jsonc` в `wrangler.jsonc` и впиши выданный ID базы.
2. Собери Worker командой `node build.mjs`, затем выполни `npx wrangler d1 migrations apply rutina-dialogs --remote`.
3. Опубликуй Worker командой `npx wrangler deploy`. Для OAuth-клиента Google типа Web application укажи URL опубликованного Worker с путём `/api/account/callback`.
4. Добавь `GOOGLE_CLIENT_ID` и `GOOGLE_CLIENT_SECRET` через `npx wrangler secret put`. Для проверки запусти `node check.mjs` после сборки.

Worker отдаёт собственный интерфейс вместе с API на одном домене. Ключи провайдеров люди вводят в интерфейсе. Они находятся в памяти вкладки до обновления страницы.
