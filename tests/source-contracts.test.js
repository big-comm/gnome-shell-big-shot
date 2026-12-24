import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const extensionPath =
    'usr/share/gnome-shell/extensions/big-shot@communitybig.org/extension.js';
const partsDir =
    'usr/share/gnome-shell/extensions/big-shot@communitybig.org/parts';

test('critical recording contracts remain wired', async () => {
    const source = await readFile(extensionPath, 'utf8');
    assert.match(source, /await this\._detectPipelines\(\)/);
    assert.match(source, /this\._activeEnableSerial !== enableSerial/);
    assert.match(source, /defaultPipeline: true/);
    assert.match(source, /\{ width, height \}/);
    assert.doesNotMatch(source, /proc\.wait\(null\)/);
});

test('window recording updates its area indicator', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const start = source.indexOf('async _startWindowScreencast(ui)');
    const end = source.indexOf('\n    _unpatchScreencast()', start);
    const method = source.slice(start, end);

    assert.ok(start >= 0 && end > start);
    assert.match(method,
        /_screencastAreaIndicator\?\.setSelectionRect\(x, y, width, height\)/);
    assert.ok(method.indexOf('setSelectionRect') < method.indexOf('ui.close(true)'));
});

test('dependency loading starts only from the enabled lifecycle', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const classStart = source.indexOf('export default class BigShotExtension');
    const moduleScope = source.slice(0, classStart);
    const scheduleStart = source.indexOf('    _scheduleDeferredEnable(');
    const runStart = source.indexOf('    async _runDeferredEnable(', scheduleStart);
    const scheduleMethods = source.slice(scheduleStart, runStart);
    const disableStart = source.indexOf('    disable() {', runStart);
    const disableEnd = source.indexOf('    _createParts() {', disableStart);
    const disableMethod = source.slice(disableStart, disableEnd);

    assert.ok(classStart >= 0 && scheduleStart > classStart);
    assert.doesNotMatch(moduleScope, /layoutManager\.connect\(/);
    assert.doesNotMatch(source, /heavyDepsReady/);
    assert.match(source, /await loadHeavyDeps\(\)/);
    assert.match(scheduleMethods, /'startup-complete'/);
    assert.match(scheduleMethods, /this\._startupCompleteId/);
    assert.match(disableMethod, /this\._disconnectStartupComplete\(\)/);
    for (const field of [
        '_toolbar', '_annotation', '_videoAnnotation', '_magnifier', '_audio',
        '_framerate', '_downsize', '_indicator', '_webcam',
        '_availableElements', '_gpuVendors', '_currentSegmentPath',
    ]) {
        assert.match(disableMethod, new RegExp(`this\\.${field} = null`));
    }
    assert.doesNotMatch(source, /PartQuickStop|partquickstop/);
});

test('extension deferred callbacks are centrally owned', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const helpersStart = source.indexOf('    _addIdle(');
    const helpersEnd = source.indexOf('    disable() {', helpersStart);
    const helpers = source.slice(helpersStart, helpersEnd);
    const outsideHelpers = source.slice(0, helpersStart) + source.slice(helpersEnd);
    const disableEnd = source.indexOf('    _forceEnableScreencast()', helpersEnd);
    const disableMethod = source.slice(helpersEnd, disableEnd);

    assert.ok(helpersStart >= 0 && helpersEnd > helpersStart);
    assert.match(helpers, /this\._sourceIds\?\.delete\(id\)/);
    assert.match(helpers, /_cancelPendingDelays\(\)/);
    assert.doesNotMatch(outsideHelpers,
        /GLib\.(?:idle_add|timeout_add|source_remove)\(/);
    assert.match(disableMethod, /this\._cancelPendingDelays\(\)/);
    assert.match(disableMethod, /this\._clearSources\(\)/);
    assert.match(source, /this\._renameFinalizeId = this\._addTimeout\(500/);
});

test('external subprocesses are owned, bounded, and cancelled on disable', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const runStart = source.indexOf('    async _runSubprocess(');
    const disableStart = source.indexOf('    disable() {', runStart);
    const subprocessHelpers = source.slice(runStart, disableStart);
    const disableEnd = source.indexOf('    _forceEnableScreencast()', disableStart);
    const disableMethod = source.slice(disableStart, disableEnd);
    const mergeStart = source.indexOf('    async _mergeSegments(');
    const mergeEnd = source.indexOf('    _cleanupMergedSegments(', mergeStart);
    const mergeMethod = source.slice(mergeStart, mergeEnd);

    assert.ok(runStart >= 0 && disableStart > runStart);
    assert.equal(source.match(/Gio\.Subprocess\.new\(/g)?.length, 1);
    assert.equal(source.match(/communicate_utf8_async\(/g)?.length, 1);
    assert.match(subprocessHelpers, /registry\.add\(task\)/);
    assert.match(subprocessHelpers, /registry\.delete\(task\)/);
    assert.match(subprocessHelpers, /task\.cancelled = true/);
    assert.match(subprocessHelpers, /task\.proc\.force_exit\(\)/);
    assert.doesNotMatch(subprocessHelpers, /cancellable\.cancel\(\)/);
    assert.match(disableMethod, /this\._cancelSubprocesses\(\)/);
    assert.match(disableMethod, /this\._subprocesses = null/);
    assert.match(source, /const SUBPROCESS_PROBE_CONCURRENCY = 4/);
    assert.match(source,
        /Math\.min\(SUBPROCESS_PROBE_CONCURRENCY, names\.length\)/);
    assert.match(mergeMethod, /await this\._runSubprocess\(/);
    assert.match(mergeMethod, /this\._activeEnableSerial !== enableSerial/);
});

test('runtime logging contains no routine success output', async () => {
    const source = await readFile(extensionPath, 'utf8');

    assert.doesNotMatch(source, /console\.(?:log|debug|info)\(/);
    // Shexli (EGO-A-004) caps ungated console calls at 5. Every failure path
    // goes through warn()/fail(), so console appears only in those two.
    assert.equal(source.match(/console\./g)?.length, 2);
    assert.match(source, /function warn\(message\) \{\n    console\.warn\(`\[Big Shot\] \$\{message\}`\);/);
    assert.match(source, /function fail\(message\) \{\n    console\.error\(`\[Big Shot\] \$\{message\}`\);/);
});

test('temporary images stay inside private directories', async () => {
    const [extension, actions] = await Promise.all([
        readFile(extensionPath, 'utf8'),
        readFile(`${partsDir}/../drawing/actions.js`, 'utf8'),
    ]);

    assert.doesNotMatch(extension, /GLib\.get_tmp_dir\(\)/);
    assert.doesNotMatch(actions, /GLib\.get_tmp_dir\(\)/);
    assert.match(extension, /GLib\.dir_make_tmp\('big-shot-XXXXXX'\)/);
    assert.match(extension, /this\._cleanupTempDir\(\)/);
    assert.match(actions, /GLib\.dir_make_tmp\('big-shot-zoom-XXXXXX'\)/);
    assert.match(actions, /GLib\.rmdir\(tmpDir\)/);
});

test('OCR never installs system packages', async () => {
    const [extension, toolbar] = await Promise.all([
        readFile(extensionPath, 'utf8'),
        readFile(`${partsDir}/parttoolbar.js`, 'utf8'),
    ]);

    assert.doesNotMatch(extension, /pkexec|pacman|--noconfirm/);
    assert.doesNotMatch(extension, /_installOcrSupport|_ocrInstallPromise/);
    assert.doesNotMatch(extension, /\/usr\/bin\/tesseract/);
    assert.doesNotMatch(toolbar, /confirmOcrInstall|_ocrInstallPopup/);
    assert.match(extension, /GLib\.find_program_in_path\('tesseract'\)/);
    assert.match(extension,
        /selectedLanguages\.every\(language => languages\.includes\(language\)\)/);
    assert.match(extension, /Install Tesseract and its language packs with your package manager/);
    assert.match(toolbar, /this\._actionCallback\?\.\('ocr-unavailable'\)/);
});

test('screenshot storage restores the native notification contract', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const storeStart = source.indexOf('    _storeScreenshotBytes(');
    const storeEnd = source.indexOf('    _unpatchSaveScreenshot()', storeStart);
    const storageMethods = source.slice(storeStart, storeEnd);
    const disableStart = source.indexOf('    disable() {');
    const disableEnd = source.indexOf('    _forceEnableScreencast()', disableStart);
    const disableMethod = source.slice(disableStart, disableEnd);

    assert.ok(storeStart >= 0 && storeEnd > storeStart);
    assert.match(storageMethods,
        /this\._showScreenshotNotification\(pixbuf, time, file, disableSaveToDisk\)/);
    assert.match(storageMethods, /St\.ImageContent\.new_with_preferred_size/);
    assert.match(storageMethods, /pixbuf\.get_has_alpha\(\)/);
    assert.match(storageMethods, /pixbuf\.add_alpha\(false, 0, 0, 0\)/);
    assert.match(storageMethods, /iconPixbuf\.read_pixel_bytes\(\)/);
    assert.match(storageMethods, /Cogl\.PixelFormat\.RGBA_8888/);
    assert.match(storageMethods, /gicon: content/);
    assert.match(storageMethods, /isTransient: true/);
    assert.match(storageMethods, /notification\.addAction\(_\('Show in Files'\)/);
    assert.match(storageMethods, /notification\.connect\('activated'/);
    assert.match(storageMethods, /Gio\.app_info_launch_default_for_uri/);
    assert.match(disableMethod, /this\._notificationSource\?\.destroy\(\)/);
});

test('portal requests are subscribed early and cleaned on disable', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const portalStart = source.indexOf('    _createPortalRequest(');
    const portalEnd = source.indexOf('    _showNotification(', portalStart);
    const portalMethods = source.slice(portalStart, portalEnd);
    const openStart = portalMethods.indexOf('    _openSaveDialog(');
    const openMethod = portalMethods.slice(openStart);
    const disableStart = source.indexOf('    disable() {');
    const disableEnd = source.indexOf('    _forceEnableScreencast()', disableStart);
    const disableMethod = source.slice(disableStart, disableEnd);

    assert.ok(portalStart >= 0 && portalEnd > portalStart);
    assert.match(portalMethods, /'handle_token': new GLib\.Variant\('s', request\.token\)/);
    assert.ok(openMethod.indexOf('_subscribePortalResponse(request, request.requestPath)') <
        openMethod.indexOf('request.bus.call('));
    assert.match(portalMethods, /signal_unsubscribe\(request\.subscriptionId\)/);
    assert.match(portalMethods, /request\.cancellable\.cancel\(\)/);
    assert.match(portalMethods,
        /Gio\.File\.new_for_path\(request\.tmpPath\)\.delete\(null\)/);
    assert.match(portalMethods, /this\._addTimeout\(300000/);
    assert.match(disableMethod, /this\._cancelPortalRequests\(\)/);
});

test('recording finalization waits for stop completion', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const stopStart = source.indexOf('    _stopScreencastProxyAsync(');
    const stopEnd = source.indexOf('    _setScreencastInProgress(', stopStart);
    const stopMethods = source.slice(stopStart, stopEnd);
    const watcherStart = source.indexOf('    _watchForFinalStop()');
    const watcherEnd = source.indexOf('    _onFinalStop()', watcherStart);
    const watcher = source.slice(watcherStart, watcherEnd);

    assert.ok(stopStart >= 0 && stopEnd > stopStart);
    assert.match(stopMethods, /this\._trackRecordingStop\(/);
    assert.match(stopMethods, /Promise\.resolve\(result\)\.finally/);
    assert.match(stopMethods, /this\._stopCompletions\.delete\(completion\)/);
    assert.match(stopMethods, /this\._removeSource\(this\._stopWatcherId\)/);
    assert.match(watcher, /this\._stopCompletions\.size > 0/);
});

test('pause is unavailable when ffmpeg cannot merge segments', async () => {
    const [extension, indicator] = await Promise.all([
        readFile(extensionPath, 'utf8'),
        readFile(`${partsDir}/partindicator.js`, 'utf8'),
    ]);
    const pauseStart = extension.indexOf('    async _pauseRecordingAsync()');
    const pauseEnd = extension.indexOf('    resumeRecording()', pauseStart);
    const pauseMethod = extension.slice(pauseStart, pauseEnd);
    const mergeStart = extension.indexOf('    async _mergeSegments(');
    const mergeEnd = extension.indexOf('    _cleanupMergedSegments(', mergeStart);
    const mergeMethod = extension.slice(mergeStart, mergeEnd);

    assert.match(extension, /ffmpegPath: GLib\.find_program_in_path\('ffmpeg'\)/);
    assert.match(pauseMethod, /if \(!this\._recordingSession\.ffmpegPath\)/);
    assert.match(mergeMethod, /session\.ffmpegPath/);
    assert.doesNotMatch(mergeMethod, /\n\s*'ffmpeg',/);
    assert.match(indicator, /this\._pauseButton\.reactive = this\._canPause && !this\._busy/);
});

test('remaining user-visible labels use gettext and logical alignment', async () => {
    const [extension, toolbar, webcam, indicator] = await Promise.all([
        readFile(extensionPath, 'utf8'),
        readFile(`${partsDir}/parttoolbar.js`, 'utf8'),
        readFile(`${partsDir}/partwebcam.js`, 'utf8'),
        readFile(`${partsDir}/partindicator.js`, 'utf8'),
    ]);

    // Mask labels live once, in the part that can actually render them; the
    // toolbar consumes that list. Keeping a second copy had already drifted.
    for (const label of [
        'None', 'Circle', 'Halo', 'Teardrop', 'Spot', 'Rounded', 'Widescreen',
        'Ornate', 'Neon Pink', 'Neon Blue', 'Neon Spectrum',
    ]) {
        assert.match(webcam, new RegExp(`_\\('${label}'\\)`));
    }
    assert.match(webcam, /export const BUILTIN_MASKS = \[/);
    assert.match(toolbar, /import \{ BUILTIN_MASKS \} from '\.\/partwebcam\.js'/);
    assert.match(toolbar, /const maskOptions = BUILTIN_MASKS;/);
    // The retired masks must not linger in either file.
    for (const gone of ['ellipse', 'soft-circle', 'checker', 'glass', 'hexagon',
        'neon-green']) {
        assert.doesNotMatch(webcam, new RegExp(`'${gone}'`));
        assert.doesNotMatch(toolbar, new RegExp(`'${gone}'`));
    }
    assert.match(toolbar, /_\('Software %s'\)/);
    assert.match(toolbar, /_\('%s Low-Power'\)/);
    assert.match(webcam, /_\('Camera %d'\)\.format\(i\)/);
    assert.match(extension, /_\('PNG Images'\)/);
    assert.match(extension, /_\('GNOME default'\)/);
    assert.match(indicator, /_\('Pause recording'\)/);
    assert.match(indicator, /_\('Screen recording'\)/);
    assert.doesNotMatch(toolbar, /text-align:\s*(?:left|right)/);
});

test('zoom captions honor toolbar font controls without resizing the toolbar', async () => {
    const [actions, toolbar, stylesheet] = await Promise.all([
        readFile(`${partsDir}/../drawing/actions.js`, 'utf8'),
        readFile(`${partsDir}/parttoolbar.js`, 'utf8'),
        readFile(`${partsDir}/../stylesheet.css`, 'utf8'),
    ]);

    assert.match(actions, /this\.options\.size \* 5 \* scale/);
    assert.doesNotMatch(actions, /this\.destH \* m/);
    assert.match(toolbar, /toolId === 'text' \|\| toolId === 'zoom'/);
    assert.match(stylesheet,
        /\.big-shot-edit-tool-btn \{[^}]*border: 1px solid transparent;/s);
    assert.match(stylesheet,
        /\.big-shot-edit-tool-btn:checked \{[^}]*border: 1px solid rgba/s);
});

test('async capture and recording continuations reject stale enables', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const captureStart = source.indexOf('    async _captureAnnotatedBytes(');
    const captureEnd = source.indexOf('    _getInstalledTessdataLanguages(', captureStart);
    const captureMethod = source.slice(captureStart, captureEnd);
    const actionStart = source.indexOf('    async _handleAction(');
    const actionEnd = source.indexOf('    _createPortalRequest(', actionStart);
    const actionMethod = source.slice(actionStart, actionEnd);
    const castStart = source.indexOf('    async _screencastCommonAsync(');
    const castEnd = source.indexOf('    async _startDefaultRecording(', castStart);
    const castMethod = source.slice(castStart, castEnd);
    const resumeStart = source.indexOf('    async _startNextSegment(');
    const resumeEnd = source.indexOf('    _watchForFinalStop()', resumeStart);
    const resumeMethods = source.slice(resumeStart, resumeEnd);

    for (const method of [captureMethod, actionMethod, castMethod, resumeMethods]) {
        assert.match(method, /const enableSerial = this\._activeEnableSerial/);
        assert.match(method, /this\._activeEnableSerial !== enableSerial/);
    }
    assert.match(castMethod, /const stopMethod = this\._origStopScreencastAsync/);
    assert.match(castMethod, /this\._stopStaleScreencast\(stopMethod\)/);
    assert.match(resumeMethods, /this\._stopStaleScreencast\(stopMethod\)/);
});

test('toolbar deferred callbacks are owned and stage-safe', async () => {
    const [base, toolbar, indicator, magnifier, webcam] = await Promise.all([
        readFile(`${partsDir}/partbase.js`, 'utf8'),
        readFile(`${partsDir}/parttoolbar.js`, 'utf8'),
        readFile(`${partsDir}/partindicator.js`, 'utf8'),
        readFile(`${partsDir}/partmagnifier.js`, 'utf8'),
        readFile(`${partsDir}/partwebcam.js`, 'utf8'),
    ]);

    assert.match(base, /this\._sourceIds = new Set\(\)/);
    assert.match(base, /_addIdle\(/);
    assert.match(base, /_addTimeout\(/);
    assert.match(base, /this\._sourceIds\.clear\(\)/);
    const baseHelpersEnd = base.indexOf('// PartUI');
    assert.doesNotMatch(base.slice(baseHelpersEnd),
        /GLib\.(?:idle_add|timeout_add|source_remove)\(/);
    assert.doesNotMatch(toolbar,
        /GLib\.(?:idle_add|timeout_add|source_remove)\(/);
    for (const part of [indicator, magnifier, webcam]) {
        assert.doesNotMatch(part,
            /GLib\.(?:idle_add|timeout_add|source_remove)\(/);
    }
    assert.match(toolbar, /_actorIsOnStage\(actor\)/);
    assert.match(toolbar, /this\._actorIsOnStage\(tooltip\)/);
    assert.match(toolbar, /this\._removeSource\(this\._tooltipIdleId\)/);

    const destroyStart = toolbar.indexOf('    _destroyFloatingActor(actor) {');
    const destroyEnd = toolbar.indexOf('\n    /**', destroyStart);
    const destroyMethod = toolbar.slice(destroyStart, destroyEnd);
    assert.doesNotMatch(destroyMethod, /Main\.layoutManager\.removeChrome\(/);
    assert.match(destroyMethod, /actor\.destroy\(\)/);

    const hideStart = toolbar.indexOf('    _hideTooltip() {');
    const hideEnd = toolbar.indexOf('    _destroyTooltip() {', hideStart);
    const hideMethod = toolbar.slice(hideStart, hideEnd);
    assert.match(hideMethod, /this\._tooltip\?\.hide\(\)/);
    assert.doesNotMatch(hideMethod, /destroy\(\)/);
    assert.match(toolbar, /this\._destroyTooltip\(\)/);
});

test('drawing overlay owns and cancels deferred callbacks', async () => {
    const overlay = await readFile(
        'usr/share/gnome-shell/extensions/big-shot@communitybig.org/drawing/overlay.js',
        'utf8');
    const helpersStart = overlay.indexOf('    _addIdle(');
    const helpersEnd = overlay.indexOf('    _getNextNumber(', helpersStart);
    const outsideHelpers = overlay.slice(0, helpersStart) + overlay.slice(helpersEnd);
    const destroyStart = overlay.indexOf('    destroy() {');
    const destroyMethod = overlay.slice(destroyStart);

    assert.ok(helpersStart >= 0 && helpersEnd > helpersStart);
    assert.doesNotMatch(outsideHelpers,
        /GLib\.(?:idle_add|timeout_add|source_remove)\(/);
    assert.match(overlay, /if \(!await this\._waitForIdle\(\)\)/);
    assert.match(destroyMethod, /this\._destroyed = true/);
    assert.match(destroyMethod, /this\._cancelSources\(\)/);
});

test('screenshot open restores recording state after synchronous failures', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const patchStart = source.indexOf('    _patchScreencast()');
    const patchEnd = source.indexOf('    async _startWindowScreencast(', patchStart);
    const patchMethod = source.slice(patchStart, patchEnd);

    assert.ok(patchStart >= 0 && patchEnd > patchStart);
    assert.match(patchMethod,
        /this\._screencastInProgress = false;\s*try \{\s*return ext\._origOpen\.call\(this, mode\);\s*\} finally \{\s*this\._screencastInProgress = saved;/s);
});

test('toolbar font cache is released on disable', async () => {
    const [source, toolbar] = await Promise.all([
        readFile(extensionPath, 'utf8'),
        readFile(`${partsDir}/parttoolbar.js`, 'utf8'),
    ]);
    const disableStart = source.indexOf('    disable() {');
    const disableEnd = source.indexOf('    _forceEnableScreencast()', disableStart);
    const disableMethod = source.slice(disableStart, disableEnd);

    assert.match(toolbar, /export function clearFontCache\(\)/);
    assert.match(source, /clearToolbarFontCache = toolbarMod\.clearFontCache/);
    assert.match(disableMethod, /clearToolbarFontCache\?\.\(\)/);
});

test('shell API generations are selected by version, not assumed', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const notifyStart = source.indexOf('    _showScreenshotNotification(');
    const notifyEnd = source.indexOf('    _unpatchSaveScreenshot(', notifyStart);
    const notifyMethod = source.slice(notifyStart, notifyEnd);

    assert.ok(notifyStart >= 0 && notifyEnd > notifyStart);
    assert.match(source,
        /shellMajor = coreMod\.shellMajorVersion\(configMod\.PACKAGE_VERSION\)/);
    // StImageContent.set_bytes() gained a CoglContext in GNOME 48, and
    // ClutterActor:context only exists from 47 on. Both must stay behind the
    // version guard so 46/47 keep the ClutterImage arity.
    assert.match(notifyMethod, /if \(shellMajor >= 48\) \{/);
    assert.doesNotMatch(
        notifyMethod.slice(0, notifyMethod.indexOf('if (shellMajor >= 48)')),
        /global\.stage\.context/);
});

test('widget properties stay available on every declared shell version', async () => {
    const sources = await Promise.all([
        'extension.js', 'drawing/overlay.js', 'drawing/actions.js',
        'parts/partaudio.js', 'parts/partbase.js', 'parts/partdownsize.js',
        'parts/partframerate.js', 'parts/partindicator.js',
        'parts/partmagnifier.js', 'parts/parttoolbar.js',
        'parts/partvideoannotation.js', 'parts/partwebcam.js',
    ].map(name => readFile(
        `usr/share/gnome-shell/extensions/big-shot@communitybig.org/${name}`,
        'utf8')));

    // No spelling of the orientation covers the declared range on its own:
    // :orientation arrived in GNOME 48, :vertical was removed in 51, and
    // passing the wrong one throws from the constructor and aborts enable().
    // This test used to forbid :orientation outright — correct while 50 was
    // the ceiling, but it then kept the extension broken on 51. Both spellings
    // are now banned at the call sites; lib/stcompat.js probes for the one
    // this shell accepts.
    for (const source of sources) {
        assert.doesNotMatch(source, /orientation:\s*Clutter\.Orientation/);
        assert.doesNotMatch(source, /new St\.BoxLayout\(\{[^}]*vertical:/s);
    }

    const compat = await readFile(
        'usr/share/gnome-shell/extensions/big-shot@communitybig.org/lib/stcompat.js',
        'utf8');
    // The probe must be a real construction attempt: a version check would
    // have to be re-audited on every release, which is how 51 broke.
    assert.match(compat, /new St\.BoxLayout\(\{orientation: Clutter\.Orientation\.VERTICAL\}\)/);
    assert.match(compat, /\{vertical, \.\.\.rest\}/);
    assert.doesNotMatch(compat, /PACKAGE_VERSION|shellMajorVersion/);
});

test('subprocess output is read by shape, and GPU detection never gates on one tool', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const runStart = source.indexOf('    async _runSubprocess(');
    const runEnd = source.indexOf('    _cancelSubprocesses(', runStart);
    const runMethod = source.slice(runStart, runEnd);

    assert.ok(runStart >= 0 && runEnd > runStart);
    // Finish results differ by binding: some prepend the gboolean success.
    // Destructuring a leading boolean that is not there reads stderr as
    // stdout and yields "" with no error, which silently disabled GPU
    // detection and OCR.
    assert.doesNotMatch(runMethod, /const \[, stdout, stderr\] = await/);
    assert.match(runMethod, /typeof reply\[0\] === 'boolean'/);
    // GJS 1.90 (GNOME 51) does not promisify GIO async methods, so the awaited
    // form threw and _checkGstreamerElement reported every element missing:
    // no pipeline config, GNOME's video-only fallback, silent recordings.
    assert.doesNotMatch(runMethod, /await [A-Za-z_.]*\.communicate_utf8_async\(/);
    assert.match(runMethod, /communicate_utf8_async\(null, null, \(proc, result\)/);

    const gpuStart = source.indexOf('    async _detectGpuVendors()');
    const gpuEnd = source.indexOf('    async _checkGstreamerElement(', gpuStart);
    const gpuMethod = source.slice(gpuStart, gpuEnd);

    assert.ok(gpuStart >= 0 && gpuEnd > gpuStart);
    // sysfs first, lspci second, and never UNKNOWN — UNKNOWN hides every
    // hardware encoder, so an undetected GPU must probe them all instead.
    assert.match(gpuMethod, /_detectGpuVendorsFromSysfs\(\)/);
    assert.match(gpuMethod, /await this\._detectGpuVendorsFromLspci\(\)/);
    assert.doesNotMatch(gpuMethod, /GpuVendor\.UNKNOWN/);
    assert.match(gpuMethod,
        /return \[GpuVendor\.NVIDIA, GpuVendor\.AMD, GpuVendor\.INTEL\]/);
});

test('recordings are pinned to the requested constant frame rate', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const makeStart = source.indexOf('    _makePipelineString(');
    const makeEnd = source.indexOf('\n}', makeStart);
    const makeMethod = source.slice(makeStart, makeEnd);

    assert.ok(makeStart >= 0 && makeEnd > makeStart);
    // The service only sets max-framerate, so PipeWire emits frames only on
    // change. videorate fills the gaps to honour the selected FPS.
    assert.match(makeMethod, /videorate skip-to-first=true/);
    assert.match(makeMethod, /video\/x-raw,framerate=\$\{framerateCaps\}/);
    // Scale before rate, so duplicated frames are not scaled twice.
    assert.ok(makeMethod.indexOf('videoscale') < makeMethod.indexOf('videorate'));
    // videorate must be probed like every other element it relies on.
    assert.match(makeMethod, /this\._availableElements\?\.has\('videorate'\)/);
    assert.match(source, /elementNames\.add\('videorate'\)/);
    // The dead placeholder is gone; the stage is built explicitly.
    assert.doesNotMatch(source, /FRAMERATE_CAPS/);
});

test('the screenshot timer captures the live screen without the UI', async () => {
    const [source, toolbar] = await Promise.all([
        readFile(extensionPath, 'utf8'),
        readFile(`${partsDir}/parttoolbar.js`, 'utf8'),
    ]);

    assert.match(toolbar, /this\._captureDelaySteps = \[0, 3, 5, 10\]/);
    // One shot per arming: the capture reads the delay through the method
    // that clears it, and a session closed without a shot clears it too.
    assert.match(toolbar, /consumeCaptureDelay\(\) \{/);
    assert.match(toolbar,
        /'notify::visible', \(\) => this\._onUIVisibilityChanged\(\)/);
    const hidden = toolbar.slice(toolbar.indexOf('_onUIVisibilityChanged() {'));
    assert.match(hidden.slice(0, hidden.indexOf('\n    }')),
        /\} else \{[\s\S]*this\._setCaptureDelay\(0\);/);

    // The UI closes right after _saveScreenshot returns, so the geometry has
    // to be read before scheduling and the shot taken live afterwards.
    assert.match(source, /const delay = ext\._toolbar\?\.consumeCaptureDelay\(\) \?\? 0;/);
    assert.match(source, /ext\._selectedCaptureGeometry\(this\)/);
    assert.match(source, /new Shell\.Screenshot\(\)/);
    assert.match(source, /screenshot_area\(x, y, width, height, stream/);

    const startIdx = source.indexOf('    _startDelayedCapture(');
    const endIdx = source.indexOf('    async _captureNow(', startIdx);
    const scheduler = source.slice(startIdx, endIdx);
    assert.ok(startIdx >= 0 && endIdx > startIdx);
    // The countdown must be gone before the grab, or it lands in the picture.
    assert.ok(scheduler.indexOf('countdown.label.destroy()') <
        scheduler.indexOf('this._captureNow('));
    // Timers stay owned by the extension's source registry.
    assert.match(scheduler, /this\._addTimeout\(1000, tick\)/);

    // Copy and Save As bypass _saveScreenshot entirely, so the timer has to
    // be wired there too — that gap made the toolbar buttons ignore it.
    assert.match(source,
        /const captures = action === 'copy' \|\| action === 'save-as';/);
    assert.match(source,
        /this\._startDelayedCapture\(\s*geometry, delay, enableSerial, action, annotations\)/);
    // The overlay dies with the UI, so the annotations must be copied before
    // closing it — reading them at capture time yields an empty list.
    assert.match(source,
        /const annotations =\s*\[\.\.\.\(this\._annotation\?\._overlay\?\._actions \?\? \[\]\)\]/);
    const annIdx = source.indexOf('const annotations =');
    assert.ok(annIdx >= 0 && annIdx < source.indexOf('ui.close();', annIdx));
    assert.match(source, /const actions = annotations;/);
    const captureIdx = source.indexOf('    async _captureNow(');
    const captureEnd = source.indexOf('\n    _storeScreenshotBytes(', captureIdx);
    const capture = source.slice(captureIdx, captureEnd);
    assert.ok(captureIdx >= 0 && captureEnd > captureIdx);
    for (const branch of ["action === 'copy'", "action === 'save-as'"])
        assert.ok(capture.includes(branch));
    // Annotations are re-drawn over the delayed capture, through the same
    // compositor the immediate path uses.
    assert.match(capture, /this\._compositeAnnotations\(/);
    assert.match(source,
        /_compositeAnnotations\(\s*pixbuf, actions, offsetX, offsetY, bufScale, baseBytes\)/);
});

test('the delayed capture derives its buffer scale from the image', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const start = source.indexOf('    async _captureNow(');
    const end = source.indexOf('\n    _storeScreenshotBytes(', start);
    const method = source.slice(start, end);

    assert.ok(start >= 0 && end > start);
    // screenshot_area takes logical coordinates and returns physical pixels,
    // so a hardcoded scale of 1 misplaces annotations on scaled monitors.
    assert.match(method, /pixbuf\.get_width\(\) \/ geometry\.width/);
    assert.doesNotMatch(method, /geometry\.x, geometry\.y, 1\)/);
});

test('the delayed capture decodes its pixbuf from the PNG stream', async () => {
    const source = await readFile(extensionPath, 'utf8');
    const start = source.indexOf('    async _captureNow(');
    const end = source.indexOf('\n    _storeScreenshotBytes(', start);
    const method = source.slice(start, end);

    assert.ok(start >= 0 && end > start);
    // screenshot_area_finish() returns a success boolean and writes the PNG
    // into the stream. Using that boolean as an image made compositing and the
    // notification preview fail silently ("savev is not a function").
    assert.doesNotMatch(method, /const pixbuf = await new Promise/);
    assert.match(method, /GdkPixbuf\.Pixbuf\.new_from_stream\(/);
    assert.match(method, /Gio\.MemoryInputStream\.new_from_bytes\(bytes\)/);
});

test('the orientation probe falls back instead of assuming', async () => {
    const compat = await readFile(
        'usr/share/gnome-shell/extensions/big-shot@communitybig.org/lib/stcompat.js',
        'utf8');
    // A failed probe must mean "this shell is 46/47", not "give up": the
    // catch has to leave a usable boxLayout() behind.
    assert.match(compat, /catch \{\s*\n\s*orientationSupported = false;/);
    // Probed once — constructing a throwaway actor per box would be wasteful
    // and runs before the stage exists on some paths.
    assert.match(compat, /if \(orientationSupported !== null\)\s*\n\s*return orientationSupported;/);
});

test('annotated capture does not encode the same PNG twice', async () => {
    const source = await readFile(extensionPath, 'utf8');
    // composite_to_stream already encoded this frame; both compositing paths
    // must hand those bytes to the scratch file instead of encoding again.
    const scratchWrites = source.match(
        /_writeScratchBase\(tmpBase, workPixbuf,\s*\n\s*workPixbuf === pixbuf \? baseBytes : null\)/g) ?? [];
    assert.equal(scratchWrites.length, 2);
    // Only when an effect repainted the pixels do we fall back to encoding —
    // and then with compression 0, since the file is decoded two lines later.
    assert.match(source, /pixbuf\.savev\(path, 'png', \['compression'\], \['0'\]\)/);
    assert.doesNotMatch(source, /savev\(tmpBase,/);
    // The bytes must be taken before the try block: the failure path stores
    // them too, and steal_as_bytes() empties the stream on first call.
    assert.equal(
        source.match(/const baseBytes = stream\.steal_as_bytes\(\);/g)?.length, 2);
    assert.doesNotMatch(source, /const bytes = stream\.steal_as_bytes\(\);/);

    // writeToPNG() already produced the final bytes; re-encoding the decoded
    // pixbuf cost as much again and produced the same image.
    assert.doesNotMatch(source, /_pixbufToBytes/);
    const reads = source.match(
        /Gio\.File\.new_for_path\(tmpAnnotated\)\.load_bytes\(null\)/g) ?? [];
    assert.equal(reads.length, 2);
});

test('a video stall delays the audio instead of dropping it', async () => {
    const audioPath = new URL(
        '../usr/share/gnome-shell/extensions/big-shot@communitybig.org/parts/partaudio.js',
        import.meta.url,
    );
    const source = await readFile(audioPath, 'utf8');
    const queue = source.match(/const AUDIO_QUEUE = '([^']+)'/);

    assert.ok(queue, 'audio branches share one queue definition');
    // The muxer stops pulling audio while it waits for video; a default
    // 1 s queue then blocks pulsesrc and the sound server drops the voice.
    const seconds = Number(queue[1].match(/max-size-time=(\d+)/)[1]) / 1e9;
    assert.ok(seconds >= 10, `audio queue holds ${seconds} s`);
    assert.match(queue[1], /max-size-buffers=0/);
    assert.match(queue[1], /max-size-bytes=0/);
    // No audio branch falls back to a bare, 1-second queue.
    assert.doesNotMatch(source, /'queue',|layout=interleaved ! queue`/);
});
