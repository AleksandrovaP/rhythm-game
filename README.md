# РИТЪМ — музикална игра (прототип 0.1)

Първи интерактивен UI прототип на българска музикална игра с три роли:
- **Host** — управление на рундовете;
- **Player** — въвеждане на отговори;
- **TV Display** — общ екран и класация.

## Важно ограничение

Това е прототип в един браузър, не е публикувана мултиплейър игра. Данните са в паметта на браузъра и не се синхронизират между различни устройства. Supabase проектът е създаден отделно, но все още не е свързан с приложението.

Spotify бутоните отварят търсене на песента; не стартират автоматично възпроизвеждане.

## Стартиране локално

Необходим е Node.js 20 или по-нова версия.

```bash
npm install
npm run dev
```

За production build:

```bash
npm run build
```

## Следващи стъпки

1. Проверка и доработка на игровата логика.
2. Свързване със Supabase и настройване на RLS политики.
3. Реално присъединяване на играчи чрез код на стая и синхронизация в Realtime.
4. Публикуване във Vercel.

Каталогът с песни е демонстрационен и трябва да бъде проверен преди реална игра.

## Supabase setup (development)

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_URL` to the project's Supabase URL.
3. Set `VITE_SUPABASE_PUBLISHABLE_KEY` to the project's publishable key (or legacy anon key).
4. In Supabase Authentication, enable Anonymous Sign-Ins.

Only the public publishable/anon key belongs in this browser app. Never put a
Supabase service-role or secret key in a `VITE_*` variable or commit it to Git.

The Supabase client is initialized in `src/lib/supabase.ts`. This step only
prepares the client; game CRUD, authorization policies, and realtime flows are
not implemented yet.
