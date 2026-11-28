import { expect, test } from '@playwright/test';
import { loginViaUi, makeCouple, newUserContext } from './helpers';
import { backdateTeam, shiftBets } from './seed';

test('Ab der ersten vollen Woche kommt man ohne Einsatz nicht in die App', async ({
  browser,
}, testInfo) => {
  const { anna, annaEmail, benEmail } = await makeCouple();
  const teamId = (await anna.call('get', '/me')).body.team.id as string;

  // In der Beitrittswoche lässt sich die App kennenlernen: kein Dialog
  const a = await newUserContext(browser, testInfo);
  await loginViaUi(a.page, annaEmail);
  await expect(a.page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  await expect(a.page.getByRole('dialog')).toHaveCount(0);

  // Die erste volle Woche läuft: ohne Einsatz geht es nicht weiter
  backdateTeam(teamId, 2);
  await a.page.reload();
  const gate = a.page.getByRole('dialog', { name: 'Dein Einsatz für diese Woche' });
  await expect(gate).toBeVisible();
  await expect(a.page.getByRole('navigation', { name: 'Hauptnavigation' })).toHaveCount(0);
  // Auch über die Adresse kommt man nicht daran vorbei
  await a.page.goto('/deal');
  await expect(gate).toBeVisible();
  await gate.getByLabel('Was schuldest du Ben?').fill('Kinoabend zahlen');
  await gate.getByRole('button', { name: 'Einsatz festlegen' }).click();
  await expect(a.page.getByRole('heading', { name: 'Abmachung', level: 1 })).toBeVisible();
  await expect(a.page.getByRole('dialog')).toHaveCount(0);
  await expect(a.page.getByText('Kinoabend zahlen').first()).toBeVisible();

  // Ben muss seinen eigenen festlegen und sieht Annas zur Orientierung
  const b = await newUserContext(browser, testInfo);
  await loginViaUi(b.page, benEmail);
  const benGate = b.page.getByRole('dialog', { name: 'Dein Einsatz für diese Woche' });
  await expect(benGate).toBeVisible();
  await expect(benGate.getByText('Anna hat festgelegt: „Kinoabend zahlen“')).toBeVisible();
  await benGate.getByLabel('Was schuldest du Anna?').fill('Pizza backen');
  await benGate.getByRole('button', { name: 'Einsatz festlegen' }).click();
  await expect(b.page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();

  // Jeder sieht den Einsatz des anderen auf der Abmachung-Seite
  await b.page.goto('/deal');
  await expect(b.page.getByRole('region', { name: 'Anna', exact: true })).toContainText(
    'Verfehlt Anna es: Anna gibt dir: Kinoabend zahlen',
  );
  await expect(b.page.getByRole('region', { name: /\(Du\)/ })).toContainText(
    'Verfehlst du es: Du gibst Anna: Pizza backen',
  );
  expect(a.problems).toEqual([]);
  expect(b.problems).toEqual([]);
});

test('Jede Woche neu: der Einsatz der Vorwoche lässt sich mit einem Tipp wiederholen oder ändern', async ({
  browser,
}, testInfo) => {
  const { anna, annaEmail, benEmail } = await makeCouple();
  const teamId = (await anna.call('get', '/me')).body.team.id as string;
  backdateTeam(teamId, 2);
  const a = await newUserContext(browser, testInfo);
  await loginViaUi(a.page, annaEmail);
  const gate = a.page.getByRole('dialog', { name: 'Dein Einsatz für diese Woche' });
  await gate.getByLabel('Was schuldest du Ben?').fill('Kinoabend zahlen');
  await gate.getByRole('button', { name: 'Einsatz festlegen' }).click();
  await expect(gate).toHaveCount(0);

  // Die Woche ist bestätigt: auch nach dem Neuladen kein Dialog
  await a.page.reload();
  await expect(a.page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  await expect(a.page.getByRole('dialog')).toHaveCount(0);

  // Eine Woche später (der Einsatz gilt nur noch aus der Vorwoche): der Dialog kommt wieder, mit dem alten Einsatz
  shiftBets(teamId, 1);
  await a.page.reload();
  await expect(gate).toBeVisible();
  await expect(gate).toContainText('Eine neue Woche, ein neuer Einsatz');
  await expect(gate.getByText('Dein Einsatz letzte Woche')).toBeVisible();
  await expect(gate.getByText('Kinoabend zahlen')).toBeVisible();
  await expect(a.page.getByRole('navigation', { name: 'Hauptnavigation' })).toHaveCount(0);
  await gate.getByRole('button', { name: 'Einsatz wiederholen' }).click();
  await expect(a.page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  await expect(a.page.getByRole('dialog')).toHaveCount(0);
  // Der Einsatz ist derselbe geblieben und gilt jetzt für diese Woche
  await a.page.goto('/deal');
  await expect(a.page.getByRole('region', { name: /\(Du\)/ })).toContainText(
    'Verfehlst du es: Du gibst Ben: Kinoabend zahlen',
  );

  // Die nächste Woche: diesmal ändert Anna den Einsatz
  shiftBets(teamId, 1);
  await a.page.reload();
  await expect(gate).toBeVisible();
  await gate.getByLabel('Was schuldest du Ben?').fill('Pizza backen');
  await gate.getByRole('button', { name: 'Neuen Einsatz festlegen' }).click();
  await expect(a.page.getByRole('dialog')).toHaveCount(0);
  await a.page.goto('/deal');
  await expect(a.page.getByRole('region', { name: /\(Du\)/ })).toContainText(
    'Verfehlst du es: Du gibst Ben: Pizza backen',
  );

  // Ben sieht bei der Wiederholung keine Änderung von Anna: nur das erste Festlegen und die Änderung zu Pizza
  const b = await newUserContext(browser, testInfo);
  await loginViaUi(b.page, benEmail);
  await b.page.getByLabel('Was schuldest du Anna?').fill('Sushi holen');
  await b.page.getByRole('button', { name: 'Einsatz festlegen' }).click();
  await b.page.goto('/notifications');
  await expect(b.page.getByRole('heading', { name: 'Benachrichtigungen', level: 1 })).toBeVisible();
  await expect(b.page.getByText(/Kinoabend zahlen/)).toHaveCount(1);
  await expect(b.page.getByText(/Pizza backen/)).toHaveCount(1);
  expect(a.problems).toEqual([]);
  expect(b.problems).toEqual([]);
});
