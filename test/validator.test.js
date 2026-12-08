import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateCalendar, parseContentLine } from '../js/modules/icsValidationCore.js';
import { getTimezoneBlock } from '../js/modules/timezoneHelper.js';

const event = ['BEGIN:VEVENT', 'UID:test@example.org', 'DTSTAMP:20261208T100000Z', 'DTSTART:20270615T100000Z', 'DTEND:20270615T110000Z', 'SUMMARY:Termin', 'END:VEVENT'];
const calendar = (lines = event, extra = []) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//DE', ...extra, ...lines, 'END:VCALENDAR'].join('\r\n');
const errors = content => validateCalendar(content).errors.join('\n');

test('minimal event may omit SUMMARY and DTEND but needs UID, DTSTAMP and DTSTART', () => {
    assert.deepEqual(validateCalendar(calendar(event.filter(line => !/^(SUMMARY|DTEND):/.test(line)))).errors, []);
    for (const field of ['UID', 'DTSTAMP', 'DTSTART']) {
        assert.match(errors(calendar(event.filter(line => !line.startsWith(field + ':')))), new RegExp(field));
    }
});

test('calendar checks VERSION, PRODID and outer boundaries exactly', () => {
    assert.match(errors(calendar().replace('VERSION:2.0\r\n', '')), /VERSION/);
    assert.match(errors(calendar().replace('VERSION:2.0', 'VERSION:1.0')), /VERSION/);
    assert.match(errors(calendar().replace('PRODID:-\/\/Test\/\/DE\r\n', '')), /PRODID/);
    assert.match(errors(calendar() + '\r\nX-EXTRA:value'), /enden/);
    assert.match(errors(calendar().replace('BEGIN:VCALENDAR', 'X-BEGIN:VCALENDAR')), /beginnen/);
    assert.match(errors(calendar() + '\r\n' + calendar()), /Genau eine/);
});

test('component stack rejects mismatched, unclosed and illegally nested components', () => {
    assert.match(errors(calendar().replace('END:VEVENT', 'END:VTODO')), /passt nicht/);
    assert.match(errors(calendar().replace('END:VEVENT\r\n', '')), /END:VEVENT/);
    assert.match(errors(calendar(['BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT10M', 'DESCRIPTION:Alarm', 'END:VALARM'])), /nicht erlaubt/);
    assert.match(errors(calendar().replace('SUMMARY:Termin', 'BEGIN:VEVENT\r\nEND:VEVENT')), /nicht erlaubt/);
});

test('duplicate single properties are errors; repeated text and recurrence exceptions are allowed', () => {
    assert.match(errors(calendar(event.toSpliced(2, 0, 'UID:second@example.org'))), /UID darf nur einmal/);
    assert.deepEqual(validateCalendar(calendar(event.toSpliced(3, 0, 'COMMENT:Erster', 'COMMENT:Zweiter'))).errors, []);
    const exception = event.map(line => line.startsWith('DTSTART') ? 'DTSTART:20270616T100000Z' : line).toSpliced(3, 0, 'RECURRENCE-ID:20270616T100000Z');
    assert.deepEqual(validateCalendar(calendar([...event, ...exception])).warnings, []);
});

for (const date of ['20270229T100000Z', '20271301T100000Z', '20270631T100000Z', '20270615T240000Z', '20270615T106000Z']) {
    test('rejects invalid real date/time ' + date, () => {
        assert.match(errors(calendar(event.map(line => line.startsWith('DTSTART:') ? 'DTSTART:' + date : line))), /ungültiges Kalenderdatum/);
    });
}

test('date types, exclusive all-day ends, timestamp UTC and durations are validated', () => {
    const allDay = calendar(event.map(line => line.startsWith('DTSTART:') ? 'DTSTART;VALUE=DATE:20270615' : line.startsWith('DTEND:') ? 'DTEND;VALUE=DATE:20270616' : line));
    assert.deepEqual(validateCalendar(allDay).errors, []);
    assert.match(errors(allDay.replace('DTEND;VALUE=DATE:20270616', 'DTEND;VALUE=DATE:20270615')), /nach DTSTART/);
    assert.match(errors(allDay.replace('DTEND;VALUE=DATE:20270616', 'DTEND:20270616T110000Z')), /Datentyp/);
    assert.match(errors(calendar().replace('DTSTAMP:20261208T100000Z', 'DTSTAMP:20261208T100000')), /UTC/);
    assert.match(errors(calendar().replace('DTEND:20270615T110000Z', 'DURATION:-PT1H')), /positive/);
    assert.match(errors(calendar().replace('SUMMARY:Termin', 'DURATION:PT1H')), /gemeinsam/);
    assert.deepEqual(validateCalendar(calendar().replace('DTEND:20270615T110000Z', 'DURATION:PT1H')).errors, []);
});

test('quoted parameters with semicolons and colons and folded lines are parsed correctly', () => {
    const property = parseContentLine('ATTENDEE;CN="Team: Planung; Büro":mailto:team@example.org');
    assert.equal(property.params.CN, 'Team: Planung; Büro');
    assert.equal(property.value, 'mailto:team@example.org');
    assert.deepEqual(validateCalendar(calendar().replace('SUMMARY:Termin', 'SUMMARY:Sehr langer\r\n Titel\r\nX-MY-PROPERTY:value')).errors, []);
});

test('TZID requires a matching valid timezone definition and cannot be combined with UTC', () => {
    const zoned = event.map(line => line.replace('DTSTART:20270615T100000Z', 'DTSTART;TZID=Europe/Berlin:20270615T100000').replace('DTEND:20270615T110000Z', 'DTEND;TZID=Europe/Berlin:20270615T110000'));
    const valid = calendar(zoned, [getTimezoneBlock('Europe/Berlin')]);
    assert.deepEqual(validateCalendar(valid).errors, []);
    assert.match(errors(calendar(zoned)), /VTIMEZONE-Definition/);
    assert.match(errors(valid.replace('DTSTART;TZID=Europe/Berlin:20270615T100000', 'DTSTART;TZID=Europe/Berlin:20270615T100000Z')), /TZID ist/);
    assert.match(errors(valid.replace('TZOFFSETTO:+0200', 'TZOFFSETTO:+2500')), /Offset/);
    assert.match(errors(calendar(event, ['BEGIN:VTIMEZONE', 'TZID:Empty', 'END:VTIMEZONE'])), /STANDARD oder DAYLIGHT/);
});

for (const rule of ['FREQ=INVALID', 'FREQ=DAILY;COUNT=0', 'FREQ=WEEKLY;INTERVAL=-2', 'FREQ=DAILY;UNTIL=20270620;COUNT=2', 'FREQ=WEEKLY;BYDAY=1MO', 'FREQ=MONTHLY;BYMONTHDAY=32', 'FREQ=DAILY;BYHOUR=24', 'FREQ=YEARLY;BYMONTH=0', 'FREQ=DAILY;BYSETPOS=1', 'FREQ=DAILY;UNTIL=20270614T100000Z']) {
    test('rejects invalid recurrence ' + rule, () => assert.notEqual(errors(calendar(event.toSpliced(5, 0, 'RRULE:' + rule))), ''));
}

test('recurrence UNTIL matches DATE, floating DATE-TIME or timezone-aware UTC', () => {
    assert.deepEqual(validateCalendar(calendar(event.toSpliced(5, 0, 'RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20270715T100000Z'))).errors, []);
    assert.match(errors(calendar(event.toSpliced(5, 0, 'RRULE:FREQ=DAILY;UNTIL=20270715'))), /UNTIL/);
    const floating = calendar(event.map(line => line.replace(/Z$/, '')).toSpliced(5, 0, 'RRULE:FREQ=DAILY;UNTIL=20270715T100000'));
    assert.deepEqual(validateCalendar(floating.replace('DTSTAMP:20261208T100000', 'DTSTAMP:20261208T100000Z')).errors, []);
});

test('alarm requirements and trigger types are checked', () => {
    const alarm = ['BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT30M', 'DESCRIPTION:Erinnerung', 'END:VALARM'];
    assert.deepEqual(validateCalendar(calendar(event.toSpliced(6, 0, ...alarm))).errors, []);
    assert.match(errors(calendar(event.toSpliced(6, 0, ...alarm.filter(line => !line.startsWith('DESCRIPTION:'))))), /DESCRIPTION/);
    assert.match(errors(calendar(event.toSpliced(6, 0, ...alarm.map(line => line.startsWith('TRIGGER:') ? 'TRIGGER;VALUE=DATE-TIME:20270615T090000' : line)))), /Absoluter TRIGGER/);
    assert.match(errors(calendar(event.toSpliced(6, 0, ...alarm.toSpliced(3, 0, 'REPEAT:2')))), /gemeinsam/);
});

test('auto-repair adds only safe wrapper defaults and leaves semantic errors blocking export', async () => {
    globalThis.document = { querySelectorAll: () => [], querySelector: () => null };
    const { fixICSContent } = await import('../js/modules/icsValidator.js');
    assert.deepEqual(validateCalendar(fixICSContent(event.join('\n'))).errors, []);
    assert.match(errors(fixICSContent('BEGIN:VEVENT\nSUMMARY:Ungültig\nEND:VEVENT')), /UID/);
});
