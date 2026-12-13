import { randomUUID } from 'node:crypto';
import { expect, test as base } from '@playwright/test';

const test = base.extend({
  city: async ({}, use) => {
    await use({ name: 'Elsewhere Smoke ' + randomUUID(), creation: null });
  },
});

const authForm = page => page.getByRole('main', { name: 'Вход', exact: true });
const atlas = page => page.getByRole('region', { name: 'Ваш атлас', exact: true });
const search = page => atlas(page).getByRole('textbox', { name: 'Поиск города', exact: true });
const card = page => atlas(page).getByRole('complementary', { name: 'Карточка места', exact: true });
const button = (parent, name) => parent.getByRole('button', { name, exact: true });

function step(title, run) {
  return test.step(title, async () => {
    try {
      await run();
    } catch {
      // Playwright errors can include field values or page content.
      throw new Error(title);
    }
  });
}

async function openPublishedPage(page, url) {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
  expect(response?.ok()).toBe(true);
  await expect(page).toHaveURL(url);
}

async function expectSignInForm(page) {
  const form = authForm(page);
  await expect(form.getByRole('heading', { name: 'Вход', exact: true })).toBeVisible();
  for (const name of ['Email', 'Пароль']) {
    const field = form.getByLabel(name, { exact: true });
    await expect(field).toBeVisible();
    await expect(field).toBeEditable();
  }
  await expect(button(form, 'Войти')).toBeEnabled();
}

async function searchForCity(page, name) {
  await expect(search(page)).toBeEnabled();
  await search(page).fill(name);
  return atlas(page).getByRole('button').filter({ has: page.getByText(name, { exact: true }) });
}

async function openCity(page, name) {
  const result = await searchForCity(page, name);
  await result.click();
  await expect(card(page).getByRole('heading', { name, exact: true })).toBeVisible();
}

async function expectCityAbsent(page, name) {
  const result = await searchForCity(page, name);
  await expect(atlas(page).getByText('Город не найден', { exact: true })).toBeVisible();
  await expect(result).toHaveCount(0);
}

async function deleteCity(page, name) {
  const panel = card(page);
  await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible();
  await button(panel, 'Удалить мой город').click();
  await button(panel.getByRole('group', { name: 'Подтверждение удаления', exact: true }), 'Удалить').click();
  await expect(page.getByRole('status').filter({ hasText: /^Город удалён$/ })).toBeVisible();
}

function isCreationResponse(response, name) {
  const request = response.request();
  return request.method() === 'POST'
    && new URL(response.url()).pathname === '/rest/v1/rpc/atlas_save_city'
    && request.postDataJSON()?.p_city?.name === name;
}

test('Открывается форма входа по HTTPS', async ({ page, baseURL }) => {
  await step('Открытие опубликованной страницы и проверка формы входа', async () => {
    await openPublishedPage(page, baseURL);
    await expectSignInForm(page);
  });
});

test.describe('Личный атлас', () => {
  test.beforeEach(async () => {
    await step('Проверка наличия SMOKE_TEST_EMAIL и SMOKE_TEST_PASSWORD', () => {
      expect(Boolean(process.env.SMOKE_TEST_EMAIL?.trim() && process.env.SMOKE_TEST_PASSWORD)).toBe(true);
    });
  });

  test.afterEach(async ({ city }) => {
    if (!city.creation) return;
    await step('Очистка созданного города после сбоя', async () => {
      // Let the pending save settle before checking a fresh copy of the atlas.
      const { response, page, baseURL } = city.creation;
      await response;
      const cleanupPage = page.isClosed() ? await page.context().newPage() : page;
      await openPublishedPage(cleanupPage, baseURL);
      const result = await searchForCity(cleanupPage, city.name);
      if (await result.count()) {
        await result.click();
        await deleteCity(cleanupPage, city.name);
        await openPublishedPage(cleanupPage, baseURL);
      }
      await expectCityAbsent(cleanupPage, city.name);
    });
  });

  test('Вход, поиск, сохранение, удаление и выход', async ({ page, baseURL, city }) => {
    await step('Вход под отдельным аккаунтом', async () => {
      await openPublishedPage(page, baseURL);
      await expectSignInForm(page);
      const form = authForm(page);
      await form.getByLabel('Email', { exact: true }).fill(process.env.SMOKE_TEST_EMAIL);
      await form.getByLabel('Пароль', { exact: true }).fill(process.env.SMOKE_TEST_PASSWORD);
      await button(form, 'Войти').click();
      await expect(button(page, 'Выйти')).toBeVisible();
      await expect(form).toHaveCount(0);
    });

    await step('Загрузка атласа и поиск Лиссабона в каталоге', async () => {
      await openCity(page, 'Лиссабон');
      const map = atlas(page).getByRole('region', { name: 'Интерактивная карта путешествий', exact: true });
      const canvas = map.getByRole('region', { name: 'Карта путешествий', exact: true });
      await expect(canvas).toBeVisible();
      // MapLibre sets the pointer only when a rendered city or land feature is under the cursor.
      await expect(async () => {
        await canvas.hover();
        await expect(canvas).toHaveCSS('cursor', 'pointer', { timeout: 500 });
      }).toPass({ timeout: 20_000 });
      await button(map, 'Приблизить').click();
    });

    await step('Создание и сохранение собственного города', async () => {
      await expectCityAbsent(page, city.name);
      await button(atlas(page), '+ Добавить отсутствующий город').click();
      const panel = card(page);
      await expect(panel.getByLabel('Название города', { exact: true })).toHaveValue(city.name);
      await panel.getByLabel('Широта (latitude)', { exact: true }).fill('55.75');
      await panel.getByLabel('Долгота (longitude)', { exact: true }).fill('37.62');
      const response = page.waitForResponse(
        response => isCreationResponse(response, city.name), { timeout: 25_000 },
      ).catch(() => null);
      city.creation = { response, page, baseURL };
      await button(panel, 'Добавить и отметить посещение').click();
      await expect(panel.getByRole('heading', { name: city.name, exact: true })).toBeVisible();
      await expect(panel.getByRole('status')).toHaveText('Город добавлен и сохранён');
    });

    await step('Проверка записи после перезагрузки', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await openCity(page, city.name);
      await expect(card(page).getByRole('checkbox', { name: 'Я здесь был(а)', exact: true })).toBeChecked();
      await expect(card(page).getByText('Все изменения сохранены', { exact: true })).toBeVisible();
    });

    await step('Удаление и повторная проверка отсутствия записи', async () => {
      await deleteCity(page, city.name);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expectCityAbsent(page, city.name);
      city.creation = null;
    });

    await step('Выход и возврат к форме входа', async () => {
      await button(page, 'Выйти').click();
      await expectSignInForm(page);
      await expect(atlas(page)).toHaveCount(0);
      await expect(authForm(page).getByRole('alert')).toHaveCount(0);
    });
  });
});
