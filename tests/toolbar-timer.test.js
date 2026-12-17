import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const parts = 'usr/share/gnome-shell/extensions/big-shot@communitybig.org/parts/';
const strip = source => source.replace(/^import .*;\n/gm, '').replaceAll('export ', '');
const source = strip(readFileSync(`${parts}partbase.js`, 'utf8')) +
    strip(readFileSync(`${parts}parttoolbar.js`, 'utf8'));
// GJS adds String.prototype.format; node does not.
const format = `String.prototype.format = function (...args) {
    let i = 0;
    return this.replace(/%[dsf]/g, () => String(args[i++]));
};\n`;
const PartToolbar = vm.runInNewContext(`${format}${source}\nPartToolbar;`, {
    _: text => text,
    BUILTIN_MASKS: [],
    PALETTE: [],
});

// The real constructor builds the whole toolbar out of St widgets; the timer
// needs only its own three fields.
function fixture() {
    const toolbar = Object.create(PartToolbar.prototype);
    toolbar._captureDelaySteps = [0, 3, 5, 10];
    toolbar._captureDelay = 0;
    toolbar._timerLabel = { text: '', visible: false };
    toolbar._timerButton = { checked: false };
    toolbar._ui = { visible: true };
    toolbar._editButton = { visible: true, checked: false };
    toolbar._detachEditFromPanel = () => {};
    toolbar._detachVideoFromPanel = () => {};
    toolbar.selectTool = () => {};
    return toolbar;
}

test('the timer button cycles through its steps and shows the seconds', () => {
    const toolbar = fixture();
    toolbar._cycleCaptureDelay();
    assert.equal(toolbar._captureDelay, 3);
    assert.equal(toolbar._timerLabel.text, '3s');
    assert.equal(toolbar._timerLabel.visible, true);
    assert.equal(toolbar._timerButton.checked, true);

    toolbar._cycleCaptureDelay();
    assert.equal(toolbar._captureDelay, 5);
    toolbar._cycleCaptureDelay();
    assert.equal(toolbar._captureDelay, 10);
    toolbar._cycleCaptureDelay();
    assert.equal(toolbar._captureDelay, 0);
    assert.equal(toolbar._timerLabel.visible, false);
    assert.equal(toolbar._timerButton.checked, false);
});

test('a capture spends the timer, so the next one is immediate', () => {
    const toolbar = fixture();
    toolbar._cycleCaptureDelay();

    assert.equal(toolbar.consumeCaptureDelay(), 3);
    assert.equal(toolbar._timerLabel.text, '');
    assert.equal(toolbar._timerLabel.visible, false);
    assert.equal(toolbar._timerButton.checked, false);
    assert.equal(toolbar.consumeCaptureDelay(), 0);
});

test('closing the screenshot UI leaves the timer off', () => {
    const toolbar = fixture();
    toolbar._cycleCaptureDelay();

    toolbar._ui.visible = false;
    toolbar._onUIVisibilityChanged();
    assert.equal(toolbar._captureDelay, 0);
    assert.equal(toolbar._timerLabel.text, '');
    assert.equal(toolbar._timerLabel.visible, false);
    assert.equal(toolbar._timerButton.checked, false);
});
