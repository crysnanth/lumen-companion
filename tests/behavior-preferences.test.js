import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {BehaviorController} from '../gnome-extension/lib/behavior-controller.js';
import {getMotionPolicy} from '../gnome-extension/lib/motion-policy.js';
import {bindChoiceRow} from '../gnome-extension/lib/preference-bindings.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
}

assert(getMotionPolicy({roaming: true}).walking, 'roaming is available when enabled');
for (const restriction of [{systemAnimations: false}, {reduced: true}, {quiet: true}, {paused: true}]) {
    const policy = getMotionPolicy({roaming: true, ...restriction});
    assert(!policy.walking && !policy.animated, 'system and local motion restrictions override roaming');
}
assert(!getMotionPolicy({animations: false}).animated && !getMotionPolicy().walking,
    'animation and roaming preferences retain their independent defaults');

let next = 0;
const timers = new Map();
const actions = [];
const behavior = new BehaviorController(action => actions.push(action?.id ?? null), {
    schedule: callback => { timers.set(++next, callback); return next; },
    cancel: id => timers.delete(id),
    random: () => 0,
});
behavior.start();
assert(behavior.requestAction('walk'), 'walk starts before pausing');
const oldCallback = [...timers.values()][0];
behavior.pause('movement');
assert(actions.at(-1) === null && timers.size === 0 && !behavior.requestAction('walk') &&
    !behavior.requestReaction('wave'), 'pausing immediately stops movement and local actions');
behavior.setAgentState('approval_required');
behavior.resume('movement');
oldCallback();
assert(!behavior.requestAction('walk') && timers.size === 0,
    'resuming movement never overrides an agent alert or revives stale callbacks');
behavior.setAgentState('idle');
assert(timers.size === 1 && behavior.requestAction('walk'), 'movement can resume after the alert resolves');
behavior.destroy();
assert(timers.size === 0, 'movement teardown cancels timers');

// Compile a private copy of the real schema and exercise the binding against
// two GSettings objects using the in-memory backend. No user settings change.
GLib.setenv('GSETTINGS_BACKEND', 'memory', true);
const temp = GLib.dir_make_tmp('lumen-preferences-XXXXXX');
try {
    const schemaFile = Gio.File.new_for_path('gnome-extension/schemas/org.gnome.shell.extensions.lumen-pet.gschema.xml');
    const copy = Gio.File.new_for_path(`${temp}/org.gnome.shell.extensions.lumen-pet.gschema.xml`);
    schemaFile.copy(copy, Gio.FileCopyFlags.NONE, null, null);
    const [, , , status] = GLib.spawn_sync(null, ['glib-compile-schemas', '--strict', temp], null,
        GLib.SpawnFlags.SEARCH_PATH, null);
    assert(status === 0, 'the isolated schema compiles');
    const source = Gio.SettingsSchemaSource.new_from_directory(temp, null, false);
    const schema = source.lookup('org.gnome.shell.extensions.lumen-pet', false);
    const settings = Gio.Settings.new_full(schema, null, null);
    const external = Gio.Settings.new_full(schema, null, null);
    assert(!settings.get_boolean('roaming-enabled') && !settings.get_boolean('roam-all-monitors') &&
        !settings.get_boolean('movement-paused') && !settings.get_boolean('spontaneous-dialogue-enabled') &&
        settings.get_boolean('hide-in-fullscreen') && settings.get_int('behavior-frequency') === 0,
        'fresh settings have conservative defaults');
    class FakeRow {
        _selected = 0;
        _handlers = new Map();
        get selected() { return this._selected; }
        set selected(value) {
            if (value === this._selected)
                return;
            this._selected = value;
            for (const callback of this._handlers.values())
                callback();
        }
        connect(_signal, callback) { const id = this._handlers.size + 1; this._handlers.set(id, callback); return id; }
        disconnect(id) { this._handlers.delete(id); }
    }
    const row = new FakeRow();
    const disconnect = bindChoiceRow(settings, 'behavior-frequency', row, [0, 1, 2]);
    row.selected = 2;
    assert(external.get_int('behavior-frequency') === 2, 'the row persists changes to GSettings');
    external.set_int('behavior-frequency', 1);
    const context = GLib.MainContext.default();
    while (context.pending())
        context.iteration(false);
    assert(row.selected === 1, 'external changes update the open preference row');
    disconnect();
    row.selected = 0;
    assert(external.get_int('behavior-frequency') === 1, 'closed preferences no longer write settings');
    settings.set_boolean('movement-paused', true);
    assert(external.get_boolean('movement-paused'), 'movement pause persists across settings instances');
} finally {
    const directory = Gio.File.new_for_path(temp);
    const children = directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    let info;
    while ((info = children.next_file(null)))
        directory.get_child(info.get_name()).delete(null);
    children.close(null);
    directory.delete(null);
}

print('PASS: motion policy, pause priority, conservative defaults and live GSettings bindings');
