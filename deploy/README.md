# Розгортання бібліотеки Obscura

Інструкція для власника хоста. Норма — `../spec.md` (DEPLOY-001, DEPLOY-002). Механізм перенесено з
searchfloor-opds: CI на `main` збирає артефакт `obscura-library-release-<sha>`, деплоєр на хості раз
на 5 хвилин перевіряє, чи з'явився новий успішний реліз, розгортає його в
`/opt/obscura-library/releases/<sha>`, перемикає симлінк `current`, перезапускає сервіс і стежить за
готовністю. Якщо реліз не готовий — повертає попередній.

Головна відмінність від searchfloor-opds: **відкат не чистить даних**. `library.db` і `files/`
лишаються як є; схема мігрує лише вперед і сумісно, тож попередній реліз читає нову базу.

Нічого з цього не чіпає WBB, OPDS, інші сервіси й наявні маршрути тунелю. `bootstrap.sh` не вмикає
й не запускає жодної одиниці.

## 1. Bootstrap

З перевіреного checkout у корені репозиторію:

```sh
bash deploy/bootstrap.sh --dry-run
```

Прочитай, що буде створено. Якщо все так:

```sh
sudo bash deploy/bootstrap.sh --apply
```

Скрипт:
- створює системних користувачів `obscura-library` (сервер) і `obscura-library-deploy` (деплоєр) без
  оболонки;
- створює каталоги `/opt/obscura-library/{staging,releases}`, `/var/lib/obscura-library` і
  `/var/lib/obscura-library/files` (0700, власник `obscura-library`),
  `/var/lib/obscura-library-deploy/state`;
- ставить деплоєр у `/usr/local/lib/obscura-library`, помічник керування в
  `/usr/local/sbin/obscura-library-control` (лише `restart` і `stop`), sudoers у
  `/etc/sudoers.d/obscura-library` і одиниці в `/etc/systemd/system`;
- кладе шаблони `/etc/obscura-library/{runtime,deploy}.env` (0600), лише якщо файлів ще немає:
  наявні env-файли не перезаписуються.

Повторний запуск оновлює інфраструктуру з checkout; сам артефакт її оновити не може.

## 2. Env-файли й секрети

`/etc/obscura-library/runtime.env` (сервер):

```sh
sudo nano /etc/obscura-library/runtime.env
```

- `PORT=8789`, `DATA_DIR=/var/lib/obscura-library`, `PUBLIC_BASE_URL=https://obscurabooks.com` — як у
  шаблоні;
- `PUBLISH_TOKEN` і `AGE_SECRET` — **обов'язково заміни** обидва значення шаблону на різні випадкові:

  ```sh
  openssl rand -hex 32
  ```

  Сервер не стартує, поки будь-яке з двох значень починається з `REPLACE_WITH` (шаблонне) або
  коротше за 32 символи, тож незмінений шаблон проявиться збоєм запуску в журналі сервісу.
  `PUBLISH_TOKEN` той самий, що вводиш в Obscura для публікації.
- `CONTACT_EMAIL` — необов'язково: адреса для контакту на сторінці «Про сайт». Без неї рядка
  контакту немає; значення, що не є адресою e-mail, сервер не приймає й не стартує.

**Крок після злиття сайту (PR 2б):** встав `CONTACT_EMAIL` у `runtime.env`, інакше на «Про сайт»
не буде контакту. Сервер читає env лише під час старту, тож після правки:

```sh
sudo systemctl restart obscura-library.service
curl -s https://obscurabooks.com/about | grep mailto:
```

`/etc/obscura-library/deploy.env` (деплоєр):

- `LIBRARY_WORKFLOW_ID` — числовий id робочого процесу `.github/workflows/ci.yml`:

  ```sh
  gh api repos/ysilvestrov/obscura-library/actions/workflows
  ```

  Візьми `id` запису з `path: .github/workflows/ci.yml`. Поки поле порожнє, деплоєр відмовляється
  працювати.
- `LIBRARY_GITHUB_TOKEN` — окремий fine-grained токен лише на `ysilvestrov/obscura-library` з правами
  Actions: read і Contents: read. Не використовуй токени ботів.

Обидва файли лишаються `root:root 0600`:

```sh
sudo ls -l /etc/obscura-library
sudo -l -U obscura-library-deploy
```

## 3. Маршрут тунелю

У Cloudflare Zero Trust → Networks → Tunnels → наявний тунель хоста → Public Hostname → Add:

- hostname: `obscurabooks.com`;
- service: `http://127.0.0.1:8789`.

Інші маршрути тунелю не змінюй. Перевір, що порт 8789 вільний:

```sh
sudo ss -ltnp | grep 8789
```

## 4. Перше розгортання

Коли на `main` є успішний запуск CI з артефактом:

```sh
sudo systemctl start obscura-library-deploy.service
sudo journalctl -u obscura-library-deploy.service -n 50 --no-pager
```

Очікуваний рядок — `{"event":"deploy_result","result":"deployed"}`. Деплоєр уважає реліз готовим,
лише коли `http://127.0.0.1:8789/health` повертає `status: "ok"` і `sha` саме цього релізу протягом
60 секунд без перезапусків. Перевірка ззовні:

```sh
curl https://obscurabooks.com/health
```

## 5. Увімкнення сервісу й таймера

Після того як реліз стоїть:

```sh
sudo systemctl enable obscura-library.service
sudo systemctl enable --now obscura-library-deploy.timer
systemctl list-timers obscura-library-deploy.timer
```

Перший — щоб сервер піднімався після перезавантаження хоста, другий — автодеплой кожні 5 хвилин.

## 6. Пауза й ручний відкат

Пауза нових релізів:

```sh
sudo -u obscura-library-deploy touch /var/lib/obscura-library-deploy/state/PAUSED
```

Зняти паузу — видалити цей файл. Незавершений відкат деплоєр доводить до кінця навіть на паузі.

Не запускай `run-deploy.mjs` напряму: лише через одиницю, бо вона тримає `flock`.

Реліз, що не пройшов готовність, позначається `failedSHA` і не розгортається повторно. Краще випусти
новий коміт з виправленням. Якщо треба перезапустити той самий SHA: зупини таймер, візьми замок так
само, як у ручному відкаті нижче, і очисти в `state/deployment.json` лише `failedSHA`; інші поля не
чіпай і не роби цього посеред відкату (`phase` не `idle`).

### Ручний відкат на попередній реліз

Ручний відкат — лише для релізу, який пройшов готовність (`settledSHA`) і вже потім виявився поганим.
Після автоматичного відкату робити нічого не треба: `settledSHA` уже вказує на базовий реліз.

Усі кроки йдуть в одній оболонці, що тримає замок деплоєра, тож таймер чи ручний запуск одиниці не
втрутяться посередині. Спершу зупини таймер і постав паузу:

```sh
sudo systemctl stop obscura-library-deploy.timer
sudo -u obscura-library-deploy touch /var/lib/obscura-library-deploy/state/PAUSED
sudo -u obscura-library-deploy flock /var/lib/obscura-library-deploy/lock bash
```

Далі — у відкритій оболонці (замок тримається до `exit`):

```sh
cat /var/lib/obscura-library-deploy/state/deployment.json   # phase має бути "idle"
BAD=<settledSHA з файлу>
PREV=<previousSHA з файлу>
sudo -n /usr/local/sbin/obscura-library-control stop
ln -s /opt/obscura-library/releases/$PREV /opt/obscura-library/.current.next
mv -T /opt/obscura-library/.current.next /opt/obscura-library/current
sudo -n /usr/local/sbin/obscura-library-control restart
curl -s http://127.0.0.1:8789/health   # sha має бути $PREV
node -e '
const fs = require("fs");
const f = "/var/lib/obscura-library-deploy/state/deployment.json";
const s = JSON.parse(fs.readFileSync(f, "utf8"));
if (s.phase !== "idle") throw Error("phase " + s.phase);
Object.assign(s, { settledSHA: process.argv[1], previousSHA: null, failedSHA: process.argv[2] });
fs.writeFileSync(f + ".next", JSON.stringify(s) + "\n", { mode: 0o600 });
fs.renameSync(f + ".next", f);
' "$PREV" "$BAD"
exit
```

Останній крок робить `$PREV` розгорнутим релізом і записує поганий SHA у `failedSHA`. Без цього,
щойно ти знімеш `PAUSED`, деплоєр побачив би той самий SHA на `main` і розгорнув би його знову; з
`failedSHA` він його тримає, доки на `main` не з'явиться новий коміт. Тримай `PAUSED`, доки не будеш
готовий продовжити, потім видали файл і знову запусти таймер:
`sudo systemctl start obscura-library-deploy.timer`.

Дані бібліотеки при відкаті не чистяться і не відновлюються з копії: попередній реліз працює з тією
самою базою.

## 7. Журнали

```sh
sudo journalctl -u obscura-library.service -n 100 --no-pager
sudo journalctl -u obscura-library-deploy.service -n 50 --no-pager
systemctl status obscura-library.service obscura-library-deploy.timer
systemctl show obscura-library.service -p NRestarts --value
```

Невдалі спроби публікації пишуться як `publish_auth_failed` з IP, без значення токена.
