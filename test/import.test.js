import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.document = { addEventListener() {} };
const { parseICSEvents, parseICSDateTime, getDisplayEndDate, getDisplayUntilDate } = await import('../js/modules/icsImport.js');

test('import unfolds lines and preserves explicitly quoted TZID and floating time', () => {
    const [event] = parseICSEvents('BEGIN:VEVENT\r\nDTSTART;TZID="Europe/Berlin":20270615T100000\r\nSUMMARY:Ein langer\r\n  Titel\r\nEND:VEVENT');
    assert.equal(event.TZID, 'Europe/Berlin');
    assert.equal(event.SUMMARY, 'Ein langer Titel');
    const [floating] = parseICSEvents('BEGIN:VEVENT\nDTSTART:20270615T100000\nEND:VEVENT');
    assert.equal(floating.TZID, 'floating');
});

test('UTC import keeps wall time in the selected UTC zone, not the browser zone', () => {
    assert.deepEqual(parseICSDateTime('20270615T003000Z'), { date: '20270615', time: '00:30' });
    const [event] = parseICSEvents('BEGIN:VEVENT\nDTSTART:20270615T003000Z\nEND:VEVENT');
    assert.equal(event.TZID, 'UTC');
});

test('recurrence UNTIL is shown as a date in the event timezone', () => {
    assert.equal(getDisplayUntilDate('20270716T035959Z', 'America/New_York'), '2027-07-15');
    assert.equal(getDisplayUntilDate('20270715T215959Z', 'Europe/Berlin'), '2027-07-15');
    assert.equal(getDisplayUntilDate('20270715', 'floating'), '2027-07-15');
});

test('all-day exclusive end is converted once to inclusive form date across month and year boundaries', () => {
    assert.equal(getDisplayEndDate({ DTSTART: '20271231', DTEND: '20280101' }), '2027-12-31');
    assert.equal(getDisplayEndDate({ DTSTART: '20280229', DTEND: '20280301' }), '2028-02-29');
    assert.equal(getDisplayEndDate({ DTSTART: '20270615T100000Z', DTEND: '20270616T110000Z' }), '2027-06-16');
    assert.equal(getDisplayEndDate({ DTSTART: '20270615' }), '2027-06-15');
});
