import { expect, test } from '@playwright/test';
import { Api, loginViaUi, makeCouple, newUserContext, PASSWORD, uniqueEmail } from './helpers';

/** Konto ohne Team: gegründet und das Team wieder aufgelöst. */
async function teamlessUser() {
  const api = await Api.create();
  const u = await api.founder('Clara');
  const res = await api.call('delete', '/team', { password: PASSWORD });
  expect(res.status).toBe(200);
  return { email: u.email as string };
}

test.describe('Beitritt per Link ohne Anmelde-Schleife', () => {
  test('neuer Nutzer ohne Konto', async ({ browser }, testInfo) => {
    const anna = await Api.create();
    await anna.founder('Anna');
    const { joinUrl } = await anna.invite();
    const { page, problems } = await newUserContext(browser, testInfo);
    await page.goto(new URL(joinUrl).pathname);
    await expect(page.getByRole('heading', { name: 'Anna lädt dich ein.' })).toBeVisible();
    await expect(page).toHaveURL(/\/join\//);
    await page.getByLabel('Anzeigename').fill('Ben');
    await page.getByLabel('E-Mail').fill(uniqueEmail('ben'));
    await page.getByLabel('Passwort').fill(PASSWORD);
    await page.getByRole('button', { name: 'Beitreten' }).click();
    await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('bestehender, ausgeloggter Nutzer: Anmeldung führt zurück zur Einladung', async ({
    browser,
  }, testInfo) => {
    const anna = await Api.create();
    await anna.founder('Anna');
    const { joinUrl } = await anna.invite();
    const { email } = await teamlessUser();
    const { page, problems } = await newUserContext(browser, testInfo);
    await page.goto(new URL(joinUrl).pathname);
    await page.getByRole('link', { name: 'Ich habe schon ein Konto' }).click();
    await expect(page).toHaveURL(/\/login\?next=%2Fjoin%2F/);
    await page.getByLabel('E-Mail').fill(email);
    await page.getByLabel('Passwort').fill(PASSWORD);
    await page.getByRole('button', { name: 'Anmelden' }).click();
    // zurück bei der Einladung, jetzt angemeldet: kein zweites Anmeldeformular
    await expect(page).toHaveURL(/\/join\//);
    await expect(page.getByText(/Du bist als Clara angemeldet/)).toBeVisible();
    await expect(page.getByLabel('E-Mail')).toHaveCount(0);
    await page.getByRole('button', { name: 'Beitreten' }).click();
    await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
    await expect(page.locator('.ds-wlane:not(.ds-wlane--empty)')).toHaveCount(2);
    expect(problems).toEqual([]);
  });

  test('angemeldeter Nutzer ohne Team tritt direkt bei', async ({ browser }, testInfo) => {
    const anna = await Api.create();
    await anna.founder('Anna');
    const { joinUrl } = await anna.invite();
    const { email } = await teamlessUser();
    const { page } = await newUserContext(browser, testInfo);
    await loginViaUi(page, email);
    // ohne Team zeigt die App den Beitritt; der Link funktioniert trotzdem direkt
    await page.goto(new URL(joinUrl).pathname);
    await expect(page.getByText(/Du bist als Clara angemeldet/)).toBeVisible();
    await page.getByRole('button', { name: 'Beitreten' }).click();
    await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  });

  test('angemeldeter Nutzer, der schon in einem Team ist', async ({ browser }, testInfo) => {
    const { benEmail } = await makeCouple();
    const other = await Api.create();
    await other.founder('Dora');
    const { joinUrl } = await other.invite();
    const { page } = await newUserContext(browser, testInfo);
    await loginViaUi(page, benEmail);
    await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
    await page.goto(new URL(joinUrl).pathname);
    await expect(page.getByText('Du bist schon in einem Team')).toBeVisible();
  });

  test('abgelaufener oder erfundener Link', async ({ browser }, testInfo) => {
    const { page } = await newUserContext(browser, testInfo);
    await page.goto('/join/AAAA-BBBB-CCCC-DDDD');
    await expect(page.getByRole('heading', { name: 'Dieser Link gilt nicht mehr.' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Zur Anmeldung' })).toBeVisible();
  });

  test('ein Einladungslink funktioniert nur einmal', async ({ browser }, testInfo) => {
    const { inviteCode } = await makeCouple();
    const { page } = await newUserContext(browser, testInfo);
    await page.goto(`/join/${inviteCode}`);
    await expect(page.getByRole('heading', { name: 'Dieser Link gilt nicht mehr.' })).toBeVisible();
  });
});

test.describe('Team gründen oder beitreten', () => {
  test('Registrierung: die Wahl führt zwischen Gründen und Beitreten hin und her', async ({
    browser,
  }, testInfo) => {
    const { page, problems } = await newUserContext(browser, testInfo);
    await page.goto('/register');
    const choice = () => page.getByRole('radiogroup', { name: 'Wie möchtest du starten?' });
    await expect(choice().getByRole('radio', { name: 'Team gründen' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await choice().getByRole('radio', { name: 'Team beitreten' }).click();
    await expect(page).toHaveURL(/\/join$/);
    await expect(page.getByRole('heading', { name: 'Team beitreten.' })).toBeVisible();
    await expect(choice().getByRole('radio', { name: 'Team beitreten' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await choice().getByRole('radio', { name: 'Team gründen' }).click();
    await expect(page).toHaveURL(/\/register$/);
    expect(problems).toEqual([]);
  });

  test('Anmeldeseite bietet den Beitritt mit Code an', async ({ browser }, testInfo) => {
    const { page, problems } = await newUserContext(browser, testInfo);
    await page.goto('/login');
    await page.getByRole('link', { name: 'Mit Einladungscode beitreten' }).click();
    await expect(page).toHaveURL(/\/join$/);
    expect(problems).toEqual([]);
  });

  test('Code eingeben: ein falscher wird erklärt, ein richtiger (auch klein und ohne Striche getippt) führt zur Einladung', async ({
    browser,
  }, testInfo) => {
    const anna = await Api.create();
    await anna.founder('Anna');
    const { code } = await anna.invite();
    const { page, problems } = await newUserContext(browser, testInfo);
    await page.goto('/join');
    await page.getByLabel('Einladungscode').fill('ABCD-EFGH-JKMN-PQRS');
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByRole('alert')).toContainText('Einladung ungültig oder abgelaufen');
    await expect(page).toHaveURL(/\/join$/);

    await page.getByLabel('Einladungscode').fill(code.toLowerCase().replaceAll('-', ''));
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByRole('heading', { name: 'Anna lädt dich ein.' })).toBeVisible();
    await page.getByLabel('Anzeigename').fill('Ben');
    await page.getByLabel('E-Mail').fill(uniqueEmail('ben'));
    await page.getByLabel('Passwort').fill(PASSWORD);
    await page.getByRole('button', { name: 'Beitreten' }).click();
    await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
    // Der falsche Code bekommt vom Server ein 404; der Browser meldet das als Konsolenfehler
    expect(problems.filter((p) => !/status of 404/.test(p))).toEqual([]);
  });

  test('wer angemeldet ist, landet von /join wieder in der App', async ({ browser }, testInfo) => {
    const { annaEmail } = await makeCouple();
    const { page, problems } = await newUserContext(browser, testInfo);
    await loginViaUi(page, annaEmail);
    await page.goto('/join');
    await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
    expect(problems).toEqual([]);
  });
});
