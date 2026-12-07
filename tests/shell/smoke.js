// Headless smoke test for the installed extension.
// Run with: tools/test-shell.sh
//
// gnome-shell-test-tool installs the packaged extension into a temporary XDG
// home, enables it, starts a fresh headless GNOME Shell, and runs this script.
// The extension has no credentials there, so a successful run should settle on
// the "AI --" (no providers configured) topbar state.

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

    console.log(`token-plan-monitor smoke test passed: "${topbarText}"`);
}

export function finish() {}
