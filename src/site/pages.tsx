import type { Context } from 'hono';
import { html } from 'hono/html';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Child } from 'hono/jsx';
import { Layout } from './layout.js';

// Every site page is a full document: the layout does not emit the doctype itself.
export function renderPage(c: Context, page: Child, status: ContentfulStatusCode = 200) {
  return c.html(html`<!DOCTYPE html>${page}`, status);
}

export const PRIVACY_NOTE =
  "Сайт використовує один cookie — лише щоб запам'ятати підтвердження віку. Ми рахуємо, скільки разів за день відкрили книжку чи главу й натиснули завантаження, і звідки прийшли: за міткою в посиланні або назвою сайту. Зберігаємо лише загальні числа, без IP-адрес, даних про пристрій і історії окремих читачів.";

export function AboutPage({ contactEmail }: { contactEmail: string | null }) {
  return (
    <Layout title="Про сайт" description="Бібліотека книжок, написаних в Obscura.">
      <article class="prose">
        <h1>Про сайт</h1>
        <p>
          Тут автори публікують книжки, написані в Obscura. Читати можна просто на сайті або
          завантажити EPUB чи PDF.
        </p>
        <p>
          Участь ШІ в кожній книжці показано так, як її описав автор; сайт цього не перевіряє.
        </p>
        <h2>Приватність</h2>
        <p>{PRIVACY_NOTE}</p>
        {contactEmail === null ? null : (
          <>
            <h2>Контакт</h2>
            <p>
              <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
            </p>
          </>
        )}
      </article>
    </Layout>
  );
}

export function NotFoundPage() {
  return (
    <Layout title="Сторінку не знайдено" noindex={true}>
      <h1>Сторінку не знайдено</h1>
      <p>
        Можливо, книжку знято або адресу набрано з помилкою. <a href="/">До каталогу</a>
      </p>
    </Layout>
  );
}

export function ServerErrorPage() {
  return (
    <Layout title="Щось пішло не так" noindex={true}>
      <h1>Щось пішло не так</h1>
      <p>
        Спробуйте оновити сторінку трохи згодом. <a href="/">До каталогу</a>
      </p>
    </Layout>
  );
}

export function BadRequestPage() {
  return (
    <Layout title="Некоректний запит" noindex={true}>
      <h1>Некоректний запит</h1>
      <p>
        Адреса містить хибне значення. <a href="/">До каталогу</a>
      </p>
    </Layout>
  );
}

export function ForbiddenPage() {
  return (
    <Layout title="Запит відхилено" noindex={true}>
      <h1>Запит відхилено</h1>
      <p>
        Форму надіслано з іншого сайту. Відкрийте сторінку тут і спробуйте ще раз. <a href="/">До каталогу</a>
      </p>
    </Layout>
  );
}

export const renderForbidden = (c: Context) => renderPage(c, <ForbiddenPage />, 403);
export const renderBadRequest = (c: Context) => renderPage(c, <BadRequestPage />, 400);
export const renderNotFound = (c: Context) => renderPage(c, <NotFoundPage />, 404);
export const renderServerError = (c: Context) => renderPage(c, <ServerErrorPage />, 500);
