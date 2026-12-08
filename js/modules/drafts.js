import { duplicateEvent } from './eventManager.js';
import { toggleDateTimeFields } from './dateTimeManager.js';

export const DRAFT_KEY = 'ics-generator-draft-v1';
const MAX_DRAFT_BYTES = 1024 * 1024;
const fields = ['summary', 'startDate', 'endDate', 'allDay', 'startTime', 'endTime', 'location', 'description',
    'repeatType', 'repeatInterval', 'weekday', 'monthlyType', 'monthlyMonthDay', 'monthlyWeekNumber',
    'monthlyWeekDay', 'repeatEndType', 'repeatUntil', 'timeZone', 'reminderTime', 'url', 'attachment'];

export function readDraft(raw) {
    if (!raw) return null;
    if (new TextEncoder().encode(raw).byteLength > MAX_DRAFT_BYTES) throw new Error('Der lokale Entwurf ist zu groß.');
    const draft = JSON.parse(raw);
    if (draft?.version !== 1 || !Number.isFinite(draft.savedAt) || !Array.isArray(draft.events) || draft.events.length > 100) throw new Error('Der lokale Entwurf hat ein ungültiges Format.');
    for (const event of draft.events) {
        if (!event || typeof event !== 'object' || (event.uid !== null && typeof event.uid !== 'string')) throw new Error('Ungültiger Termin im Entwurf.');
        for (const field of fields) {
            if (!Array.isArray(event[field]) || event[field].length > 20 || event[field].some(input => !input || typeof input.value !== 'string' || typeof input.checked !== 'boolean')) throw new Error('Ungültiges Feld im Entwurf.');
        }
    }
    return draft;
}

export function captureDraft(container) {
    return {
        version: 1,
        savedAt: Date.now(),
        events: Array.from(container.querySelectorAll('.eventForm'), form => {
            const event = { uid: form.getAttribute('data-uid') };
            for (const field of fields) {
                event[field] = Array.from(form.querySelectorAll('.' + field))
                    .filter(input => input.type !== 'file')
                    .map(input => ({ value: input.value, checked: Boolean(input.checked) }));
            }
            return event;
        })
    };
}

export function initializeDrafts() {
    const container = document.getElementById('eventsContainer');
    const status = document.getElementById('draftStatus');
    const recovery = document.getElementById('draftRecovery');
    const clearButton = document.getElementById('clearDraft');
    const restoreButton = document.getElementById('restoreDraft');
    if (!container || !status || !recovery || !clearButton || !restoreButton) return;
    let storage;
    let pending = null;
    let timer;
    let dirty = false;
    let restoring = false;
    let paused = false;
    try {
        storage = window.localStorage;
        pending = readDraft(storage.getItem(DRAFT_KEY));
        if (pending) {
            recovery.hidden = false;
            status.textContent = 'Lokaler Entwurf vom ' + new Date(pending.savedAt).toLocaleString('de-DE') + ' gefunden. Bitte wiederherstellen oder löschen.';
        }
    } catch (error) {
        paused = true;
        status.textContent = 'Lokaler Entwurf nicht verfügbar. Ungültige gespeicherte Daten können mit „Entwurf löschen“ entfernt werden.';
    }
    function save() {
        clearTimeout(timer);
        if (!dirty || pending || restoring || paused) return;
        try {
            const serialized = JSON.stringify(captureDraft(container));
            readDraft(serialized);
            storage.setItem(DRAFT_KEY, serialized);
            dirty = false;
            status.textContent = 'Entwurf lokal gespeichert (' + new Date().toLocaleTimeString('de-DE') + ').';
        } catch (error) {
            status.textContent = 'Entwurf konnte nicht gespeichert werden. Bitte die ICS-Datei herunterladen, um Ihre Eingaben zu sichern.';
        }
    }
    function scheduleSave() {
        if (restoring || paused) return;
        dirty = true;
        clearTimeout(timer);
        timer = setTimeout(save, 400);
    }
    const observer = new MutationObserver(changes => {
        if (changes.some(change => [...change.addedNodes, ...change.removedNodes].some(node => node.nodeType === 1 && (node.matches('.card') || node.querySelector('.eventForm'))))) scheduleSave();
    });
    const observe = () => observer.observe(container, { childList: true, subtree: true });
    observe();
    container.addEventListener('input', scheduleSave);
    container.addEventListener('change', scheduleSave);
    container.addEventListener('click', event => {
        if (event.target.closest('.clearAttachment')) scheduleSave();
    });
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') save();
    });
    clearButton.addEventListener('click', () => {
        clearTimeout(timer);
        try {
            storage = window.localStorage;
            storage.removeItem(DRAFT_KEY);
            pending = null;
            dirty = false;
            paused = false;
            recovery.hidden = true;
            status.textContent = 'Lokaler Entwurf gelöscht. Aktuelle Eingaben bleiben sichtbar und werden erst bei der nächsten Änderung wieder gespeichert.';
        } catch (error) {
            status.textContent = 'Der lokale Speicher ist gesperrt. Bitte gespeicherte Website-Daten in den Browser-Einstellungen löschen.';
        }
    });
    restoreButton.addEventListener('click', () => {
        if (!pending) return;
        if (dirty && !window.confirm('Aktuelle Eingaben durch den gespeicherten Entwurf ersetzen?')) return;
        restoring = true;
        observer.disconnect();
        clearTimeout(timer);
        try {
            container.replaceChildren();
            for (const event of pending.events) {
                const form = duplicateEvent()?.querySelector('.eventForm');
                if (!form) throw new Error('Termin konnte nicht wiederhergestellt werden.');
                for (const field of fields) {
                    const inputs = form.querySelectorAll('.' + field);
                    event[field].forEach((saved, index) => {
                        const input = inputs[index];
                        if (!input || input.type === 'file') return;
                        if (input.tagName === 'SELECT' && !Array.from(input.options).some(option => option.value === saved.value)) {
                            const option = document.createElement('option');
                            option.value = saved.value;
                            option.textContent = saved.value;
                            input.appendChild(option);
                        }
                        if (input.type !== 'checkbox' && input.type !== 'radio') input.value = saved.value;
                        input.checked = saved.checked;
                    });
                }
                if (event.uid) form.setAttribute('data-uid', event.uid);
                toggleDateTimeFields(form);
                form.querySelector('.repeatType')?.dispatchEvent(new Event('change', { bubbles: true }));
            }
            pending = null;
            dirty = false;
            recovery.hidden = true;
            status.textContent = 'Entwurf wiederhergestellt. Weitere Änderungen werden automatisch lokal gespeichert.';
        } catch (error) {
            status.textContent = 'Entwurf konnte nicht vollständig wiederhergestellt werden. Die gespeicherte Kopie bleibt erhalten.';
        } finally {
            restoring = false;
            observe();
        }
    });
}
