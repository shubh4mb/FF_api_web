const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const WEEK_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toIstDate(now = new Date()) {
  return new Date(now.getTime() + IST_OFFSET_MS);
}

function toHHMM(istDate) {
  const hh = String(istDate.getUTCHours()).padStart(2, '0');
  const mm = String(istDate.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatTime12h(hhmm = '10:00') {
  const [rawH = '10', rawM = '00'] = String(hhmm).split(':');
  const h24 = Math.min(23, Math.max(0, Number(rawH) || 0));
  const m = Math.min(59, Math.max(0, Number(rawM) || 0));
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export function hasCustomSchedule(operatingHours) {
  if (!operatingHours || typeof operatingHours !== 'object') return false;
  if (typeof operatingHours.open === 'string' && operatingHours.open.trim().length > 0) {
    return true;
  }
  const ws = operatingHours.weeklySchedule;
  if (ws && typeof ws === 'object' && Object.keys(ws).length > 0) {
    return true;
  }
  return false;
}

export function getDaySchedule(operatingHours = {}, day) {
  const dayOverride = operatingHours?.weeklySchedule?.[day];
  if (dayOverride && typeof dayOverride === 'object') {
    return {
      isOpen: dayOverride.isOpen !== false,
      open: dayOverride.open || operatingHours?.open || '10:00',
      close: dayOverride.close || operatingHours?.close || '21:00',
    };
  }

  const daysOpen = Array.isArray(operatingHours?.daysOpen) ? operatingHours.daysOpen : [];
  const isOpen = daysOpen.length === 0 ? true : daysOpen.includes(day);
  return {
    isOpen,
    open: operatingHours?.open || '10:00',
    close: operatingHours?.close || '21:00',
  };
}

export function isStoreScheduledOpen(merchant, now = new Date()) {
  const operatingHours = merchant?.operatingHours;
  if (!operatingHours) return false;

  const ist = toIstDate(now);
  const day = WEEK_DAYS[ist.getUTCDay()];
  const currentHHMM = toHHMM(ist);
  const sched = getDaySchedule(operatingHours, day);

  if (!sched.isOpen) return false;
  if (sched.close < sched.open) {
    return currentHHMM >= sched.open || currentHHMM < sched.close;
  }
  return currentHHMM >= sched.open && currentHHMM < sched.close;
}

export function getNextOpeningDisplay(merchant, now = new Date()) {
  const operatingHours = merchant?.operatingHours;
  if (!hasCustomSchedule(operatingHours)) {
    return {
      timeLabel: '10:00 AM',
      isDefault: true,
      displayText: 'Opens 10:00 AM (mostly)',
    };
  }

  const ist = toIstDate(now);
  const todayIdx = ist.getUTCDay();
  const currentHHMM = toHHMM(ist);

  for (let offset = 0; offset < 7; offset++) {
    const dayIdx = (todayIdx + offset) % 7;
    const day = WEEK_DAYS[dayIdx];
    const sched = getDaySchedule(operatingHours, day);
    if (!sched.isOpen) continue;
    if (offset === 0 && currentHHMM >= sched.open) continue;

    const formatted = formatTime12h(sched.open);
    const displayText =
      offset === 0
        ? `Opens at ${formatted}`
        : offset === 1
          ? `Opens tomorrow ${formatted}`
          : `Opens ${day} ${formatted}`;

    return {
      timeLabel: formatted,
      isDefault: false,
      displayText,
    };
  }

  const fallbackTime = formatTime12h(operatingHours?.open || '10:00');
  return {
    timeLabel: fallbackTime,
    isDefault: false,
    displayText: `Opens at ${fallbackTime}`,
  };
}

export async function syncScheduledMerchantsOnlineStatus(MerchantModel, io = null, now = new Date()) {
  const merchants = await MerchantModel.find({
    status: 'active',
    storeType: { $ne: 'warehouse' },
    'operatingHours.autoStatusMode': 'schedule',
  })
    .select('_id isOnline operatingHours')
    .lean();

  let updatedCount = 0;
  for (const m of merchants) {
    const shouldBeOnline = isStoreScheduledOpen(m, now);
    if (Boolean(m.isOnline) !== shouldBeOnline) {
      await MerchantModel.updateOne({ _id: m._id }, { $set: { isOnline: shouldBeOnline } });
      updatedCount++;
      if (io) {
        io.to(`merchant_${m._id}`).emit('onlineStatusUpdated', {
          merchantId: String(m._id),
          isOnline: shouldBeOnline,
        });
      }
    }
  }
  return updatedCount;
}

export function sanitizeOperatingHoursInput(hours = {}, configuredBy = null) {
  const rawMode = hours?.autoStatusMode;
  const autoStatusMode = ['manual', 'schedule', 'location'].includes(rawMode) ? rawMode : 'manual';
  const weeklySchedule =
    hours?.weeklySchedule && typeof hours.weeklySchedule === 'object' && !Array.isArray(hours.weeklySchedule)
      ? hours.weeklySchedule
      : null;

  return {
    open: hours?.open || hours?.openTime || '10:00',
    close: hours?.close || hours?.closeTime || '21:00',
    daysOpen: Array.isArray(hours?.daysOpen) ? hours.daysOpen : [],
    autoStatusMode,
    weeklySchedule,
    ...(configuredBy ? { configuredBy, configuredAt: new Date() } : {}),
  };
}
