// Headless smoke test for the installed extension.
// Run with: tools/test-shell.sh
//
// gnome-shell-test-tool installs the packaged extension into a temporary XDG
// home, enables it, starts a fresh headless GNOME Shell, and runs this script.
// The extension has no credentials there, so it first settles on the "AI --"
// (no providers configured) state. The test then injects a fake provider result
// and opens the menu to verify that all three progress bars draw successfully.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

const UUID = 'token-plan-monitor@lousuan.github.io';
const TIMEOUT_MS = 15000;
const STEP_MS = 100;

let indicator = null;
let topbarText = '';

function topbarTextOf(actor) {
    if (!actor)
        return '';
    return actor.get_children()
        .map(child => child.text ?? '')
        .filter(text => text.length > 0)
        .join(' ');
}

function walk(actor, visit) {
    visit(actor);
    for (const child of actor.get_children?.() ?? [])
        walk(child, visit);
}

export function init() {}

export async function run() {
    const deadline = Date.now() + TIMEOUT_MS;
    while (Date.now() < deadline) {
        indicator = Main.panel.statusArea[UUID] ?? null;
        if (indicator) {
            topbarText = topbarTextOf(indicator._topbarBox);
            if (topbarText.includes('AI --'))
                break;
        }
        await Scripting.sleep(STEP_MS);
    }

    if (!indicator)
        throw new Error(`extension indicator ${UUID} was not created`);

    if (indicator._backendError)
        throw new Error(`extension backend failed: ${indicator._backendError.message}`);

    if (!topbarText.includes('AI --')) {
        throw new Error(
            `extension did not reach the no-provider state; topbar was "${topbarText}"`);
    }

    // Inject a fake successful provider so the real card and UsageBar rendering
    // code runs without network access or credentials.
    const now = Date.now();
    indicator._results = [{
        id: 'smoke-1',
        type: 'opencodeGo',
        name: 'Smoke Test',
        abbr: 'SM',
        typeName: 'OpenCode Go',
        status: 'ok',
        plan: null,
        windows: [
            {id: 'rollingUsage', label: '5 小时', usedPercent: 20, resetAt: now + 2 * 3600e3},
            {id: 'weeklyUsage', label: '周', usedPercent: 40, resetAt: now + 5 * 86400e3},
            {id: 'monthlyUsage', label: '月', usedPercent: 60, resetAt: now + 18 * 86400e3},
        ],
        updatedAt: now,
        error: null,
    }];
    indicator._render(indicator._results, null);
    topbarText = topbarTextOf(indicator._topbarBox);
    await Scripting.sleep(200);

    indicator.menu.toggle();
    await Scripting.sleep(500);

    const bars = [];
    walk(indicator.menu.actor, actor => {
        if ((actor.style_class ?? '').includes('tpu-bar'))
            bars.push(actor);
    });
    if (bars.length !== 3)
        throw new Error(`expected 3 progress bars, found ${bars.length}`);

    let repaints = 0;
    for (const bar of bars) {
        const allocation = bar.get_allocation_box();
        if (allocation.get_width() <= 0 || allocation.get_height() <= 0)
            throw new Error('progress bar has an empty allocation');
        bar.connect('repaint', () => {
            // Call the real drawing method synchronously so Cairo/GJS errors
            // fail the smoke test instead of only appearing in the Shell log.
            bar._drawBar();
            repaints++;
        });
        bar.queue_repaint();
    }
    await Scripting.sleep(500);
    indicator.menu.close();

    if (repaints < 3)
        throw new Error(`expected at least 3 progress-bar repaints, got ${repaints}`);

    console.log(`token-plan-monitor smoke test passed: "${topbarText}"; progress bars: ${repaints}`);
}

export function finish() {}
