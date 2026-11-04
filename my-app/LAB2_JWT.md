# Контракт №2 — JWT Vault Exploit

Модуль Flask: `backend/crypto_logic/lab2_jwt.py`.
Сторінка React: `frontend/src/pages/Lab2JWT.jsx`.
Стилі: `frontend/src/pages/Lab2JWT.css`.
Base64URL та HMAC-SHA256: `frontend/src/utils/lab2Jwt.js`.

Реєстрація вже додана до `backend/app.py`:

```python
from crypto_logic.lab2_jwt import lab2_bp

app.config['LAB2_JWT_SECRET'] = os.environ.get('LAB2_JWT_SECRET', 'FirstnameLastname')
app.register_blueprint(lab2_bp)
```

Це окремий навчальний сервер з власним ключем; токен лабораторної роботи передається у JSON, а не як сесійний Bearer-токен.

## Запуск у PowerShell

Термінал №1 (з каталогу `my-app`):

```powershell
cd backend
python -m venv venv # лише якщо середовища ще немає
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe app.py
```

Термінал №2 (з каталогу `my-app`):

```powershell
cd frontend
npm install
npm run dev
```

Відкрийте `http://localhost:5173`, увійдіть у гру та оберіть **OPEN CONTRACT #2 // $500**. Vite вже проксіює `/api` на Flask (`localhost:5000`). Для Web Crypto використовуйте localhost або HTTPS.

Backend потребує Flask, flask-cors та PyJWT, які вже перелічені в `backend/requirements.txt`. Додаткових npm-залежностей немає: підпис створюється через браузерний `crypto.subtle`.

## Перевірка сценарію

1. Отримайте перехоплений токен. Відправлення оригіналу повертає 403.
2. Змініть `"role": "user"` на `"role": "admin"` у Payload.
3. Кнопка перевірки без нового підпису повертає 401 з `Invalid signature! Token modified without proper key`.
4. Введіть неправильний ключ, підпишіть та відправте токен: 401.
5. Введіть `FirstnameLastname`, підпишіть та відправте: 200, винагорода $500 та `FLAG{jwt_master_key_cracked}`.
6. Для перевірки строку дії встановіть `exp: 1`, підпишіть правильним ключем та відправте: 401 `Token expired`.

Винагорода повертається API та відображається на екрані успіху. Цей контракт не змінює баланс SQLite: API реалізує задану відповідь із `reward: 500`.

За потреби змініть секрет перед запуском backend:

```powershell
$env:LAB2_JWT_SECRET = 'YourTrainingSecret'
```

У цьому разі використовуйте заданий секрет під час підписування; підказка у брифінгу описує стандартний ключ.

## Автоматична перевірка

З каталогу `backend` (для перевірки підпису клієнта також потрібен Node.js):

```powershell
.\venv\Scripts\python.exe -m unittest discover -s tests -v
```

Тести використовують окремий Flask-застосунок без ініціалізації бази гри. Вони перевіряють 400/401/403/200, незмінність allowlist алгоритмів, обов’язковий `exp`, пріоритет перевірки підпису та сумісність клієнтського HMAC з PyJWT, включно з Unicode.

З каталогу `frontend`:

```powershell
npm run build
```

Документація: [PyJWT](https://pyjwt.readthedocs.io/en/latest/usage.html), [Web Crypto HMAC](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/sign).
