// Run each mode in a separate GJS process. This measures decoded CPU images,
// not GNOME Shell's texture cache or GPU allocations.
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import System from 'system';
import {ANIMATION_MANIFEST, SpriteFrameCache} from '../gnome-extension/lib/animation-manifest.js';

const mode = ARGV[0] ?? 'current';
if (!['current', 'cache', 'all'].includes(mode))
    throw new Error('Choose current, cache or all');

function rssKiB() {
    const [, contents] = GLib.file_get_contents('/proc/self/status');
    const status = new TextDecoder().decode(contents);
    return Number(status.match(/^VmRSS:\s+(\d+) kB$/m)?.[1] ?? 0);
}

function load(file) {
    return GdkPixbuf.Pixbuf.new_from_file(`gnome-extension/assets/sprites/${file}`);
}

function bytes(pixbuf) {
    return pixbuf.rowstride * (pixbuf.height - 1) + pixbuf.width * pixbuf.n_channels;
}

System.gc();
const before = rssKiB();
const files = [...new Set(ANIMATION_MANIFEST.flatMap(animation =>
    [...animation.files, ...animation.fallbackFiles]))];
let retained;
let cache = null;
if (mode === 'all') {
    retained = files.map(load);
} else if (mode === 'cache') {
    cache = new SpriteFrameCache({fileExists: () => true, loadFile: load});
    for (const animation of ANIMATION_MANIFEST) {
        for (let index = 0; index < animation.files.length; index++)
            cache.get(animation.id, index);
    }
    retained = [...cache._assets.values()];
} else {
    retained = [load(ANIMATION_MANIFEST[0].files[0])];
}
System.gc();
System.gc();
print(JSON.stringify({mode, catalogFiles: files.length, retainedImages: retained.length,
    decodedBytes: retained.reduce((total, image) => total + bytes(image), 0),
    rssBeforeKiB: before, rssAfterKiB: rssKiB()}));
