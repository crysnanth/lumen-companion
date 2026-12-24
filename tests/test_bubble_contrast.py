"""Check the fixed colors used by the Shell bubbles and panel.

This is a source-color check, not a screen-reader or compositor test.
"""

from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]


def rgb(hex_color):
    return tuple(int(hex_color[i:i + 2], 16) for i in (1, 3, 5))


def composite(foreground, opacity, background):
    return tuple(opacity * front + (1 - opacity) * back for front, back in zip(foreground, background))


def luminance(color):
    def linear(channel):
        value = channel / 255
        return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4

    red, green, blue = map(linear, color)
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue


def contrast(first, second):
    light, dark = sorted((luminance(first), luminance(second)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


class BubbleContrastTests(unittest.TestCase):
    def test_fixed_text_and_focus_colors(self):
        bubble = (ROOT / "gnome-extension/lib/speech-bubble.js").read_text()
        panel = (ROOT / "gnome-extension/lib/pet-panel.js").read_text()
        # Read the actual colors from the source so future style changes are checked.
        bubble_style = bubble.split("\n    _style() {", 1)[1]
        body = re.search(r"'color: (#[0-9A-Fa-f]{6})'", bubble_style).group(1)
        panel_body = re.search(r"'color: (#[0-9A-Fa-f]{6})'", panel).group(1)
        metadata = re.search(r"style: 'color: (#[0-9A-Fa-f]{6})", bubble).group(1)
        kinds = re.findall(r"(?:casual|question|alert|error): '(#[0-9A-Fa-f]{6})'", bubble)
        self.assertEqual(len(kinds), 4)
        backgrounds = re.findall(r"background-color: rgba\((\d+), (\d+), (\d+), ([\d.]+)\)", bubble + panel)
        self.assertEqual(len(backgrounds), 2)
        for red, green, blue, alpha in backgrounds:
            # White is the lightest possible content behind these dark translucent surfaces.
            surface = composite(tuple(map(int, (red, green, blue))), float(alpha), (255, 255, 255))
            for color in [body, panel_body, metadata, *kinds]:
                with self.subTest(surface=surface, color=color):
                    self.assertGreaterEqual(contrast(rgb(color), surface), 4.5)

        button = re.search(r"color: (#[0-9A-Fa-f]{6}); background-color: (#[0-9A-Fa-f]{6})", bubble)
        self.assertIsNotNone(button)
        self.assertGreaterEqual(contrast(rgb(button.group(1)), rgb(button.group(2))), 4.5)
        focus = re.search(r"focused \? '(#[0-9A-Fa-f]{6})' : '#[0-9A-Fa-f]{6}'", bubble)
        self.assertIsNotNone(focus)
        self.assertGreaterEqual(contrast(rgb(focus.group(1)), rgb(button.group(2))), 3)


if __name__ == "__main__":
    unittest.main()
