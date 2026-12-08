import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.document = { addEventListener() {} };
const { captureDraft, readDraft } = await import('../js/modules/drafts.js');

function container(inputs = {}) {
    return {
        querySelectorAll: () => [{
            getAttribute: () => 'draft-uid@example.org',
            querySelectorAll: selector => inputs[selector] ?? []
        }]
    };
}

test('draft captures values, selected weekdays, UID and URLs, but not local files', () => {
    const snapshot = captureDraft(container({
        '.summary': [{ value: '<b>Termin</b>' }],
        '.weekday': [{ value: 'MO', checked: true }, { value: 'TU', checked: false }],
        '.attachment': [{ type: 'file', files: [{ name: 'private.pdf' }], value: 'C:\\fakepath\\private.pdf' }],
        '.url': [{ value: 'https://example.org/meeting' }]
    }));
    const draft = readDraft(JSON.stringify(snapshot));
    assert.equal(draft.events[0].uid, 'draft-uid@example.org');
    assert.equal(draft.events[0].summary[0].value, '<b>Termin</b>');
    assert.deepEqual(draft.events[0].weekday.map(input => input.checked), [true, false]);
    assert.deepEqual(draft.events[0].attachment, []);
    assert.ok(!JSON.stringify(draft).includes('private.pdf'));
    assert.equal(draft.events[0].url[0].value, 'https://example.org/meeting');
});

test('missing draft is allowed; corrupt, incompatible and oversized drafts are rejected', () => {
    assert.equal(readDraft(null), null);
    assert.throws(() => readDraft('{broken'));
    for (const value of [null, [], { version: 2, events: [] }, { version: 1, savedAt: 'bad', events: [] },
        { version: 1, savedAt: 123, events: Array(101).fill({}) }]) {
        assert.throws(() => readDraft(JSON.stringify(value)));
    }
    assert.throws(() => readDraft('x'.repeat(1024 * 1024 + 1)), /zu groß/);
});

test('draft schema rejects fields that could not safely be restored', () => {
    for (const invalid of [null, 'text', [{ value: 'MO', checked: 'true' }], Array(21).fill({ value: 'x', checked: false })]) {
        const draft = captureDraft(container());
        draft.events[0].weekday = invalid;
        assert.throws(() => readDraft(JSON.stringify(draft)), /Ungültiges Feld/);
    }
});
