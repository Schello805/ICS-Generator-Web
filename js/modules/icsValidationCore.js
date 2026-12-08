import { MAX_ICS_FILE_BYTES } from './security.js';

const parents = {
    VCALENDAR: [null], VEVENT: ['VCALENDAR'], VTODO: ['VCALENDAR'],
    VJOURNAL: ['VCALENDAR'], VFREEBUSY: ['VCALENDAR'], VTIMEZONE: ['VCALENDAR'],
    VALARM: ['VEVENT', 'VTODO'], STANDARD: ['VTIMEZONE'], DAYLIGHT: ['VTIMEZONE']
};
const knownProperties = new Set(('VERSION PRODID CALSCALE METHOD UID DTSTAMP DTSTART DTEND SUMMARY DESCRIPTION LOCATION RRULE ACTION TRIGGER DURATION ATTACH ATTENDEE CATEGORIES CLASS COMMENT CONTACT CREATED EXDATE GEO LAST-MODIFIED ORGANIZER PRIORITY RDATE RECURRENCE-ID RELATED-TO RESOURCES SEQUENCE STATUS TRANSP URL TZID TZNAME TZOFFSETFROM TZOFFSETTO TZURL DUE COMPLETED PERCENT-COMPLETE FREEBUSY REPEAT REQUEST-STATUS COLOR NAME REFRESH-INTERVAL SOURCE IMAGE').split(' '));
const weekdays = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

function splitOutsideQuotes(value, delimiter) {
    let quoted = false;
    const parts = [];
    let start = 0;
    for (let index = 0; index < value.length; index++) {
        if (value[index] === '"') quoted = !quoted;
        if (!quoted && value[index] === delimiter) {
            parts.push(value.slice(start, index));
            start = index + 1;
        }
    }
    parts.push(value.slice(start));
    return parts;
}

export function parseContentLine(line) {
    const parts = splitOutsideQuotes(line, ':');
    if (parts.length < 2) return null;
    const [name, ...parameters] = splitOutsideQuotes(parts.shift(), ';');
    const params = Object.create(null);
    for (const parameter of parameters) {
        const separator = parameter.indexOf('=');
        if (separator <= 0) return null;
        const key = parameter.slice(0, separator).toUpperCase();
        if (Object.hasOwn(params, key)) return null;
        params[key] = parameter.slice(separator + 1).replace(/^"(.*)"$/, '$1');
    }
    return { name: name.toUpperCase(), params, value: parts.join(':') };
}

export function parseCalendarDate(value, dateOnly = false) {
    const match = String(value).match(dateOnly ? /^(\d{4})(\d{2})(\d{2})$/ : /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
    if (!match) return null;
    const [, year, month, day, hour = '0', minute = '0', second = '0', utc] = match;
    const date = new Date(0);
    date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
    date.setUTCHours(Number(hour), Number(minute), Math.min(Number(second), 59), 0);
    if (Number(year) < 1 || date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 ||
        date.getUTCDate() !== Number(day) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 60) return null;
    return { dateOnly, utc: Boolean(utc), timestamp: date.getTime(), value };
}

function validDuration(value, positive = false) {
    if (!/^[+-]?P(?:\d+W|\d+D(?:T(?:\d+H(?:\d+M)?(?:\d+S)?|\d+M(?:\d+S)?|\d+S))?|T(?:\d+H(?:\d+M)?(?:\d+S)?|\d+M(?:\d+S)?|\d+S))$/.test(value)) return false;
    return !positive || (!value.startsWith('-') && /[1-9]/.test(value));
}

function checkRule(property, start, context, errors, observance = false) {
    if (!start) errors.push(`${context}: RRULE benötigt DTSTART.`);
    const rules = Object.create(null);
    for (const part of property.value.split(';')) {
        const match = part.match(/^([A-Z]+)=(.+)$/i);
        if (!match) {
            errors.push(`${context}: Ungültige RRULE-Syntax.`);
            continue;
        }
        const key = match[1].toUpperCase();
        if (Object.hasOwn(rules, key)) errors.push(`${context}: RRULE enthält ${key} mehrfach.`);
        rules[key] = match[2].toUpperCase();
    }
    const frequencies = ['SECONDLY', 'MINUTELY', 'HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
    if (!frequencies.includes(rules.FREQ)) errors.push(`${context}: RRULE benötigt eine gültige FREQ.`);
    for (const key of ['COUNT', 'INTERVAL']) {
        if (rules[key] && (!/^\d+$/.test(rules[key]) || Number(rules[key]) < 1 || Number(rules[key]) > 2147483647)) {
            errors.push(`${context}: RRULE ${key} muss eine positive ganze Zahl sein.`);
        }
    }
    if (rules.COUNT && rules.UNTIL) errors.push(`${context}: RRULE darf COUNT und UNTIL nicht kombinieren.`);
    const ranges = { BYSECOND: [0, 60], BYMINUTE: [0, 59], BYHOUR: [0, 23], BYMONTH: [1, 12], BYMONTHDAY: [-31, 31], BYYEARDAY: [-366, 366], BYWEEKNO: [-53, 53], BYSETPOS: [-366, 366] };
    for (const [key, [minimum, maximum]] of Object.entries(ranges)) {
        if (!rules[key]) continue;
        if (rules[key].split(',').some(value => !/^[+-]?\d+$/.test(value) || Number(value) < minimum || Number(value) > maximum || (minimum < 0 && Number(value) === 0))) {
            errors.push(`${context}: RRULE ${key} enthält Werte außerhalb des gültigen Bereichs.`);
        }
    }
    if (rules.BYDAY) {
        for (const day of rules.BYDAY.split(',')) {
            const match = day.match(/^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/);
            if (!match || (match[1] && (Number(match[1]) === 0 || Math.abs(Number(match[1])) > 53 ||
                !['MONTHLY', 'YEARLY'].includes(rules.FREQ) || Boolean(rules.BYWEEKNO)))) {
                errors.push(`${context}: RRULE BYDAY enthält einen ungültigen Wochentag oder eine unzulässige Position.`);
            }
        }
    }
    if (rules.WKST && !weekdays.includes(rules.WKST)) errors.push(`${context}: Ungültiger RRULE-Wochenbeginn WKST.`);
    if (rules.BYMONTHDAY && rules.FREQ === 'WEEKLY') errors.push(`${context}: BYMONTHDAY ist bei WEEKLY nicht erlaubt.`);
    if (rules.BYWEEKNO && rules.FREQ !== 'YEARLY') errors.push(`${context}: BYWEEKNO ist nur bei YEARLY erlaubt.`);
    if (rules.BYYEARDAY && ['DAILY', 'WEEKLY', 'MONTHLY'].includes(rules.FREQ)) errors.push(`${context}: BYYEARDAY passt nicht zur FREQ.`);
    if (rules.BYSETPOS && !Object.keys(rules).some(key => key.startsWith('BY') && key !== 'BYSETPOS')) errors.push(`${context}: BYSETPOS benötigt eine weitere BY-Regel.`);
    for (const key of Object.keys(rules)) {
        if (!['FREQ', 'COUNT', 'INTERVAL', 'UNTIL', 'BYDAY', 'WKST', ...Object.keys(ranges)].includes(key)) errors.push(`${context}: Unbekannter RRULE-Teil ${key}.`);
    }
    if (!start) return;
    const dateOnly = start.params.VALUE?.toUpperCase() === 'DATE';
    if (dateOnly && ['BYSECOND', 'BYMINUTE', 'BYHOUR'].some(key => rules[key])) errors.push(`${context}: Zeitregeln sind für ein DTSTART vom Typ DATE nicht erlaubt.`);
    if (rules.UNTIL) {
        const until = parseCalendarDate(rules.UNTIL, dateOnly);
        const needsUTC = observance || Boolean(start.params.TZID) || start.value.endsWith('Z');
        if (!until || (!dateOnly && until.utc !== needsUTC)) errors.push(`${context}: RRULE UNTIL muss zum DTSTART-Datentyp passen${needsUTC ? ' und in UTC (Z) vorliegen' : ''}.`);
        const beginning = parseCalendarDate(start.value, dateOnly);
        if (until && beginning && !start.params.TZID && until.timestamp < beginning.timestamp) errors.push(`${context}: RRULE UNTIL liegt vor DTSTART.`);
    }
}

export function validateCalendar(content) {
    const errors = [];
    const warnings = [];
    if (typeof content !== 'string' || content.length > MAX_ICS_FILE_BYTES || new TextEncoder().encode(content).byteLength > MAX_ICS_FILE_BYTES) {
        return { errors: ['Die ICS-Datei darf maximal 2 MiB groß sein.'], warnings };
    }
    const lines = [];
    for (const line of content.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
        if (/^[ \t]/.test(line) && lines.length) lines[lines.length - 1] += line.slice(1);
        else if (line !== '') lines.push(line);
    }
    if (lines[0]?.toUpperCase() !== 'BEGIN:VCALENDAR') errors.push('Datei muss mit "BEGIN:VCALENDAR" beginnen.');
    if (lines.at(-1)?.toUpperCase() !== 'END:VCALENDAR') errors.push('Datei muss mit "END:VCALENDAR" enden.');
    const stack = [];
    const components = [];
    for (const [index, line] of lines.entries()) {
        const context = `(Zeile ${index + 1})`;
        const property = parseContentLine(line);
        if (!property) {
            errors.push(`${context}: Ungültige Syntax in "${line.slice(0, 80)}".`);
            continue;
        }
        if (property.name === 'BEGIN') {
            const name = property.value.toUpperCase();
            const parent = stack.at(-1) ?? null;
            if (parents[name] && !parents[name].includes(parent?.name ?? null)) errors.push(`${context}: ${name} ist in ${parent?.name ?? 'der Wurzel'} nicht erlaubt.`);
            if (!parents[name]) warnings.push(`${context}: Unbekannte Komponente ${name}; ihre Pflichtfelder werden nicht vollständig geprüft.`);
            const component = { name, parent, props: [], children: [], context };
            parent?.children.push(component);
            components.push(component);
            stack.push(component);
        } else if (property.name === 'END') {
            if (stack.at(-1)?.name !== property.value.toUpperCase()) errors.push(`${context}: END:${property.value} passt nicht zu BEGIN:${stack.at(-1)?.name ?? '(fehlt)'}.`);
            else stack.pop();
        } else {
            if (!stack.length) errors.push(`${context}: Property ${property.name} steht außerhalb einer Komponente.`);
            else stack.at(-1).props.push(property);
            if (!knownProperties.has(property.name) && !property.name.startsWith('X-')) warnings.push(`${context}: Unbekannte Property "${property.name}"`);
            if (!/^[A-Z0-9-]+$/.test(property.name)) errors.push(`${context}: Ungültiger Property-Name "${property.name}".`);
        }
    }
    for (const component of stack) errors.push(`${component.context}: END:${component.name} fehlt.`);
    const calendars = components.filter(component => component.name === 'VCALENDAR');
    if (calendars.length !== 1) errors.push('Genau eine VCALENDAR-Komponente ist erforderlich.');
    const zones = new Set();
    const eventKeys = new Set();
    const get = (component, name) => component?.props.find(property => property.name === name);
    const requireProperty = (component, name) => {
        if (!get(component, name)?.value) errors.push(`${component.context} ${component.name}: Pflichtfeld ${name} fehlt oder ist leer.`);
    };
    for (const component of components) {
        if (component.name !== 'VTIMEZONE') continue;
        const zone = get(component, 'TZID')?.value;
        if (zones.has(zone)) errors.push(`VTIMEZONE: TZID ${zone} ist mehrfach definiert.`);
        if (zone) zones.add(zone);
    }
    for (const component of components) {
        const { name, context } = component;
        const singleton = name === 'VCALENDAR' ? ['VERSION', 'PRODID', 'METHOD', 'CALSCALE'] :
            ['UID', 'DTSTAMP', 'DTSTART', 'DTEND', 'DUE', 'DURATION', 'SUMMARY', 'RECURRENCE-ID', 'TZID', 'ACTION', 'TRIGGER', 'REPEAT', 'TZOFFSETFROM', 'TZOFFSETTO'];
        for (const propertyName of singleton) {
            if (component.props.filter(property => property.name === propertyName).length > 1) errors.push(`${context} ${name}: ${propertyName} darf nur einmal vorkommen.`);
        }
        if (component.props.filter(property => property.name === 'RRULE').length > 1) warnings.push(`${context}: Mehrere RRULE pro Komponente haben ein undefiniertes Wiederholungsverhalten.`);
        if (name === 'VCALENDAR') {
            requireProperty(component, 'VERSION');
            requireProperty(component, 'PRODID');
            if (get(component, 'VERSION') && get(component, 'VERSION').value !== '2.0') errors.push('VERSION muss 2.0 sein.');
            if (!component.children.length) errors.push('VCALENDAR muss mindestens eine Kalenderkomponente enthalten.');
        }
        if (['VEVENT', 'VTODO', 'VJOURNAL', 'VFREEBUSY'].includes(name)) {
            requireProperty(component, 'UID');
            requireProperty(component, 'DTSTAMP');
        }
        if (name === 'VEVENT') {
            if (!get(component.parent, 'METHOD')) requireProperty(component, 'DTSTART');
            const key = get(component, 'UID')?.value + '\0' + (get(component, 'RECURRENCE-ID')?.value ?? '');
            if (eventKeys.has(key)) warnings.push(`${context}: Mehrere VEVENT mit derselben UID und RECURRENCE-ID gefunden; möglicherweise doppelte Termine oder mehrere Revisionen.`);
            eventKeys.add(key);
        }
        if (name === 'VTIMEZONE') {
            requireProperty(component, 'TZID');
            if (!component.children.some(child => ['STANDARD', 'DAYLIGHT'].includes(child.name))) errors.push(`${context}: VTIMEZONE benötigt STANDARD oder DAYLIGHT.`);
        }
        if (['STANDARD', 'DAYLIGHT'].includes(name)) {
            for (const field of ['DTSTART', 'TZOFFSETFROM', 'TZOFFSETTO']) requireProperty(component, field);
            const start = get(component, 'DTSTART');
            if (start && (start.value.endsWith('Z') || start.params.TZID || start.params.VALUE === 'DATE')) errors.push(`${context}: ${name} DTSTART muss eine lokale DATE-TIME ohne TZID sein.`);
        }
        if (name === 'VALARM') {
            requireProperty(component, 'ACTION');
            requireProperty(component, 'TRIGGER');
            const action = get(component, 'ACTION')?.value.toUpperCase();
            if (action === 'DISPLAY' || action === 'EMAIL') requireProperty(component, 'DESCRIPTION');
            if (action === 'EMAIL') {
                requireProperty(component, 'SUMMARY');
                requireProperty(component, 'ATTENDEE');
            }
            if (Boolean(get(component, 'REPEAT')) !== Boolean(get(component, 'DURATION'))) errors.push(`${context}: VALARM REPEAT und DURATION müssen gemeinsam vorliegen.`);
            if (get(component, 'REPEAT') && !/^\d+$/.test(get(component, 'REPEAT').value)) errors.push(`${context}: VALARM REPEAT muss eine nichtnegative ganze Zahl sein.`);
        }
        for (const property of component.props) {
            if (['DTSTART', 'DTEND', 'DUE', 'DTSTAMP', 'CREATED', 'LAST-MODIFIED', 'COMPLETED', 'RECURRENCE-ID', 'RDATE', 'EXDATE'].includes(property.name)) {
                const dateOnly = property.params.VALUE?.toUpperCase() === 'DATE';
                if (property.params.VALUE && !['DATE', 'DATE-TIME', 'PERIOD'].includes(property.params.VALUE.toUpperCase())) errors.push(`${context}: ${property.name} hat einen ungültigen VALUE-Typ.`);
                if (property.params.VALUE?.toUpperCase() === 'PERIOD') {
                    if (property.name !== 'RDATE') errors.push(`${context}: VALUE=PERIOD ist hier nur für RDATE erlaubt.`);
                    else warnings.push(`${context}: RDATE-PERIOD wird noch nicht vollständig geprüft.`);
                    continue;
                }
                for (const value of ['RDATE', 'EXDATE'].includes(property.name) ? property.value.split(',') : [property.value]) {
                    const parsed = parseCalendarDate(value, dateOnly);
                    if (!parsed) errors.push(`${context}: ${property.name} enthält ein ungültiges Kalenderdatum oder eine ungültige Uhrzeit.`);
                    if (['DTSTAMP', 'CREATED', 'LAST-MODIFIED', 'COMPLETED'].includes(property.name) && (!parsed?.utc || dateOnly)) errors.push(`${context}: ${property.name} muss eine UTC DATE-TIME mit Z sein.`);
                    if (property.params.TZID && (dateOnly || parsed?.utc)) errors.push(`${context}: TZID ist bei DATE oder UTC nicht erlaubt.`);
                }
                if (property.params.TZID && !zones.has(property.params.TZID)) errors.push(`${context}: TZID ${property.params.TZID} hat keine passende VTIMEZONE-Definition.`);
            }
            if (property.name === 'RRULE') checkRule(property, get(component, 'DTSTART'), context, errors, ['STANDARD', 'DAYLIGHT'].includes(name));
            if (property.name === 'DURATION' && !validDuration(property.value, true)) errors.push(`${context}: DURATION muss eine positive RFC-5545-Dauer sein.`);
            if (['TZOFFSETFROM', 'TZOFFSETTO'].includes(property.name) && (!/^[+-](?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?$/.test(property.value) || /^-0000(?:00)?$/.test(property.value))) errors.push(`${context}: Ungültiger Zeitzonen-Offset ${property.name}.`);
            if (property.name === 'TRIGGER') {
                if (property.params.VALUE && !['DURATION', 'DATE-TIME'].includes(property.params.VALUE.toUpperCase())) errors.push(`${context}: TRIGGER hat einen ungültigen VALUE-Typ.`);
                if (property.params.VALUE?.toUpperCase() === 'DATE-TIME') {
                    if (!parseCalendarDate(property.value)?.utc || property.params.RELATED) errors.push(`${context}: Absoluter TRIGGER muss UTC sein und darf kein RELATED enthalten.`);
                } else if (!validDuration(property.value)) errors.push(`${context}: Ungültiger relativer TRIGGER.`);
                if (property.params.RELATED && !['START', 'END'].includes(property.params.RELATED.toUpperCase())) errors.push(`${context}: TRIGGER RELATED muss START oder END sein.`);
                if (property.params.RELATED?.toUpperCase() === 'END' && !get(component.parent, 'DTEND') && !get(component.parent, 'DUE') && !get(component.parent, 'DURATION')) errors.push(`${context}: TRIGGER RELATED=END benötigt ein Terminende.`);
            }
        }
        const start = get(component, 'DTSTART');
        const end = get(component, name === 'VTODO' ? 'DUE' : 'DTEND');
        const duration = get(component, 'DURATION');
        if (end && duration) errors.push(`${context}: DTEND/DUE und DURATION dürfen nicht gemeinsam vorkommen.`);
        if (duration && ['VEVENT', 'VTODO'].includes(name) && !start) errors.push(`${context}: DURATION benötigt DTSTART.`);
        if (start && end) {
            const startDateOnly = start.params.VALUE?.toUpperCase() === 'DATE';
            const endDateOnly = end.params.VALUE?.toUpperCase() === 'DATE';
            const beginning = parseCalendarDate(start.value, startDateOnly);
            const ending = parseCalendarDate(end.value, endDateOnly);
            if (startDateOnly !== endDateOnly) errors.push(`${context}: DTSTART und DTEND/DUE müssen denselben Datentyp haben.`);
            if (beginning && ending && startDateOnly === endDateOnly && start.params.TZID === end.params.TZID && beginning.utc === ending.utc && ending.timestamp <= beginning.timestamp) errors.push(`${context}: DTEND/DUE muss nach DTSTART liegen (bei Ganztag exklusiv).`);
        }
        if (start?.params.VALUE?.toUpperCase() === 'DATE' && duration && /T/.test(duration.value)) errors.push(`${context}: Ganztägige Termine benötigen eine DURATION in Tagen oder Wochen.`);
        for (const property of component.props.filter(property => ['EXDATE', 'RDATE', 'RECURRENCE-ID'].includes(property.name))) {
            if (start && property.params.VALUE !== 'PERIOD' && (property.params.VALUE?.toUpperCase() === 'DATE') !== (start.params.VALUE?.toUpperCase() === 'DATE')) errors.push(`${context}: ${property.name} muss denselben Datentyp wie DTSTART haben.`);
        }
    }
    return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}
