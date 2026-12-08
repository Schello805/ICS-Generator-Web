import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const browserErrors = new WeakMap();

test.beforeEach(async ({ page }) => {
    const errors = [];
    browserErrors.set(page, errors);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://**/*', async route => {
        const url = new URL(route.request().url());
        const dependencies = {
            '/npm/bootstrap@5.3.2/dist/js/bootstrap.bundle.min.js': 'node_modules/bootstrap/dist/js/bootstrap.bundle.min.js',
            '/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css': 'node_modules/bootstrap/dist/css/bootstrap.min.css',
            '/ajax/libs/qrcodejs/1.0.0/qrcode.min.js': 'node_modules/qrcodejs/qrcode.min.js'
        };
        const path = dependencies[url.pathname];
        if (path) return route.fulfill({ path, contentType: path.endsWith('.css') ? 'text/css' : 'application/javascript' });
        return route.fulfill({ body: '', contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/plain' });
    });
});

test.afterEach(async ({ page }) => {
    expect(browserErrors.get(page)).toEqual([]);
});

async function openGenerator(page) {
    await page.goto('/generator.html');
    await expect(page.locator('#feedbackBtn')).toBeAttached();
    await expect(page.locator('#draftStatus')).toBeVisible();
}

async function fillEvent(form, title, { allDay = false, timezone = 'Europe/Berlin' } = {}) {
    await form.locator('.summary').fill(title);
    await form.locator('.startDate').fill('2027-06-15');
    await form.locator('.endDate').fill('2027-06-15');
    await form.locator('.allDay').setChecked(allDay);
    if (!allDay) {
        await form.locator('.startTime').fill('10:00');
        await form.locator('.endTime').fill('11:30');
    }
    await form.locator('[data-bs-toggle="collapse"]').click();
    await form.locator('.timeZone').selectOption(timezone);
    await form.locator('.description').fill('Zeile 1\nZeile 2');
    await form.locator('.location').fill('Raum 2');
    await form.locator('.url').fill('https://example.org/meeting');
    await form.locator('.reminderTime').selectOption('60');
}

async function downloadCalendar(page, button = '#downloadICS') {
    const downloadPromise = page.waitForEvent('download');
    await page.locator(button).click();
    const download = await downloadPromise;
    return { download, content: await readFile(await download.path(), 'utf8') };
}

test('create, preview, export, validate and reimport a timed event', async ({ page }) => {
    await openGenerator(page);
    const form = page.locator('.eventForm').first();
    await fillEvent(form, 'Projektbesprechung');
    await page.locator('#previewEvents').click();
    await expect(page.locator('#previewModalBody')).toContainText('Projektbesprechung');
    await expect(page.locator('#previewModalBody')).toContainText('Europe/Berlin');
    await page.locator('#previewModal .btn-close').click();
    const { download, content } = await downloadCalendar(page);
    expect(content).toContain('BEGIN:VTIMEZONE');
    expect(content).toContain('DTSTART;TZID=Europe/Berlin:20270615T100000');
    expect(content).toContain('TRIGGER:-PT60M');
    await page.goto('/validator.html');
    await page.locator('#icsFileInput').setInputFiles(await download.path());
    await page.locator('#validateButton').click();
    await expect(page.locator('#validationResult')).toContainText('Die ICS-Datei ist gültig');
    await openGenerator(page);
    await page.locator('#clearDraft').click();
    await page.locator('#importICSBtn').click();
    await page.locator('#icsFileInputModal').setInputFiles(await download.path());
    await expect(page.locator('#confirmICSImportBtn')).toBeEnabled();
    await page.locator('#confirmICSImportBtn').click();
    await expect(form.locator('.summary')).toHaveValue('Projektbesprechung');
    await expect(form.locator('.startTime')).toHaveValue('10:00');
    await expect(form.locator('.endTime')).toHaveValue('11:30');
    await expect(form.locator('.timeZone')).toHaveValue('Europe/Berlin');
    await expect(form.locator('.description')).toHaveValue('Zeile 1\nZeile 2');
    await expect(form.locator('.reminderTime')).toHaveValue('60');
});

test('all-day export and reimport preserves inclusive end date', async ({ page }) => {
    await openGenerator(page);
    const form = page.locator('.eventForm').first();
    await fillEvent(form, 'Sommerfest', { allDay: true });
    const { download, content } = await downloadCalendar(page);
    expect(content).toContain('DTEND;VALUE=DATE:20270616');
    await page.locator('#importICSBtn').click();
    await page.locator('#icsFileInputModal').setInputFiles(await download.path());
    await expect(page.locator('#confirmICSImportBtn')).toBeEnabled();
    await page.locator('#confirmICSImportBtn').click();
    await expect(form.locator('.allDay')).toBeChecked();
    await expect(form.locator('.endDate')).toHaveValue('2027-06-15');
});

for (const timezone of ['UTC', 'floating']) {
    test('round trip preserves time in ' + timezone + ' independently of browser timezone', async ({ page }) => {
        await openGenerator(page);
        const form = page.locator('.eventForm').first();
        await fillEvent(form, 'Uhrzeit bleibt gleich', { timezone });
        const { download } = await downloadCalendar(page);
        await page.locator('#importICSBtn').click();
        await page.locator('#icsFileInputModal').setInputFiles(await download.path());
        await expect(page.locator('#confirmICSImportBtn')).toBeEnabled();
        await page.locator('#confirmICSImportBtn').click();
        await expect(form.locator('.startTime')).toHaveValue('10:00');
        await expect(form.locator('.endTime')).toHaveValue('11:30');
        await expect(form.locator('.timeZone')).toHaveValue(timezone);
    });
}

for (const [timezone, until] of [['Europe/Berlin', '20270715T215959Z'], ['America/New_York', '20270716T035959Z']]) {
test('recurring export uses a valid UTC UNTIL and imports its recurrence in ' + timezone, async ({ page }) => {
    await openGenerator(page);
    const form = page.locator('.eventForm').first();
    await fillEvent(form, 'Wöchentliche Besprechung', { timezone });
    await form.locator('.repeatType').selectOption('WEEKLY');
    await form.locator('label[for="weekday-tu-1"]').click();
    await form.locator('.repeatEndType[value="until"]').check();
    await form.locator('.repeatUntil').fill('2027-07-15');
    const { download, content } = await downloadCalendar(page);
    expect(content).toContain('UNTIL=' + until);
    await page.locator('#importICSBtn').click();
    await page.locator('#icsFileInputModal').setInputFiles(await download.path());
    await expect(page.locator('#confirmICSImportBtn')).toBeEnabled();
    await page.locator('#confirmICSImportBtn').click();
    await expect(form.locator('.repeatType')).toHaveValue('WEEKLY');
    await expect(form.locator('.weekday[value="TU"]')).toBeChecked();
    await expect(form.locator('.repeatUntil')).toHaveValue('2027-07-15');
});
}

test('draft restores multiple events, recurrence and escaped text and can be deleted', async ({ page }) => {
    await openGenerator(page);
    const form = page.locator('.eventForm').first();
    await fillEvent(form, '<img src=x onerror=alert(1)>');
    await form.locator('.repeatType').selectOption('WEEKLY');
    await form.locator('label[for="weekday-tu-1"]').click();
    await form.locator('.repeatInterval').fill('2');
    await page.locator('#addEvent').click();
    await page.locator('.eventForm').nth(1).locator('.summary').fill('Zweiter Termin');
    await expect(page.locator('#draftStatus')).toContainText('Entwurf lokal gespeichert');
    await page.reload();
    await expect(page.locator('#restoreDraft')).toBeVisible();
    await page.locator('#restoreDraft').click();
    await expect(page.locator('.eventForm')).toHaveCount(2);
    await expect(form.locator('.summary')).toHaveValue('<img src=x onerror=alert(1)>');
    await expect(form.locator('.repeatType')).toHaveValue('WEEKLY');
    await expect(form.locator('.repeatInterval')).toHaveValue('2');
    await expect(form.locator('.weekday[value="TU"]')).toBeChecked();
    await expect(page.locator('.eventForm').nth(1).locator('.summary')).toHaveValue('Zweiter Termin');
    await expect(page.locator('#eventsContainer img')).toHaveCount(0);
    await page.locator('#clearDraft').click();
    await expect(form.locator('.summary')).toHaveValue('<img src=x onerror=alert(1)>');
    await page.reload();
    await expect(page.locator('#restoreDraft')).toBeHidden();
    await expect(form.locator('.summary')).toHaveValue('');
});

test('invalid file cannot be downloaded by auto-repair', async ({ page }) => {
    await page.goto('/validator.html');
    const downloads = [];
    page.on('download', download => downloads.push(download));
    await page.locator('#icsFileInput').setInputFiles({ name: 'broken.ics', mimeType: 'text/calendar', buffer: Buffer.from('BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Fehler\nEND:VEVENT') });
    await page.locator('#validateButton').click();
    await expect(page.locator('#autoFixBtn')).toBeVisible();
    await page.locator('#autoFixBtn').click();
    await expect(page.locator('#validationResult')).toContainText('Kein Download');
    expect(downloads).toHaveLength(0);
});

test('invalid recurrence shows an actionable export error instead of silently failing', async ({ page }) => {
    await openGenerator(page);
    const form = page.locator('.eventForm').first();
    await fillEvent(form, 'Unvollständige Serie');
    await form.locator('.repeatType').selectOption('DAILY');
    await form.locator('.repeatEndType[value="until"]').check();
    await page.locator('#downloadICS').click();
    await expect(page.locator('.toast-body')).toContainText('Enddatum für die Wiederholung');
});

test('corrupt local draft does not break the generator and can be removed', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('ics-generator-draft-v1', '{broken JSON'));
    await openGenerator(page);
    await expect(page.locator('#draftStatus')).toContainText('nicht verfügbar');
    await page.locator('#clearDraft').click();
    await page.locator('.summary').first().fill('Neuer Entwurf');
    await expect(page.locator('#draftStatus')).toContainText('Entwurf lokal gespeichert');
});

test('storage quota failures remain visible while editing and exporting still work', async ({ page }) => {
    await page.addInitScript(() => {
        Storage.prototype.setItem = function () { throw new DOMException('Quota exceeded', 'QuotaExceededError'); };
    });
    await openGenerator(page);
    await fillEvent(page.locator('.eventForm').first(), 'Ohne Speicher');
    await expect(page.locator('#draftStatus')).toContainText('nicht gespeichert');
    const { content } = await downloadCalendar(page);
    expect(content).toContain('SUMMARY:Ohne Speicher');
});

test('repair exports only after the remaining content passes validation', async ({ page }) => {
    await page.goto('/validator.html');
    await page.locator('#icsFileInput').setInputFiles({ name: 'repairable.ics', mimeType: 'text/calendar', buffer: Buffer.from('BEGIN:VEVENT\nUID:repair@example.org\nDTSTAMP:20261208T100000Z\nDTSTART:20270615T100000Z\nEND:VEVENT') });
    await page.locator('#validateButton').click();
    await expect(page.locator('#autoFixBtn')).toBeVisible();
    const { content } = await downloadCalendar(page, '#autoFixBtn');
    expect(content).toContain('BEGIN:VCALENDAR');
    expect(content).toContain('VERSION:2.0');
    await expect(page.locator('#validationResult')).toContainText('Reparatur erfolgreich');
});
