/** Bind a combo's selected index to a setting, including external changes. */
export function bindChoiceRow(settings, key, row, values, type = 'int') {
    const get = () => type === 'string' ? settings.get_string(key) : settings.get_int(key);
    const set = value => type === 'string' ? settings.set_string(key, value) : settings.set_int(key, value);
    let syncing = false;
    const sync = () => {
        const value = get();
        let index = values.indexOf(value);
        if (index < 0 && type === 'int')
            index = values.reduce((best, item, i) => Math.abs(item - value) < Math.abs(values[best] - value) ? i : best, 0);
        if (index < 0)
            index = 0;
        syncing = true;
        row.selected = index;
        syncing = false;
    };
    const settingId = settings.connect(`changed::${key}`, sync);
    const rowId = row.connect('notify::selected', () => {
        if (!syncing && row.selected >= 0 && row.selected < values.length && get() !== values[row.selected])
            set(values[row.selected]);
    });
    // GSettings emits changed for a key after it has been read with a handler connected.
    sync();
    return () => {
        settings.disconnect(settingId);
        row.disconnect(rowId);
    };
}
