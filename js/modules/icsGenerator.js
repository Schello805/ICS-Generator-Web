// ICS Generator Module

import { formatDate, formatDateTime, generateUID, escapeText, generateDTStamp } from './icsFormatter.js';
import { validateICS } from './icsValidator.js';
import { getTimezoneBlock } from './timezoneHelper.js';

/**
 * Generiert die RRULE gemäß RFC 5545
 */
const generateRRule = (repeatType, repeatInterval, repeatUntil, weekdays, monthType, monthDay, weekNumber, weekDay, allDay, timeZone) => {
    if (!repeatType || repeatType === 'none') return '';

    try {
        let rrule = 'RRULE:';
        const freq = repeatType.toUpperCase();
        
        // Validiere FREQ
        if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) {
            throw new Error('Invalid frequency');
        }
        
        rrule += `FREQ=${freq}`;

        if (repeatInterval && (!/^\d+$/.test(String(repeatInterval)) || Number(repeatInterval) < 1)) {
            throw new Error('Das Wiederholungsintervall muss eine positive ganze Zahl sein.');
        }

        // Füge Intervall hinzu
        if (repeatInterval && repeatInterval > 1) {
            rrule += `;INTERVAL=${repeatInterval}`;
        }

        // Füge Enddatum hinzu
        if (repeatUntil) {
            let until = repeatUntil.replace(/-/g, '');
            if (!allDay) {
                until += 'T235959';
                if (timeZone !== 'floating') {
                    const target = Date.parse(`${repeatUntil}T23:59:59Z`);
                    let instant = target;
                    const formatter = new Intl.DateTimeFormat('sv-SE', {
                        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
                        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
                    });
                    for (let attempt = 0; attempt < 3; attempt++) {
                        const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
                        const wallTime = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
                        instant += target - wallTime;
                    }
                    until = new Date(instant).toISOString().replace(/[-:]/g, '').replace('.000', '');
                }
            }
            rrule += `;UNTIL=${until}`;
        }

        // Füge Wochentage für wöchentliche Wiederholung hinzu
        if (freq === 'WEEKLY' && weekdays && weekdays.length > 0) {
            const days = weekdays.map(day => day.slice(0, 2).toUpperCase()).join(',');
            if (days) {
                rrule += `;BYDAY=${days}`;
            }
        }

        // Füge monatliche Regeln hinzu
        if (freq === 'MONTHLY') {
            if (monthType === 'BYMONTHDAY' && monthDay) {
                rrule += `;BYMONTHDAY=${monthDay}`;
            } else if (monthType === 'BYDAY' && weekNumber && weekDay) {
                const dayAbbr = weekDay.slice(0, 2).toUpperCase();
                rrule += `;BYDAY=${weekNumber}${dayAbbr}`;
            }
        }

        return rrule;
    } catch (error) {
        throw new Error('Wiederholungsregel konnte nicht erstellt werden: ' + error.message);
    }
};

function processAttachment(file) {
    return new Promise((resolve) => {
        if (!file) {
            resolve(null);
            return;
        }

        const reader = new FileReader();
        reader.onload = function(e) {
            const base64Data = e.target.result.split(',')[1];
            resolve({
                filename: file.name,
                mime: file.type || 'application/octet-stream',
                data: base64Data
            });
        };
        reader.readAsDataURL(file);
    });
}

/**
 * Funktion zum Erstellen der ICS-Datei
 */
export async function createICSCalendar(events) {
    try {
        const eventList = Array.from(events);
        let hasValidEvents = false;
        let icsContent = '';
        
        // Prüfe ob mindestens ein Event vorhanden ist
        if (eventList.length === 0) {
            throw new Error('Es wurde kein Termin gefunden.');
        }
        
        // Validiere und sammle alle Events
        const usedUIDs = new Set();
        const usedTimezones = new Set();
        for (const event of eventList) {
            // Pflichtfelder prüfen
            const summary = event.querySelector('.summary')?.value?.trim();
            const startDate = event.querySelector('.startDate')?.value;
            const endDate = event.querySelector('.endDate')?.value;
            const allDay = event.querySelector('.allDay')?.checked;
            const startTime = event.querySelector('.startTime')?.value;
            const endTime = event.querySelector('.endTime')?.value;
            const location = event.querySelector('.location')?.value?.trim();
            const description = event.querySelector('.description')?.value?.trim();
            const url = event.querySelector('.url')?.value?.trim();
            const repeatType = event.querySelector('.repeatType')?.value;
            const repeatInterval = event.querySelector('.repeatInterval')?.value;
            const repeatUntil = event.querySelector('.repeatUntil')?.value;
            const reminderTime = event.querySelector('.reminderTime')?.value;
            const timeZone = event.querySelector('.timeZone')?.value || 'Europe/Berlin';
            
            // UID prüfen/erzeugen
            let uid = event.getAttribute('data-uid');
            if (!uid) {
                uid = generateUID();
                event.setAttribute('data-uid', uid);
            }
            if (usedUIDs.has(uid)) {
                throw new Error('Doppelter Termin erkannt! Bitte ändern Sie einen der Termine.');
            }
            usedUIDs.add(uid);
            
            // Pflichtfeld-Validierung
            if (!summary) {
                throw new Error('Bitte geben Sie einen Titel ein!');
            }
            
            if (!startDate) {
                throw new Error('Bitte wählen Sie ein Startdatum!');
            }
            
            if (!endDate) {
                throw new Error('Bitte wählen Sie ein Enddatum!');
            }
            
            if (!allDay && (!startTime || !endTime)) {
                throw new Error('Bitte wählen Sie Start- und Endzeit!');
            }
            
            // ICS-Event-Block aufbauen
            icsContent += 'BEGIN:VEVENT\r\n';
            icsContent += `UID:${uid}\r\n`;
            icsContent += `DTSTAMP:${generateDTStamp()}\r\n`;
            
            // Ganztägig: DTEND auf Folgetag setzen (RFC 5545)
            if (allDay) {
                icsContent += `DTSTART;VALUE=DATE:${startDate.replace(/-/g, '')}\r\n`;
                // Folgetag des Enddatums berechnen (DTEND ist exklusiv)
                const nextDay = new Date(endDate + 'T00:00:00Z');
                nextDay.setUTCDate(nextDay.getUTCDate() + 1);
                const yyyy = nextDay.getUTCFullYear();
                const mm = String(nextDay.getUTCMonth() + 1).padStart(2, '0');
                const dd = String(nextDay.getUTCDate()).padStart(2, '0');
                icsContent += `DTEND;VALUE=DATE:${yyyy}${mm}${dd}\r\n`;
            } else {
                if (timeZone === 'floating') {
                    icsContent += `DTSTART:${startDate.replace(/-/g, '')}T${startTime.replace(':', '')}00\r\n`;
                    icsContent += `DTEND:${endDate.replace(/-/g, '')}T${endTime.replace(':', '')}00\r\n`;
                } else if (timeZone === 'UTC') {
                    icsContent += `DTSTART:${startDate.replace(/-/g, '')}T${startTime.replace(':', '')}00Z\r\n`;
                    icsContent += `DTEND:${endDate.replace(/-/g, '')}T${endTime.replace(':', '')}00Z\r\n`;
                } else {
                    icsContent += `DTSTART;TZID=${timeZone}:${startDate.replace(/-/g, '')}T${startTime.replace(':', '')}00\r\n`;
                    icsContent += `DTEND;TZID=${timeZone}:${endDate.replace(/-/g, '')}T${endTime.replace(':', '')}00\r\n`;
                    usedTimezones.add(timeZone);
                }
            }
            
            icsContent += `SUMMARY:${escapeText(summary)}\r\n`;
            if (description) icsContent += `DESCRIPTION:${escapeText(description)}\r\n`;
            if (location) icsContent += `LOCATION:${escapeText(location)}\r\n`;
            if (url) {
                // Ergänze Protokoll, falls es fehlt
                let urlOut = url;
                if (!/^https?:\/\//i.test(urlOut)) {
                    urlOut = 'https://' + urlOut;
                }
                icsContent += `URL:${urlOut}\r\n`;
            }
            
            // Wiederholung
            if (repeatType && repeatType !== 'none') {
                // --- Wöchentliche Wiederholung ---
                let weekdays = [];
                if (repeatType === 'WEEKLY') {
                    // Sammle alle aktivierten Wochentage (Checkboxen)
                    weekdays = Array.from(event.querySelectorAll('.weekday:checked')).map(cb => cb.value);
                    if (weekdays.length === 0) {
                        throw new Error('Bitte wählen Sie mindestens einen Wochentag für die wöchentliche Wiederholung aus.');
                    }
                } else {
                    weekdays = Array.from(event.querySelectorAll('.weekday:checked')).map(cb => cb.value);
                }
                const monthType = event.querySelector('.monthlyType')?.value;
                const weekNumber = event.querySelector('.monthlyType')?.value === 'BYDAY' ? event.querySelector('.monthlyWeekNumber')?.value : undefined;
                const weekDay = event.querySelector('.monthlyType')?.value === 'BYDAY' ? event.querySelector('.monthlyWeekDay')?.value : undefined;
                const monthDay = event.querySelector('.monthlyType')?.value === 'BYMONTHDAY' ? event.querySelector('.monthlyMonthDay')?.value : undefined;
                const repeatEndChoice = event.querySelector('.repeatEndType:checked')?.value;
                if (repeatEndChoice === 'until' && !repeatUntil) throw new Error('Bitte ein Enddatum für die Wiederholung auswählen.');
                const until = repeatEndChoice === 'never' ? '' : repeatUntil;
                const rrule = generateRRule(repeatType, repeatInterval, until, weekdays, monthType, monthDay, weekNumber, weekDay, allDay, timeZone);
                if (rrule) icsContent += `${rrule}\r\n`;
            }
            
            // Reminder
            let reminderMinutes = 0;
            
            if (reminderTime === 'custom_9am_day_before') {
                // Spezialfall: 9 Uhr am Vortag
                // Wir berechnen die Differenz zwischen Startzeit und "Vortag 09:00" in Minuten
                let startDt;
                if (allDay) {
                    // Bei ganztägig ist Startzeit quasi 00:00
                    startDt = new Date(`${startDate}T00:00:00`);
                } else {
                    startDt = new Date(`${startDate}T${startTime}:00`);
                }
                
                // Zielzeitpunkt: Gleicher Tag 09:00, dann minus 1 Tag
                // Wir klonen das Datum, um startDt nicht zu ändern
                const targetDt = new Date(startDt.getTime());
                targetDt.setHours(9, 0, 0, 0); // Setze auf 9:00 Uhr des Starttages
                targetDt.setDate(targetDt.getDate() - 1); // Gehe 1 Tag zurück
                
                // Differenz in Millisekunden
                const diffMs = startDt - targetDt;
                // Umrechnung in Minuten
                reminderMinutes = Math.floor(diffMs / (1000 * 60));
                
                // Falls der Termin VOR 9 Uhr am Vortag startet (theoretisch möglich bei rückwirkender Planung oder sehr seltsamen Inputs),
                // würde reminderMinutes negativ oder 0 sein. Trigger muss negativ sein für "vorher".
                // Aber VALARM TRIGGER Syntax mit Duration 'P' oder '-P'.
                // Unsere Logik unten schreibt `TRIGGER:-PT...`.
                // Also brauchen wir den positiven Wert "Minuten VOR Start".
                
                // Wenn diffMs positiv ist (Start ist NACH Vortag 9 Uhr), dann ist reminderMinutes > 0.
                // Das ist korrekt. Z.B. Start Sa 10:00. Vortag 9:00 = Fr 09:00. Diff = 25h = 1500 min.
                // TRIGGER:-PT1500M -> 1500 Min vor Start -> Fr 09:00.
                
            } else {
                reminderMinutes = parseInt(reminderTime);
            }

            if (reminderMinutes > 0) {
                icsContent += 'BEGIN:VALARM\r\n';
                icsContent += 'ACTION:DISPLAY\r\n';
                icsContent += `TRIGGER:-PT${reminderMinutes}M\r\n`;
                icsContent += 'DESCRIPTION:Reminder\r\n';
                icsContent += 'END:VALARM\r\n';
            }
            
            // Anhang
            const attachmentInput = event.querySelector('.attachment');
            const attachmentFile = attachmentInput?.files?.[0];
            if (attachmentFile) {
                const attachment = await processAttachment(attachmentFile);
                if (attachment) {
                    icsContent += `ATTACH;FMTTYPE=${attachment.mime}:data:${attachment.mime};base64,${attachment.data}\r\n`;
                }
            } else if (attachmentInput && attachmentInput.value) {
                // Wenn eine URL eingegeben wurde, als ATTACH exportieren
                let url = attachmentInput.value.trim();
                if (!/^https?:\/\//i.test(url)) {
                    url = 'https://' + url;
                }
                icsContent += `ATTACH:${url}\r\n`;
            }
            
            icsContent += 'END:VEVENT\r\n';
            hasValidEvents = true;
        }
        
        if (!hasValidEvents) {
            throw new Error('Kein gültiger Termin gefunden!');
        }
        
        // Timezone Definitionen voranstellen
        let timezoneBlocks = '';
        for (const tz of usedTimezones) {
            const block = getTimezoneBlock(tz);
            if (block) {
                timezoneBlocks += block + '\r\n';
            }
        }
        
        // ICS-Header/Footer
        icsContent = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//ICS Generator//NONSGML ICS Generator//DE\r\n' + timezoneBlocks + icsContent + 'END:VCALENDAR\r\n';
        
        // Nach dem Erstellen: ICS-Datei validieren
        const validation = validateICS(icsContent.replace(/\r\n/g, '\n'));
        if (validation.errors && validation.errors.length > 0) {
            throw new Error('ICS-Fehler: ' + validation.errors.join('<br>'));
        }
        if (validation.warnings && validation.warnings.length > 0) {
            // Optional: Warnungen können im aufrufenden Modul behandelt werden
        }
        return icsContent;
    } catch (error) {
        throw error;
    }
}

// --- Usability-Verbesserungen: Fokus und Scrollen ---
document.addEventListener('focusin', (e) => {
    if (e.target.classList.contains('is-invalid')) {
        e.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
});
