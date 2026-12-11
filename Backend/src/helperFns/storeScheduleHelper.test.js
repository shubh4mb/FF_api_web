import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isStoreScheduledOpen,
  getNextOpeningDisplay,
  formatTime12h,
} from './storeScheduleHelper.js';

test('formatTime12h formats 24h strings cleanly', () => {
  assert.equal(formatTime12h('10:00'), '10:00 AM');
  assert.equal(formatTime12h('10:30'), '10:30 AM');
  assert.equal(formatTime12h('21:15'), '9:15 PM');
});

test('isStoreScheduledOpen respects IST time and per-day weeklySchedule overrides', () => {
  const merchant = {
    operatingHours: {
      autoStatusMode: 'schedule',
      open: '10:00',
      close: '21:00',
      daysOpen: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      weeklySchedule: {
        Fri: { isOpen: true, open: '11:00', close: '22:00' },
        Sun: { isOpen: false, open: '10:00', close: '21:00' },
      },
    },
  };

  // 2026-12-11 is Friday. 05:00 UTC = 10:30 IST -> before Fri 11:00 override
  assert.equal(isStoreScheduledOpen(merchant, new Date('2026-12-11T05:00:00Z')), false);
  // 06:00 UTC = 11:30 IST -> inside Fri 11:00..22:00 override
  assert.equal(isStoreScheduledOpen(merchant, new Date('2026-12-11T06:00:00Z')), true);
  // Sunday 2026-12-13 08:00 UTC = 13:30 IST -> closed
  assert.equal(isStoreScheduledOpen(merchant, new Date('2026-12-13T08:00:00Z')), false);
});

test('getNextOpeningDisplay uses "mostly 10:00 AM" when unconfigured and exact time when configured', () => {
  const unconfigured = { operatingHours: {} };
  assert.deepEqual(getNextOpeningDisplay(unconfigured), {
    timeLabel: '10:00 AM',
    isDefault: true,
    displayText: 'Opens 10:00 AM (mostly)',
  });

  const configured = {
    operatingHours: {
      open: '10:30',
      close: '21:00',
      daysOpen: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    },
  };
  // Friday 03:30 UTC = 09:00 IST -> opens today at 10:30 AM (no "mostly")
  const info = getNextOpeningDisplay(configured, new Date('2026-12-11T03:30:00Z'));
  assert.equal(info.isDefault, false);
  assert.equal(info.displayText, 'Opens at 10:30 AM');
});
