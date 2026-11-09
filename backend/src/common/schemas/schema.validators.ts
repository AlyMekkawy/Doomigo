export const CURRENCY_REGEX = /^[A-Z]{3}$/;
export const E164_PHONE_REGEX = /^\+[1-9]\d{1,14}$/;
export const LOCAL_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
export const NO_WHITESPACE_REGEX = /^\S+$/;

const CALENDAR_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const isCalendarDate = (value: string): boolean => {
  if (!CALENDAR_DATE_REGEX.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
};

// Intl.supportedValuesOf('timeZone') omits valid zones such as Asia/Kolkata and UTC.
export const isTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

export const integerValidator = {
  validator: (value: number | null) => value == null || Number.isInteger(value),
  message: '{PATH} must be an integer',
};

export const calendarDateValidator = {
  validator: (value: string | null) => value == null || isCalendarDate(value),
  message: '{PATH} must be a real date in YYYY-MM-DD format',
};

export const timeZoneValidator = {
  validator: (value: string | null) => value == null || isTimeZone(value),
  message: '{PATH} must be a valid IANA time zone',
};

export const maxArraySize = (max: number) => ({
  validator: (value: unknown[]) => value.length <= max,
  message: `{PATH} must contain at most ${max} items`,
});

export const minArraySize = (min: number) => ({
  validator: (value: unknown[]) => value.length >= min,
  message: `{PATH} must contain at least ${min} items`,
});
