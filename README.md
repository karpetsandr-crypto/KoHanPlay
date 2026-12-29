<p align="center"><img src="public/emblem.png" width="120" alt="KoHanPlay"></p>

# KoHanPlay

Бесплатный игровой лаунчер для Windows с приложением для Android и Android TV: все игры в одном окне, мониторинг ПК, оверлей и управление с телефона.

## Скачать

Откройте [последний релиз](../../releases/latest):

- `KoHanPlay_…_x64-setup.exe` для ПК (Windows 10/11, 64-бит);
- `KoHanPlay-Remote.apk` для телефона или Android TV.

Установщик не подписан платным сертификатом, поэтому Windows может показать предупреждение SmartScreen: «Подробнее» → «Выполнить в любом случае». Лаунчер обновляется сам, кнопка проверки есть в настройках на ПК и в приложении.

## Возможности

**Библиотека**
- Steam, Epic, GOG, Ubisoft Connect, EA app, Battle.net, игры из папок и отдельные `.exe`.
- Страница игры: описание, скриншоты, требования против вашего ПК, папка игры, экспорт и импорт сохранений.
- Избранное, учёт времени, статистика за неделю, резервная копия библиотеки.

**Мониторинг и оптимизация**
- CPU, GPU, RAM, VRAM, температура видеокарты, мощность, частота, вентилятор (зависит от датчиков вашего ПК).
- Оверлей с FPS, температуры у значка возле часов, предупреждения о перегреве.
- Советы по графике, «Применить» для CS2, проверка ПК, версия драйвера NVIDIA, игровой режим.
- Режим ИИ: мини-окно Gemini или чат в лаунчере со своим ключом.

**Телефон и Android TV**
- Пошаговое подключение по QR, несколько компьютеров.
- Мониторинг, запуск и закрытие игр, оверлей, сон и выключение ПК.
- Трансляция игр (Sunshine и клиент на базе Moonlight).

**Локальная сеть**
- Игра с друзьями по приглашению, без аккаунтов (EasyTier).

## Дополнительные компоненты

Установщик предлагает поставить их сразу; позже это можно сделать кнопками в лаунчере. Нужны права администратора: ViGEmBus (геймпад), Sunshine (трансляция), доступ к счётчикам FPS (после этого войдите в Windows заново). Античит или антивирус некоторых игр может реагировать на драйверы.

## Как подключить телефон

1. На ПК откройте **Remote** и включите «Разрешить управление».
2. В приложении нажмите «Добавить ПК», выберите «Из одной сети» или «Из чужой сети» и следуйте шагам.
3. Для трансляции в блоке Sunshine нажмите «Настроить» и подтвердите PIN с телефона.

Управление из чужой сети использует бесплатный для личного пользования аккаунт [Tailscale](https://tailscale.com) (отдельно устанавливать не нужно) и Tailscale Funnel: адрес `…ts.net` доступен из интернета и защищён ключом привязки. Выключайте функцию, если она не нужна. Трансляция из чужой сети пока **пробная**. В домашней сети управление идёт по HTTP без шифрования, не включайте его в общественных сетях.

## Данные

Библиотека и настройки хранятся на вашем компьютере. Своих серверов и сбора статистики у KoHanPlay нет. Названия игр отправляются в Steam за обложками и описаниями, базы путей сохранений и обновления скачиваются с GitHub. В режиме ИИ ваш вопрос вместе с характеристиками ПК уходит в Google Gemini. Локальная сеть использует публичные узлы EasyTier.

## Сборка

Всё собирается GitHub Actions ([build.yml](.github/workflows/build.yml)) при отправке в `main`. Стек: Tauri 2, Rust, React, TypeScript, SQLite; туннель на Go.

Нужны секреты `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, переменная `UPDATER_PUBKEY`, а для APK ещё `ANDROID_KEYSTORE` (base64) и `ANDROID_KEYSTORE_PASSWORD`.

## Лицензия

Код KoHanPlay распространяется по [лицензии MIT](LICENSE). Исключения: изменения Android-приложения в папке `android` (GPL-3.0), а также логотип и иллюстрации KoHanPlay, все права на которые сохраняются за автором.

## Использованные проекты

| Проект | Лицензия |
|---|---|
| [Moonlight for Android](https://github.com/moonlight-stream/moonlight-android) (основа приложения) | GPL-3.0 |
| [Sunshine](https://github.com/LizardByte/Sunshine) (скачивается отдельно) | GPL-3.0 |
| [PresentMon](https://github.com/GameTechDev/PresentMon) (FPS) | MIT |
| [EasyTier](https://github.com/EasyTier/EasyTier), Wintun, WinDivert (локальная сеть) | см. их репозитории |
| [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) (датчики видеокарты) | MPL-2.0 |
| [Ludusavi Manifest](https://github.com/mtkennerly/ludusavi-manifest) (пути сохранений, скачивается) | MIT |
| [ViGEmBus](https://github.com/nefarius/ViGEmBus) (геймпад) | BSD-3-Clause |
| [Tailscale](https://github.com/tailscale/tailscale) | BSD-3-Clause |
| [ZXing Android Embedded](https://github.com/journeyapps/zxing-android-embedded) | Apache-2.0 |
| [Tauri](https://tauri.app) | MIT / Apache-2.0 |

Изменения Android-приложения лежат в папке [`android`](android) и распространяются на условиях GPL-3.0.

Названия игр, лаунчеров и их обложки принадлежат правообладателям. KoHanPlay не связан с Valve, Epic Games, GOG, Ubisoft и NVIDIA.
