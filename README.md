<p align="center"><img src="public/emblem.png" width="120" alt="KoHanPlay"></p>

# KoHanPlay

Бесплатный игровой лаунчер для Windows с приложением для Android и Android TV: все игры в одном окне, мониторинг ПК, оверлей и управление с телефона.

## Скачать

Откройте [последний релиз](../../releases/latest):

- `KoHanPlay_…_x64-setup.exe` для ПК (Windows 10/11, 64-бит);
- `KoHanPlay-Remote.apk` для телефона или Android TV.

Установщик не подписан платным сертификатом, поэтому Windows может показать предупреждение SmartScreen: «Подробнее» → «Выполнить в любом случае». Лаунчер обновляется сам, кнопка проверки есть в настройках на ПК и в приложении.

## Возможности

- **Библиотека:** Steam, Epic, GOG, Ubisoft Connect, EA app, Battle.net, игры из папок и отдельные `.exe`; обложки, избранное, игровое время.
- **Мониторинг:** загрузка CPU, GPU, RAM, VRAM; температуры процессора и видеокарты, для NVIDIA также мощность; быстрый просмотр у часов и по горячей клавише. Оверлей с FPS.
- **Оптимизация:** ориентировочные настройки графики под ваш ПК, проверка системы, закрытие лишних программ на время игры.
- **Телефон:** мониторинг, запуск и закрытие игр, сон и выключение ПК, несколько компьютеров.
- **Локальная сеть:** игра с друзьями по названию сети и паролю, без аккаунтов (EasyTier).
- **Трансляция игр:** через Sunshine на ПК и клиент на базе Moonlight.

## Как подключить телефон

1. На ПК откройте **Remote** и включите «Разрешить управление».
2. Подключите телефон к той же Wi-Fi сети.
3. В приложении нажмите **«Добавить по QR»** или **«Найти в моей сети»**.
4. Для трансляции в блоке Sunshine нажмите «Установить» и «Настроить», затем подтвердите PIN с телефона.

### Из чужой сети

Нужен бесплатный для личного использования аккаунт [Tailscale](https://tailscale.com). Отдельно устанавливать его не нужно, он встроен. В разделе **Remote** есть пошаговый мастер. Трансляция из чужой сети пока **пробная**, задержка зависит от вашего интернета.

Для управления используется Tailscale Funnel: адрес `…ts.net` доступен из интернета и защищён ключом привязки. Выключайте функцию, если она не нужна. В домашней сети управление идёт по HTTP без шифрования, поэтому не включайте его в общественных сетях.

## Данные

Библиотека и настройки хранятся на вашем компьютере. Своих серверов и сбора статистики у KoHanPlay нет. Для обложек название игры отправляется в поиск Steam, обновления скачиваются с GitHub.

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
| [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) и PawnIO (датчики) | MPL-2.0; см. репозиторий PawnIO |
| [Tailscale](https://github.com/tailscale/tailscale) | BSD-3-Clause |
| [ZXing Android Embedded](https://github.com/journeyapps/zxing-android-embedded) | Apache-2.0 |
| [Tauri](https://tauri.app) | MIT / Apache-2.0 |

Изменения Android-приложения лежат в папке [`android`](android) и распространяются на условиях GPL-3.0.

Названия игр, лаунчеров и их обложки принадлежат правообладателям. KoHanPlay не связан с Valve, Epic Games, GOG, Ubisoft и NVIDIA.
