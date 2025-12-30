import { getSetting } from './api.js';

export const formatCurrency = (value   ) => `KES ${parseFloat(value || 0).toLocaleString('en-US', {minimumFractionDigits: 2})}`;

// Helper function to format date in local timezone for database
export function formatLocalDateTime(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

// Helper function to determine which business day a payment belongs to
export function getBusinessDayForDate(paymentDate, dayStartHours, dayStartMinutes) {
    const paymentTime = new Date(paymentDate);
    const dayStart = new Date(paymentTime);
    dayStart.setHours(dayStartHours, dayStartMinutes, 0, 0);

    // If payment is before the day start time, it belongs to the previous business day
    if (paymentTime < dayStart) {
        const businessDay = new Date(dayStart);
        businessDay.setDate(businessDay.getDate() - 1);
        return businessDay;
    } else {
        // Payment is at or after day start, belongs to current business day
        return dayStart;
    }
}

// Helper function to get day boundaries based on configured start time
export async function getDayBoundaries(daysOffset = 0) {
    const dayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
    const now = new Date();

    // Parse the day start time
    const [hours, minutes] = dayStartTime.split(':').map(Number);

    // For 00:00 (midnight), use calendar day logic (same as original CURDATE())
    if (hours === 0 && minutes === 0) {
        const targetDate = new Date(now);
        targetDate.setDate(targetDate.getDate() + daysOffset);
        const startOfDay = new Date(targetDate);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(startOfDay);
        endOfDay.setDate(endOfDay.getDate() + 1);

        return {
            start: formatLocalDateTime(startOfDay),
            end: formatLocalDateTime(endOfDay)
        };
    }

    // For other times, calculate business day boundaries
    // Calculate what day we're currently in based on the start time
    const todayStart = new Date(now);
    todayStart.setHours(hours, minutes, 0, 0);

    let currentBusinessDay;
    if (now >= todayStart) {
        // We're in today's business day (started today at configured time)
        currentBusinessDay = new Date(now);
        currentBusinessDay.setHours(hours, minutes, 0, 0);
    } else {
        // We're still in yesterday's business day
        currentBusinessDay = new Date(now);
        currentBusinessDay.setDate(currentBusinessDay.getDate() - 1);
        currentBusinessDay.setHours(hours, minutes, 0, 0);
    }

    // Calculate the target business day based on offset
    const targetBusinessDay = new Date(currentBusinessDay);
    targetBusinessDay.setDate(targetBusinessDay.getDate() + daysOffset);

    // Calculate the end of the target business day (start of next business day)
    const nextBusinessDay = new Date(targetBusinessDay);
    nextBusinessDay.setDate(nextBusinessDay.getDate() + 1);

    return {
        start: formatLocalDateTime(targetBusinessDay),
        end: formatLocalDateTime(nextBusinessDay)
    };
}