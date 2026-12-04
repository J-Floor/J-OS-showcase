from extract import resolve_date

BASE = "2026-11-27T10:00:00"  # a Friday


def test_bare_weekday_is_the_next_one():
    assert resolve_date("Thursday", BASE) == "2026-12-03"


def test_date_with_time():
    assert resolve_date("3 December 18:30", BASE) == "2026-12-03T18:30"


def test_unparseable_is_none():
    assert resolve_date("soon-ish", BASE) is None


def test_relative_phrase_is_date_only():
    assert resolve_date("tomorrow", BASE) == "2026-11-28"
