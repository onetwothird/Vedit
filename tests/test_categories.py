"""The category table: what each home-menu choice runs."""
import pytest

from categories import CATEGORIES, resolve


def test_the_table_matches_the_design():
    assert {k: (v["type"], v["mode"], v["preset"]) for k, v in CATEGORIES.items()} == {
        "talk": ("clip", "speech", None),
        "game": ("clip", "game", None),
        "tutorial": ("vlog", "speech", "tutorial"),
        "webinar": ("clip", "speech", None),
        "event": ("clip", "event", None),
    }


@pytest.mark.parametrize("name", [None, "", "nope", "GAME", 5])
def test_unknown_or_missing_is_talk(name):
    assert resolve(name) is CATEGORIES["talk"]


def test_known_names_resolve_to_their_entry():
    assert resolve("game")["mode"] == "game" and resolve("tutorial")["preset"] == "tutorial"
