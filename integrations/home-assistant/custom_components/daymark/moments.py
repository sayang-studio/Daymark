"""When a deck's moments happen, by the same rules as Daymark's own calendar feed.

Follows `packages/core` (`recurrence.ts`, `reveal.ts`, `calendar.ts`) in the Daymark repository.
"""

from __future__ import annotations

from calendar import monthrange
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

YEARS = "{years}"
# A moment is an instant; calendars get an hour, or its whole day when it is at midnight.
LENGTH = timedelta(hours=1)


@dataclass(frozen=True)
class Occurrence:
    """One time of a moment, as a calendar shows it."""

    uid: str
    summary: str
    description: str | None
    start: date | datetime
    end: date | datetime
    # The instants it covers, for comparing whole days and times.
    starts_at: datetime
    ends_at: datetime


def instant(local: datetime, zone: ZoneInfo) -> datetime:
    """The instant of a wall-clock time: skipped times move forward, doubled take the first."""
    return local.replace(tzinfo=zone, fold=0).astimezone(UTC)


def _nth(first: datetime, every: str, k: int) -> datetime:
    """The k-th time of a repeating moment; a day the month lacks falls on its last day."""
    months = first.year * 12 + first.month - 1 + (12 * k if every == "year" else k)
    year, month = divmod(months, 12)
    return first.replace(
        year=year, month=month + 1, day=min(first.day, monthrange(year, month + 1)[1])
    )


def _words(text: str, local: datetime, repeat: dict[str, Any] | None) -> str:
    start = (repeat or {}).get("startYear")
    if start is None or local.year < start:
        return text
    return text.replace(YEARS, str(local.year - start))


def _occurrence(event: dict[str, Any], local: datetime, zone: ZoneInfo) -> Occurrence:
    repeat = event.get("repeat")
    start: date | datetime
    end: date | datetime
    if local.time() == datetime.min.time():
        start, end = local.date(), local.date() + timedelta(days=1)
        starts_at = instant(local, zone)
        ends_at = instant(local + timedelta(days=1), zone)
    else:
        starts_at = instant(local, zone)
        ends_at = starts_at + LENGTH
        start, end = starts_at.astimezone(zone), ends_at.astimezone(zone)
    return Occurrence(
        uid=f"{event['id']}/{local.isoformat()}" if repeat else event["id"],
        summary=_words(event["headline"], local, repeat),
        description=_words(event["eyebrow"], local, repeat) if event.get("eyebrow") else None,
        start=start,
        end=end,
        starts_at=starts_at,
        ends_at=ends_at,
    )


def _shown(event: dict[str, Any], now: datetime) -> bool:
    """Hidden moments stay out, and a surprise does until it is revealed."""
    if not event.get("visible", True):
        return False
    reveal = event.get("reveal")
    if not reveal:
        return True
    opens = datetime.fromisoformat(reveal["localDateTime"])
    return now >= instant(opens, ZoneInfo(reveal["timeZone"]))


def _times(event: dict[str, Any], after: datetime) -> Iterator[Occurrence]:
    """A moment's times that end after an instant, in order; endless when it repeats."""
    zone = ZoneInfo(event["timeZone"])
    first = datetime.fromisoformat(event["localDateTime"])
    repeat = event.get("repeat")
    if not repeat:
        one = _occurrence(event, first, zone)
        if one.ends_at > after:
            yield one
        return
    every = repeat["every"]
    # Start a little early, as `after` may be a day off in the moment's zone, and step on.
    months = (after.year - first.year) * 12 + after.month - first.month - 1
    k = max(0, months // 12 if every == "year" else months)
    while True:
        try:
            one = _occurrence(event, _nth(first, every, k), zone)
        except OverflowError, ValueError:  # Past the last year Python knows.
            return
        if one.ends_at > after:
            yield one
        k += 1


def between(
    events: list[dict[str, Any]], start: datetime, end: datetime, now: datetime
) -> list[Occurrence]:
    """Every time of a deck's moments that touches a span, in order."""
    found: list[Occurrence] = []
    for event in events:
        if not _shown(event, now):
            continue
        for one in _times(event, start):
            if one.starts_at >= end:
                break
            found.append(one)
    return sorted(found, key=lambda one: one.starts_at)


def current_or_next(events: list[dict[str, Any]], now: datetime) -> Occurrence | None:
    """The moment happening now, or else the next one."""
    upcoming = [
        one for event in events if _shown(event, now) and (one := next(_times(event, now), None))
    ]
    return min(upcoming, key=lambda one: one.starts_at, default=None)
