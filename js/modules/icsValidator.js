/**
 * ICS Validator Module
 * Der Validator überprüft ICS-Dateien auf Konformität mit dem RFC 5545 Standard.
 * Die zustandsfreie Prüfung liegt in icsValidationCore.js.
 */

import { escapeHTML, assertICSFileSize, MAX_ICS_FILE_BYTES } from './security.js';
import { validateCalendar } from './icsValidationCore.js';

export function initializeValidator() {
    console.log('Initialisiere Validator...');

    const fileInput = document.getElementById('icsFileInput');
    const validateButton = document.getElementById('validateButton');
    const resultDiv = document.getElementById('validationResult');
    const fileContentPre = document.getElementById('fileContent');
    const dropZone = document.getElementById('dropZone');
    
    // Auto-Reparatur Container (wird dynamisch erzeugt, falls nicht vorhanden)
    let fixContainer = document.getElementById('fixContainer');
    if (!fixContainer) {
        fixContainer = document.createElement('div');
        fixContainer.id = 'fixContainer';
        fixContainer.className = 'mt-3 d-none';
        fixContainer.innerHTML = `
            <div class="alert alert-info">
                <h5><i class="fas fa-tools"></i> Automatische Reparatur möglich</h5>
                <p>Der Validator hat Probleme gefunden, die automatisch behoben werden können.</p>
                <button id="autoFixBtn" class="btn btn-sm btn-success">
                    <i class="fas fa-magic"></i> Jetzt reparieren & herunterladen
                </button>
            </div>
        `;
        // Füge es nach dem ResultDiv ein
        if (resultDiv && resultDiv.parentNode) {
            resultDiv.parentNode.insertBefore(fixContainer, resultDiv.nextSibling);
        }
    }
    const autoFixBtn = document.getElementById('autoFixBtn');

    console.log('Gefundene Elemente:', { fileInput, validateButton, resultDiv, fileContentPre, dropZone });

    if (!fileInput || !validateButton || !resultDiv || !fileContentPre) {
        console.error('Erforderliche Elemente nicht gefunden');
        return;
    }

    // Auto-Fix Event Listener
    if (autoFixBtn) {
        autoFixBtn.addEventListener('click', async () => {
            const currentContent = fileContentPre.textContent;
            const fixedContent = fixICSContent(currentContent);
            
            fileContentPre.textContent = fixedContent;
            const result = validateICS(fixedContent);
            if (result.errors.length) {
                showValidationMessage('Die Datei konnte nicht vollständig repariert werden. Kein Download.<ul>' + result.errors.map(error => `<li>${escapeHTML(error)}</li>`).join('') + '</ul>', 'danger');
                return;
            }
            showValidationMessage(result.warnings.length ? 'Reparatur erfolgreich. Hinweise:<ul>' + result.warnings.map(warning => `<li>${escapeHTML(warning)}</li>`).join('') + '</ul>' : 'Reparatur erfolgreich. Die Datei ist gültig.', result.warnings.length ? 'warning' : 'success');
            const { exportICSFile } = await import('./fileDownloader.js');
            await exportICSFile(fixedContent, { filename: 'fixed_calendar.ics', forceDownload: true });
        });
    }

    // Drag & Drop Handler
    if (dropZone) {
        ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
            dropZone.addEventListener(eventName, preventDefaults, false);
        });

        function preventDefaults(e) {
            e.preventDefault();
            e.stopPropagation();
        }

        ['dragenter', 'dragover'].forEach(eventName => {
            dropZone.addEventListener(eventName, () => dropZone.classList.add('dragover'), false);
        });

        ['dragleave', 'drop'].forEach(eventName => {
            dropZone.addEventListener(eventName, () => dropZone.classList.remove('dragover'), false);
        });

        dropZone.addEventListener('drop', handleDrop, false);

        function handleDrop(e) {
            const dt = e.dataTransfer;
            const files = dt.files;

            if (files.length > 0) {
                fileInput.files = files; // Input updaten
                // Trigger change event manuell oder direkt validieren
                validateFile(files[0]);
            }
        }
    }

    validateButton.addEventListener('click', () => {
        const file = fileInput.files[0];
        validateFile(file);
    });

    let validationRequest = 0;
    function validateFile(file) {
        const request = ++validationRequest;
        fileContentPre.textContent = '';
        fixContainer.classList.add('d-none');
        console.log('Validierungs-Start für:', file ? file.name : 'Keine Datei');

        if (!file) {
            showValidationMessage('Bitte wählen Sie eine ICS-Datei aus.', 'warning');
            return;
        }

        try {
            assertICSFileSize(file);
        } catch (error) {
            showValidationMessage(escapeHTML(error.message), 'danger');
            return;
        }
        const reader = new FileReader();
        reader.onload = (e) => {
            if (request !== validationRequest) return;
            console.log('Datei gelesen, validiere...');
            const content = e.target.result;
            // Zeige den Dateiinhalt im Validator an
            fileContentPre.textContent = content;
            
            // Schritt-für-Schritt-Validierung mit Normbezug anzeigen
            const rawLines = content.split(/\r\n|\n|\r/);
            // Wir machen hier kein Unfolding für die Anzeige, damit der User die Originalzeilen sieht.
            
            let stepsHtml = '<h5>Prüfschritte nach <a href="https://datatracker.ietf.org/doc/html/rfc5545" target="_blank">RFC 5545</a>:</h5><ol>';
            
            // Für die "Simple Check" Liste in der UI zeigen wir einfach alle Zeilen an
            // Der eigentliche Validator (validateICS) macht dann das Unfolding
            rawLines.forEach((line, idx) => {
                if (line.trim() === '') return;
                const { stepDesc, normUrl } = getNormReference(line);
                // Einfache visuelle Prüfung für die Liste (nicht strikt)
                const isLookOkay = line.length > 0 && !line.startsWith(' '); 
                let stepResult = isLookOkay ? 'ℹ️' : '...'; // Neutraler Status für Rohzeilen
                
                stepsHtml += `<li><code>${escapeHTML(line.substring(0, 100))}${line.length > 100 ? '...' : ''}</code>`;
                if (stepDesc) {
                    stepsHtml += ` <small><a href="${normUrl}" target="_blank">${stepDesc}</a></small>`;
                }
                stepsHtml += '</li>';
            });
            stepsHtml += '</ol>';
            resultDiv.innerHTML = stepsHtml;

            // Normale Validierungsergebnisse anzeigen
            const result = validateICS(content);
            
            // Auto-Fix Check
            const fixContainer = document.getElementById('fixContainer');
            if (fixContainer) {
                const canFix = result.errors.some(e => 
                    e.includes('BEGIN:VCALENDAR') || 
                    e.includes('END:VCALENDAR') || 
                    e.includes('Ungültige Syntax') // Leere Zeilen etc
                );
                
                if (canFix && result.errors.length > 0) {
                    fixContainer.classList.remove('d-none');
                } else {
                    fixContainer.classList.add('d-none');
                }
            }

            if (result.errors.length === 0 && result.warnings.length === 0) {
                showValidationMessage('Die ICS-Datei ist gültig!', 'success');
            } else {
                let message = '';
                if (result.errors.length > 0) {
                    message += '<h5>Fehler:</h5><ul>';
                    result.errors.forEach(error => {
                        message += `<li>${escapeHTML(error)}</li>`;
                    });
                    message += '</ul>';
                }
                if (result.warnings.length > 0) {
                    message += '<h5>Warnungen:</h5><ul>';
                    result.warnings.forEach(warning => {
                        message += `<li>${escapeHTML(warning)}</li>`;
                    });
                    message += '</ul>';
                }
                showValidationMessage(message, result.errors.length > 0 ? 'danger' : 'warning');
            }
        };
        reader.readAsText(file);
    }

    console.log('Validator initialisiert');
}

export function fixICSContent(content) {
    let lines = content.split(/\r\n|\n|\r/);
    
    // 1. Leere Zeilen entfernen
    lines = lines.filter(l => l.trim() !== '');
    
    // 2. BEGIN:VCALENDAR prüfen
    const hasBegin = lines.some(l => l.trim().toUpperCase() === 'BEGIN:VCALENDAR');
    if (!hasBegin) {
        // Versuche es ganz oben einzufügen
        lines.unshift('BEGIN:VCALENDAR');
    }
    
    // 3. END:VCALENDAR prüfen
    const hasEnd = lines.some(l => l.trim().toUpperCase() === 'END:VCALENDAR');
    if (!hasEnd) {
        lines.push('END:VCALENDAR');
    }
    
    // 4. VERSION und PRODID Check (optional, aber gut für Standards)
    if (!lines.some(l => l.startsWith('VERSION:'))) {
        lines.splice(1, 0, 'VERSION:2.0');
    }
    if (!lines.some(l => l.startsWith('PRODID:'))) {
        lines.splice(1, 0, 'PRODID:-//ICS Generator//AutoFix//DE');
    }

    return lines.join('\r\n');
}

function showValidationMessage(message, type) {
    console.log('Zeige Validierungsnachricht:', { message, type });
    const resultDiv = document.getElementById('validationResult');
    resultDiv.className = `alert alert-${type} mt-3`;
    resultDiv.innerHTML = message;
}

function updateValidationStatus(section, status) {
    const statusElement = document.querySelector(`[data-bs-target="#${section}Collapse"] .validation-status`);
    if (statusElement) {
        statusElement.className = 'validation-status ' + status;
    }
}

function resetValidationStatus() {
    document.querySelectorAll('.validation-status').forEach(element => {
        element.className = 'validation-status';
    });
}

function showSectionMessage(section, message, type) {
    const messagesContainer = document.querySelector(`#${section}Collapse .validation-messages`);
    if (messagesContainer) {
        const messageDiv = document.createElement('div');
        messageDiv.className = `validation-message ${type}`;
        messageDiv.textContent = message;
        messagesContainer.appendChild(messageDiv);
    }
}

function clearSectionMessages() {
    document.querySelectorAll('.validation-messages').forEach(container => {
        container.innerHTML = '';
    });
}

export function validateICS(icsContent) {
    if (typeof icsContent !== 'string' || icsContent.length > MAX_ICS_FILE_BYTES || new TextEncoder().encode(icsContent).byteLength > MAX_ICS_FILE_BYTES) return validateCalendar(icsContent);
    const result = validateCalendar(icsContent);
    resetValidationStatus();
    clearSectionMessages();
    for (const section of ['coreProperties', 'extendedProperties', 'specialValidation', 'additionalChecks']) {
        const messages = section === 'coreProperties' ? result.errors :
            section === 'additionalChecks' ? result.warnings : [];
        const type = result.errors.length ? 'error' : result.warnings.length ? 'warning' : 'success';
        updateValidationStatus(section, type);
        if (messages.length) messages.forEach(message => showSectionMessage(section, message, type));
        else showSectionMessage(section, result.errors.length ? 'Bitte die gemeldeten Fehler beheben.' : 'Keine Auffälligkeiten', type);
    }
    return result;
}

// --- Hilfsfunktion für Norm-Referenz ---
function getNormReference(line) {
    // Mapping: Property -> Abschnitt im RFC
    const rfcBase = 'https://datatracker.ietf.org/doc/html/rfc5545';
    const property = line.split(':')[0].split(';')[0].toUpperCase();
    switch (property) {
        case 'BEGIN':
        case 'END':
            return { stepDesc: 'Abschnitt 3.6', normUrl: rfcBase + '#section-3.6' };
        case 'VERSION':
            return { stepDesc: 'Abschnitt 3.7.4', normUrl: rfcBase + '#section-3.7.4' };
        case 'PRODID':
            return { stepDesc: 'Abschnitt 3.7.3', normUrl: rfcBase + '#section-3.7.3' };
        case 'UID':
            return { stepDesc: 'Abschnitt 3.8.4.7', normUrl: rfcBase + '#section-3.8.4.7' };
        case 'DTSTAMP':
            return { stepDesc: 'Abschnitt 3.8.7.2', normUrl: rfcBase + '#section-3.8.7.2' };
        case 'DTSTART':
            return { stepDesc: 'Abschnitt 3.8.2.4', normUrl: rfcBase + '#section-3.8.2.4' };
        case 'DTEND':
            return { stepDesc: 'Abschnitt 3.8.2.2', normUrl: rfcBase + '#section-3.8.2.2' };
        case 'SUMMARY':
            return { stepDesc: 'Abschnitt 3.8.1.12', normUrl: rfcBase + '#section-3.8.1.12' };
        case 'DESCRIPTION':
            return { stepDesc: 'Abschnitt 3.8.1.5', normUrl: rfcBase + '#section-3.8.1.5' };
        case 'LOCATION':
            return { stepDesc: 'Abschnitt 3.8.1.7', normUrl: rfcBase + '#section-3.8.1.7' };
        case 'URL':
            return { stepDesc: 'Abschnitt 3.8.4.6', normUrl: rfcBase + '#section-3.8.4.6' };
        case 'RRULE':
            return { stepDesc: 'Abschnitt 3.8.5.3', normUrl: rfcBase + '#section-3.8.5.3' };
        case 'ACTION':
            return { stepDesc: 'Abschnitt 3.8.6.1', normUrl: rfcBase + '#section-3.8.6.1' };
        case 'TRIGGER':
            return { stepDesc: 'Abschnitt 3.8.6.3', normUrl: rfcBase + '#section-3.8.6.3' };
        default:
            return { stepDesc: '', normUrl: '' };
    }
}
