/**
 * Komponenten-System für ICS Tools
 * Lädt Header und Footer dynamisch in alle Seiten
 */

import { initializeICSImportModal } from './modules/icsImport.js';
import { initializeFeedback } from './modules/feedback.js';

// Konfigurationsobjekt für die Navigation
const NAV_CONFIG = {
    'index.html': { id: 'nav-home', label: 'Startseite' },
    'generator.html': { id: 'nav-generator', label: 'Generator' },
    'validator.html': { id: 'nav-validator', label: 'Validator' }
};

// Fehlerbehandlung für fehlende Komponenten
function handleComponentError(componentName, error) {
    console.error(`Error loading ${componentName}:`, error);
    const isFileProtocol = typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';
    const isOffline = typeof navigator !== 'undefined' && navigator && navigator.onLine === false;
    const isStatus0 = error && typeof error.message === 'string' && error.message.includes('status: 0');

    let hint = '';
    if (isFileProtocol) {
        hint = 'Tipp: Öffnen Sie die Seite über einen Webserver (http/https). Das direkte Öffnen als Datei (file://) blockiert Requests in vielen Browsern.';
    } else if (isOffline) {
        hint = 'Tipp: Sie scheinen offline zu sein. Bitte prüfen Sie die Internetverbindung und laden Sie die Seite neu.';
    } else if (isStatus0) {
        hint = 'Tipp: Status 0 deutet auf einen Netzwerk-/Blockierungsfehler hin (z.B. offline, Content-Blocker, Provider-Restriktionen). Prüfen Sie, ob `components/header.html` und `components/footer.html` direkt im Browser erreichbar sind.';
    }

    return `<div class="alert alert-danger" role="alert">
        Fehler beim Laden der ${componentName}-Komponente. 
        Bitte laden Sie die Seite neu.
        ${hint ? `<div class="small mt-2">${hint}</div>` : ''}
    </div>`;
}
// Komponenten laden mit Fehlerbehandlung
async function loadComponent(elementId, path) {
    const element = document.getElementById(elementId);
    if (!element) {
        console.warn(`[ICS Tools] Element with id "${elementId}" not found in DOM!`);
        return;
    }

    try {
        if (window.location && window.location.protocol === 'file:') {
            throw new Error(`[ICS Tools] HTTP error! status: 0 for ${path}`);
        }
        const response = await fetch(path, { cache: 'no-cache' });
        if (!response.ok) {
            throw new Error(`[ICS Tools] HTTP error! status: ${response.status} for ${path}`);
        }
        const html = await response.text();
        element.innerHTML = html;

        // Spezielle Behandlung für Header
        if (elementId === 'header') {
            setActiveNavItem();
            // Logo aktualisieren
            const logo = document.querySelector('.navbar-brand img');
            if (logo) {
                logo.src = 'Logo ICS Generator.png';
                logo.alt = 'ICS Generator Logo';
            }
        }
        console.info(`[ICS Tools] Komponente ${elementId} erfolgreich geladen.`);
    } catch (error) {
        element.innerHTML = handleComponentError(elementId, error);
        console.error(`[ICS Tools] Fehler beim Laden der Komponente ${elementId}:`, error);
    }
}

// Aktiven Navigationspunkt setzen
function setActiveNavItem() {
    const currentPage = window.location.pathname.split('/').pop() || 'index.html';
    const navConfig = NAV_CONFIG[currentPage];

    if (navConfig) {
        const navItem = document.getElementById(navConfig.id);
        if (navItem) {
            navItem.classList.add('active');
            // Für Screenreader
            const link = navItem.querySelector('a');
            if (link) {
                link.setAttribute('aria-current', 'page');
                link.setAttribute('aria-label', `${navConfig.label} (aktuelle Seite)`);
            }
        }
    }
}

// Modal-Initialisierung nachladen, falls vorhanden
function tryInitICSImportModal() {
    if (!document.getElementById('icsImportModal')) return;
    initializeICSImportModal();
}

// Theme-Verwaltung
function initializeTheme() {
    const toggleBtn = document.getElementById('theme-toggle');
    if (!toggleBtn) return;

    const icon = toggleBtn.querySelector('i');
    const html = document.documentElement;

    // Gespeichertes Theme oder System-Präferenz abrufen
    let savedTheme;
    try {
        savedTheme = localStorage.getItem('theme');
    } catch (error) {
        console.info('Design-Einstellung kann nicht aus dem lokalen Speicher gelesen werden.');
    }
    const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

    let currentTheme = savedTheme || (systemPrefersDark ? 'dark' : 'light');

    // Theme anwenden
    setTheme(currentTheme);

    // Event Listener für Toggle
    toggleBtn.addEventListener('click', () => {
        currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
        setTheme(currentTheme);
    });

    function setTheme(theme) {
        html.setAttribute('data-theme', theme);
        html.setAttribute('data-bs-theme', theme);
        try {
            localStorage.setItem('theme', theme);
        } catch (error) {
            console.info('Design-Einstellung wird nur für diese Sitzung übernommen.');
        }

        // Icon aktualisieren
        if (theme === 'dark') {
            icon.classList.remove('fa-moon');
            icon.classList.add('fa-sun');
            toggleBtn.classList.replace('btn-outline-light', 'btn-outline-warning');
        } else {
            icon.classList.remove('fa-sun');
            icon.classList.add('fa-moon');
            toggleBtn.classList.replace('btn-outline-warning', 'btn-outline-light');
        }
    }
}

document.addEventListener('DOMContentLoaded', function () {
    // Lade Header
    loadComponent('header', 'components/header.html?v=2.9').then(() => {
        // Theme-Logik initialisieren, sobald Header geladen ist
        initializeTheme();
    });
    // Lade Footer
    loadComponent('footer', 'components/footer.html?v=2.9').then(() => {
        initializeFeedback();
    });

    // Nach dem Nachladen des Headers das Modal initialisieren!
    window.waitForElement('#icsImportModal').then(() => {
        tryInitICSImportModal();
        // Workaround: Menüpunkt immer korrekt initialisieren, auch wenn Modal noch nicht im DOM ist
        const navBtn = document.getElementById('nav-import-ics');
        if (navBtn) {
            navBtn.addEventListener('click', function (e) {
                e.preventDefault();
                // Suche das <a>-Element im Menüpunkt
                const link = navBtn.querySelector('a');
                if (document.getElementById('icsImportModal')) {
                    // Modal existiert, öffne es
                    link && link.setAttribute('data-bs-toggle', 'modal');
                    link && link.setAttribute('data-bs-target', '#icsImportModal');
                    link && link.click();
                } else {
                    window.location.href = 'generator.html#icsImport';
                }
            });
        }
    });
});

// Funktion zum Warten auf ein Element
window.waitForElement = function (selector) {
    return new Promise(resolve => {
        if (document.querySelector(selector)) {
            return resolve(document.querySelector(selector));
        }

        const observer = new MutationObserver(mutations => {
            if (document.querySelector(selector)) {
                observer.disconnect();
                resolve(document.querySelector(selector));
            }
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true
        });
    });
};

try {
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            loadComponent,
            setActiveNavItem,
            handleComponentError
        };
    }
} catch (e) {
    // Ignorieren im Browser-Kontext
}

// Service Worker Registrierung für PWA / Offline-Fähigkeit
if ('serviceWorker' in navigator && (window.location.protocol === 'http:' || window.location.protocol === 'https:')) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
            .then((registration) => {
                console.info('[ICS Tools] Service Worker erfolgreich registriert:', registration.scope);
            })
            .catch((error) => {
                console.warn('[ICS Tools] Service Worker Registrierung fehlgeschlagen:', error);
            });
    });
}

