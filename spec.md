# Сервер бібліотеки Obscura — специфікація

Вихідний дизайн: `docs/superpowers/specs/2026-12/2026-12-16-obscura-library-design.md` у репозиторії text-generator, «Частина 2. Сервер бібліотеки». Цей файл — єдине нормативне джерело для сервера; розбіжність із кодом є дефектом коду або приводом змінити спеку повним циклом.

## Вимоги

- `SERVER-001` (сховище): `/var/lib/obscura-library/` містить `library.db` (SQLite, WAL) і `files/<sha256>.{epub,pdf,jpg,png}`; сервер слухає лише `127.0.0.1:8789`.
- `PUBLISH-001` (пакет): `PUT /api/books/{edition_id}` приймає пакет публікації й відповідає `{url, updated_at, package_sha256}`.
- `PUBLISH-002` (зняття): `DELETE /api/books/{edition_id}` знімає книжку: 204 або 404 для невідомої.
- `DEPLOY-001` (артефакт): CI на `main` збирає артефакт `obscura-library-release-<sha>`, який розгортається на хості.
- `DEPLOY-002` (автомат станів): деплоєр веде реліз автоматом станів settled/previous/failed/activating/rollback.

## Рантайм

Node 24 (системний), TypeScript, мінімум залежностей: HTTP-сервер на `node:http` або легкому роутері, шаблони з екрануванням за замовчуванням, `node:sqlite`. Слухає `127.0.0.1:8789` (вільний за інвентаризацією).

Конфігурація з оточення: `PORT` (за замовчуванням 8789), `DATA_DIR`, `PUBLISH_TOKEN` і `AGE_SECRET` (не менше 32 символів кожен), `PUBLIC_BASE_URL`, `RELEASE_SHA` (40 hex, інакше невідомий). `HOST` ігнорується: хост завжди `127.0.0.1`. `GET /health` повертає `200 {status: 'ok', sha}`.

## Сховище (SERVER-001)

`/var/lib/obscura-library/`:
- `library.db` (SQLite, WAL);
- `files/<sha256>.{epub,pdf,jpg,png}` — файли, адресовані вмістом.

Таблиці:
- `books`: `edition_id` PK, `publisher_id`, `state`, `title`, `language`, `annotation`, `age_rating` (`0+`/`16+`/`18+`), `ai_involvement`, `cycle_title`, `cycle_number`, `cover_sha`, `epub_sha`, `pdf_sha`, `word_count`, `published_at`, `updated_at`, `package_sha256`;
- `authors` / `book_authors` — публічні підписи (`display_name`) і порядок;
- `book_genres` — коди жанрів FB2 і підписи uk/en;
- `sections`: `edition_id`, `position`, `title`, `body_json`;
- `search` — FTS5 за назвою, анотацією, авторами й текстом розділів, `tokenize='unicode61 remove_diacritics 2'`; запит користувача перетворюється на префіксні терміни.

## Пакет публікації (PUBLISH-001)

`PUT /api/books/{edition_id}`, `multipart/form-data`, `Authorization: Bearer <token>`:
- `manifest` (JSON): `schema: 1`, метадані з картки, `age_rating`, `ai_involvement`, `parts: [{title?, sections: [{title, paragraphs: [[{text, bold?, italic?}]]}]}]` (частини з `Book.parts` і `Chapter.part_index`, BOOK-STRUCTURE-S05; у книги без структури — одна частина без назви), `files: {epub, pdf, cover}` з `sha256` і розміром;
- `epub`, `pdf`, `cover` — файли.

Сервер:
1. перевіряє токен за сталий час, `edition_id` як UUID, ліміт тіла (32 МБ), схему маніфесту, `sha256` і тип файлів (EPUB — zip з `mimetype`, PDF — `%PDF-`, обкладинка — PNG/JPEG);
2. бере єдиний для процесу замок публікації (публікації й зняття йдуть строго по черзі) і записує файли в тимчасові імена з подальшим перейменуванням;
3. в одній транзакції замінює рядки книжки;
4. після коміту, ще під замком, прибирає файли, на які більше ніхто не посилається, і відпускає замок.

Очищати кеш Cloudflare не потрібно: HTML не кешується, а файли мають нові імена за новим вмістом.

Відповідь — `{url, updated_at, package_sha256}`, де `package_sha256` сервер обчислює з отриманих байтів. Повтор того самого пакета ідемпотентний (`package_sha256`).

## Зняття (PUBLISH-002)

`DELETE /api/books/{edition_id}` знімає книжку.

## Маршрути для читачів

- `/` — каталог із фільтрами `?author=&genre=&age=&ai=&q=`, по 24 на сторінку;
- `/authors`, `/authors/{slug}`, `/genres/{code}`;
- `/books/{edition_id}` — сторінка книжки: обкладинка, анотація, позначки, кнопки «Читати», EPUB, PDF;
- `/books/{edition_id}/read/{n}` — розділ із навігацією «попередній / зміст / наступний»;
- `/covers/{sha}.{ext}` — обкладинки, завжди відкриті;
- `/files/{sha}.{ext}` — EPUB/PDF книжок 0+ з `Content-Disposition` за назвою книжки;
- `/books/{edition_id}/download/{epub|pdf}` — EPUB/PDF книжок 16+/18+, лише з cookie воріт;
- `/age?next=…` — вікові ворота;
- `/health` — готовність для деплоєра.

Шапка й підвал кожної сторінки містять «Написано в Obscura» з посиланням на obscurawriter.com. Інтерфейс сайту — українською; англійська лишається на потім. Читалка показує назви частин у змісті й над першим розділом частини.

## Вікові ворота

Для книжок `16+`/`18+` сторінки читання й завантаження без cookie `age_ok=16|18` (підписаний HMAC, 1 рік, `SameSite=Lax`, `Secure`) перенаправляють на `/age`. HTML віддається з `Cache-Control: private, no-cache`. Обкладинки й `/files/…` — з `public, max-age=86400`. Завантаження за воротами — з `private, no-store`, бо кеш Cloudflare видав би їх без cookie. Для книжки за воротами сервер на `/files/{sha}` відповідає 404, навіть якщо такий файл є. Якщо книжку 0+ переопублікували як 16+/18+ з тими самими байтами, її стара відкрита адреса може віддаватися з кешу Cloudflare до доби: це свідомий компроміс замість очищення кешу.

## Публічність

Сайт публічний і індексується пошуковиками (мета — реклама Obscura): `robots.txt` дозволяє каталог і сторінки книжок, забороняє `/age` і сторінки читання 16+/18+, а `sitemap.xml` перелічує відкриті сторінки. Open Graph показує назву, обкладинку й анотацію. Сторінка «Про сайт» містить контакт і коротку примітку про приватність: cookie лише для вікових воріт, без аналітики й без даних читачів. Каталог і сторінка книжки відкриті всім: для 16+/18+ там видно позначку рейтингу, обкладинку й анотацію.

## Безпека

- лише `127.0.0.1`;
- суворий CSP (`default-src 'self'`, без inline-скриптів), `X-Content-Type-Options`;
- усе з маніфесту виводиться як текст;
- ендпоінт публікації має ліміт 10 запитів на хвилину і логує невдалі спроби без значення токена.

## Розгортання (DEPLOY-001, DEPLOY-002)

Перенесення searchfloor-opds:
- CI на `main`: перевірки `test`, `typecheck`, `build`, `package`, потім артефакт `obscura-library-release-<sha>`;
- користувачі `obscura-library` (рантайм) і `obscura-library-deploy` (деплоєр);
- `/opt/obscura-library/releases/<sha>` і симлінк `current`;
- `/etc/obscura-library/{runtime,deploy}.env` з mode 0600;
- одиниці `obscura-library.service` (`MemoryHigh=256M`, `MemoryMax=384M`, `ProtectSystem=strict`, `ReadWritePaths=/var/lib/obscura-library`), `obscura-library-deploy.service` і `.timer` (5 хв), фіксований помічник керування й sudoers;
- `bootstrap.sh --dry-run|--apply`, `deploy/README.md`;
- деплоєр — `autodeploy.mjs` з тим самим автоматом станів (settled/previous/failed/activating/rollback, пауза файлом `PAUSED`, flock).

Відмінність від searchfloor-opds: відкат не чистить дані. `library.db` мігрує вперед тільки сумісно (додавання колонок і таблиць), тож попередній реліз читає нову схему; міграцію, що ламає сумісність, план мусить розбити на два релізи.

Збій чи деплой бібліотеки не зачіпає інші сервіси хоста; `bootstrap.sh` не вмикає й не запускає одиниць і не чіпає тунель.

## Майбутнє

`books.publisher_id` (у MVP — `owner`) і `books.state` (у MVP — `published`). Маніфест приймає необов'язкове `ai_share` і не відкидає його.
